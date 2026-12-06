# Builds the signed TeamBox release app and puts it on the website as public/files/TeamBox.apk.
# Before a new version: raise versionCode (and versionName) in app/build.gradle.
$ErrorActionPreference = 'Stop'
$env:JAVA_HOME = (Get-ChildItem "$env:LOCALAPPDATA\jdk21" -Directory | Select-Object -First 1).FullName
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
Set-Location $PSScriptRoot
if (-not (Test-Path 'keystore.properties')) { throw 'No signing key. Run tools\make-release-key.ps1 first.' }
.\gradlew.bat assembleRelease --console=plain
$apk = Join-Path $PSScriptRoot 'app\build\outputs\apk\release\app-release.apk'
$dest = Join-Path (Split-Path $PSScriptRoot -Parent) 'public\files'
New-Item -ItemType Directory -Force $dest | Out-Null
Copy-Item $apk (Join-Path $dest 'TeamBox.apk') -Force
# Check the signature is the TeamBox key.
$apksigner = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory | Sort-Object Name -Descending | Select-Object -First 1
& (Join-Path $apksigner.FullName 'apksigner.bat') verify --print-certs (Join-Path $dest 'TeamBox.apk') | Select-String 'SHA-256'
Write-Host ("APK size: {0:N1} MB" -f ((Get-Item (Join-Path $dest 'TeamBox.apk')).Length / 1MB))
Write-Host 'RELEASE-DONE'
