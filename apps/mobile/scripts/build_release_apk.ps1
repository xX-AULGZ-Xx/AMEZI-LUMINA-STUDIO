$ErrorActionPreference = "Stop"

$mobileRoot = Split-Path -Parent $PSScriptRoot
$repoRoot = Split-Path -Parent (Split-Path -Parent $mobileRoot)
Push-Location $mobileRoot

try {
    $sdkPath = $env:ANDROID_HOME
    if (-not $sdkPath -or -not (Test-Path $sdkPath)) {
        $sdkPath = Join-Path $env:LOCALAPPDATA "Android\Sdk"
    }
    if (-not (Test-Path $sdkPath)) {
        throw "Android SDK not found at $sdkPath."
    }
    $env:ANDROID_HOME = $sdkPath
    $env:ANDROID_SDK_ROOT = $sdkPath

    Write-Host "=== [1/6] Generating Studio Android Launcher Icons ===" -ForegroundColor Cyan
    $pyExe = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"
    if (Test-Path $pyExe) {
        & $pyExe (Join-Path $mobileRoot "scripts\generate_icons.py")
    }

    Write-Host "=== [2/6] Ensuring Local Release Signing Keystore ===" -ForegroundColor Cyan
    $androidDir = Join-Path $mobileRoot "android"
    $jksPath = Join-Path $androidDir "amezi-release.jks"
    $propsPath = Join-Path $androidDir "keystore.properties"

    if (-not (Test-Path $jksPath)) {
        $candidates = @()
        if ($env:JAVA_HOME) { $candidates += (Join-Path $env:JAVA_HOME "bin\keytool.exe") }
        $candidates += @(
            "C:\Program Files\Java\jdk-21\bin\keytool.exe",
            "C:\Program Files\Android\Android Studio\jbr\bin\keytool.exe",
            "C:\Program Files\Java\jdk-17\bin\keytool.exe"
        )
        $keytoolExe = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
        if (-not $keytoolExe) {
            $keytoolExe = "keytool"
        }
        $storePass = "AmeziLumina2026!"
        & $keytoolExe -genkeypair -noprompt -keystore $jksPath -keyalg RSA -keysize 2048 -validity 10000 `
            -alias "amezi-mobile" -storepass $storePass -keypass $storePass `
            -dname "CN=AMEZI Lumina Studio, OU=Mobile, O=AMEZI, L=Bangkok, ST=Bangkok, C=TH"
        if ($LASTEXITCODE -ne 0) { throw "keytool failed to create release keystore" }

        @(
            "storeFile=amezi-release.jks"
            "storePassword=$storePass"
            "keyAlias=amezi-mobile"
            "keyPassword=$storePass"
        ) | Set-Content -Path $propsPath -Encoding ASCII
        Write-Host "Created local signing keystore: $jksPath (git-ignored)" -ForegroundColor Yellow
    }

    Write-Host "=== [3/6] Running Mobile Unit Tests & Vite Build ===" -ForegroundColor Cyan
    npm test
    if ($LASTEXITCODE -ne 0) { throw "Vitest failed" }
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Vite build failed" }

    Write-Host "=== [4/6] Syncing Capacitor Android ===" -ForegroundColor Cyan
    npx cap sync android
    if ($LASTEXITCODE -ne 0) { throw "cap sync failed" }

    $escapedSdk = $sdkPath.Replace("\", "\\").Replace(":", "\:")
    Set-Content -Path (Join-Path $androidDir "local.properties") -Value "sdk.dir=$escapedSdk" -Encoding ASCII

    Write-Host "=== [5/6] Running Android JUnit & Compiling Signed arm64 Release APK ===" -ForegroundColor Cyan
    Push-Location $androidDir
    try {
        .\gradlew.bat testDebugUnitTest assembleRelease
        if ($LASTEXITCODE -ne 0) { throw "Gradle release build failed" }
    } finally {
        Pop-Location
    }

    Write-Host "=== [6/6] Packaging Signed Release APK ===" -ForegroundColor Cyan
    $apkSrc = Join-Path $androidDir "app\build\outputs\apk\release\app-release.apk"
    $outDir = Join-Path $mobileRoot "output"
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    $pkgVersion = (Get-Content -Raw (Join-Path $mobileRoot "package.json") | ConvertFrom-Json).version
    $apkDest = Join-Path $outDir "AMEZI_Lumina_Mobile_v${pkgVersion}_arm64.apk"
    Copy-Item -Force $apkSrc $apkDest
    $mb = [math]::Round((Get-Item $apkDest).Length / 1MB, 2)
    Write-Host "SUCCESS! Signed arm64 Release APK ready: $apkDest ($mb MB)" -ForegroundColor Green
} finally {
    Pop-Location
}
