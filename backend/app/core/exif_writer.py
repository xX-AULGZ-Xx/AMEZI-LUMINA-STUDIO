"""Phase 158: Complete EXIF Preservation for RAW & JPEG Exports.

Fixes silent EXIF loss on RAW files (.CR2/.ARW/.NEF/.DNG/.RAF/.RW2), preserves
sub-IFDs (ExifIFD 0x8769 & GPSInfo 0x8825) on JPEG re-saves, stamps Software,
and always forces Orientation (0x0112) = 1 so already-upright exported pixels
never get double-rotated by Windows/iOS/macOS/social viewers.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import exifread
from PIL import Image
from PIL.ExifTags import IFD
from PIL.TiffImagePlugin import IFDRational

RAW_EXTS = {
    ".cr2", ".cr3", ".nef", ".nrw", ".arw", ".srf", ".sr2",
    ".dng", ".raf", ".orf", ".rw2", ".pef", ".srw", ".raw", ".iiq",
}

DEFAULT_SOFTWARE = "AMEZI Lumina Studio"


def _ascii_safe(text: str) -> str:
    return text.strip().replace("©", "(c)")


def _to_rational(val: Any) -> IFDRational | None:
    if val is None:
        return None
    if isinstance(val, IFDRational):
        return val
    num = getattr(val, "num", None)
    den = getattr(val, "den", None)
    if num is not None and den is not None:
        if den == 0:
            return None
        return IFDRational(int(num), int(den))
    if isinstance(val, (int, float)):
        return IFDRational(val)
    s = str(val).strip()
    if "/" in s:
        parts = s.split("/", 1)
        try:
            d = int(parts[1])
            if d != 0:
                return IFDRational(int(parts[0]), d)
        except ValueError:
            return None
    try:
        return IFDRational(float(s))
    except ValueError:
        return None


def _first_int(tag: Any) -> int | None:
    if tag is None:
        return None
    vals = getattr(tag, "values", None)
    if isinstance(vals, (list, tuple)) and vals:
        try:
            return int(vals[0])
        except Exception:
            pass
    s = str(tag).strip().split()[0] if str(tag).strip() else ""
    try:
        return int(s)
    except ValueError:
        return None


def _first_rational(tag: Any) -> IFDRational | None:
    if tag is None:
        return None
    vals = getattr(tag, "values", None)
    if isinstance(vals, (list, tuple)) and vals:
        return _to_rational(vals[0])
    return _to_rational(tag)


def _populate_from_exifread(src_path: Path, exif: Image.Exif) -> None:
    try:
        with src_path.open("rb") as f:
            tags = exifread.process_file(f, details=False)
    except Exception:
        return
    if not tags:
        return

    # IFD0
    if "Image Make" in tags:
        exif[0x010F] = str(tags["Image Make"]).strip()
    if "Image Model" in tags:
        exif[0x0110] = str(tags["Image Model"]).strip()
    if "Image DateTime" in tags:
        exif[0x0132] = str(tags["Image DateTime"]).strip()
    elif "EXIF DateTimeOriginal" in tags:
        exif[0x0132] = str(tags["EXIF DateTimeOriginal"]).strip()

    # ExifIFD (0x8769)
    exif_ifd = exif.get_ifd(IFD.Exif)
    if "EXIF ExposureTime" in tags:
        r = _first_rational(tags["EXIF ExposureTime"])
        if r is not None:
            exif_ifd[0x829A] = r
    if "EXIF FNumber" in tags:
        r = _first_rational(tags["EXIF FNumber"])
        if r is not None:
            exif_ifd[0x829D] = r
    if "EXIF ISOSpeedRatings" in tags:
        iso = _first_int(tags["EXIF ISOSpeedRatings"])
        if iso is not None:
            exif_ifd[0x8827] = iso
    if "EXIF DateTimeOriginal" in tags:
        exif_ifd[0x9003] = str(tags["EXIF DateTimeOriginal"]).strip()
    if "EXIF DateTimeDigitized" in tags:
        exif_ifd[0x9004] = str(tags["EXIF DateTimeDigitized"]).strip()
    if "EXIF ShutterSpeedValue" in tags:
        r = _first_rational(tags["EXIF ShutterSpeedValue"])
        if r is not None:
            exif_ifd[0x9201] = r
    if "EXIF ApertureValue" in tags:
        r = _first_rational(tags["EXIF ApertureValue"])
        if r is not None:
            exif_ifd[0x9202] = r
    if "EXIF ExposureBiasValue" in tags:
        r = _first_rational(tags["EXIF ExposureBiasValue"])
        if r is not None:
            exif_ifd[0x9204] = r
    if "EXIF MeteringMode" in tags:
        v = _first_int(tags["EXIF MeteringMode"])
        if v is not None:
            exif_ifd[0x9207] = v
    if "EXIF Flash" in tags:
        v = _first_int(tags["EXIF Flash"])
        if v is not None:
            exif_ifd[0x9209] = v
    if "EXIF FocalLength" in tags:
        r = _first_rational(tags["EXIF FocalLength"])
        if r is not None:
            exif_ifd[0x920A] = r
    if "EXIF WhiteBalance" in tags:
        v = _first_int(tags["EXIF WhiteBalance"])
        if v is not None:
            exif_ifd[0xA403] = v
    if "EXIF FocalLengthIn35mmFilm" in tags:
        v = _first_int(tags["EXIF FocalLengthIn35mmFilm"])
        if v is not None:
            exif_ifd[0xA405] = v
    if "EXIF LensMake" in tags:
        exif_ifd[0xA433] = str(tags["EXIF LensMake"]).strip()
    if "EXIF LensModel" in tags:
        exif_ifd[0xA434] = str(tags["EXIF LensModel"]).strip()

    if exif_ifd:
        exif[IFD.Exif] = dict(exif_ifd)

    # GPSInfo IFD (0x8825)
    gps_ifd: dict[int, Any] = {}
    if "GPS GPSLatitudeRef" in tags:
        ref = str(tags["GPS GPSLatitudeRef"]).strip()[:1]
        if ref:
            gps_ifd[1] = ref
    if "GPS GPSLatitude" in tags:
        vals = getattr(tags["GPS GPSLatitude"], "values", None)
        if isinstance(vals, (list, tuple)) and len(vals) == 3:
            rs = tuple(_to_rational(v) for v in vals)
            if all(r is not None for r in rs):
                gps_ifd[2] = rs
    if "GPS GPSLongitudeRef" in tags:
        ref = str(tags["GPS GPSLongitudeRef"]).strip()[:1]
        if ref:
            gps_ifd[3] = ref
    if "GPS GPSLongitude" in tags:
        vals = getattr(tags["GPS GPSLongitude"], "values", None)
        if isinstance(vals, (list, tuple)) and len(vals) == 3:
            rs = tuple(_to_rational(v) for v in vals)
            if all(r is not None for r in rs):
                gps_ifd[4] = rs
    if "GPS GPSAltitudeRef" in tags:
        v = _first_int(tags["GPS GPSAltitudeRef"])
        if v is not None:
            gps_ifd[5] = bytes([v & 0xFF])
    if "GPS GPSAltitude" in tags:
        r = _first_rational(tags["GPS GPSAltitude"])
        if r is not None:
            gps_ifd[6] = r

    if gps_ifd:
        exif[IFD.GPSInfo] = gps_ifd


def _copy_pillow_exif_with_subifds(src_path: Path) -> Image.Exif | None:
    try:
        with Image.open(src_path) as src_img:
            src_exif = src_img.getexif()
            if not src_exif:
                return None
            out = Image.Exif()
            for tag_id, val in src_exif.items():
                if tag_id in (IFD.Exif, IFD.GPSInfo):
                    continue
                out[tag_id] = val
            # Explicitly copy ExifIFD & GPSInfo sub-IFDs so camera/exposure/GPS tags survive re-save
            try:
                sub_exif = src_exif.get_ifd(IFD.Exif)
                if sub_exif:
                    out[IFD.Exif] = dict(sub_exif)
            except Exception:
                pass
            try:
                sub_gps = src_exif.get_ifd(IFD.GPSInfo)
                if sub_gps:
                    out[IFD.GPSInfo] = dict(sub_gps)
            except Exception:
                pass
            return out
    except Exception:
        return None


def build_export_exif_bytes(
    src_path: Path,
    metadata_mode: str = "all",
    copyright_text: str = "",
    creator_text: str = "",
    software: str = DEFAULT_SOFTWARE,
) -> bytes | None:
    """Build clean, upright (Orientation=1) EXIF bytes for JPEG, WebP, PNG, and TIFF exports."""
    mode = (metadata_mode or "all").strip().lower()
    if mode == "strip":
        return None

    exif = Image.Exif()
    if mode == "all":
        is_raw = src_path.suffix.lower() in RAW_EXTS
        copied = None if is_raw else _copy_pillow_exif_with_subifds(src_path)
        if copied is not None:
            exif = copied
        else:
            _populate_from_exifread(src_path, exif)

    # Always force upright Orientation = 1 (exported pixels are already oriented upright)
    exif[0x0112] = 1

    if software and software.strip():
        exif[0x0131] = _ascii_safe(software)
    if copyright_text and copyright_text.strip():
        exif[0x8298] = _ascii_safe(copyright_text)
    if creator_text and creator_text.strip():
        exif[0x013B] = _ascii_safe(creator_text)

    if len(exif) == 0:
        return None
    try:
        return exif.tobytes()
    except Exception:
        return None
