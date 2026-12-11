"""Tests for Phase 104 Pro Hybrid Lens Profiles Engine (130+ Built-in, Lensfun XML, Mount-Aware EXIF Auto-Match)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.lens_db_builtin import BUILTIN_LENS_PROFILES
from app.core.lens_profiles import (
    match_lens_profile,
    parse_lensfun_xml,
    resolve_lens_correction_params,
    set_user_lens_profiles_dir,
)
from app.main import create_app


SAMPLE_LENSFUN_XML = """<?xml version="1.0" encoding="utf-8"?>
<lensdatabase version="2">
  <lens>
    <maker>Canon</maker>
    <model>Canon EF 70-200mm f/2.8L IS II USM</model>
    <mount>Canon EF</mount>
    <calibration>
      <distortion model="ptlens" focal="70" a="0.004" b="-0.024" c="-0.008"/>
      <distortion model="ptlens" focal="200" a="-0.006" b="0.036" c="0.010"/>
      <vignetting model="pa" focal="70" aperture="2.8" distance="1000" k1="-0.28" k2="0.05" k3="0.0"/>
      <vignetting model="pa" focal="200" aperture="2.8" distance="1000" k1="-0.34" k2="0.06" k3="0.0"/>
    </calibration>
  </lens>
  <lens>
    <maker>Sony</maker>
    <model>Sony FE 35mm f/1.4 GM</model>
    <mount>Sony E</mount>
    <calibration>
      <distortion model="poly3" focal="35" k1="-0.031"/>
      <vignetting model="pa" focal="35" aperture="1.4" distance="1000" k1="-0.41" k2="0.09" k3="0.0"/>
    </calibration>
  </lens>
</lensdatabase>
"""


def test_builtin_lens_database_has_120_plus_unique_calibrated_lenses() -> None:
    assert len(BUILTIN_LENS_PROFILES) >= 120
    ids = [p["id"] for p in BUILTIN_LENS_PROFILES]
    assert len(ids) == len(set(ids)), "Duplicate built-in lens IDs found"
    makes = {p["make"] for p in BUILTIN_LENS_PROFILES}
    for expected in ("Canon", "Sony", "Nikon", "Fujifilm", "Sigma", "Tamron", "Viltrox", "Leica"):
        assert expected in makes


def test_mount_aware_exif_auto_match_handles_glued_canon_and_other_brands(tmp_path: Path) -> None:
    set_user_lens_profiles_dir(tmp_path / "empty_lens_dir")

    # Glued Canon EF string must match Canon EF 70-200 (NOT RF 70-200!)
    assert match_lens_profile("EF70-200mm f/2.8L IS II USM", "Canon EOS 5D Mark II") == "builtin_canon_ef_70_200_28_ii"
    assert match_lens_profile("RF24-70mm F2.8 L IS USM", "Canon EOS R5") == "builtin_canon_rf_24_70_28"
    assert match_lens_profile("FE 35mm F1.4 GM", "SONY ILCE-7M4") == "builtin_sony_fe_35_14_gm"
    assert match_lens_profile("NIKKOR Z 85mm f/1.2 S", "NIKON Z 8") == "builtin_nikon_z_85_12"
    assert match_lens_profile("28-75mm F/2.8 Di III VXD G2", "SONY ILCE-7M4") == "builtin_tamron_28_75_28_g2"


def test_lensfun_xml_parser_and_focal_length_interpolation(tmp_path: Path) -> None:
    lens_dir = tmp_path / "lens_profiles"
    lens_dir.mkdir(parents=True, exist_ok=True)
    xml_path = lens_dir / "custom_lensfun.xml"
    xml_path.write_text(SAMPLE_LENSFUN_XML, encoding="utf-8")

    parsed = parse_lensfun_xml(xml_path)
    assert len(parsed) == 2
    assert parsed[0]["source"] == "lensfun"

    set_user_lens_profiles_dir(lens_dir)
    ef_id = parsed[0]["id"]
    p_wide = resolve_lens_correction_params(ef_id, focal_length=70.0, aperture=2.8)
    p_mid = resolve_lens_correction_params(ef_id, focal_length=135.0, aperture=2.8)
    p_tele = resolve_lens_correction_params(ef_id, focal_length=200.0, aperture=2.8)

    assert p_wide["source"] == "lensfun"
    assert p_wide["k1"] < p_mid["k1"] < p_tele["k1"]
    assert p_wide["v1"] < 0


def test_multi_file_lens_profile_import_api(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    res = client.post(
        "/api/lens-profiles/import",
        files=[
            ("files", ("my_lensfun.xml", SAMPLE_LENSFUN_XML.encode("utf-8"), "application/xml")),
            ("files", ("invalid.txt", b"hello", "text/plain")),
        ],
    )
    assert res.status_code == 200
    body = res.json()
    assert body["count"] == 2
    assert len(body["skipped"]) == 1


def test_lens_profile_auto_crops_black_edges_on_pincushion_correction(tmp_path: Path) -> None:
    import numpy as np
    from app.core.recipe import EditRecipe
    from app.pipeline.base import PipelineContext
    from app.pipeline.geometry import GeometryStage

    set_user_lens_profiles_dir(tmp_path / "empty_lens_dir")
    # Solid bright test image (0.6 across all RGB channels)
    img = np.full((240, 360, 3), 0.6, dtype=np.float32)
    recipe = EditRecipe.model_validate(
        {
            "lensTransform": {
                "profileEnabled": True,
                "profileId": "builtin_canon_ef_70_200_28_ii",
                "profileDistortion": 150,
            }
        }
    )
    ctx = PipelineContext(
        image_hash="test_autocrop",
        metadata={
            "lens_model": "EF70-200mm f/2.8L IS II USM",
            "camera_model": "Canon EOS 5D Mark II",
            "focal_length": 200.0,
            "aperture": 2.8,
        },
    )
    out = GeometryStage().run(img, recipe, ctx)
    # Corners & edges must NOT have black border pixels (< 0.1)
    assert float(out[0, 0, 0]) > 0.5
    assert float(out[0, -1, 0]) > 0.5
    assert float(out[-1, 0, 0]) > 0.5
    assert float(out[-1, -1, 0]) > 0.5
    assert float(out[0, out.shape[1] // 2, 0]) > 0.5

