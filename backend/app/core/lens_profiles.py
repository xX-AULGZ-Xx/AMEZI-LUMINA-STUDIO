"""Hybrid Lens Profile Engine: Built-in Studio Lenses + Adobe .lcp Auto-Discovery & EXIF Auto-Match."""

from __future__ import annotations

import os
import re
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path
from typing import Any

# Built-in curated studio/portrait lenses:
# Each entry has optional zoom endpoints (wide_fl, tele_fl) and calibrated (k1, k2, v1, v2)
# where k1/k2 are Brown-Conrady radial distortion params and v1/v2 are cos^4 vignette falloff params (negative = darker corners)
BUILTIN_LENS_PROFILES: list[dict[str, Any]] = [
    # Canon RF & EF
    {
        "id": "builtin_canon_rf_24_70_28",
        "make": "Canon",
        "name": "Canon RF 24-70mm f/2.8L IS USM",
        "tokens": ["rf", "24-70", "2.8"],
        "wideFl": 24.0, "teleFl": 70.0,
        "wide": (-0.095, 0.018, -0.34, 0.06),
        "tele": (0.042, -0.008, -0.24, 0.04),
    },
    {
        "id": "builtin_canon_rf_28_70_20",
        "make": "Canon",
        "name": "Canon RF 28-70mm f/2L USM",
        "tokens": ["rf", "28-70", "2"],
        "wideFl": 28.0, "teleFl": 70.0,
        "wide": (-0.085, 0.014, -0.38, 0.07),
        "tele": (0.036, -0.006, -0.26, 0.04),
    },
    {
        "id": "builtin_canon_rf_50_12",
        "make": "Canon",
        "name": "Canon RF 50mm f/1.2L USM",
        "tokens": ["rf", "50mm", "1.2"],
        "wideFl": 50.0, "teleFl": 50.0,
        "wide": (0.016, -0.004, -0.40, 0.08),
        "tele": (0.016, -0.004, -0.40, 0.08),
    },
    {
        "id": "builtin_canon_rf_85_12",
        "make": "Canon",
        "name": "Canon RF 85mm f/1.2L USM",
        "tokens": ["rf", "85mm", "1.2"],
        "wideFl": 85.0, "teleFl": 85.0,
        "wide": (0.022, -0.004, -0.36, 0.06),
        "tele": (0.022, -0.004, -0.36, 0.06),
    },
    {
        "id": "builtin_canon_rf_35_18",
        "make": "Canon",
        "name": "Canon RF 35mm f/1.8 Macro IS STM",
        "tokens": ["rf", "35mm", "1.8"],
        "wideFl": 35.0, "teleFl": 35.0,
        "wide": (-0.068, 0.012, -0.34, 0.06),
        "tele": (-0.068, 0.012, -0.34, 0.06),
    },
    {
        "id": "builtin_canon_rf_70_200_28",
        "make": "Canon",
        "name": "Canon RF 70-200mm f/2.8L IS USM",
        "tokens": ["rf", "70-200", "2.8"],
        "wideFl": 70.0, "teleFl": 200.0,
        "wide": (0.028, -0.005, -0.22, 0.03),
        "tele": (0.048, -0.009, -0.28, 0.05),
    },
    {
        "id": "builtin_canon_ef_24_70_28_ii",
        "make": "Canon",
        "name": "Canon EF 24-70mm f/2.8L II USM",
        "tokens": ["ef", "24-70", "2.8"],
        "wideFl": 24.0, "teleFl": 70.0,
        "wide": (-0.072, 0.014, -0.32, 0.05),
        "tele": (0.034, -0.006, -0.22, 0.03),
    },
    {
        "id": "builtin_canon_ef_50_14",
        "make": "Canon",
        "name": "Canon EF 50mm f/1.4 USM",
        "tokens": ["ef", "50mm", "1.4"],
        "wideFl": 50.0, "teleFl": 50.0,
        "wide": (-0.026, 0.004, -0.36, 0.07),
        "tele": (-0.026, 0.004, -0.36, 0.07),
    },
    {
        "id": "builtin_canon_ef_85_18",
        "make": "Canon",
        "name": "Canon EF 85mm f/1.8 USM",
        "tokens": ["ef", "85mm", "1.8"],
        "wideFl": 85.0, "teleFl": 85.0,
        "wide": (0.018, -0.003, -0.30, 0.05),
        "tele": (0.018, -0.003, -0.30, 0.05),
    },
    # Sony FE
    {
        "id": "builtin_sony_fe_24_70_28_gm2",
        "make": "Sony",
        "name": "Sony FE 24-70mm f/2.8 GM II",
        "tokens": ["fe", "24-70", "2.8"],
        "wideFl": 24.0, "teleFl": 70.0,
        "wide": (-0.088, 0.016, -0.32, 0.05),
        "tele": (0.038, -0.007, -0.22, 0.03),
    },
    {
        "id": "builtin_sony_fe_24_14_gm",
        "make": "Sony",
        "name": "Sony FE 24mm f/1.4 GM",
        "tokens": ["fe", "24mm", "1.4"],
        "wideFl": 24.0, "teleFl": 24.0,
        "wide": (-0.052, 0.010, -0.40, 0.08),
        "tele": (-0.052, 0.010, -0.40, 0.08),
    },
    {
        "id": "builtin_sony_fe_35_14_gm",
        "make": "Sony",
        "name": "Sony FE 35mm f/1.4 GM",
        "tokens": ["fe", "35mm", "1.4"],
        "wideFl": 35.0, "teleFl": 35.0,
        "wide": (-0.036, 0.007, -0.38, 0.07),
        "tele": (-0.036, 0.007, -0.38, 0.07),
    },
    {
        "id": "builtin_sony_fe_50_12_gm",
        "make": "Sony",
        "name": "Sony FE 50mm f/1.2 GM",
        "tokens": ["fe", "50mm", "1.2"],
        "wideFl": 50.0, "teleFl": 50.0,
        "wide": (0.014, -0.003, -0.42, 0.08),
        "tele": (0.014, -0.003, -0.42, 0.08),
    },
    {
        "id": "builtin_sony_fe_85_14_gm",
        "make": "Sony",
        "name": "Sony FE 85mm f/1.4 GM",
        "tokens": ["fe", "85mm", "1.4"],
        "wideFl": 85.0, "teleFl": 85.0,
        "wide": (0.024, -0.004, -0.34, 0.06),
        "tele": (0.024, -0.004, -0.34, 0.06),
    },
    {
        "id": "builtin_sony_fe_70_200_28_gm2",
        "make": "Sony",
        "name": "Sony FE 70-200mm f/2.8 GM II",
        "tokens": ["fe", "70-200", "2.8"],
        "wideFl": 70.0, "teleFl": 200.0,
        "wide": (0.024, -0.004, -0.22, 0.03),
        "tele": (0.046, -0.008, -0.28, 0.05),
    },
    # Nikon Z
    {
        "id": "builtin_nikon_z_24_70_28",
        "make": "Nikon",
        "name": "NIKKOR Z 24-70mm f/2.8 S",
        "tokens": ["z", "24-70", "2.8"],
        "wideFl": 24.0, "teleFl": 70.0,
        "wide": (-0.074, 0.013, -0.30, 0.05),
        "tele": (0.032, -0.006, -0.20, 0.03),
    },
    {
        "id": "builtin_nikon_z_35_18",
        "make": "Nikon",
        "name": "NIKKOR Z 35mm f/1.8 S",
        "tokens": ["z", "35mm", "1.8"],
        "wideFl": 35.0, "teleFl": 35.0,
        "wide": (-0.028, 0.005, -0.32, 0.05),
        "tele": (-0.028, 0.005, -0.32, 0.05),
    },
    {
        "id": "builtin_nikon_z_50_12",
        "make": "Nikon",
        "name": "NIKKOR Z 50mm f/1.2 S",
        "tokens": ["z", "50mm", "1.2"],
        "wideFl": 50.0, "teleFl": 50.0,
        "wide": (0.012, -0.003, -0.36, 0.07),
        "tele": (0.012, -0.003, -0.36, 0.07),
    },
    {
        "id": "builtin_nikon_z_85_12",
        "make": "Nikon",
        "name": "NIKKOR Z 85mm f/1.2 S",
        "tokens": ["z", "85mm", "1.2"],
        "wideFl": 85.0, "teleFl": 85.0,
        "wide": (0.020, -0.004, -0.34, 0.06),
        "tele": (0.020, -0.004, -0.34, 0.06),
    },
    # Fujifilm XF
    {
        "id": "builtin_fuji_xf_16_55_28",
        "make": "Fujifilm",
        "name": "Fujinon XF 16-55mm f/2.8 R LM WR",
        "tokens": ["xf", "16-55", "2.8"],
        "wideFl": 16.0, "teleFl": 55.0,
        "wide": (-0.086, 0.015, -0.30, 0.05),
        "tele": (0.036, -0.006, -0.22, 0.03),
    },
    {
        "id": "builtin_fuji_xf_23_14",
        "make": "Fujifilm",
        "name": "Fujinon XF 23mm f/1.4 R LM WR",
        "tokens": ["xf", "23mm", "1.4"],
        "wideFl": 23.0, "teleFl": 23.0,
        "wide": (-0.044, 0.008, -0.34, 0.06),
        "tele": (-0.044, 0.008, -0.34, 0.06),
    },
    {
        "id": "builtin_fuji_xf_35_14",
        "make": "Fujifilm",
        "name": "Fujinon XF 35mm f/1.4 R",
        "tokens": ["xf", "35mm", "1.4"],
        "wideFl": 35.0, "teleFl": 35.0,
        "wide": (-0.024, 0.005, -0.34, 0.06),
        "tele": (-0.024, 0.005, -0.34, 0.06),
    },
    {
        "id": "builtin_fuji_xf_56_12",
        "make": "Fujifilm",
        "name": "Fujinon XF 56mm f/1.2 R",
        "tokens": ["xf", "56mm", "1.2"],
        "wideFl": 56.0, "teleFl": 56.0,
        "wide": (0.018, -0.003, -0.36, 0.07),
        "tele": (0.018, -0.003, -0.36, 0.07),
    },
    # Sigma & Tamron
    {
        "id": "builtin_sigma_35_14_art",
        "make": "Sigma",
        "name": "Sigma 35mm f/1.4 DG DN Art",
        "tokens": ["sigma", "35mm", "1.4"],
        "wideFl": 35.0, "teleFl": 35.0,
        "wide": (-0.056, 0.010, -0.38, 0.07),
        "tele": (-0.056, 0.010, -0.38, 0.07),
    },
    {
        "id": "builtin_sigma_85_14_art",
        "make": "Sigma",
        "name": "Sigma 85mm f/1.4 DG DN Art",
        "tokens": ["sigma", "85mm", "1.4"],
        "wideFl": 85.0, "teleFl": 85.0,
        "wide": (0.044, -0.007, -0.34, 0.06),
        "tele": (0.044, -0.007, -0.34, 0.06),
    },
    {
        "id": "builtin_tamron_28_75_28_g2",
        "make": "Tamron",
        "name": "Tamron 28-75mm f/2.8 Di III VXD G2",
        "tokens": ["tamron", "28-75", "2.8"],
        "wideFl": 28.0, "teleFl": 75.0,
        "wide": (-0.076, 0.014, -0.32, 0.05),
        "tele": (0.040, -0.007, -0.24, 0.04),
    },
]

