"""Hybrid Camera Profile Engine:
1. Camera Match (As Shot): Fits a smooth 16-bit color matrix + monotonic tone curve
   from the camera's own embedded RAW JPEG preview (Canon DIGIC / Sony / Nikon / Fuji).
2. Brand-Aware Camera Matching Profiles (Canon, Sony, Nikon, Fujifilm, Lumina).
3. Adobe .dcp (DNG Camera Profile) & .icc Scanner + Lightweight TIFF-IFD Parser.
"""

from __future__ import annotations

import io
import os
import struct
from functools import lru_cache
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageCms, ImageOps

from app.core.xmp_lut import apply_3d_lut

try:
    import rawpy
except ImportError:  # pragma: no cover
    rawpy = None


# Brand-calibrated 3x3 RGB color matrices + tone/saturation parameters
# (matrix rows sum to ~1.0 to preserve neutral grey balance)
BRAND_PROFILES: dict[str, dict[str, Any]] = {
    # --- Canon Picture Styles ---
    "canon_portrait": {
        "name": "Canon Camera Portrait",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.04, -0.02, -0.02],
            [0.01, 1.00, -0.01],
            [-0.02, 0.03, 0.99],
        ],
        "contrast": 0.96,
        "saturation": 1.04,
        "gamma": 0.97,
    },
    "canon_standard": {
        "name": "Canon Camera Standard",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.06, -0.04, -0.02],
            [-0.01, 1.02, -0.01],
            [-0.02, 0.01, 1.01],
        ],
        "contrast": 1.08,
        "saturation": 1.10,
        "gamma": 0.98,
    },
    "canon_faithful": {
        "name": "Canon Camera Faithful",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.01, 0.00, -0.01],
            [0.00, 1.00, 0.00],
            [0.00, 0.00, 1.00],
        ],
        "contrast": 0.95,
        "saturation": 0.98,
        "gamma": 1.00,
    },
    "canon_neutral": {
        "name": "Canon Camera Neutral",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.00, 0.00, 0.00],
            [0.00, 1.00, 0.00],
            [0.00, 0.00, 1.00],
        ],
        "contrast": 0.90,
        "saturation": 0.92,
        "gamma": 1.02,
    },
    "canon_landscape": {
        "name": "Canon Camera Landscape",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.05, -0.03, -0.02],
            [-0.03, 1.07, -0.04],
            [-0.03, -0.02, 1.05],
        ],
        "contrast": 1.12,
        "saturation": 1.18,
        "gamma": 0.96,
    },
    # --- Sony Creative Styles ---
    "sony_standard": {
        "name": "Sony Camera Standard",
        "brand": "Sony",
        "group": "Camera Matching",
        "matrix": [
            [1.05, -0.03, -0.02],
            [-0.01, 1.02, -0.01],
            [-0.01, -0.01, 1.02],
        ],
        "contrast": 1.06,
        "saturation": 1.06,
        "gamma": 0.99,
    },
    "sony_portrait": {
        "name": "Sony Camera Portrait",
        "brand": "Sony",
        "group": "Camera Matching",
        "matrix": [
            [1.03, -0.01, -0.02],
            [0.01, 0.99, 0.00],
            [-0.01, 0.02, 0.99],
        ],
        "contrast": 0.97,
        "saturation": 1.02,
        "gamma": 0.97,
    },
    "sony_vivid": {
        "name": "Sony Camera Vivid",
        "brand": "Sony",
        "group": "Camera Matching",
        "matrix": [
            [1.08, -0.05, -0.03],
            [-0.02, 1.05, -0.03],
            [-0.02, -0.02, 1.04],
        ],
        "contrast": 1.14,
        "saturation": 1.18,
        "gamma": 0.97,
    },
    # --- Nikon Picture Controls ---
    "nikon_standard": {
        "name": "Nikon Camera Standard",
        "brand": "Nikon",
        "group": "Camera Matching",
        "matrix": [
            [1.04, -0.02, -0.02],
            [-0.01, 1.02, -0.01],
            [-0.01, 0.00, 1.01],
        ],
        "contrast": 1.05,
        "saturation": 1.05,
        "gamma": 0.99,
    },
    "nikon_portrait": {
        "name": "Nikon Camera Portrait",
        "brand": "Nikon",
        "group": "Camera Matching",
        "matrix": [
            [1.03, -0.01, -0.02],
            [0.01, 1.00, -0.01],
            [-0.01, 0.01, 1.00],
        ],
        "contrast": 0.96,
        "saturation": 1.01,
        "gamma": 0.98,
    },
    # --- Fujifilm Film Simulations ---
    "fuji_provia": {
        "name": "Fuji PROVIA / Standard",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [1.04, -0.02, -0.02],
            [-0.01, 1.03, -0.02],
            [-0.01, -0.01, 1.02],
        ],
        "contrast": 1.06,
        "saturation": 1.08,
        "gamma": 0.98,
    },
    "fuji_astia": {
        "name": "Fuji ASTIA / Soft",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [1.03, -0.01, -0.02],
            [0.01, 1.01, -0.02],
            [-0.02, 0.01, 1.01],
        ],
        "contrast": 0.95,
        "saturation": 1.07,
        "gamma": 0.97,
    },
    "fuji_classic_chrome": {
        "name": "Fuji Classic Chrome",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [1.02, 0.02, -0.04],
            [-0.01, 1.00, 0.01],
            [-0.04, 0.03, 1.01],
        ],
        "contrast": 1.12,
        "saturation": 0.84,
        "gamma": 1.01,
    },
    "fuji_classic_neg": {
        "name": "Fuji Classic Negative",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [1.04, -0.01, -0.03],
            [-0.02, 1.01, 0.01],
            [-0.03, 0.05, 0.98],
        ],
        "contrast": 1.15,
        "saturation": 0.92,
        "gamma": 1.03,
        "sCurve": 0.06,
    },
    "fuji_velvia": {
        "name": "Fuji VELVIA / Vivid",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [1.09, -0.05, -0.04],
            [-0.03, 1.08, -0.05],
            [-0.03, -0.03, 1.06],
        ],
        "contrast": 1.16,
        "saturation": 1.24,
        "gamma": 0.98,
        "sCurve": 0.05,
    },
    "fuji_acros": {
        "name": "Fuji ACROS B&W",
        "brand": "Fujifilm",
        "group": "Camera Matching",
        "matrix": [
            [0.30, 0.59, 0.11],
            [0.30, 0.59, 0.11],
            [0.30, 0.59, 0.11],
        ],
        "contrast": 1.18,
        "saturation": 0.0,
        "gamma": 1.02,
        "sCurve": 0.07,
    },
    "canon_r_portrait": {
        "name": "Canon R-Series Faithful Portrait",
        "brand": "Canon",
        "group": "Camera Matching",
        "matrix": [
            [1.03, -0.01, -0.02],
            [0.01, 1.00, -0.01],
            [-0.01, 0.02, 0.99],
        ],
        "contrast": 0.98,
        "saturation": 1.05,
        "gamma": 0.98,
        "sCurve": 0.035,
    },
    "sony_scinetone": {
        "name": "Sony S-Cinetone",
        "brand": "Sony",
        "group": "Camera Matching",
        "matrix": [
            [1.02, 0.01, -0.03],
            [0.00, 1.01, -0.01],
            [-0.02, 0.02, 1.00],
        ],
        "contrast": 0.94,
        "saturation": 0.94,
        "gamma": 0.96,
        "sCurve": 0.04,
    },
    "nikon_rich_portrait": {
        "name": "Nikon Rich Tone Portrait",
        "brand": "Nikon",
        "group": "Camera Matching",
        "matrix": [
            [1.035, -0.015, -0.02],
            [0.005, 1.005, -0.01],
            [-0.01, 0.015, 0.995],
        ],
        "contrast": 0.99,
        "saturation": 1.04,
        "gamma": 0.98,
        "sCurve": 0.04,
    },
}

