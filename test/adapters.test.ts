import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import { EventSubWsListener } from "@twurple/eventsub-ws";
import { ChzzkChat } from "chzzk";
import { ChzzkAdapter } from "../src/adapters/chzzk.js";
import { TwitchAdapter } from "../src/adapters/twitch.js";
import { Bot } from "../src/core/bot.js";
import { TokenStore } from "../src/core/tokenStore.js";
import type { AdapterStatusHandler, UnifiedMessage } from "../src/core/types.js";

test("Twitch waits for every subscription, reports socket loss and ignores stale events", async (t) => {
  let listener!: EventSubWsListener;
  t.mock.method(EventSubWsListener.prototype, "start", function (this: EventSubWsListener) { listener = this; });
  t.mock.method(TokenStore.prototype, "load", async () => ({ accessToken: "token", refreshToken: "refresh" }));
  const adapter = new TwitchAdapter({ clientId: "id", clientSecret: "secret", broadcasterIds: ["1", "2"], botUserId: "3" });
  const bot = new Bot("!").addAdapter(adapter);
  t.after(async () => { await bot.stop(); bot.state.dispose(); });
  const status = () => bot.state.snapshot().platforms.twitch;
  await bot.start();
  assert.equal(status().state, "reconnecting");
  listener.emit(listener.onUserSocketReady, "3", "session");
  const success = (id: string) => listener.emit(listener.onSubscriptionCreateSuccess, { id }, {});
  success("1");
  assert.equal(status().state, "reconnecting");
  listener.emit(listener.onSubscriptionCreateFailure, { id: "2" }, new Error("denied"));
  assert.equal(status().state, "error");
  success("2");
  assert.equal(status().state, "connected");
  assert.equal(status().lastError, undefined);
  await assert.rejects(bot.sendAnnouncement("twitch", "other", "test"), /등록되지 않은/);
  listener.emit(listener.onUserSocketDisconnect, "3");
  success("2");
  assert.equal(status().state, "reconnecting");
  listener.emit(listener.onUserSocketReady, "3", "next");
  success("2");
  assert.equal(status().state, "reconnecting");
  success("1");
  assert.equal(status().state, "connected");
  listener.emit(listener.onRevoke, { id: "2" }, "authorization_revoked");
  assert.equal(status().state, "error");
  await bot.stop();
  success("2");
  assert.equal(status().state, "disconnected");
});

test("CHZZK anonymous chat stays read-only across reconnects and stops retrying on pause", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const chats: ChzzkChat[] = [];
  t.mock.method(ChzzkChat.prototype, "connect", async function (this: ChzzkChat) { chats.push(this); });
  const adapter = new ChzzkAdapter({ channelId: "a".repeat(32) });
  let calls = 0;
  const bot = new Bot("!").addAdapter(adapter).registerCommand({ name: "ping", description: "", run: () => { calls++; } });
  t.after(async () => { await bot.stop(); bot.state.dispose(); });
  const status = () => bot.state.snapshot().platforms.chzzk;
  await bot.start();
  assert.equal(status().state, "reconnecting");
  chats[0].emit("connect", null);
  chats[0].emit("chat", { message: "!ping" });
  assert.equal(status().receivedMessages, 1);
  assert.equal(status().state, "readonly");
  assert.equal(status().lastError, undefined);
  assert.equal(calls, 0);
  await assert.rejects(bot.sendAnnouncement("chzzk", "a".repeat(32), "test"), /보낼 수 없는/);
  chats[0].emit("disconnect", "lost");
  chats[0].emit("disconnect", "lost");
  chats[0].emit("connect", null);
  assert.equal(status().state, "reconnecting");
  t.mock.timers.tick(2_000);
  await setImmediate();
  assert.equal(chats.length, 2);
  chats[1].emit("connect", null);
  assert.equal(status().state, "readonly");
  chats[1].emit("disconnect", "lost");
  await bot.stop();
  t.mock.timers.tick(60_000);
  assert.equal(chats.length, 2);
  assert.equal(status().state, "disconnected");
});