_USER_LENS_DIR: Path | None = None


def set_user_lens_profiles_dir(path: Path) -> None:
    global _USER_LENS_DIR
    _USER_LENS_DIR = path
    path.mkdir(parents=True, exist_ok=True)
    scan_lcp_profiles.cache_clear()


def get_user_lens_profiles_dir() -> Path:
    if _USER_LENS_DIR is not None:
        _USER_LENS_DIR.mkdir(parents=True, exist_ok=True)
        return _USER_LENS_DIR
    fallback = Path.home() / ".amezi_lumina_studio" / "lens_profiles"
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _attr_ci(attrib: dict[str, str], name: str) -> str:
    for k, v in attrib.items():
        if _local_tag(k) == name:
            return v.strip()
    return ""


def parse_lcp_file(lcp_path: Path) -> dict[str, Any]:
    """
    Parse an Adobe Lightroom .lcp (Lens Correction Profile) XML file.
    Extracts make, pretty name, lens EXIF string, and focal-length/aperture optical entries.
    """
    text = lcp_path.read_text(encoding="utf-8", errors="ignore")
    root = ET.fromstring(text)

    make = ""
    lens_name = ""
    lens_exif = ""
    entries: list[dict[str, float]] = []

    for elem in root.iter():
        if _local_tag(elem.tag) != "Description":
            continue
        m = _attr_ci(elem.attrib, "Make")
        lp = _attr_ci(elem.attrib, "LensPrettyName")
        le = _attr_ci(elem.attrib, "Lens")
        if m and not make:
            make = m
        if lp and not lens_name:
            lens_name = lp
        if le and not lens_exif:
            lens_exif = le

        fl_str = _attr_ci(elem.attrib, "FocalLength")
        ap_str = _attr_ci(elem.attrib, "ApertureValue")
        k1, k2, v1, v2 = 0.0, 0.0, 0.0, 0.0
        has_model = False
        for sub in elem.iter():
            ltag = _local_tag(sub.tag)
            if ltag == "PerspectiveModel":
                for p in sub.iter():
                    p1 = _attr_ci(p.attrib, "RadialDistortParam1")
                    p2 = _attr_ci(p.attrib, "RadialDistortParam2")
                    if p1:
                        try:
                            k1 = float(p1)
                            has_model = True
                        except ValueError:
                            pass
                    if p2:
                        try:
                            k2 = float(p2)
                        except ValueError:
                            pass
            elif ltag == "VignetteModel":
                for p in sub.iter():
                    vp1 = _attr_ci(p.attrib, "VignetteModelParam1")
                    vp2 = _attr_ci(p.attrib, "VignetteModelParam2")
                    if vp1:
                        try:
                            v1 = float(vp1)
                            has_model = True
                        except ValueError:
                            pass
                    if vp2:
                        try:
                            v2 = float(vp2)
                        except ValueError:
                            pass
        if has_model:
            fl = float(fl_str) if fl_str else 50.0
            ap = float(ap_str) if ap_str else 2.8
            entries.append({"fl": fl, "ap": ap, "k1": k1, "k2": k2, "v1": v1, "v2": v2})

    if not entries:
        # Also support simplified flat attributes on rdf:Description
        for elem in root.iter():
            p1 = _attr_ci(elem.attrib, "RadialDistortParam1")
            vp1 = _attr_ci(elem.attrib, "VignetteModelParam1")
            if p1 or vp1:
                entries.append(
                    {
                        "fl": float(_attr_ci(elem.attrib, "FocalLength") or 50.0),
                        "ap": float(_attr_ci(elem.attrib, "ApertureValue") or 2.8),
                        "k1": float(p1 or 0.0),
                        "k2": float(_attr_ci(elem.attrib, "RadialDistortParam2") or 0.0),
                        "v1": float(vp1 or 0.0),
                        "v2": float(_attr_ci(elem.attrib, "VignetteModelParam2") or 0.0),
                    }
                )
                break

    if not entries:
        raise ValueError(f"No PerspectiveModel or VignetteModel found in {lcp_path.name}")

    return {
        "id": f"lcp:{lcp_path.name}",
        "make": make or "Adobe LCP",
        "name": lens_name or lens_exif or lcp_path.stem,
        "exifLens": lens_exif or lens_name or lcp_path.stem,
        "path": str(lcp_path.resolve()),
        "source": "lcp",
        "entries": entries,
    }


