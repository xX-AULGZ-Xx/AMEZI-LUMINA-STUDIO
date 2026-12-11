param(
    [switch]$SkipFrontend,
    [switch]$SkipWorker
)
$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"
$DesktopDir = Join-Path $RepoRoot "apps\desktop"
$IconPath = Join-Path $PSScriptRoot "amezi_lumina.ico"

# Read APP_VERSION directly from backend/app/version.py (single source of truth)
$VersionPy = Get-Content -Raw (Join-Path $RepoRoot "backend\app\version.py")
if ($VersionPy -match 'APP_VERSION\s*=\s*"([^"]+)"') {
    $AppVersion = $Matches[1]
} else {
    throw "Could not parse APP_VERSION from backend/app/version.py"
}
Write-Host "Building AMEZI Lumina Studio v$AppVersion ..." -ForegroundColor Magenta

Write-Host "=== [1/5] Building Production React/WebGL2 Frontend ===" -ForegroundColor Cyan
if ($SkipFrontend -and (Test-Path (Join-Path $DesktopDir "dist\index.html"))) {
    Write-Host "Reusing existing frontend dist (-SkipFrontend)" -ForegroundColor Yellow
} else {
    Push-Location $DesktopDir
    npm run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "Frontend build failed" }
    Pop-Location
}

Write-Host "=== [2/5] Generating Studio App Icon (.ico) ===" -ForegroundColor Cyan
& $Py (Join-Path $PSScriptRoot "make_icon.py")
if ($LASTEXITCODE -ne 0) { throw "Icon generation failed" }

Write-Host "=== [3/5] Packaging Lean Headless Python Worker (amezi_worker.exe) ===" -ForegroundColor Cyan
$WorkerDist = Join-Path $PSScriptRoot "build_worker"
if ($SkipWorker -and (Test-Path (Join-Path $WorkerDist "amezi_worker\amezi_worker.exe"))) {
    Write-Host "Reusing existing amezi_worker.exe (-SkipWorker)" -ForegroundColor Yellow
} else {
    Push-Location $PSScriptRoot
    & $Py -m PyInstaller --noconfirm --clean --distpath $WorkerDist --workpath (Join-Path $PSScriptRoot "build") (Join-Path $PSScriptRoot "amezi_worker.spec")
    if ($LASTEXITCODE -ne 0) { Pop-Location; throw "PyInstaller worker build failed" }
    Pop-Location
}

Write-Host "=== [4/5] Packaging Electron Native Shell (Chromium + Sidecar) ===" -ForegroundColor Cyan
$ElectronStage = Join-Path $PSScriptRoot "build_electron_src"
$ElectronOut = Join-Path $PSScriptRoot "build_electron_out"
$FinalDist = Join-Path $PSScriptRoot "dist\AMEZI_Lumina_Studio"

if (Test-Path $ElectronStage) { Remove-Item -Recurse -Force $ElectronStage }
if (Test-Path $ElectronOut) { Remove-Item -Recurse -Force $ElectronOut }
if (Test-Path $FinalDist) { Remove-Item -Recurse -Force $FinalDist }

New-Item -ItemType Directory -Force -Path (Join-Path $ElectronStage "electron") | Out-Null
Copy-Item -Force (Join-Path $DesktopDir "electron\main.cjs") (Join-Path $ElectronStage "electron\main.cjs")
Copy-Item -Force (Join-Path $DesktopDir "electron\preload.cjs") (Join-Path $ElectronStage "electron\preload.cjs")
Copy-Item -Force $IconPath (Join-Path $ElectronStage "electron\amezi_lumina.ico")

$ElectronPkgPath = Join-Path $DesktopDir "node_modules\electron\package.json"
if (-not (Test-Path $ElectronPkgPath)) {
    throw "Electron package.json not found at $ElectronPkgPath"
}
$ElectronVersion = (Get-Content -Raw $ElectronPkgPath | ConvertFrom-Json).version
Write-Host "Using Electron runtime v$ElectronVersion" -ForegroundColor DarkGray

$StagePkg = @{
    name = "amezi-lumina-studio"
    version = $AppVersion
    description = "AMEZI Lumina Studio - Pro RAW Photo Management & 16-bit WebGL2 Develop"
    author = "AMEZI Studio"
    main = "electron/main.cjs"
} | ConvertTo-Json
[System.IO.File]::WriteAllText((Join-Path $ElectronStage "package.json"), $StagePkg, (New-Object System.Text.UTF8Encoding($false)))

$PackagerBin = Join-Path $DesktopDir "node_modules\.bin\electron-packager.cmd"
if (-not (Test-Path $PackagerBin)) {
    throw "electron-packager not found at $PackagerBin"
}

& $PackagerBin $ElectronStage "AMEZI_Lumina_Studio" `
    --platform=win32 `
    --arch=x64 `
    --electron-version=$ElectronVersion `
    --icon=$IconPath `
    --out=$ElectronOut `
    --overwrite `
    --asar `
    --app-version="$AppVersion" `
    --extra-resource=$IconPath
if ($LASTEXITCODE -ne 0) { throw "electron-packager failed" }

$PackagedDir = Join-Path $ElectronOut "AMEZI_Lumina_Studio-win32-x64"
if (-not (Test-Path $PackagedDir)) {
    throw "Electron packaged output not found at $PackagedDir"
}

New-Item -ItemType Directory -Force -Path (Split-Path -Parent $FinalDist) | Out-Null
Move-Item -Force $PackagedDir $FinalDist

# Bundle headless PyInstaller worker inside Electron resources\worker\
$TargetWorkerDir = Join-Path $FinalDist "resources\worker"
New-Item -ItemType Directory -Force -Path $TargetWorkerDir | Out-Null
Copy-Item -Recurse -Force (Join-Path $WorkerDist "amezi_worker\*") $TargetWorkerDir

Write-Host "=== [5/5] Compiling Windows Installer (.exe) with Inno Setup 6 ===" -ForegroundColor Cyan
$IsccCandidates = @(
    "C:\Program Files (x86)\Inno Setup 6\ISCC.exe",
    "C:\Program Files\Inno Setup 6\ISCC.exe",
    (Join-Path $env:LOCALAPPDATA "Programs\Inno Setup 6\ISCC.exe")
)
$Iscc = $IsccCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $Iscc) {
    $cmd = Get-Command iscc -ErrorAction SilentlyContinue
    if ($cmd) { $Iscc = $cmd.Source }
}
if (-not $Iscc) {
    throw "Inno Setup 6 ISCC.exe not found! Install via: winget install JRSoftware.InnoSetup"
}

& $Iscc "/DMyAppVersion=$AppVersion" (Join-Path $PSScriptRoot "amezi_lumina_setup.iss")
if ($LASTEXITCODE -ne 0) { throw "Inno Setup compile failed" }

$SetupExe = Join-Path $PSScriptRoot "output\AMEZI_Lumina_Studio_Setup.exe"
if (Test-Path $SetupExe) {
    $SizeMb = [math]::Round((Get-Item $SetupExe).Length / 1MB, 1)
    Write-Host "`nSUCCESS! Electron + Worker Installer ready: $SetupExe ($SizeMb MB)" -ForegroundColor Green
} else {
    throw "Installer output not found at $SetupExe"
}
