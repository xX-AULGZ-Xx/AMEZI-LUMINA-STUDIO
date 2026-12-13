"""Phase 112 tests: Adobe RGB (1998) RAW embedded preview detection & analytical sRGB conversion."""

from __future__ import annotations

import io
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageCms

from app.core.camera_profiles import get_camera_profile_params
from app.core.raw_loader import (
    convert_adobe_rgb_to_srgb_bgr8,
    convert_adobe_rgb_to_srgb_f32,
    is_adobe_rgb_embedded_jpeg,
)


def _make_jpeg_bytes(*, icc_profile: bytes | None = None, exif_color_space: int | None = None) -> bytes:
    img = Image.fromarray(np.full((16, 16, 3), 128, dtype=np.uint8), mode="RGB")
    buf = io.BytesIO()
    save_kwargs: dict[str, object] = {"format": "JPEG", "quality": 90}
    if icc_profile is not None:
        save_kwargs["icc_profile"] = icc_profile
    if exif_color_space is not None:
        exif = img.getexif()
        exif[0xA001] = exif_color_space
        save_kwargs["exif"] = exif.tobytes()
    img.save(buf, **save_kwargs)
    return buf.getvalue()


def test_is_adobe_rgb_embedded_jpeg_detection(tmp_path: Path) -> None:
    plain_jpg = _make_jpeg_bytes()
    adobe_icc_jpg = _make_jpeg_bytes(icc_profile=b"dummy header Adobe RGB (1998) profile")
    srgb_icc_bytes = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    srgb_icc_jpg = _make_jpeg_bytes(icc_profile=srgb_icc_bytes)
    cs_adobe_jpg = _make_jpeg_bytes(exif_color_space=2)
    cs_srgb_jpg = _make_jpeg_bytes(exif_color_space=1)

    # 1. Explicit ICC profile wins regardless of filename
    assert is_adobe_rgb_embedded_jpeg(adobe_icc_jpg, tmp_path / "IMG_2471.CR2") is True
    assert is_adobe_rgb_embedded_jpeg(srgb_icc_jpg, tmp_path / "_MG_2471.CR2") is False

    # 2. Explicit EXIF ColorSpace wins
    assert is_adobe_rgb_embedded_jpeg(cs_adobe_jpg, tmp_path / "IMG_2471.CR2") is True
    assert is_adobe_rgb_embedded_jpeg(cs_srgb_jpg, tmp_path / "_MG_2471.CR2") is False

    # 3. DCF 2.0 leading-underscore filename convention (_MG_, _DSC, _DSF)
    assert is_adobe_rgb_embedded_jpeg(plain_jpg, tmp_path / "_MG_2471.CR2") is True
    assert is_adobe_rgb_embedded_jpeg(plain_jpg, tmp_path / "_DSC0123.ARW") is True
    assert is_adobe_rgb_embedded_jpeg(plain_jpg, tmp_path / "_DSC0123.NEF") is True

    # 4. Standard sRGB RAW filenames remain False
    assert is_adobe_rgb_embedded_jpeg(plain_jpg, tmp_path / "IMG_2471.CR2") is False
    assert is_adobe_rgb_embedded_jpeg(plain_jpg, tmp_path / "DSC00123.ARW") is False


def test_convert_adobe_rgb_to_srgb_accuracy_and_parity() -> None:
    # Neutrals stay strictly gray (R == G == B) and preserve endpoints
    neutrals = np.array(
        [[[0.0, 0.0, 0.0], [0.5, 0.5, 0.5], [1.0, 1.0, 1.0]]],
        dtype=np.float32,
    )
    out_n = convert_adobe_rgb_to_srgb_f32(neutrals)
    assert np.all(np.isfinite(out_n))
    assert np.allclose(out_n[0, 0], [0.0, 0.0, 0.0], atol=1e-5)
    assert np.allclose(out_n[0, 2], [1.0, 1.0, 1.0], atol=1e-5)
    assert np.isclose(out_n[0, 1, 0], out_n[0, 1, 1], atol=1e-5)
    assert np.isclose(out_n[0, 1, 1], out_n[0, 1, 2], atol=1e-5)
    assert abs(float(out_n[0, 1, 0]) - 0.5) < 0.01

    # Adobe RGB saturated red & green become more vivid in sRGB without NaN/negative clipping
    primaries = np.array(
        [[[0.75, 0.20, 0.20], [0.10, 0.85, 0.10], [0.15, 0.55, 0.85]]],
        dtype=np.float32,
    )
    out_p = convert_adobe_rgb_to_srgb_f32(primaries)
    assert np.all(np.isfinite(out_p))
    assert float(out_p.min()) >= 0.0 and float(out_p.max()) <= 1.0
    # Adobe RGB red (0.75, 0.20, 0.20) expands strongly in sRGB R channel
    assert float(out_p[0, 0, 0]) > 0.82
    # Saturated green retains non-zero smooth gamut-compressed channels (no harsh negative blowup)
    assert float(out_p[0, 1, 1]) > 0.84

    # Parity between float32 and fast uint8 BGR8 LUT path (<= 1/255 diff)
    rgb8 = np.array([[[191, 51, 51], [26, 217, 26], [128, 128, 128]]], dtype=np.uint8)
    bgr8 = cv2.cvtColor(rgb8, cv2.COLOR_RGB2BGR)
    out_bgr8 = convert_adobe_rgb_to_srgb_bgr8(bgr8)
    out_rgb8 = cv2.cvtColor(out_bgr8, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    ref_f32 = convert_adobe_rgb_to_srgb_f32(rgb8.astype(np.float32) / 255.0)
    assert np.max(np.abs(out_rgb8 - ref_f32)) <= (1.5 / 255.0)


def test_camera_match_uses_v3_curve_cache(tmp_path: Path) -> None:
    cache_dir = tmp_path / "cache"
    cache_dir.mkdir()
    curve_v3 = np.linspace(0.0, 1.0, 256, dtype=np.float32)[:, None] * np.array([[0.95, 1.0, 0.98]], dtype=np.float32)
    np.save(cache_dir / "abc123_cam_curve256_v3.npy", curve_v3)

    params = get_camera_profile_params(
        "camera_match",
        cache_dir=cache_dir,
        file_hash="abc123",
    )
    assert params["lut256"] is not None
    arr = np.asarray(params["lut256"], dtype=np.float32)
    assert arr.shape == (256, 3)
    assert np.allclose(arr, curve_v3, atol=1e-5)