# Pro Studio & Analog Film Profiles (available for all camera brands)
CREATIVE_PROFILES: dict[str, dict[str, Any]] = {
    "capture_one_film": {
        "name": "Capture One — Film Standard",
        "group": "Studio / Capture One",
        "matrix": [
            [1.035, -0.020, -0.015],
            [-0.010, 1.020, -0.010],
            [-0.018, 0.004, 1.014],
        ],
        "gamma": 1.03,
        "sCurve": 0.068,
        "contrast": 1.05,
        "saturation": 1.10,
    },
    "capture_one_high_contrast": {
        "name": "Capture One — Film High Contrast",
        "group": "Studio / Capture One",
        "matrix": [
            [1.050, -0.030, -0.020],
            [-0.015, 1.030, -0.015],
            [-0.020, 0.000, 1.020],
        ],
        "gamma": 1.06,
        "sCurve": 0.095,
        "contrast": 1.14,
        "saturation": 1.12,
    },
    "capture_one_extra_shadow": {
        "name": "Capture One — Film Extra Shadow",
        "group": "Studio / Capture One",
        "matrix": [
            [1.025, -0.015, -0.010],
            [-0.005, 1.015, -0.010],
            [-0.012, 0.004, 1.008],
        ],
        "gamma": 0.92,
        "sCurve": 0.045,
        "contrast": 0.96,
        "saturation": 1.06,
    },
    "capture_one_linear": {
        "name": "Capture One — Linear Response",
        "group": "Studio / Capture One",
        "matrix": [
            [1.00, 0.00, 0.00],
            [0.00, 1.00, 0.00],
            [0.00, 0.00, 1.00],
        ],
        "gamma": 1.00,
        "sCurve": 0.0,
        "contrast": 0.88,
        "saturation": 0.96,
    },
    "film_portra_400": {
        "name": "Kodak Portra 400",
        "group": "Pro Film",
        "matrix": [
            [1.03, 0.01, -0.04],
            [0.01, 1.00, -0.01],
            [-0.02, 0.03, 0.99],
        ],
        "gamma": 0.97,
        "sCurve": 0.045,
        "contrast": 0.96,
        "saturation": 1.04,
    },
    "film_gold_200": {
        "name": "Kodak Gold 200",
        "group": "Pro Film",
        "matrix": [
            [1.06, 0.01, -0.07],
            [0.01, 1.01, -0.02],
            [-0.03, 0.01, 1.02],
        ],
        "gamma": 1.01,
        "sCurve": 0.055,
        "contrast": 1.05,
        "saturation": 1.12,
    },
    "film_cinestill_800t": {
        "name": "CineStill 800T",
        "group": "Pro Film",
        "matrix": [
            [1.04, -0.03, -0.01],
            [-0.02, 1.01, 0.01],
            [-0.03, 0.04, 0.99],
        ],
        "gamma": 1.02,
        "sCurve": 0.065,
        "contrast": 1.08,
        "saturation": 1.06,
    },
    "film_leica_mono": {
        "name": "Leica Monochrome",
        "group": "Pro Film",
        "matrix": [
            [0.24, 0.66, 0.10],
            [0.24, 0.66, 0.10],
            [0.24, 0.66, 0.10],
        ],
        "gamma": 1.05,
        "sCurve": 0.085,
        "contrast": 1.22,
        "saturation": 0.0,
    },
}


def get_user_profiles_dir() -> Path:
    appdata = os.environ.get("APPDATA")
    base = Path(appdata) / "AMEZI_Lumina" / "profiles" if appdata else Path.home() / ".amezi_lumina" / "profiles"
    base.mkdir(parents=True, exist_ok=True)
    return base


def detect_brand(camera_model: str | None) -> str | None:
    if not camera_model:
        return None
    low = camera_model.lower()
    if "canon" in low or "eos" in low:
        return "Canon"
    if "sony" in low or "ilce" in low or "dsc-" in low:
        return "Sony"
    if "nikon" in low:
        return "Nikon"
    if "fuji" in low or "x-t" in low or "x-h" in low or "gfx" in low:
        return "Fujifilm"
    return None


def parse_dcp_metadata(dcp_path: Path) -> dict[str, Any]:
    """
    Phase 119 Full TIFF-IFD parser for Adobe .dcp (DNG Camera Profile) files.
    Extracts ProfileName (50936), UniqueCameraModelRestriction (50708),
    ProfileToneCurve (50940), ProfileHueSatMapDims/Data1/2 (50937/50938/50939),
    and ProfileLookTableDims/Data (50981/50982).
    """
    meta: dict[str, Any] = {
        "id": f"dcp:{dcp_path.resolve()}",
        "name": dcp_path.stem,
        "cameraRestriction": None,
        "toneCurve": None,
        "hueSatDims": None,
        "hueSatData": None,
        "lookDims": None,
        "lookData": None,
        "path": str(dcp_path.resolve()),
    }
    try:
        data = dcp_path.read_bytes()
        if len(data) < 8:
            return meta
        endian = "<" if data[:2] == b"II" else (">" if data[:2] == b"MM" else None)
        if not endian:
            return meta
        ifd_offset = struct.unpack(f"{endian}I", data[4:8])[0]
        if ifd_offset + 2 > len(data):
            return meta
        num_entries = struct.unpack(f"{endian}H", data[ifd_offset : ifd_offset + 2])[0]
        pos = ifd_offset + 2
        for _ in range(num_entries):
            if pos + 12 > len(data):
                break
            tag, typ, count, val_off = struct.unpack(f"{endian}HHII", data[pos : pos + 12])
            pos += 12
            if tag in (50708, 50936) and typ == 2 and count > 0:
                raw_bytes = data[val_off : val_off + count] if count > 4 else struct.pack(f"{endian}I", val_off)[:count]
                text = raw_bytes.rstrip(b"\x00").decode("utf-8", errors="ignore").strip()
                if tag == 50936 and text:
                    meta["name"] = text
                elif tag == 50708 and text:
                    meta["cameraRestriction"] = text
            elif tag == 50940 and typ == 11 and count >= 4 and count % 2 == 0:
                byte_len = count * 4
                if val_off + byte_len <= len(data):
                    floats = struct.unpack(f"{endian}{count}f", data[val_off : val_off + byte_len])
                    meta["toneCurve"] = [[float(floats[i]), float(floats[i + 1])] for i in range(0, count, 2)]
            elif tag in (50937, 50981) and typ == 4 and count == 3:
                if val_off + 12 <= len(data):
                    dims = list(struct.unpack(f"{endian}3I", data[val_off : val_off + 12]))
                    if tag == 50937:
                        meta["hueSatDims"] = dims
                    else:
                        meta["lookDims"] = dims
            elif tag in (50938, 50939, 50982) and typ == 11 and count >= 3 and count % 3 == 0:
                byte_len = count * 4
                if val_off + byte_len <= len(data):
                    arr = np.frombuffer(
                        data[val_off : val_off + byte_len],
                        dtype=np.dtype(f"{endian}f4"),
                    ).astype(np.float32, copy=True)
                    if tag == 50982:
                        meta["lookData"] = arr
                    elif tag == 50939 or meta["hueSatData"] is None:
                        # Prefer Illuminant 2 (D65 daylight) when present
                        meta["hueSatData"] = arr
    except Exception:
        pass
    return meta


