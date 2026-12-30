"""16-bit RAW & Standard Image Loader, EXIF Extractor, 16-bit PNG Proxy & RGBA16F Buffer Cache."""

from __future__ import annotations

import ctypes
import hashlib
import io
import json
import shutil
import sys
import threading
import time
from collections import OrderedDict
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

import cv2
import exifread
import numpy as np
from PIL import Image, ImageCms, ImageOps

from app.core.camera_profiles import (
    _extract_embedded_raw_preview,
    align_embedded_to_raw,
    apply_camera_profile,
)
from app.core.recipe import RawSettings
from app.pipeline.white_balance import estimate_kelvin_tint_from_camera_wb

_CAMERA_WB_CACHE: dict[str, tuple[int, int] | None] = {}
_CAMERA_WB_LOCK = threading.Lock()
# Guard concurrent C++ LibRaw OpenMP (vcomp140.dll) postprocess calls on Windows to prevent
# native heap/OpenMP crashes and OOM spikes during simultaneous 1:1 chunks + Print/Batch exports.
_RAW_POSTPROCESS_SEM = threading.Semaphore(2)


@contextmanager
def open_raw_safe(path: Path) -> Iterator[Any]:
    """Windows Unicode-safe & transient-I/O-resilient rawpy opener.
    Passes a Python binary file handle (`path.open('rb')`) to `rawpy.imread()` so paths with
    Thai / Unicode characters, spaces, or long paths NEVER hit LibRaw's ANSI `b'Input/output error'`,
    and retries briefly on transient USB/SD/NAS read glitches during parallel Batch Export.
    """
    last_exc: Exception | None = None
    f = None
    raw = None
    for attempt in range(3):
        try:
            f = path.open("rb")
            raw = rawpy.imread(f)
            break
        except Exception as exc:
            last_exc = exc
            if raw is not None:
                try:
                    raw.close()
                except Exception:
                    pass
                raw = None
            if f is not None:
                try:
                    f.close()
                except Exception:
                    pass
                f = None
            if attempt < 2:
                time.sleep(0.15 * (attempt + 1))
    if raw is None:
        raise last_exc if last_exc is not None else RuntimeError(f"Failed to open RAW: {path}")
    try:
        yield raw
    finally:
        try:
            raw.close()
        finally:
            if f is not None:
                f.close()


def extract_camera_as_shot_wb(
    path: Path,
    cache_dir: Path | None = None,
    file_hash: str | None = None,
) -> tuple[int, int] | None:
    """Fast header-only extraction of in-camera As-Shot (Kelvin, Tint) for RAW files.
    Returns None for non-RAW files (JPEG/PNG/etc.). Cached in RAM + tiny disk JSON.
    """
    if not is_raw_file(path) or rawpy is None or not path.exists():
        return None
    key = file_hash or str(path)
    with _CAMERA_WB_LOCK:
        if key in _CAMERA_WB_CACHE:
            return _CAMERA_WB_CACHE[key]

    disk_path = (cache_dir / f"{file_hash}_cam_wb_v2.json") if (cache_dir and file_hash) else None
    if disk_path is not None and disk_path.exists():
        try:
            data = json.loads(disk_path.read_text(encoding="utf-8"))
            if isinstance(data, dict) and "kelvin" in data and "tint" in data:
                res = (int(data["kelvin"]), int(data["tint"]))
                with _CAMERA_WB_LOCK:
                    _CAMERA_WB_CACHE[key] = res
                return res
        except Exception:
            pass

    res: tuple[int, int] | None = None
    try:
        with open_raw_safe(path) as raw:
            res = estimate_kelvin_tint_from_camera_wb(
                list(raw.camera_whitebalance),
                list(raw.daylight_whitebalance),
            )
    except Exception:
        res = None

    with _CAMERA_WB_LOCK:
        if len(_CAMERA_WB_CACHE) > 2048:
            _CAMERA_WB_CACHE.clear()
        _CAMERA_WB_CACHE[key] = res

    if res is not None and disk_path is not None:
        try:
            disk_path.write_text(
                json.dumps({"kelvin": res[0], "tint": res[1]}),
                encoding="utf-8",
            )
        except Exception:
            pass
    return res

try:
    import rawpy
except ImportError:  # pragma: no cover
    rawpy = None

RAW_EXTENSIONS = {".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2", ".pef"}
STANDARD_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff", ".webp", ".bmp"}
SUPPORTED_EXTENSIONS = RAW_EXTENSIONS | STANDARD_EXTENSIONS


def is_supported_image(path: Path) -> bool:
    return path.suffix.lower() in SUPPORTED_EXTENSIONS


def is_raw_file(path: Path) -> bool:
    return path.suffix.lower() in RAW_EXTENSIONS


def get_available_ram_gb() -> float:
    """Return currently available physical system RAM in GiB (Windows-native via GlobalMemoryStatusEx)."""
    if sys.platform == "win32":
        try:
            class _MemoryStatusEx(ctypes.Structure):
                _fields_ = [
                    ("dwLength", ctypes.c_ulong),
                    ("dwMemoryLoad", ctypes.c_ulong),
                    ("ullTotalPhys", ctypes.c_ulonglong),
                    ("ullAvailPhys", ctypes.c_ulonglong),
                    ("ullTotalPageFile", ctypes.c_ulonglong),
                    ("ullAvailPageFile", ctypes.c_ulonglong),
                    ("ullTotalVirtual", ctypes.c_ulonglong),
                    ("ullAvailVirtual", ctypes.c_ulonglong),
                    ("ullAvailExtendedVirtual", ctypes.c_ulonglong),
                ]

            stat = _MemoryStatusEx()
            stat.dwLength = ctypes.sizeof(_MemoryStatusEx)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat)):
                return float(stat.ullAvailPhys) / float(1024 ** 3)
        except Exception:
            pass
    else:
        try:
            with open("/proc/meminfo", "r", encoding="utf-8") as f:
                for line in f:
                    if line.startswith("MemAvailable:"):
                        kb = int(line.split()[1])
                        return float(kb) / float(1024 ** 2)
        except Exception:
            pass
    return 8.0


def compute_file_hash(path: Path) -> str:
    """Fast content fingerprint using file size + first/last 64KB."""
    stat = path.stat()
    h = hashlib.sha256()
    h.update(str(stat.st_size).encode("utf-8"))
    with path.open("rb") as f:
        h.update(f.read(65536))
        if stat.st_size > 65536:
            f.seek(max(0, stat.st_size - 65536))
            h.update(f.read(65536))
    return h.hexdigest()[:24]


def extract_exif(path: Path) -> dict[str, Any]:
    """Extract common Lightroom-style EXIF metadata from RAW or JPEG files."""
    meta: dict[str, Any] = {
        "capture_time": None,
        "camera_model": None,
        "lens_model": None,
        "iso": None,
        "shutter": None,
        "aperture": None,
        "focal_length": None,
    }
    try:
        with path.open("rb") as f:
            tags = exifread.process_file(f, details=False)
        if "EXIF DateTimeOriginal" in tags:
            meta["capture_time"] = str(tags["EXIF DateTimeOriginal"])
        if "Image Model" in tags:
            meta["camera_model"] = str(tags["Image Model"]).strip()
        if "EXIF LensModel" in tags:
            meta["lens_model"] = str(tags["EXIF LensModel"]).strip()
        if "EXIF ISOSpeedRatings" in tags:
            try:
                meta["iso"] = int(str(tags["EXIF ISOSpeedRatings"]).split()[0])
            except ValueError:
                pass
        if "EXIF ExposureTime" in tags:
            meta["shutter"] = str(tags["EXIF ExposureTime"])
        if "EXIF FNumber" in tags:
            val = tags["EXIF FNumber"].values[0]
            if getattr(val, "den", 0):
                meta["aperture"] = round(val.num / val.den, 1)
        if "EXIF FocalLength" in tags:
            val = tags["EXIF FocalLength"].values[0]
            if getattr(val, "den", 0):
                meta["focal_length"] = round(val.num / val.den, 1)
    except Exception:
        pass
    return meta


def _compute_lowlight_safe_exposure_gain(small_img: np.ndarray, ref_lin: np.ndarray) -> float:
    """
    Phase 89 Highlight-Protected Baseline Exposure Gain:
    Matches RAW linear midtones to the camera LCD JPEG without ever blowing out highlights
    on high-contrast backlit scenes (e.g. dark doorway framing a sunlit subject) where Canon/Sony
    Auto Lighting Optimizer lifts dark shadows in the embedded JPEG.
    """
    sh, sw = small_img.shape[:2]
    if ref_lin.shape[:2] != (sh, sw):
        ref_lin = cv2.resize(ref_lin, (sw, sh), interpolation=cv2.INTER_AREA)

    src_y = 0.2126 * small_img[..., 0] + 0.7152 * small_img[..., 1] + 0.0722 * small_img[..., 2]
    ref_y = 0.2126 * ref_lin[..., 0] + 0.7152 * ref_lin[..., 1] + 0.0722 * ref_lin[..., 2]

    # Prefer true midtones (0.06..0.72) so lifted shadows in backlit scenes never skew the gain upward
    mid = (src_y > 0.06) & (src_y < 0.72) & (ref_y > 0.06) & (ref_y < 0.72)
    valid = mid if int(mid.sum()) >= 64 else (
        (src_y > 0.015) & (src_y < 0.80) & (ref_y > 0.015) & (ref_y < 0.80)
    )
    if int(valid.sum()) >= 64:
        ratios = ref_y[valid] / np.maximum(src_y[valid], 1e-4)
        gain = float(np.median(ratios))
    else:
        q_src = float(np.quantile(src_y, 0.80))
        q_ref = float(np.quantile(ref_y, 0.80))
        if q_src > 1e-3 and q_ref > 1e-3:
            gain = q_ref / q_src
        else:
            return 1.0

    # Highlight Ceiling Guard: never let baseline gain clip bright sunlit highlights past what the camera JPEG had
    q98_src = float(np.quantile(src_y, 0.98))
    q98_ref = float(np.quantile(ref_y, 0.98))
    if q98_src > 0.25:
        hl_ceiling = max(0.85, max(q98_ref * 1.10, 0.92) / q98_src)
        gain = min(gain, hl_ceiling)

    return float(np.clip(gain, 0.55, 2.2))


