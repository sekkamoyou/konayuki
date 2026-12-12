import { ChzzkClient, type ChzzkChat, type ChatEvent } from "chzzk";
import type { ChzzkConfig } from "../config.js";
import type { AdapterStatusHandler, ChatAdapter, UnifiedMessage } from "../core/types.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("chzzk");
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 60_000;

export const CHZZK_INVALID_COOKIE_MESSAGE = "쿠키가 유효하지 않습니다. 봇 계정으로 네이버에 다시 로그인한 뒤 NID_AUT / NID_SES를 다시 복사하세요.";

export interface ChzzkVerifiedUser {
  nickname: string;
  userIdHash: string;
}

export class ChzzkVerificationError extends Error {
  constructor(message: string, readonly status: 400 | 502) { super(message); }
}

export async function verifyChzzkLogin(nidAuth: string, nidSession: string): Promise<ChzzkVerifiedUser> {
  try {
    const client = new ChzzkClient({ nidAuth, nidSession });
    const response = await client.fetch(`${client.options.baseUrls!.gameBaseUrl}/v1/user/getUserStatus`, { signal: AbortSignal.timeout(10_000) });
    if (response.status === 401 || response.status === 403) throw new ChzzkVerificationError(CHZZK_INVALID_COOKIE_MESSAGE, 400);
    if (!response.ok) throw new Error();
    const { content, code } = await response.json() as { content?: { userIdHash?: unknown; nickname?: unknown }; code?: number };
    if (code === 401 || code === 403) throw new ChzzkVerificationError(CHZZK_INVALID_COOKIE_MESSAGE, 400);
    if (typeof code === "number" && code >= 500) throw new Error();
    if (typeof content?.userIdHash !== "string" || !content.userIdHash) throw new ChzzkVerificationError(CHZZK_INVALID_COOKIE_MESSAGE, 400);
    return { nickname: typeof content.nickname === "string" && content.nickname ? content.nickname : content.userIdHash, userIdHash: content.userIdHash };
  } catch (error) {
    if (error instanceof ChzzkVerificationError) throw error;
    throw new ChzzkVerificationError("CHZZK 로그인 확인 서버에 연결하지 못했습니다. 잠시 후 다시 시도하세요.", 502);
  }
}

// 방송자/매니저 역할 → 권한 있음
const PRIVILEGED_ROLES = new Set([
  "streamer",
  "manager",
  "streaming_channel_manager",
  "streaming_chat_manager",
]);

// shortcut: SDK가 핸드셰이크 취소와 소켓 오류 이벤트를 제공하면 비공개 멤버 접근을 없앤다.
function chatTransport(chat: ChzzkChat) {
  return chat as unknown as {
    ws?: { close(): void; on(event: "error", handler: () => void): void };
    stopPolling(): void;
    stopPingTimer(): void;
  };
}

async function closeChat(chat: ChzzkChat): Promise<void> {
  const transport = chatTransport(chat);
  transport.stopPolling();
  transport.stopPingTimer();
  if (chat.connected) await chat.disconnect();
  else transport.ws?.close();
}

/**
 * CHZZK 비공식 API 어댑터.
 *
 * ⚠️ 공식 CHZZK API는 "인증한 계정 본인 채널"로만 채팅 전송이 가능해,
 *    방송 계정과 다른 별도 봇 계정으로는 응답할 수 없다.
 *    별도 봇 계정 운용을 위해 비공식(네이버 로그인 쿠키) 방식을 사용한다.
 *    이 방식은 네이버 정책상 계정 보호조치(정지) 위험이 있다.
 *
 * nidAuth/nidSession = 봇 계정의 네이버 쿠키. channelId = 붙을 방송 채널.
 * 쿠키가 없으면 익명 읽기 전용으로 동작한다.
 */
export class ChzzkAdapter implements ChatAdapter {
  readonly platform = "chzzk" as const;
  private writable = false;
  private retryTimer?: NodeJS.Timeout;
  private retryDelay = RETRY_MIN_MS;
  private report?: AdapterStatusHandler;
  private generation = 0;
  private chat?: ChzzkChat;
  private handler?: (message: UnifiedMessage) => void;

  constructor(
    private readonly config: ChzzkConfig,
    /** 동시 시청자 수 보고. 채팅 이벤트에 함께 오므로 추가 호출이 없다. */
    private readonly viewerReporter: (viewers: number | undefined) => void = () => {},
    /** 쿠키 만료 등 전송 불가 상태를 대시보드에 알린다. */
    private readonly statusReporter: (message: string) => void = () => {},
  ) {}

  get canSend(): boolean { return this.writable; }
  onStatus(handler: AdapterStatusHandler): void { this.report = handler; }

