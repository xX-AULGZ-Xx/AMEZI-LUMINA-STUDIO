"""Pure-ctypes Win32 Native Shell utilities for AMEZI Lumina Studio.

Provides:
- AppUserModelID for proper Windows Taskbar grouping & pinning
- Windows 11/10 DWM Dark Title Bar + custom caption & border color
- Window geometry persistence with virtual-desktop bounds clamping
- Instant native Win32 GDI Splash Screen (<50 ms startup feedback)
- Native Windows Taskbar Progress Bar (ITaskbarList3 COM vtable)
- Native Windows System Tray icon & context menu (Shell_NotifyIconW)
- Single-Instance Guard (Win32 Named Mutex + authenticated localhost IPC)
- Native Windows Explorer Reveal (explorer.exe /select,...)
"""

from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import json
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable

IS_WINDOWS = sys.platform == "win32"

APP_USER_MODEL_ID = "AMEZI.LuminaStudio.Desktop"
STATE_DIR = Path.home() / ".amezi_lumina"
WINDOW_STATE_PATH = STATE_DIR / "window_state.json"
INSTANCE_INFO_PATH = STATE_DIR / "instance.json"


# ---------------------------------------------------------------------------
# Color & Geometry Helpers (cross-platform testable)
# ---------------------------------------------------------------------------

def hex_to_colorref(hex_color: str) -> int:
    """Convert '#RRGGBB' to Win32 COLORREF (0x00BBGGRR)."""
    clean = hex_color.strip().lstrip("#")
    if len(clean) != 6:
        return 0x00181311  # #111318 fallback
    r = int(clean[0:2], 16)
    g = int(clean[2:4], 16)
    b = int(clean[4:6], 16)
    return (b << 16) | (g << 8) | r


def get_virtual_screen_bounds() -> tuple[int, int, int, int]:
    """Return (left, top, width, height) of the Windows virtual desktop."""
    if not IS_WINDOWS:
        return (0, 0, 1920, 1080)
    try:
        user32 = ctypes.windll.user32
        left = int(user32.GetSystemMetrics(76))    # SM_XVIRTUALSCREEN
        top = int(user32.GetSystemMetrics(77))     # SM_YVIRTUALSCREEN
        width = int(user32.GetSystemMetrics(78))   # SM_CXVIRTUALSCREEN
        height = int(user32.GetSystemMetrics(79))  # SM_CYVIRTUALSCREEN
        if width > 320 and height > 240:
            return (left, top, width, height)
    except Exception:
        pass
    return (0, 0, 1920, 1080)


def clamp_window_geometry(
    state: dict[str, Any],
    virtual_bounds: tuple[int, int, int, int] | None = None,
    min_w: int = 860,
    min_h: int = 600,
) -> dict[str, Any]:
    """Ensure saved window geometry stays visible inside the current virtual desktop."""
    v_left, v_top, v_w, v_h = virtual_bounds or get_virtual_screen_bounds()
    w = max(min_w, min(int(state.get("width", 1520)), max(min_w, v_w)))
    h = max(min_h, min(int(state.get("height", 920)), max(min_h, v_h)))
    x_raw = state.get("x")
    y_raw = state.get("y")
    if x_raw is not None and y_raw is not None:
        x = int(x_raw)
        y = int(y_raw)
        # Ensure at least 160x80 of the window header stays on-screen
        max_x = v_left + v_w - 160
        max_y = v_top + v_h - 80
        min_x = v_left - w + 160
        min_y = v_top
        x = max(min_x, min(x, max_x))
        y = max(min_y, min(y, max_y))
    else:
        x = None
        y = None
    return {
        "x": x,
        "y": y,
        "width": w,
        "height": h,
        "maximized": bool(state.get("maximized", False)),
        "closeToTray": bool(state.get("closeToTray", False)),
    }


