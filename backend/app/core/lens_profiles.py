"""Hybrid Lens Profile Engine: 130+ Built-in Studio Lenses + Lensfun XML + Adobe .lcp & Mount-Aware EXIF Auto-Match."""

from __future__ import annotations

import hashlib
import os
import re
import urllib.request
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path
from typing import Any

from app.core.lens_db_builtin import BUILTIN_LENS_PROFILES

_USER_LENS_DIR: Path | None = None

LENSFUN_GITHUB_RAW_BASE = "https://raw.githubusercontent.com/lensfun/lensfun/master/data/db"
LENSFUN_DB_FILES: list[str] = [
    "mil-canon.xml",
    "slr-canon.xml",
    "mil-sony.xml",
    "slr-sony.xml",
    "mil-nikon.xml",
    "slr-nikon.xml",
    "mil-fujifilm.xml",
    "mil-sigma.xml",
    "slr-sigma.xml",
    "mil-tamron.xml",
    "slr-tamron.xml",
    "mil-samyang.xml",
    "mil-leica.xml",
    "mil-panasonic.xml",
    "mil-olympus.xml",
    "mil-zeiss.xml",
]


def set_user_lens_profiles_dir(path: Path) -> None:
    global _USER_LENS_DIR
    _USER_LENS_DIR = path
    path.mkdir(parents=True, exist_ok=True)
    clear_lens_profile_caches()


def get_user_lens_profiles_dir() -> Path:
    if _USER_LENS_DIR is not None:
        _USER_LENS_DIR.mkdir(parents=True, exist_ok=True)
        return _USER_LENS_DIR
    fallback = Path.home() / ".amezi_lumina_studio" / "lens_profiles"
    fallback.mkdir(parents=True, exist_ok=True)
    return fallback


def clear_lens_profile_caches() -> None:
    scan_lcp_profiles.cache_clear()
    scan_lensfun_profiles.cache_clear()


def _local_tag(tag: str) -> str:
    return tag.rsplit("}", 1)[-1] if "}" in tag else tag


def _attr_ci(attrib: dict[str, str], name: str) -> str:
    for k, v in attrib.items():
        if _local_tag(k) == name:
            return v.strip()
    return ""


def _safe_float(val: str | None, default: float = 0.0) -> float:
    if not val:
        return default
    try:
        return float(val)
    except ValueError:
        return default


