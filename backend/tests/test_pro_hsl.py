"""Phase 118 tests: Pro Lightroom/Capture One Partition-of-Unity 8-Band HSL / Color Mixer."""

from __future__ import annotations

import numpy as np

from app.core.recipe import EditRecipe, HSLChannels, HSLSettings, RawSettings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import HSL_BAND_SPECS, ColorToneStage


def test_hsl_asymmetric_windows_form_exact_partition_of_unity() -> None:
    hues = np.arange(0, 360, dtype=np.float32)
    weight_sum = np.zeros_like(hues)
    for _name, center, left_span, right_span in HSL_BAND_SPECS:
        d_signed = ((hues - center + 180.0) % 360.0) - 180.0
        span = np.where(d_signed < 0.0, left_span, right_span)
        u_norm = np.clip(np.abs(d_signed) / span, 0.0, 1.0)
        weight_sum += 0.5 * (1.0 + np.cos(np.pi * u_norm))
    assert np.allclose(weight_sum, 1.0, atol=1e-5)


def test_hsl_zero_bleed_between_red_and_yellow() -> None:
    # Patch 0: Pure Red (0 deg) = [0.80, 0.20, 0.20]
    # Patch 1: Pure Yellow (60 deg) = [0.80, 0.80, 0.20]
    img = np.zeros((16, 32, 3), dtype=np.float32)
    img[:, :16] = [0.80, 0.20, 0.20]
    img[:, 16:] = [0.80, 0.80, 0.20]

    stage = ColorToneStage()
    ctx = PipelineContext()

    # Extreme Yellow Hue/Sat shift MUST NOT bleed into pure Red!
    rec_y = EditRecipe(
        hsl=HSLSettings(hue=HSLChannels(yellow=100.0), saturation=HSLChannels(yellow=-100.0)),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out_y = stage.run(img.copy(), rec_y, ctx)
    assert np.allclose(out_y[8, 8], img[8, 8], atol=1e-4)

    # Extreme Red Hue/Sat shift MUST NOT bleed into pure Yellow!
    rec_r = EditRecipe(
        hsl=HSLSettings(hue=HSLChannels(red=-100.0), saturation=HSLChannels(red=-100.0)),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out_r = stage.run(img.copy(), rec_r, ctx)
    assert np.allclose(out_r[8, 24], img[8, 24], atol=1e-4)


def test_hsl_true_minus_100_selective_desaturation_and_perceptual_luminance() -> None:
    # Pure Blue 240 deg [0.15, 0.15, 0.82] + Pure Orange 30 deg [0.80, 0.50, 0.20]
    img = np.zeros((16, 32, 3), dtype=np.float32)
    img[:, :16] = [0.15, 0.15, 0.82]
    img[:, 16:] = [0.80, 0.50, 0.20]

    stage = ColorToneStage()
    ctx = PipelineContext()

    # 1. Blue Saturation = -100 -> true monochrome neutral gray on blue, zero change on orange
    rec_desat = EditRecipe(
        hsl=HSLSettings(saturation=HSLChannels(blue=-100.0)),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out_desat = stage.run(img.copy(), rec_desat, ctx)
    blue_px = out_desat[8, 8]
    assert float(np.max(blue_px) - np.min(blue_px)) < 0.02
    assert np.allclose(out_desat[8, 24], img[8, 24], atol=1e-4)

    # 2. Blue Luminance = -100 darkens sky deeply; Orange Luminance = +50 brightens skin cleanly
    rec_lum = EditRecipe(
        hsl=HSLSettings(luminance=HSLChannels(blue=-100.0, orange=50.0)),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out_lum = stage.run(img.copy(), rec_lum, ctx)
    y_in_blue = float(0.2126 * img[8, 8, 0] + 0.7152 * img[8, 8, 1] + 0.0722 * img[8, 8, 2])
    y_out_blue = float(0.2126 * out_lum[8, 8, 0] + 0.7152 * out_lum[8, 8, 1] + 0.0722 * out_lum[8, 8, 2])
    y_in_orange = float(0.2126 * img[8, 24, 0] + 0.7152 * img[8, 24, 1] + 0.0722 * img[8, 24, 2])
    y_out_orange = float(0.2126 * out_lum[8, 24, 0] + 0.7152 * out_lum[8, 24, 1] + 0.0722 * out_lum[8, 24, 2])
    assert y_out_blue < y_in_blue * 0.65
    assert y_out_orange > y_in_orange * 1.15
