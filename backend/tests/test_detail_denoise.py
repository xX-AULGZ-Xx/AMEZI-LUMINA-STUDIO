"""Phase 113 tests: 16-bit Float32 BT.709 YCbCr Detail RAW Denoise."""

from __future__ import annotations

import numpy as np

from app.core.recipe import DetailSettings, EditRecipe
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage, apply_detail_denoise_f32


def test_color_nr_cleans_chroma_noise_without_blurring_luminance() -> None:
    rng = np.random.default_rng(42)
    h, w = 128, 128
    # Sharp vertical black/white step edge + strong purple/green chroma noise
    base_y = np.zeros((h, w), dtype=np.float32)
    base_y[:, : w // 2] = 0.25
    base_y[:, w // 2 :] = 0.75

    cr_noise = rng.normal(0.0, 0.08, size=(h, w)).astype(np.float32)
    cb_noise = rng.normal(0.0, 0.08, size=(h, w)).astype(np.float32)
    r = base_y + cr_noise
    b = base_y + cb_noise
    g = (base_y - 0.2126 * r - 0.0722 * b) / 0.7152
    noisy = np.clip(np.stack([r, g, b], axis=-1), 0.0, 1.0).astype(np.float32)

    orig_y = 0.2126 * noisy[..., 0] + 0.7152 * noisy[..., 1] + 0.0722 * noisy[..., 2]
    orig_cr_std = float(np.std(noisy[..., 0] - orig_y))
    orig_cb_std = float(np.std(noisy[..., 2] - orig_y))

    cleaned = apply_detail_denoise_f32(noisy, luma_nr=0.0, luma_detail=50.0, color_nr=80.0)
    assert cleaned.dtype == np.float32
    assert np.all(np.isfinite(cleaned))

    out_y = 0.2126 * cleaned[..., 0] + 0.7152 * cleaned[..., 1] + 0.0722 * cleaned[..., 2]
    out_cr_std = float(np.std(cleaned[..., 0] - out_y))
    out_cb_std = float(np.std(cleaned[..., 2] - out_y))

    # Chroma noise std must drop dramatically
    assert out_cr_std < orig_cr_std * 0.45
    assert out_cb_std < orig_cb_std * 0.45
    # Luminance edge must remain virtually untouched (> 99% correlation / < 0.005 MAE)
    assert float(np.mean(np.abs(out_y - orig_y))) < 0.005


def test_luminance_nr_and_detail_preservation() -> None:
    rng = np.random.default_rng(7)
    h, w = 128, 128
    # Left half: flat noisy patch; Right half: crisp high-contrast stripes
    clean = np.full((h, w, 3), 0.35, dtype=np.float32)
    for x in range(w // 2, w):
        if (x // 4) % 2 == 0:
            clean[:, x, :] = 0.65
    noise = rng.normal(0.0, 0.045, size=(h, w, 1)).astype(np.float32)
    noisy = np.clip(clean + noise, 0.0, 1.0).astype(np.float32)

    flat_std_in = float(np.std(noisy[:, 8 : w // 2 - 8, 0]))
    out_low_detail = apply_detail_denoise_f32(noisy, luma_nr=75.0, luma_detail=10.0, color_nr=0.0)
    out_high_detail = apply_detail_denoise_f32(noisy, luma_nr=75.0, luma_detail=90.0, color_nr=0.0)

    # Both reduce flat-area luminance noise significantly
    assert float(np.std(out_low_detail[:, 8 : w // 2 - 8, 0])) < flat_std_in * 0.60
    assert float(np.std(out_high_detail[:, 8 : w // 2 - 8, 0])) < flat_std_in * 0.75

    # Higher Luminance Detail preserves stronger edge contrast on the stripes
    grad_low = float(np.mean(np.abs(np.diff(out_low_detail[:, w // 2 + 4 : w - 4, 0], axis=1))))
    grad_high = float(np.mean(np.abs(np.diff(out_high_detail[:, w // 2 + 4 : w - 4, 0], axis=1))))
    assert grad_high > grad_low


def test_detail_denoise_neutral_invariance_and_stage_integration() -> None:
    det = DetailSettings()
    assert det.noiseReductionDetail == 50.0
    assert det.colorNoiseReduction == 0.0

    gray = np.full((32, 32, 3), 0.5, dtype=np.float32)
    out = apply_detail_denoise_f32(gray, luma_nr=60.0, luma_detail=50.0, color_nr=60.0)
    assert np.allclose(out, gray, atol=1e-5)

    # Verify ColorToneStage runs cleanly with both Luminance NR and Color NR active
    recipe = EditRecipe(
        detail=DetailSettings(
            noiseReduction=45.0,
            noiseReductionDetail=65.0,
            colorNoiseReduction=50.0,
        )
    )
    stage = ColorToneStage()
    res = stage.run(gray.copy(), recipe, PipelineContext())
    assert res.shape == gray.shape
    assert np.all(np.isfinite(res))
    assert np.allclose(res, gray, atol=1e-3)
