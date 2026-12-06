# Zone-exit test when the phone is already running (run from apps\web).
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb shell am force-stop com.teamclock.app
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Start-Sleep -Seconds 30
node android/tools/cdp.mjs android/tools/probe.js
node android/tools/cdp.mjs android/tools/fix-bubbys.js
Start-Sleep -Seconds 5
& $adb emu geo fix -80.1413105 25.7824509 | Out-Null
node android/tools/cdp.mjs android/tools/clockin.js
& .\android\tools\bg-walk.ps1
Start-Sleep -Seconds 30
node android/tools/cdp.mjs android/tools/exits.js
Write-Host 'EXIT-TEST-DONE'