# =============================================================================
# 1. Adobe Lightroom .lcp Parser & Unlimited Discovery
# =============================================================================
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
            fl = _safe_float(fl_str, 50.0)
            ap = _safe_float(ap_str, 2.8)
            entries.append({"fl": fl, "ap": ap, "k1": k1, "k2": k2, "v1": v1, "v2": v2})

    if not entries:
        for elem in root.iter():
            p1 = _attr_ci(elem.attrib, "RadialDistortParam1")
            vp1 = _attr_ci(elem.attrib, "VignetteModelParam1")
            if p1 or vp1:
                entries.append(
                    {
                        "fl": _safe_float(_attr_ci(elem.attrib, "FocalLength"), 50.0),
                        "ap": _safe_float(_attr_ci(elem.attrib, "ApertureValue"), 2.8),
                        "k1": _safe_float(p1, 0.0),
                        "k2": _safe_float(_attr_ci(elem.attrib, "RadialDistortParam2"), 0.0),
                        "v1": _safe_float(vp1, 0.0),
                        "v2": _safe_float(_attr_ci(elem.attrib, "VignetteModelParam2"), 0.0),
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
    """Scan user-imported .lcp profiles plus optional Adobe CameraRaw system folder (uncapped up to 3000)."""
    found: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    roots: list[Path] = [Path(user_dir_str)]
    adobe_sys = Path(os.environ.get("PROGRAMDATA", "C:\\ProgramData")) / "Adobe" / "CameraRaw" / "LensProfiles" / "1.0"
    if adobe_sys.exists():
        roots.append(adobe_sys)

    max_sys = 3000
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


# =============================================================================
# 2. Lensfun Open-Source XML (.xml) Parser, Scanner & 1-Click Sync
# =============================================================================
def parse_lensfun_xml(xml_path: Path) -> list[dict[str, Any]]:
    """
    Parse a Lensfun XML database file (<lensdatabase><lens>...) into calibrated studio profiles.
    Supports ptlens (a, b, c), poly3 (k1), poly5 (k1, k2) distortion & pa (k1, k2, k3) vignetting.
    """
    text = xml_path.read_text(encoding="utf-8", errors="ignore")
    root = ET.fromstring(text)

    profiles: list[dict[str, Any]] = []
    for lens_el in root.iter():
        if _local_tag(lens_el.tag) != "lens":
            continue
        maker = ""
        model = ""
        mount = ""
        dist_pts: list[dict[str, float]] = []
        vig_pts: list[dict[str, float]] = []

        for child in lens_el:
            ctag = _local_tag(child.tag)
            if ctag == "maker" and not maker:
                maker = (child.text or "").strip()
            elif ctag == "model" and not model:
                model = (child.text or "").strip()
            elif ctag == "mount" and not mount:
                mount = (child.text or "").strip()
            elif ctag == "calibration":
                for cal in child:
                    cal_tag = _local_tag(cal.tag)
                    if cal_tag == "distortion":
                        d_model = (cal.attrib.get("model") or "").lower()
                        fl = _safe_float(cal.attrib.get("focal"), 50.0)
                        if d_model == "ptlens":
                            a = _safe_float(cal.attrib.get("a"), 0.0)
                            b = _safe_float(cal.attrib.get("b"), 0.0)
                            c = _safe_float(cal.attrib.get("c"), 0.0)
                            # Convert PTLens (a*r^4 + b*r^3 + c*r^2) into Brown-Conrady (k1, k2)
                            dist_pts.append({"fl": fl, "k1": b + 0.55 * c, "k2": a})
                        elif d_model == "poly3":
                            k1 = _safe_float(cal.attrib.get("k1"), 0.0)
                            dist_pts.append({"fl": fl, "k1": k1, "k2": 0.0})
                        elif d_model == "poly5":
                            k1 = _safe_float(cal.attrib.get("k1"), 0.0)
                            k2 = _safe_float(cal.attrib.get("k2"), 0.0)
                            dist_pts.append({"fl": fl, "k1": k1, "k2": k2})
                    elif cal_tag == "vignetting":
                        v_model = (cal.attrib.get("model") or "").lower()
                        if v_model == "pa":
                            fl = _safe_float(cal.attrib.get("focal"), 50.0)
                            ap = _safe_float(cal.attrib.get("aperture"), 2.8)
                            v1 = _safe_float(cal.attrib.get("k1"), 0.0)
                            v2 = _safe_float(cal.attrib.get("k2"), 0.0)
                            vig_pts.append({"fl": fl, "ap": ap, "v1": v1, "v2": v2})

        if not model or (not dist_pts and not vig_pts):
            continue

        dist_pts.sort(key=lambda d: d["fl"])
        vig_pts.sort(key=lambda v: (v["fl"], v["ap"]))
        full_name = model if (maker and maker.lower() in model.lower()) else f"{maker} {model}".strip()
        slug = hashlib.sha1(f"{maker}|{model}".lower().encode("utf-8")).hexdigest()[:10]
        profiles.append(
            {
                "id": f"lensfun:{slug}",
                "make": maker or "Lensfun",
                "name": full_name,
                "exifLens": model,
                "mount": mount,
                "source": "lensfun",
                "dist": dist_pts,
                "vig": vig_pts,
            }
        )
    return profiles


@lru_cache(maxsize=4)
def scan_lensfun_profiles(user_dir_str: str) -> list[dict[str, Any]]:
    """Scan Lensfun XML files in user_dir/*.xml and user_dir/lensfun/*.xml."""
    base = Path(user_dir_str)
    if not base.exists():
        return []
    found: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    xml_files = sorted(list(base.glob("*.xml")) + list((base / "lensfun").glob("*.xml")))
    for p in xml_files:
        try:
            for item in parse_lensfun_xml(p):
                if item["id"] not in seen_ids:
                    seen_ids.add(item["id"])
                    found.append(item)
        except Exception:
            continue
    return found


def sync_lensfun_database(timeout_sec: float = 15.0) -> dict[str, Any]:
    """Download official open-source Lensfun XML database packs from GitHub into local storage."""
    dest_dir = get_user_lens_profiles_dir() / "lensfun"
    dest_dir.mkdir(parents=True, exist_ok=True)
    downloaded = 0
    errors: list[str] = []

    for fname in LENSFUN_DB_FILES:
        url = f"{LENSFUN_GITHUB_RAW_BASE}/{fname}"
        target = dest_dir / fname
        tmp = dest_dir / f".{fname}.tmp"
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "AMEZI-Lumina-Studio/2.7"})
            with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
                data = resp.read()
            if b"<lensdatabase" not in data:
                errors.append(f"{fname}: invalid XML response")
                continue
            tmp.write_bytes(data)
            os.replace(tmp, target)
            downloaded += 1
        except Exception as exc:
            tmp.unlink(missing_ok=True)
            errors.append(f"{fname}: {exc}")

    clear_lens_profile_caches()
    lf_profiles = scan_lensfun_profiles(str(get_user_lens_profiles_dir()))
    return {
        "ok": downloaded > 0,
        "filesDownloaded": downloaded,
        "totalLensfunProfiles": len(lf_profiles),
        "errors": errors[:6],
    }