def _apply_dng_hsv_table(rgb: np.ndarray, dims: list[int], flat_data: np.ndarray) -> np.ndarray:
    """Apply a DNG 3D HSV table (ProfileHueSatMap or ProfileLookTable) to RGB float32 [0..1] array."""
    h_div, s_div, v_div = int(dims[0]), int(dims[1]), int(dims[2])
    if h_div < 1 or s_div < 1 or v_div < 1:
        return rgb
    expected = v_div * h_div * s_div * 3
    if flat_data.size < expected:
        return rgb
    table = flat_data[:expected].reshape(v_div, h_div, s_div, 3)

    orig_shape = rgb.shape
    pts = np.clip(rgb.reshape(-1, 1, 3), 0.0, 1.0).astype(np.float32)
    hsv = cv2.cvtColor(pts, cv2.COLOR_RGB2HSV).reshape(-1, 3)
    h_deg = hsv[:, 0]  # 0..360
    s_val = hsv[:, 1]  # 0..1
    v_val = hsv[:, 2]  # 0..1

    # Continuous coordinates in table (H wraps circularly, S and V clamp)
    fh = (h_deg / 360.0) * h_div
    h0 = np.floor(fh).astype(np.int32) % h_div
    h1 = (h0 + 1) % h_div
    th = (fh - np.floor(fh)).astype(np.float32)[:, None]

    fs = np.clip(s_val, 0.0, 1.0) * max(1, s_div - 1)
    s0 = np.clip(np.floor(fs).astype(np.int32), 0, s_div - 1)
    s1 = np.clip(s0 + 1, 0, s_div - 1)
    ts = (fs - s0).astype(np.float32)[:, None]

    fv = np.clip(v_val, 0.0, 1.0) * max(1, v_div - 1)
    v0 = np.clip(np.floor(fv).astype(np.int32), 0, v_div - 1)
    v1 = np.clip(v0 + 1, 0, v_div - 1)
    tv = (fv - v0).astype(np.float32)[:, None]

    c000 = table[v0, h0, s0]
    c001 = table[v0, h0, s1]
    c010 = table[v0, h1, s0]
    c011 = table[v0, h1, s1]
    c100 = table[v1, h0, s0]
    c101 = table[v1, h0, s1]
    c110 = table[v1, h1, s0]
    c111 = table[v1, h1, s1]

    c00 = c000 * (1.0 - ts) + c001 * ts
    c01 = c010 * (1.0 - ts) + c011 * ts
    c10 = c100 * (1.0 - ts) + c101 * ts
    c11 = c110 * (1.0 - ts) + c111 * ts
    c0 = c00 * (1.0 - th) + c01 * th
    c1 = c10 * (1.0 - th) + c11 * th
    delta = c0 * (1.0 - tv) + c1 * tv

    hsv[:, 0] = (h_deg + delta[:, 0]) % 360.0
    hsv[:, 1] = np.clip(s_val * np.clip(delta[:, 1], 0.0, 3.0), 0.0, 1.0)
    hsv[:, 2] = np.clip(v_val * np.clip(delta[:, 2], 0.0, 3.0), 0.0, 1.0)
    out_rgb = cv2.cvtColor(hsv.reshape(-1, 1, 3), cv2.COLOR_HSV2RGB).reshape(orig_shape)
    return np.clip(out_rgb, 0.0, 1.0).astype(np.float32)


@lru_cache(maxsize=24)
def bake_dcp_profile_lut17(dcp_path_str: str) -> np.ndarray | None:
    """Bake an Adobe .dcp profile (HueSatMap + LookTable + ToneCurve) into a 17x17x17x3 float32 LUT."""
    dcp_path = Path(dcp_path_str)
    if not dcp_path.exists():
        return None
    meta = parse_dcp_metadata(dcp_path)
    has_hs = meta.get("hueSatDims") is not None and meta.get("hueSatData") is not None
    has_look = meta.get("lookDims") is not None and meta.get("lookData") is not None
    tc = meta.get("toneCurve")
    has_tc = tc is not None and len(tc) >= 2
    if not (has_hs or has_look or has_tc):
        return None

    n = 17
    axis = np.linspace(0.0, 1.0, n, dtype=np.float32)
    rr, gg, bb = np.meshgrid(axis, axis, axis, indexing="ij")
    grid = np.stack([rr, gg, bb], axis=-1).astype(np.float32)

    if has_hs:
        grid = _apply_dng_hsv_table(grid, meta["hueSatDims"], meta["hueSatData"])
    if has_look:
        grid = _apply_dng_hsv_table(grid, meta["lookDims"], meta["lookData"])
    if has_tc:
        xs = np.array([p[0] for p in tc], dtype=np.float32)
        ys = np.array([p[1] for p in tc], dtype=np.float32)
        for c in range(3):
            grid[..., c] = np.clip(np.interp(grid[..., c], xs, ys), 0.0, 1.0).astype(np.float32)
    return np.clip(grid, 0.0, 1.0).astype(np.float32)


@lru_cache(maxsize=24)
def bake_icc_profile_lut17(icc_path_str: str) -> np.ndarray | None:
    """Bake an .icc / .icm camera/display profile (including Capture One .icm) into a 17x17x17x3 sRGB LUT."""
    icc_path = Path(icc_path_str)
    if not icc_path.exists():
        return None
    try:
        src_prof = ImageCms.getOpenProfile(str(icc_path))
        dst_prof = ImageCms.createProfile("sRGB")
        n = 17
        axis = np.linspace(0, 255, n).round().astype(np.uint8)
        rr, gg, bb = np.meshgrid(axis, axis, axis, indexing="ij")
        rgb_strip = np.stack([rr, gg, bb], axis=-1).reshape(n * n, n, 3)
        pil_in = Image.fromarray(rgb_strip, mode="RGB")
        pil_out = ImageCms.profileToProfile(
            pil_in,
            src_prof,
            dst_prof,
            renderingIntent=ImageCms.Intent.RELATIVE_COLORIMETRIC,
            outputMode="RGB",
        )
        if pil_out is None:
            return None
        out_arr = (np.asarray(pil_out, dtype=np.float32) / 255.0).reshape(n, n, n, 3)
        return np.clip(out_arr, 0.0, 1.0).astype(np.float32)
    except Exception:
        return None


