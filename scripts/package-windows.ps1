param(
    [string]$Version = "1.1.0"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$Root = Split-Path -Parent $PSScriptRoot
$BinDir = Join-Path $Root "build\bin"
$ReleaseDir = Join-Path $Root "build\release"
$StageDir = Join-Path $ReleaseDir "NGUN-X-v$Version-windows-amd64"
$ZipPath = "$StageDir.zip"

if (-not (Test-Path (Join-Path $BinDir "ngun-x.exe"))) {
    throw "ngun-x.exe not found in $BinDir. Run 'wails build' first."
}

if (Test-Path $StageDir) { Remove-Item $StageDir -Recurse -Force }
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
New-Item -ItemType Directory -Force -Path $StageDir | Out-Null

# 1. Core Desktop App + Bundled Video Extractor
Copy-Item (Join-Path $BinDir "ngun-x.exe") $StageDir -Force
if (Test-Path (Join-Path $BinDir "yt-dlp.exe")) {
    Copy-Item (Join-Path $BinDir "yt-dlp.exe") $StageDir -Force
}

# 2. Browser Extensions (Chrome & Firefox)
$ExtOut = Join-Path $StageDir "extension"
New-Item -ItemType Directory -Force -Path $ExtOut | Out-Null
Copy-Item (Join-Path $Root "extension\chrome") $ExtOut -Recurse -Force
Copy-Item (Join-Path $Root "extension\firefox") $ExtOut -Recurse -Force
Copy-Item (Join-Path $Root "extension\README.md") $ExtOut -Force

# 3. Quick Start Guide
$QuickStart = @"
NGUN-X v$Version — Portable Windows Bundle
==========================================

1. Jalankan Aplikasi Desktop:
   - Klik ganda: ngun-x.exe
   - (yt-dlp.exe sudah disertakan di folder yang sama untuk deteksi YouTube/1000+ situs video)

2. Pasang Ekstensi Browser (Opsional):
   - Chrome / Edge / Brave:
     Buka chrome://extensions -> Developer mode -> Load unpacked -> pilih folder "extension\chrome"
   - Mozilla Firefox:
     Buka about:debugging#/runtime/this-firefox -> Load Temporary Add-on -> pilih "extension\firefox\manifest.json"

3. Localhost Browser Bridge:
   - Aktif otomatis di http://127.0.0.1:45890 saat ngun-x.exe berjalan.
"@
Set-Content -Path (Join-Path $StageDir "README.txt") -Value $QuickStart -Encoding UTF8

Compress-Archive -Path $StageDir -DestinationPath $ZipPath -CompressionLevel Optimal
Remove-Item $StageDir -Recurse -Force

$Info = Get-Item $ZipPath
Write-Output ("Created: {0} ({1:N2} MB)" -f $Info.FullName, ($Info.Length / 1MB))
