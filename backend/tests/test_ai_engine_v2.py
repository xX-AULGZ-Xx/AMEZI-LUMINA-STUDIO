from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np

from app.core.recipe import (
    ColorTransferSettings,
    EditRecipe,
    FaceReshapeSettings,
    LensBlurSettings,
    MakeupSettings,
    RetouchSettings,
)
from app.models.registry import DEFAULT_MODELS, ModelRegistry
from app.pipeline.ai_orchestrator import AiPipelineOrchestrator
from app.pipeline.base import PipelineContext, StageRegistry
from app.pipeline.color_transfer import ColorTransferStage
from app.pipeline.face_reshape import FaceReshapeStage, apply_face_reshape_to_excess
from app.pipeline.lens_blur import LensBlurStage
from app.pipeline.makeup import MakeupStage
from app.pipeline.skin_retouch import SkinRetouchStage


def test_model_registry_adaptive_vram_pool_and_ultra_models(tmp_path: Path) -> None:
    assert "depth_anything_v2_vitb" in DEFAULT_MODELS
    assert "birefnet_lite" in DEFAULT_MODELS
    reg = ModelRegistry(models_dir=tmp_path / "models", config_dir=tmp_path / "cfg")
    assert reg.max_loaded_sessions >= 3


def test_ai_orchestrator_stage_checkpoint_cache_hits_and_invalidation() -> None:
    sr = StageRegistry()
    sr.register(SkinRetouchStage())
    sr.register(MakeupStage())
    orch = AiPipelineOrchestrator(sr)

    img = np.full((128, 128, 3), (0.60, 0.48, 0.40), dtype=np.float32)
    skin = np.ones((128, 128), dtype=np.float32)
    lips = np.zeros((128, 128), dtype=np.float32)
    lips[70:85, 50:78] = 1.0

    rec1 = EditRecipe(
        retouch=RetouchSettings(enabled=True, skinSmooth=0.5, skinWhiten=0.2),
        makeup=MakeupSettings(enabled=True, lipAmount=0.35),
    )
    ctx1 = PipelineContext(image_hash="img_hash_001", masks={"skin": skin, "lips": lips})
    res1 = orch.run_ai_stages(img, rec1, ctx1)
    assert res1.cache_hits == 0
    assert "skin_retouch" in res1.stage_timings_ms
    assert "makeup" in res1.stage_timings_ms

    # Change ONLY downstream Makeup -> SkinRetouch must be a 0ms cache hit!
    rec2 = EditRecipe(
        retouch=RetouchSettings(enabled=True, skinSmooth=0.5, skinWhiten=0.2),
        makeup=MakeupSettings(enabled=True, lipAmount=0.70),
    )
    ctx2 = PipelineContext(image_hash="img_hash_001", masks={"skin": skin, "lips": lips})
    res2 = orch.run_ai_stages(img, rec2, ctx2)
    assert res2.cache_hits >= 1
    assert res2.stage_timings_ms.get("skin_retouch") == 0.0
    assert "skin_retouch:0ms(cache)" in res2.stage_trace

    # Change upstream SkinRetouch -> invalidates checkpoint cleanly
    rec3 = EditRecipe(
        retouch=RetouchSettings(enabled=True, skinSmooth=0.8, skinWhiten=0.2),
        makeup=MakeupSettings(enabled=True, lipAmount=0.70),
    )
    ctx3 = PipelineContext(image_hash="img_hash_001", masks={"skin": skin, "lips": lips})
    res3 = orch.run_ai_stages(img, rec3, ctx3)
    assert res3.cache_hits == 0


