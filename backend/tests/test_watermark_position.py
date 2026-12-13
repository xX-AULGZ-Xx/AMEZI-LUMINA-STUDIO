"""Tests for Desktop/Backend Watermark X/Y offset positioning & clamping."""

from __future__ import annotations

from app.core.job_queue import _compute_position
from app.core.recipe import WatermarkSettings


def test_watermark_compute_position_xy_offset_and_clamping() -> None:
    wm = WatermarkSettings()
    assert wm.offsetXPct == 0.0
    assert wm.offsetYPct == 0.0

    # Baseline center without offset
    assert _compute_position(1000, 800, 200, 50, 24, "center", 0.0, 0.0) == (400, 375)

    # Shift +10% X (+100px) and -15% Y (-120px)
    assert _compute_position(1000, 800, 200, 50, 24, "center", 10.0, -15.0) == (500, 255)

    # Extreme offsets clamp cleanly inside [0..w-ow] and [0..h-oh]
    assert _compute_position(1000, 800, 200, 50, 24, "bottom-right", 50.0, 50.0) == (800, 750)
    assert _compute_position(1000, 800, 200, 50, 24, "top-left", -50.0, -50.0) == (0, 0)
