# Background-tracking test: sends the app to the Home screen, then walks the fake GPS
# north from the job site and back (about 1 km), one step every 20 seconds.
$adb = "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe"
& $adb shell input keyevent KEYCODE_HOME
Write-Host 'App sent to background (Home screen).'
$lng = -80.1413105
$start = 25.7824509
$steps = @(0.001, 0.002, 0.004, 0.006, 0.009, 0.006, 0.003, 0.001, 0)  # degrees north (~110 m each 0.001)
foreach ($d in $steps) {
  $lat = $start + $d
  & $adb emu geo fix $lng $lat | Out-Null
  Write-Host ("{0:HH:mm:ss}  GPS -> {1:N5}, {2:N5}  (~{3} m from site)" -f (Get-Date), $lat, $lng, [math]::Round($d * 111000))
  Start-Sleep -Seconds 20
}
Write-Host 'WALK-DONE'