def _apply_iso_chroma_nr(img_lin: np.ndarray, iso: int | None) -> np.ndarray:
    """
    Phase 54: Lightroom-Style Natural Auto ISO-Adaptive Chroma Noise Reduction.
    - Engages gently at ISO >= 800, scaling smoothly through ISO 1600 / 3200 / 6400+.
    - Suppresses purple/green shadow chroma blotches in perceptually-compressed (sqrt) Y/Cb/Cr space.
    - Leaves Luminance (Y) 100% untouched (zero plastic smoothing, 100% sharpness & filmic grain preserved)
      and preserves full HDR highlight headroom (> 1.0).
    """
    if iso is None or iso < 800:
        return img_lin
    strength = float(np.clip(0.22 * np.log2(float(iso) / 400.0), 0.0, 0.90))
    if strength <= 0.05:
        return img_lin

    h, w = img_lin.shape[:2]
    comp = np.sqrt(np.maximum(img_lin, 0.0)).astype(np.float32)
    y = (0.2126 * comp[..., 0] + 0.7152 * comp[..., 1] + 0.0722 * comp[..., 2]).astype(np.float32)
    cr = comp[..., 0] - y
    cb = comp[..., 2] - y

    sigma = max(1.2, float(max(h, w)) * 0.0014 * (0.7 + 0.6 * strength))
    # Phase 67: 12x faster chroma blur on >1600px images — Cr/Cb are low-frequency,
    # so 1/4-res GaussianBlur + bilinear upsample is visually identical while Y stays 100% full-res!
    if max(h, w) > 1600:
        sw = max(32, w // 4)
        sh = max(32, h // 4)
        s_sigma = max(0.6, sigma * 0.25)
        cr_small = cv2.resize(cr, (sw, sh), interpolation=cv2.INTER_AREA)
        cb_small = cv2.resize(cb, (sw, sh), interpolation=cv2.INTER_AREA)
        cr_small = cv2.GaussianBlur(cr_small, (0, 0), sigmaX=s_sigma)
        cb_small = cv2.GaussianBlur(cb_small, (0, 0), sigmaX=s_sigma)
        cr_blur = cv2.resize(cr_small, (w, h), interpolation=cv2.INTER_LINEAR)
        cb_blur = cv2.resize(cb_small, (w, h), interpolation=cv2.INTER_LINEAR)
    else:
        cr_blur = cv2.GaussianBlur(cr, (0, 0), sigmaX=sigma)
        cb_blur = cv2.GaussianBlur(cb, (0, 0), sigmaX=sigma)

    # Phase 157: Shadow-aware chroma cleaning — stronger deep-shadow cleanup, gentler on lit skin & colored lights
    t = np.clip((y - 0.12) / 0.42, 0.0, 1.0)
    hi_fade = t * t * (3.0 - 2.0 * t)
    t_sh = np.clip((y - 0.02) / 0.14, 0.0, 1.0)
    sh_boost = 1.0 + 0.18 * (1.0 - t_sh * t_sh * (3.0 - 2.0 * t_sh))
    w_map = np.clip(strength * (1.0 - 0.52 * hi_fade) * sh_boost, 0.0, 0.94).astype(np.float32)

    cr_out = cr * (1.0 - w_map) + cr_blur * w_map
    cb_out = cb * (1.0 - w_map) + cb_blur * w_map

    r_c = y + cr_out
    b_c = y + cb_out
    g_c = (y - 0.2126 * r_c - 0.0722 * b_c) * (1.0 / 0.7152)

    out = np.empty_like(img_lin, dtype=np.float32)
    out[..., 0] = np.maximum(r_c, 0.0) ** 2
    out[..., 1] = np.maximum(g_c, 0.0) ** 2
    out[..., 2] = np.maximum(b_c, 0.0) ** 2
    del comp, y, cr, cb, cr_blur, cb_blur, w_map, cr_out, cb_out, r_c, g_c, b_c
    return out


_DEFAULT_DEMOSAIC_QUALITY: str = "high"

# Bradford-adapted ProPhoto RGB (ROMM RGB D50) Linear -> sRGB (D65) Linear 3x3 matrix (row sums = 1.0)
_PROPHOTO_TO_SRGB_MAT = np.array(
    [
        [2.03419304, -0.72742028, -0.30677276],
        [-0.22881140, 1.23172951, -0.00291811],
        [-0.00856485, -0.15326880, 1.16183365],
    ],
    dtype=np.float32,
)


def set_default_demosaic_quality(quality: str) -> None:
    """Set global default RAW demosaic quality ('high' = full 16-bit DCB/AHD, 'fast' = half-size preview)."""
    global _DEFAULT_DEMOSAIC_QUALITY
    _DEFAULT_DEMOSAIC_QUALITY = "fast" if str(quality).lower() == "fast" else "high"


_ADOBE_GAMMA_U8_LUT = np.power(
    np.linspace(0.0, 1.0, 256, dtype=np.float32),
    563.0 / 256.0,
).astype(np.float32)

# Exact Adobe RGB (1998) Linear -> sRGB Linear 3x3 matrix (D65 -> D65, row sums = 1.0)
_ADOBERGB_TO_SRGB_MAT = np.array(
    [
        [1.3983557, -0.3983557, 0.0000000],
        [0.0000000, 1.0000000, 0.0000000],
        [0.0000000, -0.0429383, 1.0429383],
    ],
    dtype=np.float32,
)


def _apply_smooth_srgb_gamut_compress(lin_srgb: np.ndarray, threshold: float = 0.88) -> np.ndarray:
    """Smoothly compress out-of-gamut wide-gamut channels (e.g. vivid Adobe RGB greens/cyans)
    into [0..1] linear sRGB without hard-clipping negative channels or altering neutrals/skin."""
    ach = np.maximum(np.max(lin_srgb, axis=-1, keepdims=True), 1e-6)
    dist = (ach - lin_srgb) / ach
    t = float(threshold)
    span = 1.0 - t
    over = np.maximum(dist - t, 0.0)
    compressed_dist = np.where(dist > t, t + span * (over / (over + span)), dist)
    out = ach * (1.0 - compressed_dist)
    return np.maximum(out, 0.0).astype(np.float32, copy=False)


def convert_adobe_rgb_to_srgb_f32(rgb_f32: np.ndarray) -> np.ndarray:
    """Convert Adobe RGB (1998) float32 [0..1] RGB image to sRGB float32 [0..1]
    using exact analytical gamma (563/256), 3x3 matrix, and smooth gamut compression."""
    c = np.clip(rgb_f32.astype(np.float32, copy=False), 0.0, 1.0)
    lin_ar = np.power(c, 563.0 / 256.0).astype(np.float32)
    lin_srgb = np.einsum("...j,ij->...i", lin_ar, _ADOBERGB_TO_SRGB_MAT).astype(np.float32, copy=False)
    lin_srgb = _apply_smooth_srgb_gamut_compress(lin_srgb, threshold=0.88)
    return _linear_to_srgb_f32(lin_srgb)


def convert_adobe_rgb_to_srgb_bgr8(bgr8: np.ndarray) -> np.ndarray:
    """Fast uint8 BGR Adobe RGB (1998) -> uint8 BGR sRGB converter (< 4ms on 2048px proxy)."""
    rgb8 = cv2.cvtColor(bgr8, cv2.COLOR_BGR2RGB)
    lin_ar = _ADOBE_GAMMA_U8_LUT[rgb8]
    lin_srgb = np.einsum("...j,ij->...i", lin_ar, _ADOBERGB_TO_SRGB_MAT).astype(np.float32, copy=False)
    lin_srgb = _apply_smooth_srgb_gamut_compress(lin_srgb, threshold=0.88)
    srgb_f32 = _linear_to_srgb_f32(lin_srgb)
    srgb_u8 = np.clip(srgb_f32 * 255.0 + 0.5, 0.0, 255.0).astype(np.uint8)
    return cv2.cvtColor(srgb_u8, cv2.COLOR_RGB2BGR)


def is_adobe_rgb_embedded_jpeg(jpeg_bytes: bytes | None, raw_path: Path | None = None) -> bool:
    """Detect whether a RAW file's embedded JPEG preview is encoded in Adobe RGB (1998).
    Checks:
    1. Embedded ICC profile description/bytes ("Adobe RGB" / "AdobeRGB" vs explicit "sRGB").
    2. EXIF InteropIndex ("R03" = DCF 2.0 Adobe RGB vs "R98" = sRGB) and ColorSpace (1 = sRGB, 2/65535 = Adobe RGB).
    3. DCF 2.0 leading-underscore filename convention (_MG_, _DSC, _DSF, etc.) when not explicitly sRGB.
    """
    explicit_srgb = False

    if jpeg_bytes:
        try:
            with Image.open(io.BytesIO(jpeg_bytes)) as pil_img:
                icc = pil_img.info.get("icc_profile")
                if icc:
                    desc = ""
                    try:
                        prof = ImageCms.ImageCmsProfile(io.BytesIO(icc))
                        desc = (
                            f"{ImageCms.getProfileDescription(prof) or ''} "
                            f"{ImageCms.getProfileName(prof) or ''}"
                        ).lower()
                    except Exception:
                        desc = ""
                    icc_low = icc.lower()
                    if "adobe rgb" in desc or "adobergb" in desc or b"adobe rgb" in icc_low or b"adobergb" in icc_low:
                        return True
                    if "srgb" in desc or b"srgb" in icc_low:
                        explicit_srgb = True

                exif = pil_img.getexif()
                if exif:
                    # 0x8769 = ExifOffset IFD
                    exif_ifd = exif.get_ifd(0x8769)
                    cs = exif_ifd.get(0xA001, exif.get(0xA001))
                    if cs == 2:
                        return True
                    if cs == 1:
                        explicit_srgb = True
                    # 0xA005 = Interoperability IFD -> tag 0x0001 = InteropIndex
                    try:
                        interop_ifd = exif_ifd.get_ifd(0xA005) if hasattr(exif_ifd, "get_ifd") else None
                    except Exception:
                        interop_ifd = None
                    if interop_ifd:
                        idx = interop_ifd.get(0x0001)
                        if isinstance(idx, bytes):
                            idx = idx.decode("ascii", errors="ignore")
                        if isinstance(idx, str):
                            idx_u = idx.strip().upper()
                            if idx_u == "R03":
                                return True
                            if idx_u == "R98":
                                explicit_srgb = True
        except Exception:
            pass

    if explicit_srgb:
        return False

    # Check RAW file EXIF for explicit R03 / ColorSpace=1 if available and filename is DCF 2.0 "_"
    is_dcf_adobe_name = raw_path is not None and raw_path.name.startswith("_")
    if raw_path is not None and raw_path.exists():
        try:
            with raw_path.open("rb") as f:
                tags = exifread.process_file(f, details=False)
            interop_tag = tags.get("Interoperability InteroperabilityIndex")
            if interop_tag is not None:
                val = str(interop_tag).strip().upper()
                if val == "R03":
                    return True
                if val == "R98":
                    return False
            cs_tag = tags.get("EXIF ColorSpace")
            if cs_tag is not None:
                cs_str = str(cs_tag).strip().lower()
                if cs_str == "srgb" or cs_str == "1":
                    return False
                if "adobe" in cs_str or cs_str == "2":
                    return True
        except Exception:
            pass

    return is_dcf_adobe_name


def _apply_skin_first_guard(rgb: np.ndarray) -> np.ndarray:
    """Phase 157: Gentle mixed-lighting green/yellow cast guard strictly inside warm skin chromaticity.
    Leaves neutral greys (R == G == B) 100% untouched."""
    r = rgb[..., 0]
    g = rgb[..., 1]
    b = rgb[..., 2]
    max_c = np.maximum(np.maximum(r, g), b)
    min_c = np.minimum(np.minimum(r, g), b)
    span = max_c - min_c
    # Only engage on warm low-to-mid saturation pixels (R > G > B)
    warm = (r > g) & (g > b) & (span > 0.015)
    if not np.any(warm):
        return rgb
    sat = span / np.maximum(max_c, 1e-4)
    skin_sat = np.clip((sat - 0.08) / 0.18, 0.0, 1.0) * (1.0 - np.clip((sat - 0.52) / 0.25, 0.0, 1.0))
    luma = 0.2126 * r + 0.7152 * g + 0.0722 * b
    skin_lum = np.clip((luma - 0.04) / 0.10, 0.0, 1.0) * (1.0 - np.clip((luma - 0.85) / 0.40, 0.0, 1.0))
    skin_w = np.where(warm, skin_sat * skin_lum, 0.0)
    # Trim excess green component slightly above midpoint between R & B
    mid_rb = 0.5 * (r + b)
    excess_g = np.maximum(g - mid_rb, 0.0)
    out = rgb.copy()
    out[..., 1] = np.maximum(g - 0.018 * skin_w * excess_g, 0.0)
    return out


def _prophoto_to_srgb_gamut_compress(img_prophoto_lin: np.ndarray) -> np.ndarray:
    """Convert wide-gamut ProPhoto Linear [0..16+] to sRGB Linear [0..16+] with ACES-style
    Smooth Reference Gamut Compression + Phase 157 Skin-First mixed-light cast guard.
    Processes in 256-row strips to keep peak temporary RAM low on 24-45MP RAWs."""
    t = 0.82
    span = 1.0 - t
    mat_t = _PROPHOTO_TO_SRGB_MAT.T

    if img_prophoto_lin.ndim != 3 or img_prophoto_lin.shape[0] <= 256:
        srgb = np.matmul(img_prophoto_lin, mat_t).astype(np.float32, copy=False)
        ach = np.maximum(np.max(srgb, axis=-1, keepdims=True), 1e-6)
        dist = (ach - srgb) / ach
        over = np.maximum(dist - t, 0.0)
        compressed_dist = np.where(dist > t, t + span * (over / (over + span)), dist)
        out = ach * (1.0 - compressed_dist)
        np.maximum(out, 0.0, out=out)
        return _apply_skin_first_guard(out.astype(np.float32, copy=False))

    h = img_prophoto_lin.shape[0]
    out = np.empty_like(img_prophoto_lin, dtype=np.float32)
    strip = 256
    for y0 in range(0, h, strip):
        y1 = min(h, y0 + strip)
        srgb = np.matmul(img_prophoto_lin[y0:y1], mat_t)
        ach = np.maximum(np.max(srgb, axis=-1, keepdims=True), 1e-6)
        dist = (ach - srgb) / ach
        over = np.maximum(dist - t, 0.0)
        compressed_dist = np.where(dist > t, t + span * (over / (over + span)), dist)
        res = ach * (1.0 - compressed_dist)
        np.maximum(res, 0.0, out=res)
        out[y0:y1] = _apply_skin_first_guard(res)
    return out


def load_raw_linear_scene(
    path: Path,
    max_edge: int | None = None,
    raw_settings: RawSettings | None = None,
    demosaic_quality: str | None = None,
) -> np.ndarray:
    """
    Phase 111 Pro Scene-Referred Linear RAW decoder (Lightroom Process v6 / Capture One style):
    - Uses Full 16-bit DCB+Enhance (fallback AHD) demosaic by default (half_size=False).
    - Decodes into Wide-Gamut ProPhoto RGB with bright=0.125 (-3 EV inside LibRaw) then multiplies
      by 8.0 in float32 -> preserving +3 full stops of unclipped highlight headroom [0.0 .. 8.0]!
    - Applies Bradford ProPhoto->sRGB matrix + Smooth Reference Gamut Compression (zero flat neon clipping).
    - Includes Phase 54 Low-Light Safe Exposure Gain and Lightroom-Style Natural Auto ISO Chroma NR.
    """
    if rawpy is None:
        raise RuntimeError("rawpy is not installed; cannot decode RAW files.")
    rs = raw_settings or RawSettings()
    eff_quality = (demosaic_quality or _DEFAULT_DEMOSAIC_QUALITY or "high").lower()
    hl_map = {
        "clip": rawpy.HighlightMode.Clip,
        "blend": rawpy.HighlightMode.Blend,
        "rebuild": rawpy.HighlightMode.ReconstructDefault,
    }
    exif_iso: int | None = None
    try:
        exif_iso = extract_exif(path).get("iso")
    except Exception:
        exif_iso = None
    use_fbdd = bool(rs.hotPixelClean) or (exif_iso is not None and exif_iso >= 1600)
    fbdd = rawpy.FBDDNoiseReductionMode.Light if use_fbdd else rawpy.FBDDNoiseReductionMode.Off
    with _RAW_POSTPROCESS_SEM, open_raw_safe(path) as raw:
        # Phase 122 + Phase 125 Smart 2-Tier Decode (Capture One Engine v6):
        # - Previews & Re-decode (<=2400px) use LibRaw half_size when RAW is >=1.5x larger (4-6x faster, 4x less RAM)
        # - 1:1 Zoom (>2400px) and Batch Export (max_edge=None) use DHT -> DCB+Enhance -> AHD full 16-bit demosaic!
        use_half = False
        if max_edge is not None and max_edge <= 2400:
            try:
                raw_long = max(int(raw.sizes.width), int(raw.sizes.height))
                if raw_long >= int(max_edge * 1.5):
                    use_half = True
            except Exception:
                use_half = False
        elif eff_quality == "fast" and max_edge is not None and max_edge <= 3000:
            try:
                raw_long = max(int(raw.sizes.width), int(raw.sizes.height))
                if raw_long >= max_edge * 2:
                    use_half = True
            except Exception:
                use_half = False
        post_kwargs: dict[str, Any] = {
            "half_size": use_half,
            "output_bps": 16,
            "use_camera_wb": True,
            "no_auto_bright": True,
            "bright": 0.0625,
            "highlight_mode": hl_map.get(rs.highlightMode, rawpy.HighlightMode.ReconstructDefault),
            "fbdd_noise_reduction": fbdd,
            "median_filter_passes": 1 if rs.hotPixelClean else 0,
            "chromatic_aberration": (1.0, 1.0) if not rs.chromaticAberration else None,
            "output_color": rawpy.ColorSpace.ProPhoto,
            "gamma": (1.0, 1.0),
        }
        rgb16 = None
        if not use_half:
            for alg_name, extra in (
                ("DHT", {}),
                ("DCB", {"dcb_enhance": True}),
                ("AHD", {}),
            ):
                if hasattr(rawpy.DemosaicAlgorithm, alg_name):
                    try:
                        rgb16 = raw.postprocess(
                            demosaic_algorithm=getattr(rawpy.DemosaicAlgorithm, alg_name),
                            **extra,
                            **post_kwargs,
                        )
                        break
                    except Exception:
                        continue
        if rgb16 is None:
            rgb16 = raw.postprocess(
                demosaic_algorithm=rawpy.DemosaicAlgorithm.AHD,
                **post_kwargs,
            )
    # Phase 122: Downsample linear uint16 BEFORE float32 & gamut compression (cuts peak RAM ~10-17x for previews!)
    if max_edge is not None:
        h_r, w_r = rgb16.shape[:2]
        long_r = max(h_r, w_r)
        if long_r > max_edge:
            scale = max_edge / float(long_r)
            interp = cv2.INTER_LANCZOS4 if scale >= 0.45 else cv2.INTER_AREA
            rgb16 = cv2.resize(
                rgb16,
                (max(1, int(round(w_r * scale))), max(1, int(round(h_r * scale)))),
                interpolation=interp,
            )

    # Phase 157 Capture One Sensor-Deterministic Linear Anchor v7:
    # Exact 16.0 / 65535.0 linear headroom (+4 EV unclipped highlights) with ZERO per-shot JPEG auto-gain wobble!
    img = rgb16.astype(np.float32)
    del rgb16
    img *= 16.0 / 65535.0
    # Convert Wide-Gamut ProPhoto Linear -> sRGB Linear with Smooth Reference Gamut Compression
    img = _prophoto_to_srgb_gamut_compress(img)

    if max_edge is not None:
        h, w = img.shape[:2]
        long_edge = max(h, w)
        if long_edge > max_edge:
            scale = max_edge / float(long_edge)
            interp = cv2.INTER_LANCZOS4 if scale >= 0.45 else cv2.INTER_AREA
            img = cv2.resize(
                img,
                (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                interpolation=interp,
            )

    # Apply Lightroom-Style Natural Auto ISO Chroma NR (ISO >= 800) after resize for speed & parity
    if exif_iso is not None and exif_iso >= 800:
        img = _apply_iso_chroma_nr(img, exif_iso)

    np.maximum(img, 0.0, out=img)
    return img


# Exact 16-bit float32 linear color-space conversion matrices to Linear sRGB (D65)
# (Bradford chromatic adaptation applied for D50 spaces like ProPhoto RGB / ROMM RGB)
_M_PROPHOTO_TO_SRGB = np.array(
    [
        [2.0343675, -0.7276345, -0.3067330],
        [-0.2288272, 1.2317522, -0.0029250],
        [-0.0085697, -0.1532735, 1.1618432],
    ],
    dtype=np.float32,
)
_M_ADOBE_RGB_TO_SRGB = np.array(
    [
        [1.3983557, -0.3983557, 0.0000000],
        [0.0000000, 1.0000000, 0.0000000],
        [0.0000000, -0.0429383, 1.0429383],
    ],
    dtype=np.float32,
)
_M_DISPLAY_P3_TO_SRGB = np.array(
    [
        [1.2249401, -0.2249401, 0.0000000],
        [-0.0420569, 1.0420569, 0.0000000],
        [-0.0196376, -0.0786361, 1.0982737],
    ],
    dtype=np.float32,
)


def _linear_to_srgb_f32(lin: np.ndarray) -> np.ndarray:
    lin_c = np.clip(lin, 0.0, 1.0)
    return np.where(
        lin_c <= 0.0031308,
        12.92 * lin_c,
        1.055 * np.power(np.maximum(lin_c, 0.0031308), 1.0 / 2.4) - 0.055,
    ).astype(np.float32)


def _srgb_to_linear_f32(srgb: np.ndarray) -> np.ndarray:
    s = np.clip(srgb, 0.0, 1.0)
    return np.where(
        s <= 0.04045,
        s / 12.92,
        np.power((s + 0.055) / 1.055, 2.4),
    ).astype(np.float32)


def convert_icc_to_srgb_float32(img: np.ndarray, icc_bytes: bytes | None) -> np.ndarray:
    """
    Convert an RGB float32 [0..1] image from its embedded ICC profile to sRGB.
    Uses exact analytical 16-bit float32 math (zero 8-bit banding!) for ProPhoto RGB /
    ROMM RGB, Adobe RGB (1998), and Display P3, with LittleCMS fallback for custom ICCs.
    """
    if not icc_bytes:
        return img
    try:
        prof = ImageCms.ImageCmsProfile(io.BytesIO(icc_bytes))
        desc = (
            f"{ImageCms.getProfileDescription(prof) or ''} "
            f"{ImageCms.getProfileName(prof) or ''}"
        ).lower()
    except Exception:
        return img

    # Fast-path: already sRGB
    if "srgb" in desc and not any(k in desc for k in ("prophoto", "romm", "adobe", "p3", "2020")):
        return img

    # 1. ProPhoto RGB / ROMM RGB (Lightroom & Photoshop default 16-bit TIFF edit space)
    if "prophoto" in desc or "romm" in desc:
        c = np.clip(img, 0.0, 1.0)
        et = 16.0 / 512.0
        lin_pp = np.where(c < et, c / 16.0, np.power(np.maximum(c, 0.0), 1.8)).astype(np.float32)
        lin_srgb = lin_pp @ _M_PROPHOTO_TO_SRGB.T
        return _linear_to_srgb_f32(lin_srgb)

    # 2. Adobe RGB (1998)
    if "adobe rgb" in desc or "adobergb" in desc:
        c = np.clip(img, 0.0, 1.0)
        lin_ar = np.power(c, 563.0 / 256.0).astype(np.float32)
        lin_srgb = lin_ar @ _M_ADOBE_RGB_TO_SRGB.T
        return _linear_to_srgb_f32(lin_srgb)

    # 3. Display P3 / DCI-P3 (Apple / macOS / iPhone wide gamut)
    if "display p3" in desc or "dci-p3" in desc or " p3" in desc:
        lin_p3 = _srgb_to_linear_f32(img)
        lin_srgb = lin_p3 @ _M_DISPLAY_P3_TO_SRGB.T
        return _linear_to_srgb_f32(lin_srgb)

    # 4. Generic / custom ICC profile fallback via LittleCMS (Pillow ImageCms)
    try:
        srgb_prof = ImageCms.createProfile("sRGB")
        u8 = np.clip(img * 255.0 + 0.5, 0, 255).astype(np.uint8)
        pil_in = Image.fromarray(u8, mode="RGB")
        pil_out = ImageCms.profileToProfile(
            pil_in,
            prof,
            srgb_prof,
            renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
            outputMode="RGB",
        )
        if pil_out is not None:
            return np.asarray(pil_out, dtype=np.float32) / 255.0
    except Exception:
        pass
    return img


def load_image_float32(
    path: Path,
    max_edge: int | None = None,
    raw_settings: RawSettings | None = None,
) -> np.ndarray:
    """
    Decode RAW (16-bit via rawpy with Highlight Reconstruction & CA/Hot-Pixel Clean)
    or standard/16-bit PNG/TIFF image into ICC-managed sRGB float32 array in [0.0, 1.0].
    """
    ext = path.suffix.lower()
    if ext in RAW_EXTENSIONS:
        if rawpy is None:
            raise RuntimeError("rawpy is not installed; cannot decode RAW files.")
        rs = raw_settings or RawSettings()
        hl_map = {
            "clip": rawpy.HighlightMode.Clip,
            "blend": rawpy.HighlightMode.Blend,
            "rebuild": rawpy.HighlightMode.ReconstructDefault,
        }
        fbdd = rawpy.FBDDNoiseReductionMode.Light if rs.hotPixelClean else rawpy.FBDDNoiseReductionMode.Off
        with _RAW_POSTPROCESS_SEM, open_raw_safe(path) as raw:
            rgb16 = raw.postprocess(
                demosaic_algorithm=rawpy.DemosaicAlgorithm.AHD,
                output_bps=16,
                use_camera_wb=True,
                no_auto_bright=True,
                highlight_mode=hl_map.get(rs.highlightMode, rawpy.HighlightMode.Blend),
                fbdd_noise_reduction=fbdd,
                median_filter_passes=1 if rs.hotPixelClean else 0,
                chromatic_aberration=(1.0, 1.0) if not rs.chromaticAberration else None,
                output_color=rawpy.ColorSpace.sRGB,
                gamma=(2.222, 4.5),
            )
        img = rgb16.astype(np.float32)
        del rgb16
        img *= 1.0 / 65535.0
    else:
        # Read embedded ICC profile lazily from header (<1ms) so 16-bit TIFF/PNG/JPEG wide-gamut
        # files (ProPhoto RGB, Adobe RGB, Display P3) are accurately color-managed into sRGB!
        icc_bytes: bytes | None = None
        try:
            with Image.open(path) as hdr_img:
                icc_bytes = hdr_img.info.get("icc_profile")
        except Exception:
            icc_bytes = None

        # Use OpenCV IMREAD_UNCHANGED first to preserve 16-bit PNG / TIFF proxies!
        cv_img = cv2.imdecode(np.fromfile(str(path), dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        if cv_img is not None and cv_img.dtype == np.uint16:
            if cv_img.ndim == 2:
                cv_img = np.stack([cv_img, cv_img, cv_img], axis=-1)
            elif cv_img.shape[2] == 4:
                cv_img = cv2.cvtColor(cv_img, cv2.COLOR_BGRA2RGB)
            else:
                cv_img = cv2.cvtColor(cv_img, cv2.COLOR_BGR2RGB)
            img = cv_img.astype(np.float32)
            del cv_img
            img *= 1.0 / 65535.0
            if icc_bytes:
                img = convert_icc_to_srgb_float32(img, icc_bytes)
        else:
            del cv_img
            with Image.open(path) as pil_img:
                if icc_bytes is None:
                    icc_bytes = pil_img.info.get("icc_profile")
                pil_img = ImageOps.exif_transpose(pil_img)
                rgb8 = pil_img.convert("RGB")
                img = np.array(rgb8, dtype=np.float32)
                img *= 1.0 / 255.0
            if icc_bytes:
                img = convert_icc_to_srgb_float32(img, icc_bytes)

    if max_edge is not None:
        h, w = img.shape[:2]
        long_edge = max(h, w)
        if long_edge > max_edge:
            scale = max_edge / float(long_edge)
            new_w = max(1, int(round(w * scale)))
            new_h = max(1, int(round(h * scale)))
            img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)
    np.clip(img, 0.0, 1.0, out=img)
    return img


def _save_proxy16_png(arr_f32: np.ndarray, out_path: Path, max_dim: int = 2048) -> tuple[int, int]:
    h, w = arr_f32.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        resized = cv2.resize(
            arr_f32,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        resized = arr_f32
    u16_bgr = cv2.cvtColor(np.clip(resized * 65535.0, 0, 65535).astype(np.uint16), cv2.COLOR_RGB2BGR)
    cv2.imwrite(str(out_path), u16_bgr, [cv2.IMWRITE_PNG_COMPRESSION, 1])
    return resized.shape[1], resized.shape[0]


def _save_fast_jpeg_bgr8(bgr8: np.ndarray, out_path: Path, max_dim: int, quality: int = 88) -> tuple[int, int]:
    """Ultra-fast C++ libjpeg-turbo resize + write directly from uint8 BGR (zero float32 overhead)."""
    h, w = bgr8.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        resized = cv2.resize(
            bgr8,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        resized = bgr8
    cv2.imwrite(str(out_path), resized, [cv2.IMWRITE_JPEG_QUALITY, int(quality)])
    return resized.shape[1], resized.shape[0]


def _save_fast_jpeg(arr_f32: np.ndarray, out_path: Path, max_dim: int, quality: int = 88) -> tuple[int, int]:
    h, w = arr_f32.shape[:2]
    if max(h, w) > max_dim:
        scale = max_dim / float(max(h, w))
        resized = cv2.resize(
            arr_f32,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        resized = arr_f32
    u8_bgr = cv2.cvtColor(np.clip(resized * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
    cv2.imwrite(str(out_path), u8_bgr, [cv2.IMWRITE_JPEG_QUALITY, int(quality)])
    return resized.shape[1], resized.shape[0]


def ensure_proxy_and_thumbnail(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    proxy_edge: int = 2048,
    thumb_edge: int = 320,
    raw_settings: RawSettings | None = None,
    force_redecode: bool = False,
) -> tuple[Path, Path, int, int]:
    """
    Phase 50 Ultra-Fast Single-Open Proxy & Thumbnail Generator:
    - For RAW files: opens rawpy.imread ONCE to extract both embedded JPEG preview and exact sensor
      dimensions, then decodes/resizes/saves in C++ uint8 BGR (zero float32 allocation, ~8-15ms/RAW!).
    - Falls back to full decode only if a RAW lacks an embedded preview or for non-RAW images.
    Returns (proxy_path, thumb_path, orig_width, orig_height).
    """
    cache_dir.mkdir(parents=True, exist_ok=True)
    proxy8_path = cache_dir / f"{file_hash}_proxy8.jpg"
    thumb_path = cache_dir / f"{file_hash}_thumb.jpg"

    if not force_redecode and proxy8_path.exists() and thumb_path.exists():
        with Image.open(proxy8_path) as p:
            w, h = p.size
        return proxy8_path, thumb_path, w, h

    orig_w = 0
    orig_h = 0

    if is_raw_file(src_path) and rawpy is not None:
        # Single-open fast path: extract embedded JPEG + sensor dimensions in ONE rawpy.imread!
        try:
            with open_raw_safe(src_path) as raw:
                orig_w = int(raw.sizes.width) or 0
                orig_h = int(raw.sizes.height) or 0
                thumb = raw.extract_thumb()
                bgr8: np.ndarray | None = None
                is_adobe_rgb = False
                if thumb.format == rawpy.ThumbFormat.JPEG:
                    buf = np.frombuffer(thumb.data, dtype=np.uint8)
                    bgr8 = cv2.imdecode(buf, cv2.IMREAD_COLOR)
                    is_adobe_rgb = is_adobe_rgb_embedded_jpeg(thumb.data, src_path)
                elif thumb.format == rawpy.ThumbFormat.BITMAP:
                    arr_t = np.asarray(thumb.data)
                    if arr_t.ndim == 3 and arr_t.shape[2] >= 3:
                        bgr8 = cv2.cvtColor(arr_t[..., :3].astype(np.uint8), cv2.COLOR_RGB2BGR)
                        is_adobe_rgb = is_adobe_rgb_embedded_jpeg(None, src_path)
                if bgr8 is not None and bgr8.size > 0:
                    if orig_w <= 0 or orig_h <= 0:
                        orig_h, orig_w = bgr8.shape[:2]
                    if is_adobe_rgb:
                        # Resize to proxy_edge first if oversized so conversion stays < 4ms
                        bh, bw = bgr8.shape[:2]
                        if max(bh, bw) > proxy_edge:
                            sc = proxy_edge / float(max(bh, bw))
                            bgr8 = cv2.resize(
                                bgr8,
                                (max(1, int(round(bw * sc))), max(1, int(round(bh * sc)))),
                                interpolation=cv2.INTER_AREA,
                            )
                        bgr8 = convert_adobe_rgb_to_srgb_bgr8(bgr8)
                    _save_fast_jpeg_bgr8(bgr8, proxy8_path, max_dim=proxy_edge, quality=88)
                    _save_fast_jpeg_bgr8(bgr8, thumb_path, max_dim=thumb_edge, quality=84)
                    del bgr8
                    return proxy8_path, thumb_path, orig_w, orig_h
        except Exception:
            pass

    full_img = load_image_float32(src_path, max_edge=None, raw_settings=raw_settings)
    orig_h, orig_w = full_img.shape[:2]
    _save_fast_jpeg(full_img, proxy8_path, max_dim=proxy_edge, quality=88)
    _save_fast_jpeg(full_img, thumb_path, max_dim=thumb_edge, quality=84)
    del full_img

    return proxy8_path, thumb_path, orig_w, orig_h


_PROXY16_CACHE_LOCK = threading.Lock()


def _get_proxy16_ram_limit() -> int:
    """Phase 144: Smart Auto-Scale 16-bit RAM cache capacity based on available system RAM."""
    ram_gb = get_available_ram_gb()
    if ram_gb < 6.0:
        return 4
    if ram_gb < 12.0:
        return 8
    return 14


_PROXY16_MAX_ITEMS = _get_proxy16_ram_limit()
_PROXY16_RAM_CACHE: OrderedDict[tuple[str, int, str, int], tuple[int, int, bytes, str]] = OrderedDict()
# Phase 64 + Phase 67: Separate 2-item RAM LRU for >3200px 1:1 Zoom buffers so 120-144MB buffers
# never evict the fast 2048px Filmstrip browsing cache or bloat disk with 150MB .npy files.
_FULL16_MAX_ITEMS = 2
_FULL16_RAM_CACHE: OrderedDict[tuple[str, int, str, int], tuple[int, int, bytes, str]] = OrderedDict()
# Phase 126: 1-slot Native Full-Resolution float16 array cache for instant (<5ms) Lightroom-style 1:1 Viewport Tiles
_NATIVE_TILE_CACHE: OrderedDict[tuple[str, str], tuple[np.ndarray, str]] = OrderedDict()
# Phase 127 + 128: 1-slot Lightweight Bayer Sensor Cache (~30-40MB uint16) + AAHD Persistent Disk Chunk Cache
_BAYER_RAW_CACHE: OrderedDict[str, dict[str, Any]] = OrderedDict()
_BAYER_RAW_LOCK = threading.Lock()
CHUNK_DISK_DIR_NAME = "chunks_v7"
LEGACY_CHUNK_DISK_DIRS = ("chunks_v6",)
_PROXY16_STATS = {"hits": 0, "misses": 0}


_DISK_CACHE_LIMIT_GB: float = 10.0
_LAST_AUTO_PRUNE_TS: float = 0.0
_AUTO_PRUNE_LOCK = threading.Lock()


def set_disk_cache_limit_gb(limit_gb: float) -> None:
    """Configure the active disk cache size limit in GiB (0 = unlimited)."""
    global _DISK_CACHE_LIMIT_GB
    _DISK_CACHE_LIMIT_GB = max(0.0, float(limit_gb))


def get_disk_cache_limit_gb() -> float:
    return float(_DISK_CACHE_LIMIT_GB)


def _classify_cache_file(
    name: str,
    active_hashes: set[str] | None = None,
    active_vc_ids: set[str] | None = None,
) -> str:
    """Classify a file inside .lumina_cache into: 'raw16' | 'proxiesThumbs' | 'aiMasks' | 'staleOrphan'."""
    if name.endswith("_proxy16.png") or name.endswith("_linear16.npy"):
        return "staleOrphan"
    if "_linear16_" in name and name.endswith(".npy") and f"_linear16_{LINEAR16_CACHE_VER}" not in name:
        return "staleOrphan"
    if (
        name.endswith("_cam_curve256.npy")
        or name.endswith("_cam_curve256_v2.npy")
        or name.endswith("_cam_curve256_v3.npy")
        or name.endswith("_cam_curve256_v4.npy")
        or name.endswith("_cam_curve256_v5.npy")
        or name.endswith("_cam_curve256_v6.npy")
        or name.endswith("_cam_curve256_v7.npy")
    ):
        return "staleOrphan"

    if name.endswith("_edited_thumb.jpg"):
        if active_vc_ids is not None:
            vc_id = name[: -len("_edited_thumb.jpg")]
            if vc_id not in active_vc_ids:
                return "staleOrphan"
        return "proxiesThumbs"

    if name.startswith("fs_"):
        return "proxiesThumbs"

    if active_hashes is not None:
        prefix = name.split("_", 1)[0]
        if len(prefix) >= 16 and prefix not in active_hashes:
            return "staleOrphan"

    if f"_linear16_{LINEAR16_CACHE_VER}" in name and name.endswith(".npy"):
        return "raw16"
    if name.endswith(".f16"):
        return "raw16"
    if "_ai_mask" in name or "_ai_cache" in name or "_mask_" in name:
        return "aiMasks"
    return "proxiesThumbs"


def get_proxy_cache_stats(
    cache_dir: Path,
    *,
    active_hashes: set[str] | None = None,
    active_vc_ids: set[str] | None = None,
    default_cache_dir: Path | None = None,
    disk_limit_gb: float | None = None,
) -> dict[str, Any]:
    """Return live RAM LRU & categorized Disk cache statistics + drive free space."""
    with _PROXY16_CACHE_LOCK:
        ram_items = len(_PROXY16_RAM_CACHE) + len(_FULL16_RAM_CACHE) + len(_NATIVE_TILE_CACHE)
        ram_bytes = (
            sum(len(v[2]) for v in _PROXY16_RAM_CACHE.values())
            + sum(len(v[2]) for v in _FULL16_RAM_CACHE.values())
            + sum(int(v[0].nbytes) for v in _NATIVE_TILE_CACHE.values())
        )
        hits = int(_PROXY16_STATS["hits"])
        misses = int(_PROXY16_STATS["misses"])
    with _BAYER_RAW_LOCK:
        ram_items += len(_BAYER_RAW_CACHE)
        ram_bytes += sum(int(v["raw_vis"].nbytes) for v in _BAYER_RAW_CACHE.values())

    disk_files = 0
    disk_bytes = 0
    cat_counts = {"raw16": 0, "proxiesThumbs": 0, "aiMasks": 0, "staleOrphan": 0}
    cat_bytes = {"raw16": 0, "proxiesThumbs": 0, "aiMasks": 0, "staleOrphan": 0}

    if cache_dir.exists():
        def _scan_dir(d: Path) -> None:
            nonlocal disk_files, disk_bytes
            for p in d.iterdir():
                if p.is_file():
                    try:
                        sz = p.stat().st_size
                    except OSError:
                        continue
                    disk_files += 1
                    disk_bytes += sz
                    cat = _classify_cache_file(p.name, active_hashes, active_vc_ids)
                    cat_counts[cat] += 1
                    cat_bytes[cat] += sz
        _scan_dir(cache_dir)
        chunks_dir = cache_dir / CHUNK_DISK_DIR_NAME
        if chunks_dir.is_dir():
            _scan_dir(chunks_dir)
        for leg_name in LEGACY_CHUNK_DISK_DIRS:
            leg_dir = cache_dir / leg_name
            if leg_dir.is_dir():
                for p in leg_dir.iterdir():
                    if p.is_file():
                        try:
                            sz = p.stat().st_size
                        except OSError:
                            continue
                        disk_files += 1
                        disk_bytes += sz
                        cat_counts["staleOrphan"] += 1
                        cat_bytes["staleOrphan"] += sz

    drive_free_gb = 0.0
    try:
        probe = cache_dir if cache_dir.exists() else cache_dir.parent
        usage = shutil.disk_usage(probe)
        drive_free_gb = round(usage.free / float(1024 ** 3), 2)
    except Exception:
        drive_free_gb = 0.0

    total_req = hits + misses
    hit_rate = round((hits / total_req) * 100.0, 1) if total_req > 0 else 0.0
    eff_limit = _DISK_CACHE_LIMIT_GB if disk_limit_gb is None else float(disk_limit_gb)
    def_dir_str = str(default_cache_dir) if default_cache_dir is not None else str(cache_dir)
    is_custom = False
    if default_cache_dir is not None:
        try:
            is_custom = cache_dir.resolve() != default_cache_dir.resolve()
        except Exception:
            is_custom = str(cache_dir) != str(default_cache_dir)

    return {
        "ramItems": ram_items,
        "ramMaxItems": _PROXY16_MAX_ITEMS,
        "ramMb": round(ram_bytes / (1024 * 1024), 2),
        "ramHits": hits,
        "ramMisses": misses,
        "hitRatePct": hit_rate,
        "diskFiles": disk_files,
        "diskMb": round(disk_bytes / (1024 * 1024), 2),
        "cacheDir": str(cache_dir),
        "defaultCacheDir": def_dir_str,
        "isCustomDir": is_custom,
        "diskLimitGb": eff_limit,
        "driveFreeGb": drive_free_gb,
        "breakdown": {
            k: {
                "files": cat_counts[k],
                "mb": round(cat_bytes[k] / (1024 * 1024), 2),
            }
            for k in ("raw16", "proxiesThumbs", "aiMasks", "staleOrphan")
        },
    }


def prune_disk_cache(
    cache_dir: Path,
    max_gb: float | None = None,
    *,
    active_hashes: set[str] | None = None,
    active_vc_ids: set[str] | None = None,
) -> dict[str, Any]:
    """Smart LRU Disk Cache Auto-Prune:
    1. Always deletes stale old-version & orphaned files first.
    2. If still over max_gb, evicts oldest-modified 16-bit RAW & AI Mask files down to 90% of cap.
    3. ALWAYS protects Thumbnails & Proxies (_thumb.jpg, _proxy8.jpg, _edited_thumb.jpg, curves).
    """
    cap_gb = _DISK_CACHE_LIMIT_GB if max_gb is None else float(max_gb)
    if cap_gb <= 0.0 or not cache_dir.exists():
        return {"prunedFiles": 0, "freedMb": 0.0}

    limit_bytes = int(cap_gb * (1024 ** 3))
    target_bytes = int(limit_bytes * 0.90)

    entries: list[tuple[Path, int, float, str]] = []
    total_bytes = 0
    scan_dirs = [cache_dir]
    chunks_dir = cache_dir / CHUNK_DISK_DIR_NAME
    if chunks_dir.is_dir():
        scan_dirs.append(chunks_dir)
    for d in scan_dirs:
        for p in d.iterdir():
            if not p.is_file():
                continue
            try:
                st = p.stat()
            except OSError:
                continue
            cat = _classify_cache_file(p.name, active_hashes, active_vc_ids)
            entries.append((p, st.st_size, st.st_mtime, cat))
            total_bytes += st.st_size
    for leg_name in LEGACY_CHUNK_DISK_DIRS:
        leg_dir = cache_dir / leg_name
        if leg_dir.is_dir():
            for p in leg_dir.iterdir():
                if not p.is_file():
                    continue
                try:
                    st = p.stat()
                except OSError:
                    continue
                entries.append((p, st.st_size, st.st_mtime, "staleOrphan"))
                total_bytes += st.st_size

    if total_bytes <= limit_bytes:
        return {"prunedFiles": 0, "freedMb": 0.0}

    pruned_files = 0
    freed_bytes = 0

    # Priority 1: Remove stale old versions & orphans first
    for p, sz, _mt, cat in entries:
        if cat == "staleOrphan":
            try:
                p.unlink(missing_ok=True)
                total_bytes -= sz
                freed_bytes += sz
                pruned_files += 1
            except OSError:
                pass

    # Priority 2: Evict oldest LRU raw16 & aiMasks until <= 90% of cap (protecting proxiesThumbs!)
    if total_bytes > target_bytes:
        evictable = [e for e in entries if e[3] in ("raw16", "aiMasks")]
        evictable.sort(key=lambda e: e[2])  # oldest mtime first
        for p, sz, _mt, _cat in evictable:
            if total_bytes <= target_bytes:
                break
            try:
                p.unlink(missing_ok=True)
                total_bytes -= sz
                freed_bytes += sz
                pruned_files += 1
            except OSError:
                pass

    return {
        "prunedFiles": pruned_files,
        "freedMb": round(freed_bytes / (1024 * 1024), 2),
    }


def maybe_auto_prune_disk_cache(cache_dir: Path) -> None:
    """Throttled (max once per 30s) background check to keep disk cache within _DISK_CACHE_LIMIT_GB."""
    global _LAST_AUTO_PRUNE_TS
    if _DISK_CACHE_LIMIT_GB <= 0.0:
        return
    now = time.monotonic()
    with _AUTO_PRUNE_LOCK:
        if now - _LAST_AUTO_PRUNE_TS < 30.0:
            return
        _LAST_AUTO_PRUNE_TS = now
    try:
        prune_disk_cache(cache_dir, _DISK_CACHE_LIMIT_GB)
    except Exception:
        pass


def relocate_disk_cache(
    old_dir: Path,
    new_dir: Path,
    *,
    move_existing: bool = True,
    delete_old: bool = False,
) -> dict[str, Any]:
    """Validate target directory and optionally move existing cache files across drives safely."""
    new_dir.mkdir(parents=True, exist_ok=True)
    probe = new_dir / ".lumina_write_test"
    try:
        probe.write_bytes(b"ok")
        probe.unlink(missing_ok=True)
    except Exception as exc:
        raise RuntimeError(f"Cache folder is not writable: {new_dir} ({exc})") from exc

    moved_files = 0
    moved_bytes = 0
    deleted_old_files = 0

    same_dir = False
    try:
        same_dir = old_dir.resolve() == new_dir.resolve()
    except Exception:
        same_dir = str(old_dir) == str(new_dir)

    if not same_dir and old_dir.exists():
        if move_existing:
            for p in list(old_dir.iterdir()):
                if not p.is_file():
                    continue
                dest = new_dir / p.name
                try:
                    sz = p.stat().st_size
                    if dest.exists():
                        p.unlink(missing_ok=True)
                    else:
                        shutil.move(str(p), str(dest))
                    moved_files += 1
                    moved_bytes += sz
                except OSError:
                    pass
        elif delete_old:
            for p in list(old_dir.iterdir()):
                if not p.is_file():
                    continue
                try:
                    p.unlink(missing_ok=True)
                    deleted_old_files += 1
                except OSError:
                    pass

    return {
        "movedFiles": moved_files,
        "movedMb": round(moved_bytes / (1024 * 1024), 2),
        "deletedOldFiles": deleted_old_files,
    }


def trim_proxy_ram_cache(keep_items: int = 2) -> int:
    """Evict oldest RAM LRU proxy16 entries to free RAM during heavy batch export (disk cache stays intact)."""
    keep = max(0, int(keep_items))
    evicted = 0
    with _PROXY16_CACHE_LOCK:
        while len(_PROXY16_RAM_CACHE) > keep:
            _PROXY16_RAM_CACHE.popitem(last=False)
            evicted += 1
        evicted += len(_FULL16_RAM_CACHE) + len(_NATIVE_TILE_CACHE)
        _FULL16_RAM_CACHE.clear()
        _NATIVE_TILE_CACHE.clear()
    with _BAYER_RAW_LOCK:
        evicted += len(_BAYER_RAW_CACHE)
        _BAYER_RAW_CACHE.clear()
    return evicted


# Phase 125: Versioned linear16 disk cache tag — Capture One Sensor-Deterministic Engine v6 (DHT/DCB + Base Characteristics)
LINEAR16_CACHE_VER = "v7"


def linear16_cache_path(cache_dir: Path, file_hash: str, max_edge: int = 2048) -> Path:
    if int(max_edge) > 2048:
        return cache_dir / f"{file_hash}_linear16_{LINEAR16_CACHE_VER}_{int(max_edge)}.npy"
    return cache_dir / f"{file_hash}_linear16_{LINEAR16_CACHE_VER}.npy"


def evict_proxy16_ram_cache(file_hash: str) -> int:
    """Evict all cached RAM LRU entries for a specific file_hash (used on force RAW re-decode)."""
    removed = 0
    with _PROXY16_CACHE_LOCK:
        for cache in (_PROXY16_RAM_CACHE, _FULL16_RAM_CACHE):
            for k in [key for key in cache.keys() if key[0] == file_hash]:
                cache.pop(k, None)
                removed += 1
        for k in [key for key in _NATIVE_TILE_CACHE.keys() if key[0] == file_hash]:
            _NATIVE_TILE_CACHE.pop(k, None)
            removed += 1
    with _BAYER_RAW_LOCK:
        if file_hash in _BAYER_RAW_CACHE:
            _BAYER_RAW_CACHE.pop(file_hash, None)
            removed += 1
    return removed


def _write_proxy8_and_thumb_from_linear(
    img_lin: np.ndarray,
    cache_dir: Path,
    file_hash: str,
) -> tuple[Path, Path]:
    """Phase 122 Single-Pass Helper: Write proxy8.jpg (<=1600px) & thumb.jpg (<=420px) directly
    from an already-decoded float32 linear RAW buffer without triggering a 2nd rawpy decode."""
    proxy8_path = cache_dir / f"{file_hash}_proxy8.jpg"
    thumb_path = cache_dir / f"{file_hash}_thumb.jpg"
    h, w = img_lin.shape[:2]
    if max(h, w) > 1600:
        sc = 1600.0 / float(max(h, w))
        work = cv2.resize(img_lin, (max(1, int(round(w * sc))), max(1, int(round(h * sc)))), interpolation=cv2.INTER_AREA)
    else:
        work = img_lin
    # Soft filmic highlight roll-off + sRGB OETF
    lin = np.maximum(work, 0.0)
    hi = np.maximum(lin - 0.85, 0.0)
    rolled = np.where(lin > 0.85, 0.85 + hi / (1.0 + hi * 1.15), lin)
    rolled = np.clip(rolled, 0.0, 1.0)
    srgb = np.where(rolled <= 0.0031308, rolled * 12.92, 1.055 * np.power(np.maximum(rolled, 1e-7), 1.0 / 2.4) - 0.055)
    u8_rgb = np.clip(srgb * 255.0 + 0.5, 0, 255).astype(np.uint8)
    bgr = cv2.cvtColor(u8_rgb, cv2.COLOR_RGB2BGR)
    cv2.imwrite(str(proxy8_path), bgr, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
    th, tw = bgr.shape[:2]
    if max(th, tw) > 420:
        tsc = 420.0 / float(max(th, tw))
        tbgr = cv2.resize(bgr, (max(1, int(round(tw * tsc))), max(1, int(round(th * tsc)))), interpolation=cv2.INTER_AREA)
    else:
        tbgr = bgr
    cv2.imwrite(str(thumb_path), tbgr, [int(cv2.IMWRITE_JPEG_QUALITY), 82])
    return proxy8_path, thumb_path


def ensure_develop_preview_16bit(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    raw_settings: RawSettings | None = None,
    max_edge: int = 2048,
    force_redecode: bool = False,
    precompute_camera_match: bool = True,
    also_write_proxy8: bool = False,
) -> Path | None:
    """
    Phase 49 + Phase 105 + Phase 112 (Capture One / Lightroom-style Import Preview & RAW Re-decode):
    Pre-generate the 2048px 16-bit Scene-Referred Linear RAW Develop cache ({file_hash}_linear16_v5.npy)
    and Camera Match tone curve ({file_hash}_cam_curve256_v3.npy) on disk so opening any RAW in Develop
    is 0ms instant! Supports force_redecode=True to purge stale disk + RAM LRU caches and re-decode.
    Does NOT push into _PROXY16_RAM_CACHE so importing 100+ RAW files stays flat in RAM.
    """
    if not is_raw_file(src_path):
        return None
    cache_dir.mkdir(parents=True, exist_ok=True)
    lin_cache = linear16_cache_path(cache_dir, file_hash, max_edge)

    if force_redecode:
        evict_proxy16_ram_cache(file_hash)
        for stale in (
            lin_cache,
            cache_dir / f"{file_hash}_linear16.npy",
            cache_dir / f"{file_hash}_cam_curve256_v8.npy",
            cache_dir / f"{file_hash}_cam_curve256_v7.npy",
            cache_dir / f"{file_hash}_cam_curve256_v6.npy",
            cache_dir / f"{file_hash}_cam_curve256_v5.npy",
            cache_dir / f"{file_hash}_cam_curve256_v4.npy",
            cache_dir / f"{file_hash}_cam_curve256_v3.npy",
            cache_dir / f"{file_hash}_cam_curve256_v2.npy",
            cache_dir / f"{file_hash}_cam_curve256.npy",
        ):
            stale.unlink(missing_ok=True)
        chunks_dir = cache_dir / CHUNK_DISK_DIR_NAME
        if chunks_dir.is_dir():
            for cf in chunks_dir.glob(f"{file_hash}_*.f16"):
                cf.unlink(missing_ok=True)

    need_linear_decode = True
    if not force_redecode and lin_cache.exists():
        try:
            arr_meta = np.load(lin_cache, mmap_mode="r")
            if max(arr_meta.shape[:2]) >= int(max_edge) - 8:
                need_linear_decode = False
            del arr_meta
        except Exception:
            pass

    if need_linear_decode:
        img_f32 = load_raw_linear_scene(src_path, max_edge=max_edge, raw_settings=raw_settings)
        try:
            np.save(lin_cache, img_f32.astype(np.float16))
            if also_write_proxy8:
                _write_proxy8_and_thumb_from_linear(img_f32, cache_dir, file_hash)
            maybe_auto_prune_disk_cache(cache_dir)
        finally:
            del img_f32
    elif also_write_proxy8 and lin_cache.exists():
        loaded_lin = np.load(lin_cache).astype(np.float32)
        try:
            _write_proxy8_and_thumb_from_linear(loaded_lin, cache_dir, file_hash)
        finally:
            del loaded_lin

    if precompute_camera_match:
        cam_curve_v8 = cache_dir / f"{file_hash}_cam_curve256_v8.npy"
        if force_redecode or not cam_curve_v8.exists():
            try:
                from app.core.camera_profiles import get_camera_profile_params

                get_camera_profile_params(
                    "camera_match",
                    src_path=src_path,
                    cache_dir=cache_dir,
                    file_hash=file_hash,
                )
            except Exception:
                pass

    return lin_cache


def clear_proxy_cache(
    cache_dir: Path,
    *,
    clear_disk: bool = False,
    scope: str | None = None,
    active_hashes: set[str] | None = None,
    active_vc_ids: set[str] | None = None,
    default_cache_dir: Path | None = None,
) -> dict[str, Any]:
    """Clear RAM LRU proxy16 cache and/or selective Disk cache categories:
    scope: 'ram' | 'stale' | 'raw16' | 'ai_masks' | 'all_disk' (backward-compatible with clear_disk=True).
    """
    eff_scope = scope or ("raw16" if clear_disk else "ram")
    cleared_ram = 0
    if eff_scope in ("ram", "raw16", "all_disk"):
        with _PROXY16_CACHE_LOCK:
            cleared_ram = len(_PROXY16_RAM_CACHE) + len(_FULL16_RAM_CACHE) + len(_NATIVE_TILE_CACHE)
            _PROXY16_RAM_CACHE.clear()
            _FULL16_RAM_CACHE.clear()
            _NATIVE_TILE_CACHE.clear()
            _PROXY16_STATS["hits"] = 0
            _PROXY16_STATS["misses"] = 0
        with _BAYER_RAW_LOCK:
            cleared_ram += len(_BAYER_RAW_CACHE)
            _BAYER_RAW_CACHE.clear()

    cleared_disk = 0
    freed_bytes = 0
    if eff_scope != "ram" and cache_dir.exists():
        scan_paths: list[Path] = list(cache_dir.iterdir())
        chunks_dir = cache_dir / CHUNK_DISK_DIR_NAME
        if chunks_dir.is_dir():
            scan_paths.extend(chunks_dir.iterdir())
        for leg_name in LEGACY_CHUNK_DISK_DIRS:
            leg_dir = cache_dir / leg_name
            if leg_dir.is_dir():
                scan_paths.extend(leg_dir.iterdir())
        for p in scan_paths:
            if not p.is_file():
                continue
            cat = _classify_cache_file(p.name, active_hashes, active_vc_ids)
            should_delete = (
                eff_scope == "all_disk"
                or (eff_scope == "stale" and cat == "staleOrphan")
                or (eff_scope == "raw16" and cat in ("raw16", "staleOrphan"))
                or (eff_scope == "ai_masks" and cat == "aiMasks")
            )
            if should_delete:
                try:
                    sz = p.stat().st_size
                    p.unlink()
                    cleared_disk += 1
                    freed_bytes += sz
                except OSError:
                    pass

    stats = get_proxy_cache_stats(
        cache_dir,
        active_hashes=active_hashes,
        active_vc_ids=active_vc_ids,
        default_cache_dir=default_cache_dir,
    )
    stats["clearedRamItems"] = cleared_ram
    stats["clearedDiskFiles"] = cleared_disk
    stats["freedMb"] = round(freed_bytes / (1024 * 1024), 2)
    return stats


def _pack_float16_bytes(img_f32: np.ndarray, channels: int, clip_max: float = 65000.0) -> bytes:
    """Pack RGB float32 array into contiguous float16 bytes (3-ch RGB16F = 25% smaller & zero 4-ch copy)."""
    clipped = np.clip(img_f32, 0.0, clip_max)
    if channels == 3:
        return np.ascontiguousarray(clipped.astype(np.float16)).tobytes()
    h, w = img_f32.shape[:2]
    rgba = np.ones((h, w, 4), dtype=np.float16)
    rgba[..., :3] = clipped.astype(np.float16)
    return rgba.tobytes()


def load_proxy16_rgba_float16(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    raw_settings: RawSettings | None = None,
    max_edge: int = 2048,
    force_redecode: bool = False,
    channels: int = 4,
) -> tuple[int, int, bytes, str]:
    """
    For RAW files: returns TRUE UNCLIPPED Scene-Referred Linear float16 RGB/RGBA [0.0 .. 4.0+]
    cached in RAM LRU (12 items) + disk {file_hash}_linear16_v3.npy so WebGL2 Develop switching is instant!
    For standard images: returns sRGB float16 RGB/RGBA [0.0 .. 1.0].
    Returns (width, height, float16_bytes, encoding: "linear" | "srgb").
    """
    ch = 3 if int(channels) == 3 else 4
    profile_key = (
        f"{raw_settings.highlightMode}:{int(raw_settings.chromaticAberration)}:{int(raw_settings.hotPixelClean)}"
        if raw_settings is not None
        else "default"
    )
    cache_key = (file_hash, int(max_edge), profile_key, ch)
    is_full_zoom = int(max_edge) > 3200
    target_cache = _FULL16_RAM_CACHE if is_full_zoom else _PROXY16_RAM_CACHE
    target_limit = _FULL16_MAX_ITEMS if is_full_zoom else _get_proxy16_ram_limit()

    if not force_redecode:
        with _PROXY16_CACHE_LOCK:
            cached = target_cache.get(cache_key)
            if cached is None and is_full_zoom:
                # Phase 67: Reuse piggybacked/pre-warmed 1:1 buffer if same photo+profile+channels
                # and cached resolution already satisfies the requested max_edge!
                for k, v in list(target_cache.items()):
                    if k[0] == file_hash and k[2] == profile_key and k[3] == ch:
                        cw, c_h = v[0], v[1]
                        if max(cw, c_h) <= int(max_edge) and (k[1] >= int(max_edge) or max(cw, c_h) >= int(max_edge) - 32):
                            cached = v
                            target_cache.move_to_end(k)
                            break
            if cached is not None:
                if cache_key in target_cache:
                    target_cache.move_to_end(cache_key)
                _PROXY16_STATS["hits"] += 1
                return cached
            _PROXY16_STATS["misses"] += 1

    cache_dir.mkdir(parents=True, exist_ok=True)
    if is_raw_file(src_path):
        # Phase 34 + Phase 64 + Phase 65: Versioned v3 disk cache up to 3200px; >3200px stays RAM-only
        lin_cache = linear16_cache_path(cache_dir, file_hash, max_edge)
        img_f32: np.ndarray | None = None
        fast_result: tuple[int, int, bytes, str] | None = None
        if not is_full_zoom and not force_redecode and lin_cache.exists():
            loaded_raw = np.load(lin_cache)
            lh, lw = loaded_raw.shape[:2]
            if max(lh, lw) >= int(max_edge) - 8:
                # Phase 144: Zero-copy float16 fast-path (skips float16->float32->float16 round-trip!)
                if loaded_raw.dtype == np.float16 and loaded_raw.ndim == 3 and loaded_raw.shape[2] == 3 and max(lh, lw) <= int(max_edge):
                    if ch == 3:
                        fast_result = (lw, lh, np.ascontiguousarray(loaded_raw).tobytes(), "linear")
                    else:
                        rgba = np.ones((lh, lw, 4), dtype=np.float16)
                        rgba[..., :3] = loaded_raw
                        fast_result = (lw, lh, rgba.tobytes(), "linear")
                else:
                    img_f32 = loaded_raw.astype(np.float32)
        if fast_result is not None:
            result = fast_result
        else:
            if img_f32 is None:
                # Phase 122: Decode directly at requested max_edge (never silently decode 6144px during Fit browsing!).
                # 1:1 full-resolution DCB decode runs strictly on-demand when the user zooms into 100%.
                img_f32 = load_raw_linear_scene(src_path, max_edge=int(max_edge), raw_settings=raw_settings)
                if not is_full_zoom:
                    np.save(lin_cache, img_f32.astype(np.float16))
                    maybe_auto_prune_disk_cache(cache_dir)
            h, w = img_f32.shape[:2]
            if max(h, w) > max_edge:
                scale = max_edge / float(max(h, w))
                interp = cv2.INTER_LANCZOS4 if scale >= 0.45 else cv2.INTER_AREA
                img_f32 = cv2.resize(
                    img_f32,
                    (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                    interpolation=interp,
                )
                h, w = img_f32.shape[:2]
            result = (w, h, _pack_float16_bytes(img_f32, ch, clip_max=65000.0), "linear")
    else:
        # Phase 31: Load directly from source file (or cached proxy8) without bloated 16-bit PNGs
        load_src = src_path if src_path.exists() else (cache_dir / f"{file_hash}_proxy8.jpg")
        if not load_src.exists():
            proxy_p, _, _, _ = ensure_proxy_and_thumbnail(src_path, cache_dir, file_hash, raw_settings=raw_settings)
            load_src = proxy_p
        img_f32 = load_image_float32(load_src, max_edge=max_edge)
        h, w = img_f32.shape[:2]
        result = (w, h, _pack_float16_bytes(img_f32, ch, clip_max=1.0), "srgb")

    with _PROXY16_CACHE_LOCK:
        target_cache[cache_key] = result
        target_cache.move_to_end(cache_key)
        while len(target_cache) > target_limit:
            target_cache.popitem(last=False)

    return result


def load_tile16_rgb_float16(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    x: float,
    y: float,
    w: float,
    h: float,
    raw_settings: RawSettings | None = None,
    max_edge: int = 2048,
) -> tuple[int, int, float, float, float, float, int, int, bytes, str]:
    """
    Phase 126 Lightroom-Style Viewport-Tile 1:1 Sharpness:
    Slices an exact native-resolution ROI (x, y, w, h in [0..1]) from the full-res sensor decode
    cached in 1-slot _NATIVE_TILE_CACHE (float16) so subsequent pans take <5ms and transfer ~6-10 MB
    instead of 144 MB while delivering true 100% native pixel sharpness even on 45-60MP RAW files!
    Returns (tile_w, tile_h, rx, ry, rw, rh, full_w, full_h, rgb16_bytes, encoding).
    """
    rs = raw_settings or RawSettings()
    raw_sig = f"{rs.highlightMode}:{int(rs.chromaticAberration)}:{int(rs.hotPixelClean)}"
    cache_key = (file_hash, raw_sig)

    native_arr: np.ndarray | None = None
    encoding = "linear"
    with _PROXY16_CACHE_LOCK:
        hit = _NATIVE_TILE_CACHE.get(cache_key)
        if hit is not None:
            native_arr, encoding = hit
            _NATIVE_TILE_CACHE.move_to_end(cache_key)

    if native_arr is None:
        if is_raw_file(src_path):
            full_f32 = load_raw_linear_scene(src_path, max_edge=None, raw_settings=rs)
            native_arr = np.clip(full_f32, 0.0, 65000.0).astype(np.float16)
            del full_f32
            encoding = "linear"
        else:
            load_src = src_path if src_path.exists() else (cache_dir / f"{file_hash}_proxy8.jpg")
            full_f32 = load_image_float32(load_src, max_edge=None)
            native_arr = np.clip(full_f32, 0.0, 1.0).astype(np.float16)
            del full_f32
            encoding = "srgb"
        with _PROXY16_CACHE_LOCK:
            _NATIVE_TILE_CACHE.clear()
            _NATIVE_TILE_CACHE[cache_key] = (native_arr, encoding)

    full_h, full_w = int(native_arr.shape[0]), int(native_arr.shape[1])
    cx0 = max(0.0, min(0.99, float(x)))
    cy0 = max(0.0, min(0.99, float(y)))
    cx1 = max(cx0 + 0.01, min(1.0, cx0 + max(0.01, float(w))))
    cy1 = max(cy0 + 0.01, min(1.0, cy0 + max(0.01, float(h))))

    px0 = max(0, min(full_w - 2, int(np.floor(cx0 * full_w))))
    py0 = max(0, min(full_h - 2, int(np.floor(cy0 * full_h))))
    px1 = max(px0 + 2, min(full_w, int(np.ceil(cx1 * full_w))))
    py1 = max(py0 + 2, min(full_h, int(np.ceil(cy1 * full_h))))

    rx = px0 / float(full_w)
    ry = py0 / float(full_h)
    rw = (px1 - px0) / float(full_w)
    rh = (py1 - py0) / float(full_h)

    tile = native_arr[py0:py1, px0:px1]
    th, tw = int(tile.shape[0]), int(tile.shape[1])
    cap = max(256, int(max_edge))
    if max(tw, th) > cap:
        sc = cap / float(max(tw, th))
        nw = max(2, int(round(tw * sc)))
        nh = max(2, int(round(th * sc)))
        tile_f32 = cv2.resize(tile.astype(np.float32), (nw, nh), interpolation=cv2.INTER_AREA)
        tile_f16 = np.ascontiguousarray(np.clip(tile_f32, 0.0, 65000.0).astype(np.float16))
        del tile_f32
        tw, th = nw, nh
    else:
        tile_f16 = np.ascontiguousarray(tile)

    return tw, th, rx, ry, rw, rh, full_w, full_h, tile_f16.tobytes(), encoding


def warm_full_proxy16(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    raw_settings: RawSettings | None = None,
    max_edge: int = 4096,
) -> tuple[int, int]:
    """Phase 67 + 130: Silently pre-warm _FULL16_RAM_CACHE (4096px RGB16F) in backend RAM
    so zooming into Classic 4096px WebGL2 1:1 is ~10ms instant with zero double-decode."""
    w, h, _raw_bytes, _enc = load_proxy16_rgba_float16(
        src_path,
        cache_dir,
        file_hash,
        max_edge=max(2048, min(int(max_edge), 4096)),
        raw_settings=raw_settings,
        channels=3,
    )
    return w, h


# ---------------------------------------------------------------------------
# Phase 127: Lightroom-Style Adaptive Chunked 1:1 Engine
#   - Adaptive Grid: 512px (<= 24.5MP) / 768px (> 24.5MP)
#   - Hybrid 2-Stage: Local Bayer Chunk Demosaic (~25ms) + Background LibRaw DHT
#   - Persistent Disk Chunk Cache (chunks_v6/*.f16) with atomic writes
# ---------------------------------------------------------------------------

import struct

_XYZ_D65_TO_D50_BRADFORD = np.array(
    [
        [1.0478112, 0.0228866, -0.0501270],
        [0.0295424, 0.9904844, -0.0170491],
        [-0.0092345, 0.0150436, 0.7521316],
    ],
    dtype=np.float32,
)
_XYZ_D50_TO_PROPHOTO = np.array(
    [
        [1.3459433, -0.2556075, -0.0511118],
        [-0.5445989, 1.5081673, 0.0205351],
        [0.0000000, 0.0000000, 1.2118128],
    ],
    dtype=np.float32,
)
_BAYER_TO_CV_CODE = {
    "RGGB": cv2.COLOR_BAYER_BG2RGB_EA,
    "BGGR": cv2.COLOR_BAYER_RG2RGB_EA,
    "GRBG": cv2.COLOR_BAYER_GB2RGB_EA,
    "GBRG": cv2.COLOR_BAYER_GR2RGB_EA,
}
_CHUNK_HEADER_FMT = "<IIIIII"
_CHUNK_HEADER_SIZE = struct.calcsize(_CHUNK_HEADER_FMT)
_BAYER_LOAD_LOCK = threading.Lock()


def get_adaptive_chunk_size(full_w: int, full_h: int) -> int:
    """Adaptive Lightroom-style chunk grid: 512px for <=24.5MP sensors, 768px for >24.5MP."""
    return 512 if (int(full_w) * int(full_h)) <= 24_500_000 else 768


def _chunk_disk_path(cache_dir: Path, file_hash: str, raw_sig: str, chunk_size: int, cx: int, cy: int) -> Path:
    safe_sig = raw_sig.replace(":", "_")
    return cache_dir / CHUNK_DISK_DIR_NAME / f"{file_hash}_{safe_sig}_c{int(chunk_size)}_{int(cx)}_{int(cy)}.f16"


def _read_disk_chunk(path: Path) -> tuple[int, int, int, int, str, bytes] | None:
    if not path.is_file():
        return None
    try:
        raw_bytes = path.read_bytes()
        if len(raw_bytes) < _CHUNK_HEADER_SIZE:
            return None
        tw, th, full_w, full_h, enc_code, _src_code = struct.unpack_from(_CHUNK_HEADER_FMT, raw_bytes, 0)
        payload = raw_bytes[_CHUNK_HEADER_SIZE:]
        if tw <= 0 or th <= 0 or len(payload) != tw * th * 3 * 2:
            return None
        encoding = "linear" if enc_code == 1 else "srgb"
        return tw, th, full_w, full_h, encoding, payload
    except OSError:
        return None


def _write_disk_chunk(
    path: Path,
    tw: int,
    th: int,
    full_w: int,
    full_h: int,
    encoding: str,
    payload: bytes,
    src_code: int = 2,
) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        enc_code = 1 if encoding == "linear" else 0
        hdr = struct.pack(_CHUNK_HEADER_FMT, int(tw), int(th), int(full_w), int(full_h), enc_code, int(src_code))
        tmp = path.with_suffix(f".tmp.{threading.get_ident()}")
        tmp.write_bytes(hdr + payload)
        tmp.replace(path)
    except OSError:
        pass


def _get_or_load_bayer_raw(src_path: Path, file_hash: str) -> dict[str, Any] | None:
    """Load lightweight Bayer raw_image_visible (~30-40MB uint16) + camera color metadata into 1-slot cache.
    Returns None for non-Bayer sensors (e.g. Fujifilm X-Trans 6x6, Foveon, linear DNG) so caller falls back to LibRaw."""
    if rawpy is None or not is_raw_file(src_path):
        return None
    with _BAYER_RAW_LOCK:
        hit = _BAYER_RAW_CACHE.get(file_hash)
        if hit is not None:
            _BAYER_RAW_CACHE.move_to_end(file_hash)
            return hit

    with _BAYER_LOAD_LOCK:
        with _BAYER_RAW_LOCK:
            hit = _BAYER_RAW_CACHE.get(file_hash)
            if hit is not None:
                _BAYER_RAW_CACHE.move_to_end(file_hash)
                return hit
        try:
            with open_raw_safe(src_path) as raw:
                pat = np.array(raw.raw_pattern, dtype=np.int32)
                if pat.shape != (2, 2):
                    return None
                desc = raw.color_desc.decode("ascii", errors="ignore")
                if len(desc) < 3:
                    return None
                letters = "".join(desc[int(pat[r, c])] for r in range(2) for c in range(2))
                cv_code = _BAYER_TO_CV_CODE.get(letters)
                if cv_code is None:
                    return None
                raw_vis = raw.raw_image_visible.copy()
                if raw_vis.ndim != 2 or raw_vis.dtype != np.uint16:
                    return None

                bl = np.array(raw.black_level_per_channel[:4], dtype=np.float32)
                wl = float(raw.white_level)
                wb = np.array(raw.camera_whitebalance[:4], dtype=np.float32)
                if wb[3] <= 0.0:
                    wb[3] = wb[1]
                wb_max = max(float(np.max(wb[:3])), 1e-6)
                wb_scale = (wb / wb_max).astype(np.float32)

                rgb_xyz = np.array(raw.rgb_xyz_matrix[:3, :3], dtype=np.float32)
                if not np.all(np.isfinite(rgb_xyz)) or abs(float(np.linalg.det(rgb_xyz))) < 1e-6:
                    return None
                # Exact dcraw cam_xyz_coeff row-normalization for ProPhoto output
                pro_to_xyz_d50 = np.array(
                    [
                        [0.7976749, 0.1351917, 0.0313534],
                        [0.2880402, 0.7118741, 0.0000857],
                        [0.0000000, 0.0000000, 0.8252100],
                    ],
                    dtype=np.float32,
                )
                d50_to_d65 = np.linalg.inv(_XYZ_D65_TO_D50_BRADFORD).astype(np.float32)
                cam_from_pro = rgb_xyz @ (d50_to_d65 @ pro_to_xyz_d50)
                cam_from_pro = cam_from_pro / np.maximum(np.sum(cam_from_pro, axis=1, keepdims=True), 1e-6)
                cam_to_prophoto = np.linalg.inv(cam_from_pro).astype(np.float32)

                flip = int(getattr(raw.sizes, "flip", 0))
                raw_h, raw_w = int(raw_vis.shape[0]), int(raw_vis.shape[1])
                if flip in (5, 6):
                    out_w, out_h = raw_h, raw_w
                else:
                    out_w, out_h = raw_w, raw_h

                entry = {
                    "raw_vis": raw_vis,
                    "pat": pat,
                    "cv_code": cv_code,
                    "bl": bl,
                    "wl_span": max(wl - float(bl.mean()), 1.0),
                    "wb_scale": wb_scale,
                    "cam_to_prophoto": cam_to_prophoto,
                    "flip": flip,
                    "raw_w": raw_w,
                    "raw_h": raw_h,
                    "out_w": out_w,
                    "out_h": out_h,
                }
        except Exception:
            return None

        with _BAYER_RAW_LOCK:
            _BAYER_RAW_CACHE.clear()
            _BAYER_RAW_CACHE[file_hash] = entry
        return entry


def _demosaic_bayer_chunk_linear_f16(
    bayer: dict[str, Any],
    ox0: int,
    oy0: int,
    ox1: int,
    oy1: int,
) -> np.ndarray:
    """True Local Bayer Chunk Demosaic (~20-35ms per 512px chunk) matching LibRaw v6 linear scene anchor."""
    flip = int(bayer["flip"])
    raw_w = int(bayer["raw_w"])
    raw_h = int(bayer["raw_h"])

    # Map output pixel rect [ox0..ox1, oy0..oy1] into sensor coordinates [sx0..sx1, sy0..sy1]
    if flip == 3:
        sx0, sx1 = raw_w - ox1, raw_w - ox0
        sy0, sy1 = raw_h - oy1, raw_h - oy0
    elif flip == 5:
        sx0, sx1 = raw_w - oy1, raw_w - oy0
        sy0, sy1 = ox0, ox1
    elif flip == 6:
        sx0, sx1 = oy0, oy1
        sy0, sy1 = raw_h - ox1, raw_h - ox0
    else:
        sx0, sx1 = ox0, ox1
        sy0, sy1 = oy0, oy1

    # Bayer-aligned 16px padding (even start coordinates preserve exact 2x2 Bayer phase!)
    pad = 16
    psx0 = max(0, (sx0 - pad) & ~1)
    psy0 = max(0, (sy0 - pad) & ~1)
    psx1 = min(raw_w, ((sx1 + pad + 1) & ~1))
    psy1 = min(raw_h, ((sy1 + pad + 1) & ~1))

    crop = bayer["raw_vis"][psy0:psy1, psx0:psx1].astype(np.float32)
    pat = bayer["pat"]
    ch_r = np.arange(psy0, psy1) & 1
    ch_c = np.arange(psx0, psx1) & 1
    ch_idx = pat[ch_r[:, None], ch_c[None, :]]

    lin_bayer = np.maximum(crop - bayer["bl"][ch_idx], 0.0) * (1.0 / float(bayer["wl_span"]))
    lin_bayer *= bayer["wb_scale"][ch_idx]

    # Encode into uint16 with +3 EV headroom (1/8 scale -> *8.0 after demosaic, matching LibRaw bright=0.125)
    bayer_u16 = np.clip(lin_bayer * (65535.0 / 8.0), 0.0, 65535.0).astype(np.uint16)
    dem = cv2.cvtColor(bayer_u16, int(bayer["cv_code"])).astype(np.float32) * (8.0 / 65535.0)

    # Strip exact sensor padding before rotation
    dem = dem[(sy0 - psy0) : (sy1 - psy0), (sx0 - psx0) : (sx1 - psx0)]
    if flip == 3:
        dem = np.rot90(dem, 2)
    elif flip == 5:
        dem = np.rot90(dem, 1)
    elif flip == 6:
        dem = np.rot90(dem, 3)

    pro = np.matmul(dem, bayer["cam_to_prophoto"].T)
    srgb = _prophoto_to_srgb_gamut_compress(pro)
    return np.ascontiguousarray(np.clip(srgb, 0.0, 65000.0).astype(np.float16))


def load_chunk16_rgb_float16(
    src_path: Path,
    cache_dir: Path,
    file_hash: str,
    cx: int,
    cy: int,
    chunk_size: int | None = None,
    raw_settings: RawSettings | None = None,
) -> tuple[int, int, int, int, int, float, float, float, float, int, int, bytes, str, str]:
    """
    Phase 127 Lightroom-Style Adaptive Chunked 1:1 Loader:
    Lookup priority:
      1. Persistent Disk Chunk Cache (chunks_v6/*.f16) -> ~2ms ('disk')
      2. Warm _NATIVE_TILE_CACHE (LibRaw DHT)          -> ~2ms ('dht') + persists to disk
      3. Local Bayer Chunk Demosaic                    -> ~25ms ('local') without waiting for full sensor
      4. Fallback to full _NATIVE_TILE_CACHE (for non-Bayer RAW / JPEG / PNG) -> ('dht') + persists to disk
    Returns: (tw, th, cx, cy, eff_size, rx, ry, rw, rh, full_w, full_h, rgb16_bytes, encoding, source).
    """
    rs = raw_settings or RawSettings()
    raw_sig = f"{rs.highlightMode}:{int(rs.chromaticAberration)}:{int(rs.hotPixelClean)}"
    cache_key = (file_hash, raw_sig)
    cx = max(0, int(cx))
    cy = max(0, int(cy))

    # Tier 1: Fast Persistent Disk Chunk Cache Hit (when chunk_size is provided)
    if chunk_size is not None and int(chunk_size) > 0:
        eff_try = int(chunk_size)
        dpath = _chunk_disk_path(cache_dir, file_hash, raw_sig, eff_try, cx, cy)
        disk_hit = _read_disk_chunk(dpath)
        if disk_hit is not None:
            tw, th, full_w, full_h, encoding, payload = disk_hit
            ox0 = min(cx * eff_try, max(0, full_w - 1))
            oy0 = min(cy * eff_try, max(0, full_h - 1))
            return (
                tw,
                th,
                cx,
                cy,
                eff_try,
                ox0 / float(full_w),
                oy0 / float(full_h),
                tw / float(full_w),
                th / float(full_h),
                full_w,
                full_h,
                payload,
                encoding,
                "disk",
            )

    # Tier 2: Check warm _NATIVE_TILE_CACHE (full LibRaw DHT already in RAM -> ~2ms + persist to disk!)
    native_arr: np.ndarray | None = None
    encoding = "linear"
    with _PROXY16_CACHE_LOCK:
        hit = _NATIVE_TILE_CACHE.get(cache_key)
        if hit is not None:
            native_arr, encoding = hit
            _NATIVE_TILE_CACHE.move_to_end(cache_key)

    if native_arr is not None:
        full_h, full_w = int(native_arr.shape[0]), int(native_arr.shape[1])
        eff_size = int(chunk_size) if (chunk_size is not None and int(chunk_size) > 0) else get_adaptive_chunk_size(full_w, full_h)
        dpath = _chunk_disk_path(cache_dir, file_hash, raw_sig, eff_size, cx, cy)
        ox0 = min(cx * eff_size, max(0, full_w - 2))
        oy0 = min(cy * eff_size, max(0, full_h - 2))
        ox1 = min(full_w, ox0 + eff_size)
        oy1 = min(full_h, oy0 + eff_size)
        tile_f16 = np.ascontiguousarray(native_arr[oy0:oy1, ox0:ox1])
        th, tw = int(tile_f16.shape[0]), int(tile_f16.shape[1])
        payload = tile_f16.tobytes()
        _write_disk_chunk(dpath, tw, th, full_w, full_h, encoding, payload, src_code=2)
        maybe_auto_prune_disk_cache(cache_dir)
        return (
            tw,
            th,
            cx,
            cy,
            eff_size,
            ox0 / float(full_w),
            oy0 / float(full_h),
            tw / float(full_w),
            th / float(full_h),
            full_w,
            full_h,
            payload,
            encoding,
            "aahd" if is_raw_file(src_path) else "dht",
        )

    # Tier 3: Instant Local Bayer Chunk Demosaic (RAW Bayer sensors only, ~25ms/chunk!)
    if is_raw_file(src_path):
        bayer = _get_or_load_bayer_raw(src_path, file_hash)
        if bayer is not None:
            full_w, full_h = int(bayer["out_w"]), int(bayer["out_h"])
            eff_size = int(chunk_size) if (chunk_size is not None and int(chunk_size) > 0) else get_adaptive_chunk_size(full_w, full_h)
            # Re-check disk cache if caller didn't pass chunk_size
            dpath = _chunk_disk_path(cache_dir, file_hash, raw_sig, eff_size, cx, cy)
            disk_hit = _read_disk_chunk(dpath)
            if disk_hit is not None:
                tw, th, fw, fh, enc, payload = disk_hit
                ox0 = min(cx * eff_size, max(0, fw - 1))
                oy0 = min(cy * eff_size, max(0, fh - 1))
                return (
                    tw, th, cx, cy, eff_size,
                    ox0 / float(fw), oy0 / float(fh), tw / float(fw), th / float(fh),
                    fw, fh, payload, enc, "disk",
                )
            ox0 = min(cx * eff_size, max(0, full_w - 2))
            oy0 = min(cy * eff_size, max(0, full_h - 2))
            ox1 = min(full_w, ox0 + eff_size)
            oy1 = min(full_h, oy0 + eff_size)
            tile_f16 = _demosaic_bayer_chunk_linear_f16(bayer, ox0, oy0, ox1, oy1)
            th, tw = int(tile_f16.shape[0]), int(tile_f16.shape[1])
            return (
                tw,
                th,
                cx,
                cy,
                eff_size,
                ox0 / float(full_w),
                oy0 / float(full_h),
                tw / float(full_w),
                th / float(full_h),
                full_w,
                full_h,
                tile_f16.tobytes(),
                "linear",
                "local",
            )

    # Tier 4: Fallback for non-RAW (JPEG/PNG/TIFF) or non-Bayer RAW (X-Trans) -> warm _NATIVE_TILE_CACHE once
    warm_full_proxy16(src_path, cache_dir, file_hash, raw_settings=rs)
    return load_chunk16_rgb_float16(src_path, cache_dir, file_hash, cx, cy, chunk_size=chunk_size, raw_settings=rs)
