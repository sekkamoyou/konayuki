// 모놀리식 googleapis(약 200MB, 328개 API 포함) 대신 YouTube 전용 패키지(약 2MB)를 쓴다.
import { setTimeout as delay } from "node:timers/promises";
import { auth as googleAuth, youtube as youtubeApi, type youtube_v3 } from "@googleapis/youtube";
import type { YouTubeConfig } from "../config.js";
import { TokenStore } from "../core/tokenStore.js";
import { AUTH_EXPIRED_MESSAGE } from "../core/youtubeAuth.js";
import type { YouTubeCallKind, YouTubeStreamStatus } from "../core/state.js";
import type { ChatAdapter, UnifiedMessage } from "../core/types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("youtube");
const SCOPE = "https://www.googleapis.com/auth/youtube.force-ssl";

/** 방송 중인지 확인하는 주기. liveBroadcasts.list 는 약 1 unit 이라 1분 간격이면 하루 ~1,440 units. */
const DISCOVER_INTERVAL_MS = 60_000;
/**
 * 채팅 폴링 간격의 하한. **쿼터를 결정하는 가장 중요한 값이다.**
 *
 * liveChatMessages.list 는 호출당 약 5 units(GCP 콘솔 실측 2건)이고 기본 쿼터는 10,000/일이다.
 * 즉 하루에 쓸 수 있는 폴링은 약 2,000회뿐이다.
 *
 *   1초  →  33분     (예전 기본값. 방송 중에 조용히 소진된다)
 *   5초  →  2.8시간
 *  20초  →  9.5시간   ← 기본값. 8시간 방송에 방송 확인·전송 몫까지 남는다
 *  43초  →  24시간    (연속 가동 한계선)
 *
 * 응답 지연과 방송 길이의 맞교환이므로 YOUTUBE_POLL_MIN_MS 로 조정할 수 있게 둔다.
 * API 가 준 pollingIntervalMillis 가 이보다 크면 그쪽을 따른다(과속하면 rateLimitExceeded).
 */
const DEFAULT_POLL_FLOOR_MS = 20_000;
const POLL_FALLBACK_MS = 20_000;
const ERROR_BACKOFF_MS = 10_000;
const MAX_TIMER_DELAY_MS = 2_147_483_647;
/** 채팅이 닫혔음을 뜻하는 API 오류 사유 — 해당 방송 폴링을 종료한다. */
const CLOSED_REASONS = ["liveChatEnded", "liveChatDisabled", "liveChatNotFound"];

/** 방송 하나(=채팅방 하나)의 폴링 상태. */
interface ChatSession {
  liveChatId: string;
  title: string;
  pageToken?: string;
  abort: AbortController;
  pendingSends: Set<Promise<void>>;
}

/** 탐색으로 확인된 진행 중인 방송 정보. */
interface DiscoveredStream {
  liveChatId: string;
  broadcastId: string;
  title: string;
  thumbnailUrl?: string;
  startedAt?: string;
}

/**
 * YouTube Data API v3 공식 어댑터.
 *
 * - 자동 탐색: liveBroadcasts.list 로 내 채널의 active 방송을 주기적으로 확인해
 *   방송이 시작되면 채팅 폴링을 켜고 끝나면 끈다. 방송이 없으면 채팅 폴링을 아예 하지 않아
 *   쿼터를 쓰지 않는다(확인 비용만 발생).
 * - 다중 스트림: 동시 방송은 각각 별도의 liveChatId 를 가지므로 채팅방마다 독립적으로 폴링하고,
 *   답장은 메시지가 들어온 그 채팅방으로 되돌려 보낸다(UnifiedMessage.channelId = liveChatId).
 * - 대상 선택: 방송이 1개면 자동으로 대상이 된다. 여러 개면 대시보드에서 원하는 방송만 골라
 *   활성화할 수 있다(기본값은 전체 활성 — 새 방송이 조용히 무시되지 않게).
 */