def load_window_state(path: Path = WINDOW_STATE_PATH) -> dict[str, Any]:
    defaults: dict[str, Any] = {
        "x": None,
        "y": None,
        "width": 1520,
        "height": 920,
        "maximized": False,
        "closeToTray": False,
    }
    try:
        if path.exists():
            raw = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(raw, dict):
                defaults.update(raw)
    except Exception:
        pass
    return clamp_window_geometry(defaults)


def save_window_state(updates: dict[str, Any], path: Path = WINDOW_STATE_PATH) -> dict[str, Any]:
    cur = load_window_state(path)
    cur.update(updates)
    clamped = clamp_window_geometry(cur)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(clamped, indent=2), encoding="utf-8")
    except Exception:
        pass
    return clamped


# ---------------------------------------------------------------------------
# Win32 Window Chrome, AppUserModelID & Explorer Integration
# ---------------------------------------------------------------------------

def set_app_user_model_id(app_id: str = APP_USER_MODEL_ID) -> bool:
    if not IS_WINDOWS:
        return False
    try:
        hr = ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(ctypes.c_wchar_p(app_id))
        return hr == 0
    except Exception:
        return False


def find_own_hwnd_by_title(title: str) -> int:
    """Find a top-level HWND owned by the current process matching `title`."""
    if not IS_WINDOWS:
        return 0
    user32 = ctypes.windll.user32
    my_pid = os.getpid()
    found: list[int] = []

    EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def _cb(hwnd: int, _lparam: int) -> bool:
        pid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value != my_pid:
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return True
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        if buf.value == title:
            found.append(int(hwnd))
            return False
        return True

    try:
        user32.EnumWindows(EnumWindowsProc(_cb), 0)
    except Exception:
        pass
    return found[0] if found else 0


def apply_dark_titlebar(
    hwnd: int,
    caption_hex: str = "#111318",
    border_hex: str = "#232732",
    text_hex: str = "#E6EAF2",
) -> bool:
    """Apply Windows 10/11 DWM Immersive Dark Mode + custom Studio caption & border colors."""
    if not IS_WINDOWS or not hwnd:
        return False
    try:
        dwmapi = ctypes.windll.dwmapi
        use_dark = ctypes.c_int(1)
        # Try Win11/Win10-2004+ attribute 20, fallback to older Win10 attribute 19
        hr = dwmapi.DwmSetWindowAttribute(
            wt.HWND(hwnd), 20, ctypes.byref(use_dark), ctypes.sizeof(use_dark)
        )
        if hr != 0:
            dwmapi.DwmSetWindowAttribute(
                wt.HWND(hwnd), 19, ctypes.byref(use_dark), ctypes.sizeof(use_dark)
            )
        # Win11 Build 22000+: DWMWA_BORDER_COLOR (34), DWMWA_CAPTION_COLOR (35), DWMWA_TEXT_COLOR (36)
        border_c = ctypes.c_uint32(hex_to_colorref(border_hex))
        caption_c = ctypes.c_uint32(hex_to_colorref(caption_hex))
        text_c = ctypes.c_uint32(hex_to_colorref(text_hex))
        dwmapi.DwmSetWindowAttribute(wt.HWND(hwnd), 34, ctypes.byref(border_c), ctypes.sizeof(border_c))
        dwmapi.DwmSetWindowAttribute(wt.HWND(hwnd), 35, ctypes.byref(caption_c), ctypes.sizeof(caption_c))
        dwmapi.DwmSetWindowAttribute(wt.HWND(hwnd), 36, ctypes.byref(text_c), ctypes.sizeof(text_c))
        return True
    except Exception:
        return False


def restore_and_focus_hwnd(hwnd: int) -> bool:
    if not IS_WINDOWS or not hwnd:
        return False
    try:
        user32 = ctypes.windll.user32
        SW_SHOW = 5
        SW_RESTORE = 9
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        else:
            user32.ShowWindow(hwnd, SW_SHOW)
        user32.SetForegroundWindow(hwnd)
        return True
    except Exception:
        return False