test("CHZZK login failures stay visible when anonymous chat connects", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 401 }));
  t.mock.method(ChzzkChat.prototype, "connect", async function (this: ChzzkChat) { this.emit("connect", null); });
  const adapter = new ChzzkAdapter({ channelId: "a".repeat(32), nidAuth: "expired", nidSession: "expired" });
  const bot = new Bot("!").addAdapter(adapter);
  t.after(async () => { await bot.stop(); bot.state.dispose(); });
  await bot.start();
  assert.equal(adapter.canSend, false);
  const status = bot.state.snapshot().platforms.chzzk;
  assert.equal(status.state, "error");
  assert.match(status.lastError!, /쿠키/);
});

test("CHZZK backs off after failed handshakes and resumes replies only after confirmation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sent: string[] = [];
  const chats: ChzzkChat[] = [];
  t.mock.method(globalThis, "fetch", async () => Response.json({ content: { userIdHash: "bot" } }));
  t.mock.method(ChzzkChat.prototype, "connect", async function (this: ChzzkChat) {
    chats.push(this);
    if (chats.length < 3) throw new Error("offline");
  });
  t.mock.method(ChzzkChat.prototype, "sendChat", (text: string) => sent.push(text));
  const adapter = new ChzzkAdapter({ channelId: "a".repeat(32), nidAuth: "test", nidSession: "test" });
  const bot = new Bot("!").addAdapter(adapter);
  t.after(async () => { await bot.stop(); bot.state.dispose(); });
  bot.registerCommand({ name: "ping", description: "", run: (ctx) => ctx.reply("pong") });
  await bot.start();
  assert.equal(bot.state.snapshot().platforms.chzzk.state, "error");
  t.mock.timers.tick(2_000);
  await setImmediate();
  t.mock.timers.tick(3_999);
  await setImmediate();
  assert.equal(chats.length, 2);
  t.mock.timers.tick(1);
  await setImmediate();
  assert.equal(chats.length, 3);
  assert.equal(adapter.canSend, false);
  chats[2].emit("connect", null);
  assert.equal(bot.state.snapshot().platforms.chzzk.state, "connected");
  chats[2].emit("chat", { message: "!ping" });
  await bot.sendAnnouncement("chzzk", "a".repeat(32), "notice");
  assert.deepEqual(sent, ["pong", "notice"]);
});

test("announcements share reply limits and pending sends are cancelled on disconnect", async (t) => {
  let report!: AdapterStatusHandler;
  let receive!: (message: UnifiedMessage) => void;
  const sent: string[] = [];
  const bot = new Bot("!").addAdapter({
    platform: "twitch",
    onStatus: (handler) => { report = handler; },
    onMessage: (handler) => { receive = handler; },
    connect: async () => {},
    disconnect: async () => {},
    send: async (_channel, text) => { sent.push(text); },
  });
  t.after(async () => { await bot.stop(); bot.state.dispose(); });
  bot.registerCommand({ name: "ping", description: "", run: (ctx) => ctx.reply("pong") });
  await bot.start();
  await assert.rejects(bot.sendAnnouncement("youtube", "room", "missing"));
  await assert.rejects(bot.sendAnnouncement("twitch", "room", "early"));
  report("connected");
  receive({ text: "!ping", platform: "twitch", channelId: "room", author: "viewer", authorId: "1", isPrivileged: false, raw: {} });
  await bot.sendAnnouncement("twitch", "room", "live");
  const pending = bot.sendAnnouncement("twitch", "room", "stale");
  assert.deepEqual(sent, ["pong", "live"]);
  report("reconnecting");
  await assert.rejects(pending, /취소/);
  report("connected");
  await bot.stop();
  report("connected");
  assert.equal(bot.state.snapshot().platforms.twitch.state, "disconnected");
  await assert.rejects(bot.sendAnnouncement("twitch", "room", "paused"));
  assert.deepEqual(sent, ["pong", "live"]);
});
