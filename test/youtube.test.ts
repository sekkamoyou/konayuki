import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { YouTubeAdapter } from "../src/adapters/youtube.js";
import type { YouTubeStreamStatus } from "../src/core/state.js";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const apiError = (status: number, reason: string) => ({ response: { status, data: { error: { errors: [{ reason }] } } } });

function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.parse("2026-12-12T07:58:00Z") });
  const statuses: string[] = [];
  const errors: string[] = [];
  let streams: YouTubeStreamStatus[] = [];
  const adapter = new YouTubeAdapter(
    { clientId: "id", clientSecret: "secret", redirectUri: "http://localhost", pollingEnabled: true },
    () => {}, (next) => { streams = next; }, () => {}, false, (error) => errors.push(error),
  );
  adapter.onStatus((state) => statuses.push(state));
  const api = {
    liveBroadcasts: { list: async () => ({ data: { items: ["A", "B"].map((id) => ({ id, snippet: { liveChatId: id, title: id } })) } }) },
    liveChatMessages: {
      list: async (_params: { liveChatId: string }) => ({ data: { nextPageToken: "more", pollingIntervalMillis: 20_000 } }),
      insert: async () => ({ data: { id: "msg" } }),
    },
    videos: { list: async () => ({ data: { items: [] } }) },
  };
  const internal = adapter as unknown as { api: typeof api; stopped: boolean; startDiscovery(): void };
  internal.api = api;
  internal.stopped = false;
  t.after(() => adapter.disconnect());
  return {
    adapter, api, statuses, errors, get streams() { return streams; },
    start: async () => { internal.startDiscovery(); await settle(); },
    advance: async (ms: number) => { t.mock.timers.tick(ms); await settle(); },
  };
}

test("YouTube backs off discovery, caps retries, then restores normal timing and status", async (t) => {
  const f = fixture(t);
  let count = 0;
  f.api.liveBroadcasts.list = async () => {
    if (++count <= 5) throw apiError(503, "backendError");
    return { data: { items: [] } };
  };
  await f.start();
  assert.equal(f.statuses.at(-1), "reconnecting");
  for (const seconds of [60, 120, 240, 300, 300, 60]) {
    const before = count;
    await f.advance(seconds * 1000 - 1);
    assert.equal(count, before);
    await f.advance(1);
    assert.equal(count, before + 1);
  }
  assert.equal(f.statuses.at(-1), "connected");
});

test("YouTube treats 403 rate limits as transient, respects the polling floor and clears backoff after success", async (t) => {
  const f = fixture(t);
  let count = 0;
  const list = f.api.liveChatMessages.list;
  f.api.liveChatMessages.list = async (params) => {
    if (params.liveChatId === "A" && ++count !== 3) throw apiError(403, "rateLimitExceeded");
    return list(params);
  };
  await f.start();
  for (const seconds of [20, 40, 20, 20]) {
    const before = count;
    await f.advance(seconds * 1000 - 1);
    assert.equal(count, before);
    await f.advance(1);
    assert.equal(count, before + 1);
  }
  assert.equal(f.streams.find((stream) => stream.liveChatId === "B")?.polling, true);
});

test("YouTube suspends all chats on quota exhaustion until the Pacific day changes", async (t) => {
  const f = fixture(t);
  const list = f.api.liveChatMessages.list;
  let calls = 0;
  f.api.liveChatMessages.list = async (params) => {
    if (++calls === 1) throw apiError(403, "quotaExceeded");
    return list(params);
  };
  await f.start();
  assert.match(f.errors.at(-1) ?? "", /쿼터/);
  assert.equal(f.streams.some((stream) => stream.polling), false);
  const initial = calls;
  f.adapter.setStreamEnabled("B", true);
  await f.advance(60_000);
  assert.equal(calls, initial);
  await f.advance(60_000);
  assert.equal(calls, initial + 2);
  assert.equal(f.statuses.at(-1), "connected");
});

test("YouTube does not rediscover chats after expired credentials or retry a failed send", async (t) => {
  const f = fixture(t);
  let sends = 0;
  let scans = 0;
  const list = f.api.liveBroadcasts.list;
  f.api.liveBroadcasts.list = async () => { scans++; return list(); };
  f.api.liveChatMessages.insert = async () => { sends++; throw { response: { status: 400, data: { error: "invalid_grant" } } }; };
  await f.start();
  await assert.rejects(f.adapter.send("A", "test"));
  await f.advance(600_000);
  assert.equal(sends, 1);
  assert.equal(scans, 1);
  assert.equal(f.statuses.at(-1), "error");
  assert.match(f.errors[0], /invalid_grant/);
  assert.equal(f.streams.some((stream) => stream.polling), false);
});

test("YouTube pauses a closed chat across discovery and preserves manual exclusions when only one stream remains", async (t) => {
  const f = fixture(t);
  let closedCalls = 0;
  const list = f.api.liveChatMessages.list;
  f.api.liveChatMessages.list = async (params) => {
    if (params.liveChatId === "A") { closedCalls++; throw apiError(403, "liveChatDisabled"); }
    return list(params);
  };
  await f.start();
  assert.equal(f.streams[0].polling, false);
  assert.equal(f.streams[1].polling, true);
  await f.advance(60_000);
  assert.equal(closedCalls, 1);
  f.adapter.setStreamEnabled("B", false);
  f.api.liveBroadcasts.list = async () => ({ data: { items: [{ id: "B", snippet: { liveChatId: "B", title: "B" } }] } });
  await f.advance(60_000);
  assert.deepEqual(f.streams.map(({ enabled, polling }) => [enabled, polling]), [[false, false]]);
  assert.equal(f.adapter.setStreamEnabled("B", true), true);
  assert.equal(f.streams[0].polling, true);
});

test("YouTube stops checking quota when polling is disabled and ignores late authentication errors", async (t) => {
  const f = fixture(t);
  let scans = 0;
  f.api.liveBroadcasts.list = async () => { scans++; throw apiError(403, "dailyLimitExceeded"); };
  await f.start();
  assert.equal(f.statuses.at(-1), "error");
  f.adapter.setPollingEnabled(false);
  await f.advance(180_000);
  assert.equal(scans, 1);
  const pending = Promise.withResolvers<Awaited<ReturnType<typeof f.api.liveBroadcasts.list>>>();
  f.api.liveBroadcasts.list = () => pending.promise;
  f.adapter.setPollingEnabled(true);
  await f.adapter.disconnect();
  pending.reject(apiError(401, "authError"));
  await settle();
  assert.equal(f.errors.length, 1);
});

test("YouTube stops retrying forbidden viewer requests without interrupting chat", async (t) => {
  const f = fixture(t);
  let viewers = 0;
  f.adapter.setViewerCountEnabled(true);
  f.api.videos.list = async () => { viewers++; throw apiError(403, "forbidden"); };
  await f.start();
  await f.advance(60_000);
  assert.equal(viewers, 1);
  assert.ok(f.streams.every((stream) => stream.polling));
  f.adapter.setViewerCountEnabled(false);
  f.adapter.setViewerCountEnabled(true);
  await f.advance(60_000);
  assert.equal(viewers, 2);
});
