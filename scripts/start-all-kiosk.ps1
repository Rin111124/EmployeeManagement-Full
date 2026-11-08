# scripts/start-all-kiosk.ps1
# Lenh khoi chay tron goi: Docker Backend + May ao Android Studio + Kiosk Cham Cong

$ErrorActionPreference = 'Continue'
Write-Host ""
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host "   KHOI CHAY DOCKER BACKEND & MAY AO ANDROID STUDIO KIOSK CHAM CONG" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host ""

$ProjectRoot = $PSScriptRoot | Split-Path -Parent
Set-Location $ProjectRoot

# -----------------------------------------------------------------
# BUOC 1: DAM BAO DOCKER DAEMON DANG CHAY & BAT TOAN BO CONTAINERS
# -----------------------------------------------------------------
Write-Host "[1/4] Kiem tra va khoi dong Docker services..." -ForegroundColor Yellow

$daemonScript = Join-Path $ProjectRoot "scripts\docker\start-docker-daemon.ps1"
if (Test-Path $daemonScript) {
    & powershell -ExecutionPolicy Bypass -File $daemonScript
}

Write-Host "Khoi chay toan bo container Docker..." -ForegroundColor DarkGray
& docker compose --env-file .env.docker up -d

Write-Host " Docker services da san sang!" -ForegroundColor Green
Write-Host ""

# -----------------------------------------------------------------
# BUOC 2: KHOI DONG MAY AO ANDROID STUDIO (NEU CHUA CHAY)
# -----------------------------------------------------------------
Write-Host "[2/4] Kiem tra may ao Android Studio (AVD)..." -ForegroundColor Yellow

$emulatorPath = "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe"
if (-not (Test-Path $emulatorPath)) {
    $emulatorCmd = Get-Command emulator.exe -ErrorAction SilentlyContinue
    if ($emulatorCmd) { $emulatorPath = $emulatorCmd.Source }
}

if (-not (Test-Path $emulatorPath)) {
    Write-Warning "Khong tim thay emulator.exe tai Android SDK. Vui long kiem tra lai duong dan Android Studio."
} else {
    # Kiem tra xem co may ao nao dang chay khong
    $runningDevices = & adb devices | Where-Object { $_ -match "emulator-\d+\s+device" }
    
    if (-not $runningDevices) {
        # Lay danh sach may ao co san
        $avds = & $emulatorPath -list-avds
        $avdToStart = $null
        if ($avds -contains "Pixel_7") {
            $avdToStart = "Pixel_7"
        } elseif ($avds -and $avds.Count -gt 0) {
            $avdToStart = $avds[0]
        }

        if (-not $avdToStart) {
            Write-Error "Khong tim thay AVD nao trong Android Studio! Hay tao mot may ao trong Device Manager truoc."
        } else {
            # Auto-patch AVD config to use emulated cameras (avoids convert_to_i420 webcam errors)
            $avdConfigPath = "$env:USERPROFILE\.android\avd\${avdToStart}.avd\config.ini"
            if (Test-Path $avdConfigPath) {
                $configContent = Get-Content $avdConfigPath -Raw
                $changed = $false
                if ($configContent -match "hw\.camera\.front=webcam\d+") {
                    $configContent = $configContent -replace "hw\.camera\.front=webcam\d+", "hw.camera.front=emulated"
                    $changed = $true
                }
                if ($configContent -match "hw\.camera\.back=webcam\d+") {
                    $configContent = $configContent -replace "hw\.camera\.back=webcam\d+", "hw.camera.back=emulated"
                    $changed = $true
                }
                if ($changed) {
                    Set-Content $avdConfigPath $configContent -NoNewline
                    Write-Host " Da cau hinh camera may ao sang 'emulated' de tranh loi convert_to_i420." -ForegroundColor Green
                }
            }

            Write-Host "Dang khoi dong may ao: $avdToStart..." -ForegroundColor Cyan
            Start-Process -FilePath $emulatorPath -ArgumentList "-avd", $avdToStart, "-camera-back", "emulated", "-camera-front", "emulated"
            
            Write-Host "Dang cho may ao khoi dong (boot completed)..." -ForegroundColor DarkGray
            & adb wait-for-device
            
            $booted = $false
            $timeout = 60
            $elapsed = 0
            while (-not $booted -and $elapsed -lt $timeout) {
                Start-Sleep -Seconds 3
                $elapsed += 3
                $bootStatus = & adb shell getprop sys.boot_completed 2>$null
                if ($bootStatus -match "1") {
                    $booted = $true
                    break
                }
                Write-Host -NoNewline "."
            }
            Write-Host ""
            if ($booted) {
                Write-Host " May ao $avdToStart da khoi dong thanh cong!" -ForegroundColor Green
            } else {
                Write-Host "May ao dang mo, tiep tuc thiet lap ket noi..." -ForegroundColor Yellow
            }
        }
    } else {
        Write-Host " May ao Android da dang chay san!" -ForegroundColor Green
    }
}
Write-Host ""

# -----------------------------------------------------------------
# BUOC 3: CAU NOI MANG ADB REVERSE
# -----------------------------------------------------------------
Write-Host "[3/4] Cau hinh ADB reverse port forwarding..." -ForegroundColor Yellow

& adb reverse tcp:8081 tcp:8081 2>$null
& adb reverse tcp:8082 tcp:8081 2>$null
& adb reverse tcp:8082 tcp:8082 2>$null
& adb reverse tcp:5000 tcp:5000 2>$null
& adb reverse tcp:5001 tcp:5001 2>$null
& adb reverse tcp:8000 tcp:8000 2>$null

Write-Host " Cau noi mang (5000: Admin API, 5001: Attendance, 8000: AI, 8081/8082: Metro) hoan tat!" -ForegroundColor Green
Write-Host ""

# -----------------------------------------------------------------
# BUOC 4: BUILD VA CHAY KIOSK MOBILE APP TREN MAY AO
# -----------------------------------------------------------------
Write-Host "[4/4] Khoi chay Kiosk Cham Cong (mobile-app)..." -ForegroundColor Yellow

$mobileAppDir = Join-Path $ProjectRoot "attendance\mobile-app"
$expoCmd = Join-Path $mobileAppDir "node_modules\.bin\expo.cmd"
if (-not (Test-Path $expoCmd)) {
    Write-Host "Dang cai dat dependencies cho mobile-app..." -ForegroundColor DarkGray
    npm --prefix attendance/mobile-app install --legacy-peer-deps
}

$metroListening = Get-NetTCPConnection -LocalPort 8081, 8082 -State Listen -ErrorAction SilentlyContinue
$isInstalled = (& adb shell pm list packages com.employeemanagement.kiosk 2>$null) -match "com.employeemanagement.kiosk"

if ($isInstalled) {
    Write-Host " Kiosk app da co tren may ao. Dang mo ung dung..." -ForegroundColor Green
    & adb shell am start -n com.employeemanagement.kiosk/.MainActivity | Out-Null
    
    if ($metroListening) {
        Write-Host " Metro Bundler da dang chay san sang!" -ForegroundColor Green
        Write-Host " Kiosk Cham Cong da san sang tren may ao!" -ForegroundColor Green
    } else {
        Write-Host "Dang khoi chay Metro Bundler..." -ForegroundColor Cyan
        $env:NODE_OPTIONS = "--max-old-space-size=1024"
        node "$mobileAppDir\node_modules\expo\bin\cli" start "$mobileAppDir" --port 8081
    }
} else {
    Write-Host "Kiosk app chua cai dat tren may ao. Tien hanh build va cai dat..." -ForegroundColor Yellow
    npm --prefix attendance/mobile-app run android
}

