import { EventEmitter } from "node:events";
import type { Platform, UnifiedMessage } from "./types.js";
import type { CommandStore } from "./commandStore.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("state");

export type AdapterConnectionState = "connected" | "readonly" | "disconnected" | "reconnecting" | "unconfigured" | "error";

export interface PlatformStatus {
  state: AdapterConnectionState;
  receivedMessages: number;
  /** 동시 시청자 수. 설정으로 끄면 수집하지 않으므로 undefined. */
  viewers?: number;
  lastError?: string;
  updatedAt: string;
}

/**
 * YouTube Data API 쿼터 단가.
 *
 * ⚠️ 공식 쿼터 표(developers.google.com/youtube/v3/determine_quota_cost)에는
 *    라이브 스트리밍 메서드가 등재되어 있지 않다(문서는 있다고 서술하지만 실제로 없음).
 *    아래 값의 근거:
 *
 *    - list(liveChatMessages.list) = 5, discover(liveBroadcasts.list) = 1
 *      → GCP 콘솔 사용량 역산 2건이 독립적으로 일치. 8,180 = 5×1,627 + 1×45.
 *        stackoverflow.com/questions/67232262 , /questions/70594746
 *    - viewers(videos.list) = 1 → 공식 표에 등재된 값.
 *    - insert(liveChatMessages.insert) = 50 → **미검증**. 다른 write 메서드가 50이라는
 *      유추일 뿐 실측 사례가 없고, 20이라는 주장도 있다. 보수적으로 50을 쓴다.
 *
 *    정확한 소모량은 Cloud Console 쿼터 페이지로 확인해야 한다.
 */
export const YOUTUBE_UNIT_COST = { discover: 1, viewers: 1, list: 5, insert: 50 } as const;
export type YouTubeCallKind = keyof typeof YOUTUBE_UNIT_COST;

/**
 * YouTube 쿼터는 **태평양시 자정**에 초기화된다.
 * 누적만 하면 며칠 켜 둔 봇의 표시값이 실제 잔량과 완전히 어긋나므로 같은 기준으로 비운다.
 */
export const QUOTA_TIME_ZONE = "America/Los_Angeles";
const quotaDayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: QUOTA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
/** 태평양시 기준 오늘 날짜(YYYY-MM-DD). */
export const pacificQuotaDay = (): string => quotaDayFormatter.format(new Date());

export interface YouTubeQuota {
  /** liveBroadcasts.list — 방송 중인지 확인 */
  discoverCalls: number;
  /** videos.list — 동시 시청자 조회(설정을 켰을 때만) */
  viewerCalls: number;
  /** liveChatMessages.list — 채팅 수신 폴링 */
  listCalls: number;
  /** liveChatMessages.insert — 채팅 전송 */
  insertCalls: number;
  estimatedUnits: number;
  /** 이 수치가 집계된 태평양시 날짜. 날짜가 바뀌면 0 부터 다시 센다. */
  day: string;
}

/** 연결된 계정에서 현재 진행 중인 YouTube 방송 하나. */
export interface YouTubeStreamStatus {
  /** 채팅방 식별자 — 활성/비활성 토글과 답장 라우팅의 키 */
  liveChatId: string;
  broadcastId: string;
  title: string;
  thumbnailUrl?: string;
  /** 실제 방송 시작 시각(ISO) */
  startedAt?: string;
  /** 사용자가 이 방송을 대상으로 선택했는지 */
  enabled: boolean;
  /** 실제로 채팅을 수신 중인지 */
  polling: boolean;
}

export interface BotStatus {
  startedAt: string;
  uptimeMs: number;
  platforms: Record<Platform, PlatformStatus>;
  youtubeQuota: YouTubeQuota;
  /** 연결된 계정의 진행 중인 방송 목록. 1개면 자동으로 대상이 되고, 여러 개면 선택할 수 있다. */
  youtubeStreams: YouTubeStreamStatus[];
}

const EMPTY_QUOTA = { discoverCalls: 0, viewerCalls: 0, listCalls: 0, insertCalls: 0, estimatedUnits: 0 };

export class StateStore extends EventEmitter {
  private readonly startedAt = new Date();
  private readonly dayTimer: NodeJS.Timeout;
  private messageTimer?: NodeJS.Timeout;
  private readonly platforms: Record<Platform, PlatformStatus> = {
    twitch: { state: "unconfigured", receivedMessages: 0, updatedAt: new Date().toISOString() },
    chzzk: { state: "unconfigured", receivedMessages: 0, updatedAt: new Date().toISOString() },
    youtube: { state: "unconfigured", receivedMessages: 0, updatedAt: new Date().toISOString() },
  };
  private youtubeQuota: YouTubeQuota = { ...EMPTY_QUOTA, day: "" };
  private youtubeStreams: YouTubeStreamStatus[] = [];

