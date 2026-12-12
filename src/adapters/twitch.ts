import { ApiClient } from "@twurple/api";
import { RefreshingAuthProvider, type AccessToken } from "@twurple/auth";
import { EventSubWsListener } from "@twurple/eventsub-ws";
import type { TwitchConfig } from "../config.js";
import { TokenStore } from "../core/tokenStore.js";
import type { AdapterStatusHandler, ChatAdapter, UnifiedMessage } from "../core/types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("twitch");

export const TWITCH_SCOPES = ["user:read:chat", "user:write:chat", "user:bot", "channel:bot"];
/** 시청자 수 갱신 주기. Helix 는 쿼터가 아닌 레이트리밋 방식이라 1분이면 충분히 여유롭다. */
const VIEWER_INTERVAL_MS = 60_000;

export class TwitchAdapter implements ChatAdapter {
  readonly platform = "twitch" as const;
  private handler?: (message: UnifiedMessage) => void;
  private report?: AdapterStatusHandler;
  private listener?: EventSubWsListener;
  private api?: ApiClient;
  private generation = 0;

  private viewerTimer?: NodeJS.Timeout;
  private viewersEnabled: boolean;

  constructor(
    private readonly config: TwitchConfig,
    private readonly viewerReporter: (viewers: number | undefined) => void = () => {},
    viewersEnabled = false,
    private readonly tokenStore = new TokenStore("./.tokens/twitch.json"),
  ) {
    this.viewersEnabled = viewersEnabled;
  }

  /** 대시보드 설정에 따라 시청자 수 폴링을 켜고 끈다. */
  setViewerCountEnabled(enabled: boolean): void {
    if (enabled === this.viewersEnabled) return;
    this.viewersEnabled = enabled;
    if (enabled) this.startViewerPolling();
    else this.stopViewerPolling();
  }

  private startViewerPolling(): void {
    if (this.viewerTimer || !this.api) return;
    const tick = () => void this.pollViewers().catch((error) => log.error("시청자 수 조회 실패:", error));
    this.viewerTimer = setInterval(tick, VIEWER_INTERVAL_MS);
    tick();
  }

  private stopViewerPolling(): void {
    if (this.viewerTimer) clearInterval(this.viewerTimer);
    this.viewerTimer = undefined;
    this.viewerReporter(undefined);
  }

  /** 여러 방송 채널을 한 번에 조회한다(개별 호출 대신 배치). */
  private async pollViewers(): Promise<void> {
    if (!this.api || !this.viewersEnabled) return;
    const timer = this.viewerTimer;
    const streams = await this.api.streams.getStreamsByUserIds(this.config.broadcasterIds);
    if (this.viewerTimer !== timer) return;
    this.viewerReporter(streams.length ? streams.reduce((total, stream) => total + stream.viewers, 0) : undefined);
  }

  async connect(): Promise<void> {
    const generation = ++this.generation;
    const isCurrent = () => this.generation === generation;
    const saved = await this.tokenStore.load();
    if (!isCurrent()) return;
    const refreshToken = saved?.refreshToken ?? this.config.refreshToken;
    if (!refreshToken) throw new Error("TWITCH_REFRESH_TOKEN 또는 .tokens/twitch.json이 필요합니다.");
    const auth = new RefreshingAuthProvider({ clientId: this.config.clientId, clientSecret: this.config.clientSecret });
    const initial: AccessToken = {
      accessToken: saved?.accessToken ?? "",
      refreshToken,
      scope: saved?.scope ?? TWITCH_SCOPES,
      expiresIn: saved?.expiresAt ? Math.max(0, Math.floor((saved.expiresAt - Date.now()) / 1000)) : 0,
      obtainmentTimestamp: Date.now(),
    };
    auth.addUser(this.config.botUserId, initial, TWITCH_SCOPES);
    auth.onRefresh((_userId, token) => {
      if (!isCurrent()) return;
      void this.tokenStore.save({ accessToken: token.accessToken, refreshToken: token.refreshToken ?? undefined, scope: token.scope, expiresAt: token.expiresIn ? Date.now() + token.expiresIn * 1000 : undefined }, isCurrent)
        .catch((error) => log.error("Twitch OAuth 토큰 저장 실패:", error));
    });
    this.api = new ApiClient({ authProvider: auth });
    this.listener = new EventSubWsListener({ apiClient: this.api });
    // Twurple가 소켓을 재연결하고 구독을 다시 만든다. 모든 채널의 구독이 성공해야 준비된 상태다.
    const channels = new Set(this.config.broadcasterIds);
    const subscribed = new Set<string>();
    let ready = false;
    this.listener.onUserSocketReady(() => { ready = true; });
    this.listener.onUserSocketDisconnect(() => {
      if (!isCurrent()) return;
      ready = false;
      subscribed.clear();
      this.report?.("reconnecting", "Twitch 채팅 연결이 끊겨 다시 연결하고 있습니다.");
    });
    this.listener.onSubscriptionCreateSuccess((subscription) => {
      if (!isCurrent() || !ready) return;
      subscribed.add(subscription.id);
      if (subscribed.size === channels.size) this.report?.("connected");
    });
    this.listener.onSubscriptionCreateFailure((subscription) => {
      if (!isCurrent() || !ready) return;
      subscribed.delete(subscription.id);
      this.report?.("error", "Twitch 채팅 구독에 실패했습니다. 계정 권한과 방송 채널을 확인한 뒤 재연결하세요.");
    });
    this.listener.onRevoke((subscription) => {
      if (!isCurrent()) return;
      subscribed.delete(subscription.id);
      this.report?.("error", "Twitch 채팅 구독이 취소됐습니다. 계정 권한을 확인한 뒤 재연결하세요.");
    });
    for (const broadcasterId of channels) {
      this.listener.onChannelChatMessage(broadcasterId, this.config.botUserId, (event) => {
        if (!isCurrent() || event.chatterId === this.config.botUserId) return;
        this.handler?.({
          platform: "twitch", channelId: event.broadcasterId, author: event.chatterDisplayName || event.chatterName,
          authorId: event.chatterId, text: event.messageText,
          isPrivileged: event.hasBadge("broadcaster") || event.hasBadge("moderator"), raw: event,
        });
      });
    }
    this.listener.start();
    if (this.viewersEnabled) this.startViewerPolling();
  }

  async disconnect(): Promise<void> {
    this.generation += 1;
    const listener = this.listener;
    this.listener = undefined;
    this.api = undefined;
    this.stopViewerPolling();
    listener?.stop();
  }
  async send(channelId: string, text: string): Promise<void> {
    if (!this.api) throw new Error("Twitch가 연결되지 않았습니다.");
    if (!this.config.broadcasterIds.includes(channelId)) throw new Error("등록되지 않은 Twitch 채널입니다.");
    // 봇 계정을 sender로 명시(asUser). 미지정 시 sender_id가 broadcaster로 기본 설정돼
    // 봇 계정 ≠ 방송 채널일 때 송신이 실패한다.
    const result = await this.api.asUser(this.config.botUserId, (ctx) => ctx.chat.sendChatMessage(channelId, text));
    if (!result.isSent) throw new Error(result.dropReasonMessage ?? "Twitch가 채팅 전송을 거부했습니다.");
  }
  onStatus(handler: AdapterStatusHandler): void { this.report = handler; }
  onMessage(handler: (message: UnifiedMessage) => void): void { this.handler = handler; }
}