# =============================================================================
# 3. Mount-Aware Fuzzy EXIF Auto-Match & Optical Parameter Interpolation
# =============================================================================
def _norm_text(s: str | None) -> str:
    """Normalize glued EXIF lens strings like 'EF70-200mm f/2.8L IS II USM' -> 'ef 70-200 mm 2.8 l is ii usm'."""
    t = (s or "").lower()
    # Separate glued mount prefixes: EF70-200 -> ef 70-200, RF24-70 -> rf 24-70, FE35 -> fe 35
    t = re.sub(r"\b(ef-s|ef-m|rf-s|rf|ef|fe|xf|gf|af-s|af-p)(?=\d)", r"\1 ", t)
    # Normalize f/2.8 or F2.8 -> 2.8
    t = re.sub(r"\bf\s*/\s*(\d+(?:\.\d+)?)", r" \1 ", t)
    t = re.sub(r"\bf(?=\d+(?:\.\d+)?)", " ", t)
    # Separate mm from digits: 70-200mm -> 70-200 mm
    t = re.sub(r"(\d)mm\b", r"\1 mm", t)
    # Separate trailing Canon L/S suffixes from aperture: 2.8l -> 2.8 l
    t = re.sub(r"(\d)([a-z])\b", r"\1 \2", t)
    return re.sub(r"[^a-z0-9.+-]+", " ", t).strip()


def _detect_mount_hint(norm_lens: str, norm_cam: str) -> str:
    tokens = set(norm_lens.split())
    if "rf" in tokens or "rf-s" in tokens:
        return "rf"
    if "ef" in tokens or "ef-s" in tokens or "ef-m" in tokens:
        return "ef"
    if "fe" in tokens:
        return "fe"
    if "xf" in tokens:
        return "xf"
    if "gf" in tokens:
        return "gf"
    if "z" in tokens and ("nikkor" in tokens or "nikon" in norm_cam):
        return "z"
    if "af-s" in tokens or "af-p" in tokens:
        return "f"
    return ""


def _extract_focal_sig(norm_lens: str) -> str:
    m = re.search(r"\b(\d{1,3}-\d{2,3})\b", norm_lens)
    if m:
        return m.group(1)
    m2 = re.search(r"\b(\d{1,3})\s*mm\b", norm_lens)
    return m2.group(1) if m2 else ""


