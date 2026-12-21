"""Phase 144: Automated tests for PC 16-bit Engine v2.0 — ICC Profiles, TIFF16 Deflate+Predictor2,
PNG16 + iCCP/pHYs/eXIf, ProPhoto RGB float32 transforms, and Smart RAM Auto-Scale."""

from __future__ import annotations

import io
import struct
import zlib

import cv2
import numpy as np
from PIL import Image, ImageCms

from app.core.export_16bit import encode_png16_bytes, encode_tiff16_bytes
from app.core.icc_profiles import (
    convert_srgb_to_export_space_f32,
    get_icc_profile_bytes,
)
from app.core.raw_loader import _get_proxy16_ram_limit


def test_icc_profiles_valid_in_littlecms() -> None:
    expected = {
        "sRGB": "srgb",
        "DisplayP3": "display p3",
        "AdobeRGB": "adobe rgb",
        "ProPhotoRGB": "prophoto",
    }
    for cs, needle in expected.items():
        raw = get_icc_profile_bytes(cs)
        assert isinstance(raw, bytes) and len(raw) > 200
        prof = ImageCms.ImageCmsProfile(io.BytesIO(raw))
        desc = ImageCms.getProfileDescription(prof).lower()
        assert needle in desc, f"Expected '{needle}' in profile description '{desc}'"


def test_prophoto_and_p3_float32_transforms_preserve_neutrals() -> None:
    # Neutral gray ramp [0..1] must stay strictly neutral (R==G==B) in every target color space!
    ramp = np.linspace(0.0, 1.0, 64, dtype=np.float32)
    gray_srgb = np.stack([ramp, ramp, ramp], axis=-1)[None, :, :]  # 1x64x3
    for cs in ("sRGB", "DisplayP3", "AdobeRGB", "ProPhotoRGB"):
        out = convert_srgb_to_export_space_f32(gray_srgb, cs)
        assert out.dtype == np.float32
        assert out.shape == gray_srgb.shape
        assert float(np.max(np.abs(out[..., 0] - out[..., 1]))) < 1e-4
        assert float(np.max(np.abs(out[..., 1] - out[..., 2]))) < 1e-4
        assert float(out[0, 0, 0]) == 0.0
        assert abs(float(out[0, -1, 0]) - 1.0) < 1e-4


