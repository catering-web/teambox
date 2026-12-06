# Offline-screen test (run from apps\web): build, install, start the app with no internet, then reconnect.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
npm run build | Select-String 'Static'
npx cap sync android | Select-String 'Sync finished'
& .\android\build-debug.ps1
Write-Host 'Turning the phone internet OFF and opening the app...'
& $adb shell svc wifi disable
& $adb shell svc data disable
Start-Sleep -Seconds 5
& $adb shell am force-stop com.teamclock.app
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Start-Sleep -Seconds 25
& .\android\phone-screenshot.ps1
Copy-Item android\screenshots\phone.png android\screenshots\offline.png -Force
Write-Host 'Turning the internet back ON (app should reconnect by itself)...'
& $adb shell svc wifi enable
& $adb shell svc data enable
Start-Sleep -Seconds 40
& .\android\phone-screenshot.ps1
Copy-Item android\screenshots\phone.png android\screenshots\reconnected.png -Force
& $adb shell input keyevent KEYCODE_HOME
Start-Sleep -Seconds 3
& .\android\phone-screenshot.ps1
Copy-Item android\screenshots\phone.png android\screenshots\home.png -Force
Write-Host 'OFFLINE-TEST-DONE'
