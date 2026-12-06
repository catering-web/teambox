# Builds the Android app (debug version) and installs it on a running emulator/phone if one is connected.
$ErrorActionPreference = 'Stop'
# Java 21 (Gradle 8.14 can't run on the Java 25 that ships with Android Studio).
$env:JAVA_HOME = (Get-ChildItem "$env:LOCALAPPDATA\jdk21" -Directory | Select-Object -First 1).FullName
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
Set-Location $PSScriptRoot
.\gradlew.bat assembleDebug --console=plain
$apk = Join-Path $PSScriptRoot 'app\build\outputs\apk\debug\app-debug.apk'
Write-Host "APK: $apk"
$adb = Join-Path $env:ANDROID_HOME 'platform-tools\adb.exe'
if ((& $adb devices) -match "`tdevice") {
  & $adb install -r $apk
  & $adb shell monkey -p com.teamclock.app -c android.intent.category.LAUNCHER 1 | Out-Null
  Write-Host 'Installed and opened on the virtual phone.'
} else {
  Write-Host 'No phone/emulator connected; skipped install.'
}
Write-Host 'BUILD-DONE'
