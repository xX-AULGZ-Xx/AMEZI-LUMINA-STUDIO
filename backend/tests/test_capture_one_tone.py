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


def test_positive_exposure_preserves_skin_and_lantern_hue_without_green_shift() -> None:
    # Linear warm skin tone & warm lantern pushed +1.8 EV (would hard-clip Red & turn yellow-green before!)
    skin_lin = np.array([[[0.42, 0.26, 0.19]]], dtype=np.float32)
    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})

    rec_base = EditRecipe(basic=BasicSettings(exposure=0.0), raw=RawSettings(profile="neutral", profileAmount=0.0))
    rec_boost = EditRecipe(basic=BasicSettings(exposure=1.8), raw=RawSettings(profile="neutral", profileAmount=0.0))

    srgb_base = stage.run(skin_lin.copy(), rec_base, ctx)[0, 0]
    srgb_boost = stage.run(skin_lin.copy(), rec_boost, ctx)[0, 0]

    # Convert back to linear to measure hue ratio (R - B) / (G - B)
    lin_b = np.power(np.clip(srgb_boost, 0.0, 1.0), 2.2)
    orig_ratio = (0.42 - 0.19) / (0.26 - 0.19)  # 3.286
    boost_ratio = float((lin_b[0] - lin_b[2]) / max(lin_b[1] - lin_b[2], 1e-5))
    # Must stay strictly warm skin (>= 2.85) rather than collapsing to ~1.9 (yellow-green clip skew)
    assert boost_ratio > 2.85, f"Skin hue skewed yellow-green at +1.8 EV: ratio={boost_ratio:.2f} (orig={orig_ratio:.2f})"
    assert float(srgb_boost[0]) > float(srgb_base[0]) and float(srgb_boost[0]) < 0.995


def test_hybrid_exposure_anchors_deep_black_while_lifting_midtones() -> None:
    # Patch 0: deep night black (0.002), Patch 1: midtone (0.18), Patch 2: bright highlight (0.85)
    img = np.array([[[0.002, 0.002, 0.002], [0.18, 0.18, 0.18], [0.85, 0.85, 0.85]]], dtype=np.float32)
    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})

    rec_pos = EditRecipe(basic=BasicSettings(exposure=1.85), raw=RawSettings(profile="neutral", profileAmount=0.0))
    out = stage.run(img.copy(), rec_pos, ctx)[0]

    # Deep night black stays anchored well below naive linear 0.002 * 2^1.85 = 0.0072 -> sRGB 0.107
    naive_black_srgb = (0.002 * (2.0 ** 1.85)) ** (1.0 / 2.2)
    assert float(out[0, 0]) < naive_black_srgb - 0.025, f"Deep black lifted too much: {out[0, 0]:.3f} vs naive {naive_black_srgb:.3f}"
    # Midtone 0.18 lifts strongly (close to full +1.85 EV -> ~0.65 lin -> ~0.82 sRGB)
    assert float(out[1, 0]) > 0.78
    # Bright highlight 0.85 stays strictly > midtone and < 0.995 (smooth shoulder, no flat clip)
    assert float(out[2, 0]) > float(out[1, 0]) and float(out[2, 0]) < 0.995
    # Strictly neutral on neutral gray inputs
    assert np.allclose(out[:, 0], out[:, 1], atol=1e-5)
    assert np.allclose(out[:, 1], out[:, 2], atol=1e-5)


def test_hybrid_exposure_negative_recovers_highlights_without_crushing_shadows() -> None:
    img = np.array([[[0.005, 0.005, 0.005], [2.4, 2.4, 2.4]]], dtype=np.float32)
    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})

    rec_neg = EditRecipe(basic=BasicSettings(exposure=-2.0), raw=RawSettings(profile="neutral", profileAmount=0.0))
    out = stage.run(img.copy(), rec_neg, ctx)[0]

    # Shadow cushion keeps deep shadow slightly higher than naive 0.005 * 0.25 = 0.00125 -> sRGB 0.048
    naive_sh_srgb = (0.005 * 0.25) ** (1.0 / 2.2)
    assert float(out[0, 0]) > naive_sh_srgb + 0.005
    # Bright highlight 2.4 pulls cleanly down to 0.60 linear -> ~0.793 sRGB
    assert 0.75 < float(out[1, 0]) < 0.83


def test_hybrid_exposure_zero_is_exact_identity() -> None:
    img = np.array([[[0.002, 0.002, 0.002], [0.18, 0.12, 0.09], [0.95, 0.80, 0.60]]], dtype=np.float32)
    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})
    rec_zero = EditRecipe(basic=BasicSettings(exposure=0.0), raw=RawSettings(profile="neutral", profileAmount=0.0))
    out = stage.run(img.copy(), rec_zero, ctx)
    expected = _filmic_to_srgb_np(img)
    assert np.allclose(out, expected, atol=1e-5)
