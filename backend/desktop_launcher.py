"""AMEZI Lumina Studio — Standalone Windows Desktop App Entrypoint (PyInstaller + Embedded FastAPI + WebView2)."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

from app.main import app


def _find_free_port(preferred: int = 8765) -> int:
    for port in range(preferred, preferred + 40):
        # On Windows, SO_REUSEADDR allows bind() to succeed on an already-listening port!
        # Probe with connect_ex first, then bind without SO_REUSEADDR to guarantee a truly free port.
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            probe.settimeout(0.15)
            if probe.connect_ex(("127.0.0.1", port)) == 0:
                continue
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("0.0.0.0", port))
                return port
            except OSError:
                continue
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("0.0.0.0", 0))
        return int(s.getsockname()[1])


def _wait_for_health(url: str, timeout_s: float = 20.0) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.2)
    return False


def _launch_browser_app_fallback(url: str) -> None:
    """Fallback to native Edge/Chrome --app frameless window if pywebview/WebView2 fails."""
    candidates = [
        Path(os.environ.get("ProgramFiles(x86)", "")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        Path(os.environ.get("ProgramFiles", "")) / "Microsoft" / "Edge" / "Application" / "msedge.exe",
        Path(os.environ.get("ProgramFiles", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
        Path(os.environ.get("ProgramFiles(x86)", "")) / "Google" / "Chrome" / "Application" / "chrome.exe",
    ]
    for exe in candidates:
        if exe.exists():
            proc = subprocess.Popen([str(exe), f"--app={url}", "--window-size=1520,920"])
            proc.wait()
            return
    webbrowser.open(url)
    # Keep alive until interrupted if opened in default browser
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        pass


def main() -> None:
    # PyInstaller windowless (console=False) sets sys.stdout/sys.stderr to None,
    # which crashes uvicorn's DefaultFormatter.isatty(). Redirect safely to a log file!
    if sys.stdout is None or sys.stderr is None:
        log_dir = Path.home() / ".amezi_lumina"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_f = (log_dir / "desktop.log").open("a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_f
        if sys.stderr is None:
            sys.stderr = log_f

    # Support headless smoke-test mode (--smoke-test) for automated build verification
    smoke_test = "--smoke-test" in sys.argv
    port = _find_free_port(8765)
    url = f"http://127.0.0.1:{port}"

    config = uvicorn.Config(
        app,
        host="0.0.0.0",
        port=port,
        log_config=None,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)
    server.install_signal_handlers = lambda: None  # type: ignore[method-assign]

    srv_thread = threading.Thread(target=server.run, name="amezi-uvicorn", daemon=True)
    srv_thread.start()

    ready = _wait_for_health(f"{url}/api/health", timeout_s=25.0)
    if smoke_test:
        server.should_exit = True
        srv_thread.join(timeout=3.0)
        sys.exit(0 if ready else 1)

    if not ready:
        sys.exit(1)

    try:
        import webview

        window = webview.create_window(
            "AMEZI Lumina Studio",
            url,
            width=1520,
            height=920,
            min_size=(1024, 680),
            background_color="#111318",
        )
        _ = window
        webview.start(gui="edgechromium")
    except Exception:
        _launch_browser_app_fallback(url)
    finally:
        server.should_exit = True
        srv_thread.join(timeout=3.0)


if __name__ == "__main__":
    main()
