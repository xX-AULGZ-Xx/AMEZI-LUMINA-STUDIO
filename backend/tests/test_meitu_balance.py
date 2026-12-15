from __future__ import annotations

import numpy as np

from app.core.recipe import (
    BodyReshapeSettings,
    EditRecipe,
    FaceReshapeSettings,
    MakeupSettings,
    RetouchSettings,
)
from app.pipeline.base import PipelineContext
from app.pipeline.body_reshape import BodyReshapeStage
from app.pipeline.face_reshape import FaceReshapeStage
from app.pipeline.makeup import MakeupStage
from app.pipeline.meitu_balance import (
    get_portrait_master_strength,
    meitu_curve,
    meitu_signed_curve,
)
from app.pipeline.skin_retouch import SkinRetouchStage


def test_meitu_curve_monotonicity_and_midrange_attenuation() -> None:
    assert meitu_curve(0.0) == 0.0
    assert abs(meitu_curve(1.0, max_scale=0.78) - 0.78) < 1e-6
    mid = meitu_curve(0.5, power=1.35, max_scale=1.0)
    # 0.5^1.35 ~= 0.392 -> gentler, finer control in 0-60% range than linear 0.5
    assert 0.35 < mid < 0.43
    vals = [meitu_curve(x / 10.0) for x in range(11)]
    assert all(vals[i] < vals[i + 1] for i in range(10))
    # Signed curve symmetry
    assert abs(meitu_signed_curve(-0.5, max_scale=0.15) + meitu_signed_curve(0.5, max_scale=0.15)) < 1e-6


def test_legacy_recipe_backward_compatibility() -> None:
    # Legacy JSON without masterStrength / beautyPreset / skinWhiten / skinRosy
    legacy = EditRecipe.model_validate({"retouch": {"enabled": True, "skinSmooth": 0.5}})
    assert legacy.retouch.masterStrength == 1.0
    assert legacy.retouch.beautyPreset == "custom"
    assert legacy.retouch.skinWhiten == 0.0
    assert legacy.retouch.skinRosy == 0.0
    assert get_portrait_master_strength(legacy) == 1.0


def test_master_strength_zero_is_exact_noop() -> None:
    rng = np.random.default_rng(7)
    img = rng.uniform(0.2, 0.8, size=(128, 128, 3)).astype(np.float32)
    mask_full = np.ones((128, 128), dtype=np.float32)

    recipe = EditRecipe(
        retouch=RetouchSettings(
            enabled=True,
            masterStrength=0.0,
            skinSmooth=0.9,
            skinWhiten=0.8,
            skinRosy=0.7,
            blemishRemoval=0.8,
        ),
        faceReshape=FaceReshapeSettings(enabled=True, faceSlim=0.8, eyeEnlarge=0.7, noseSlim=0.6),
        bodyReshape=BodyReshapeSettings(enabled=True, slimWaist=0.8, heightStretch=0.5),
        makeup=MakeupSettings(enabled=True, lipAmount=0.8, blushAmount=0.7, eyeshadowAmount=0.6),
    )
    ctx = PipelineContext(masks={"skin": mask_full, "subject": mask_full, "lips": mask_full, "eyes": mask_full})

    assert np.array_equal(SkinRetouchStage().run(img, recipe, ctx), img)
    assert np.array_equal(FaceReshapeStage(registry=None).run(img, recipe, ctx), img)  # type: ignore[arg-type]
    assert np.array_equal(BodyReshapeStage(registry=None).run(img, recipe, ctx), img)  # type: ignore[arg-type]
    assert np.array_equal(MakeupStage().run(img, recipe, ctx), img)


def test_skin_whiten_and_rosy_respect_feature_masks_and_highlight_guard() -> None:
    h, w = 128, 128
    # Warm midtone skin patch + bright specular highlight strip + eye region
    img = np.full((h, w, 3), (0.62, 0.48, 0.38), dtype=np.float32)
    # Bright specular highlight (L* ~ 97) in top-left of skin — must NOT clip to 1.0!
    img[16:32, 16:32] = (0.96, 0.95, 0.94)

    skin_mask = np.zeros((h, w), dtype=np.float32)
    skin_mask[10:118, 10:118] = 1.0
    eyes_mask = np.zeros((h, w), dtype=np.float32)
    eyes_mask[50:70, 50:70] = 1.0

    recipe = EditRecipe(
        retouch=RetouchSettings(
            enabled=True,
            masterStrength=1.0,
            skinSmooth=0.0,
            evenSkinTone=0.0,
            blemishRemoval=0.0,
            darkCircleRemoval=0.0,
            eyeBrighten=0.0,
            teethWhiten=0.0,
            skinWhiten=0.75,
            skinRosy=0.65,
        )
    )
    ctx = PipelineContext(masks={"skin": skin_mask, "eyes": eyes_mask})
    out = SkinRetouchStage().run(img, recipe, ctx)

    # 1. Background outside skin mask untouched
    assert np.allclose(out[0:8, 0:8], img[0:8, 0:8], atol=1e-4)
    # 2. Eyes strictly protected from skinWhiten/skinRosy
    assert np.allclose(out[52:68, 52:68], img[52:68, 52:68], atol=1e-4)
    # 3. Midtone skin became brighter and rosier (higher R and higher mean luma)
    assert float(out[90, 90].mean()) > float(img[90, 90].mean()) + 0.02
    assert float(out[90, 90, 0] - out[90, 90, 1]) > float(img[90, 90, 0] - img[90, 90, 1])
    # 4. Highlight region protected (did not blow out to 1.0)
    assert float(out[24, 24].max()) < 0.99


def test_teeth_whiten_reduces_yellow_cast_cleanly() -> None:
    img = np.full((64, 64, 3), (0.76, 0.72, 0.56), dtype=np.float32)  # warm/yellowish teeth
    teeth = np.ones((64, 64), dtype=np.float32)
    recipe = EditRecipe(
        retouch=RetouchSettings(
            enabled=True,
            skinSmooth=0.0,
            evenSkinTone=0.0,
            blemishRemoval=0.0,
            darkCircleRemoval=0.0,
            eyeBrighten=0.0,
            teethWhiten=0.80,
        )
    )
    out = SkinRetouchStage().run(img, recipe, PipelineContext(masks={"teeth": teeth}))
    # Blue channel should lift relative to red/green (reducing yellow cast) and overall brightness should rise
    orig_yellow = float(img[32, 32, 0] - img[32, 32, 2])
    new_yellow = float(out[32, 32, 0] - out[32, 32, 2])
    assert new_yellow < orig_yellow - 0.02
    assert float(out[32, 32].mean()) > float(img[32, 32].mean())