  /** today 를 주입할 수 있게 열어 두어 날짜 경계 동작을 테스트한다. */
  constructor(private readonly today: () => string = pacificQuotaDay,
    private readonly quotaStore?: Pick<CommandStore, "loadQuota" | "saveQuota">) {
    super();
    this.rollQuotaDay();
    // 봇이 켜진 채로 자정을 넘기는 경우를 위해 주기적으로 확인한다.
    this.dayTimer = setInterval(() => {
      if (this.rollQuotaDay()) this.emit("change", this.snapshot());
    }, 60_000);
    this.dayTimer.unref();
  }

  /** 프로세스를 붙잡지 않도록 타이머를 정리한다. */
  dispose(): void {
    clearInterval(this.dayTimer);
    clearTimeout(this.messageTimer);
  }

  /** 태평양시 날짜가 바뀌었으면 쿼터 집계를 비운다. 비웠으면 true. */
  private rollQuotaDay(): boolean {
    const day = this.today();
    if (day === this.youtubeQuota.day) return false;
    this.youtubeQuota = this.quotaStore?.loadQuota(day) ?? { ...EMPTY_QUOTA, day };
    return true;
  }

  setPlatform(platform: Platform, state: AdapterConnectionState, error?: unknown): void {
    const current = this.platforms[platform];
    this.platforms[platform] = {
      ...current,
      state,
      lastError: error ? String(error) : state === "connected" || state === "readonly" ? undefined : current.lastError,
      updatedAt: new Date().toISOString(),
    };
    this.emit("change", this.snapshot());
  }

  recordMessage(message: UnifiedMessage): void {
    const current = this.platforms[message.platform];
    this.platforms[message.platform] = { ...current, receivedMessages: current.receivedMessages + 1, updatedAt: new Date().toISOString() };
    this.emit("message", message);
    // 채팅 본문은 즉시 전달하고 수신 건수는 초당 최대 네 번 모아서 보낸다.
    this.messageTimer ??= setTimeout(() => {
      this.messageTimer = undefined;
      this.emit("change", this.snapshot());
    }, 250).unref();
  }

  recordYouTubeCall(kind: YouTubeCallKind): void {
    this.rollQuotaDay();
    if (kind === "discover") this.youtubeQuota.discoverCalls += 1;
    else if (kind === "viewers") this.youtubeQuota.viewerCalls += 1;
    else if (kind === "list") this.youtubeQuota.listCalls += 1;
    else this.youtubeQuota.insertCalls += 1;
    this.youtubeQuota.estimatedUnits =
      this.youtubeQuota.discoverCalls * YOUTUBE_UNIT_COST.discover +
      this.youtubeQuota.viewerCalls * YOUTUBE_UNIT_COST.viewers +
      this.youtubeQuota.listCalls * YOUTUBE_UNIT_COST.list +
      this.youtubeQuota.insertCalls * YOUTUBE_UNIT_COST.insert;
    try { this.quotaStore?.saveQuota(this.youtubeQuota); }
    catch (error) { log.warn("YouTube 사용량 저장 실패", error); }
    this.emit("change", this.snapshot());
  }

  /** 동시 시청자 수 갱신. undefined 를 주면 표시에서 제거된다. */
  setViewers(platform: Platform, viewers: number | undefined): void {
    const current = this.platforms[platform];
    if (current.viewers === viewers) return;
    this.platforms[platform] = { ...current, viewers, updatedAt: new Date().toISOString() };
    this.emit("change", this.snapshot());
  }

  /** 진행 중인 YouTube 방송 목록 갱신. 내용이 같으면 불필요한 push 를 하지 않는다. */
  setYouTubeStreams(streams: YouTubeStreamStatus[]): void {
    if (JSON.stringify(this.youtubeStreams) === JSON.stringify(streams)) return;
    this.youtubeStreams = streams;
    this.emit("change", this.snapshot());
  }

  snapshot(): BotStatus {
    return {
      startedAt: this.startedAt.toISOString(),
      uptimeMs: Date.now() - this.startedAt.getTime(),
      platforms: structuredClone(this.platforms),
      youtubeQuota: { ...this.youtubeQuota },
      youtubeStreams: structuredClone(this.youtubeStreams),
    };
  }
}