export class YouTubeAdapter implements ChatAdapter {
  readonly platform = "youtube" as const;
  private handler?: (message: UnifiedMessage) => void;
  private api?: youtube_v3.Youtube;
  private enabled: boolean;
  private viewersEnabled: boolean;
  private readonly pollFloorMs: number;
  private stopped = true;
  private generation = 0;
  private discovery?: AbortController;
  private discoverTimer?: NodeJS.Timeout;
  private readonly sessions = new Map<string, ChatSession>();
  /** 현재 진행 중으로 확인된 방송들. key: liveChatId */
  private readonly discovered = new Map<string, DiscoveredStream>();
  /** 사용자가 대상에서 제외한 채팅방. 포함 목록이 아닌 제외 목록이라 새 방송은 기본 활성이다. */
  private readonly excluded = new Set<string>();
  /** 봇이 직접 전송한 메시지 ID 목록(자기 메시지 필터링용, 방송자 본인 채팅은 유지). */
  private readonly sentMessageIds = new Set<string>();

  constructor(
    private readonly config: YouTubeConfig,
    private readonly quotaReporter: (kind: YouTubeCallKind) => void,
    private readonly streamReporter: (streams: YouTubeStreamStatus[]) => void = () => {},
    private readonly viewerReporter: (viewers: number | undefined) => void = () => {},
    viewersEnabled = false,
    /** 런타임 오류를 대시보드에 알린다(인증 만료 등). */
    private readonly statusReporter: (message: string) => void = () => {},
    private readonly tokenStore = new TokenStore("./.tokens/youtube.json"),
  ) {
    this.enabled = config.pollingEnabled;
    this.viewersEnabled = viewersEnabled;
    const pollMinMs = config.pollMinMs ?? DEFAULT_POLL_FLOOR_MS;
    this.pollFloorMs = Number.isFinite(pollMinMs) && pollMinMs > 0
      ? Math.max(1_000, Math.floor(pollMinMs))
      : DEFAULT_POLL_FLOOR_MS;
  }

  /** 대시보드 설정. 켜면 방송 확인 때마다 videos.list 를 1회(약 1 unit) 추가로 호출한다. */
  setViewerCountEnabled(enabled: boolean): void {
    if (enabled === this.viewersEnabled) return;
    this.viewersEnabled = enabled;
    if (!enabled) this.viewerReporter(undefined);
  }

  /**
   * 진행 중인 모든 방송의 동시 시청자를 한 번에 조회한다.
   * videos.list 는 id 를 배열로 받으므로 방송 수와 무관하게 호출 1회(약 1 unit)다.
   */
  private async pollViewers(broadcastIds: string[], signal?: AbortSignal): Promise<void> {
    if (!this.api || !this.viewersEnabled) return;
    if (broadcastIds.length === 0) { this.viewerReporter(undefined); return; }
    const api = this.api;
    const response = await api.videos.list({ part: ["liveStreamingDetails"], id: broadcastIds }, { signal });
    if (signal?.aborted || api !== this.api || !this.viewersEnabled) return;
    this.quotaReporter("viewers");
    const total = (response.data.items ?? []).reduce(
      (sum, item) => sum + Number(item.liveStreamingDetails?.concurrentViewers ?? 0),
      0,
    );
    this.viewerReporter(total);
  }

  async connect(): Promise<void> {
    const generation = ++this.generation;
    const isCurrent = () => this.generation === generation;
    this.stopped = false;
    const oauth = new googleAuth.OAuth2(this.config.clientId, this.config.clientSecret, this.config.redirectUri);
    const saved = await this.tokenStore.load();
    if (!isCurrent()) return;
    if (!saved) {
      const message = "YouTube OAuth 토큰이 없습니다. 대시보드의 계정 연결 패널에서 연결하세요.";
      this.statusReporter(message);
      throw new Error(message);
    }
    oauth.setCredentials({
      access_token: saved.accessToken,
      refresh_token: saved.refreshToken,
      expiry_date: saved.expiresAt,
    });
    oauth.on("tokens", async (tokens) => {
      if (!isCurrent()) return;
      try {
        const current = await this.tokenStore.load();
        await this.tokenStore.save({
          accessToken: tokens.access_token ?? current?.accessToken ?? "",
          refreshToken: tokens.refresh_token ?? current?.refreshToken,
          expiresAt: tokens.expiry_date ?? current?.expiresAt,
          scope: [SCOPE],
          tokenType: tokens.token_type ?? undefined,
        }, isCurrent);
      } catch (error) {
        log.error("YouTube OAuth 토큰 저장 실패:", error);
      }
    });
    this.api = youtubeApi({ version: "v3", auth: oauth });

    if (this.enabled) this.startDiscovery();
    else log.warn("수신이 비활성화됨(YOUTUBE_POLLING_ENABLED=false 또는 대시보드 설정)");
  }

