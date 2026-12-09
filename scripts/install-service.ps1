# 봇을 Windows 작업 스케줄러에 등록해 로그인 시 자동 시작하고, 죽으면 다시 띄운다.
# macOS 의 scripts/install-service.sh 와 같은 역할이다.
#
#   설치:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-service.ps1
#   제거:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-service.ps1 -Uninstall
#   상태:  Get-ScheduledTask -TaskName "Konayuki Bot" | Get-ScheduledTaskInfo
param([switch]$Uninstall)

$ErrorActionPreference = "Stop"
$taskName = "Konayuki Bot"
$project = Split-Path -Parent $PSScriptRoot

if ($Uninstall) {
  Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "제거 완료: $taskName"
  return
}

$bundledNode = Test-Path -LiteralPath "$project\node.exe" -PathType Leaf
if (-not $bundledNode -and -not (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue)) {
  throw "node 를 찾을 수 없음. Node.js 22.12+ (권장 24) 를 설치하고 새 터미널에서 다시 실행."
}
if (-not (Test-Path -LiteralPath "$project\dist\index.js" -PathType Leaf)) {
  throw "dist\index.js 없음. 소스에서 실행한다면 npm ci 다음 npm run build를 실행."
}
if (-not (Test-Path -LiteralPath "$project\.env" -PathType Leaf)) {
  Write-Warning ".env 가 없음 — 봇이 즉시 종료될 수 있음."
}

# -WindowStyle Hidden 으로 콘솔 창을 숨기고, powershell 이 node 의 부모로 남아
# 종료 코드를 작업 스케줄러에 전달하므로 재시작 설정이 동작한다.
$action = New-ScheduledTaskAction -Execute "powershell.exe" `
  -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$project\scripts\run-bot.ps1`"" `
  -WorkingDirectory $project

$trigger = New-ScheduledTaskTrigger -AtLogOn

$settings = New-ScheduledTaskSettingsSet `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -ExecutionTimeLimit ([TimeSpan]::Zero) `
  -RestartCount 255 -RestartInterval (New-TimeSpan -Minutes 1) `
  -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Start-ScheduledTask -TaskName $taskName

Write-Host "설치 완료: $taskName"
Write-Host "  project : $project"
Write-Host "  로그    : $project\logs\konayuki.log"
