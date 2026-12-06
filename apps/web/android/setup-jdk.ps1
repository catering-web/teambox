# Downloads Java 21 (Eclipse Adoptium) for building the Android app, and checks its checksum.
$ErrorActionPreference = 'Stop'
$dir = "$env:LOCALAPPDATA\jdk21"
if (Get-ChildItem $dir -Directory -ErrorAction SilentlyContinue) { Write-Host 'Java 21 already installed.'; return }
New-Item -ItemType Directory -Force $dir | Out-Null
$ProgressPreference = 'SilentlyContinue'
$meta = Invoke-RestMethod 'https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse'
$pkg = $meta[0].binary.package
$zip = Join-Path $env:TEMP 'jdk21.zip'
Write-Host "Downloading $($pkg.name)..."
Invoke-WebRequest $pkg.link -OutFile $zip
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $pkg.checksum.ToUpper()) { throw 'Checksum mismatch, download rejected.' }
Expand-Archive $zip -DestinationPath $dir -Force
Remove-Item $zip
Write-Host "Java 21 ready in $dir"
