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

export interface ChatAdapter {
  readonly platform: Platform;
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
