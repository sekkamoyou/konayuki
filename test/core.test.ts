import { auth as googleAuth } from "@googleapis/youtube";
import Database from "better-sqlite3";
import { ChzzkChat } from "chzzk";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { CommandStore } from "../src/core/commandStore.js";
import { CredentialStore } from "../src/core/credentialStore.js";
import { parseChzzkCookieBlob } from "../src/core/chzzkCookies.js";
import { loadConfig, PLACEHOLDER_DASHBOARD_TOKEN, resolveConfig } from "../src/config.js";
import { builtinCommands } from "../src/commands/index.js";
import { AdapterFactory } from "../src/core/adapterFactory.js";
import { OAuthStateRegistry } from "../src/core/oauthState.js";
import { Bot } from "../src/core/bot.js";
import { getTwitchOAuthCredentials, startDashboard, twitchRedirectUri } from "../src/server.js";
import { CommandRouter } from "../src/core/commandRouter.js";
import { StateStore, YOUTUBE_UNIT_COST } from "../src/core/state.js";
import { TokenStore } from "../src/core/tokenStore.js";
import type { UnifiedMessage } from "../src/core/types.js";
import { ChzzkAdapter } from "../src/adapters/chzzk.js";
import { YouTubeAdapter } from "../src/adapters/youtube.js";

const message: UnifiedMessage = { platform: "twitch", channelId: "channel", author: "Alice", authorId: "1", text: "!welcome hello", isPrivileged: false, raw: {} };

async function databaseFixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "konayuki-test-"));
  const stores: Array<{ close(): void }> = [];
  t.after(async () => {
    for (const store of stores) store.close();
    await rm(directory, { recursive: true, force: true });
  });
  const own = <T extends { close(): void }>(store: T): T => {
    stores.push(store);
    return store;
  };
  return { directory, own };
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", resolve);
  });
  const port = (probe.address() as { port: number }).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  return port;
}

test("TokenStore preserves OAuth token", async () => {
  const directory = await mkdtemp(join(tmpdir(), "konayuki-"));
  try {
    const store = new TokenStore(join(directory, "token.json"));
    const current = { accessToken: "access", refreshToken: "refresh", expiresAt: 123 };
    await store.save(current);
    let valid = true;
    const stale = store.save({ accessToken: "stale" }, () => valid);
    valid = false;
    await stale;
    assert.deepEqual(await store.load(), current);
    assert.deepEqual(await readdir(directory), ["token.json"]);
  }
  finally { await rm(directory, { recursive: true, force: true }); }
});

test("YouTube quota accumulates per call kind", () => {
  const state = new StateStore();
  state.recordYouTubeCall("discover");
  state.recordYouTubeCall("list");
  state.recordYouTubeCall("list");
  state.recordYouTubeCall("insert");
  const { youtubeQuota } = state.snapshot();
  assert.deepEqual(
    { discoverCalls: youtubeQuota.discoverCalls, listCalls: youtubeQuota.listCalls, insertCalls: youtubeQuota.insertCalls },
    { discoverCalls: 1, listCalls: 2, insertCalls: 1 },
  );
  assert.equal(
    youtubeQuota.estimatedUnits,
    YOUTUBE_UNIT_COST.discover + YOUTUBE_UNIT_COST.list * 2 + YOUTUBE_UNIT_COST.insert,
  );
});

test("YouTube discovery uses only broadcastStatus and stops on a bad request", async () => {
  const errors: string[] = [];
  const adapter = new YouTubeAdapter(
    { clientId: "id", clientSecret: "secret", redirectUri: "http://127.0.0.1:3119/oauth/youtube", pollingEnabled: true, pollMinMs: 20_000 },
    () => {},
    () => {},
    () => {},
    false,
    (message) => errors.push(message),
  );
  const internal = adapter as unknown as {
    api: { liveBroadcasts: { list(params: unknown): Promise<{ data: { items: [] } }> } };
    stopped: boolean;
    discover(): Promise<void>;
    startDiscovery(): void;
    discoverTimer?: NodeJS.Timeout;
  };
  let params: unknown;
  internal.stopped = false;
  internal.api = { liveBroadcasts: { list: async (value) => { params = value; return { data: { items: [] } }; } } };
  await internal.discover();
  assert.deepEqual(params, { part: ["snippet"], broadcastStatus: "active", maxResults: 50 });

  internal.api = { liveBroadcasts: { list: async () => { throw { response: { status: 400 }, message: "invalid filter" }; } } };
  internal.startDiscovery();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(internal.discoverTimer, undefined);
  assert.match(errors[0] ?? "", /invalid filter/);
});

test("active YouTube streams are reported with selection state", () => {
  const state = new StateStore();
  assert.deepEqual(state.snapshot().youtubeStreams, []);
  let changes = 0;
  state.on("change", () => (changes += 1));

  const streams = [
    { liveChatId: "chat-a", broadcastId: "b-a", title: "메인", thumbnailUrl: "https://i.ytimg.com/a.jpg", enabled: true, polling: true },
    { liveChatId: "chat-b", broadcastId: "b-b", title: "서브", enabled: false, polling: false },
  ];
  state.setYouTubeStreams(streams);
  const snapshot = state.snapshot().youtubeStreams;
  assert.equal(snapshot.length, 2);
  assert.equal(snapshot.filter((stream) => stream.polling).length, 1);
  assert.equal(snapshot[1].enabled, false);

  state.setYouTubeStreams(streams); // 내용이 같으면 이벤트를 다시 쏘지 않는다
  assert.equal(changes, 1);
});