@lru_cache(maxsize=4)
def scan_icc_profiles(camera_model: str | None = None) -> list[dict[str, Any]]:
    """Scan user profiles directory and Capture One Windows Color Profiles for .icc / .icm files."""
    search_roots = [get_user_profiles_dir()]
    c1_base = Path(r"C:\Program Files\Capture One")
    if c1_base.exists():
        for sub in c1_base.iterdir():
            cp = sub / "Color Profiles"
            if cp.exists():
                search_roots.append(cp)

    found: list[dict[str, Any]] = []
    cam_low = (camera_model or "").lower().strip()
    cam_tokens = [t for t in cam_low.replace("eos ", "").split() if len(t) >= 2]

    for root in search_roots:
        if not root.exists():
            continue
        is_c1 = "Capture One" in str(root)
        candidates = [p for p in root.rglob("*") if p.is_file() and p.suffix.lower() in (".icc", ".icm")]
        if is_c1 and cam_tokens:
            candidates = [p for p in candidates if all(t in p.stem.lower() for t in cam_tokens[-2:])]
        for icc in sorted(candidates)[:32]:
            name = icc.stem
            try:
                prof = ImageCms.getOpenProfile(str(icc))
                desc = (ImageCms.getProfileDescription(prof) or "").strip()
                if desc:
                    name = desc
            except Exception:
                pass
            found.append(
                {
                    "id": f"icc:{icc.resolve()}",
                    "name": name,
                    "group": "Capture One / Custom .icc" if is_c1 else "Adobe / Custom .dcp & .icc",
                    "cameraRestriction": None,
                    "path": str(icc.resolve()),
                }
            )
    return found


@lru_cache(maxsize=4)
def scan_dcp_profiles(camera_model: str | None = None) -> list[dict[str, Any]]:
    """Scan Adobe CameraRaw system profiles (Windows) and user profiles directory for .dcp files."""
    search_roots = [
        get_user_profiles_dir(),
        Path(r"C:\ProgramData\Adobe\CameraRaw\CameraProfiles\Camera"),
        Path(r"C:\ProgramData\Adobe\CameraRaw\CameraProfiles\Adobe Standard"),
    ]
    found: list[dict[str, Any]] = []
    cam_low = (camera_model or "").lower().strip()

    for root in search_roots:
        if not root.exists():
            continue
        # If scanning Adobe system folders, narrow to matching camera subfolder for speed
        if "Adobe" in str(root) and cam_low:
            candidates = [p for p in root.rglob("*.dcp") if cam_low in p.name.lower() or cam_low in p.parent.name.lower()]
        else:
            candidates = list(root.rglob("*.dcp"))

        for dcp in sorted(candidates)[:32]:
            meta = parse_dcp_metadata(dcp)
            found.append(
                {
                    "id": meta["id"],
                    "name": meta["name"],
                    "group": "Adobe / Custom .dcp",
                    "cameraRestriction": meta["cameraRestriction"],
                    "path": meta["path"],
                }
            )
    return found


# Phase 125: Brand-Calibrated Capture One-Style Pro Standard Color Matrices (exact 1.000 row sums = zero grey cast)
PRO_STANDARD_MATRICES: dict[str, list[list[float]]] = {
    "Canon": [
        [1.032, -0.022, -0.010],
        [-0.012, 1.022, -0.010],
        [-0.008, -0.018, 1.026],
    ],
    "Sony": [
        [1.040, -0.028, -0.012],
        [-0.016, 1.012, 0.004],
        [-0.010, -0.020, 1.030],
    ],
    "Nikon": [
        [1.028, -0.018, -0.010],
        [-0.010, 1.020, -0.010],
        [-0.008, -0.014, 1.022],
    ],
    "Fujifilm": [
        [1.030, -0.020, -0.010],
        [-0.008, 1.018, -0.010],
        [-0.006, -0.016, 1.022],
    ],
    "Generic": [
        [1.024, -0.016, -0.008],
        [-0.008, 1.016, -0.008],
        [-0.006, -0.012, 1.018],
    ],
}


def list_profiles_for_camera(camera_model: str | None = None) -> dict[str, Any]:
    """Return grouped list of Camera Profiles tailored to the detected camera model."""
    brand = detect_brand(camera_model)
    profiles: list[dict[str, Any]] = [
        {
            "id": "pro_standard",
            "name": f"{brand or 'Generic'} Pro Standard (Capture One Engine)",
            "group": "Base Characteristics",
        },
        {
            "id": "camera_match",
            "name": f"Camera Match (As Shot{f' — {brand}' if brand else ''})",
            "group": "Base Characteristics",
        },
    ]

    # Studio / Capture One & Pro Film profiles
    for pid, spec in CREATIVE_PROFILES.items():
        profiles.append({"id": pid, "name": spec["name"], "group": spec["group"]})

    profiles.extend(
        [
            {"id": "adobe_color", "name": "Adobe Color", "group": "Adobe / Lumina"},
            {"id": "adobe_portrait", "name": "Adobe Portrait", "group": "Adobe / Lumina"},
            {"id": "neutral", "name": "Adobe Neutral", "group": "Adobe / Lumina"},
            {"id": "flat", "name": "Flat / Log", "group": "Adobe / Lumina"},
        ]
    )

    # Brand-specific Camera Matching profiles
    for pid, spec in BRAND_PROFILES.items():
        if brand is None or spec["brand"] == brand:
            profiles.append({"id": pid, "name": spec["name"], "group": f"Camera Matching ({spec['brand']})"})

    # Discovered Adobe / Custom .dcp & .icc/.icm profiles
    for dcp in scan_dcp_profiles(camera_model):
        profiles.append(dcp)
    for icc in scan_icc_profiles(camera_model):
        profiles.append(icc)

    return {
        "cameraModel": camera_model,
        "detectedBrand": brand,
        "profiles": profiles,
    }


_RAW_EXTS = {".cr2", ".cr3", ".nef", ".arw", ".dng", ".raf", ".orf", ".rw2", ".pef"}


def _extract_embedded_raw_preview(raw_path: Path) -> np.ndarray | None:
    """Extract the camera's own embedded JPEG preview from a RAW file as sRGB float32 [0, 1].
    Automatically converts Adobe RGB (1998) embedded previews (_MG_*.CR2, _DSC*.ARW, _DSC*.NEF)
    to sRGB so Camera Match matches the vibrant sRGB Develop pipeline 100%."""
    if rawpy is None or raw_path.suffix.lower() not in _RAW_EXTS:
        return None
    try:
        from app.core.raw_loader import (
            convert_adobe_rgb_to_srgb_f32,
            is_adobe_rgb_embedded_jpeg,
        )

        with raw_path.open("rb") as _rf, rawpy.imread(_rf) as raw:
            thumb = raw.extract_thumb()
        if thumb.format == rawpy.ThumbFormat.JPEG:
            with Image.open(io.BytesIO(thumb.data)) as pil_img:
                pil_img = ImageOps.exif_transpose(pil_img).convert("RGB")
                rgb = np.asarray(pil_img, dtype=np.float32) / 255.0
            if is_adobe_rgb_embedded_jpeg(thumb.data, raw_path):
                rgb = convert_adobe_rgb_to_srgb_f32(rgb)
            return rgb
        if thumb.format == rawpy.ThumbFormat.BITMAP:
            arr = np.asarray(thumb.data, dtype=np.float32)
            if arr.max() > 1.0:
                arr /= 255.0
            rgb = np.clip(arr, 0.0, 1.0)
            if is_adobe_rgb_embedded_jpeg(None, raw_path):
                rgb = convert_adobe_rgb_to_srgb_f32(rgb)
            return rgb
    except Exception:
        return None
    return None


