# scripts/start-employee-app.ps1
# Lệnh khởi chạy ứng dụng di động dành cho Nhân viên (Employee Mobile App)
# Port Metro Bundler độc lập: 8085 (Tránh xung đột với Kiosk 8081/8082)

$ProjectRoot = (Get-Item $PSScriptRoot).Parent.FullName
Set-Location $ProjectRoot

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "     KHỞI CHẠY ỨNG DỤNG NHÂN VIÊN (EMPLOYEE MOBILE APP)  " -ForegroundColor Cyan
Write-Host "       Cổng Metro Bundler: 8085 (Độc lập với Kiosk)       " -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host ""

# Cấu hình ADB Reverse nếu có thiết bị kết nối
Write-Host "[1/2] Cấu hình ADB reverse port forwarding..." -ForegroundColor DarkGray
& adb reverse tcp:8085 tcp:8085 2>$null
& adb reverse tcp:5000 tcp:5000 2>$null

Write-Host "[2/2] Khởi chạy Expo Metro Bundler tại cổng 8085..." -ForegroundColor Green
$appDir = Join-Path $ProjectRoot "attendance\employee-mobile-app"
Set-Location $appDir

$env:RCT_METRO_PORT = "8085"
npm start

