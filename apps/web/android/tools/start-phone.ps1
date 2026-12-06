# Starts the virtual phone (if needed), updates TeamBox to the version on the website, and opens it.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb start-server | Out-Null
if (-not ((& $adb devices) -match "emulator-\d+\s+device")) {
  Write-Host 'Starting the virtual phone (1-3 minutes)...'
  Start-Process -FilePath "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -ArgumentList '-avd', 'TeamClock_Phone', '-gpu', 'auto', '-dns-server', '8.8.8.8,1.1.1.1', '-no-snapshot-load'
  & $adb wait-for-device
  do { Start-Sleep -Seconds 3 } until ((& $adb shell getprop sys.boot_completed 2>$null) -match '1')
  Write-Host 'Phone booted. Waiting for its internet...'
  do { Start-Sleep -Seconds 3 } until ((& $adb shell ping -c 1 -W 2 team-clock-80x.pages.dev 2>$null) -match '1 received')
}
$dir = Join-Path $env:TEMP 'teambox-download-test'
New-Item -ItemType Directory -Force $dir | Out-Null
$apk = Join-Path $dir 'TeamBox.apk'
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest 'https://team-clock-80x.pages.dev/files/TeamBox.apk' -OutFile $apk
Write-Host 'Updating TeamBox from the website...'
& $adb install -r $apk
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
& $adb shell dumpsys package com.teamclock.app | Select-String 'versionName' | Select-Object -First 1
Write-Host 'PHONE-READY  (keep this tab open: closing it closes the virtual phone)'
