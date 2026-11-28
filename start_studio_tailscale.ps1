# AMEZI Lumina Studio — Single-Port Tailscale Studio Server Launcher
# Serves both the Studio Web UI and the 16-bit RAW / DirectML AI Backend on port 8765.
#
# Optional PIN lock (uncomment to require a PIN from Tailnet devices):
# $env:AMEZI_ACCESS_PIN = "1234"

param(
    [int]$Port = 8765,
    [switch]$RebuildUI,
    [switch]$EnableHttpsServe
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $MyInvocation.MyCommand.Path
$DistIndex = Join-Path $RepoRoot "apps\desktop\dist\index.html"

if ($RebuildUI -or -not (Test-Path $DistIndex)) {
    Write-Host "[AMEZI] Building Studio Frontend (apps/desktop/dist)..." -ForegroundColor Cyan
    Push-Location (Join-Path $RepoRoot "apps\desktop")
    npm run build
    Pop-Location
}

# Detect Tailscale IP & MagicDNS
$tsIp = $null
$tsDns = $null
$tsCmd = Get-Command tailscale -ErrorAction SilentlyContinue
if ($tsCmd) {
    try {
        $self = (tailscale status --json | ConvertFrom-Json).Self
        $tsIp = ($self.TailscaleIPs | Where-Object { $_ -notmatch ":" } | Select-Object -First 1)
        $tsDns = $self.DNSName.TrimEnd(".")
    } catch {}
}

if ($EnableHttpsServe -and $tsCmd) {
    Write-Host "[AMEZI] Configuring Tailscale HTTPS Serve -> http://127.0.0.1:$Port ..." -ForegroundColor Cyan
    tailscale serve --bg $Port
}

Write-Host ""
Write-Host "============================================================" -ForegroundColor DarkCyan
Write-Host "  AMEZI LUMINA STUDIO — Tailscale Studio Server (Single-Port)" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor DarkCyan
Write-Host "  Local URL     : http://127.0.0.1:$Port" -ForegroundColor White
if ($tsIp) {
    Write-Host "  Tailscale IP  : http://${tsIp}:$Port" -ForegroundColor Green
}
if ($tsDns) {
    Write-Host "  MagicDNS URL  : http://${tsDns}:$Port" -ForegroundColor Green
    if ($EnableHttpsServe) {
        Write-Host "  HTTPS (Serve) : https://$tsDns" -ForegroundColor Green
    } else {
        Write-Host "  Tip (HTTPS)   : Run 'tailscale serve --bg $Port' for https://$tsDns" -ForegroundColor DarkGray
    }
}
if ($env:AMEZI_ACCESS_PIN) {
    Write-Host "  Access PIN    : ENABLED (env AMEZI_ACCESS_PIN)" -ForegroundColor Yellow
} else {
    Write-Host "  Access PIN    : Disabled (Tailnet-Trusted)" -ForegroundColor DarkGray
}
Write-Host "============================================================" -ForegroundColor DarkCyan
Write-Host ""

Push-Location (Join-Path $RepoRoot "backend")
& ".\.venv\Scripts\python.exe" -m uvicorn app.main:app --host 0.0.0.0 --port $Port
Pop-Location
