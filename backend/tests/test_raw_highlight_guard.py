"""Regression tests for Phase 89 Highlight-Protected RAW Exposure Gain."""

from __future__ import annotations

import numpy as np

from app.core.raw_loader import _compute_lowlight_safe_exposure_gain


def test_backlit_doorway_does_not_blow_out_highlights() -> None:
    """70% dark doorway shadows (lifted 2.5x by camera ALO JPEG) + 30% sunlit wall at 0.72 must NOT clip."""
    h, w = 100, 100
    src = np.full((h, w, 3), 0.03, dtype=np.float32)  # dark doorway surround
    src[:, 35:65] = 0.72  # sunlit wall & white blouse

    # Camera JPEG lifts dark shadows 2.5x (0.03 -> 0.075) while keeping sunlit wall near 0.78
    ref = np.full((h, w, 3), 0.075, dtype=np.float32)
    ref[:, 35:65] = 0.78

    gain = _compute_lowlight_safe_exposure_gain(src, ref)
    # Highlight ceiling must prevent sunlit wall (0.72) from blowing past 1.0!
    assert 0.72 * gain <= 0.95
    assert gain < 1.35


def test_true_underexposed_night_photo_still_lifts() -> None:
    """Genuinely dark night photo with no bright highlights still lifts cleanly toward camera JPEG."""
    src = np.full((64, 64, 3), 0.05, dtype=np.float32)
    src[16:48, 16:48] = 0.10
    ref = np.full((64, 64, 3), 0.09, dtype=np.float32)
    ref[16:48, 16:48] = 0.18

    gain = _compute_lowlight_safe_exposure_gain(src, ref)
    assert 1.5 <= gain <= 2.1
