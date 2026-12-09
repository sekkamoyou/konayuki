#!/bin/bash
# 봇을 macOS LaunchAgent 로 등록해 로그인 시 자동 시작하고, 죽으면 다시 띄운다.
#
#   설치:   bash scripts/install-service.sh
#   제거:   bash scripts/install-service.sh --uninstall
#   상태:   launchctl print gui/$UID/com.konayuki.bot | head -20
#
# node 경로를 설치 시점에 박아 넣는다(launchd 는 PATH 가 최소라 절대경로가 필요).
# nvm 으로 node 버전을 바꿨다면 이 스크립트를 다시 실행하면 된다.
set -euo pipefail

LABEL="com.konayuki.bot"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
PROJECT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

unload() {
  launchctl bootout "gui/$UID/$LABEL" 2>/dev/null || launchctl unload "$PLIST" 2>/dev/null || true
}

if [[ "${1:-}" == "--uninstall" ]]; then
  unload
  rm -f "$PLIST"
  echo "제거 완료: $LABEL"
  exit 0
fi

NODE="$(command -v node || true)"
[[ -x "$NODE" ]] || { echo "오류: node 를 찾을 수 없음. nvm 을 쓴다면 먼저 'nvm use' 후 다시 실행."; exit 1; }
[[ -f "$PROJECT/dist/index.js" ]] || { echo "오류: dist/index.js 없음. 먼저 'npm run build' 실행."; exit 1; }
[[ -f "$PROJECT/.env" ]] || echo "경고: .env 가 없음 — 봇이 즉시 종료될 수 있음."

mkdir -p "$PROJECT/logs" "$HOME/Library/LaunchAgents"

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$PROJECT/dist/index.js</string>
  </array>
  <!-- dotenv 가 .env 를 cwd 에서 읽으므로 반드시 프로젝트 디렉터리 -->
  <key>WorkingDirectory</key><string>$PROJECT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <!-- 설정 오류로 즉시 죽을 때 재시작 폭주를 막는다 -->
  <key>ThrottleInterval</key><integer>30</integer>
  <key>StandardOutPath</key><string>$PROJECT/logs/konayuki.log</string>
  <key>StandardErrorPath</key><string>$PROJECT/logs/konayuki.err.log</string>
</dict>
</plist>
PLIST_EOF

plutil -lint "$PLIST" >/dev/null

unload
launchctl bootstrap "gui/$UID" "$PLIST" 2>/dev/null || launchctl load -w "$PLIST"

echo "설치 완료: $LABEL"
echo "  node    : $NODE"
echo "  project : $PROJECT"
echo "  로그    : $PROJECT/logs/konayuki.log"
