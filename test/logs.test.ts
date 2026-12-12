import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "konayuki logs "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "scripts"));
  mkdirSync(join(root, "dist"));
  const launcher = join(root, "scripts", "run-bot.mjs");
  copyFileSync(new URL("../scripts/run-bot.mjs", import.meta.url), launcher);
  const logs = join(root, "logs");
  return {
    logs,
    read: (file = "konayuki.log") => readFileSync(join(logs, file), "utf8"),
    run(source: string, expected = 0) {
      writeFileSync(join(root, "dist", "index.js"), source);
      const result = spawnSync(process.execPath, [launcher], { cwd: root, encoding: "utf8" });
      assert.equal(result.status, expected, result.stderr);
    },
  };
}

test("백그라운드 실행이 표준 출력과 오류, 종료 코드 및 이전 로그를 보존한다", (t) => {
  const { run, read } = fixture(t);
  run("console.error('stderr-smoke'); console.log('stdout-smoke'); process.exitCode = 23;", 23);
  if (process.platform === "win32") assert.match(read(), /stderr-smoke\s+stdout-smoke/);
  else assert.match(read("konayuki.err.log"), /stderr-smoke/);
  run("process.stdout.write('안녕'); process.exit(1);", 1);
  assert.match(read(), /stdout-smoke[\s\S]*안녕$/);
});

test("실행 중 5 MiB 로그를 순환하고 뒤의 세 파일만 유지한다", (t) => {
  const { run, read, logs } = fixture(t);
  const limit = 5 * 1024 * 1024;
  run(`
    for (let i = 0; i < 5; i++) process.stdout.write(String(i).repeat(${limit}));
    console.log("마지막 줄");
  `);
  assert.deepEqual(readdirSync(logs).sort(), ["konayuki.log", "konayuki.log.1", "konayuki.log.2", "konayuki.log.3"]);
  assert.equal(read(), "마지막 줄\n");
  for (let n = 1; n <= 3; n++) {
    const file = `konayuki.log.${n}`;
    assert.equal(statSync(join(logs, file)).size, limit);
    assert.equal(read(file)[0], String(5 - n));
  }
});

test("큰 UTF-8 출력은 글자가 깨지지 않게 나눈다", (t) => {
  const { run, read } = fixture(t);
  const length = 1_800_000;
  run(`process.stdout.write("눈".repeat(${length}))`);
  assert.equal(read("konayuki.log.1") + read(), "눈".repeat(length));
});
