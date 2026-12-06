"""Phase 87 AI Engine Precision & Retouching Unit Tests."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext
from app.pipeline.face_parse import (
    _extend_body_skin_mask,
    build_person_spatial_mask,
    guided_filter_matte,
)
from app.pipeline.local_masks import apply_edge_shift
from app.pipeline.skin_retouch import SkinRetouchStage


def test_guided_filter_snaps_to_sharp_rgb_edge() -> None:
    h, w = 128, 128
    # Crisp vertical edge: left half warm skin, right half white strap/background
    rgb = np.zeros((h, w, 3), dtype=np.float32)
    rgb[:, :64] = [0.78, 0.58, 0.48]
    rgb[:, 64:] = [0.97, 0.97, 0.97]

    # Blurry raw mask that bleeds across x=64
    raw = np.zeros((h, w), dtype=np.float32)
    raw[:, :64] = 1.0
    blurry = cv2.GaussianBlur(raw, (0, 0), sigmaX=5.0)
    refined = guided_filter_matte(rgb, blurry, radius=12, eps=2.5e-4)

    # Guided filter must sharply snap across the RGB edge at x=63 -> x=64
    edge_jump_before = float(blurry[:, 63].mean() - blurry[:, 64].mean())
    edge_jump_after = float(refined[:, 63].mean() - refined[:, 64].mean())
    assert edge_jump_after > edge_jump_before * 3.0
    assert float(refined[:, 64:70].mean()) < float(blurry[:, 64:70].mean()) * 0.6
    assert float(refined[:, 20:45].mean()) > 0.95


def test_seeded_body_skin_rejects_green_and_crinkly_prop() -> None:
    h, w = 160, 160
    rgb = np.full((h, w, 3), 0.15, dtype=np.float32)
    # Connected face + neck/shoulder skin region
    skin_color = np.array([0.80, 0.60, 0.50], dtype=np.float32)
    rgb[20:70, 50:110] = skin_color  # face
    rgb[70:110, 60:100] = skin_color * 0.96  # connected neck/shoulder

    # Green lotus leaf inside subject
    rgb[115:155, 20:75] = [0.55, 0.72, 0.30]

    # Disconnected crinkly warm-pink paper prop (high texture + shifted magenta hue)
    rng = np.random.default_rng(42)
    noise = rng.uniform(-0.18, 0.18, size=(38, 45, 1)).astype(np.float32)
    rgb[118:156, 95:140] = np.clip(np.array([0.86, 0.52, 0.56], dtype=np.float32) + noise, 0.0, 1.0)

    face_skin = np.zeros((h, w), dtype=np.float32)
    face_skin[20:70, 50:110] = 1.0
    subject = np.ones((h, w), dtype=np.float32)
    excl = np.zeros((h, w), dtype=np.float32)

    out = _extend_body_skin_mask(rgb, face_skin, subject, excl)
    # Connected neck/shoulder must be included
    assert float(out[75:105, 65:95].mean()) > 0.75
    # Green leaf must be strictly excluded
    assert float(out[120:150, 25:70].mean()) < 0.05
    # Disconnected crinkly pink wrapping paper must be excluded
    assert float(out[122:152, 100:135].mean()) < 0.15


def test_build_person_spatial_mask_isolates_two_people() -> None:
    boxes = [(40, 40, 60, 60), (200, 40, 60, 60)]
    m0 = build_person_spatial_mask(240, 320, boxes, person_index=0)
    m1 = build_person_spatial_mask(240, 320, boxes, person_index=1)
    assert float(m0[70, 70]) > 0.95
    assert float(m0[70, 230]) < 0.05
    assert float(m1[70, 230]) > 0.95
    assert float(m1[70, 70]) < 0.05


def test_apply_edge_shift_monotonic() -> None:
    yy, xx = np.mgrid[0:100, 0:100].astype(np.float32)
    dist = np.sqrt((xx - 50) ** 2 + (yy - 50) ** 2)
    soft = np.clip(1.0 - (dist - 20.0) / 16.0, 0.0, 1.0).astype(np.float32)

    contracted = apply_edge_shift(soft, -0.6)
    expanded = apply_edge_shift(soft, 0.6)
    assert float(contracted.sum()) < float(soft.sum()) < float(expanded.sum())
    assert float(contracted.min()) >= 0.0 and float(expanded.max()) <= 1.0


def test_skin_retouch_float32_guided_frequency_separation() -> None:
    h, w = 128, 128
    rng = np.random.default_rng(7)
    base = np.full((h, w, 3), [0.76, 0.56, 0.46], dtype=np.float32)
    # Add fine pore texture
    pores = rng.normal(0.0, 0.015, size=(h, w, 1)).astype(np.float32)
    img = np.clip(base + pores, 0.0, 1.0)

    recipe = EditRecipe()
    recipe.retouch.enabled = True
    recipe.retouch.skinSmooth = 0.65
    recipe.retouch.evenSkinTone = 0.55
    recipe.retouch.texturePreserve = 0.85

    ctx = PipelineContext(masks={"skin": np.ones((h, w), dtype=np.float32)})
    out = SkinRetouchStage().run(img, recipe, ctx)
    assert out.shape == img.shape
    assert np.all(np.isfinite(out))
    assert float(out.min()) >= 0.0 and float(out.max()) <= 1.0
    # High-frequency texture must not be wiped to zero
    assert float(np.std(out - cv2.GaussianBlur(out, (0, 0), sigmaX=3.0))) > 0.005
