"""Phase 148: Automated tests for Capture One Classic Highlight Engine & Stronger Smooth White Ceiling.
Verifies:
1. Camera Match v6 non-clipping highlight shoulder (never flattens upper highlights to 0.99+).
2. Capture One Classic single-pass Highlight recovery after +EV push (clean whites, zero flat-grey spike).
3. Stronger smooth monotonic White -100 ceiling pull on top of Highlight -100.
4. Partial-channel skin/lamp reconstruction preserving warm hue (R > G > B).
5. Local Mask Capture One Highlight & stronger White recovery.
6. Strict monotonicity across full 0.05..3.50 linear ramp at Hi=-68, Hi=-100, and Hi=-100+Wh=-100.
"""

from __future__ import annotations

import numpy as np

from app.core.camera_profiles import fit_camera_match_curve256
from app.core.recipe import EditRecipe, LocalMaskLayer
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage
from app.pipeline.local_masks import apply_local_masks


def _make_dark_scene() -> np.ndarray:
    img = np.zeros((64, 128, 3), dtype=np.float32)
    img[:, 0:32] = np.array([0.009, 0.003, 0.011], dtype=np.float32)
    img[:, 32:64] = np.array([0.12, 0.09, 0.07], dtype=np.float32)
    img[:, 64:96] = np.array([0.55, 0.50, 0.45], dtype=np.float32)
    img[:, 96:128] = np.array([3.10, 3.10, 3.10], dtype=np.float32)
    return img


def _run_stage(
    img: np.ndarray,
    *,
    exposure: float,
    highlights: float,
    whites: float = 0.0,
    shadows: float = 0.0,
    profile: str = "pro_standard",
) -> np.ndarray:
    rec = EditRecipe()
    rec.basic.exposure = exposure
    rec.basic.highlights = highlights
    rec.basic.whites = whites
    rec.basic.shadows = shadows
    rec.raw.profile = profile
    rec.raw.baseCurve = "film_standard"
    rec.raw.profileAmount = 1.0
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})
    return ColorToneStage().run(img, rec, ctx)


def test_camera_match_v6_eliminates_8bit_jpeg_clipping_wall() -> None:
    xs = np.linspace(0.02, 0.98, 128, dtype=np.float32)[None, :, None]
    neutral_srgb = np.broadcast_to(xs, (128, 128, 3)).copy()
    clipped_jpeg = np.clip(neutral_srgb * 1.85, 0.0, 1.0).astype(np.float32)

    lut = fit_camera_match_curve256(neutral_srgb, clipped_jpeg, cache_path=None)
    assert lut.shape == (256, 3)
    val_60 = float(np.mean(lut[153]))
    val_100 = float(np.mean(lut[255]))
    assert val_60 < 0.94
    assert val_100 - val_60 > 0.06


def test_capture_one_classic_highlight_recovery_and_white_purity() -> None:
    scene = _make_dark_scene()
    pushed_only = _run_stage(scene, exposure=2.5, highlights=0.0)
    pushed_and_c1 = _run_stage(scene, exposure=2.5, highlights=-100.0)

    lamp_before = float(np.mean(pushed_only[32, 80]))
    lamp_after = float(np.mean(pushed_and_c1[32, 80]))
    assert lamp_before > 0.85
    assert lamp_after < lamp_before - 0.10, f"Expected clean C1 recovery, got {lamp_before:.3f} -> {lamp_after:.3f}"

    # Capture One hallmark: pure 3.1 specular white stays bright clean white (never muddy grey!)
    core_c1 = float(np.mean(pushed_and_c1[32, 112]))
    assert core_c1 > 0.80, f"Pure specular white turned muddy grey: {core_c1:.3f}"


def test_stronger_smooth_white_ceiling_pull() -> None:
    scene = _make_dark_scene()
    hi_only = _run_stage(scene, exposure=2.5, highlights=-100.0, whites=0.0)
    hi_plus_wh = _run_stage(scene, exposure=2.5, highlights=-100.0, whites=-100.0)

    lamp_hi = float(np.mean(hi_only[32, 80]))
    lamp_both = float(np.mean(hi_plus_wh[32, 80]))
    assert lamp_both < lamp_hi - 0.12, (
        f"Stronger White -100 should pull ceiling cleanly downward: {lamp_hi:.3f} -> {lamp_both:.3f}"
    )


def test_partial_channel_skin_highlight_reconstruction_preserves_warm_hue() -> None:
    skin = np.zeros((32, 32, 3), dtype=np.float32)
    skin[:, :] = np.array([1.65, 0.78, 0.52], dtype=np.float32)
    out = _run_stage(skin, exposure=0.5, highlights=-100.0, whites=-40.0)
    px = out[16, 16]
    assert px[0] > px[1] > px[2]
    assert float(px[0] - px[2]) > 0.08


def test_local_mask_capture_one_highlight_and_white_recovery() -> None:
    bright_img = np.full((48, 48, 3), 0.94, dtype=np.float32)
    layer = LocalMaskLayer(id="m1", name="Sky Pull", type="linear", startX=0.0, startY=0.0, endX=0.0, endY=1.0)
    layer.adjustments.highlights = -100.0
    layer.adjustments.whites = -80.0
    out = apply_local_masks(bright_img, [layer])
    top_recovered = float(np.mean(out[2, 24]))
    assert top_recovered < 0.70, f"Local mask C1 Highlight+White pull too weak: {top_recovered:.3f}"


def test_capture_one_highlights_strictly_monotonic_zero_spike() -> None:
    ramp = np.linspace(0.05, 3.50, 256, dtype=np.float32)[None, :, None]
    img = np.broadcast_to(ramp, (16, 256, 3)).copy()
    for hi, wh in ((-68.0, 0.0), (-100.0, 0.0), (-100.0, -100.0)):
        out = _run_stage(img, exposure=0.0, highlights=hi, whites=wh, profile="pro_standard")
        luma = 0.2126 * out[8, :, 0] + 0.7152 * out[8, :, 1] + 0.0722 * out[8, :, 2]
        diffs = np.diff(luma)
        assert float(diffs.min()) >= 0.0, (
            f"Non-monotonic dip at hi={hi}, wh={wh}: min_diff={float(diffs.min()):.6f}"
        )
        # Mid-high white dress (~1.27 linear) vs pure sun core (3.50 linear) must remain cleanly separated
        assert float(luma[-1]) > float(luma[90]) + 0.04, (
            f"Insufficient highlight separation: luma[90]={luma[90]:.3f}, luma[-1]={luma[-1]:.3f}"
        )
        assert np.all(np.isfinite(out))


def test_camera_match_v8_matches_embedded_jpeg_brightness() -> None:
    xs = np.linspace(0.02, 0.96, 128, dtype=np.float32)[None, :, None]
    src_raw_srgb = np.broadcast_to(xs, (64, 128, 3)).copy()
    # Simulate a typical camera LCD JPEG that is noticeably brighter/punchier than Process v7 raw
    cam_jpeg = np.clip(np.power(src_raw_srgb, 0.80), 0.0, 1.0).astype(np.float32)

    lut = fit_camera_match_curve256(src_raw_srgb, cam_jpeg, cache_path=None)
    idx = np.clip((src_raw_srgb * 255.0 + 0.5).astype(np.int32), 0, 255)
    matched = lut[idx[..., 0]]
    diff = abs(float(np.median(matched)) - float(np.median(cam_jpeg)))
    assert diff < 0.05, f"Camera Match v8 diverged from embedded JPEG median: diff={diff:.3f}"