def test_tiff16_deflate_predictor2_bit_exact_with_icc_and_dpi() -> None:
    h, w = 96, 128
    xs = np.linspace(0, 65535, w, dtype=np.uint16)[None, :]
    ys = np.linspace(0, 65535, h, dtype=np.uint16)[:, None]
    r = np.broadcast_to(xs, (h, w))
    g = np.broadcast_to(ys, (h, w))
    b = ((r.astype(np.uint32) + g.astype(np.uint32)) // 2).astype(np.uint16)
    rgb_u16 = np.stack([r, g, b], axis=-1)

    icc = get_icc_profile_bytes("ProPhotoRGB")
    tiff_bytes = encode_tiff16_bytes(
        rgb_u16,
        dpi=300,
        icc_profile=icc,
        copyright_text="AMEZI Studio",
        compress=True,
    )
    # Must compress significantly smaller than raw uncompressed 16-bit (h*w*6)
    assert len(tiff_bytes) < h * w * 6

    # Verify bit-exact 16-bit decode via OpenCV
    buf = np.frombuffer(tiff_bytes, dtype=np.uint8)
    decoded_bgr = cv2.imdecode(buf, cv2.IMREAD_UNCHANGED)
    assert decoded_bgr is not None
    assert decoded_bgr.dtype == np.uint16
    assert decoded_bgr.shape == (h, w, 3)
    decoded_rgb = cv2.cvtColor(decoded_bgr, cv2.COLOR_BGR2RGB)
    assert np.array_equal(decoded_rgb, rgb_u16), "TIFF16 Deflate+Predictor2 must be 100% bit-exact!"

    # Verify ICC tag (34675) and DPI via Pillow TiffImagePlugin
    with Image.open(io.BytesIO(tiff_bytes)) as pil_im:
        assert pil_im.info.get("icc_profile") == icc
        dpi = pil_im.info.get("dpi")
        assert dpi is not None and round(dpi[0]) == 300 and round(dpi[1]) == 300


def test_png16_bit_exact_with_iccp_phys_and_exif() -> None:
    h, w = 64, 96
    rng = np.random.default_rng(144)
    rgb_u16 = rng.integers(0, 65536, size=(h, w, 3), dtype=np.uint16)

    icc = get_icc_profile_bytes("DisplayP3")
    fake_exif = b"Exif\x00\x00II*\x00\x08\x00\x00\x00\x00\x00\x00\x00"
    png_bytes = encode_png16_bytes(
        rgb_u16,
        dpi=300,
        icc_profile=icc,
        icc_name="DisplayP3",
        exif_bytes=fake_exif,
    )
    assert png_bytes.startswith(b"\x89PNG\r\n\x1a\n")

    # Verify bit-exact 16-bit RGB decode via OpenCV
    buf = np.frombuffer(png_bytes, dtype=np.uint8)
    decoded_bgr = cv2.imdecode(buf, cv2.IMREAD_UNCHANGED)
    assert decoded_bgr is not None
    assert decoded_bgr.dtype == np.uint16
    assert decoded_bgr.shape == (h, w, 3)
    decoded_rgb = cv2.cvtColor(decoded_bgr, cv2.COLOR_BGR2RGB)
    assert np.array_equal(decoded_rgb, rgb_u16), "PNG16 must be 100% bit-exact!"

    # Parse PNG chunks to confirm iCCP, pHYs, and eXIf are present and valid
    chunks: dict[bytes, bytes] = {}
    pos = 8
    while pos < len(png_bytes):
        length = struct.unpack(">I", png_bytes[pos : pos + 4])[0]
        ctype = png_bytes[pos + 4 : pos + 8]
        cdata = png_bytes[pos + 8 : pos + 8 + length]
        chunks[ctype] = cdata
        pos += 12 + length

    assert b"iCCP" in chunks
    sep = chunks[b"iCCP"].index(b"\x00")
    embedded_icc = zlib.decompress(chunks[b"iCCP"][sep + 2 :])
    assert embedded_icc == icc
    assert b"pHYs" in chunks
    ppm_x, ppm_y, unit = struct.unpack(">IIB", chunks[b"pHYs"])
    assert unit == 1 and abs(ppm_x - round(300 / 0.0254)) <= 1 and ppm_x == ppm_y
    assert b"eXIf" in chunks


def test_smart_ram_autoscale_limit() -> None:
    lim = _get_proxy16_ram_limit()
    assert lim in (4, 8, 14)


def test_mobile_demosaic_amz2_float16_packet() -> None:
    import json
    from fastapi.testclient import TestClient
    from app.main import create_app

    app = create_app()
    client = TestClient(app)

    # Create a tiny test PNG image to verify AMZ2 binary packet structure (meta + preview JPEG + zlib RGB16F)
    im = Image.fromarray(np.full((48, 64, 3), (180, 120, 60), dtype=np.uint8), mode="RGB")
    buf = io.BytesIO()
    im.save(buf, format="PNG")
    buf.seek(0)

    res = client.post(
        "/api/mobile/demosaic-raw",
        files={"file": ("test.png", buf.getvalue(), "image/png")},
        data={"max_edge": "1200", "output_format": "float16"},
    )
    assert res.status_code == 200
    assert res.headers.get("x-amezi-raw-format") == "amz2_rgb16f"
    raw = res.content
    assert raw[:4] == b"AMZ2"
    meta_len = struct.unpack("<I", raw[4:8])[0]
    meta = json.loads(raw[8 : 8 + meta_len].decode("utf-8"))
    assert meta["width"] == 64 and meta["height"] == 48 and meta["channels"] == 3
    assert meta["compressed"] == "zlib"
    prev_start = 8 + meta_len
    prev_end = prev_start + meta["previewJpegLen"]
    with Image.open(io.BytesIO(raw[prev_start:prev_end])) as prev_im:
        assert prev_im.size == (64, 48)
    inflated = zlib.decompress(raw[prev_end:])
    arr = np.frombuffer(inflated, dtype=np.float16).reshape(48, 64, 3)
    assert arr.shape == (48, 64, 3)
    assert abs(float(arr[24, 32, 0]) - 180.0 / 255.0) < 0.02