def align_embedded_to_raw(raw_rgb: np.ndarray, embedded_rgb: np.ndarray) -> np.ndarray:
    """
    Auto-align embedded RAW JPEG orientation (0/90/180/270 deg) to match rawpy 16-bit output
    using 64x64 luma MSE correlation so portrait/landscape RAW files align pixel-for-pixel.
    """
    raw_64 = cv2.resize(raw_rgb, (64, 64), interpolation=cv2.INTER_AREA).mean(axis=-1)
    raw_norm = (raw_64 - raw_64.mean()) / max(1e-4, float(raw_64.std()))

    candidates = [
        embedded_rgb,
        np.rot90(embedded_rgb, 1),
        np.rot90(embedded_rgb, 2),
        np.rot90(embedded_rgb, 3),
    ]
    best_img = embedded_rgb
    best_err = float("inf")
    rh, rw = raw_rgb.shape[:2]
    raw_portrait = rh > rw

    for cand in candidates:
        ch, cw = cand.shape[:2]
        # Prefer matching portrait/landscape aspect orientation first
        aspect_penalty = 0.0 if (ch > cw) == raw_portrait else 0.5
        c64 = cv2.resize(cand, (64, 64), interpolation=cv2.INTER_AREA).mean(axis=-1)
        c_norm = (c64 - c64.mean()) / max(1e-4, float(c64.std()))
        err = float(np.mean((raw_norm - c_norm) ** 2)) + aspect_penalty
        if err < best_err:
            best_err = err
            best_img = cand

    return best_img


def _smooth_3d_lattice(arr: np.ndarray, passes: int = 2) -> np.ndarray:
    """Fast separable [0.25, 0.5, 0.25] 3D smoothing over a (N, N, N, ...) lattice."""
    out = arr.copy()
    for _ in range(passes):
        for axis in (0, 1, 2):
            pad_width = [(0, 0)] * out.ndim
            pad_width[axis] = (1, 1)
            padded = np.pad(out, pad_width, mode="edge")
            sl_prev = [slice(None)] * out.ndim
            sl_curr = [slice(None)] * out.ndim
            sl_next = [slice(None)] * out.ndim
            sl_prev[axis] = slice(0, -2)
            sl_curr[axis] = slice(1, -1)
            sl_next[axis] = slice(2, None)
            out = 0.25 * padded[tuple(sl_prev)] + 0.5 * padded[tuple(sl_curr)] + 0.25 * padded[tuple(sl_next)]
    return out


def fit_camera_match_3d_lut(
    src_rgb: np.ndarray,
    ref_rgb: np.ndarray,
    lut_size: int = 17,
) -> np.ndarray:
    """
    Fit a pixel-aligned 17x17x17 Regularized 3D LUT mapping 16-bit demosaiced RAW -> Camera LCD JPEG.
    Step 1: Regularized 3x3 color matrix + 65-knot monotonic curve builds a smooth base prior LUT.
    Step 2: Pixel-aligned residuals splatted into 17^3 lattice with separable 3D smoothing capture
            non-linear hue twists (Canon DIGIC / Sony / Nikon / Fuji skin, reds, blues, highlights).
    """
    aligned_ref = align_embedded_to_raw(src_rgb, ref_rgb)
    src_s = cv2.resize(src_rgb, (192, 192), interpolation=cv2.INTER_AREA).astype(np.float32)
    ref_s = cv2.resize(aligned_ref, (192, 192), interpolation=cv2.INTER_AREA).astype(np.float32)

    # 1. Smooth global 3x3 color matrix prior
    x = src_s.reshape(-1, 3)
    y = ref_s.reshape(-1, 3)
    valid = (x.min(axis=1) > 0.02) & (x.max(axis=1) < 0.96) & (y.min(axis=1) > 0.02) & (y.max(axis=1) < 0.96)
    if int(valid.sum()) > 100:
        xv, yv = x[valid], y[valid]
        lam = 35.0
        color_mat = np.linalg.solve(
            xv.T @ xv + lam * np.eye(3, dtype=np.float32),
            xv.T @ yv + lam * np.eye(3, dtype=np.float32),
        ).astype(np.float32)
        color_mat = np.clip(color_mat, -0.35, 1.45)
    else:
        color_mat = np.eye(3, dtype=np.float32)

    # 2. Smooth 65-knot per-channel monotonic tone curve prior
    src_mat_s = np.clip(src_s @ color_mat, 0.0, 1.0)
    quantiles = np.linspace(0.0, 1.0, 65, dtype=np.float32)
    sq_list, rq_list = [], []
    for c in range(3):
        sq = np.maximum.accumulate(np.quantile(src_mat_s[..., c], quantiles).astype(np.float32))
        sq[0], sq[-1] = 0.0, 1.0
        rq = np.maximum.accumulate(np.quantile(ref_s[..., c], quantiles).astype(np.float32))
        rq = np.clip(sq * 0.08 + rq * 0.92, 0.0, 1.0)
        rq[0], rq[-1] = 0.0, 1.0
        sq_list.append(sq)
        rq_list.append(rq)

    # Evaluate base prior on the 17x17x17 identity RGB lattice
    axis = np.linspace(0.0, 1.0, lut_size, dtype=np.float32)
    rr, gg, bb = np.meshgrid(axis, axis, axis, indexing="ij")
    id_grid = np.stack([rr, gg, bb], axis=-1)  # (N, N, N, 3)
    base_lut = np.clip(id_grid @ color_mat, 0.0, 1.0)
    for c in range(3):
        base_lut[..., c] = np.interp(base_lut[..., c], sq_list[c], rq_list[c]).astype(np.float32)

    # 3. Compute pixel-aligned 3D hue/sat/lum residuals and splat into 17^3 lattice
    base_pred = apply_3d_lut(src_s, base_lut, intensity=1.0)
    residual = (ref_s - base_pred).reshape(-1, 3)

    scaled = np.clip(x, 0.0, 1.0) * (lut_size - 1)
    idx = np.rint(scaled).astype(np.int32)
    flat_idx = idx[:, 0] * (lut_size * lut_size) + idx[:, 1] * lut_size + idx[:, 2]

    num_nodes = lut_size ** 3
    sum_res = np.zeros((num_nodes, 3), dtype=np.float32)
    counts = np.bincount(flat_idx, minlength=num_nodes).astype(np.float32)
    for c in range(3):
        sum_res[:, c] = np.bincount(flat_idx, weights=residual[:, c], minlength=num_nodes)

    sum_3d = sum_res.reshape(lut_size, lut_size, lut_size, 3)
    cnt_3d = counts.reshape(lut_size, lut_size, lut_size, 1)

    # Smooth numerator & denominator (normalized convolution + ridge damping for sparse corners)
    smooth_sum = _smooth_3d_lattice(sum_3d, passes=3)
    smooth_cnt = _smooth_3d_lattice(cnt_3d, passes=3)
    res_lut = smooth_sum / (smooth_cnt + 2.5)
    res_lut = np.clip(res_lut, -0.22, 0.22)

    return np.clip(base_lut + res_lut, 0.0, 1.0).astype(np.float32)


