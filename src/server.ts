import { createHash, timingSafeEqual } from "node:crypto";
import type { Server } from "node:http";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { TWITCH_SCOPES } from "./adapters/twitch.js";
import { ChzzkVerificationError, verifyChzzkLogin } from "./adapters/chzzk.js";
import { isPlaceholderDashboardToken, parseBroadcasters, type AppConfig, type DashboardConfig } from "./config.js";
import { parseChzzkCookieBlob } from "./core/chzzkCookies.js";
import type { Bot } from "./core/bot.js";
import type { CommandStore, CommandSettings } from "./core/commandStore.js";
import { CommandRouter } from "./core/commandRouter.js";
import { assertNoCommandConflicts, parseCommand } from "./core/commandValidation.js";
import { parseSettings, parseBackup, type Backup } from "./core/backup.js";
import { parseSchedule, targets } from "./core/schedules.js";
import type { CredentialStore } from "./core/credentialStore.js";
import { OAuthStateRegistry } from "./core/oauthState.js";
import { TokenStore } from "./core/tokenStore.js";
import { AUTH_EXPIRED_MESSAGE, beginAuthorization } from "./core/youtubeAuth.js";
import type { Platform, UnifiedMessage } from "./core/types.js";

const PLATFORMS: Platform[] = ["twitch", "chzzk", "youtube"];

export interface DashboardHooks {
  onYouTubePollingChange?: (enabled: boolean) => void;
  onYouTubeStreamToggle?: (liveChatId: string, enabled: boolean) => boolean;
  onViewerCountChange?: (enabled: boolean) => void;
  credentials: CredentialStore;
  getConfig(): AppConfig;
  detachPlatform(platform: Platform): Promise<void>;
  reconnectPlatform(platform: Platform): Promise<{ ok: boolean; error?: string }>;
}

export interface DashboardServer {
  close(): Promise<void>;
}

