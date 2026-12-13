from __future__ import annotations

from pathlib import Path

import numpy as np

from app.core.raw_loader import LINEAR16_CACHE_VER, _prophoto_to_srgb_gamut_compress
from app.core.recipe import EditRecipe
from app.core.studio_settings import StudioSettings, load_studio_settings, merge_and_save_studio_settings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage


def test_prophoto_to_srgb_gamut_compress_preserves_neutrals_and_headroom() -> None:
    # Neutral grays from deep shadow to +3 EV highlight (6.0) stay strictly neutral & unclipped
    grays = np.array([[[0.02, 0.02, 0.02], [0.5, 0.5, 0.5], [4.5, 4.5, 4.5], [6.5, 6.5, 6.5]]], dtype=np.float32)
    out_g = _prophoto_to_srgb_gamut_compress(grays)
    assert np.allclose(out_g, grays, atol=1e-4)

    # Extreme wide-gamut ProPhoto primaries (would go deeply negative in sRGB without gamut compression)
    vivid = np.array(
        [
            [
                [5.0, 0.02, 0.02],   # intense red/orange neon
                [0.02, 4.0, 0.02],   # intense green
                [0.02, 0.02, 5.5],   # intense blue/cyan neon
                [6.0, 0.10, 4.5],    # intense arcade magenta
            ]
        ],
        dtype=np.float32,
    )
    out_v = _prophoto_to_srgb_gamut_compress(vivid)
    assert np.isfinite(out_v).all()
    assert float(out_v.min()) >= 0.0
    # Preserves > 4.0 linear headroom so +3 EV highlight recovery can pull detail down
    assert float(out_v.max()) > 4.0


def test_color_tone_recovers_3ev_linear_highlight_gradation() -> None:
    # Build a synthetic linear RAW ramp across +1, +2, +3 EV highlights [1.5, 3.0, 6.0]
    img = np.zeros((32, 96, 3), dtype=np.float32)
    img[:, 0:32, :] = 1.5
    img[:, 32:64, :] = 3.0
    img[:, 64:96, :] = 6.0

    recipe = EditRecipe()
    recipe.basic.highlights = -100.0
    recipe.raw.profile = "standard"

    ctx = PipelineContext(metadata={"is_linear_raw": True})
    out = ColorToneStage().run(img, recipe, ctx)

    m1 = float(out[16, 16, 0])
    m2 = float(out[16, 48, 0])
    m3 = float(out[16, 80, 0])
    # Strictly monotonic highlight separation with zero flat clipping at 1.0
    assert 0.35 < m1 < m2 < m3 < 0.995


def test_studio_settings_demosaic_quality_and_v5_cache_tag(tmp_path: Path) -> None:
    assert LINEAR16_CACHE_VER == "v5"
    sf = tmp_path / "settings.json"
    st = load_studio_settings(sf)
    assert st.rawDemosaicQuality == "high"
    saved = merge_and_save_studio_settings(sf, {"rawDemosaicQuality": "fast"})
    assert saved.rawDemosaicQuality == "fast"
    assert load_studio_settings(sf).rawDemosaicQuality == "fast"