def _filmic_to_srgb_np(lin: np.ndarray, process_version: str = "v7") -> np.ndarray:
    """Exact match to WebGL2/wgpu filmicToSrgb and ColorToneStage Hue-Exact Filmic Shoulder (Phase 159)."""
    lin_pos = np.maximum(lin.astype(np.float32, copy=False), 0.0)
    if process_version == "v7":
        # Match Process v7's -0.75 EV Shadow-Toe Protected baseline BEFORE Camera Match fitting!
        y_base = np.maximum(0.2126 * lin_pos[..., 0] + 0.7152 * lin_pos[..., 1] + 0.0722 * lin_pos[..., 2], 0.0)
        t_b = np.clip((y_base - 0.002) / (0.035 - 0.002), 0.0, 1.0)
        s_b = t_b * t_b * (3.0 - 2.0 * t_b)
        base_sh_cushion = 1.0 - 0.28 * (1.0 - s_b)
        lin_pos = lin_pos * np.power(2.0, -0.75 * base_sh_cushion, dtype=np.float32)[..., None]
        knee, s0, s1 = 0.66, 1.15, 3.20
    elif process_version == "v6":
        knee, s0, s1 = 0.74, 1.40, 3.80
    else:
        knee, s0, s1 = 0.80, 1.60, 4.00
    span = 1.0 - knee
    over_c = np.maximum(lin_pos - knee, 0.0)
    rgb_chan = np.where(lin_pos > knee, knee + span * (over_c / (over_c + span)), lin_pos)
    max_ch = np.maximum(np.max(lin_pos, axis=-1, keepdims=True), 1e-6)
    over_m = np.maximum(max_ch - knee, 0.0)
    m_mapped = np.where(max_ch > knee, knee + span * (over_m / (over_m + span)), max_ch)
    rgb_hue_exact = lin_pos * (m_mapped / max_ch)
    t_s = np.clip((max_ch - s0) / (s1 - s0), 0.0, 1.0)
    w_spec = np.clip(t_s * t_s * (3.0 - 2.0 * t_s), 0.0, 1.0)
    mapped = rgb_hue_exact * (1.0 - w_spec) + rgb_chan * w_spec
    return np.power(np.clip(mapped, 0.0, 1.0), 1.0 / 2.2).astype(np.float32)