  async disconnect(): Promise<void> {
    this.generation += 1;
    this.stopped = true;
    this.api = undefined;
    this.stopDiscovery();
    this.stopAllSessions();
    this.viewerReporter(undefined);
  }

  /** 대시보드의 마스터 스위치. 끄면 방송 중이어도 즉시 모든 폴링을 멈춘다. */
  setPollingEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      log.info("수신 중단(대시보드 설정)");
      this.stopDiscovery();
      this.discovered.clear();
      this.excluded.clear();
      this.stopAllSessions();
      this.viewerReporter(undefined);
      return;
    }
    log.info("수신 재개(대시보드 설정)");
    if (this.api && !this.stopped) this.startDiscovery();
  }

  /** channelId 는 liveChatId. 메시지가 들어온 채팅방으로 답장이 가도록 그대로 사용한다. */
  async send(channelId: string, text: string): Promise<void> {
    const api = this.api;
    if (!api) throw new Error("YouTube가 연결되지 않았습니다.");
    const session = this.sessions.get(channelId);
    if (!session) {
      throw new Error(`YouTube 라이브 채팅(${channelId})이 활성 상태가 아닙니다.`);
    }
    const sending = api.liveChatMessages.insert({
      part: ["snippet"],
      requestBody: {
        snippet: { liveChatId: channelId, type: "textMessageEvent", textMessageDetails: { messageText: text } },
      },
    }, { signal: session.abort.signal }).then((response) => {
      if (response.data.id) this.recordSentMessageId(response.data.id);
      if (api === this.api) this.quotaReporter("insert");
    });
    session.pendingSends.add(sending);
    try { await sending; }
    finally { session.pendingSends.delete(sending); }
  }

  private recordSentMessageId(id: string): void {
    this.sentMessageIds.add(id);
    if (this.sentMessageIds.size > 200) {
      const oldest = this.sentMessageIds.values().next().value;
      if (oldest) this.sentMessageIds.delete(oldest);
    }
  }

  onMessage(handler: (message: UnifiedMessage) => void): void {
    this.handler = handler;
  }

  /* ── 방송 자동 탐색 ─────────────────────────────── */

  private startDiscovery(): void {
    if (this.discovery) return;
    const discovery = new AbortController();
    this.discovery = discovery;
    const tick = async () => {
      try {
        await this.discover(discovery.signal);
      } catch (error) {
        if (discovery.signal.aborted) return;
        if (this.reportIfAuthExpired(error)) {
          this.stopDiscovery();
          return;
        }
        const message = errorMessage(error);
        if (isBadRequest(error)) {
          const reason = `YouTube 방송 탐색 요청이 거부되어 중단했습니다: ${message}`;
          log.error(reason);
          this.statusReporter(reason);
          this.stopDiscovery();
          return;
        }
        log.error(`방송 탐색 오류: ${message}`);
      }
      if (!discovery.signal.aborted) this.discoverTimer = setTimeout(() => void tick(), DISCOVER_INTERVAL_MS);
    };
    void tick();
  }

  private stopDiscovery(): void {
    this.discovery?.abort();
    this.discovery = undefined;
    clearTimeout(this.discoverTimer);
    this.discoverTimer = undefined;
  }

  private async discover(signal = this.discovery?.signal): Promise<void> {
    const api = this.api;
    if (!api || !this.enabled || this.stopped || signal?.aborted) return;
    const response = await api.liveBroadcasts.list({
      part: ["snippet"],
      broadcastStatus: "active",
      maxResults: 50,
    }, { signal });
    if (signal?.aborted || api !== this.api || !this.enabled || this.stopped) return;
    this.quotaReporter("discover");

    const active = new Map<string, DiscoveredStream>();
    for (const item of response.data.items ?? []) {
      const liveChatId = item.snippet?.liveChatId;
      if (!liveChatId) continue;
      const thumbnails = item.snippet?.thumbnails;
      active.set(liveChatId, {
        liveChatId,
        broadcastId: item.id ?? liveChatId,
        title: item.snippet?.title ?? liveChatId,
        thumbnailUrl: (thumbnails?.medium ?? thumbnails?.default ?? thumbnails?.high)?.url ?? undefined,
        startedAt: item.snippet?.actualStartTime ?? undefined,
      });
    }

    // 목록에서 사라진 방송은 종료된 것으로 본다.
    for (const liveChatId of [...this.discovered.keys()]) {
      if (active.has(liveChatId)) continue;
      const stream = this.discovered.get(liveChatId)!;
      log.info(`방송 종료: ${stream.title}`);
      this.discovered.delete(liveChatId);
      this.excluded.delete(liveChatId);
      const session = this.sessions.get(liveChatId);
      if (session) this.endSession(session, false);
    }

    for (const [liveChatId, stream] of active) {
      const known = this.discovered.has(liveChatId);
      this.discovered.set(liveChatId, stream);
      if (!known) log.info(`방송 감지: ${stream.title}`);
      this.reconcile(liveChatId);
    }

    this.publishStreams();
    if (this.viewersEnabled) {
      await this.pollViewers([...active.values()].map((stream) => stream.broadcastId), signal).catch((error) => {
        if (!signal?.aborted) log.error("시청자 수 조회 실패:", error);
      });
    } else {
      this.viewerReporter(undefined);
    }
  }

  /** 선택 상태에 맞춰 해당 방송의 폴링을 시작하거나 멈춘다. */
  private reconcile(liveChatId: string): void {
    const stream = this.discovered.get(liveChatId);
    const shouldPoll = Boolean(stream) && !this.excluded.has(liveChatId) && this.enabled && !this.stopped;
    const session = this.sessions.get(liveChatId);
    if (shouldPoll && !session) {
      const next: ChatSession = { liveChatId, title: stream!.title, abort: new AbortController(), pendingSends: new Set() };
      this.sessions.set(liveChatId, next);
      void this.poll(next);
    } else if (!shouldPoll && session) {
      this.endSession(session, false);
    }
  }

  /** 대시보드에서 특정 방송을 대상에 넣거나 뺀다. */
  setStreamEnabled(liveChatId: string, enabled: boolean): boolean {
    if (!this.discovered.has(liveChatId)) return false;
    if (enabled) this.excluded.delete(liveChatId);
    else this.excluded.add(liveChatId);
    log.info(`${enabled ? "대상 추가" : "대상 제외"}: ${this.discovered.get(liveChatId)?.title}`);
    this.reconcile(liveChatId);
    this.publishStreams();
    return true;
  }

  private publishStreams(): void {
    this.streamReporter(
      [...this.discovered.values()].map((stream) => ({
        ...stream,
        enabled: !this.excluded.has(stream.liveChatId),
        polling: this.sessions.has(stream.liveChatId),
      })),
    );
  }

  /* ── 채팅방별 폴링 ──────────────────────────────── */

  private async poll(session: ChatSession): Promise<void> {
    const { signal } = session.abort;
    const api = this.api;
    while (!signal.aborted && api) {
      try {
        const response = await api.liveChatMessages.list({
          liveChatId: session.liveChatId,
          part: ["snippet", "authorDetails"],
          pageToken: session.pageToken,
          // 비용은 호출 횟수 기준이므로 한 번에 최대한 많이 받는 게 순이득이다(기본 500, 최대 2000).
          maxResults: 2000,
        }, { signal });
        if (signal.aborted) break;
        this.quotaReporter("list");

        // 최초 응답은 과거 메시지라 명령어를 재실행하지 않는다.
        const initial = !session.pageToken;
        session.pageToken = response.data.nextPageToken ?? session.pageToken;
        if (!initial) {
          // 전송 응답이 채팅 목록보다 늦게 도착해도 봇 메시지 ID를 먼저 등록한다.
          if (session.pendingSends.size) await Promise.allSettled(session.pendingSends);
          if (signal.aborted) break;
          for (const item of response.data.items ?? []) this.emitMessage(session, item);
        }

        // offlineAt 이 붙으면 방송이 내려간 것 — 남은 메시지를 처리한 뒤 종료한다.
        if (response.data.offlineAt) {
          log.info(`방송 오프라인: ${session.title}`);
          break;
        }
        const serverInterval = response.data.pollingIntervalMillis ?? POLL_FALLBACK_MS;
        const interval = Number.isFinite(serverInterval) ? serverInterval : POLL_FALLBACK_MS;
        await delay(Math.min(MAX_TIMER_DELAY_MS, Math.max(this.pollFloorMs, interval)), undefined, { signal });
      } catch (error) {
        if (signal.aborted) break;
        if (isChatClosed(error)) {
          log.info(`채팅 종료: ${session.title}`);
          break;
        }
        // 토큰이 죽었으면 재시도해도 계속 실패한다. 원인을 알려주고 멈춘다.
        if (this.reportIfAuthExpired(error)) break;
        log.error(`폴링 오류(${session.title}):`, error);
        await delay(ERROR_BACKOFF_MS, undefined, { signal }).catch(() => { /* 취소됨 */ });
      }
    }
    this.endSession(session);
  }

  private emitMessage(session: ChatSession, item: youtube_v3.Schema$LiveChatMessage): void {
    if (item.id && this.sentMessageIds.has(item.id)) return;
    const text = item.snippet?.textMessageDetails?.messageText ?? "";
    if (!text) return; // 슈퍼챗·멤버십 등 텍스트가 없는 이벤트는 무시
    this.handler?.({
      platform: "youtube",
      channelId: session.liveChatId,
      author: item.authorDetails?.displayName ?? "익명",
      authorId: item.authorDetails?.channelId ?? "",
      text,
      isPrivileged: Boolean(item.authorDetails?.isChatOwner || item.authorDetails?.isChatModerator),
      raw: item,
    });
  }

  /** invalid_grant(토큰 만료·폐기)를 감지해 원인과 해결법을 대시보드에 올린다. */
  private reportIfAuthExpired(error: unknown): boolean {
    const candidate = error as { message?: string; response?: { data?: { error?: string } } };
    const text = `${candidate?.response?.data?.error ?? ""} ${candidate?.message ?? String(error)}`;
    if (!text.includes("invalid_grant")) return false;
    log.error(AUTH_EXPIRED_MESSAGE);
    this.statusReporter(AUTH_EXPIRED_MESSAGE);
    return true;
  }

  private endSession(session: ChatSession, publish = true): void {
    session.abort.abort();
    if (this.sessions.get(session.liveChatId) === session) {
      this.sessions.delete(session.liveChatId);
      if (publish) this.publishStreams();
    }
  }

  private stopAllSessions(): void {
    for (const session of this.sessions.values()) session.abort.abort();
    this.sessions.clear();
    this.publishStreams();
  }
}

/** 채팅이 닫혔는지 판별. googleapis 오류는 구조가 일정하지 않아 사유와 메시지를 모두 확인한다. */
function isChatClosed(error: unknown): boolean {
  const candidate = error as { errors?: Array<{ reason?: string }>; message?: string };
  const reason = candidate?.errors?.[0]?.reason;
  if (reason && CLOSED_REASONS.includes(reason)) return true;
  const message = String(candidate?.message ?? error);
  return CLOSED_REASONS.some((value) => message.includes(value));
}


function isBadRequest(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if ("code" in error && error.code === 400) return true;
  if (!("response" in error) || !error.response || typeof error.response !== "object") return false;
  return "status" in error.response && error.response.status === 400;
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") return error.message;
  return String(error);
}
