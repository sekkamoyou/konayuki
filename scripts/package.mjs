// 압축만 풀면 실행되는 Windows 배포본을 만든다.
//
//   npm run package                     # 현재 Node.js 버전의 Windows 실행 파일 동봉
//   node scripts/package.mjs --no-runtime  # node.exe 제외(사용자가 Node 설치한 경우)
//
// macOS 에서도 Windows 에서도 같은 코드로 동작한다(CI 와 로컬이 같은 산출물).
// node.exe 는 공식 배포본에서 받아 넣으므로 크로스 빌드가 가능하다.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

const PROJECT = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(readFileSync(join(PROJECT, "package.json"), "utf8"));
const NODE_VERSION = process.env.BUNDLE_NODE_VERSION ?? process.version; // 예: v24.14.0
const TARGET = "win-x64";
const withRuntime = !process.argv.includes("--no-runtime");

const OUT = join(PROJECT, "build");
const STAGE = join(OUT, "konayuki"); // zip 내부 루트 폴더
const ZIP = join(OUT, `konayuki-${pkg.version}-${TARGET}${withRuntime ? "" : "-noruntime"}.zip`);

const run = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: "inherit" });
const windows = process.platform === "win32";
// .cmd 래퍼 대신 npm CLI를 실행해 Windows에서도 셸 인자 해석을 피한다.
const npm = windows
  ? (args, cwd) => run(process.execPath, [process.env.npm_execpath ?? join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"), ...args], cwd)
  : (args, cwd) => run("npm", args, cwd);

console.log(`▶ konayuki ${pkg.version} → ${TARGET}${withRuntime ? ` (node ${NODE_VERSION} 포함)` : ""}`);

// 1) 빌드 산출물 준비
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
npm(["run", "build"], PROJECT);

// 2) 런타임 의존성만 설치.
//    devDependencies 를 빼기 위해 package.json+lock 만 복사한 임시 트리에서 npm ci 를 돌린다.
console.log("▶ 런타임 의존성 설치 (--omit=dev)");
const depsDir = mkdtempSync(join(tmpdir(), "konayuki-deps-"));
try {
  cpSync(join(PROJECT, "package.json"), join(depsDir, "package.json"));
  cpSync(join(PROJECT, "package-lock.json"), join(depsDir, "package-lock.json"));
  npm(["ci", "--omit=dev", "--ignore-scripts", "--no-bin-links"], depsDir);
  cpSync(join(depsDir, "node_modules"), join(STAGE, "node_modules"), { recursive: true });
} finally {
  rmSync(depsDir, { recursive: true, force: true });
}

// 3) 다른 플랫폼용 prebuild 제거 (better-sqlite3 는 8개 플랫폼 바이너리를 동봉한다)
const prebuilds = join(STAGE, "node_modules", "better-sqlite3", "prebuilds");
const sqliteBinding = "win32-x64.node";
if (!existsSync(join(prebuilds, sqliteBinding))) throw new Error(`better-sqlite3 ${sqliteBinding} 누락`);
for (const entry of readdirSync(prebuilds)) {
  if (entry !== sqliteBinding) rmSync(join(prebuilds, entry), { recursive: true, force: true });
}

// 4) 앱 파일 및 라이선스. server.ts 가 process.cwd()/web/dist 를 서빙하므로 레포 구조를 그대로 유지한다.
cpSync(join(PROJECT, "dist"), join(STAGE, "dist"), { recursive: true });
cpSync(join(PROJECT, "web", "dist"), join(STAGE, "web", "dist"), { recursive: true });
cpSync(join(PROJECT, "package.json"), join(STAGE, "package.json"));
cpSync(join(PROJECT, "LICENSE"), join(STAGE, "LICENSE"));
cpSync(join(PROJECT, "THIRD_PARTY_NOTICES.md"), join(STAGE, "THIRD_PARTY_NOTICES.md"));
cpSync(join(PROJECT, ".env.example"), join(STAGE, ".env.example"));
cpSync(join(PROJECT, "scripts", "run-bot.ps1"), join(STAGE, "scripts", "run-bot.ps1"));
cpSync(join(PROJECT, "scripts", "install-service.ps1"), join(STAGE, "scripts", "install-service.ps1"));
cpSync(join(PROJECT, "assets"), join(STAGE, "assets"), { recursive: true });

const noticesDir = join(STAGE, "THIRD_PARTY_LICENSES");
mkdirSync(noticesDir, { recursive: true });
const bundledLicenses = [
  [join(PROJECT, "web", "public", "neyuki-license.txt"), "NEYUKI-LICENSE.txt"],
  [join(PROJECT, "node_modules", "pretendard-jp", "dist", "LICENSE.txt"), "PRETENDARD-JP-OFL-1.1.txt"],
  [join(PROJECT, "web", "dist", "bundled-js-licenses.md"), "WEB-BUNDLE-LICENSES.md"],
  // @googleapis/youtube는 라이선스 전문을 생략하므로 같은 원문의 사본을 동봉한다.
  [join(STAGE, "node_modules", "googleapis-common", "LICENSE"), "APACHE-2.0.txt"],
  // 빌드 도구가 삽입한 런타임 코드는 생성된 모듈 라이선스 목록에 포함되지 않는다.
  [join(PROJECT, "node_modules", "vite", "LICENSE.md"), "VITE-LICENSE.md"],
  [join(PROJECT, "node_modules", "rolldown", "LICENSE"), "ROLLDOWN-LICENSE.txt"],
];
for (const [src, dest] of bundledLicenses) {
  cpSync(src, join(noticesDir, dest));
}

// 5) node.exe 및 Node.js LICENSE 동봉 — 공식 배포 zip 에서 꺼낸다
if (withRuntime) {
  console.log(`▶ node.exe 내려받기 (${NODE_VERSION} ${TARGET})`);
  const name = `node-${NODE_VERSION}-${TARGET}`;
  const url = `https://nodejs.org/dist/${NODE_VERSION}/${name}.zip`;
  const work = mkdtempSync(join(OUT, "runtime-"));
  try {
    const zipPath = join(work, "node.zip");
    run("curl", ["-fsSL", "-o", zipPath, url]);
    // bsdtar는 macOS와 Windows에서 ZIP을 풀 수 있다.
    run("tar", ["-xf", zipPath, "-C", work, `${name}/node.exe`, `${name}/LICENSE`]);
    cpSync(join(work, name, "node.exe"), join(STAGE, "node.exe"));
    cpSync(join(work, name, "LICENSE"), join(noticesDir, "NODE-LICENSE.txt"));
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

// 6) 실행 스크립트
const nodeCall = withRuntime ? '"%~dp0node.exe"' : "node";
writeFileSync(
  join(STAGE, "start.bat"),
  [
    "@echo off",
    "cd /d \"%~dp0\"",
    "if not exist .env (",
    "  echo [!] Copy .env.example to .env and set DASHBOARD_TOKEN before starting.",
    "  pause",
    "  exit /b 1",
    ")",
    `${nodeCall} dist\\index.js`,
    "pause",
    "",
  ].join("\r\n"),
);
writeFileSync(
  join(STAGE, "install-service.bat"),
  [
    "@echo off",
    "cd /d \"%~dp0\"",
    "powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\install-service.ps1 %*",
    "pause",
    "",
  ].join("\r\n"),
);
writeFileSync(
  join(STAGE, "konayuki.vbs"),
  [
    // 파일 조작은 VBS 가 직접 한다. cmd 에 넘기는 명령은 리다이렉션 하나뿐인
    // 단순한 형태로 유지한다 — & 로 이은 다중 문장이나 괄호 if/else 를 넘기면
    // cmd 파싱이 실패하고, 창이 숨겨져 있어 그 오류를 볼 방법이 없다.
    'Option Explicit',
    'Dim shell, fso, root, logDir, logFile, prevFile, exe, stamp, ts',
    'Set shell = CreateObject("WScript.Shell")',
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'root = fso.GetParentFolderName(WScript.ScriptFullName)',
    'shell.CurrentDirectory = root',
    'If Not fso.FileExists(fso.BuildPath(root, ".env")) Then',
    '  MsgBox "Copy .env.example to .env and set DASHBOARD_TOKEN before starting.", 16, "konayuki"',
    '  WScript.Quit 1',
    'End If',
    'logDir = fso.BuildPath(root, "logs")',
    'If Not fso.FolderExists(logDir) Then fso.CreateFolder logDir',
    'logFile = fso.BuildPath(logDir, "konayuki.log")',
    'prevFile = fso.BuildPath(logDir, "konayuki.prev.log")',
    'If fso.FileExists(logFile) Then',
    '  If fso.FileExists(prevFile) Then fso.DeleteFile prevFile, True',
    '  fso.MoveFile logFile, prevFile',
    'End If',
    // 런처가 여기까지 왔다는 표시를 남긴다. 이후 봇이 뜨지 않으면 로그에
    // 이 줄만 남으므로 런처와 봇 중 어디서 막혔는지 구분된다.
    // 봇의 UTF-8 출력과 인코딩이 섞이지 않도록 ASCII 로만 적고, cmd 가 같은
    // 파일에 append 하기 전에 반드시 스트림을 닫는다(닫지 않으면 공유 위반).
    // Now 는 로케일에 따라 "오전/오후" 같은 한글을 포함해 ASCII 파일에서 깨진다.
    // 숫자로 직접 조립한다.
    'ts = Year(Now) & "-" & Right("0" & Month(Now), 2) & "-" & Right("0" & Day(Now), 2) & " " _',
    '  & Right("0" & Hour(Now), 2) & ":" & Right("0" & Minute(Now), 2) & ":" & Right("0" & Second(Now), 2)',
    'Set stamp = fso.CreateTextFile(logFile, True)',
    'stamp.WriteLine "[launcher] " & ts & " konayuki start"',
    'stamp.Close',
    'If fso.FileExists(fso.BuildPath(root, "node.exe")) Then',
    '  exe = "node.exe"',
    'Else',
    '  exe = "node"',
    'End If',
    'shell.Run "cmd /d /c " & exe & " dist\\index.js >> logs\\konayuki.log 2>&1", 0, False',
    "",
  ].join("\r\n"),
);

writeFileSync(
  join(STAGE, "README.txt"),
  "\uFEFF" + [
    "Konayuki — Twitch / CHZZK / YouTube 통합 채팅 봇",
    "",
    "1. .env.example 을 .env 로 복사하고 DASHBOARD_TOKEN 을 안전한 랜덤 문자열로 바꾼다.",
    "2. konayuki.vbs를 실행한다. 콘솔에서 실행하려면 start.bat을 사용한다.",
    "3. 브라우저에서 http://localhost:3117 접속 → DASHBOARD_TOKEN 입력.",
    "   Chrome/Edge 주소창의 설치 아이콘을 누르면 앱처럼 쓸 수 있다.",
    '4. 플랫폼 계정 연결은 대시보드의 "계정 연결" 패널에서 한다.',
    '   각 카드의 "설정 방법"에서 계정별 준비 절차를 확인할 수 있다.',
    "",
    "CHZZK는 네이버 로그인 쿠키를 사용하는 비공식 연동으로 계정 보호조치 위험이 있다.",
    "방송 본계정과 분리된 봇 계정을 사용한다. 자격증명은 로컬에 평문으로 저장된다.",
    "이 프로젝트는 Twitch, NAVER/CHZZK, Google/YouTube와 무관한 독립 도구다.",
    "",
    "로그인 시 자동 시작은 install-service.bat으로 등록하고 -Uninstall 인자로 제거한다.",
    "콘솔 없이 실행할 때의 로그는 logs\\konayuki.log에 기록된다.",
    withRuntime ? "Node.js 설치는 필요 없다(node.exe 동봉)." : "Node.js 22.12+ (권장 24) 를 먼저 설치해야 한다.",
    "라이선스 고지는 LICENSE, THIRD_PARTY_NOTICES.md 및 THIRD_PARTY_LICENSES 폴더에 있습니다.",
    "",
  ].join("\r\n"),
);

// 7) 압축
console.log("▶ 압축");
rmSync(ZIP, { force: true });
if (windows) {
  run("tar.exe", ["-a", "-cf", ZIP, "konayuki"], OUT);
} else {
  run("zip", ["-qr", ZIP, "konayuki"], OUT);
}

const size = (statSync(ZIP).size / (1024 * 1024)).toFixed(1);
console.log(`✔ ${ZIP}  (${size} MB)`);