def fit_camera_match_curve256(
    neutral_srgb: np.ndarray,
    target_ref_rgb: np.ndarray,
    cache_path: Path | None = None,
) -> np.ndarray:
    """
    Fit a silky-smooth 256x3 monotonic per-channel RGB curve mapping neutral filmic RAW sRGB
    directly to the camera's own embedded JPEG preview. Cached per RAW file so WebGL2 Develop
    Preview and Python Batch Export produce 100% identical WYSIWYG color and never fight sliders.
    """
    if cache_path is not None and cache_path.exists():
        try:
            cached = np.load(cache_path).astype(np.float32)
            if cached.shape == (256, 3):
                return cached
        except Exception:
            pass

    aligned_ref = align_embedded_to_raw(neutral_srgb, target_ref_rgb)
    src_s = cv2.resize(neutral_srgb, (256, 256), interpolation=cv2.INTER_AREA).astype(np.float32)
    ref_s = cv2.resize(aligned_ref, (256, 256), interpolation=cv2.INTER_AREA).astype(np.float32)

    qs = np.linspace(0.0, 1.0, 65, dtype=np.float32)
    grid = np.linspace(0.0, 1.0, 256, dtype=np.float32)
    kernel = np.array([0.2, 0.6, 0.2], dtype=np.float32)
    lut256 = np.zeros((256, 3), dtype=np.float32)

    # True low-light night scene requires BOTH dark median (<0.14) AND no bright daylight highlights (q95 < 0.45).
    # Backlit doorway/window portraits have dark surroundings but bright sunlit subjects — keep global highlight rolloff!
    src_y = 0.2126 * src_s[..., 0] + 0.7152 * src_s[..., 1] + 0.0722 * src_s[..., 2]
    ref_y = 0.2126 * ref_s[..., 0] + 0.7152 * ref_s[..., 1] + 0.0722 * ref_s[..., 2]
    is_lowlight = float(np.median(src_y)) < 0.14 and float(np.quantile(src_y, 0.95)) < 0.45
    lit_mask = (src_y > 0.025) & (ref_y > 0.025)
    use_lit = is_lowlight and int(lit_mask.sum()) >= 256

    # Phase 122b Luma-Anchored Camera Match v4:
    # 1) Fit a clean Master Luminance Tone Curve (src_y -> ref_y) so exposure/contrast/highlights match camera JPEG 100%.
    def _fit_1d_curve(src_arr: np.ndarray, ref_arr: np.ndarray) -> np.ndarray:
        if use_lit:
            q_dark = np.linspace(0.0, 0.40, 17, dtype=np.float32)
            q_lit = np.linspace(0.02, 0.995, 48, dtype=np.float32)
            sq = np.concatenate(
                [
                    np.quantile(src_arr, q_dark).astype(np.float32),
                    np.quantile(src_arr[lit_mask], q_lit).astype(np.float32),
                ]
            )
            rq = np.concatenate(
                [
                    np.quantile(ref_arr, q_dark).astype(np.float32),
                    np.quantile(ref_arr[lit_mask], q_lit).astype(np.float32),
                ]
            )
            order = np.argsort(sq)
            sq = sq[order]
            rq = rq[order]
        else:
            sq = np.quantile(src_arr, qs).astype(np.float32)
            rq = np.quantile(ref_arr, qs).astype(np.float32)
        for _ in range(2):
            rq_pad = np.pad(rq, (1, 1), mode="edge")
            rq = np.convolve(rq_pad, kernel, mode="valid").astype(np.float32)
        sq = np.maximum.accumulate(sq)
        rq = np.maximum.accumulate(np.clip(rq, 0.0, 1.0))
        sq[0], sq[-1] = 0.0, 1.0
        rq[0] = min(rq[0], 0.015)
        rq[-1] = max(rq[-1], 0.985)
        curve = np.clip(np.interp(grid, sq, rq), 0.0, 1.0).astype(np.float32)

        # Phase 159 Camera Match v8 — True Back-of-Camera LCD Fidelity at Reset All (0.00):
        # Relax slope cap & anchor blend so exposure/contrast match the camera JPEG closely while
        # still preventing a dead 8-bit flat clipping plateau (preserving +4 EV recovery on -Hi/-Wh).
        dg = 1.0 / 255.0
        for i in range(1, 256):
            if grid[i] > 0.30:
                max_step = 2.10 * dg
                if curve[i] > curve[i - 1] + max_step:
                    curve[i] = curve[i - 1] + max_step

        # Blend only upper speculars (grid > 0.72) gently to keep non-zero highlight slope
        filmic_anchor = (grid + 0.03 * np.sin(np.pi * grid) * (1.0 - grid)).astype(np.float32)
        t_hi = np.clip((grid - 0.72) / 0.28, 0.0, 1.0)
        w_hi = t_hi * t_hi * (3.0 - 2.0 * t_hi)
        curve = curve * (1.0 - 0.32 * w_hi) + np.minimum(curve, filmic_anchor) * (0.32 * w_hi)
        curve[-1] = min(max(float(curve[-1]), 0.985), 0.995)
        for i in range(254, -1, -1):
            min_step = (0.24 if i >= 180 else 0.06) * dg
            ceiling = curve[i + 1] - min_step
            if curve[i] > ceiling:
                curve[i] = max(0.0, ceiling)
        # Light 3-tap smooth across mid-to-highlight join while pinning endpoints
        c_start, c_end = float(curve[0]), float(curve[-1])
        c_pad = np.pad(curve, (1, 1), mode="edge")
        curve = np.convolve(c_pad, np.array([0.25, 0.50, 0.25], dtype=np.float32), mode="valid").astype(np.float32)
        curve[0], curve[-1] = c_start, c_end
        return np.maximum.accumulate(np.clip(curve, 0.0, 1.0)).astype(np.float32)

    master_luma = _fit_1d_curve(src_y, ref_y)
    chan_lut = np.zeros((256, 3), dtype=np.float32)
    for c in range(3):
        chan_lut[:, c] = _fit_1d_curve(src_s[..., c], ref_s[..., c])

    # 2) Detect dominant-color scenes (e.g., red lanterns, neon signs, stage lighting) where per-channel
    #    quantile matching can diverge wildly and inject a green/yellow cast into neutral skin & white clothes.
    ch_q85 = [float(np.quantile(src_s[..., c], 0.85)) for c in range(3)]
    chroma_imbalance = (max(ch_q85) - min(ch_q85)) / max(max(ch_q85), 0.08)
    is_dominant_color = chroma_imbalance > 0.35

    deltas = chan_lut - master_luma[:, None]
    # Damp Green-vs-Magenta tint axis divergence so neutral skin/white clothing stays clean
    gm_axis = deltas[:, 1] - 0.5 * (deltas[:, 0] + deltas[:, 2])
    gm_keep = 0.24 if (is_lowlight or is_dominant_color) else 0.78
    gm_remove = gm_axis * (1.0 - gm_keep)
    deltas[:, 1] -= gm_remove * (2.0 / 3.0)
    deltas[:, 0] += gm_remove * (1.0 / 3.0)
    deltas[:, 2] += gm_remove * (1.0 / 3.0)

    # Smooth tanh soft-clamp on per-channel chromatic delta around Master Luminance Curve
    max_delta = 0.020 if (is_lowlight or is_dominant_color) else 0.068
    bounded_deltas = max_delta * np.tanh(deltas / max(max_delta, 1e-4))
    for c in range(3):
        lut256[:, c] = np.maximum.accumulate(np.clip(master_luma + bounded_deltas[:, c], 0.0, 1.0))

    # 3) Neutralize deep-shadow toe (grid < 0.14) toward the master luminance curve so high-ISO night photos
    #    never develop purple/green/red shadow color casts when lifting Shadows or Exposure!
    t_toe = np.clip((grid - 0.01) / 0.13, 0.0, 1.0)
    toe_neutral_w = (1.0 - (t_toe * t_toe * (3.0 - 2.0 * t_toe))) * (0.90 if (is_lowlight or is_dominant_color) else 0.50)
    for c in range(3):
        lut256[:, c] = np.maximum.accumulate(
            np.clip(lut256[:, c] * (1.0 - toe_neutral_w) + master_luma * toe_neutral_w, 0.0, 1.0)
        )

    if cache_path is not None:
        try:
            cache_path.parent.mkdir(parents=True, exist_ok=True)
            np.save(cache_path, lut256)
        except Exception:
            pass
    return lut256


def get_camera_profile_params(
    profile_id: str,
    src_path: Path | None = None,
    cache_dir: Path | None = None,
    file_hash: str | None = None,
    neutral_srgb: np.ndarray | None = None,
    camera_model: str | None = None,
) -> dict[str, Any]:
    """
    Return unified, GPU-compatible Camera Profile parameters used identically by BOTH
    the WebGL2 Develop shader and Python Batch Export (100% WYSIWYG parity).
    """
    params: dict[str, Any] = {
        "profileId": profile_id,
        "matrix": [
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
        ],
        "gamma": 1.0,
        "contrast": 1.0,
        "sCurve": 0.0,
        "saturation": 1.0,
        "offset": 0.0,
        "scale": 1.0,
        "lut256": None,
        "lut3d": None,
        "lut3dSize": 17,
    }

    # 0. Phase 125: Brand-Calibrated Capture One-Style Pro Standard Color Matrix
    if profile_id == "pro_standard":
        brand = detect_brand(camera_model) or "Generic"
        params["matrix"] = PRO_STANDARD_MATRICES.get(brand, PRO_STANDARD_MATRICES["Generic"])
        params["saturation"] = 1.03
        return params

    # 1. Camera Match (As Shot): 256x3 monotonic RGB LUT fitted from Process v7 RAW -> sRGB camera JPEG
    if profile_id == "camera_match":
        cache_path = (cache_dir / f"{file_hash}_cam_curve256_v8.npy") if (cache_dir and file_hash) else None
        if cache_path is not None and cache_path.exists():
            try:
                cached = np.load(cache_path).astype(np.float32)
                if cached.shape == (256, 3):
                    params["lut256"] = cached.tolist()
                    return params
            except Exception:
                pass
        if src_path is not None and src_path.exists() and src_path.suffix.lower() in _RAW_EXTS:
            embedded = _extract_embedded_raw_preview(src_path)
            if embedded is not None:
                ref_neutral = neutral_srgb
                if ref_neutral is None and cache_dir and file_hash:
                    from app.core.raw_loader import linear16_cache_path

                    lin_cache = linear16_cache_path(cache_dir, file_hash, 2048)
                    if lin_cache.exists():
                        ref_neutral = _filmic_to_srgb_np(np.load(lin_cache))
                if ref_neutral is None:
                    try:
                        from app.core.raw_loader import load_raw_linear_scene

                        ref_neutral = _filmic_to_srgb_np(load_raw_linear_scene(src_path, max_edge=512))
                    except Exception:
                        ref_neutral = None
                if ref_neutral is not None:
                    lut256 = fit_camera_match_curve256(ref_neutral, embedded, cache_path=cache_path)
                    params["lut256"] = lut256.tolist()
        return params

    # 2. Adobe / Custom .dcp Profile (Full 3D HueSatMap + LookTable + ToneCurve baked into 17^3 LUT)
    if profile_id.startswith("dcp:"):
        dcp_path = Path(profile_id[4:])
        if dcp_path.exists():
            lut3d = bake_dcp_profile_lut17(str(dcp_path.resolve()))
            if lut3d is not None:
                params["lut3d"] = np.round(lut3d.reshape(-1), 4).tolist()
                params["lut3dSize"] = int(lut3d.shape[0])
        return params

    # 2b. ICC / ICM Camera Profile (Capture One .icm / Custom .icc baked into 17^3 LUT)
    if profile_id.startswith("icc:"):
        icc_path = Path(profile_id[4:])
        if icc_path.exists():
            lut3d = bake_icc_profile_lut17(str(icc_path.resolve()))
            if lut3d is not None:
                params["lut3d"] = np.round(lut3d.reshape(-1), 4).tolist()
                params["lut3dSize"] = int(lut3d.shape[0])
        return params

    # 3. Brand-Aware Camera Matching Profiles (Canon, Sony, Nikon, Fuji)
    if profile_id in BRAND_PROFILES:
        spec = BRAND_PROFILES[profile_id]
        params["matrix"] = spec["matrix"]
        params["gamma"] = float(spec["gamma"])
        params["contrast"] = float(spec["contrast"])
        params["saturation"] = float(spec["saturation"])
        params["sCurve"] = float(spec.get("sCurve", 0.0))
        return params

    # 3b. Studio / Capture One & Pro Film Profiles
    if profile_id in CREATIVE_PROFILES:
        spec = CREATIVE_PROFILES[profile_id]
        params["matrix"] = spec["matrix"]
        params["gamma"] = float(spec["gamma"])
        params["contrast"] = float(spec["contrast"])
        params["saturation"] = float(spec["saturation"])
        params["sCurve"] = float(spec.get("sCurve", 0.0))
        return params

    # 4. Built-in Adobe / Lumina Studio Profiles
    if profile_id in ("adobe_color", "standard"):
        params["matrix"] = [
            [1.03, -0.015, -0.015],
            [-0.005, 1.01, -0.005],
            [-0.015, 0.005, 1.01],
        ]
        params["sCurve"] = 0.045
        params["saturation"] = 1.06
    elif profile_id in ("adobe_portrait", "portrait"):
        params["matrix"] = [
            [1.015, 0.0, 0.0],
            [0.0, 1.005, 0.0],
            [0.0, 0.0, 0.99],
        ]
        params["contrast"] = 0.95
    elif profile_id == "neutral":
        params["contrast"] = 0.90
    elif profile_id == "flat":
        params["offset"] = 0.05
        params["scale"] = 0.88
    return params


