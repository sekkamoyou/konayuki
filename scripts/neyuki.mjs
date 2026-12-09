import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const receiptPath = resolve(root, "web/src/neyuki/source.json");
const files = {
  "css/tokens.css": "web/src/neyuki/tokens.css",
  "css/type.css": "web/src/neyuki/type.css",
  "css/primitives.css": "web/src/neyuki/primitives.css",
  LICENSE: "web/public/neyuki-license.txt",
};
const args = process.argv.slice(2);
const [mode, sourceDir, ref = "HEAD"] = args;
assert.ok(mode === "--update" || mode === "--check", "사용법: neyuki.mjs --update [원본 경로] [커밋] | --check [원본 경로]");
assert.ok(args.length <= (mode === "--update" ? 3 : 2), "지원하지 않는 인자");
const source = resolve(root, sourceDir ?? "../neyuki");
const hash = data => createHash("sha256").update(data).digest("hex");
const blob = (revision, file) => execFileSync("git", ["-C", source, "show", `${revision}:${file}`], { maxBuffer: 10 * 1024 * 1024 });

if (mode === "--update") {
  const revision = execFileSync("git", ["-C", source, "rev-parse", "--verify", `${ref}^{commit}`], { encoding: "utf8" }).trim();
  // 모든 원본을 먼저 읽는다. 잘못된 커밋·누락 파일은 복사본을 변경하기 전에 실패한다.
  const contents = Object.fromEntries(Object.keys(files).map(file => [file, blob(revision, file)]));
  const receipt = { revision, files: Object.fromEntries(Object.entries(contents).map(([file, data]) => [file, hash(data)])) };
  for (const [file, target] of Object.entries(files)) {
    const path = resolve(root, target);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, contents[file]);
  }
  writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
  console.log(`neyuki 갱신: ${revision}`);
} else {
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  assert.match(receipt.revision, /^[a-f0-9]{40}$/, "원본 커밋이 올바르지 않다");
  assert.deepEqual(Object.keys(receipt.files).sort(), Object.keys(files).sort(), "배포 파일 목록이 다르다");
  for (const [file, target] of Object.entries(files)) {
    assert.equal(hash(readFileSync(resolve(root, target))), receipt.files[file], `${target}이 기록된 원본과 다르다. neyuki:update로 갱신할 것`);
    if (sourceDir) assert.equal(hash(blob(receipt.revision, file)), receipt.files[file], `${file}이 기록된 커밋과 다르다`);
  }
  console.log(`neyuki 검사 통과: ${receipt.revision} · CSS 3개와 MIT 라이선스${sourceDir ? " · 원본 커밋 일치" : ""}`);
}
