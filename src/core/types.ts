export type Platform = "chzzk" | "twitch" | "youtube";

export interface UnifiedMessage {
  platform: Platform;
  channelId: string;
  author: string;
  authorId: string;
  text: string;
  isPrivileged: boolean;
  raw: unknown;
}

export type AdapterStatusHandler = (state: "connected" | "readonly" | "reconnecting" | "error", message?: string) => void;

export interface ChatAdapter {
  readonly platform: Platform;
  readonly canSend?: boolean;
  /** 연결 이후에도 소켓 상태가 바뀌는 어댑터는 실제 수신 준비 시점을 알린다. */
  onStatus?(handler: AdapterStatusHandler): void;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  send(channelId: string, text: string): Promise<void>;
  onMessage(handler: (msg: UnifiedMessage) => void): void;
}

export interface CommandContext {
  message: UnifiedMessage;
  args: string[];
  reply(text: string): Promise<void>;
}

export interface Command {
  name: string;
  aliases?: string[];
  description: string;
  privilegedOnly?: boolean;
  run(ctx: CommandContext): Promise<void> | void;
}
