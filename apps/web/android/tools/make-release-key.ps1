# Creates the permanent TeamBox signing key (once) in C:\Users\<you>\TeamBox-signing\ and
# writes android\keystore.properties so release builds are signed with it.
# KEEP A BACKUP of the TeamBox-signing folder: without it, phones can't install updates over the old app.
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:USERPROFILE 'TeamBox-signing'
$store = Join-Path $dir 'teambox-release.jks'
$props = Join-Path (Split-Path $PSScriptRoot -Parent) 'keystore.properties'
$keytool = Join-Path ((Get-ChildItem "$env:LOCALAPPDATA\jdk21" -Directory | Select-Object -First 1).FullName) 'bin\keytool.exe'

if (Test-Path $store) {
  Write-Host 'Signing key already exists, keeping it.'
} else {
  New-Item -ItemType Directory -Force $dir | Out-Null
  # Random 32-character password (letters + digits).
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  $bytes = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $password = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
  & $keytool -genkeypair -v -keystore $store -alias teambox -keyalg RSA -keysize 2048 -validity 10000 `
    -storepass $password -keypass $password -dname 'CN=TeamBox, O=TeamBox' | Out-Null
  # The password lives next to the key (same backup) and in the build settings file (not shared).
  Set-Content -Path (Join-Path $dir 'PASSWORD.txt') -Value $password -Encoding ascii
  @"
storeFile=$($store.Replace('\', '/'))
storePassword=$password
keyAlias=teambox
keyPassword=$password
"@ | Set-Content -Path $props -Encoding ascii
  Write-Host "Signing key created in $dir"
}

# The public fingerprint (safe to publish) - used to link Face ID sign-in to the app.
$pw = Get-Content (Join-Path $dir 'PASSWORD.txt')
$line = (& $keytool -list -v -keystore $store -alias teambox -storepass $pw | Select-String 'SHA256:' | Select-Object -First 1).ToString()
$sha = ($line -split 'SHA256:')[-1].Trim()
Set-Content -Path (Join-Path $dir 'sha256.txt') -Value $sha -Encoding ascii
Write-Host "SHA256: $sha"
Write-Host 'KEY-DONE'