def match_lens_profile(lens_model: str | None, camera_model: str | None = None) -> str | None:
    """Mount-aware fuzzy EXIF auto-match: User/Adobe .lcp -> Lensfun XML -> 130+ Built-in Studio Lenses."""
    if not lens_model:
        return None
    norm = _norm_text(lens_model)
    cam_norm = _norm_text(camera_model)
    mount_hint = _detect_mount_hint(norm, cam_norm)
    focal_sig = _extract_focal_sig(norm)

    # 1. Check .lcp profiles first (exact/substring match)
    lcp_list = scan_lcp_profiles(str(get_user_lens_profiles_dir()))
    for lp in lcp_list:
        ex = _norm_text(lp.get("exifLens"))
        nm = _norm_text(lp.get("name"))
        if ex and (ex in norm or norm in ex):
            return str(lp["id"])
        if nm and (nm in norm or norm in nm):
            return str(lp["id"])

    # 2. Check Lensfun XML profiles (if synced/imported)
    lf_list = scan_lensfun_profiles(str(get_user_lens_profiles_dir()))
    if lf_list:
        best_lf_id: str | None = None
        best_lf_score = 0
        norm_words = set(norm.split())
        for lf in lf_list:
            nm = _norm_text(lf.get("name"))
            ex = _norm_text(lf.get("exifLens"))
            if ex and (ex == norm or nm == norm):
                return str(lf["id"])
            if focal_sig and focal_sig not in nm:
                continue
            lf_words = set(nm.split())
            overlap = len(norm_words & lf_words)
            if overlap >= 3:
                score = overlap * 3
                if lf.get("make", "").lower() in norm or lf.get("make", "").lower() in cam_norm:
                    score += 4
                if score > best_lf_score:
                    best_lf_score = score
                    best_lf_id = str(lf["id"])
        if best_lf_id and best_lf_score >= 12:
            return best_lf_id

    # 3. Score built-in profiles with mount & focal-length awareness
    best_id: str | None = None
    best_score = 0
    for bp in BUILTIN_LENS_PROFILES:
        bp_mount = str(bp.get("mount") or "")
        # Strict mount guard when both EXIF and profile declare conflicting Canon/Nikon/Fuji mounts
        if mount_hint and bp_mount and mount_hint != bp_mount:
            if {mount_hint, bp_mount} in ({"ef", "rf"}, {"z", "f"}, {"xf", "gf"}):
                continue

        # Strict focal-length guard: if EXIF specifies a focal length (e.g. '28-75' or '85'),
        # the candidate profile must share that focal length!
        bp_w, bp_t = int(round(float(bp["wideFl"]))), int(round(float(bp["teleFl"])))
        bp_focal_sig = f"{bp_w}-{bp_t}" if bp_w != bp_t else str(bp_w)
        if focal_sig and focal_sig != bp_focal_sig:
            continue

        score = 0
        make_l = bp["make"].lower()
        first_party_brands = ("canon", "sony", "nikon", "fujifilm", "panasonic", "leica")
        # Never match another brand's first-party native lens onto a different camera brand
        if make_l in first_party_brands and make_l not in norm and cam_norm:
            other_cam = any(b in cam_norm and b != make_l for b in first_party_brands)
            if other_cam:
                continue

        if make_l in norm:
            score += 5
        elif make_l in cam_norm:
            score += 2
        if mount_hint and bp_mount == mount_hint:
            score += 4

        # Recognize third-party trademark signatures when EXIF omits the manufacturer name
        if make_l == "tamron" and any(sig in norm for sig in ("di iii", "vxd", "rxd", "vc usd")):
            score += 5
        elif make_l == "sigma" and any(sig in norm for sig in ("dg dn", "dg hsm", "dc dn")):
            score += 5

        tokens: list[str] = bp["tokens"]
        matched_tokens = 0
        for tok in tokens:
            t_clean = tok.lower().replace("mm", "")
            if t_clean and re.search(rf"(?<![0-9.]){re.escape(t_clean)}(?![0-9.])", norm):
                score += 5 if ("-" in t_clean or t_clean.isdigit()) else 3
                matched_tokens += 1
        if matched_tokens >= 2 and score > best_score:
            best_score = score
            best_id = str(bp["id"])
    return best_id


