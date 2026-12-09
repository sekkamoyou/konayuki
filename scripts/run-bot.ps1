# 작업 스케줄러가 호출하는 실행 래퍼(Windows).
# 콘솔 창을 띄우지 않고 봇을 실행하며 출력은 logs\konayuki.log 에 누적한다.
$ErrorActionPreference = "Stop"

$project = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $project
New-Item -ItemType Directory -Force -Path "logs" | Out-Null

$exe = if (Test-Path -LiteralPath ".\node.exe" -PathType Leaf) { ".\node.exe" } else { "node.exe" }
Add-Content -LiteralPath "logs\konayuki.log" -Encoding UTF8 -Value "[$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')] 봇 시작"

# dotenv 가 .env 를 현재 디렉터리에서 읽으므로 위에서 Set-Location 이 필요하다.
# PowerShell 5.1 에서 ErrorActionPreference="Stop" + 2>&1 은 첫 stderr 출력에서
# 스크립트를 중단시키므로 cmd 리다이렉션으로 실행해 로그를 기록하고 종료 코드를 유지한다.
cmd.exe /d /c "$exe dist\index.js >> logs\konayuki.log 2>&1"

# 실패 코드를 그대로 넘겨야 작업 스케줄러의 자동 재시작이 동작한다.
exit $LASTEXITCODE
