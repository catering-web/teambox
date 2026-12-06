# Offline-screen test only (app already installed). Paths are absolute so the working folder doesn't matter.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$android = Split-Path $PSScriptRoot -Parent
$shots = Join-Path $android 'screenshots'
function Save-Shot($name) {
  & $adb shell screencap -p /sdcard/screen.png
  & $adb pull /sdcard/screen.png (Join-Path $shots "$name.png") | Out-Null
  Write-Host "saved $name.png"
}
New-Item -ItemType Directory -Force $shots | Out-Null
Write-Host 'Internet OFF, opening the app...'
& $adb shell svc wifi disable
& $adb shell svc data disable
Start-Sleep -Seconds 5
& $adb shell am force-stop com.teamclock.app
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Start-Sleep -Seconds 25
Save-Shot 'offline'
Write-Host 'Internet ON, waiting for the app to reconnect by itself...'
& $adb shell svc wifi enable
& $adb shell svc data enable
Start-Sleep -Seconds 45
Save-Shot 'reconnected'
& $adb shell input keyevent KEYCODE_HOME
Start-Sleep -Seconds 4
Save-Shot 'home'
Write-Host 'OFFLINE-TEST-DONE'
