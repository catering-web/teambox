# Starts the "Team Clock Phone" emulator (if needed), waits for it, installs and opens the app.
$ErrorActionPreference = 'Stop'
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
$adb = "$sdk\platform-tools\adb.exe"
$apk = Join-Path $PSScriptRoot 'app\build\outputs\apk\debug\app-debug.apk'

& $adb start-server | Out-Null
if (-not ((& $adb devices) -match "emulator-\d+\s+device")) {
  Write-Host 'Starting the virtual phone...'
  # Fixed public DNS servers: the emulator's default DNS sometimes stops resolving after network changes.
  Start-Process -FilePath "$sdk\emulator\emulator.exe" -ArgumentList '-avd', 'TeamClock_Phone', '-gpu', 'auto', '-dns-server', '8.8.8.8,1.1.1.1'
  & $adb wait-for-device
  do { Start-Sleep -Seconds 3; $boot = (& $adb shell getprop sys.boot_completed 2>$null) } until ($boot -match '1')
  Write-Host 'Phone booted.'
}
& $adb install -r $apk
# Give the app the permissions it asks for, so testing isn't interrupted by pop-ups.
foreach ($p in 'ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'CAMERA', 'POST_NOTIFICATIONS') {
  & $adb shell pm grant com.teamclock.app "android.permission.$p" 2>$null
}
& $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
Write-Host 'APP-OPENED'
