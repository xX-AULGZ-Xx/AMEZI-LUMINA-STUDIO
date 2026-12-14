"""Phase 117 tests: Pro Color Gradation Engine (1-LSB TPDF Dithering, Linear Lift/Gamma/Gain, C2 Perceptual HSL)."""

from __future__ import annotations

import numpy as np

from app.core.job_queue import float32_to_uint8_dithered
from app.core.recipe import ColorGradingSettings, ColorWheel, EditRecipe, HSLChannels, HSLSettings, RawSettings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage


def test_tpdf_dithering_preserves_endpoints_and_smooths_slow_ramp() -> None:
    # Pure black (0.0) and pure white (1.0) MUST remain bit-exact
    endpoints = np.array([[[0.0, 0.0, 0.0], [1.0, 1.0, 1.0]]], dtype=np.float32)
    u8_end = float32_to_uint8_dithered(endpoints)
    assert u8_end.dtype == np.uint8
    assert np.array_equal(u8_end[0, 0], [0, 0, 0])
    assert np.array_equal(u8_end[0, 1], [255, 255, 255])

    # Slow sky gradient between 120.0/255 and 121.0/255 (1 LSB span across 64x64 patch):
    # Naive truncation collapses to constant 120, whereas TPDF dithering preserves fractional mean (~120.5)
    ramp = np.full((64, 64, 3), 120.5 / 255.0, dtype=np.float32)
    u8_dith = float32_to_uint8_dithered(ramp)
    mean_val = float(np.mean(u8_dith))
    assert 120.2 <= mean_val <= 120.8
    assert int(u8_dith.min()) >= 119 and int(u8_dith.max()) <= 122


def test_linear_lift_gamma_gain_color_grading_protects_black_and_white() -> None:
    # 5 patches: pure black, shadow (0.18), midtone (0.50), highlight (0.82), pure white
    vals = [0.0, 0.18, 0.50, 0.82, 1.0]
    img = np.zeros((16, 5, 3), dtype=np.float32)
    for i, v in enumerate(vals):
        img[:, i, :] = v

    rec = EditRecipe(
        colorGrading=ColorGradingSettings(
            shadows=ColorWheel(hue=210.0, sat=60.0, lum=0.0),   # Cool teal shadows (Lift)
            midtones=ColorWheel(hue=35.0, sat=40.0, lum=0.0),   # Warm golden midtones (Gamma)
            highlights=ColorWheel(hue=45.0, sat=55.0, lum=0.0), # Warm sunlight highlights (Gain)
            blending=60.0,
            balance=0.0,
        ),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out = ColorToneStage().run(img.copy(), rec, PipelineContext())
    assert np.all(np.isfinite(out))

    # Pure black & pure white remain strictly uncontaminated
    assert np.allclose(out[8, 0], [0.0, 0.0, 0.0], atol=1e-5)
    assert np.allclose(out[8, 4], [1.0, 1.0, 1.0], atol=1e-5)

    # Shadows gain cool blue/teal tint (B > R)
    assert float(out[8, 1, 2]) > float(out[8, 1, 0]) + 0.01
    # Highlights gain warm golden tint (R > B)
    assert float(out[8, 3, 0]) > float(out[8, 3, 2]) + 0.01


def test_c2_raised_cosine_perceptual_hsl_smooth_sky_transition() -> None:
    # Continuous hue ramp from Aqua (180 deg) to Blue (240 deg) at constant sRGB saturation & brightness
    xs = np.linspace(180.0, 240.0, 120, dtype=np.float32)
    ramp = np.zeros((16, 120, 3), dtype=np.float32)
    for i, h_deg in enumerate(xs):
        # Simple HSV(h_deg, 0.65, 0.72) -> RGB
        c = 0.72 * 0.65
        x = c * (1.0 - abs((h_deg / 60.0) % 2.0 - 1.0))
        m = 0.72 - c
        if h_deg < 240.0:
            rgb = (m, x + m, c + m)
        else:
            rgb = (x + m, m, c + m)
        ramp[:, i, :] = rgb

    rec = EditRecipe(
        hsl=HSLSettings(
            hue=HSLChannels(blue=-35.0),
            saturation=HSLChannels(blue=25.0),
        ),
        raw=RawSettings(profile="neutral", profileAmount=0.0),
    )
    out = ColorToneStage().run(ramp.copy(), rec, PipelineContext())
    assert np.all(np.isfinite(out))
    # Verify smooth derivative along the 120px hue ramp (zero sharp seam jump!)
    max_step = float(np.max(np.abs(np.diff(out[8, :, :], axis=0))))
    assert max_step < 0.025
