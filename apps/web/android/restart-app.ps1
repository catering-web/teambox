# Restarts the app on the virtual phone, waits, then saves a screenshot and the web page's console log.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$dir = Join-Path $PSScriptRoot 'screenshots'
New-Item -ItemType Directory -Force $dir | Out-Null
& $adb shell am force-stop com.teamclock.app
& $adb logcat -c
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Start-Sleep -Seconds 25
& $adb shell screencap -p /sdcard/screen.png
& $adb pull /sdcard/screen.png (Join-Path $dir 'phone.png') | Out-Null
& $adb logcat -d -s 'Capacitor:*' 'Capacitor/Console:*' 'chromium:*' 'Capacitor/Plugin:*' | Select-Object -Last 60 | Set-Content (Join-Path $dir 'log.txt')
Write-Host 'RESTART-DONE'
