import "dotenv/config";
import type { CredentialStore } from "./core/credentialStore.js";

export const PLACEHOLDER_DASHBOARD_TOKEN = "change-this-to-a-long-random-local-token";

export interface TwitchConfig { clientId: string; clientSecret: string; refreshToken?: string; broadcasterIds: string[]; botUserId: string; }
export interface ChzzkConfig { channelId: string; nidAuth?: string; nidSession?: string; }
export interface YouTubeConfig { clientId: string; clientSecret: string; redirectUri: string; pollingEnabled: boolean; pollMinMs?: number; }
export interface DashboardConfig { port: number; token: string; }
export interface AppConfig {
  prefix: string;
  youtubePollingEnabled?: boolean;
  youtubePollMinMs?: number;
  twitch?: TwitchConfig;
  chzzk?: ChzzkConfig;
  youtube?: YouTubeConfig;
  dashboard?: DashboardConfig;
}
export interface Broadcaster { id: string; login: string; }

export function isPlaceholderDashboardToken(token: string): boolean {
  return token.trim() === "" || token.trim() === PLACEHOLDER_DASHBOARD_TOKEN;
}

function csv(value: string | undefined): string[] { return (value ?? "").split(",").map((part) => part.trim()).filter(Boolean); }

function parsePositiveInt(value: string | undefined): number | undefined {
  const parsed = Math.floor(Number(value));
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export function loadConfig(): AppConfig {
  const env = process.env;
  const youtubePollingEnabled = env.YOUTUBE_POLLING_ENABLED !== "false";
  const youtubePollMinMs = parsePositiveInt(env.YOUTUBE_POLL_MIN_MS);
  const twitch = env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET && env.TWITCH_BOT_USER_ID && csv(env.TWITCH_BROADCASTER_IDS).length
    ? { clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET, refreshToken: env.TWITCH_REFRESH_TOKEN || undefined, botUserId: env.TWITCH_BOT_USER_ID, broadcasterIds: csv(env.TWITCH_BROADCASTER_IDS) } : undefined;
  const chzzk = env.CHZZK_CHANNEL_ID ? { channelId: env.CHZZK_CHANNEL_ID, nidAuth: env.CHZZK_NID_AUTH || undefined, nidSession: env.CHZZK_NID_SESSION || undefined } : undefined;
  const youtube = env.YOUTUBE_CLIENT_ID && env.YOUTUBE_CLIENT_SECRET && env.YOUTUBE_REDIRECT_URI
    ? { clientId: env.YOUTUBE_CLIENT_ID, clientSecret: env.YOUTUBE_CLIENT_SECRET, redirectUri: env.YOUTUBE_REDIRECT_URI, pollingEnabled: youtubePollingEnabled, pollMinMs: youtubePollMinMs } : undefined;
  const dashboard = env.DASHBOARD_TOKEN ? { port: Number(env.DASHBOARD_PORT ?? 3117), token: env.DASHBOARD_TOKEN } : undefined;
  return { prefix: env.COMMAND_PREFIX || "!", youtubePollingEnabled, youtubePollMinMs, twitch, chzzk, youtube, dashboard };
}

/** Applies persisted dashboard credentials field-by-field over legacy .env configuration. */
export function resolveConfig(env: AppConfig, credentials: CredentialStore): AppConfig {
  const saved = credentials.getAll();
  const broadcasters = parseBroadcasters(saved["twitch.broadcasters"]);
  const twitchClientId = saved["twitch.clientId"] ?? env.twitch?.clientId;
  const twitchClientSecret = saved["twitch.clientSecret"] ?? env.twitch?.clientSecret;
  const twitchBotUserId = saved["twitch.botUserId"] ?? env.twitch?.botUserId;
  const twitchIds = broadcasters.length ? broadcasters.map(({ id }) => id) : (env.twitch?.broadcasterIds ?? []);
  const chzzkChannelId = saved["chzzk.channelId"] ?? env.chzzk?.channelId;
  const youtubeClientId = saved["youtube.clientId"] ?? env.youtube?.clientId;
  const youtubeClientSecret = saved["youtube.clientSecret"] ?? env.youtube?.clientSecret;
  const youtubeRedirectUri = saved["youtube.redirectUri"] ?? env.youtube?.redirectUri ?? "http://127.0.0.1:3119/oauth/youtube";
  const youtubePollingEnabled = env.youtube?.pollingEnabled ?? env.youtubePollingEnabled ?? true;
  const youtubePollMinMs = env.youtube?.pollMinMs ?? env.youtubePollMinMs;
  return {
    prefix: env.prefix,
    youtubePollingEnabled,
    youtubePollMinMs,
    dashboard: env.dashboard,
    twitch: twitchClientId && twitchClientSecret && twitchBotUserId && twitchIds.length ? { clientId: twitchClientId, clientSecret: twitchClientSecret, botUserId: twitchBotUserId, broadcasterIds: twitchIds, refreshToken: env.twitch?.refreshToken } : undefined,
    chzzk: chzzkChannelId ? { channelId: chzzkChannelId, nidAuth: saved["chzzk.nidAuth"] ?? env.chzzk?.nidAuth, nidSession: saved["chzzk.nidSession"] ?? env.chzzk?.nidSession } : undefined,
    youtube: youtubeClientId && youtubeClientSecret ? { clientId: youtubeClientId, clientSecret: youtubeClientSecret, redirectUri: youtubeRedirectUri, pollingEnabled: youtubePollingEnabled, pollMinMs: youtubePollMinMs } : undefined,
  };
}

export function parseBroadcasters(value: string | undefined): Broadcaster[] {
  if (!value) return [];
  try { const parsed = JSON.parse(value) as unknown; return Array.isArray(parsed) ? parsed.filter((item): item is Broadcaster => Boolean(item) && typeof item === "object" && typeof (item as Broadcaster).id === "string" && typeof (item as Broadcaster).login === "string") : []; }
  catch { return []; }
}
