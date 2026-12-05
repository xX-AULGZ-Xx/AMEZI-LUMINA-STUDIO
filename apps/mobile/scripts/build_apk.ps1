$ErrorActionPreference = "Stop"

$mobileRoot = Split-Path -Parent $PSScriptRoot
Push-Location $mobileRoot

try {
    $sdkPath = $env:ANDROID_HOME
    if (-not $sdkPath -or -not (Test-Path $sdkPath)) {
        $sdkPath = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    }
    if (-not (Test-Path $sdkPath)) {
        throw "Android SDK not found at $sdkPath. Set ANDROID_HOME or install Android SDK."
    }
    $env:ANDROID_HOME = $sdkPath
    $env:ANDROID_SDK_ROOT = $sdkPath

    Write-Host "=== [1/4] Typecheck & Build Mobile WebGL2 Bundle ===" -ForegroundColor Cyan
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Vite build failed" }

    Write-Host "=== [2/4] Sync Capacitor Android Platform ===" -ForegroundColor Cyan
    if (-not (Test-Path (Join-Path $mobileRoot "android"))) {
        npx cap add android
        if ($LASTEXITCODE -ne 0) { throw "cap add android failed" }
    }
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync android failed" }

    # Ensure local.properties points to Android SDK with escaped backslashes
    $escapedSdk = $sdkPath.Replace("\", "\\").Replace(":", "\:")
    Set-Content -Path (Join-Path $mobileRoot "android\local.properties") -Value "sdk.dir=$escapedSdk" -Encoding ASCII

    Write-Host "=== [3/4] Compiling Android APK (Gradle assembleDebug) ===" -ForegroundColor Cyan
    Push-Location (Join-Path $mobileRoot "android")
    try {
        .\gradlew.bat assembleDebug
        if ($LASTEXITCODE -ne 0) { throw "Gradle assembleDebug failed" }
    } finally {
        Pop-Location
    }

    Write-Host "=== [4/4] Packaging APK Output ===" -ForegroundColor Cyan
    $apkSrc = Join-Path $mobileRoot "android\app\build\outputs\apk\debug\app-debug.apk"
    $outDir = Join-Path $mobileRoot "output"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    $apkDest = Join-Path $outDir "AMEZI_Lumina_Mobile_debug.apk"
    Copy-Item -Force $apkSrc $apkDest
    $mb = [math]::Round((Get-Item $apkDest).Length / 1MB, 2)
    Write-Host "SUCCESS! Android APK ready: $apkDest ($mb MB)" -ForegroundColor Green
} finally {
    Pop-Location
}
