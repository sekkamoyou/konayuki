import test from "node:test";
import assert from "node:assert/strict";
import { SendQueue } from "../src/core/sendQueue.js";

test("platform queues allow two immediate sends, refill in FIFO order and cap waiting jobs", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval"] });
  const queue = new SendQueue();
  const sent: number[] = [];
  const jobs = Array.from({ length: 12 }, (_, n) => queue.send("twitch", async () => { sent.push(n); }));
  await assert.rejects(queue.send("twitch", async () => {}), /가득/);
  await queue.send("youtube", async () => { sent.push(99); });
  assert.deepEqual(sent, [0, 1, 99]);
  t.mock.timers.tick(1500);
  assert.deepEqual(sent, [0, 1, 99, 2]);
  const pending = Promise.allSettled(jobs);
  queue.clear("twitch");
  assert.equal((await pending).filter((result) => result.status === "rejected").length, 9);
  t.mock.timers.tick(3000);
  assert.equal(sent.length, 4);
});