def fit_and_apply_camera_match(
    img_rgb: np.ndarray,
    target_ref_rgb: np.ndarray,
    amount: float = 1.0,
    cache_path: Path | None = None,
) -> np.ndarray:
    """Apply smooth 256x3 monotonic RGB curve matching neutral RAW to embedded camera JPEG."""
    if amount <= 1e-4:
        return img_rgb.astype(np.float32, copy=True)

    lut256 = fit_camera_match_curve256(img_rgb, target_ref_rgb, cache_path=cache_path)
    grid = np.linspace(0.0, 1.0, 256, dtype=np.float32)
    out = img_rgb.astype(np.float32, copy=True)
    for c in range(3):
        out[..., c] = np.interp(np.clip(out[..., c], 0.0, 1.0), grid, lut256[:, c]).astype(np.float32)
    return np.clip(img_rgb + (out - img_rgb) * amount, 0.0, 1.0)


def _apply_lut_with_amount(img_rgb: np.ndarray, lut: np.ndarray, amount: float) -> np.ndarray:
    if amount <= 1e-4:
        return img_rgb
    mapped = apply_3d_lut(img_rgb, lut, intensity=1.0)
    return np.clip(img_rgb + (mapped - img_rgb) * amount, 0.0, 1.0)


def apply_camera_profile(
    img_rgb: np.ndarray,
    profile_id: str,
    src_path: Path | None = None,
    amount: float = 1.0,
    cache_dir: Path | None = None,
    file_hash: str | None = None,
    camera_model: str | None = None,
) -> np.ndarray:
    """Apply unified Camera Profile parameters (100% identical math to WebGL2 Develop shader)."""
    if amount <= 1e-4:
        return img_rgb.astype(np.float32, copy=True)

    orig = img_rgb.astype(np.float32, copy=True)
    params = get_camera_profile_params(
        profile_id,
        src_path=src_path,
        cache_dir=cache_dir,
        file_hash=file_hash,
        camera_model=camera_model,
    )
    img = orig.copy()

    # 1. 3x3 Color Matrix
    mat = np.array(params["matrix"], dtype=np.float32)
    if not np.allclose(mat, np.eye(3, dtype=np.float32), atol=1e-5):
        img = np.clip(img @ mat.T, 0.0, 1.0)

    # 2. Gamma
    gamma = float(params["gamma"])
    if abs(gamma - 1.0) > 1e-4:
        img = np.power(np.clip(img, 0.0, 1.0), gamma)

    # 3. Linear scale/offset (Flat / Log)
    offset = float(params["offset"])
    scale = float(params["scale"])
    if abs(offset) > 1e-4 or abs(scale - 1.0) > 1e-4:
        img = np.clip(offset + img * scale, 0.0, 1.0)

    # 4. Filmic S-curve (Adobe Color)
    s_curve = float(params["sCurve"])
    if abs(s_curve) > 1e-4:
        img = np.clip(img + s_curve * np.sin(np.pi * (2.0 * img - 1.0)) * (img * (1.0 - img) * 4.0), 0.0, 1.0)

    # 5. Linear Contrast
    contrast = float(params["contrast"])
    if abs(contrast - 1.0) > 1e-4:
        img = np.clip(0.5 + (img - 0.5) * contrast, 0.0, 1.0)

    # 6. Saturation
    sat = float(params["saturation"])
    if abs(sat - 1.0) > 1e-4:
        luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2])[..., None]
        img = np.clip(luma + (img - luma) * sat, 0.0, 1.0)

    # 7. 256x3 Monotonic RGB Profile LUT (Camera Match)
    lut256_raw = params.get("lut256")
    if lut256_raw is not None:
        lut256 = np.asarray(lut256_raw, dtype=np.float32)
        grid = np.linspace(0.0, 1.0, 256, dtype=np.float32)
        for c in range(3):
            img[..., c] = np.interp(np.clip(img[..., c], 0.0, 1.0), grid, lut256[:, c]).astype(np.float32)

    # 8. 17x17x17 3D Profile LUT (.dcp HueSatMap/LookTable/ToneCurve or .icc/.icm)
    lut3d_raw = params.get("lut3d")
    if lut3d_raw is not None:
        n = int(params.get("lut3dSize", 17))
        lut3d = np.asarray(lut3d_raw, dtype=np.float32).reshape(n, n, n, 3)
        img = apply_3d_lut(img, lut3d, intensity=1.0)

    return np.clip(orig + (img - orig) * amount, 0.0, 1.0)