test("YouTube quota resets when the Pacific day changes", () => {
  let day = "2026-07-25";
  const state = new StateStore(() => day);
  try {
    state.recordYouTubeCall("insert");
    state.recordYouTubeCall("list");
    assert.equal(state.snapshot().youtubeQuota.estimatedUnits, YOUTUBE_UNIT_COST.insert + YOUTUBE_UNIT_COST.list);
    assert.equal(state.snapshot().youtubeQuota.day, "2026-07-25");

    // 태평양시 자정을 넘기면 다음 호출부터 0 에서 다시 센다
    day = "2026-07-26";
    state.recordYouTubeCall("list");
    const quota = state.snapshot().youtubeQuota;
    assert.equal(quota.day, "2026-07-26");
    assert.equal(quota.insertCalls, 0, "전날 전송 횟수가 남아 있음");
    assert.equal(quota.listCalls, 1);
    assert.equal(quota.estimatedUnits, YOUTUBE_UNIT_COST.list);
  } finally {
    state.dispose();
  }
});

test("custom command aliases route to the same command", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const store = own(new CommandStore(join(directory, "bot.db")));
  store.createCustom({ trigger: "weather", aliases: ["날씨", "웨더"], response: "맑음", enabled: true, privilegedOnly: false, cooldownSec: 0, platforms: [] });
  const router = new CommandRouter("!");
  router.replaceCustom(store.listCustom());

  for (const name of ["weather", "날씨", "웨더", "WEATHER"]) {
    let reply = "";
    const handled = await router.handle({ ...message, text: `!${name}` }, async (text) => { reply = text; });
    assert.equal(handled, true, `${name} 이 처리되지 않음`);
    assert.equal(reply, "맑음");
  }
  assert.equal(await router.handle({ ...message, text: "!없음" }, async () => {}), false);
});

test("aliases survive an older database without the column", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const path = join(directory, "legacy.db");
  const legacy = new Database(path);
  try {
    // aliases 컬럼이 없던 예전 스키마를 만든 뒤 마이그레이션이 동작하는지 확인
    legacy.exec(`CREATE TABLE custom_commands (
      id INTEGER PRIMARY KEY, trigger TEXT NOT NULL COLLATE NOCASE UNIQUE,
      response TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      privileged_only INTEGER NOT NULL DEFAULT 0, cooldown_sec INTEGER NOT NULL DEFAULT 0,
      platforms TEXT NOT NULL DEFAULT '[]'
    );`);
    legacy.prepare("INSERT INTO custom_commands (trigger,response) VALUES (?,?)").run("old", "예전 명령어");
  } finally {
    legacy.close();
  }

  const store = own(new CommandStore(path));
  const [command] = store.listCustom();
  assert.equal(command.trigger, "old");
  assert.deepEqual(command.aliases, []);
  store.updateCustom(command.id, { ...command, aliases: ["구버전"] });
  assert.deepEqual(store.listCustom()[0].aliases, ["구버전"]);
});

test("custom command hot reload renders templates", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const store = own(new CommandStore(join(directory, "bot.db")));
  store.createCustom({ trigger: "welcome", aliases: [], response: "{author} {args} via {platform}", enabled: true, privilegedOnly: false, cooldownSec: 0, platforms: [] });
  const router = new CommandRouter("!"); router.replaceCustom(store.listCustom());
  let reply = "";
  assert.equal(await router.handle(message, async (text) => { reply = text; }), true);
  assert.equal(reply, "Alice hello via twitch");
});

test("credential store overrides env fields without exposing nested configuration", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const prior = { ...process.env };
  try {
    process.env.TWITCH_CLIENT_ID = "env-client"; process.env.TWITCH_CLIENT_SECRET = "env-secret"; process.env.TWITCH_BOT_USER_ID = "1"; process.env.TWITCH_BROADCASTER_IDS = "2";
    const credentials = own(new CredentialStore(join(directory, "bot.db")));
    credentials.set({ "twitch.clientId": "db-client", "twitch.broadcasters": JSON.stringify([{ id: "3", login: "channel" }]) });
    const resolved = resolveConfig(loadConfig(), credentials);
    assert.deepEqual(resolved.twitch, { clientId: "db-client", clientSecret: "env-secret", botUserId: "1", broadcasterIds: ["3"], refreshToken: undefined });
  } finally { process.env = prior; }
});

test("OAuth state is single use", () => {
  const states = new OAuthStateRegistry();
  const value = states.create();
  assert.equal(states.consume(value), true);
  assert.equal(states.consume(value), false);
  assert.equal(states.consume("wrong"), false);
});

test("CHZZK cookie blob parser accepts browser format", () => {
  assert.deepEqual(parseChzzkCookieBlob("NID_AUT=auth; NID_SES=session; NNB=ignored"), { nidAuth: "auth", nidSession: "session" });
  assert.deepEqual(parseChzzkCookieBlob(["NID_AUT=auth", "NNB=x"].join("\n")), { nidAuth: "auth", nidSession: undefined });
});

test("removing an adapter disconnects it", async () => {
  let disconnected = false;
  const bot = new Bot("!");
  bot.addAdapter({ platform: "twitch", connect: async () => {}, disconnect: async () => { disconnected = true; }, send: async () => {}, onMessage: () => {} });
  await bot.removeAdapter("twitch");
  assert.equal(disconnected, true);
  assert.equal(bot.state.snapshot().platforms.twitch.state, "disconnected");
});


