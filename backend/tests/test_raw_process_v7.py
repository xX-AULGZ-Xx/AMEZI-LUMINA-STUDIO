"""Phase 157: Automated tests for RAW Engine Process v7 (Capture One Classic)."""

from __future__ import annotations

import numpy as np

from app.core.raw_loader import LINEAR16_CACHE_VER, _prophoto_to_srgb_gamut_compress
from app.core.recipe import EditRecipe, RawSettings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage


def test_raw_process_v7_defaults() -> None:
    assert LINEAR16_CACHE_VER == "v7"
    assert RawSettings().processVersion == "v7"


def test_process_version_switching_v7_v6_v5() -> None:
    img = np.full((16, 16, 3), 0.55, dtype=np.float32)
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})

    outs = {}
    for ver in ("v7", "v6", "v5"):
        rec = EditRecipe()
        rec.raw.processVersion = ver  # type: ignore[assignment]
        rec.raw.profile = "pro_standard"
        rec.raw.baseCurve = "film_standard"
        rec.raw.profileAmount = 1.0
        outs[ver] = float(np.mean(ColorToneStage().run(img, rec, ctx)))

    assert outs["v7"] < outs["v6"], f"Expected v7 calmer than v6: {outs}"
    assert outs["v6"] <= outs["v5"] + 1e-4, f"Expected v6 <= v5: {outs}"


def test_skin_first_guard_preserves_neutrals_and_warm_skin() -> None:
    neutral = np.full((8, 8, 3), 0.30, dtype=np.float32)
    out_n = _prophoto_to_srgb_gamut_compress(neutral)
    assert np.allclose(out_n[..., 0], out_n[..., 1], atol=1e-4)
    assert np.allclose(out_n[..., 1], out_n[..., 2], atol=1e-4)

    skin = np.full((8, 8, 3), [0.50, 0.34, 0.24], dtype=np.float32)
    out_s = _prophoto_to_srgb_gamut_compress(skin)
    px = out_s[4, 4]
    assert px[0] > px[1] > px[2], f"Expected warm skin R>G>B, got {px}"
