"""AMEZI Lumina Studio — Headless FastAPI + Uvicorn Sidecar Worker for Electron.

Lean PyInstaller executable (`amezi_worker.exe`) with zero pywebview/pythonnet/WinForms overhead:
- Binds to the port passed via `--port` (or auto-finds a free port starting at 8765).
- Monitors `--parent-pid` on Windows via OpenProcess + WaitForSingleObject so if Electron is ever
  force-terminated, the worker exits cleanly within 1 second (zero orphan processes).
- Supports `--smoke-test` for automated build verification.
"""

from __future__ import annotations

import argparse
import ctypes
import faulthandler
import os
import socket
import sys
import threading
import time
import traceback
import urllib.request
from pathlib import Path

import uvicorn

from app.main import app


def _find_free_port(preferred: int = 8765) -> int:
    for port in range(preferred, preferred + 50):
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


def _start_parent_watchdog(parent_pid: int, server: uvicorn.Server) -> None:
    if parent_pid <= 0 or sys.platform != "win32":
        return

    def _watch() -> None:
        SYNCHRONIZE = 0x00100000
        INFINITE = 0xFFFFFFFF
        WAIT_OBJECT_0 = 0x00000000
        try:
            kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
            kernel32.OpenProcess.argtypes = [ctypes.c_uint32, ctypes.c_int, ctypes.c_uint32]
            kernel32.OpenProcess.restype = ctypes.c_void_p
            kernel32.WaitForSingleObject.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
            kernel32.WaitForSingleObject.restype = ctypes.c_uint32
            kernel32.CloseHandle.argtypes = [ctypes.c_void_p]
            kernel32.CloseHandle.restype = ctypes.c_int

            handle = kernel32.OpenProcess(SYNCHRONIZE, 0, int(parent_pid))
            if not handle:
                return
            try:
                res = int(kernel32.WaitForSingleObject(handle, INFINITE))
            finally:
                kernel32.CloseHandle(handle)
            # Only exit if parent process ACTUALLY terminated (WAIT_OBJECT_0); never exit on WAIT_FAILED!
            if res != WAIT_OBJECT_0:
                return
            server.should_exit = True
            time.sleep(1.5)
            os._exit(0)
        except Exception:
            pass

    t = threading.Thread(target=_watch, name="amezi-parent-watchdog", daemon=True)
    t.start()


def _wait_for_health(url: str, timeout_s: float = 20.0) -> bool:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.5) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.15)
    return False


def main() -> None:
    # Always maintain a rolling crash log + native C/C++ faulthandler in ~/.amezi_lumina/worker.log
    log_dir = Path.home() / ".amezi_lumina"
    log_dir.mkdir(parents=True, exist_ok=True)
    log_path = log_dir / "worker.log"
    try:
        if log_path.exists() and log_path.stat().st_size > 5 * 1024 * 1024:
            log_path.write_text("", encoding="utf-8")
    except OSError:
        pass
    log_f = log_path.open("a", encoding="utf-8", buffering=1)
    try:
        faulthandler.enable(file=log_f, all_threads=True)
    except Exception:
        pass
    if sys.stdout is None:
        sys.stdout = log_f
    if sys.stderr is None:
        sys.stderr = log_f

    def _log_excepthook(exc_type, exc_value, exc_tb) -> None:
        try:
            log_f.write(f"\n[{time.strftime('%Y-%m-%d %H:%M:%S')}] UNHANDLED EXCEPTION:\n")
            traceback.print_exception(exc_type, exc_value, exc_tb, file=log_f)
            log_f.flush()
        except Exception:
            pass

    sys.excepthook = _log_excepthook

    parser = argparse.ArgumentParser(description="AMEZI Lumina Studio Headless Worker")
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--parent-pid", type=int, default=0)
    parser.add_argument("--smoke-test", action="store_true")
    args, _ = parser.parse_known_args()

    port = args.port if args.port > 0 else _find_free_port(8765)

    config = uvicorn.Config(
        app,
        host=args.host,
        port=port,
        log_config=None,
        log_level="warning",
        access_log=False,
    )
    server = uvicorn.Server(config)

    if args.smoke_test:
        server.install_signal_handlers = lambda: None  # type: ignore[method-assign]
        t = threading.Thread(target=server.run, name="amezi-worker-smoke", daemon=True)
        t.start()
        ok = _wait_for_health(f"http://127.0.0.1:{port}/api/health", timeout_s=25.0)
        server.should_exit = True
        t.join(timeout=3.0)
        sys.exit(0 if ok else 1)

    _start_parent_watchdog(args.parent_pid, server)
    server.run()


if __name__ == "__main__":
    main()
