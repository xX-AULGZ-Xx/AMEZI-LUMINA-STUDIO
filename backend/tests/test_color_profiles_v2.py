"""Phase 119: Pro Color Profile Engine v2 tests (.dcp parser + 17^3 bake, .icc/.icm LittleCMS bake, new built-in profiles, StudioSettings defaults)."""

from __future__ import annotations

import struct
from pathlib import Path

import numpy as np
from PIL import ImageCms

from app.core.camera_profiles import (
    apply_camera_profile,
    bake_dcp_profile_lut17,
    bake_icc_profile_lut17,
    fit_camera_match_curve256,
    get_camera_profile_params,
    list_profiles_for_camera,
    parse_dcp_metadata,
)
from app.core.studio_settings import (
    StudioSettings,
    load_studio_settings,
    merge_and_save_studio_settings,
)


def _write_synthetic_dcp(path: Path, profile_name: str = "Test Studio DCP") -> None:
    """Create a valid minimal little-endian TIFF/DNG .dcp with ProfileName, ToneCurve, and HueSatMap."""
    # Tags:
    # 50936 (0xC6F8): ProfileName (ASCII, type=2)
    # 50937 (0xC6F9): ProfileHueSatMapDims (LONG, type=4, count=3) -> [6, 2, 1]
    # 50938 (0xC6FA): ProfileHueSatMapData1 (FLOAT, type=11, count=6*2*1*3 = 36)
    # 50940 (0xC6FC): ProfileToneCurve (FLOAT, type=11, count=6) -> [(0,0), (0.5, 0.62), (1,1)]
    name_bytes = profile_name.encode("ascii") + b"\x00"
    dims_bytes = struct.pack("<3I", 6, 2, 1)

    # HueSatMap: slight +12 deg hue shift and 1.15x saturation boost across all bins
    hs_vals: list[float] = []
    for _ in range(6 * 2 * 1):
        hs_vals.extend([12.0, 1.15, 1.0])
    hs_bytes = struct.pack(f"<{len(hs_vals)}f", *hs_vals)

    tc_vals = [0.0, 0.0, 0.5, 0.62, 1.0, 1.0]
    tc_bytes = struct.pack(f"<{len(tc_vals)}f", *tc_vals)

    # Header (8 bytes) + IFD count (2) + 4 entries * 12 (48) + next IFD (4) = 62 bytes
    data_offset = 64
    entries: list[tuple[int, int, int, bytes]] = [
        (50936, 2, len(name_bytes), name_bytes),
        (50937, 4, 3, dims_bytes),
        (50938, 11, len(hs_vals), hs_bytes),
        (50940, 11, len(tc_vals), tc_bytes),
    ]

    ifd_bytes = bytearray(struct.pack("<H", len(entries)))
    payload = bytearray()
    cur_off = data_offset
    for tag, typ, cnt, raw in entries:
        if len(raw) <= 4:
            padded = raw.ljust(4, b"\x00")
            ifd_bytes += struct.pack("<HHI", tag, typ, cnt) + padded
        else:
            ifd_bytes += struct.pack("<HHII", tag, typ, cnt, cur_off)
            payload += raw
            # pad to 4-byte boundary
            pad = (-len(raw)) % 4
            payload += b"\x00" * pad
            cur_off += len(raw) + pad
    ifd_bytes += struct.pack("<I", 0)  # next IFD = 0

    header = b"II" + struct.pack("<HI", 42, 8)
    blob = bytearray(header + ifd_bytes)
    assert len(blob) <= data_offset
    blob += b"\x00" * (data_offset - len(blob))
    blob += payload
    path.write_bytes(bytes(blob))


def test_parse_and_bake_synthetic_dcp(tmp_path: Path) -> None:
    dcp_path = tmp_path / "studio_test.dcp"
    _write_synthetic_dcp(dcp_path, "AMEZI Test DCP")

    meta = parse_dcp_metadata(dcp_path)
    assert meta["name"] == "AMEZI Test DCP"
    assert list(meta["hueSatDims"]) == [6, 2, 1]
    assert meta["toneCurve"] is not None
    assert len(meta["toneCurve"]) == 3

    bake_dcp_profile_lut17.cache_clear()
    lut = bake_dcp_profile_lut17(str(dcp_path.resolve()))
    assert lut is not None
    assert lut.shape == (17, 17, 17, 3)
    assert lut.dtype == np.float32

    # Mid-grey (0.5, 0.5, 0.5) should be lifted by ToneCurve (0.5 -> ~0.62)
    mid = lut[8, 8, 8]
    assert np.all(mid > 0.58) and np.all(mid < 0.66), f"Unexpected mid-grey LUT value: {mid}"

    # Apply via unified get_camera_profile_params + apply_camera_profile
    params = get_camera_profile_params(f"dcp:{dcp_path.resolve()}")
    assert params["lut3d"] is not None
    assert params["lut3dSize"] == 17
    assert len(params["lut3d"]) == 17 * 17 * 17 * 3

    img = np.full((8, 8, 3), 0.5, dtype=np.float32)
    out = apply_camera_profile(img, f"dcp:{dcp_path.resolve()}", amount=1.0)
    assert out.mean() > 0.58


