$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$Py = Join-Path $RepoRoot "backend\.venv\Scripts\python.exe"

Write-Host "=== [1/4] Building Production React/WebGL2 Frontend ===" -ForegroundColor Cyan
Push-Location (Join-Path $RepoRoot "apps\desktop")
npm run build
Pop-Location

Write-Host "=== [2/4] Generating Studio App Icon (.ico) ===" -ForegroundColor Cyan
& $Py (Join-Path $PSScriptRoot "make_icon.py")

Write-Host "=== [3/4] Packaging Standalone App with PyInstaller ===" -ForegroundColor Cyan
Push-Location $PSScriptRoot
& $Py -m PyInstaller --noconfirm --clean --distpath (Join-Path $PSScriptRoot "dist") --workpath (Join-Path $PSScriptRoot "build") (Join-Path $PSScriptRoot "amezi_lumina.spec")
Pop-Location

Write-Host "=== [4/4] Compiling Windows Installer (.exe) with Inno Setup 6 ===" -ForegroundColor Cyan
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

& $Iscc (Join-Path $PSScriptRoot "amezi_lumina_setup.iss")

$SetupExe = Join-Path $PSScriptRoot "output\AMEZI_Lumina_Studio_Setup.exe"
if (Test-Path $SetupExe) {
    $SizeMb = [math]::Round((Get-Item $SetupExe).Length / 1MB, 1)
    Write-Host "`nSUCCESS! Installer ready: $SetupExe ($SizeMb MB)" -ForegroundColor Green
} else {
    throw "Installer output not found at $SetupExe"
}
