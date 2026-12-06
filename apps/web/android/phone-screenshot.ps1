# Saves a screenshot of the virtual phone to android\screenshots\phone.png
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
$dir = Join-Path $PSScriptRoot 'screenshots'
New-Item -ItemType Directory -Force $dir | Out-Null
& $adb shell screencap -p /sdcard/screen.png
& $adb pull /sdcard/screen.png (Join-Path $dir 'phone.png') | Out-Null
Write-Host 'SCREENSHOT-SAVED'
