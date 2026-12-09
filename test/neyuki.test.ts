import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("neyuki vendoring은 고정한 커밋을 검증하고 변조·잘못된 갱신을 거부한다", () => {
  const root = mkdtempSync(join(tmpdir(), "konayuki-neyuki-"));
  try {
    const source = join(root, "source"), consumer = join(root, "consumer");
    for (const dir of [join(source, "css"), join(consumer, "scripts")]) mkdirSync(dir, { recursive: true });
    const files = ["css/tokens.css", "css/type.css", "css/primitives.css", "LICENSE"];
    for (const file of files) writeFileSync(join(source, file), `${file}\n`);
    const git = (...args: string[]) => execFileSync("git", ["-C", source, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    git("init", "-q"); git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial");
    const revision = git("rev-parse", "HEAD").trim();
    const script = join(consumer, "scripts/neyuki.mjs");
    writeFileSync(script, readFileSync(new URL("../scripts/neyuki.mjs", import.meta.url)));
    const run = (...args: string[]) => execFileSync(process.execPath, [script, ...args], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
    run("--update", source, revision);
    const receipt = join(consumer, "web/src/neyuki/source.json");
    assert.equal(JSON.parse(readFileSync(receipt, "utf8")).revision, revision);
    assert.equal(readFileSync(join(consumer, "web/src/neyuki/tokens.css"), "utf8"), "css/tokens.css\n");
    assert.equal(readFileSync(join(consumer, "web/public/neyuki-license.txt"), "utf8"), "LICENSE\n");
    run("--check"); run("--check", source);
    writeFileSync(join(source, "css/tokens.css"), "new upstream\n");
    git("add", "."); git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "upstream change");
    run("--check", source); // 최신 HEAD가 달라도 고정한 원본을 검사한다.
    const target = join(consumer, "web/src/neyuki/tokens.css");
    writeFileSync(target, "modified locally\n");
    assert.throws(() => run("--check"));
    const previousReceipt = readFileSync(receipt, "utf8");
    assert.throws(() => run("--update", source, "missing-ref"));
    assert.equal(readFileSync(target, "utf8"), "modified locally\n");
    assert.equal(readFileSync(receipt, "utf8"), previousReceipt);
    run("--update", source, revision); run("--check", source);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
