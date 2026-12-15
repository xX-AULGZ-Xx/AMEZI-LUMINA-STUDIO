from __future__ import annotations

import numpy as np

from app.core.recipe import MaskBrushStroke as LocalMaskBrushStroke, LocalMaskLayer
from app.pipeline.local_masks import rasterize_mask_layer as rasterize_mask


def test_auto_mask_sensitivity_schema_defaults() -> None:
    s = LocalMaskBrushStroke()
    assert s.autoMaskSensitivity == 55.0
    assert LocalMaskBrushStroke(autoMask=True, autoMaskSensitivity=85.0).autoMaskSensitivity == 85.0


def test_auto_mask_edge_barrier_never_jumps_across_dark_border() -> None:
    # Two identical blue regions separated by an 8px black vertical wall at x=96..104
    h, w = 200, 200
    guide = np.zeros((h, w, 3), dtype=np.float32)
    guide[:, :96] = (0.20, 0.55, 0.90)   # left blue sky
    guide[:, 96:104] = (0.02, 0.02, 0.02)  # dark vertical barrier (fence / hair / frame)
    guide[:, 104:] = (0.20, 0.55, 0.90)  # right blue sky (same color, disconnected!)

    # Brush on the left side at x=80 with radius=36px (reaches across x=104 into the right side!)
    layer = LocalMaskLayer(
        id="m1",
        type="brush",
        feather=0.1,
        opacity=1.0,
        strokes=[
            LocalMaskBrushStroke(
                points=[[80 / 199, 100 / 199]],
                radius=36 / 200,
                feather=0.1,
                autoMask=True,
                autoMaskSensitivity=60.0,
            )
        ],
    )
    mask = rasterize_mask(layer, h, w, guide_rgb=guide)
    # Left side under crosshair must be painted solidly
    assert float(mask[100, 80]) > 0.90
    # Right side across the dark wall MUST stay 0.0 (edge-barrier prevented jumping across!)
    assert float(mask[100, 110]) == 0.0


def test_auto_mask_live_center_sampling_stays_continuous_across_gradient() -> None:
    # Smooth sky brightness gradient from 0.25 (left) to 0.85 (right)
    h, w = 160, 240
    grad = np.linspace(0.25, 0.85, w, dtype=np.float32)[None, :, None]
    guide = np.concatenate([grad * 0.45, grad * 0.72, grad * 1.0], axis=2)
    guide = np.repeat(guide, h, axis=0)

    # Sweep brush across the entire gradient in 6 points
    pts = [[x, 0.5] for x in np.linspace(0.15, 0.85, 6)]
    layer = LocalMaskLayer(
        id="m_grad",
        type="brush",
        feather=0.2,
        opacity=1.0,
        strokes=[
            LocalMaskBrushStroke(
                points=pts,
                radius=0.08,
                feather=0.2,
                autoMask=True,
                autoMaskSensitivity=65.0,
            )
        ],
    )
    mask = rasterize_mask(layer, h, w, guide_rgb=guide)
    # Live center sampling must keep the end of the stroke (x=85%, bright 0.85) solidly painted!
    assert float(mask[80, int(0.15 * 239)]) > 0.85
    assert float(mask[80, int(0.85 * 239)]) > 0.85


def test_auto_mask_sensitivity_controls_edge_tightness() -> None:
    # Left = warm beige (0.65, 0.55, 0.45), Right = slightly cooler/darker (0.50, 0.48, 0.46)
    h, w = 160, 160
    guide = np.zeros((h, w, 3), dtype=np.float32)
    guide[:, :80] = (0.65, 0.55, 0.45)
    guide[:, 80:] = (0.50, 0.48, 0.46)

    def _run(sens: float) -> np.ndarray:
        layer = LocalMaskLayer(
            id=f"s_{sens}",
            type="brush",
            feather=0.05,
            opacity=1.0,
            strokes=[
                LocalMaskBrushStroke(
                    points=[[66 / 159, 80 / 159]],
                    radius=30 / 160,
                    feather=0.05,
                    autoMask=True,
                    autoMaskSensitivity=sens,
                )
            ],
        )
        return rasterize_mask(layer, h, w, guide_rgb=guide)

    m_loose = _run(15.0)
    m_tight = _run(85.0)
    # High sensitivity (85) must reject the adjacent subtle-difference region much more tightly than low (15)
    assert float(m_tight[80, 88]) < float(m_loose[80, 88]) * 0.35
