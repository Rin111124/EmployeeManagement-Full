$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
Write-Host 'Scan the QR code with Expo Go on your phone (same Wi-Fi).' -ForegroundColor Cyan
npm run dev:employee-mobile
exit $LASTEXITCODE
