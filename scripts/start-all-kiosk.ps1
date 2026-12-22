$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
npm run docker:up
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host 'Scan the QR code with Expo Go on your phone (same Wi-Fi).' -ForegroundColor Cyan
npm run dev:kiosk
exit $LASTEXITCODE
