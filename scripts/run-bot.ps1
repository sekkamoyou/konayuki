# Windows 작업 스케줄러에서 시작할 때 프로젝트 디렉터리의 .env와 로그를 사용한다.
$ErrorActionPreference = "Stop"

$project = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $project
$exe = if (Test-Path -LiteralPath ".\node.exe" -PathType Leaf) { ".\node.exe" } else { "node.exe" }
& $exe scripts\run-bot.mjs

# 실패 코드를 그대로 넘겨야 작업 스케줄러의 자동 재시작이 동작한다.
exit $LASTEXITCODE
