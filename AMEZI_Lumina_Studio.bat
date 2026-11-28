@echo off
title AMEZI Lumina Studio Launcher
setlocal
cd /d "%~dp0"

set "PORT=8765"
set "URL=http://127.0.0.1:%PORT%"

echo Starting AMEZI Lumina Studio backend on %URL% ...
start "AMEZI Lumina Backend" /min cmd /c "cd /d "%~dp0backend" && .venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port %PORT%"

REM Wait up to 20 seconds for /api/health to respond
powershell -NoProfile -Command "$u='%URL%/api/health'; for($i=0;$i -lt 40;$i++){ try { $r=Invoke-WebRequest -UseBasicParsing -Uri $u -TimeoutSec 2; if($r.StatusCode -eq 200){ exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1"

REM Prefer native frameless Edge/Chrome --app window; fallback to default browser
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
set "CHROME=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"

if exist "%EDGE%" (
  start "" "%EDGE%" --app="%URL%" --window-size=1520,920
) else if exist "%CHROME%" (
  start "" "%CHROME%" --app="%URL%" --window-size=1520,920
) else (
  start "" "%URL%"
)

endlocal