  async connect(): Promise<void> {
    clearTimeout(this.retryTimer);
    const generation = ++this.generation;
    const isCurrent = () => this.generation === generation;
    let userIdHash: string | undefined;
    let loginError: string | undefined;
    this.writable = false;
    if (this.config.nidAuth && this.config.nidSession) {
      try {
        const verified = await verifyChzzkLogin(this.config.nidAuth, this.config.nidSession);
        if (!isCurrent()) return;
        userIdHash = verified.userIdHash;
        log.info(`CHZZK 로그인 확인: ${verified.nickname}`);
      } catch (error) {
        if (!isCurrent()) return;
        loginError = error instanceof Error ? error.message : CHZZK_INVALID_COOKIE_MESSAGE;
        this.statusReporter(loginError);
      }
    }
    const client = new ChzzkClient(userIdHash ? { nidAuth: this.config.nidAuth, nidSession: this.config.nidSession } : {});
    const chat = client.chat({ channelId: this.config.channelId });
    this.chat = chat;

    const connected = () => {
      if (!isCurrent()) return;
      this.retryDelay = RETRY_MIN_MS;
      this.writable = Boolean(userIdHash);
      if (loginError) this.report?.("error", loginError);
      else this.report?.(this.writable ? "connected" : "readonly");
      log.info(`채팅 연결: ${this.config.channelId}${this.canSend ? " (봇 계정)" : " (읽기 전용 — 전송 불가)"}`);
    };
    chat.on("connect", connected);
    chat.on("reconnect", connected);

    chat.on("chat", (event: ChatEvent) => {
      // 접속 직후 로드되는 과거 채팅은 무시 — 재시작 시 과거 명령어 재실행 방지.
      if (!isCurrent() || event.isRecent) return;
      if (typeof event.memberCount === "number") this.viewerReporter(event.memberCount);
      const profile = event.profile;
      if (userIdHash && profile?.userIdHash === userIdHash) return;
      this.handler?.({
        platform: "chzzk",
        channelId: this.config.channelId,
        author: profile?.nickname ?? "익명",
        authorId: profile?.userIdHash ?? "",
        text: event.message,
        isPrivileged: profile ? PRIVILEGED_ROLES.has(profile.userRoleCode) : false,
        raw: event,
      });
    });

    const retry = () => {
      if (!isCurrent()) return;
      // SDK의 소켓 오류와 종료 알림이 연이어 도착해도 한 번만 재시도한다.
      this.generation += 1;
      this.writable = false;
      this.chat = undefined;
      this.viewerReporter(undefined);
      this.report?.("reconnecting", "CHZZK 채팅 연결이 끊겨 다시 연결하고 있습니다.");
      void closeChat(chat).catch((error) => log.warn("소켓 종료 실패:", error));
      this.retryTimer = setTimeout(() => {
        this.report?.("reconnecting");
        void this.connect().catch((error) => log.warn("채팅 재연결 실패:", error));
      }, this.retryDelay);
      this.retryDelay = Math.min(this.retryDelay * 2, RETRY_MAX_MS);
    };
    chat.on("disconnect", retry);

    const connect = chat.connect.bind(chat);
    // 방송 채팅방 ID가 바뀌면 SDK도 같은 connect를 호출한다.
    let initial = true;
    chat.connect = async () => {
      if (!isCurrent()) return;
      if (!initial) {
        this.writable = false;
        this.report?.("reconnecting");
      }
      try { await connect(); }
      catch (error) {
        if (!isCurrent()) return;
        retry();
        if (initial) throw error;
        return;
      }
      initial = false;
      chatTransport(chat).ws?.on("error", retry);
      if (!isCurrent()) await closeChat(chat);
    };
    await chat.connect();
  }

  async disconnect(): Promise<void> {
    this.generation += 1;
    clearTimeout(this.retryTimer);
    this.retryDelay = RETRY_MIN_MS;
    this.writable = false;
    const chat = this.chat;
    this.chat = undefined;
    if (chat) await closeChat(chat);
  }

  async send(channelId: string, text: string): Promise<void> {
    const chat = this.chat;
    if (!chat) throw new Error("CHZZK 채팅이 연결되지 않았습니다.");
    if (channelId !== this.config.channelId) throw new Error("등록되지 않은 CHZZK 채널입니다.");
    if (!this.canSend) throw new Error("CHZZK 채팅을 보낼 수 없는 상태입니다.");
    try {
      await chat.sendChat(text);
    } catch (error) {
      const message = `CHZZK 채팅 전송 실패: ${error instanceof Error ? error.message : String(error)}`;
      if (this.chat === chat) {
        this.statusReporter(message);
        this.report?.("error", message);
      }
      throw error;
    }
  }

  onMessage(handler: (message: UnifiedMessage) => void): void {
    this.handler = handler;
  }
}