@lru_cache(maxsize=4)
def scan_lcp_profiles(user_dir_str: str) -> list[dict[str, Any]]:
    """Scan user-imported .lcp profiles plus optional Adobe CameraRaw system folder."""
    found: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    roots: list[Path] = [Path(user_dir_str)]
    adobe_sys = Path(os.environ.get("PROGRAMDATA", "C:\\ProgramData")) / "Adobe" / "CameraRaw" / "LensProfiles" / "1.0"
    if adobe_sys.exists():
        roots.append(adobe_sys)

    max_sys = 120
    sys_count = 0
    for idx, root in enumerate(roots):
        if not root.exists():
            continue
        pattern = "*.lcp" if idx == 0 else "**/*.lcp"
        for p in sorted(root.glob(pattern)):
            if idx > 0 and sys_count >= max_sys:
                break
            try:
                parsed = parse_lcp_file(p)
                if parsed["id"] not in seen_ids:
                    seen_ids.add(parsed["id"])
                    found.append(parsed)
                    if idx > 0:
                        sys_count += 1
            except Exception:
                continue
    return found


def _norm_text(s: str | None) -> str:
    return re.sub(r"[^a-z0-9.+-]+", " ", (s or "").lower()).strip()


def match_lens_profile(lens_model: str | None, camera_model: str | None = None) -> str | None:
    """Fuzzy-match EXIF lens_model against user/Adobe .lcp profiles first, then built-in DB."""
    if not lens_model:
        return None
    norm = _norm_text(lens_model)
    cam_norm = _norm_text(camera_model)

    # 1. Check .lcp profiles first (exact/substring match)
    lcp_list = scan_lcp_profiles(str(get_user_lens_profiles_dir()))
    for lp in lcp_list:
        ex = _norm_text(lp.get("exifLens"))
        nm = _norm_text(lp.get("name"))
        if ex and (ex in norm or norm in ex):
            return str(lp["id"])
        if nm and (nm in norm or norm in nm):
            return str(lp["id"])

    # 2. Score built-in profiles by token hits
    best_id: str | None = None
    best_score = 0
    for bp in BUILTIN_LENS_PROFILES:
        score = 0
        make_l = bp["make"].lower()
        if make_l in norm or make_l in cam_norm:
            score += 2
        tokens: list[str] = bp["tokens"]
        matched_tokens = 0
        for tok in tokens:
            t_clean = tok.lower().replace("mm", "")
            if tok.lower() in norm or (t_clean and re.search(rf"(?<![0-9.]){re.escape(t_clean)}(?![0-9.])", norm)):
                score += 4
                matched_tokens += 1
        if matched_tokens >= 2 and score > best_score:
            best_score = score
            best_id = str(bp["id"])
    return best_id