export function startDashboard(config: DashboardConfig, bot: Bot, store: CommandStore, hooks: DashboardHooks): Promise<DashboardServer> {
  if (isPlaceholderDashboardToken(config.token)) {
    return Promise.reject(new Error("DASHBOARD_TOKEN이 기본 예시값입니다. .env에서 안전한 랜덤 문자열로 변경하세요."));
  }
  const app = express();
  const twitchStates = new OAuthStateRegistry();
  const authEpoch: Record<Platform, number> = { twitch: 0, chzzk: 0, youtube: 0 };
  const sseClients = new Map<Response, () => void>();
  const tokenDigest = createHash("sha256").update(config.token).digest();
  let twitchExchange: AbortController | undefined;
  let youtubeAuthorization: ReturnType<typeof beginAuthorization> | undefined;
  let boundPort = config.port;
  const invalidate = (platform: Platform) => {
    authEpoch[platform] += 1;
    if (platform === "twitch") {
      twitchStates.clear();
      twitchExchange?.abort();
      twitchExchange = undefined;
    }
    if (platform === "youtube") {
      youtubeAuthorization?.cancel();
      youtubeAuthorization = undefined;
    }
  };
  app.use((request, response, next) => {
    const host = request.get("host");
    if (!isAllowedLoopbackHost(host, boundPort)) {
      response.status(403).type("text/plain; charset=utf-8").send("forbidden host");
      return;
    }
    next();
  });
  const auth = (request: Request, response: Response, next: NextFunction) => {
    const header = request.get("authorization");
    const allowQueryToken = request.method === "GET" && request.path === "/events";
    const queryToken = allowQueryToken && typeof request.query.token === "string" ? request.query.token : undefined;
    const token = header === undefined ? queryToken : /^Bearer\s+(.+)$/i.exec(header)?.[1];
    if (!token || !timingSafeEqual(createHash("sha256").update(token).digest(), tokenDigest)) { response.status(401).json({ error: "unauthorized" }); return; }
    next();
  };
  app.use("/api", auth);
  app.use("/api/backup", express.json({ limit: "5mb" }));
  app.use("/api", express.json());
  app.get("/api/connect", async (_request, response) => response.json(await connectionStatus(hooks.credentials, hooks.getConfig(), bot, boundPort)));
  app.put("/api/connect/:platform", async (request, response) => {
    if (!isPlatform(request.params.platform)) { response.sendStatus(404); return; }
    const platform = request.params.platform;
    if (platform !== "chzzk") invalidate(platform);
    const epoch = authEpoch[platform];
    const current = hooks.getConfig();
    try {
      const values = await parseConnectionUpdate(platform, request.body, hooks.credentials, current);
      if (platform === "chzzk" && ("chzzk.nidAuth" in values || "chzzk.nidSession" in values)) {
        const nextAuth = values["chzzk.nidAuth"] ?? hooks.credentials.get("chzzk.nidAuth") ?? current.chzzk?.nidAuth ?? "";
        const nextSession = values["chzzk.nidSession"] ?? hooks.credentials.get("chzzk.nidSession") ?? current.chzzk?.nidSession ?? "";
        if (!nextAuth && !nextSession) {
          values["chzzk.nickname"] = "";
        } else if (!nextAuth || !nextSession) {
          throw new Error("NID_AUT와 NID_SES를 모두 입력해야 합니다.");
        } else {
          const verified = await verifyChzzkLogin(nextAuth, nextSession);
          values["chzzk.nidAuth"] = nextAuth;
          values["chzzk.nidSession"] = nextSession;
          values["chzzk.nickname"] = verified.nickname;
        }
      }
      if (epoch !== authEpoch[platform]) {
        response.status(409).json({ error: "연결 설정이 변경됐습니다. 새로고침 후 다시 시도하세요." });
        return;
      }
      if (Object.keys(values).length > 0) {
        hooks.credentials.set(values);
        if (platform === "chzzk") authEpoch.chzzk += 1;
      }
      response.json(await connectionStatus(hooks.credentials, hooks.getConfig(), bot, boundPort));
    } catch (error) { response.status(error instanceof ChzzkVerificationError ? error.status : 400).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.delete("/api/connect/:platform", async (request, response) => {
    if (!isPlatform(request.params.platform)) { response.sendStatus(404); return; }
    const platform = request.params.platform;
    invalidate(platform);
    try {
      if (platform !== "chzzk") rmSync(`./.tokens/${platform}.json`, { force: true });
      hooks.credentials.clearPrefix(`${platform}.`);
    } finally {
      await hooks.detachPlatform(platform);
    }
    response.sendStatus(204);
  });
  app.post("/api/connect/:platform/reconnect", async (request, response) => {
    if (!isPlatform(request.params.platform)) { response.sendStatus(404); return; }
    response.json(await hooks.reconnectPlatform(request.params.platform));
  });
  app.post("/api/connect/twitch/authorize", (_request, response) => {
    const clientId = hooks.credentials.get("twitch.clientId") ?? hooks.getConfig().twitch?.clientId;
    if (!clientId) { response.status(400).json({ error: "Twitch Client ID를 먼저 저장하세요." }); return; }
    invalidate("twitch");
    const state = twitchStates.create();
    response.json({ url: `https://id.twitch.tv/oauth2/authorize?${new URLSearchParams({ client_id: clientId, redirect_uri: twitchRedirectUri(boundPort), response_type: "code", scope: TWITCH_SCOPES.join(" "), state, force_verify: "true" })}` });
  });
  app.post("/api/connect/youtube/authorize", async (_request, response) => {
    const current = hooks.getConfig().youtube;
    if (!current) { response.status(400).json({ error: "YouTube Client ID와 Client Secret을 먼저 저장하세요." }); return; }
    invalidate("youtube");
    const epoch = authEpoch.youtube;
    const isCurrent = () => authEpoch.youtube === epoch;
    try {
      youtubeAuthorization = beginAuthorization(current);
      const pending = youtubeAuthorization;
      void pending.completion
        .then(async (token) => {
          if (!isCurrent()) return;
          await hooks.detachPlatform("youtube");
          if (!isCurrent()) return;
          await new TokenStore("./.tokens/youtube.json").save(token, isCurrent);
          if (!isCurrent()) return;
          await hooks.reconnectPlatform("youtube");
        })
        .catch((error) => {
          if (isCurrent()) bot.state.setPlatform("youtube", "error", error);
        })
        .finally(() => { if (youtubeAuthorization === pending) youtubeAuthorization = undefined; });
      await pending.ready;
      if (!isCurrent()) { response.status(409).json({ error: "YouTube 인증을 취소했습니다." }); return; }
      response.json({ url: pending.url, consentWarning: AUTH_EXPIRED_MESSAGE });
    } catch (error) { response.status(isCurrent() ? 400 : 409).json({ error: error instanceof Error ? error.message : String(error) }); }
  });
  app.get("/oauth/twitch", async (request, response) => {
    if (!twitchStates.consume(typeof request.query.state === "string" ? request.query.state : undefined)) { response.status(400).type("text/plain; charset=utf-8").send("유효하지 않거나 만료된 OAuth state입니다."); return; }
    if (request.query.error || typeof request.query.code !== "string" || !request.query.code) { response.status(400).type("text/plain; charset=utf-8").send("Twitch 인증이 취소되었거나 거부되었습니다."); return; }
    const epoch = authEpoch.twitch;
    const isCurrent = () => authEpoch.twitch === epoch;
    const cancelled = () => response.status(409).type("text/plain; charset=utf-8").send("Twitch 인증을 취소했습니다.");
    const exchange = new AbortController();
    twitchExchange = exchange;
    try {
      const { clientId, clientSecret } = getTwitchOAuthCredentials(hooks.credentials, hooks.getConfig());
      const tokenResponse = await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", signal: exchange.signal, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, code: request.query.code, grant_type: "authorization_code", redirect_uri: twitchRedirectUri(boundPort) }) });
      if (!tokenResponse.ok) throw new Error("Twitch 토큰 교환 실패");
      const token = await tokenResponse.json() as { access_token: string; refresh_token: string; expires_in: number; scope: string[] };
      if (!isCurrent()) { cancelled(); return; }
      const userResponse = await fetch("https://api.twitch.tv/helix/users", { signal: exchange.signal, headers: { Authorization: `Bearer ${token.access_token}`, "Client-Id": clientId } });
      if (!userResponse.ok) throw new Error("Twitch 봇 계정 조회에 실패했습니다.");
      const user = (await userResponse.json() as { data?: Array<{ id: string; login: string }> }).data?.[0];
      if (!user) throw new Error("Twitch 봇 계정을 조회하지 못했습니다.");
      if (!isCurrent()) { cancelled(); return; }
      await hooks.detachPlatform("twitch");
      if (!isCurrent()) { cancelled(); return; }
      await new TokenStore("./.tokens/twitch.json").save({ accessToken: token.access_token, refreshToken: token.refresh_token, expiresAt: Date.now() + token.expires_in * 1000, scope: token.scope }, isCurrent);
      if (!isCurrent()) { cancelled(); return; }
      hooks.credentials.set({ "twitch.botUserId": user.id, "twitch.botLogin": user.login });
      const connection = await hooks.reconnectPlatform("twitch");
      if (!isCurrent()) { cancelled(); return; }
      if (!connection.ok) throw new Error(connection.error ?? "Twitch 연결 실패");
      response.type("text/plain; charset=utf-8").send("Twitch 인증 완료. 대시보드에서 채팅 연결 상태를 확인하세요.");
    } catch (error) {
      if (!isCurrent()) { cancelled(); return; }
      response.status(500).type("text/plain; charset=utf-8").send(error instanceof Error ? error.message : "Twitch 연결 실패");
    } finally {
      if (twitchExchange === exchange) twitchExchange = undefined;
    }
  });
  app.get("/api/status", (_request, response) => response.json({ ...bot.state.snapshot(), active: bot.active }));
  app.put("/api/bot/active", async (request, response) => {
    if (typeof request.body.active !== "boolean") { response.status(400).json({ error: "active must be boolean" }); return; }
    await bot.setActive(request.body.active);
    response.json({ ...bot.state.snapshot(), active: bot.active });
  });
  const builtinCommands = () => bot.listBuiltins().map(({ command }) => command);
  app.get("/api/commands", (_request, response) => response.json({ custom: store.listCustom(), builtin: bot.listBuiltins().map(({ command, enabled }) => ({ name: command.name, aliases: command.aliases ?? [], description: command.description, enabled })) }));
  app.post("/api/commands", (request, response) => {
    const input = parseCommand(request.body);
    if (!input) { response.status(400).json({ error: "invalid command" }); return; }
    try {
      assertNoCommandConflicts(input, store.listCustom(), builtinCommands());
      const command = store.createCustom(input);
      bot.reloadCustom();
      response.status(201).json(command);
    } catch (error) { response.status(409).json({ error: String(error) }); }
  });
  app.put("/api/commands/builtin/:name", (request, response) => { if (typeof request.body?.enabled !== "boolean" || !builtinCommands().some((command) => command.name === request.params.name)) { response.sendStatus(400); return; } bot.setBuiltinEnabled(request.params.name, request.body.enabled); response.sendStatus(204); });
  app.put("/api/commands/:id", (request, response) => {
    const input = parseCommand(request.body); if (!input) { response.status(400).json({ error: "invalid command" }); return; }
    const id = Number(request.params.id);
    if (!store.getCustom(id)) { response.sendStatus(404); return; }
    try {
      assertNoCommandConflicts(input, store.listCustom().filter((item) => item.id !== id), builtinCommands());
      const command = store.updateCustom(id, input);
      bot.reloadCustom();
      response.json(command);
    } catch (error) { response.status(409).json({ error: String(error) }); }
  });
  app.delete("/api/commands/:id", (request, response) => { const removed = store.deleteCustom(Number(request.params.id)); bot.reloadCustom(); response.sendStatus(removed ? 204 : 404); });
  const currentSettings = () => {
    const current = hooks.getConfig();
    return store.getSettings(current.prefix, current.youtubePollingEnabled ?? true);
  };
  const applySettings = (settings: CommandSettings) => {
    bot.setPrefix(settings.prefix);
    hooks.onYouTubePollingChange?.(settings.youtubePollingEnabled);
    hooks.onViewerCountChange?.(settings.viewerCountEnabled);
  };
  app.get("/api/settings", (_request, response) => response.json(currentSettings()));
  app.put("/api/settings", (request, response) => {
    const settings = parseSettings(request.body);
    if (!settings) { response.status(400).json({ error: "접두사와 설정값을 확인하세요." }); return; }
    store.setSettings(settings);
    applySettings(settings);
    response.json(settings);
  });
  app.post("/api/preview", async (request, response) => {
    const { text, platform, author, channelId, isPrivileged } = request.body ?? {};
    if (!isPlatform(platform) || typeof text !== "string" || typeof author !== "string" ||
        typeof channelId !== "string" || typeof isPrivileged !== "boolean") { response.sendStatus(400); return; }
    const router = new CommandRouter(currentSettings().prefix);
    for (const { command, enabled } of bot.listBuiltins()) {
      router.register(command);
      router.setBuiltinEnabled(command.name, enabled);
    }
    router.replaceCustom(store.listCustom());
    const replies: string[] = [];
    const handled = await router.handle({ text, platform, author, channelId, isPrivileged, authorId: "preview", raw: null },
      async (reply) => { replies.push(reply); });
    response.json({ handled, replies });
  });
  app.get("/api/backup", (_request, response) => {
    const backup: Backup = {
      version: 1, settings: currentSettings(),
      custom: store.listCustom().map(({ id: _id, ...command }) => command),
      builtin: Object.fromEntries(bot.listBuiltins().map(({ command, enabled }) => [command.name, enabled])),
    };
    response.set("Cache-Control", "no-store").json(backup);
  });
  app.put("/api/backup", (request, response) => {
    let backup: Backup;
    try { backup = parseBackup(request.body, builtinCommands()); }
    catch (error) { response.status(400).json({ error: String(error) }); return; }
    store.restore(backup.settings, backup.custom, backup.builtin);
    bot.reloadCommands();
    applySettings(backup.settings);
    response.sendStatus(204);
  });
  app.get("/api/schedules", (_request, response) => {
    response.json({ targets: targets(hooks.getConfig(), bot), schedules: store.schedules.list() });
  });
  app.post("/api/schedules", (request, response) => {
    const input = parseSchedule(request.body, targets(hooks.getConfig(), bot));
    if (!input) { response.status(400).json({ error: "채팅방, 메시지, 미래의 예약 시각과 반복 간격을 확인하세요." }); return; }
    store.schedules.add(input);
    response.sendStatus(204);
  });
  app.delete("/api/schedules/:id", (request, response) => {
    response.sendStatus(store.schedules.remove(Number(request.params.id)) ? 204 : 404);
  });
  app.put("/api/youtube/streams/:liveChatId", (request, response) => {
    if (typeof request.body.enabled !== "boolean") { response.status(400).json({ error: "enabled must be boolean" }); return; }
    const applied = hooks.onYouTubeStreamToggle?.(request.params.liveChatId, request.body.enabled) ?? false;
    if (!applied) { response.status(404).json({ error: "진행 중인 방송에서 찾을 수 없음" }); return; }
    response.sendStatus(204);
  });
  app.get("/api/events", (_request, response) => {
    response.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" }).flushHeaders();
    const publishState = (snapshot = bot.state.snapshot()) => response.write(`event: status\ndata: ${JSON.stringify({ ...snapshot, active: bot.active })}\n\n`);
    const publishMessage = (message: UnifiedMessage) => response.write(`event: message\ndata: ${JSON.stringify(toPublicMessage(message))}\n\n`);
    publishState(); bot.state.on("change", publishState); bot.state.on("message", publishMessage);
    const unsubscribe = () => {
      sseClients.delete(response);
      bot.state.off("change", publishState);
      bot.state.off("message", publishMessage);
    };
    sseClients.set(response, unsubscribe);
    response.once("close", unsubscribe);
  });
  const web = join(process.cwd(), "web", "dist");
  if (existsSync(web)) { app.use(express.static(web)); app.get("/{*splat}", (_request, response) => response.sendFile(join(web, "index.html"))); }
  return startLoopbackServers(app, config.port, (actualPort) => { boundPort = actualPort; }, () => {
    for (const platform of PLATFORMS) invalidate(platform);
    for (const [client, unsubscribe] of sseClients) {
      unsubscribe();
      client.end();
    }
  });
}

function toPublicMessage(message: UnifiedMessage): Omit<UnifiedMessage, "raw"> {
  return {
    platform: message.platform,
    channelId: message.channelId,
    author: message.author,
    authorId: message.authorId,
    text: message.text,
    isPrivileged: message.isPrivileged,
  };
}

function isAllowedLoopbackHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const normalized = host.toLowerCase();
  const allowed = new Set([`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`]);
  if (port === 80) {
    allowed.add("localhost");
    allowed.add("127.0.0.1");
    allowed.add("[::1]");
  }
  return allowed.has(normalized);
}

function closeServer(server: Server): Promise<void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  server.close(() => resolve());
  server.closeAllConnections?.();
  return promise;
}

async function startLoopbackServers(app: Express, port: number, onBound: (actualPort: number) => void, onClosing: () => void): Promise<DashboardServer> {
  const ipv4 = app.listen(port, "127.0.0.1");
  await new Promise<void>((resolve, reject) => {
    ipv4.once("listening", resolve);
    ipv4.once("error", reject);
  });
  const actualPort = (ipv4.address() as { port: number }).port;
  onBound(actualPort);
  const ipv6 = app.listen(actualPort, "::1");
  await new Promise<void>((resolve) => {
    ipv6.once("listening", resolve);
    ipv6.once("error", (error) => {
      console.warn(`[dashboard] IPv6 loopback(::1) 바인딩을 건너뜁니다: ${error.message}`);
      resolve();
    });
  });
  let closing: Promise<void> | undefined;
  return {
    close: () => {
      closing ??= (async () => {
        onClosing();
        await Promise.all([closeServer(ipv4), closeServer(ipv6)]);
      })();
      return closing;
    },
  };
}

export function getTwitchOAuthCredentials(credentials: CredentialStore, config: AppConfig): { clientId: string; clientSecret: string } {
  const clientId = credentials.get("twitch.clientId") ?? config.twitch?.clientId;
  const clientSecret = credentials.get("twitch.clientSecret") ?? config.twitch?.clientSecret;
  if (!clientId || !clientSecret) throw new Error("Twitch Client ID/Secret이 없습니다.");
  return { clientId, clientSecret };
}

function isPlatform(value: string): value is Platform { return PLATFORMS.includes(value as Platform); }

export const twitchRedirectUri = (port: number): string => `http://localhost:${port}/oauth/twitch`;

function secretStatus(value: string | undefined): { set: boolean } {
  return { set: Boolean(value) };
}

async function connectionStatus(credentials: CredentialStore, config: AppConfig, bot: Bot, port: number): Promise<Record<Platform, unknown>> {
  const saved = credentials.getAll();
  const twitchBroadcasters = parseBroadcasters(saved["twitch.broadcasters"]);
  const status = bot.state.snapshot().platforms;
  const tokenPresent = async (platform: Platform) => existsSync(`./.tokens/${platform}.json`);
  return {
    twitch: { configured: Boolean(config.twitch), source: saved["twitch.clientId"] || saved["twitch.clientSecret"] ? "db" : config.twitch ? "env" : "none", tokenPresent: await tokenPresent("twitch"), fields: { clientId: saved["twitch.clientId"] ?? config.twitch?.clientId ?? "", clientSecret: secretStatus(saved["twitch.clientSecret"] ?? config.twitch?.clientSecret), botLogin: saved["twitch.botLogin"], broadcasters: twitchBroadcasters, redirectUri: twitchRedirectUri(port) }, status: status.twitch },
    chzzk: { configured: Boolean(config.chzzk), source: saved["chzzk.channelId"] || saved["chzzk.nidAuth"] || saved["chzzk.nidSession"] ? "db" : config.chzzk ? "env" : "none", tokenPresent: false, fields: { channelId: saved["chzzk.channelId"] ?? config.chzzk?.channelId ?? "", nidAuth: secretStatus(saved["chzzk.nidAuth"] ?? config.chzzk?.nidAuth), nidSession: secretStatus(saved["chzzk.nidSession"] ?? config.chzzk?.nidSession), nickname: saved["chzzk.nickname"] }, status: status.chzzk },
    youtube: { configured: Boolean(config.youtube), source: saved["youtube.clientId"] || saved["youtube.clientSecret"] ? "db" : config.youtube ? "env" : "none", tokenPresent: await tokenPresent("youtube"), fields: { clientId: saved["youtube.clientId"] ?? config.youtube?.clientId ?? "", clientSecret: secretStatus(saved["youtube.clientSecret"] ?? config.youtube?.clientSecret), redirectUri: saved["youtube.redirectUri"] ?? config.youtube?.redirectUri ?? "" }, status: status.youtube },
  };
}

async function parseConnectionUpdate(platform: Platform, body: unknown, credentials: CredentialStore, config: AppConfig): Promise<Record<string, string>> {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("잘못된 입력입니다.");
  const input = body as Record<string, unknown>;
  const string = (key: string) => typeof input[key] === "string" ? input[key].trim() : undefined;
  if (platform === "chzzk") {
    const channelId = string("channelId");
    if (channelId !== undefined && channelId !== "" && !/^[0-9a-f]{32}$/i.test(channelId)) throw new Error("CHZZK channelId는 32자리 hex여야 합니다.");
    const blob = string("cookieBlob");
    const parsed = blob ? parseChzzkCookieBlob(blob) : {};
    const nidAuth = blob ? string("nidAuth") || parsed.nidAuth : string("nidAuth");
    const nidSession = blob ? string("nidSession") || parsed.nidSession : string("nidSession");
    if (blob && (!nidAuth || !nidSession)) throw new Error(`쿠키 문자열에 ${!nidAuth ? "NID_AUT" : "NID_SES"}가 없습니다.`);
    return Object.fromEntries(Object.entries({ "chzzk.channelId": channelId, "chzzk.nidAuth": nidAuth, "chzzk.nidSession": nidSession }).filter(([, value]) => value !== undefined)) as Record<string, string>;
  }
  if (platform === "youtube") return Object.fromEntries(Object.entries({ "youtube.clientId": string("clientId"), "youtube.clientSecret": string("clientSecret"), "youtube.redirectUri": string("redirectUri") }).filter(([, value]) => value !== undefined)) as Record<string, string>;
  const updatedClientId = string("clientId");
  const updatedClientSecret = string("clientSecret");
  const clientId = updatedClientId ?? credentials.get("twitch.clientId") ?? config.twitch?.clientId;
  const clientSecret = updatedClientSecret ?? credentials.get("twitch.clientSecret") ?? config.twitch?.clientSecret;
  const broadcasterLogins = string("broadcasters");
  const entries: Record<string, string> = {};
  if (updatedClientId !== undefined) entries["twitch.clientId"] = updatedClientId;
  if (updatedClientSecret !== undefined) entries["twitch.clientSecret"] = updatedClientSecret;
  if (Object.keys(entries).length) credentials.set(entries);
  if (broadcasterLogins === undefined) return entries;
  if (broadcasterLogins === "") {
    entries["twitch.broadcasters"] = "";
    return entries;
  }
  if (!clientId || !clientSecret) throw new Error("방송 채널을 해석하려면 Twitch Client ID/Secret이 필요합니다.");
  const access = await fetch("https://id.twitch.tv/oauth2/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }) });
  if (!access.ok) throw new Error("Twitch 앱 토큰을 발급하지 못했습니다.");
  const appToken = (await access.json() as { access_token: string }).access_token;
  const logins = broadcasterLogins.split(",").map((value) => value.trim()).filter(Boolean);
  const users = await fetch(`https://api.twitch.tv/helix/users?${logins.map((login) => `login=${encodeURIComponent(login)}`).join("&")}`, { headers: { Authorization: `Bearer ${appToken}`, "Client-Id": clientId } });
  if (!users.ok) throw new Error("Twitch 채널 목록 조회에 실패했습니다.");
  const data = (await users.json() as { data?: Array<{ id: string; login: string }> }).data ?? [];
  const found = new Map(data.map((user) => [user.login.toLowerCase(), user]));
  const missing = logins.filter((login) => !found.has(login.toLowerCase()));
  if (missing.length) throw new Error(`찾지 못한 Twitch 채널: ${missing.join(", ")}`);
  entries["twitch.broadcasters"] = JSON.stringify(logins.map((login) => found.get(login.toLowerCase())!));
  return entries;
}