def list_lens_profiles_for_photo(
    lens_model: str | None = None,
    camera_model: str | None = None,
) -> dict[str, Any]:
    user_dir = str(get_user_lens_profiles_dir())
    lcp_list = scan_lcp_profiles(user_dir)
    lf_list = scan_lensfun_profiles(user_dir)
    auto_id = match_lens_profile(lens_model, camera_model)

    profiles: list[dict[str, Any]] = []
    for lp in lcp_list:
        profiles.append({"id": lp["id"], "make": lp["make"], "name": lp["name"], "source": "lcp"})
    for lf in lf_list:
        profiles.append({"id": lf["id"], "make": lf["make"], "name": lf["name"], "source": "lensfun"})
    for bp in BUILTIN_LENS_PROFILES:
        profiles.append({"id": bp["id"], "make": bp["make"], "name": bp["name"], "source": "builtin"})

    return {
        "detectedLens": lens_model,
        "autoMatchId": auto_id,
        "totalCount": len(profiles),
        "counts": {
            "builtin": len(BUILTIN_LENS_PROFILES),
            "lcp": len(lcp_list),
            "lensfun": len(lf_list),
        },
        "profiles": profiles,
    }


def _interp_1d(pts: list[dict[str, float]], fl: float, keys: tuple[str, ...]) -> tuple[float, ...]:
    if not pts:
        return tuple(0.0 for _ in keys)
    if len(pts) == 1 or fl <= pts[0]["fl"]:
        return tuple(float(pts[0].get(k, 0.0)) for k in keys)
    if fl >= pts[-1]["fl"]:
        return tuple(float(pts[-1].get(k, 0.0)) for k in keys)
    for i in range(len(pts) - 1):
        p0, p1 = pts[i], pts[i + 1]
        if p0["fl"] <= fl <= p1["fl"]:
            span = max(1e-6, p1["fl"] - p0["fl"])
            t = (fl - p0["fl"]) / span
            return tuple(
                float(p0.get(k, 0.0)) + (float(p1.get(k, 0.0)) - float(p0.get(k, 0.0))) * t
                for k in keys
            )
    return tuple(float(pts[-1].get(k, 0.0)) for k in keys)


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
    user_dir = str(get_user_lens_profiles_dir())

    # 1. Check .lcp profiles
    if target_id.startswith("lcp:"):
        for lp in scan_lcp_profiles(user_dir):
            if lp["id"] == target_id:
                entries = lp["entries"]
                best = min(entries, key=lambda e: abs(e["fl"] - fl) + abs(e["ap"] - ap) * 4.0)
                return {
                    "id": lp["id"],
                    "name": lp["name"],
                    "make": lp["make"],
                    "source": "lcp",
                    "k1": round(float(best["k1"]), 5),
                    "k2": round(float(best["k2"]), 5),
                    "v1": round(float(best["v1"]), 5),
                    "v2": round(float(best["v2"]), 5),
                }

    # 2. Check Lensfun XML profiles
    if target_id.startswith("lensfun:"):
        for lf in scan_lensfun_profiles(user_dir):
            if lf["id"] == target_id:
                k1, k2 = _interp_1d(lf.get("dist") or [], fl, ("k1", "k2"))
                vig_pts = lf.get("vig") or []
                if vig_pts:
                    best_v = min(vig_pts, key=lambda e: abs(e["fl"] - fl) * 2.0 + abs(e["ap"] - ap) * 6.0)
                    v1, v2 = float(best_v["v1"]), float(best_v["v2"])
                else:
                    v1, v2 = 0.0, 0.0
                return {
                    "id": lf["id"],
                    "name": lf["name"],
                    "make": lf["make"],
                    "source": "lensfun",
                    "k1": round(k1, 5),
                    "k2": round(k2, 5),
                    "v1": round(v1, 5),
                    "v2": round(v2, 5),
                }

    # 3. Check built-in lens database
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
