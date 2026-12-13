"""Phase 116 tests: Capture One-Grade Highlights Recovery, Luma-Preserving Filmic Shoulder, Film Standard Profile, and WB Tint."""

from __future__ import annotations

import numpy as np

from app.core.camera_profiles import (
    _filmic_to_srgb_np,
    apply_camera_profile,
    list_profiles_for_camera,
)
from app.core.recipe import BasicSettings, EditRecipe, RawSettings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage
from app.pipeline.white_balance import estimate_kelvin_tint_from_camera_wb


def test_blue_sky_highlight_recovery_stays_saturated_and_midtones_protected() -> None:
    # Linear RAW test patches:
    # Patch 0: Bright blue sky (lin = [0.48, 0.78, 1.45])
    # Patch 1: Bright neutral white cloud (lin = [1.30, 1.30, 1.30])
    # Patch 2: Midtone neutral statue (lin = [0.18, 0.18, 0.18])
    img = np.zeros((32, 96, 3), dtype=np.float32)
    img[:, 0:32] = [0.48, 0.78, 1.45]
    img[:, 32:64] = [1.30, 1.30, 1.30]
    img[:, 64:96] = [0.18, 0.18, 0.18]

    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})

    rec_base = EditRecipe(basic=BasicSettings(highlights=0.0), raw=RawSettings(profile="neutral", profileAmount=0.0))
    rec_hl = EditRecipe(basic=BasicSettings(highlights=-63.0), raw=RawSettings(profile="neutral", profileAmount=0.0))

    out_base = stage.run(img.copy(), rec_base, ctx)
    out_hl = stage.run(img.copy(), rec_hl, ctx)

    sky_hl = out_hl[16, 16]
    cloud_hl = out_hl[16, 48]
    mid_base = out_base[16, 80]
    mid_hl = out_hl[16, 80]

    # 1. Blue sky stays strongly blue (B - R > 0.28, NOT washed out toward gray!)
    assert float(sky_hl[2] - sky_hl[0]) > 0.28
    # 2. Neutral white cloud stays strictly neutral (R == G == B)
    assert np.isclose(cloud_hl[0], cloud_hl[1], atol=1e-4)
    assert np.isclose(cloud_hl[1], cloud_hl[2], atol=1e-4)
    # 3. Midtone statue (linear 0.18) is protected (< 3% shift when pulling Highlights -63)
    assert abs(float(mid_hl[0] - mid_base[0])) < 0.03


def test_luma_preserving_filmic_shoulder_sky_and_sun() -> None:
    arr = np.array(
        [[[0.45, 0.72, 1.35], [4.0, 4.0, 4.0], [0.18, 0.18, 0.18]]],
        dtype=np.float32,
    )
    out = _filmic_to_srgb_np(arr)
    assert np.all(np.isfinite(out))
    # Bright blue sky retains rich blue dominance (B > 0.96, B - R > 0.25)
    assert float(out[0, 0, 2]) > 0.96
    assert float(out[0, 0, 2] - out[0, 0, 0]) > 0.25
    # Direct sun core rolls cleanly to near-white neutral
    assert np.all(out[0, 1] > 0.96)
    assert np.allclose(out[0, 1, 0], out[0, 1, 2], atol=1e-5)
    # Midtone linear 0.18 maps cleanly to ~0.459 sRGB
    assert abs(float(out[0, 2, 0]) - (0.18 ** (1.0 / 2.2))) < 1e-4


def test_capture_one_film_standard_profile_registered_and_neutral() -> None:
    profs = list_profiles_for_camera("Canon EOS 5D Mark II")["profiles"]
    assert any(p["id"] == "capture_one_film" for p in profs)

    # Neutral grays stay strictly gray (matrix row sums == 1.0)
    gray = np.array([[[0.2, 0.2, 0.2], [0.5, 0.5, 0.5], [0.8, 0.8, 0.8]]], dtype=np.float32)
    out = apply_camera_profile(gray, "capture_one_film", amount=1.0)
    for i in range(3):
        assert np.isclose(out[0, i, 0], out[0, i, 1], atol=1e-4)
        assert np.isclose(out[0, i, 1], out[0, i, 2], atol=1e-4)
    # Deeper darks & brighter highlights (S-curve contrast)
    assert float(out[0, 0, 0]) < 0.20
    assert float(out[0, 2, 0]) > 0.80


def test_calibrated_as_shot_wb_tint_for_daylight() -> None:
    # Exact D65 daylight -> ~6350-6500K, Tint = 0
    res_d65 = estimate_kelvin_tint_from_camera_wb([2.0, 1.0, 1.5, 1.0], [2.0, 1.0, 1.5, 1.0])
    assert res_d65 is not None
    assert 6200 <= res_d65[0] <= 6600
    assert abs(res_d65[1]) <= 1

    # Typical sunny Canon 5400K daylight WB (slightly warmer than D65) -> Tint stays near neutral (|Tint| <= 5)
    res_sunny = estimate_kelvin_tint_from_camera_wb([1.82, 1.0, 1.66, 1.0], [2.0, 1.0, 1.5, 1.0])
    assert res_sunny is not None
    assert 5000 <= res_sunny[0] <= 5900
    assert abs(res_sunny[1]) <= 5


def test_clipped_white_sky_stays_clean_white_at_highlights_minus_100() -> None:
    # Sensor-clipped white sky (lin = [2.2, 2.2, 2.2]) vs recoverable blue sky ([0.48, 0.78, 1.45])
    img = np.zeros((32, 64, 3), dtype=np.float32)
    img[:, 0:32] = [2.2, 2.2, 2.2]
    img[:, 32:64] = [0.48, 0.78, 1.45]

    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})
    rec = EditRecipe(basic=BasicSettings(highlights=-100.0), raw=RawSettings(profile="neutral", profileAmount=0.0))
    out = stage.run(img.copy(), rec, ctx)

    clipped_sky = out[16, 16]
    blue_sky = out[16, 48]

    # Clipped white sky must stay clean bright white (> 0.92 sRGB), NEVER dirty gray (~0.80)!
    assert float(clipped_sky[0]) > 0.92
    assert np.isclose(clipped_sky[0], clipped_sky[2], atol=1e-4)
    # Recoverable blue sky still recovers strongly with rich blue saturation
    assert float(blue_sky[2] - blue_sky[0]) > 0.28
