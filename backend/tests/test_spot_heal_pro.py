from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe, HealSpot
from app.pipeline.base import PipelineContext
from app.pipeline.spot_heal import (
    SpotHealStage,
    _build_core_preserving_alpha,
    _lama_srgb_to_linear,
    _linear_to_lama_srgb,
)


def test_core_preserving_alpha_has_zero_center_ghosting() -> None:
    mask = np.zeros((128, 128), dtype=np.float32)
    cv2.circle(mask, (64, 64), 16, 1.0, thickness=-1)
    alpha = _build_core_preserving_alpha(mask, rad_px=16, feather=0.85, opacity=1.0)
    # Entire painted core must be 1.0 solid (zero blemish ghosting through center!)
    assert float(alpha[64, 64]) == 1.0
    assert float(alpha[mask > 0.5].min()) >= 0.999
    # Outer feather must decay smoothly to 0.0
    assert 0.1 < float(alpha[64, 64 + 16 + 4]) < 0.95
    assert float(alpha[0, 0]) == 0.0


def test_frequency_separation_heal_matches_lighting_gradient_seamlessly() -> None:
    # Smooth horizontal lighting gradient (0.20 -> 0.85) simulating cheek/sky gradient
    h, w = 256, 256
    grad = np.linspace(0.20, 0.85, w, dtype=np.float32)[None, :, None]
    clean = np.repeat(np.repeat(grad, h, axis=0), 3, axis=2)
    # Add a dark blemish right in the middle
    blemished = clean.copy()
    cv2.circle(blemished, (128, 128), 10, (0.05, 0.05, 0.05), thickness=-1)

    recipe = EditRecipe(
        healSpots=[
            HealSpot(
                id="h1",
                mode="heal",
                points=[[0.5, 0.5]],
                srcOffset=[0.18, 0.0],  # brighter donor region to the right!
                radius=0.045,
                feather=0.5,
                opacity=1.0,
                autoSource=False,
            )
        ]
    )
    out = SpotHealStage().run(blemished, recipe, PipelineContext(metadata={"is_linear_raw": False}))
    # Healed center must closely match the true underlying lighting gradient (zero bright patch seam!)
    mae = float(np.mean(np.abs(out[112:144, 112:144] - clean[112:144, 112:144])))
    assert mae < 0.025, f"Heal left visible gradient seam: MAE={mae:.4f}"


def test_smart_auto_donor_avoids_high_contrast_obstacle() -> None:
    # Uniform skin patch (0.65, 0.52, 0.45) with a dark high-contrast eyebrow right where default right-shift lands
    h, w = 256, 256
    img = np.full((h, w, 3), (0.65, 0.52, 0.45), dtype=np.float32)
    # Dark blemish at center (128, 128)
    cv2.circle(img, (128, 128), 8, (0.15, 0.10, 0.10), thickness=-1)
    # Dark high-contrast obstacle (eyebrow) to the right of the blemish (x=150..210, y=105..150)
    img[105:150, 150:210] = (0.08, 0.06, 0.05)

    recipe = EditRecipe(
        healSpots=[
            HealSpot(
                id="h_auto",
                mode="heal",
                points=[[0.5, 0.5]],
                srcOffset=[0.16, 0.0],  # naive default lands right on the dark eyebrow!
                radius=0.04,
                feather=0.45,
                opacity=1.0,
                autoSource=True,
            )
        ]
    )
    out = SpotHealStage().run(img, recipe, PipelineContext(metadata={"is_linear_raw": False}))
    # Auto-donor must avoid the dark eyebrow and heal the blemish cleanly back to skin tone!
    center_rgb = out[128, 128]
    assert float(np.mean(np.abs(center_rgb - np.array([0.65, 0.52, 0.45])))) < 0.05


def test_ai_erase_per_cluster_roi_and_hdr_linear_roundtrip() -> None:
    # Verify exact analytical HDR Linear <-> LaMa sRGB roundtrip preserves >1.0 HDR highlights
    hdr = np.array([[[0.02, 0.18, 2.80], [0.50, 1.40, 4.20]]], dtype=np.float32)
    srgb, sc = _linear_to_lama_srgb(hdr)
    assert float(srgb.max()) < 1.0
    back = _lama_srgb_to_linear(srgb, sc)
    assert np.allclose(back, hdr, rtol=1e-2, atol=1e-3)

    # Multi-cluster AI Erase on two distant spots in HDR linear RAW (>1.5 sky brightness)
    h, w = 512, 512
    sky = np.full((h, w, 3), (1.40, 1.55, 1.85), dtype=np.float32)
    # Place a sharp test pattern in the middle that MUST NOT be blurred by the two corner erase spots
    sky[240:272, 240:272] = (0.20, 0.30, 0.90)
    # Two dark dust specks in opposite corners
    cv2.circle(sky, (40, 40), 6, (0.05, 0.05, 0.05), thickness=-1)
    cv2.circle(sky, (470, 470), 6, (0.05, 0.05, 0.05), thickness=-1)

    recipe = EditRecipe(
        healSpots=[
            HealSpot(id="e1", mode="erase", points=[[40 / 511, 40 / 511]], radius=0.02, feather=0.4, opacity=1.0),
            HealSpot(id="e2", mode="erase", points=[[470 / 511, 470 / 511]], radius=0.02, feather=0.4, opacity=1.0),
        ]
    )
    out = SpotHealStage(registry=None).run(sky, recipe, PipelineContext(metadata={"is_linear_raw": True}))
    # Center pattern untouched (proves per-cluster ROI did not touch intervening pixels!)
    assert np.allclose(out[240:272, 240:272], sky[240:272, 240:272], atol=1e-5)
    # Both dark specks erased cleanly back to HDR >1.3 sky brightness (zero 1.0 highlight clipping!)
    assert float(out[40, 40, 2]) > 1.5
    assert float(out[470, 470, 2]) > 1.5


def test_render_preview_req_accepts_4096_and_linear_heal_preserves_unhealed_pixels() -> None:
    from app.main import RenderPreviewReq

    req = RenderPreviewReq(recipe=EditRecipe(), maxEdge=4096)
    assert req.maxEdge == 4096

    # Verify linear SpotHealStage leaves pixels outside the healed spot bit-exact
    h, w = 512, 512
    rng = np.random.default_rng(42)
    lin = rng.uniform(0.05, 1.80, size=(h, w, 3)).astype(np.float32)
    recipe = EditRecipe(
        healSpots=[
            HealSpot(
                id="h_lin",
                mode="heal",
                points=[[0.15, 0.15]],
                srcOffset=[0.12, 0.0],
                radius=0.03,
                feather=0.4,
                opacity=1.0,
                autoSource=False,
            )
        ]
    )
    out = SpotHealStage().run(lin, recipe, PipelineContext(metadata={"is_linear_raw": True}))
    assert out.shape == lin.shape
    # Far-away region (bottom-right quadrant) must be bit-identical
    assert np.array_equal(out[256:, 256:], lin[256:, 256:])

