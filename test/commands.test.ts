import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { builtinCommands } from "../src/commands/index.js";
import { CommandRouter } from "../src/core/commandRouter.js";
import { CommandStore, type CustomCommand } from "../src/core/commandStore.js";
import { assertNoCommandConflicts, parseCommand } from "../src/core/commandValidation.js";
import type { UnifiedMessage } from "../src/core/types.js";

const custom: CustomCommand = {
  id: 1, trigger: "abc", aliases: ["alpha"], response: "first", enabled: true,
  privilegedOnly: false, cooldownSec: 0, platforms: [],
};
const message: UnifiedMessage = {
  platform: "twitch", author: "viewer", authorId: "1", channelId: "room",
  text: "!abc", isPrivileged: false, raw: {},
};

function fixture() {
  const router = new CommandRouter("!");
  const replies: string[] = [];
  const run = (fields: Partial<UnifiedMessage> = {}) =>
    router.handle({ ...message, ...fields }, async (text) => { replies.push(text); });
  return { router, replies, run };
}

test("parseCommand keeps omitted defaults and rejects invalid restrictions and empty replies", () => {
  const draft = { trigger: "abc", response: "first" };
  const { id, ...expected } = custom;
  assert.deepEqual(parseCommand({ ...draft, aliases: [" alpha ", "ALPHA", "Abc", "bad alias"] }), expected);
  for (const platforms of ["youtube", [1], ["twitch", "unknown"], null]) {
    assert.equal(parseCommand({ ...draft, platforms }), undefined);
  }
  for (const cooldownSec of [-1, 2.5, NaN, Infinity, "30", null, Number.MAX_SAFE_INTEGER]) {
    assert.equal(parseCommand({ ...draft, cooldownSec }), undefined);
  }
  assert.equal(parseCommand({ ...draft, response: "   " }), undefined);
  assert.equal(parseCommand({ ...draft, privilegedOnly: "true" }), undefined);
});

test("save rejects names and aliases shared with disabled custom commands or builtins", () => {
  const existing = [{ ...custom, enabled: false }];
  const check = (trigger: string, aliases: string[]) =>
    assertNoCommandConflicts({ ...custom, trigger, aliases }, existing, builtinCommands);
  for (const name of ["ABC", "AlPhA", "PING", "Hi", "안녕"]) {
    assert.throws(() => check(name, []), /abc|ping|hello/);
    assert.throws(() => check("new", [name]), /abc|ping|hello/);
  }
  assert.doesNotThrow(() => check("other", ["another"]));
});

test("legacy aliases cannot shadow explicit triggers, regardless of order and enabled state", async () => {
  const { router, run, replies } = fixture();
  const explicit = { ...custom, id: 2, trigger: "Alpha", aliases: [], response: "second" };
  for (const enabled of [false, true]) {
    router.replaceCustom([{ ...custom, enabled }, explicit]);
    await run({ text: "!ALPHA" });
    router.replaceCustom([explicit, { ...custom, enabled }]);
    await run({ text: "!ALPHA" });
  }
  assert.deepEqual(replies, Array(4).fill("second"));
});

test("deleted command cooldown cannot transfer to a reused SQLite row ID", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "konayuki-command-"));
  const store = new CommandStore(join(directory, "bot.db"));
  t.after(() => { store.close(); rmSync(directory, { recursive: true, force: true }); });
  const { router, run, replies } = fixture();
  const first = store.createCustom({ ...custom, cooldownSec: 600 });
  router.replaceCustom(store.listCustom());
  await run();
  store.deleteCustom(first.id);
  router.replaceCustom(store.listCustom());
  const second = store.createCustom({ ...custom, response: "second", cooldownSec: 600 });
  assert.equal(first.id, second.id);
  router.replaceCustom(store.listCustom());
  await run();
  assert.deepEqual(replies, ["first", "second"]);
});

test("cooldowns survive unrelated reloads but reset on changed settings and expire", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
  const { router, run, replies } = fixture();
  const timed = { ...custom, cooldownSec: 600 };
  router.replaceCustom([timed]);
  await run();
  router.replaceCustom([{ ...timed }]);
  await run({ text: "!alpha" });
  assert.deepEqual(replies, ["first"]);
  router.replaceCustom([{ ...timed, cooldownSec: 60 }]);
  await run();
  await run({ channelId: "other" });
  t.mock.timers.tick(60_000);
  await run();
  assert.deepEqual(replies, Array(4).fill("first"));
});

test("template inputs are literal and substituted once", async () => {
  const { router, run, replies } = fixture();
  router.replaceCustom([{ ...custom, response: "{author} {args} {channel} {platform} {author} {unknown}" }]);
  await run({ text: "!alpha $& $$ {author}", author: "{args}", channelId: "$&" });
  assert.deepEqual(replies, ["{args} $& $$ {author} $& twitch {args} {unknown}"]);
});