def list_lens_profiles_for_photo(
    lens_model: str | None = None,
    camera_model: str | None = None,
) -> dict[str, Any]:
    lcp_list = scan_lcp_profiles(str(get_user_lens_profiles_dir()))
    auto_id = match_lens_profile(lens_model, camera_model)
    profiles: list[dict[str, Any]] = []
    for lp in lcp_list:
        profiles.append(
            {
                "id": lp["id"],
                "make": lp["make"],
                "name": lp["name"],
                "source": "lcp",
            }
        )
    for bp in BUILTIN_LENS_PROFILES:
        profiles.append(
            {
                "id": bp["id"],
                "make": bp["make"],
                "name": bp["name"],
                "source": "builtin",
            }
        )
    return {
        "detectedLens": lens_model,
        "autoMatchId": auto_id,
        "profiles": profiles,
    }


def resolve_lens_correction_params(
    profile_id: str,
    lens_model: str | None = None,
    camera_model: str | None = None,
    focal_length: float | None = None,
    aperture: float | None = None,
) -> dict[str, Any]:
    """
    Resolve optical distortion (k1, k2) and vignette (v1, v2) coefficients for a photo.
    Interpolates smoothly by focal length & scales vignetting gently by aperture.
    """
    target_id = profile_id
    if not target_id or target_id == "auto":
        target_id = match_lens_profile(lens_model, camera_model) or ""

    fl = float(focal_length) if focal_length and focal_length > 1.0 else 50.0
    ap = float(aperture) if aperture and aperture > 0.5 else 2.8

    # 1. Check .lcp profiles
    if target_id.startswith("lcp:"):
        for lp in scan_lcp_profiles(str(get_user_lens_profiles_dir())):
            if lp["id"] == target_id:
                entries = lp["entries"]
                best = min(entries, key=lambda e: abs(e["fl"] - fl) + abs(e["ap"] - ap) * 4.0)
                return {
                    "id": lp["id"],
                    "name": lp["name"],
                    "make": lp["make"],
                    "source": "lcp",
                    "k1": float(best["k1"]),
                    "k2": float(best["k2"]),
                    "v1": float(best["v1"]),
                    "v2": float(best["v2"]),
                }

    # 2. Check built-in lens database
    for bp in BUILTIN_LENS_PROFILES:
        if bp["id"] == target_id:
            w_fl, t_fl = float(bp["wideFl"]), float(bp["teleFl"])
            t = 0.0 if abs(t_fl - w_fl) < 1e-3 else max(0.0, min(1.0, (fl - w_fl) / (t_fl - w_fl)))
            wk1, wk2, wv1, wv2 = bp["wide"]
            tk1, tk2, tv1, tv2 = bp["tele"]
            k1 = wk1 + (tk1 - wk1) * t
            k2 = wk2 + (tk2 - wk2) * t
            v1 = wv1 + (tv1 - wv1) * t
            v2 = wv2 + (tv2 - wv2) * t
            # Aperture attenuation: stopped-down lenses (f/5.6+) have gentler natural vignetting
            ap_scale = 1.0 if ap <= 2.8 else max(0.35, 2.8 / ap)
            return {
                "id": bp["id"],
                "name": bp["name"],
                "make": bp["make"],
                "source": "builtin",
                "k1": round(k1, 5),
                "k2": round(k2, 5),
                "v1": round(v1 * ap_scale, 5),
                "v2": round(v2 * ap_scale, 5),
            }

    return {
        "id": "none",
        "name": "No Matching Lens Profile",
        "make": "",
        "source": "none",
        "k1": 0.0,
        "k2": 0.0,
        "v1": 0.0,
        "v2": 0.0,
    }
