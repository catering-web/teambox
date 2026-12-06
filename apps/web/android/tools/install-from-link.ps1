# Installs the app exactly as published: downloads it from the live site and installs it on the virtual phone.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$dir = Join-Path $env:TEMP 'teambox-download-test'
New-Item -ItemType Directory -Force $dir | Out-Null
$apk = Join-Path $dir 'TeamBox.apk'
$ProgressPreference = 'SilentlyContinue'
Invoke-WebRequest 'https://team-clock-80x.pages.dev/files/TeamBox.apk' -OutFile $apk
Write-Host ("Downloaded {0:N1} MB from the website" -f ((Get-Item $apk).Length / 1MB))
& $adb uninstall com.teamclock.app | Out-Null   # the test build used a different signing key
& $adb install $apk
foreach ($p in 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA', 'POST_NOTIFICATIONS') {
  & $adb shell pm grant com.teamclock.app "android.permission.$p" 2>$null
}
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Start-Sleep -Seconds 30
$shots = Join-Path (Split-Path $PSScriptRoot -Parent) 'screenshots'
& $adb shell screencap -p /sdcard/screen.png
& $adb pull /sdcard/screen.png (Join-Path $shots 'release.png') | Out-Null
& $adb shell dumpsys package com.teamclock.app | Select-String 'versionName|signatures' | Select-Object -First 3
Write-Host 'INSTALL-TEST-DONE'
