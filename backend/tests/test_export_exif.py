"""Phase 158: Automated tests for complete EXIF preservation in RAW & JPEG exports."""

from __future__ import annotations

import io
from pathlib import Path
from unittest.mock import patch

import numpy as np
from PIL import Image
from PIL.ExifTags import IFD
from PIL.TiffImagePlugin import IFDRational

from app.core.exif_writer import build_export_exif_bytes
from app.core.export_16bit import encode_png16_bytes


class _FakeRatio:
    def __init__(self, num: int, den: int) -> None:
        self.num = num
        self.den = den

    def __str__(self) -> str:
        return f"{self.num}/{self.den}" if self.den != 1 else str(self.num)


class _FakeTag:
    def __init__(self, values: list, text: str | None = None) -> None:
        self.values = values
        self._text = text if text is not None else " ".join(str(v) for v in values)

    def __str__(self) -> str:
        return self._text


def _make_sample_jpeg(path: Path) -> None:
    exif = Image.Exif()
    exif[0x010F] = "Canon"
    exif[0x0110] = "Canon EOS 5D Mark II"
    exif[0x0112] = 6  # Rotated 90 CW — exporter MUST normalize to 1!
    exif[IFD.Exif] = {
        0x8827: 400,  # ISO
        0x829D: IFDRational(28, 10),  # f/2.8
        0x920A: IFDRational(50, 1),  # 50mm
        0xA434: "EF50mm f/1.4 USM",
        0x9003: "2026:12:25 14:30:00",
    }
    img = Image.new("RGB", (32, 24), (128, 110, 95))
    img.save(path, format="JPEG", exif=exif.tobytes())


def test_jpeg_all_mode_preserves_subifd_and_forces_orientation_1(tmp_path: Path) -> None:
    src = tmp_path / "sample.jpg"
    _make_sample_jpeg(src)

    raw_exif = build_export_exif_bytes(
        src,
        metadata_mode="all",
        copyright_text="© 2026 AMEZI Studio",
        creator_text="AMEZI Photographer",
    )
    assert raw_exif is not None

    out_buf = io.BytesIO()
    Image.new("RGB", (32, 24), (100, 100, 100)).save(out_buf, format="JPEG", exif=raw_exif)
    out_buf.seek(0)
    with Image.open(out_buf) as out_img:
        ex = out_img.getexif()
        assert ex.get(0x010F) == "Canon"
        assert ex.get(0x0110) == "Canon EOS 5D Mark II"
        assert ex.get(0x0112) == 1, "Orientation MUST be forced to 1"
        assert ex.get(0x0131) == "AMEZI Lumina Studio"
        assert ex.get(0x8298) == "(c) 2026 AMEZI Studio"
        assert ex.get(0x013B) == "AMEZI Photographer"
        sub = ex.get_ifd(IFD.Exif)
        assert sub.get(0x8827) == 400
        assert sub.get(0xA434) == "EF50mm f/1.4 USM"
        assert sub.get(0x9003) == "2026:12:25 14:30:00"


def test_copyright_and_strip_modes(tmp_path: Path) -> None:
    src = tmp_path / "sample.jpg"
    _make_sample_jpeg(src)

    assert build_export_exif_bytes(src, metadata_mode="strip") is None

    c_bytes = build_export_exif_bytes(
        src,
        metadata_mode="copyright",
        copyright_text="© AMEZI",
        creator_text="Artist",
    )
    assert c_bytes is not None
    out_buf = io.BytesIO()
    Image.new("RGB", (16, 16)).save(out_buf, format="JPEG", exif=c_bytes)
    out_buf.seek(0)
    with Image.open(out_buf) as out_img:
        ex = out_img.getexif()
        assert ex.get(0x0110) is None
        assert ex.get(0x0112) == 1
        assert ex.get(0x8298) == "(c) AMEZI"
        assert ex.get(0x013B) == "Artist"
        assert ex.get(0x0131) == "AMEZI Lumina Studio"


def test_raw_exifread_fallback_preserves_camera_lens_and_gps(tmp_path: Path) -> None:
    fake_raw = tmp_path / "IMG_1234.CR2"
    fake_raw.write_bytes(b"RAWPLACEHOLDER")

    fake_tags = {
        "Image Make": _FakeTag(["Canon"], "Canon"),
        "Image Model": _FakeTag(["Canon EOS R6 Mark II"], "Canon EOS R6 Mark II"),
        "EXIF DateTimeOriginal": _FakeTag(["2026:12:30 09:00:00"], "2026:12:30 09:00:00"),
        "EXIF ExposureTime": _FakeTag([_FakeRatio(1, 500)], "1/500"),
        "EXIF FNumber": _FakeTag([_FakeRatio(18, 10)], "1.8"),
        "EXIF ISOSpeedRatings": _FakeTag([320], "320"),
        "EXIF FocalLength": _FakeTag([_FakeRatio(85, 1)], "85"),
        "EXIF LensModel": _FakeTag(["RF85mm F1.2 L USM"], "RF85mm F1.2 L USM"),
        "GPS GPSLatitudeRef": _FakeTag(["N"], "N"),
        "GPS GPSLatitude": _FakeTag([_FakeRatio(19, 1), _FakeRatio(54, 1), _FakeRatio(30, 1)]),
        "GPS GPSLongitudeRef": _FakeTag(["E"], "E"),
        "GPS GPSLongitude": _FakeTag([_FakeRatio(99, 1), _FakeRatio(49, 1), _FakeRatio(15, 1)]),
    }

    with patch("app.core.exif_writer.exifread.process_file", return_value=fake_tags):
        raw_exif = build_export_exif_bytes(
            fake_raw,
            metadata_mode="all",
            copyright_text="© 2026 AMEZI",
        )
    assert raw_exif is not None

    out_buf = io.BytesIO()
    Image.new("RGB", (32, 24)).save(out_buf, format="JPEG", exif=raw_exif)
    out_buf.seek(0)
    with Image.open(out_buf) as out_img:
        ex = out_img.getexif()
        assert ex.get(0x010F) == "Canon"
        assert ex.get(0x0110) == "Canon EOS R6 Mark II"
        assert ex.get(0x0112) == 1
        sub = ex.get_ifd(IFD.Exif)
        assert sub.get(0x8827) == 320
        assert sub.get(0xA434) == "RF85mm F1.2 L USM"
        assert sub.get(0x9003) == "2026:12:30 09:00:00"
        gps = ex.get_ifd(IFD.GPSInfo)
        assert gps.get(1) == "N"
        assert gps.get(3) == "E"

    # Also verify PNG16 eXIf chunk round-trip
    rgb16 = np.full((8, 8, 3), 32768, dtype=np.uint16)
    png_bytes = encode_png16_bytes(rgb16, dpi=300, exif_bytes=raw_exif)
    assert b"eXIf" in png_bytes
