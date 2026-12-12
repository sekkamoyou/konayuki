export type Platform = "twitch" | "chzzk" | "youtube";
export type Custom = {
  id: number;
  trigger: string;
  aliases: string[];
  response: string;
  enabled: boolean;
  privilegedOnly: boolean;
  cooldownSec: number;
  platforms: Platform[];
};
export type Draft = Omit<Custom, "id">;
export type CommandForm = Omit<Draft, "aliases" | "enabled"> & { aliases: string };
export type Builtin = { name: string; aliases: string[]; description: string; enabled: boolean };
export type Settings = {
  prefix: string;
  platformEnabled: Record<Platform, boolean>;
  youtubePollingEnabled: boolean;
  viewerCountEnabled: boolean;
};
export type LiveStream = {
  liveChatId: string;
  broadcastId: string;
  title: string;
  thumbnailUrl?: string;
  startedAt?: string;
  enabled: boolean;
  polling: boolean;
};
export type Status = {
  active: boolean;
  uptimeMs: number;
  platforms: Record<Platform, { state: string; receivedMessages: number; viewers?: number; lastError?: string }>;
  youtubeQuota: {
    discoverCalls: number;
    viewerCalls: number;
    listCalls: number;
    insertCalls: number;
    estimatedUnits: number;
    day: string;
  };
  youtubeStreams: LiveStream[];
};
export type FeedItem = {
  key: number;
  platform: Platform;
  author: string;
  text: string;
  privileged: boolean;
  at: number;
};

export type Connection = {
  configured?: boolean;
  tokenPresent?: boolean;
  fields?: {
    clientId?: string;
    clientSecret?: { set: boolean };
    channelId?: string;
    nidAuth?: { set: boolean };
    nidSession?: { set: boolean };
    nickname?: string;
    redirectUri?: string;
    botLogin?: string;
    broadcasters?: Array<{ id: string; login: string }>;
  };
  status?: { state?: string };
};
export type Connections = Record<Platform, Connection>;
export type Toast = { id: number; text: string; kind: "ok" | "error" };

export const PLATFORMS: Platform[] = ["twitch", "chzzk", "youtube"];

export type Api = (path: string, options?: RequestInit) => Promise<unknown>;
export type Notify = (text: string, kind?: "ok" | "error") => void;
