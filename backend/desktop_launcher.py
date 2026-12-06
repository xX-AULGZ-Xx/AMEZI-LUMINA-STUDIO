"""AMEZI Lumina Studio — Windows Native Desktop App Entrypoint.

PyInstaller + Embedded FastAPI + PyWebView 6.2 (Edge WebView2) + Pure-ctypes Win32 Native Shell:
- Windows 11/10 DWM Dark Title Bar (#111318) & persisted window geometry
- Instant native Win32 Splash Screen (<50ms) + persistent WebView2 profile
- Single-Instance Guard + authenticated local IPC for Windows "Open With" & Explorer Drag & Drop
- Native Windows Explorer Folder/File dialogs & Reveal in Explorer via window.pywebview.api
- Native Windows Taskbar Progress Bar (ITaskbarList3)
- Native Multi-Monitor Secondary Windows (/backdrop-display & /tether-monitor)
- Windows System Tray (optional Minimize-to-Tray on Close)
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path
from typing import Any

import uvicorn

from app.version import APP_VERSION
from app.main import app
from native_win32 import (
    APP_USER_MODEL_ID,
    STATE_DIR,
    NativeSplashScreen,
    SingleInstanceGuard,
    TaskbarProgress,
    Win32SystemTray,
    apply_dark_titlebar,
    capture_window_geometry,
    find_own_hwnd_by_title,
    load_window_state,
    restore_and_focus_hwnd,
    reveal_in_explorer,
    save_window_state,
    set_app_user_model_id,
)

MAIN_WINDOW_TITLE = "AMEZI Lumina Studio"


def _resolve_icon_path() -> Path | None:
    candidates: list[Path] = []
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        candidates.append(Path(sys._MEIPASS) / "amezi_lumina.ico")  # type: ignore[attr-defined]
        candidates.append(Path(sys.executable).resolve().parent / "amezi_lumina.ico")
    here = Path(__file__).resolve()
    candidates.append(here.parent.parent / "installer" / "amezi_lumina.ico")
    candidates.append(here.parent / "amezi_lumina.ico")
    for p in candidates:
        if p.exists():
            return p
    return None


def _extract_cli_paths(argv: list[str]) -> list[str]:
    paths: list[str] = []
    for raw in argv[1:]:
        if not raw or raw.startswith("-"):
            continue
        try:
            p = Path(raw).expanduser()
            if p.exists():
                paths.append(str(p.resolve()))
        except Exception:
            continue
    return paths


def _find_free_port(preferred: int = 8765) -> int:
    for port in range(preferred, preferred + 40):
        # On Windows, SO_REUSEADDR allows bind() to succeed on an already-listening port.
        # Probe with connect_ex first, then bind to guarantee a truly free port.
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
            time.sleep(0.15)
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
    try:
        while True:
            time.sleep(1.0)
    except KeyboardInterrupt:
        pass


class NativeDesktopBridge:
    """JS-callable native Windows bridge exposed as `window.pywebview.api`."""

    def __init__(self, base_url: str, initial_paths: list[str] | None = None) -> None:
        self._base_url = base_url.rstrip("/")
        self._window: Any = None
        self._hwnd: int = 0
        self._taskbar = TaskbarProgress(0)
        self._secondary: dict[str, Any] = {}
        self._pending_paths: list[str] = list(initial_paths or [])
        self._lock = threading.Lock()
        self._dialog_lock = threading.Lock()
        self._state = load_window_state()
        self._close_to_tray = bool(self._state.get("closeToTray", False))
        self._force_exit = False

    def attach_window(self, window: Any) -> None:
        self._window = window

    def attach_hwnd(self, hwnd: int) -> None:
        self._hwnd = int(hwnd)
        self._taskbar.set_hwnd(self._hwnd)

    @property
    def close_to_tray(self) -> bool:
        return self._close_to_tray

    @property
    def force_exit(self) -> bool:
        return self._force_exit

    def request_force_exit(self) -> None:
        self._force_exit = True
        self._taskbar.set_progress("none", 0, 100)
        for kind in list(self._secondary.keys()):
            self.close_secondary_window(kind)
        if self._window is not None:
            try:
                self._window.destroy()
            except Exception:
                pass

    def show_main_window(self) -> None:
        if self._window is not None:
            try:
                self._window.show()
                self._window.restore()
            except Exception:
                pass
        if self._hwnd:
            restore_and_focus_hwnd(self._hwnd)

    def push_open_paths(self, paths: list[str]) -> None:
        clean = [str(p) for p in paths if p]
        if not clean:
            return
        with self._lock:
            self._pending_paths.extend(clean)
        self.show_main_window()
        if self._window is not None:
            try:
                payload = json.dumps(clean)
                self._window.evaluate_js(
                    f"window.dispatchEvent(new CustomEvent('amezi:native-open-paths', {{ detail: {payload} }}));"
                )
            except Exception:
                pass

    # --- JS-Exposed API Methods (window.pywebview.api.*) ---

    def get_native_info(self) -> dict[str, Any]:
        return {
            "isNative": True,
            "platform": sys.platform,
            "version": APP_VERSION,
            "closeToTray": self._close_to_tray,
            "monitors": self.list_monitors(),
            "profilePath": str(STATE_DIR / "webview2"),
        }

    def consume_pending_paths(self) -> list[str]:
        with self._lock:
            out = list(self._pending_paths)
            self._pending_paths.clear()
            return out

    def pick_folder(self, initial_dir: str = "", title: str = "Select Folder") -> str | None:
        if self._window is None:
            return None
        if not self._dialog_lock.acquire(blocking=False):
            return None
        try:
            import webview

            start_dir = initial_dir if (initial_dir and Path(initial_dir).exists()) else ""
            dialog_type = getattr(webview, "FileDialog", None)
            folder_mode = dialog_type.FOLDER if dialog_type is not None else webview.FOLDER_DIALOG
            res = self._window.create_file_dialog(folder_mode, directory=start_dir)
            if isinstance(res, (list, tuple)) and len(res) > 0:
                return str(res[0])
            if isinstance(res, str) and res:
                return res
        except Exception:
            pass
        finally:
            self._dialog_lock.release()
        return None

    def pick_files(
        self,
        title: str = "Open Files",
        file_types: list[str] | None = None,
        allow_multiple: bool = False,
        initial_dir: str = "",
    ) -> list[str]:
        if self._window is None:
            return []
        if not self._dialog_lock.acquire(blocking=False):
            return []
        try:
            import webview

            start_dir = initial_dir if (initial_dir and Path(initial_dir).exists()) else ""
            dialog_type = getattr(webview, "FileDialog", None)
            open_mode = dialog_type.OPEN if dialog_type is not None else webview.OPEN_DIALOG
            ft = tuple(file_types) if file_types else ("All files (*.*)",)
            res = self._window.create_file_dialog(
                open_mode,
                directory=start_dir,
                allow_multiple=bool(allow_multiple),
                file_types=ft,
            )
            if isinstance(res, (list, tuple)):
                return [str(p) for p in res if p]
            if isinstance(res, str) and res:
                return [res]
        except Exception:
            pass
        finally:
            self._dialog_lock.release()
        return []

    def reveal_in_explorer(self, path: str) -> bool:
        return reveal_in_explorer(path)

    def set_taskbar_progress(self, state: str = "none", completed: int = 0, total: int = 100) -> bool:
        return self._taskbar.set_progress(state, int(completed), int(total))

    def list_monitors(self) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        try:
            import webview

            screens = list(getattr(webview, "screens", []) or [])
            for idx, scr in enumerate(screens):
                out.append(
                    {
                        "index": idx,
                        "width": int(getattr(scr, "width", 1920)),
                        "height": int(getattr(scr, "height", 1080)),
                        "x": int(getattr(scr, "x", 0)),
                        "y": int(getattr(scr, "y", 0)),
                        "isPrimary": idx == 0,
                    }
                )
        except Exception:
            pass
        return out

    def open_secondary_window(
        self,
        kind: str = "backdrop",
        monitor_index: int | None = None,
        fullscreen: bool = True,
    ) -> bool:
        route = "/backdrop-display" if kind == "backdrop" else "/tether-monitor"
        title = (
            "AMEZI Lumina — Guest Display"
            if kind == "backdrop"
            else "AMEZI Lumina — Client Live Monitor"
        )
        existing = self._secondary.get(kind)
        if existing is not None:
            try:
                existing.show()
                existing.restore()
                hwnd = find_own_hwnd_by_title(title)
                if hwnd:
                    restore_and_focus_hwnd(hwnd)
                return True
            except Exception:
                self._secondary.pop(kind, None)

        try:
            import webview

            screens = list(getattr(webview, "screens", []) or [])
            target_screen = None
            if screens:
                if monitor_index is not None and 0 <= int(monitor_index) < len(screens):
                    target_screen = screens[int(monitor_index)]
                elif len(screens) > 1:
                    # Prefer Monitor 2 automatically for Guest Display / Client Monitor
                    target_screen = screens[1]
                else:
                    target_screen = screens[0]

            use_fullscreen = bool(fullscreen and len(screens) > 1)
            sec_win = webview.create_window(
                title,
                f"{self._base_url}{route}",
                width=1280,
                height=800,
                screen=target_screen,
                fullscreen=use_fullscreen,
                background_color="#090B0F",
            )
            if sec_win is None:
                return False
            self._secondary[kind] = sec_win

            def _on_sec_shown() -> None:
                sec_hwnd = find_own_hwnd_by_title(title)
                if sec_hwnd:
                    apply_dark_titlebar(sec_hwnd, caption_hex="#090B0F")

            def _on_sec_closed() -> None:
                self._secondary.pop(kind, None)

            sec_win.events.shown += _on_sec_shown
            sec_win.events.closed += _on_sec_closed
            return True
        except Exception:
            return False

    def close_secondary_window(self, kind: str = "backdrop") -> bool:
        win = self._secondary.pop(kind, None)
        if win is None:
            return False
        try:
            win.destroy()
            return True
        except Exception:
            return False

    def set_close_to_tray(self, enabled: bool) -> bool:
        self._close_to_tray = bool(enabled)
        save_window_state({"closeToTray": self._close_to_tray})
        return self._close_to_tray

    def minimize_to_tray(self) -> bool:
        if self._window is None:
            return False
        try:
            self._window.hide()
            return True
        except Exception:
            return False


_NATIVE_UI_LOCK_JS = r"""
(function() {
  if (window.__ameziNativeLockInstalled) return;
  window.__ameziNativeLockInstalled = true;
  document.addEventListener('contextmenu', function(e) {
    var el = e.target;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
      return;
    }
    if (!e.defaultPrevented) {
      e.preventDefault();
    }
  }, false);
  window.addEventListener('keydown', function(e) {
    var key = (e.key || '').toLowerCase();
    if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && (key === 'r' || key === 'p'))) {
      e.preventDefault();
    }
  }, true);
})();
"""


def main() -> None:
    # PyInstaller windowless (console=False) sets sys.stdout/sys.stderr to None,
    # which crashes uvicorn's DefaultFormatter.isatty(). Redirect safely to a log file.
    if sys.stdout is None or sys.stderr is None:
        STATE_DIR.mkdir(parents=True, exist_ok=True)
        log_f = (STATE_DIR / "desktop.log").open("a", encoding="utf-8", buffering=1)
        if sys.stdout is None:
            sys.stdout = log_f
        if sys.stderr is None:
            sys.stderr = log_f

    set_app_user_model_id(APP_USER_MODEL_ID)

    smoke_test = "--smoke-test" in sys.argv
    cli_paths = _extract_cli_paths(sys.argv)
    icon_path = _resolve_icon_path()

    single_instance = SingleInstanceGuard()
    if not smoke_test:
        if not single_instance.acquire_or_forward(cli_paths):
            sys.exit(0)

    splash = NativeSplashScreen(
        title=MAIN_WINDOW_TITLE,
        subtitle=f"v{APP_VERSION} · Starting 16-bit RAW & GPU AI Engine...",
        icon_path=icon_path,
    )
    if not smoke_test:
        splash.start()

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
        splash.close()
        single_instance.release()
        sys.exit(1)

    bridge = NativeDesktopBridge(url, initial_paths=cli_paths)
    tray: Win32SystemTray | None = None

    def _on_ipc_message(msg: dict[str, Any]) -> None:
        paths = msg.get("paths")
        if isinstance(paths, list) and paths:
            bridge.push_open_paths([str(p) for p in paths])
        else:
            bridge.show_main_window()

    single_instance.start_ipc_server(_on_ipc_message)

    try:
        import webview
        from webview.dom import DOMEventHandler

        saved = load_window_state()
        create_kwargs: dict[str, Any] = {
            "width": int(saved["width"]),
            "height": int(saved["height"]),
            "min_size": (860, 600),
            "maximized": bool(saved.get("maximized", False)),
            "background_color": "#111318",
            "js_api": bridge,
        }
        if saved.get("x") is not None and saved.get("y") is not None:
            create_kwargs["x"] = int(saved["x"])
            create_kwargs["y"] = int(saved["y"])

        window = webview.create_window(MAIN_WINDOW_TITLE, url, **create_kwargs)
        if window is None:
            raise RuntimeError("webview.create_window returned None")
        bridge.attach_window(window)

        def _on_shown() -> None:
            splash.close()
            hwnd = find_own_hwnd_by_title(MAIN_WINDOW_TITLE)
            if hwnd:
                apply_dark_titlebar(hwnd, caption_hex="#111318", border_hex="#232732", text_hex="#E6EAF2")
                bridge.attach_hwnd(hwnd)

        def _on_loaded() -> None:
            splash.close()
            try:
                window.evaluate_js(_NATIVE_UI_LOCK_JS)
            except Exception:
                pass
            # Bind native Explorer file/folder Drag & Drop with real OS paths
            try:
                def _on_drop(e: dict[str, Any]) -> None:
                    dt = e.get("dataTransfer") if isinstance(e, dict) else None
                    files = dt.get("files") if isinstance(dt, dict) else None
                    if not isinstance(files, list):
                        return
                    dropped = [
                        str(f.get("pywebviewFullPath"))
                        for f in files
                        if isinstance(f, dict) and f.get("pywebviewFullPath")
                    ]
                    if dropped:
                        bridge.push_open_paths(dropped)

                window.dom.document.events.drop += DOMEventHandler(_on_drop, False, False)
            except Exception:
                pass

        def _on_closing() -> bool:
            hwnd = find_own_hwnd_by_title(MAIN_WINDOW_TITLE)
            if hwnd:
                geom = capture_window_geometry(hwnd)
                if geom:
                    save_window_state(geom)
            if bridge.close_to_tray and not bridge.force_exit:
                try:
                    window.hide()
                except Exception:
                    pass
                return False
            return True

        window.events.shown += _on_shown
        window.events.loaded += _on_loaded
        window.events.closing += _on_closing

        tray = Win32SystemTray(
            tooltip=f"{MAIN_WINDOW_TITLE} v{APP_VERSION}",
            icon_path=icon_path,
            on_show=bridge.show_main_window,
            on_backdrop=lambda: bridge.open_secondary_window("backdrop"),
            on_tether=lambda: bridge.open_secondary_window("tether"),
            on_exit=bridge.request_force_exit,
        )
        tray.start()

        profile_dir = STATE_DIR / "webview2"
        profile_dir.mkdir(parents=True, exist_ok=True)
        webview.start(
            gui="edgechromium",
            private_mode=False,
            storage_path=str(profile_dir),
            icon=str(icon_path) if icon_path else None,
            debug=False,
        )
    except Exception:
        splash.close()
        _launch_browser_app_fallback(url)
    finally:
        splash.close()
        if tray is not None:
            tray.stop()
        single_instance.release()
        server.should_exit = True
        srv_thread.join(timeout=3.0)


if __name__ == "__main__":
    main()