def test_bake_synthetic_icc_srgb_preserves_neutrals(tmp_path: Path) -> None:
    icc_path = tmp_path / "srgb_test.icc"
    srgb_prof = ImageCms.createProfile("sRGB")
    icc_bytes = ImageCms.ImageCmsProfile(srgb_prof).tobytes()
    icc_path.write_bytes(icc_bytes)

    bake_icc_profile_lut17.cache_clear()
    lut = bake_icc_profile_lut17(str(icc_path.resolve()))
    assert lut is not None
    assert lut.shape == (17, 17, 17, 3)

    # sRGB -> sRGB should preserve black, mid-grey, and white accurately
    assert np.allclose(lut[0, 0, 0], [0.0, 0.0, 0.0], atol=0.02)
    assert np.allclose(lut[8, 8, 8], [0.5, 0.5, 0.5], atol=0.02)
    assert np.allclose(lut[16, 16, 16], [1.0, 1.0, 1.0], atol=0.02)

    params = get_camera_profile_params(f"icc:{icc_path.resolve()}")
    assert params["lut3d"] is not None
    assert len(params["lut3d"]) == 17 * 17 * 17 * 3


def test_new_builtin_and_brand_profiles_listed_and_valid() -> None:
    canon_res = list_profiles_for_camera("Canon EOS R5")
    canon_ids = {p["id"] for p in canon_res["profiles"]}
    assert "canon_r_portrait" in canon_ids
    assert "capture_one_film" in canon_ids
    assert "capture_one_high_contrast" in canon_ids
    assert "capture_one_extra_shadow" in canon_ids
    assert "capture_one_linear" in canon_ids
    assert "film_portra_400" in canon_ids
    assert "film_gold_200" in canon_ids
    assert "film_cinestill_800t" in canon_ids
    assert "film_leica_mono" in canon_ids

    fuji_res = list_profiles_for_camera("FUJIFILM X-T5")
    fuji_ids = {p["id"] for p in fuji_res["profiles"]}
    assert "fuji_classic_neg" in fuji_ids
    assert "fuji_velvia" in fuji_ids
    assert "fuji_acros" in fuji_ids

    sony_res = list_profiles_for_camera("SONY ILCE-7M4")
    assert "sony_scinetone" in {p["id"] for p in sony_res["profiles"]}

    nikon_res = list_profiles_for_camera("NIKON Z 6_2")
    assert "nikon_rich_portrait" in {p["id"] for p in nikon_res["profiles"]}

    # Leica Mono & Fuji Acros should desaturate colorful input to neutral grey
    color_img = np.array([[[0.8, 0.2, 0.3]]], dtype=np.float32)
    mono_out = apply_camera_profile(color_img, "film_leica_mono", amount=1.0)
    assert np.allclose(mono_out[0, 0, 0], mono_out[0, 0, 1], atol=1e-3)
    assert np.allclose(mono_out[0, 0, 1], mono_out[0, 0, 2], atol=1e-3)


def test_studio_settings_default_profile_persistence(tmp_path: Path) -> None:
    settings_path = tmp_path / "settings.json"
    default_st = StudioSettings()
    assert default_st.defaultRawProfile == "pro_standard"
    assert default_st.defaultRawBaseCurve == "film_standard"
    assert default_st.cameraDefaultProfiles == {}

    saved = merge_and_save_studio_settings(
        settings_path,
        {
            "defaultRawProfile": "capture_one_film",
            "cameraDefaultProfiles": {
                "Canon EOS R5": "canon_r_portrait",
                "SONY ILCE-7M4": "sony_scinetone",
            },
        },
    )
    assert saved.defaultRawProfile == "capture_one_film"
    assert saved.cameraDefaultProfiles["Canon EOS R5"] == "canon_r_portrait"

    reloaded = load_studio_settings(settings_path)
    assert reloaded.defaultRawProfile == "capture_one_film"
    assert reloaded.cameraDefaultProfiles["SONY ILCE-7M4"] == "sony_scinetone"


def test_camera_match_v4_prevents_green_cast_in_dark_red_lantern_scene() -> None:
    # Simulate a dark night scene (70% dark background, 20% bright red lanterns, 10% neutral skin/white dress)
    src = np.full((128, 128, 3), 0.02, dtype=np.float32)
    src[:40, :80] = [0.72, 0.14, 0.06]  # Red lanterns
    src[40:70, 40:80] = [0.32, 0.30, 0.29]  # Neutral dress/skin

    # Embedded JPEG has higher contrast & different red/green response on lanterns
    ref = np.full((128, 128, 3), 0.015, dtype=np.float32)
    ref[:40, :80] = [0.68, 0.26, 0.08]  # Lanterns look slightly more orange in camera JPEG
    ref[40:70, 40:80] = [0.35, 0.34, 0.33]  # Neutral dress stays neutral

    lut256 = fit_camera_match_curve256(src, ref)
    assert lut256.shape == (256, 3)

    # Check midtone neutral grey (indices 38..170 -> ~0.15..0.66): Green must NOT diverge into a sickly cast!
    mid = lut256[38:170]
    gm_cast = np.abs(mid[:, 1] - 0.5 * (mid[:, 0] + mid[:, 2]))
    assert float(gm_cast.max()) <= 0.018, f"Excessive green/magenta cast in night Camera Match: {gm_cast.max()}"