def capture_window_geometry(hwnd: int) -> dict[str, Any] | None:
    """Read current Win32 window rect & maximized flag from `hwnd`."""
    if not IS_WINDOWS or not hwnd:
        return None
    try:
        user32 = ctypes.windll.user32
        is_zoomed = bool(user32.IsZoomed(hwnd))
        if is_zoomed:
            return {"maximized": True}
        rect = wt.RECT()
        if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            w = rect.right - rect.left
            h = rect.bottom - rect.top
            if w >= 640 and h >= 480:
                return {
                    "x": int(rect.left),
                    "y": int(rect.top),
                    "width": int(w),
                    "height": int(h),
                    "maximized": False,
                }
    except Exception:
        pass
    return None


def reveal_in_explorer(target_path: str) -> bool:
    """Open Windows Explorer and select the file (or open the directory)."""
    if not target_path:
        return False
    p = Path(target_path)
    if not IS_WINDOWS:
        return False
    try:
        if p.is_file():
            subprocess.Popen(["explorer.exe", f"/select,{str(p)}"])
            return True
        if p.exists():
            subprocess.Popen(["explorer.exe", str(p)])
            return True
        if p.parent.exists():
            subprocess.Popen(["explorer.exe", str(p.parent)])
            return True
    except Exception:
        pass
    return False


# ---------------------------------------------------------------------------
# Native Windows Taskbar Progress Bar (ITaskbarList3 COM vtable via ctypes)
# ---------------------------------------------------------------------------

TBPF_NOPROGRESS = 0x0
TBPF_INDETERMINATE = 0x1
TBPF_NORMAL = 0x2
TBPF_ERROR = 0x4
TBPF_PAUSED = 0x8

PROGRESS_STATE_MAP: dict[str, int] = {
    "none": TBPF_NOPROGRESS,
    "indeterminate": TBPF_INDETERMINATE,
    "normal": TBPF_NORMAL,
    "error": TBPF_ERROR,
    "paused": TBPF_PAUSED,
}


class _GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_ulong),
        ("Data2", ctypes.c_ushort),
        ("Data3", ctypes.c_ushort),
        ("Data4", ctypes.c_ubyte * 8),
    ]


def _make_guid(data1: int, data2: int, data3: int, data4: tuple[int, ...]) -> _GUID:
    return _GUID(data1, data2, data3, (ctypes.c_ubyte * 8)(*data4))


# CLSID_TaskbarList = {56FDF344-FD6D-11D0-958A-006097C9A090}
_CLSID_TASKBAR_LIST = _make_guid(0x56FDF344, 0xFD6D, 0x11D0, (0x95, 0x8A, 0x00, 0x60, 0x97, 0xC9, 0xA0, 0x90))
# IID_ITaskbarList3 = {EA1AFB91-9E28-4B86-90E9-9E9F8A5EEFAF}
_IID_ITASKBAR_LIST3 = _make_guid(0xEA1AFB91, 0x9E28, 0x4B86, (0x90, 0xE9, 0x9E, 0x9F, 0x8A, 0x5E, 0xEF, 0xAF))


