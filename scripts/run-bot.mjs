// 백그라운드 실행 전용. 같은 프로세스에서 실행해 종료 신호와 종료 코드를 유지한다.
import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { Writable } from "node:stream";

const MAX_BYTES = 5 * 1024 * 1024;
const BACKUPS = 3;
mkdirSync("logs", { recursive: true, mode: 0o700 });

function rotatingLog(file) {
  let size = statSync(file, { throwIfNoEntry: false })?.size ?? 0;
  // 잠금으로 이동이 실패하면 다음 기록 때 같은 파일부터 재시도한다.
  let nextArchive = BACKUPS;
  function rotate() {
    for (; nextArchive > 0; nextArchive--) {
      const i = nextArchive;
      try {
        renameSync(i === 1 ? file : `${file}.${i - 1}`, `${file}.${i}`);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    nextArchive = BACKUPS;
    size = 0;
  }

  return new Writable({
    write(chunk, _encoding, done) {
      // process.exit() 직전의 오류도 기록하도록 동기 쓰기를 사용한다.
      try {
        if (size && size + chunk.length > MAX_BYTES) rotate();
        for (let offset = 0; offset < chunk.length;) {
          if (offset > 0) rotate();
          let end = Math.min(offset + MAX_BYTES, chunk.length);
          // 여러 파일에 걸치는 긴 메시지에서도 UTF-8 문자가 갈라지지 않게 한다.
          while (end > offset && (chunk[end] & 0xc0) === 0x80) end--;
          if (end === offset) end = offset + MAX_BYTES;
          const part = chunk.subarray(offset, end);
          appendFileSync(file, part, { mode: 0o600 });
          size += part.length;
          offset = end;
        }
      } catch (error) {
        // 파일 잠금이나 디스크 오류가 있어도 채팅 수신은 계속한다.
        reportError(`[konayuki] 로그 기록 실패: ${error.message}\n`);
      }
      done();
    },
  });
}

// PowerShell에서 stderr를 병합하면 오류가 발생할 수 있어 Node에서 직접 합친다.
const reportError = process.stderr.write.bind(process.stderr);
const stdout = rotatingLog("logs/konayuki.log");
const stderr = process.platform === "win32" ? stdout : rotatingLog("logs/konayuki.err.log");
process.stdout.write = stdout.write.bind(stdout);
process.stderr.write = stderr.write.bind(stderr);
console.log(`[launcher] ${new Date().toISOString()} konayuki start`);
process.on("uncaughtExceptionMonitor", (error) => console.error(error));
await import("../dist/index.js");