test("Twitch OAuth bootstrap accepts stored client credentials before bot ID exists", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const credentials = own(new CredentialStore(join(directory, "bot.db")));
  credentials.set({ "twitch.clientId": "client", "twitch.clientSecret": "secret" });
  assert.deepEqual(getTwitchOAuthCredentials(credentials, { prefix: "!" }), { clientId: "client", clientSecret: "secret" });
});

test("dashboard validates CHZZK updates atomically and preserves Twitch credential setup on channel errors", { timeout: 10_000 }, async (t) => {
  const { directory, own } = await databaseFixture(t);
  const database = join(directory, "bot.db");
  const credentials = own(new CredentialStore(database));
  const store = own(new CommandStore(database));
  const bot = new Bot("!", store);
  const port = await freePort();
  const channelId = "a".repeat(32);
  const dashboard = await startDashboard(
    { port, token: "test-token" },
    bot,
    store,
    {
      credentials,
      getConfig: () => resolveConfig({ prefix: "!", youtubePollingEnabled: false, chzzk: { channelId, nidAuth: "env-auth", nidSession: "env-session" } }, credentials),
      detachPlatform: async () => {},
      reconnectPlatform: async () => ({ ok: true }),
    },
  );
  const request = (host: string, path: string, body?: unknown, method = body === undefined ? "GET" : "PUT") => fetch(`http://${host}:${port}${path}`, {
    method,
    headers: { Authorization: "Bearer test-token", ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  try {
    const twitch = await request("127.0.0.1", "/api/connect/twitch", { clientId: "twitch-id", clientSecret: "twitch-secret" });
    assert.equal(twitch.status, 200);
    assert.equal(credentials.get("twitch.clientId"), "twitch-id");
    assert.equal(credentials.get("twitch.clientSecret"), "twitch-secret");

    const originalChzzkFetch = globalThis.fetch;
    let chzzkResponse = async () => Response.json({ content: { userIdHash: "bot-id", nickname: "테스트 봇" } });
    let checkedCookies: string | null = null;
    globalThis.fetch = async (input, init) => {
      if (String(input).includes("/v1/user/getUserStatus")) {
        checkedCookies = new Headers(init?.headers).get("Cookie");
        return chzzkResponse();
      }
      return originalChzzkFetch(input, init);
    };
    try {
      const partial = await request("127.0.0.1", "/api/connect/chzzk", { nidAuth: "partial" });
      assert.equal(partial.status, 200);
      assert.match(checkedCookies ?? "", /NID_AUT=partial;\s*NID_SES=env-session/);
      assert.equal(credentials.get("chzzk.nidSession"), "env-session");

      const chzzk = await request("127.0.0.1", "/api/connect/chzzk", { channelId, cookieBlob: "NID_AUT=auth; NID_SES=session", nidAuth: "" });
      assert.equal(chzzk.status, 200);
      const chzzkStatus = await chzzk.json() as { chzzk: { fields: { nidAuth: unknown } } };
      assert.deepEqual(chzzkStatus.chzzk.fields.nidAuth, { set: true });
      assert.equal(credentials.get("chzzk.nidAuth"), "auth");

      assert.equal(credentials.get("chzzk.nidSession"), "session");
      assert.equal(credentials.get("chzzk.nickname"), "테스트 봇");

      // 검증 실패 시 400을 반환하고 기존 정상 쿠키를 덮어쓰지 않는다
      const nextChannelId = "b".repeat(32);
      chzzkResponse = async () => Response.json({ content: {} });
      const invalidChzzk = await request("127.0.0.1", "/api/connect/chzzk", { channelId: nextChannelId, cookieBlob: "NID_AUT=invalid; NID_SES=invalid" });
      assert.equal(invalidChzzk.status, 400);
      assert.equal(credentials.get("chzzk.channelId"), channelId);
      assert.equal(credentials.get("chzzk.nidAuth"), "auth");
      assert.equal(credentials.get("chzzk.nidSession"), "session");
      assert.equal(credentials.get("chzzk.nickname"), "테스트 봇");

      chzzkResponse = async () => { throw new Error("mock network error"); };
      const upstreamError = await request("127.0.0.1", "/api/connect/chzzk", { nidAuth: "replacement" });
      assert.equal(upstreamError.status, 502);
      assert.equal(credentials.get("chzzk.nidAuth"), "auth");

      const validation = Promise.withResolvers<Response>();
      const checking = Promise.withResolvers<void>();
      chzzkResponse = () => { checking.resolve(); return validation.promise; };
      const stale = request("127.0.0.1", "/api/connect/chzzk", { nidAuth: "late" });
      try {
        await checking.promise;
        assert.equal((await request("127.0.0.1", "/api/connect/chzzk", { channelId: nextChannelId })).status, 200);
      } finally {
        validation.resolve(Response.json({ content: { userIdHash: "late", nickname: "늦은 응답" } }));
      }
      assert.equal((await stale).status, 409);
      assert.equal(credentials.get("chzzk.channelId"), nextChannelId);
      assert.equal(credentials.get("chzzk.nidAuth"), "auth");

      assert.equal((await request("127.0.0.1", "/api/connect/chzzk", { nidAuth: "", nidSession: "" })).status, 200);
      assert.equal(credentials.get("chzzk.nidAuth"), undefined);
      assert.equal(credentials.get("chzzk.nidSession"), undefined);
      assert.equal(credentials.get("chzzk.nickname"), undefined);

      const disconnectValidation = Promise.withResolvers<Response>();
      const disconnectChecking = Promise.withResolvers<void>();
      chzzkResponse = () => { disconnectChecking.resolve(); return disconnectValidation.promise; };
      const late = request("127.0.0.1", "/api/connect/chzzk", { nidAuth: "late" });
      try {
        await disconnectChecking.promise;
        assert.equal((await request("127.0.0.1", "/api/connect/chzzk", undefined, "DELETE")).status, 204);
      } finally {
        disconnectValidation.resolve(Response.json({ content: { userIdHash: "late" } }));
      }
      assert.equal((await late).status, 409);
      assert.equal(credentials.get("chzzk.nidAuth"), undefined);
      assert.equal(credentials.get("chzzk.nidSession"), undefined);
      assert.equal(credentials.get("chzzk.nickname"), undefined);
    } finally {
      globalThis.fetch = originalChzzkFetch;
    }
    const youtube = await request("127.0.0.1", "/api/connect/youtube", { clientId: "youtube-id", clientSecret: "youtube-secret" });
    assert.equal(youtube.status, 200);
    assert.equal(credentials.get("youtube.clientId"), "youtube-id");
    assert.equal(credentials.get("youtube.clientSecret"), "youtube-secret");

    await request("127.0.0.1", "/api/connect/youtube", { clientId: "", clientSecret: "" });
    assert.equal(credentials.get("youtube.clientId"), undefined);
    assert.equal(credentials.get("youtube.clientSecret"), undefined);

    const originalFetch = globalThis.fetch;
    let twitchTokenRequests = 0;
    globalThis.fetch = async (input, init) => {
      if (String(input).startsWith("https://id.twitch.tv/oauth2/token")) {
        twitchTokenRequests += 1;
        return new Response("", { status: 400 });
      }
      return originalFetch(input, init);
    };
    try {
      await request("127.0.0.1", "/api/connect/twitch", { clientId: "", clientSecret: "" });
      assert.equal(credentials.get("twitch.clientId"), undefined);
      assert.equal(credentials.get("twitch.clientSecret"), undefined);
      const failed = await request("127.0.0.1", "/api/connect/twitch", { clientId: "saved-id", clientSecret: "saved-secret", broadcasters: "missing-channel" });
      assert.equal(failed.status, 400);
      assert.equal(credentials.get("twitch.clientId"), "saved-id");
      assert.equal(credentials.get("twitch.clientSecret"), "saved-secret");

      const cleared = await request("127.0.0.1", "/api/connect/twitch", { broadcasters: "" });
      assert.equal(cleared.status, 200);
      assert.equal(twitchTokenRequests, 1);
      assert.equal(credentials.get("twitch.broadcasters"), undefined);
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.equal((await request("127.0.0.1", "/api/status")).status, 200);
    assert.equal((await request("localhost", "/api/status")).status, 200);
    assert.equal(twitchRedirectUri(port), `http://localhost:${port}/oauth/twitch`);

    const custom = await request("127.0.0.1", "/api/commands", { trigger: "hello", aliases: [" hi ", "HI", "hello", "안녕", "long alias"], response: "hello" }, "POST");
    assert.equal(custom.status, 201);
    assert.deepEqual((await custom.json() as { aliases: string[] }).aliases, ["hi", "안녕"]);
    const getSettings = async () => await (await request("127.0.0.1", "/api/settings")).json() as { youtubePollingEnabled: boolean };
    assert.equal((await getSettings()).youtubePollingEnabled, false);
    const settings = store.getSettings("!", false);
    assert.equal((await request("127.0.0.1", "/api/settings", { ...settings, youtubePollingEnabled: true })).status, 200);
    assert.equal((await getSettings()).youtubePollingEnabled, true);
  } finally {
    await dashboard.close();
  }
});

test("dashboard keeps IPv4 listener when IPv6 loopback is unavailable", async (t) => {
  const blocker = createServer();
  const { promise: portReady, resolve: resolvePort, reject: rejectPort } = Promise.withResolvers<number>();
  blocker.once("error", rejectPort);
  blocker.listen(0, "::1", () => {
    const address = blocker.address();
    if (typeof address === "object" && address) resolvePort(address.port);
    else rejectPort(new Error("IPv6 임시 포트를 찾지 못했습니다."));
  });
  const port = await portReady.catch((error: NodeJS.ErrnoException) => {
    if (["EADDRNOTAVAIL", "EAFNOSUPPORT"].includes(error.code ?? "")) return undefined;
    throw error;
  });
  if (port === undefined) { t.skip("IPv6 loopback unavailable on test host"); return; }
  t.after(() => new Promise<void>((resolve) => blocker.close(() => resolve())));
  const { directory, own } = await databaseFixture(t);
  const database = join(directory, "bot.db");
  const credentials = own(new CredentialStore(database));
  const store = own(new CommandStore(database));
  const bot = new Bot("!", store);
  const dashboard = await startDashboard(
    { port, token: "test-token" },
    bot,
    store,
    { credentials, getConfig: () => ({ prefix: "!" }), detachPlatform: async () => {}, reconnectPlatform: async () => ({ ok: true }) },
  );
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/status`, { headers: { Authorization: "Bearer test-token" } })).status, 200);
  } finally {
    await dashboard.close();
  }
});

test("bot survives failed replies and reserves custom and builtin cooldown before sending", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const store = own(new CommandStore(join(directory, "bot.db")));
  store.createCustom({ trigger: "boom", aliases: ["retry"], response: "reply", enabled: true, privilegedOnly: false, cooldownSec: 60, platforms: [] });
  const bot = new Bot("!", store);
  for (const command of builtinCommands) bot.registerCommand(command);

  let handler: ((msg: UnifiedMessage) => void) | undefined;
  const sent: string[] = [];
  const sending = Promise.withResolvers<void>();
  bot.addAdapter({
    platform: "chzzk",
    connect: async () => {},
    disconnect: async () => {},
    send: async (_channelId, text) => {
      sent.push(text);
      await sending.promise;
      if (text === "reply") throw new Error("쿠키 없음");
    },
    onMessage: (fn) => { handler = fn; },
  });

  for (const text of ["!boom", "!retry", "!echo !secret", "!ping", "!ping"]) {
    handler?.({ ...message, platform: "chzzk", text });
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  sending.resolve();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(sent, ["reply", "pong"]);
});

test("CHZZK ignores verified bot echoes and recent messages", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ content: { userIdHash: "bot-hash", nickname: "bot" } }));
  t.mock.method(ChzzkChat.prototype, "connect", async () => {});
  t.mock.method(ChzzkChat.prototype, "disconnect", async () => {});
  const adapter = new ChzzkAdapter({ channelId: "a".repeat(32), nidAuth: "auth", nidSession: "session" });
  const received: string[] = [];
  adapter.onMessage((event) => received.push(event.text));
  await adapter.connect();
  try {
    const { chat } = adapter as unknown as { chat: ChzzkChat };
    chat.emit("chat", { message: "bot echo", profile: { userIdHash: "bot-hash" } });
    chat.emit("chat", { message: "old history", profile: { userIdHash: "viewer-hash" }, isRecent: true });
    chat.emit("chat", { message: "viewer chat", profile: { userIdHash: "viewer-hash" } });
    assert.deepEqual(received, ["viewer chat"]);
  } finally {
    await adapter.disconnect();
  }
});

test("YouTube adapter fails fast without token, filters own sent message IDs, and resumes after disconnect", async () => {
  const directory = await mkdtemp(join(tmpdir(), "konayuki-yt-"));
  try {
    const emptyStore = new TokenStore(join(directory, "missing.json"));
    const errors: string[] = [];
    const missingTokenAdapter = new YouTubeAdapter(
      { clientId: "id", clientSecret: "secret", redirectUri: "http://127.0.0.1:3119/oauth/youtube", pollingEnabled: true, pollMinMs: Number.NaN },
      () => {}, () => {}, () => {}, false, (msg) => errors.push(msg), emptyStore,
    );
    await assert.rejects(() => missingTokenAdapter.connect(), /YouTube OAuth 토큰이 없습니다/);
    assert.match(errors[0] ?? "", /YouTube OAuth 토큰이 없습니다/);

    const savedStore = new TokenStore(join(directory, "saved.json"));
    await savedStore.save({ accessToken: "access", refreshToken: "refresh", expiresAt: Date.now() + 60_000 });
    const adapter = new YouTubeAdapter(
      { clientId: "id", clientSecret: "secret", redirectUri: "http://127.0.0.1:3119/oauth/youtube", pollingEnabled: false },
      () => {}, () => {}, () => {}, false, () => {}, savedStore,
    );
    const received: string[] = [];
    adapter.onMessage((msg) => received.push(msg.text));
    await adapter.connect();
    await adapter.disconnect();
    await adapter.connect(); // stopped=false로 복구되어야 한다

    const internal = adapter as unknown as {
      api: {
        liveChatMessages: { insert(params: unknown): Promise<{ data: { id: string } }> };
        liveBroadcasts: { list(params: unknown): Promise<{ data: { items: [] } }> };
      };
      sessions: Map<string, { liveChatId: string; title: string; stopped: boolean }>;
      emitMessage(session: { liveChatId: string; title: string; stopped: boolean }, item: unknown): void;
      endSession(session: { liveChatId: string; title: string; stopped: boolean }, publish?: boolean): void;
      discover(): Promise<void>;
    };
    const session = (title: string) => ({ liveChatId: "chat-1", title, stopped: false, abort: new AbortController(), pendingSends: new Set<Promise<void>>() });
    const oldSession = session("old");
    const newSession = session("new");
    internal.sessions.set("chat-1", newSession);
    internal.endSession(oldSession, false);
    assert.equal(internal.sessions.get("chat-1"), newSession, "구 세션 종료가 새 세션을 지우면 안 됨");

    let discoverCalled = 0;
    internal.api = {
      liveChatMessages: { insert: async () => ({ data: { id: "bot-msg-1" } }) },
      liveBroadcasts: { list: async () => { discoverCalled += 1; return { data: { items: [] } }; } },
    };
    await adapter.send("chat-1", "!echo test");
    internal.emitMessage(newSession, { id: "bot-msg-1", snippet: { textMessageDetails: { messageText: "!echo test" } }, authorDetails: { displayName: "Owner", channelId: "owner-1", isChatOwner: true } });
    internal.emitMessage(newSession, { id: "owner-msg-2", snippet: { textMessageDetails: { messageText: "!ping" } }, authorDetails: { displayName: "Owner", channelId: "owner-1", isChatOwner: true } });
    assert.deepEqual(received, ["!ping"]);

    adapter.setPollingEnabled(true);
    await internal.discover();
    assert.ok(discoverCalled >= 1, "재개 후 방송 탐색이 실행되어야 함");
    await adapter.disconnect();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("dashboard protects token and Host checks, filters SSE, and invalidates OAuth on disconnect", { timeout: 10_000 }, async (t) => {
  const { directory, own } = await databaseFixture(t);
  const database = join(directory, "bot.db");
  const credentials = own(new CredentialStore(database));
  const store = own(new CommandStore(database));
  const bot = new Bot("!", store);

  await assert.rejects(
    () => startDashboard(
      { port: 0, token: PLACEHOLDER_DASHBOARD_TOKEN },
      bot,
      store,
      { credentials, getConfig: () => ({ prefix: "!" }), detachPlatform: async () => {}, reconnectPlatform: async () => ({ ok: true }) },
    ),
    /기본 예시값/,
  );

  const port = await freePort();
  let ytPort = await freePort();
  while (port === ytPort) ytPort = await freePort();
  const youtubeCallback = `http://127.0.0.1:${ytPort}/oauth/youtube`;
  const setYouTubeCredentials = () => credentials.set({ "youtube.clientId": "yt-id", "youtube.clientSecret": "yt-secret", "youtube.redirectUri": youtubeCallback });
  setYouTubeCredentials();
  credentials.set({ "twitch.clientId": "twitch-id", "twitch.clientSecret": "twitch-secret" });
  const reconnects: string[] = [];
  const dashboard = await startDashboard(
    { port, token: "real-secret-token" },
    bot,
    store,
    {
      credentials,
      getConfig: () => resolveConfig({ prefix: "!" }, credentials),
      detachPlatform: async () => {},
      reconnectPlatform: async (platform) => { reconnects.push(platform); return { ok: true }; },
    },
  );
  const cwd = process.cwd();
  process.chdir(directory);
  try {
    const headers = { Authorization: "Bearer real-secret-token" };
    const base = `http://127.0.0.1:${port}`;
    const api = (path: string, method = "GET") => fetch(`${base}/api${path}`, { headers, method });
    const authUrl = async (platform: string) => {
      const response = await api(`/connect/${platform}/authorize`, "POST");
      assert.equal(response.status, 200);
      return new URL((await response.json() as { url: string }).url);
    };
    // ?token= 쿼리 파라미터는 /api/events 외 엔드포인트에서 거부된다
    const queryBlocked = await fetch(`http://127.0.0.1:${port}/api/status?token=real-secret-token`);
    assert.equal(queryBlocked.status, 401);
    assert.equal((await fetch(`${base}/api/status`, { headers: { Authorization: "real-secret-token" } })).status, 401);

    // 허용되지 않은 Host 헤더는 403으로 차단된다 (DNS Rebinding 방어)
    const { request: httpRequest } = await import("node:http");
    const forbiddenStatus = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({ host: "127.0.0.1", port, path: "/api/status", headers: { Host: `evil.example:${port}`, Authorization: "Bearer real-secret-token" } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.once("error", reject);
      req.end();
    });
    assert.equal(forbiddenStatus, 403);

    const denied = await authUrl("youtube");
    const deniedState = denied.searchParams.get("state");
    assert.ok(deniedState);
    assert.equal((await fetch(`${youtubeCallback}/unrelated?state=${deniedState}`)).status, 404);
    assert.equal((await fetch(`${youtubeCallback}?error=access_denied`)).status, 400);
    assert.equal((await fetch(`${youtubeCallback}?state=invalid&code=unrelated`)).status, 400);
    assert.equal((await fetch(`${youtubeCallback}?state=invalid&error=access_denied`)).status, 400);
    const denial = await fetch(`${youtubeCallback}?state=${deniedState}&error=access_denied`);
    assert.equal(denial.status, 400);
    assert.match(await denial.text(), /거부되었습니다/);
    await assert.rejects(() => fetch(`${youtubeCallback}?code=late`), /fetch failed|ECONNREFUSED/);

    const youtubeExchange = Promise.withResolvers<{ tokens: { access_token: string } }>();
    const started = Promise.withResolvers<string>();
    t.mock.method(googleAuth.OAuth2.prototype, "getToken", ({ codeVerifier }: { codeVerifier: string }) => {
      started.resolve(codeVerifier);
      return youtubeExchange.promise;
    });
    const youtubeTokenStore = new TokenStore(".tokens/youtube.json");
    await youtubeTokenStore.save({ accessToken: "stored-youtube" });
    const youtube = await authUrl("youtube");
    assert.equal(youtube.searchParams.get("code_challenge_method"), "S256");
    const callbackUrl = `${youtubeCallback}?state=${youtube.searchParams.get("state")}&code=valid`;
    const youtubeResult = fetch(callbackUrl).then((response) => response.status, () => undefined);
    try {
      assert.equal(createHash("sha256").update(await started.promise).digest("base64url"), youtube.searchParams.get("code_challenge"));
      assert.equal((await fetch(callbackUrl)).status, 409);
      assert.equal((await api("/connect/youtube", "DELETE")).status, 204);
    } finally {
      youtubeExchange.resolve({ tokens: { access_token: "stale-youtube" } });
    }
    assert.equal(await youtubeResult, undefined);
    assert.equal(await youtubeTokenStore.load(), undefined);

    const fakeToken = Promise.withResolvers<Response>();
    const exchanging = Promise.withResolvers<AbortSignal | null | undefined>();
    const originalFetch = fetch;
    t.mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (String(input) === "https://id.twitch.tv/oauth2/token") {
        exchanging.resolve(init?.signal);
        return fakeToken.promise;
      }
      return originalFetch(input, init);
    });
    const twitchTokenStore = new TokenStore(".tokens/twitch.json");
    await twitchTokenStore.save({ accessToken: "stored-twitch" });
    const twitch = await authUrl("twitch");
    const twitchCallback = `${base}/oauth/twitch?state=${twitch.searchParams.get("state")}&code=valid`;
    const twitchResult = fetch(twitchCallback);
    try {
      const signal = await exchanging.promise;
      assert.equal((await api("/connect/twitch", "DELETE")).status, 204);
      assert.equal(signal?.aborted, true);
    } finally {
      fakeToken.resolve(Response.json({ access_token: "late-twitch", refresh_token: "late-refresh", expires_in: 60, scope: [] }));
    }
    assert.equal((await twitchResult).status, 409);
    assert.equal((await fetch(twitchCallback)).status, 400);
    assert.equal(await twitchTokenStore.load(), undefined);
    assert.equal(credentials.get("twitch.botUserId"), undefined);
    assert.deepEqual(reconnects, []);

    // SSE 연결 중 raw(시크릿 포함)가 전송되지 않으며, 열린 SSE가 있어도 dashboard.close()가 즉시 완료된다
    const sse = await fetch(`http://127.0.0.1:${port}/api/events?token=real-secret-token`);
    assert.equal(sse.status, 200);
    const reader = sse.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // 초기 status 이벤트
    bot.state.recordMessage({ ...message, raw: { _clientSecret: "LEAK_ME" } });
    const chunk = decoder.decode((await reader.read()).value);
    assert.ok(chunk.includes("event: message"));
    assert.ok(!chunk.includes("LEAK_ME"), "SSE에 raw 시크릿이 포함되면 안 됨");
    assert.ok(!chunk.includes('"raw"'));

    const closing = dashboard.close();
    assert.equal(bot.state.listenerCount("message"), 0);
    bot.state.setPlatform("youtube", "disconnected");
    await closing;
    await reader.cancel().catch(() => {});
  } finally {
    try { await dashboard.close(); }
    finally { process.chdir(cwd); }
  }
});

test("resolveConfig keeps env YouTube polling tuning with DB credentials and guards NaN", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const prior = { ...process.env };
  try {
    delete process.env.YOUTUBE_CLIENT_ID;
    delete process.env.YOUTUBE_CLIENT_SECRET;
    delete process.env.YOUTUBE_REDIRECT_URI;
    process.env.YOUTUBE_POLLING_ENABLED = "false";
    process.env.YOUTUBE_POLL_MIN_MS = "45000";
    const credentials = own(new CredentialStore(join(directory, "bot.db")));
    credentials.set({ "youtube.clientId": "db-id", "youtube.clientSecret": "db-secret" });
    const resolved = resolveConfig(loadConfig(), credentials);
    assert.equal(resolved.youtube?.pollMinMs, 45000);
    assert.equal(resolved.youtube?.pollingEnabled, false);

    // 토글 사양: DB에 아직 값이 없을 때만 env 기본값을 쓰고, 저장 후에는 대시보드 토글이 우선한다
    const store = own(new CommandStore(join(directory, "bot.db")));
    assert.equal(store.getSettings("!", resolved.youtubePollingEnabled).youtubePollingEnabled, false);
    store.setSettings({ ...store.getSettings("!", false), youtubePollingEnabled: true });
    assert.equal(store.getSettings("!", false).youtubePollingEnabled, true);

    // 잘못된 숫자 문자열은 NaN이 아닌 undefined로 방어된다
    process.env.YOUTUBE_POLL_MIN_MS = "20,000";
    assert.equal(resolveConfig(loadConfig(), credentials).youtube?.pollMinMs, undefined);

    // AdapterFactory.install이 설정된 어댑터를 bot에 설치한다
    const bot = new Bot("!", store);
    const factory = new AdapterFactory(bot);
    factory.install(resolved, store.getSettings("!", true));
    assert.ok(factory.createAdapters(resolved, store.getSettings("!", true)).youtube);
  } finally {
    process.env = prior;
  }
});

test("preview is isolated, backup restore is atomic and schedules use configured channels only", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const path = join(directory, "bot.db");
  const store = own(new CommandStore(path));
  const credentials = own(new CredentialStore(path));
  credentials.set({ "chzzk.nidAuth": "PRIVATE_COOKIE" });
  const bot = new Bot("!", store);
  for (const cmd of builtinCommands) bot.registerCommand(cmd);
  let receive!: (msg: UnifiedMessage) => void;
  const sent: string[] = [];
  bot.addAdapter({
    platform: "chzzk", connect: async () => {}, disconnect: async () => {},
    send: async (_id, text) => { sent.push(text); }, onMessage: (handler) => { receive = handler; },
  });
  await bot.start();
  const port = await freePort();
  const dashboard = await startDashboard({ port, token: "test-token" }, bot, store, {
    credentials, getConfig: () => ({ prefix: "!", chzzk: { channelId: "channel" } }),
    detachPlatform: async () => {}, reconnectPlatform: async () => ({ ok: true }),
  });
  const api = (path: string, body?: unknown, method = body ? "POST" : "GET") =>
    fetch(`http://127.0.0.1:${port}/api/${path}`, {
      method, headers: { Authorization: "Bearer test-token", "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const cmd = { trigger: "notice", aliases: ["info"], response: "{author} {args}", cooldownSec: 100 };
    assert.equal((await api("commands", cmd)).status, 201);
    for (const name of ["INFO", "hi", "ping"]) assert.equal((await api("commands", { ...cmd, trigger: name, aliases: [] })).status, 409);
    assert.equal((await api("commands/1", { ...cmd, aliases: ["hello"] }, "PUT")).status, 409);
    const input = { ...message, platform: "chzzk" as const, text: "!info $&" };
    assert.deepEqual(await (await api("preview", input)).json(), { handled: true, replies: ["Alice $&"] });
    assert.deepEqual(sent, []);
    assert.equal(bot.state.snapshot().platforms.chzzk.receivedMessages, 0);
    receive(input);
    assert.deepEqual(sent, ["Alice $&"]);

    const schedule = { channelId: "channel", platform: "chzzk", message: "notice", nextAt: Date.now() + 60_000, intervalMinutes: 0 };
    assert.equal((await api("schedules", { ...schedule, channelId: "wrong" })).status, 400);
    assert.equal((await api("schedules", { ...schedule, intervalMinutes: -1 })).status, 400);
    assert.equal((await api("schedules", schedule)).status, 204);
    const backup = await (await api("backup")).json() as import("../src/core/backup.js").Backup;
    assert.deepEqual(Object.keys(backup).sort(), ["builtin", "custom", "settings", "version"]);
    assert.ok(!JSON.stringify(backup).includes("PRIVATE_COOKIE"));
    assert.equal((await api("backup", { ...backup, custom: [...backup.custom, ...backup.custom] }, "PUT")).status, 400);
    assert.equal((await api("backup", { ...backup, custom: [{ ...cmd, enabled: true }] }, "PUT")).status, 400);
    assert.deepEqual(await (await api("backup")).json(), backup);
    const replacement = { ...backup, custom: [], settings: { ...backup.settings, prefix: "?" }, builtin: { ...backup.builtin, ping: false } };
    assert.equal((await api("backup", replacement, "PUT")).status, 204);
    assert.deepEqual(await (await api("backup")).json(), replacement);
    assert.equal(bot.commands.some((c) => c.name === "ping"), false);
    assert.equal(credentials.get("chzzk.nidAuth"), "PRIVATE_COOKIE");
    assert.equal(store.schedules.list().length, 1);
    assert.equal((await api("backup", backup, "PUT")).status, 204);
    assert.deepEqual(await (await api("backup")).json(), backup);
    assert.throws(() => store.restore(backup.settings, [...backup.custom, ...backup.custom], {}));
    assert.deepEqual(await (await api("backup")).json(), backup);
    await Promise.all([store.schedules.tick(bot, schedule.nextAt), store.schedules.tick(bot, schedule.nextAt)]);
    assert.deepEqual(sent, ["Alice $&", "notice"]);
    assert.equal(store.schedules.list()[0].nextAt, null);
    assert.equal((await api("schedules/1", undefined, "DELETE")).status, 204);
    assert.deepEqual(store.schedules.list(), []);
  } finally {
    await dashboard.close();
    await bot.stop();
    bot.state.dispose();
  }
});

test("quota and repeating schedules survive reopening the database and skip missed slots", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const path = join(directory, "bot.db");
  const first = new CommandStore(path);
  let day = "2026-12-12";
  const state = new StateStore(() => day, first);
  state.recordYouTubeCall("list");
  first.schedules.add({ platform: "twitch", channelId: "channel", label: "Twitch", message: "hello", nextAt: 1000, intervalMinutes: 2 });
  state.dispose();
  first.close();
  const second = own(new CommandStore(path));
  const restored = new StateStore(() => day, second);
  const bot = new Bot("!", second, restored);
  try {
    assert.equal(restored.snapshot().youtubeQuota.listCalls, 1);
    day = "2026-12-13";
    restored.recordYouTubeCall("insert");
    assert.equal(restored.snapshot().youtubeQuota.listCalls, 0);
    assert.equal(second.loadQuota("2026-12-12")?.listCalls, 1);
    const send = t.mock.method(bot, "sendAnnouncement", async () => {});
    await second.schedules.tick(bot, 311_000);
    assert.equal(send.mock.callCount(), 0);
    assert.equal(second.schedules.list()[0].nextAt, 361_000);
    await second.schedules.tick(bot, 361_100);
    assert.equal(send.mock.callCount(), 1);
    assert.equal(second.schedules.list()[0].nextAt, 481_000);
    await bot.stop();
    await second.schedules.tick(bot, 481_000);
    assert.equal(send.mock.callCount(), 1);
  } finally { restored.dispose(); }
});

test("message events are immediate, status counts are batched, disposal cancels pending updates", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const state = new StateStore();
  let messages = 0, changes = 0;
  state.on("message", () => messages++);
  state.on("change", () => changes++);
  for (let i = 0; i < 50; i++) state.recordMessage(message);
  assert.equal(messages, 50);
  assert.equal(changes, 0);
  t.mock.timers.tick(250);
  assert.equal(changes, 1);
  assert.equal(state.snapshot().platforms.twitch.receivedMessages, 50);
  state.recordMessage(message);
  state.dispose();
  t.mock.timers.tick(250);
  assert.equal(changes, 1);
});

test("deleting an announcement while it waits for a send slot cancels delivery", async (t) => {
  const { directory, own } = await databaseFixture(t);
  const store = own(new CommandStore(join(directory, "bot.db")));
  t.mock.timers.enable({ apis: ["setInterval"] });
  const sent: string[] = [];
  const bot = new Bot("!", store).addAdapter({
    platform: "twitch", connect: async () => {}, disconnect: async () => {},
    onMessage: () => {}, send: async (_, text) => { sent.push(text); },
  });
  try {
    await bot.start();
    await bot.sendAnnouncement("twitch", "channel", "first");
    await bot.sendAnnouncement("twitch", "channel", "second");
    store.schedules.add({ platform: "twitch", channelId: "channel", label: "Twitch", message: "cancelled", nextAt: 1000, intervalMinutes: 0 });
    const pending = store.schedules.tick(bot, 1000);
    store.schedules.remove(store.schedules.list()[0].id);
    t.mock.timers.tick(1500);
    await pending;
    assert.deepEqual(sent, ["first", "second"]);
  } finally {
    await bot.stop();
    bot.state.dispose();
  }
});
