# Full zone-exit test on the virtual phone (run from apps\web).
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& .\android\run-on-emulator.ps1
Write-Host 'Waiting for the app and network...'
Start-Sleep -Seconds 40
& $adb shell ping -c 1 heriuvavbcrkxazzmzpl.supabase.co | Select-Object -First 2
node android/tools/cdp.mjs android/tools/fix-bubbys.js
Start-Sleep -Seconds 5
& $adb emu geo fix -80.1413105 25.7824509 | Out-Null
node android/tools/cdp.mjs android/tools/clockin.js
& .\android\tools\bg-walk.ps1
Start-Sleep -Seconds 30
node android/tools/cdp.mjs android/tools/exits.js
Write-Host 'EXIT-TEST-DONE'
