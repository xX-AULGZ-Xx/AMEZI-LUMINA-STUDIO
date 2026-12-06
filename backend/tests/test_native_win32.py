"""Unit tests for Phase 86 Windows Native Shell & Desktop Bridge."""

from __future__ import annotations

import json
import socket
import threading
import time
from pathlib import Path

import native_win32 as nw


def test_hex_to_colorref() -> None:
    # #111318 -> R=0x11, G=0x13, B=0x18 -> 0x00181311
    assert nw.hex_to_colorref("#111318") == 0x00181311
    assert nw.hex_to_colorref("38BDF8") == 0x00F8BD38
    assert nw.hex_to_colorref("invalid") == 0x00181311


def test_clamp_window_geometry_offscreen() -> None:
    bounds = (0, 0, 1920, 1080)
    clamped = nw.clamp_window_geometry(
        {"x": 4500, "y": -500, "width": 1600, "height": 900, "maximized": False},
        virtual_bounds=bounds,
    )
    assert clamped["width"] == 1600
    assert clamped["height"] == 900
    assert clamped["x"] <= 1920 - 160
    assert clamped["y"] >= 0


def test_window_state_save_and_load(tmp_path: Path) -> None:
    state_file = tmp_path / "window_state.json"
    saved = nw.save_window_state(
        {"x": 120, "y": 80, "width": 1440, "height": 860, "maximized": True, "closeToTray": True},
        path=state_file,
    )
    assert saved["maximized"] is True
    assert saved["closeToTray"] is True
    loaded = nw.load_window_state(path=state_file)
    assert loaded["width"] == 1440
    assert loaded["height"] == 860
    assert loaded["maximized"] is True
    assert loaded["closeToTray"] is True


def test_single_instance_ipc_roundtrip(tmp_path: Path) -> None:
    info_file = tmp_path / "instance.json"
    guard = nw.SingleInstanceGuard(
        mutex_name=f"Local\\AMEZI_Test_{time.time_ns()}",
        info_path=info_file,
    )
    guard.is_primary = True
    received: list[dict] = []
    ev = threading.Event()

    def _on_msg(msg: dict) -> None:
        received.append(msg)
        ev.set()

    port = guard.start_ipc_server(_on_msg)
    try:
        assert port > 0
        assert info_file.exists()

        # Bad token must be ignored
        with socket.create_connection(("127.0.0.1", port), timeout=1.5) as s:
            s.sendall(json.dumps({"action": "open_paths", "paths": ["C:\\bad.jpg"], "token": "wrong"}).encode("utf-8"))
        time.sleep(0.08)
        assert received == []

        # Valid token via _try_send_ipc succeeds
        ok = guard._try_send_ipc({"action": "open_paths", "paths": ["C:\\photo.ARW"]})
        assert ok is True
        assert ev.wait(timeout=2.0)
        assert received[0]["paths"] == ["C:\\photo.ARW"]
    finally:
        guard.release()
    assert not info_file.exists()


def test_taskbar_progress_safe_without_hwnd() -> None:
    tb = nw.TaskbarProgress(0)
    assert tb.set_progress("normal", 50, 100) is False
    assert tb.set_progress("none", 0, 100) is False