def test_color_transfer_v2_3zone_and_neutral_white_guard(tmp_path: Path) -> None:
    # Create a strongly warm/teal reference photo
    ref_bgr = np.zeros((64, 64, 3), dtype=np.uint8)
    ref_bgr[:32, :] = (160, 110, 40)  # cool/teal shadows
    ref_bgr[32:, :] = (80, 170, 240)  # warm golden highlights
    ref_path = tmp_path / "warm_ref.jpg"
    cv2.imwrite(str(ref_path), ref_bgr)

    # Source image with midtone background + pure neutral white square (L* ~ 99)
    src = np.full((128, 128, 3), (0.45, 0.45, 0.45), dtype=np.float32)
    src[10:36, 10:36] = (0.98, 0.98, 0.98)

    rec = EditRecipe(
        colorTransfer=ColorTransferSettings(
            enabled=True,
            referencePath=str(ref_path),
            strength=0.85,
            lumaMatch=0.30,
            protectSkin=True,
        )
    )
    out = ColorTransferStage().run(src, rec, PipelineContext())
    # Neutral white square must remain nearly achromatic (max channel spread < 0.04)
    white_px = out[20, 20]
    assert float(white_px.max() - white_px.min()) < 0.04
    # Midtone gray should pick up noticeable warm/teal shift
    mid_px = out[90, 90]
    assert float(np.abs(mid_px - src[90, 90]).max()) > 0.02


def test_skin_retouch_v2_dog_blemish_cleans_spot_preserving_edges() -> None:
    h, w = 128, 128
    skin_base = np.full((h, w, 3), (0.68, 0.54, 0.46), dtype=np.float32)
    blemished = skin_base.copy()
    # Isolated red/dark acne blemish at (64, 64)
    cv2.circle(blemished, (64, 64), 3, (0.38, 0.16, 0.15), thickness=-1)
    skin_mask = np.ones((h, w), dtype=np.float32)

    rec = EditRecipe(
        retouch=RetouchSettings(
            enabled=True,
            blemishRemoval=0.90,
            skinSmooth=0.0,
            evenSkinTone=0.0,
            darkCircleRemoval=0.0,
            eyeBrighten=0.0,
            teethWhiten=0.0,
        )
    )
    out = SkinRetouchStage().run(blemished, rec, PipelineContext(masks={"skin": skin_mask}))
    # Blemish center should move strongly back toward clean skin tone
    err_before = float(np.abs(blemished[64, 64] - skin_base[64, 64]).mean())
    err_after = float(np.abs(out[64, 64] - skin_base[64, 64]).mean())
    assert err_after < err_before * 0.65


def test_face_reshape_v2_landmark_cache_and_shared_hdr_excess() -> None:
    stage = FaceReshapeStage(registry=None)  # type: ignore[arg-type]
    img = np.full((128, 128, 3), (0.6, 0.5, 0.45), dtype=np.float32)
    skin = np.zeros((128, 128), dtype=np.float32)
    skin[24:104, 32:96] = 1.0
    excess = np.zeros((128, 128, 3), dtype=np.float32)
    excess[40:80, 40:80] = 0.5

    rec = EditRecipe(faceReshape=FaceReshapeSettings(enabled=True, faceSlim=0.6, jawline=0.5))
    ctx = PipelineContext(image_hash="face_hash_42", masks={"skin": skin})
    out = stage.run(img, rec, ctx)
    assert out.shape == img.shape
    assert "face_reshape_warp" in ctx.metadata
    assert ("face_hash_42", 128, 128) in stage._landmark_cache

    warped_ex = apply_face_reshape_to_excess(excess, ctx)
    assert warped_ex.shape == excess.shape
    assert float(warped_ex.min()) >= 0.0


def test_lens_blur_v2_depth_cache_hit() -> None:
    stage = LensBlurStage(registry=None)
    img = np.full((128, 128, 3), (0.5, 0.5, 0.5), dtype=np.float32)
    subj = np.zeros((128, 128), dtype=np.float32)
    subj[30:110, 40:90] = 1.0

    rec = EditRecipe(lensBlur=LensBlurSettings(enabled=True, blurAmount=0.5, focusX=0.5, focusY=0.5))
    ctx1 = PipelineContext(image_hash="blur_hash_99", masks={"subject": subj})
    out1 = stage.run(img, rec, ctx1)
    assert out1.shape == img.shape
    assert ("blur_hash_99", 128, 128, "hybrid") in stage._depth_cache

    # Second run with new focus point hits depth cache cleanly
    rec2 = EditRecipe(lensBlur=LensBlurSettings(enabled=True, blurAmount=0.75, focusX=0.2, focusY=0.2))
    ctx2 = PipelineContext(image_hash="blur_hash_99", masks={"subject": subj})
    out2 = stage.run(img, rec2, ctx2)
    assert out2.shape == img.shape
    assert "depth" in ctx2.masks