class TaskbarProgress:
    """Thread-safe pure-ctypes ITaskbarList3 wrapper for Windows Taskbar Progress."""

    def __init__(self, hwnd: int = 0) -> None:
        self._hwnd = int(hwnd)
        self._ptr = ctypes.c_void_p(0)
        self._lock = threading.Lock()
        self._initialized = False

    def set_hwnd(self, hwnd: int) -> None:
        with self._lock:
            self._hwnd = int(hwnd)

    def _ensure_com(self) -> bool:
        if not IS_WINDOWS:
            return False
        if self._initialized:
            return bool(self._ptr.value)
        self._initialized = True
        try:
            ole32 = ctypes.windll.ole32
            # COINIT_APARTMENTTHREADED = 0x2
            ole32.CoInitializeEx(None, 0x2)
            CLSCTX_INPROC_SERVER = 1
            hr = ole32.CoCreateInstance(
                ctypes.byref(_CLSID_TASKBAR_LIST),
                None,
                CLSCTX_INPROC_SERVER,
                ctypes.byref(_IID_ITASKBAR_LIST3),
                ctypes.byref(self._ptr),
            )
            if hr != 0 or not self._ptr.value:
                self._ptr = ctypes.c_void_p(0)
                return False
            # ITaskbarList::HrInit is vtable slot 3
            vtable = ctypes.cast(self._ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
            hr_init = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p)(vtable[3])
            if hr_init(self._ptr) != 0:
                self._ptr = ctypes.c_void_p(0)
                return False
            return True
        except Exception:
            self._ptr = ctypes.c_void_p(0)
            return False

    def set_progress(self, state: str = "none", completed: int = 0, total: int = 100) -> bool:
        flag = PROGRESS_STATE_MAP.get(state.lower().strip(), TBPF_NOPROGRESS)
        with self._lock:
            if not self._hwnd or not self._ensure_com():
                return False
            try:
                vtable = ctypes.cast(self._ptr, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                # ITaskbarList3::SetProgressValue = slot 9, SetProgressState = slot 10
                set_val = ctypes.WINFUNCTYPE(
                    ctypes.c_long, ctypes.c_void_p, wt.HWND, ctypes.c_ulonglong, ctypes.c_ulonglong
                )(vtable[9])
                set_state = ctypes.WINFUNCTYPE(
                    ctypes.c_long, ctypes.c_void_p, wt.HWND, ctypes.c_int
                )(vtable[10])
                set_state(self._ptr, wt.HWND(self._hwnd), flag)
                if flag in (TBPF_NORMAL, TBPF_PAUSED, TBPF_ERROR) and total > 0:
                    c = max(0, min(int(completed), int(total)))
                    set_val(self._ptr, wt.HWND(self._hwnd), c, int(total))
                return True
            except Exception:
                return False


# ---------------------------------------------------------------------------
# Instant Native Win32 Splash Screen (<50 ms startup feedback)
# ---------------------------------------------------------------------------

class NativeSplashScreen:
    """Dark Win32 GDI splash card shown immediately while FastAPI & WebView2 boot."""

    def __init__(
        self,
        title: str = "AMEZI Lumina Studio",
        subtitle: str = "Starting 16-bit RAW & GPU AI Engine...",
        icon_path: Path | None = None,
    ) -> None:
        self._title = title
        self._subtitle = subtitle
        self._icon_path = icon_path
        self._hwnd = 0
        self._thread: threading.Thread | None = None
        self._closed = threading.Event()

    def start(self) -> None:
        if not IS_WINDOWS:
            return
        self._thread = threading.Thread(target=self._run, name="amezi-splash", daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._closed.set()
        if IS_WINDOWS and self._hwnd:
            try:
                WM_CLOSE = 0x0010
                ctypes.windll.user32.PostMessageW(wt.HWND(self._hwnd), WM_CLOSE, 0, 0)
            except Exception:
                pass

    def _run(self) -> None:
        try:
            user32 = ctypes.windll.user32
            user32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
            user32.DefWindowProcW.restype = ctypes.c_longlong
            gdi32 = ctypes.windll.gdi32
            kernel32 = ctypes.windll.kernel32

            WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_longlong, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

            class WNDCLASSW(ctypes.Structure):
                _fields_ = [
                    ("style", wt.UINT),
                    ("lpfnWndProc", WNDPROC),
                    ("cbClsExtra", ctypes.c_int),
                    ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wt.HINSTANCE),
                    ("hIcon", wt.HICON),
                    ("hCursor", wt.HICON),
                    ("hbrBackground", wt.HBRUSH),
                    ("lpszMenuName", wt.LPCWSTR),
                    ("lpszClassName", wt.LPCWSTR),
                ]

            class PAINTSTRUCT(ctypes.Structure):
                _fields_ = [
                    ("hdc", wt.HDC),
                    ("fErase", wt.BOOL),
                    ("rcPaint", wt.RECT),
                    ("fRestore", wt.BOOL),
                    ("fIncUpdate", wt.BOOL),
                    ("rgbReserved", ctypes.c_byte * 32),
                ]

            hinst = kernel32.GetModuleHandleW(None)
            bg_brush = gdi32.CreateSolidBrush(hex_to_colorref("#111318"))
            border_brush = gdi32.CreateSolidBrush(hex_to_colorref("#2B3445"))
            accent_brush = gdi32.CreateSolidBrush(hex_to_colorref("#38BDF8"))
            hicon = 0
            if self._icon_path and self._icon_path.exists():
                IMAGE_ICON = 1
                LR_LOADFROMFILE = 0x0010
                hicon = user32.LoadImageW(None, str(self._icon_path), IMAGE_ICON, 48, 48, LR_LOADFROMFILE)

            title_font = gdi32.CreateFontW(-22, 0, 0, 0, 700, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI")
            sub_font = gdi32.CreateFontW(-13, 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, "Segoe UI")

            WM_PAINT = 0x000F
            WM_DESTROY = 0x0002
            TRANSPARENT = 1
            DT_LEFT = 0x0000
            DT_VCENTER = 0x0004
            DT_SINGLELINE = 0x0020

            w, h = 440, 148

            def _wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
                if msg == WM_PAINT:
                    ps = PAINTSTRUCT()
                    hdc = user32.BeginPaint(hwnd, ctypes.byref(ps))
                    rc = wt.RECT(0, 0, w, h)
                    user32.FillRect(hdc, ctypes.byref(rc), bg_brush)
                    user32.FrameRect(hdc, ctypes.byref(rc), border_brush)
                    bar = wt.RECT(0, h - 3, w, h)
                    user32.FillRect(hdc, ctypes.byref(bar), accent_brush)
                    if hicon:
                        DI_NORMAL = 0x0003
                        user32.DrawIconEx(hdc, 28, 48, hicon, 48, 48, 0, None, DI_NORMAL)
                    gdi32.SetBkMode(hdc, TRANSPARENT)
                    gdi32.SelectObject(hdc, title_font)
                    gdi32.SetTextColor(hdc, hex_to_colorref("#F1F5F9"))
                    t_rc = wt.RECT(92, 42, w - 20, 76)
                    user32.DrawTextW(hdc, self._title, -1, ctypes.byref(t_rc), DT_LEFT | DT_VCENTER | DT_SINGLELINE)
                    gdi32.SelectObject(hdc, sub_font)
                    gdi32.SetTextColor(hdc, hex_to_colorref("#94A3B8"))
                    s_rc = wt.RECT(92, 76, w - 20, 104)
                    user32.DrawTextW(hdc, self._subtitle, -1, ctypes.byref(s_rc), DT_LEFT | DT_VCENTER | DT_SINGLELINE)
                    user32.EndPaint(hwnd, ctypes.byref(ps))
                    return 0
                if msg == WM_DESTROY:
                    user32.PostQuitMessage(0)
                    return 0
                return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

            wnd_proc_ref = WNDPROC(_wnd_proc)
            cls_name = f"AMEZILuminaSplash_{os.getpid()}"
            wc = WNDCLASSW()
            wc.lpfnWndProc = wnd_proc_ref
            wc.hInstance = hinst
            wc.hbrBackground = bg_brush
            wc.lpszClassName = cls_name
            user32.RegisterClassW(ctypes.byref(wc))

            sw = user32.GetSystemMetrics(0)
            sh = user32.GetSystemMetrics(1)
            x = max(0, (sw - w) // 2)
            y = max(0, (sh - h) // 2)

            WS_POPUP = 0x80000000
            WS_VISIBLE = 0x10000000
            WS_EX_TOPMOST = 0x00000008
            WS_EX_TOOLWINDOW = 0x00000080

            if self._closed.is_set():
                return

            hwnd = user32.CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW,
                cls_name,
                self._title,
                WS_POPUP | WS_VISIBLE,
                x, y, w, h,
                None, None, hinst, None,
            )
            self._hwnd = int(hwnd or 0)
            if not self._hwnd:
                return
            user32.UpdateWindow(self._hwnd)

            msg = wt.MSG()
            while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        except Exception:
            pass
        finally:
            self._hwnd = 0


# ---------------------------------------------------------------------------
# Native Windows System Tray (Shell_NotifyIconW via ctypes)
# ---------------------------------------------------------------------------

class Win32SystemTray:
    """Pure-ctypes Windows System Tray icon & context menu."""

    def __init__(
        self,
        tooltip: str,
        icon_path: Path | None,
        on_show: Callable[[], None],
        on_backdrop: Callable[[], None],
        on_tether: Callable[[], None],
        on_exit: Callable[[], None],
    ) -> None:
        self._tooltip = tooltip[:120]
        self._icon_path = icon_path
        self._on_show = on_show
        self._on_backdrop = on_backdrop
        self._on_tether = on_tether
        self._on_exit = on_exit
        self._hwnd = 0
        self._thread: threading.Thread | None = None
        self._stopped = threading.Event()

    def start(self) -> None:
        if not IS_WINDOWS:
            return
        self._thread = threading.Thread(target=self._run, name="amezi-systray", daemon=True)
        self._thread.start()

    def stop(self) -> None:
        self._stopped.set()
        if IS_WINDOWS and self._hwnd:
            try:
                WM_CLOSE = 0x0010
                ctypes.windll.user32.PostMessageW(wt.HWND(self._hwnd), WM_CLOSE, 0, 0)
            except Exception:
                pass

    def _run(self) -> None:
        try:
            user32 = ctypes.windll.user32
            user32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
            user32.DefWindowProcW.restype = ctypes.c_longlong
            shell32 = ctypes.windll.shell32
            kernel32 = ctypes.windll.kernel32

            WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_longlong, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)

            class WNDCLASSW(ctypes.Structure):
                _fields_ = [
                    ("style", wt.UINT),
                    ("lpfnWndProc", WNDPROC),
                    ("cbClsExtra", ctypes.c_int),
                    ("cbWndExtra", ctypes.c_int),
                    ("hInstance", wt.HINSTANCE),
                    ("hIcon", wt.HICON),
                    ("hCursor", wt.HICON),
                    ("hbrBackground", wt.HBRUSH),
                    ("lpszMenuName", wt.LPCWSTR),
                    ("lpszClassName", wt.LPCWSTR),
                ]

            class NOTIFYICONDATAW(ctypes.Structure):
                _fields_ = [
                    ("cbSize", wt.DWORD),
                    ("hWnd", wt.HWND),
                    ("uID", wt.UINT),
                    ("uFlags", wt.UINT),
                    ("uCallbackMessage", wt.UINT),
                    ("hIcon", wt.HICON),
                    ("szTip", wt.WCHAR * 128),
                ]

            WM_DESTROY = 0x0002
            WM_COMMAND = 0x0111
            WM_TRAY = 0x0400 + 20
            WM_LBUTTONDBLCLK = 0x0203
            WM_RBUTTONUP = 0x0205

            ID_SHOW = 1001
            ID_BACKDROP = 1002
            ID_TETHER = 1003
            ID_EXIT = 1004

            MF_STRING = 0x0000
            MF_SEPARATOR = 0x0800
            TPM_LEFTALIGN = 0x0000
            TPM_BOTTOMALIGN = 0x0020
            TPM_RIGHTBUTTON = 0x0002

            nid_ref: list[NOTIFYICONDATAW] = []

            def _show_menu(hwnd: int) -> None:
                hmenu = user32.CreatePopupMenu()
                if not hmenu:
                    return
                user32.AppendMenuW(hmenu, MF_STRING, ID_SHOW, "Show AMEZI Lumina Studio")
                user32.AppendMenuW(hmenu, MF_SEPARATOR, 0, None)
                user32.AppendMenuW(hmenu, MF_STRING, ID_BACKDROP, "Open Backdrop Display")
                user32.AppendMenuW(hmenu, MF_STRING, ID_TETHER, "Open Tether Monitor")
                user32.AppendMenuW(hmenu, MF_SEPARATOR, 0, None)
                user32.AppendMenuW(hmenu, MF_STRING, ID_EXIT, "Exit AMEZI Lumina Studio")
                pt = wt.POINT()
                user32.GetCursorPos(ctypes.byref(pt))
                user32.SetForegroundWindow(hwnd)
                user32.TrackPopupMenu(
                    hmenu, TPM_LEFTALIGN | TPM_BOTTOMALIGN | TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, None
                )
                user32.DestroyMenu(hmenu)

            def _wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
                if msg == WM_TRAY:
                    ev = lparam & 0xFFFF
                    if ev == WM_LBUTTONDBLCLK:
                        threading.Thread(target=self._on_show, daemon=True).start()
                    elif ev == WM_RBUTTONUP:
                        _show_menu(hwnd)
                    return 0
                if msg == WM_COMMAND:
                    cmd_id = wparam & 0xFFFF
                    if cmd_id == ID_SHOW:
                        threading.Thread(target=self._on_show, daemon=True).start()
                    elif cmd_id == ID_BACKDROP:
                        threading.Thread(target=self._on_backdrop, daemon=True).start()
                    elif cmd_id == ID_TETHER:
                        threading.Thread(target=self._on_tether, daemon=True).start()
                    elif cmd_id == ID_EXIT:
                        threading.Thread(target=self._on_exit, daemon=True).start()
                    return 0
                if msg == WM_DESTROY:
                    if nid_ref:
                        NIM_DELETE = 0x00000002
                        shell32.Shell_NotifyIconW(NIM_DELETE, ctypes.byref(nid_ref[0]))
                    user32.PostQuitMessage(0)
                    return 0
                return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

            hinst = kernel32.GetModuleHandleW(None)
            wnd_proc_ref = WNDPROC(_wnd_proc)
            cls_name = f"AMEZILuminaTray_{os.getpid()}"
            wc = WNDCLASSW()
            wc.lpfnWndProc = wnd_proc_ref
            wc.hInstance = hinst
            wc.lpszClassName = cls_name
            user32.RegisterClassW(ctypes.byref(wc))

            hwnd = user32.CreateWindowExW(0, cls_name, "AMEZI Tray", 0, 0, 0, 0, 0, None, None, hinst, None)
            self._hwnd = int(hwnd or 0)
            if not self._hwnd:
                return

            hicon = 0
            if self._icon_path and self._icon_path.exists():
                IMAGE_ICON = 1
                LR_LOADFROMFILE = 0x0010
                hicon = user32.LoadImageW(None, str(self._icon_path), IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
            if not hicon:
                IDI_APPLICATION = 32512
                hicon = user32.LoadIconW(None, ctypes.c_void_p(IDI_APPLICATION))

            NIF_MESSAGE = 0x00000001
            NIF_ICON = 0x00000002
            NIF_TIP = 0x00000004
            NIM_ADD = 0x00000000

            nid = NOTIFYICONDATAW()
            nid.cbSize = ctypes.sizeof(NOTIFYICONDATAW)
            nid.hWnd = wt.HWND(self._hwnd)
            nid.uID = 1
            nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP
            nid.uCallbackMessage = WM_TRAY
            nid.hIcon = hicon
            nid.szTip = self._tooltip
            nid_ref.append(nid)
            shell32.Shell_NotifyIconW(NIM_ADD, ctypes.byref(nid))

            msg = wt.MSG()
            while not self._stopped.is_set() and user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
        except Exception:
            pass
        finally:
            self._hwnd = 0


# ---------------------------------------------------------------------------
# Single-Instance Guard + Authenticated Localhost IPC
# ---------------------------------------------------------------------------

class SingleInstanceGuard:
    """Ensures only one Studio window runs and forwards Open-With CLI paths to it."""

    def __init__(
        self,
        mutex_name: str = "Local\\AMEZI_Lumina_Studio_SingleInstance_v1",
        info_path: Path = INSTANCE_INFO_PATH,
    ) -> None:
        self._mutex_name = mutex_name
        self._info_path = info_path
        self._mutex_handle: int = 0
        self._token = secrets.token_hex(16)
        self._server_sock: socket.socket | None = None
        self._ipc_thread: threading.Thread | None = None
        self._running = False
        self._on_message: Callable[[dict[str, Any]], None] | None = None
        self.is_primary = False

    def acquire_or_forward(self, cli_paths: list[str]) -> bool:
        """Return True if this process is the primary instance, False if forwarded to an existing one."""
        already_exists = False
        if IS_WINDOWS:
            try:
                kernel32 = ctypes.windll.kernel32
                ERROR_ALREADY_EXISTS = 183
                handle = kernel32.CreateMutexW(None, False, ctypes.c_wchar_p(self._mutex_name))
                last_err = kernel32.GetLastError()
                self._mutex_handle = int(handle or 0)
                if last_err == ERROR_ALREADY_EXISTS:
                    already_exists = True
            except Exception:
                already_exists = False

        if already_exists:
            payload = {"action": "open_paths" if cli_paths else "focus", "paths": cli_paths}
            if self._try_send_ipc(payload):
                self.release()
                return False
            # Stale instance file or crashed previous process — proceed as primary
        self.is_primary = True
        return True

    def start_ipc_server(self, on_message: Callable[[dict[str, Any]], None]) -> int:
        self._on_message = on_message
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.bind(("127.0.0.1", 0))
        sock.listen(5)
        sock.settimeout(0.5)
        port = int(sock.getsockname()[1])
        self._server_sock = sock
        self._running = True
        try:
            self._info_path.parent.mkdir(parents=True, exist_ok=True)
            self._info_path.write_text(
                json.dumps({"port": port, "token": self._token, "pid": os.getpid()}),
                encoding="utf-8",
            )
        except Exception:
            pass
        self._ipc_thread = threading.Thread(target=self._serve_loop, name="amezi-ipc", daemon=True)
        self._ipc_thread.start()
        return port

    def _serve_loop(self) -> None:
        assert self._server_sock is not None
        while self._running:
            try:
                conn, _ = self._server_sock.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            try:
                with conn:
                    conn.settimeout(1.5)
                    raw = b""
                    while len(raw) < 65536:
                        chunk = conn.recv(4096)
                        if not chunk:
                            break
                        raw += chunk
                    msg = json.loads(raw.decode("utf-8"))
                    if isinstance(msg, dict) and msg.get("token") == self._token and self._on_message:
                        self._on_message(msg)
            except Exception:
                continue

    def _try_send_ipc(self, payload: dict[str, Any]) -> bool:
        try:
            if not self._info_path.exists():
                return False
            info = json.loads(self._info_path.read_text(encoding="utf-8"))
            port = int(info.get("port", 0))
            token = str(info.get("token", ""))
            if port <= 0 or not token:
                return False
            body = json.dumps({**payload, "token": token}).encode("utf-8")
            with socket.create_connection(("127.0.0.1", port), timeout=1.5) as s:
                s.sendall(body)
            return True
        except Exception:
            return False

    def release(self) -> None:
        self._running = False
        if self._server_sock is not None:
            try:
                self._server_sock.close()
            except Exception:
                pass
            self._server_sock = None
        if self.is_primary:
            try:
                if self._info_path.exists():
                    self._info_path.unlink()
            except Exception:
                pass
        if IS_WINDOWS and self._mutex_handle:
            try:
                ctypes.windll.kernel32.CloseHandle(wt.HANDLE(self._mutex_handle))
            except Exception:
                pass
            self._mutex_handle = 0
