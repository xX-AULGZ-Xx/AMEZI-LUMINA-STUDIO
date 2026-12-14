"""Phase 125: Capture One-Grade Sensor-Deterministic RAW Engine v6 & Base Characteristics tests."""

from __future__ import annotations

import numpy as np

from app.core.camera_profiles import (
    PRO_STANDARD_MATRICES,
    get_camera_profile_params,
    list_profiles_for_camera,
)
from app.core.raw_loader import LINEAR16_CACHE_VER, _classify_cache_file
from app.core.recipe import BasicSettings, EditRecipe, RawSettings
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage


def test_linear16_cache_upgraded_to_v6_and_v5_is_stale() -> None:
    assert LINEAR16_CACHE_VER == "v6"
    assert _classify_cache_file("abc_linear16_v5.npy", {"abc"}, set()) == "staleOrphan"
    assert _classify_cache_file("abc_linear16_v5_2048.npy", {"abc"}, set()) == "staleOrphan"
    assert _classify_cache_file("abc_linear16_v6.npy", {"abc"}, set()) == "raw16"


def test_pro_standard_brand_matrices_neutral_preserving_and_distinct() -> None:
    for brand, mat in PRO_STANDARD_MATRICES.items():
        arr = np.array(mat, dtype=np.float32)
        assert arr.shape == (3, 3)
        # Every row sum must equal 1.000 so neutral grays/whites stay 100% cast-free
        assert np.allclose(arr.sum(axis=1), [1.0, 1.0, 1.0], atol=1e-4), f"{brand} row sum != 1"

    canon_params = get_camera_profile_params("pro_standard", camera_model="Canon EOS 5D Mark II")
    sony_params = get_camera_profile_params("pro_standard", camera_model="SONY ILCE-7M4")
    assert canon_params["matrix"] == PRO_STANDARD_MATRICES["Canon"]
    assert sony_params["matrix"] == PRO_STANDARD_MATRICES["Sony"]
    assert canon_params["matrix"] != sony_params["matrix"]

    listed = list_profiles_for_camera("Canon EOS R5")["profiles"]
    assert listed[0]["id"] == "pro_standard"
    assert "Canon" in listed[0]["name"]


def test_capture_one_base_curves_behavior_and_neutrality() -> None:
    # Linear grey ramp: shadow 0.03, midtone 0.18, highlight 0.72
    img = np.array([[[0.03, 0.03, 0.03], [0.18, 0.18, 0.18], [0.72, 0.72, 0.72]]], dtype=np.float32)
    stage = ColorToneStage()
    ctx = PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False, "camera_model": "Canon EOS R5"})

    def _run(bc: str, prof: str = "pro_standard") -> np.ndarray:
        rec = EditRecipe(
            basic=BasicSettings(),
            raw=RawSettings(profile=prof, baseCurve=bc, profileAmount=1.0),  # type: ignore[arg-type]
        )
        return stage.run(img.copy(), rec, ctx)[0]

    out_lin = _run("linear")
    out_std = _run("film_standard")
    out_hc = _run("film_high_contrast")
    out_ex = _run("film_extra_shadow")

    # Neutral grays stay strictly neutral across all 4 base curves
    for out in (out_lin, out_std, out_hc, out_ex):
        assert np.allclose(out[:, 0], out[:, 1], atol=1e-4)
        assert np.allclose(out[:, 1], out[:, 2], atol=1e-4)
        # Monotonic shadow < midtone < highlight
        assert float(out[0, 0]) < float(out[1, 0]) < float(out[2, 0])

    # Film Standard lifts 18% middle grey compared to flat Linear Response
    assert float(out_std[1, 0]) > float(out_lin[1, 0]) + 0.02
    # Film Extra Shadow opens shadows significantly brighter than Film Standard
    assert float(out_ex[0, 0]) > float(out_std[0, 0]) + 0.04
    # Film High Contrast has stronger contrast span (highlight - shadow) than Film Standard
    assert float(out_hc[2, 0] - out_hc[0, 0]) > float(out_std[2, 0] - out_std[0, 0]) + 0.02

    # Camera Match bypasses Base Curve so curves are never double-stacked
    out_cm_std = _run("film_standard", prof="camera_match")
    out_cm_lin = _run("linear", prof="camera_match")
    assert np.allclose(out_cm_std, out_cm_lin, atol=1e-5)
