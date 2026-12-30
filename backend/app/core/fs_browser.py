"""Phase 29: Real Local Filesystem Browser, Windows Drive/SD Card Detector & Fast RAW Thumbnailer."""

from __future__ import annotations

import ctypes
import hashlib
import os
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageOps

from app.core.camera_profiles import _extract_embedded_raw_preview
from app.core.raw_loader import is_raw_file, is_supported_image

_SKIP_DIR_NAMES = {
    "$recycle.bin",
    "system volume information",
    "recovery",
    "perflogs",
    "windows",
    "programdata",
    "node_modules",
    ".git",
    "__pycache__",
    ".venv",
}

_DRIVE_TYPE_MAP = {
    2: "removable",  # SD Card / USB Flash / Camera
    3: "fixed",      # Local SSD / HDD
    4: "network",    # NAS / SMB Share
    5: "optical",    # CD / DVD
    6: "ramdisk",
}


def _get_windows_volume_label(drive_root: str) -> str:
    if sys.platform != "win32":
        return ""
    try:
        vol_buf = ctypes.create_unicode_buffer(261)
        fs_buf = ctypes.create_unicode_buffer(261)
        serial = ctypes.c_uint32(0)
        max_comp = ctypes.c_uint32(0)
        flags = ctypes.c_uint32(0)
        ok = ctypes.windll.kernel32.GetVolumeInformationW(
            ctypes.c_wchar_p(drive_root),
            vol_buf,
            len(vol_buf),
            ctypes.byref(serial),
            ctypes.byref(max_comp),
            ctypes.byref(flags),
            fs_buf,
            len(fs_buf),
        )
        return vol_buf.value.strip() if ok else ""
    except Exception:
        return ""


def list_fs_roots() -> dict[str, Any]:
    """Return Quick Access folders and real mounted local/removable/network drives."""
    home = Path.home()
    quick_candidates = [
        ("Pictures", home / "Pictures"),
        ("Desktop", home / "Desktop"),
        ("Downloads", home / "Downloads"),
        ("Documents", home / "Documents"),
        ("Home", home),
    ]
    quick_access: list[dict[str, Any]] = []
    seen_quick: set[str] = set()
    for name, p in quick_candidates:
        if p.exists() and p.is_dir():
            norm = str(p).lower()
            if norm not in seen_quick:
                seen_quick.add(norm)
                quick_access.append({"name": name, "path": str(p), "kind": "quick"})

    drives: list[dict[str, Any]] = []
    if sys.platform == "win32":
        try:
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()
            for idx in range(26):
                if not (bitmask & (1 << idx)):
                    continue
                letter = chr(65 + idx)
                root = f"{letter}:\\"
                try:
                    dtype_code = int(ctypes.windll.kernel32.GetDriveTypeW(ctypes.c_wchar_p(root)))
                except Exception:
                    dtype_code = 3
                dtype = _DRIVE_TYPE_MAP.get(dtype_code, "fixed")
                if dtype == "optical":
                    continue
                if not Path(root).exists():
                    continue
                vol_label = _get_windows_volume_label(root)
                display_name = f"{vol_label} ({letter}:)" if vol_label else f"Local Disk ({letter}:)"
                if dtype == "removable" and not vol_label:
                    display_name = f"Removable / SD ({letter}:)"
                drives.append(
                    {
                        "name": display_name,
                        "label": vol_label,
                        "path": root,
                        "driveType": dtype,
                    }
                )
        except Exception:
            pass
    else:
        drives.append({"name": "Root (/)", "label": "Root", "path": "/", "driveType": "fixed"})

    return {"quickAccess": quick_access, "drives": drives}


def list_subfolders(folder_path: str) -> list[dict[str, Any]]:
    """List immediate non-hidden child directories with hasChildren flag and direct photo count."""
    target = Path(folder_path)
    if not target.exists() or not target.is_dir():
        return []

    dirs: list[dict[str, Any]] = []
    try:
        entries = list(os.scandir(target))
    except OSError:
        return []

    entries.sort(key=lambda e: e.name.lower())
    for entry in entries:
        try:
            if not entry.is_dir(follow_symlinks=False):
                continue
        except OSError:
            continue
        name = entry.name
        if name.startswith(".") or name.startswith("$") or name.lower() in _SKIP_DIR_NAMES:
            continue

        has_children = False
        photo_count = 0
        try:
            with os.scandir(entry.path) as sub_it:
                checked = 0
                for sub in sub_it:
                    checked += 1
                    try:
                        if sub.is_dir(follow_symlinks=False):
                            if not sub.name.startswith(".") and not sub.name.startswith("$"):
                                has_children = True
                        elif sub.is_file(follow_symlinks=False) and is_supported_image(Path(sub.name)):
                            photo_count += 1
                    except OSError:
                        pass
                    if checked >= 400 and has_children:
                        break
        except OSError:
            pass

        dirs.append(
            {
                "name": name,
                "path": entry.path,
                "hasChildren": has_children,
                "photoCount": photo_count,
            }
        )
    return dirs


def scan_folder_media(
    folder_path: str,
    *,
    include_subfolders: bool = False,
    existing_paths: set[str] | None = None,
    max_files: int = 2000,
) -> list[dict[str, Any]]:
    """
    Scan a real local directory for supported JPG/PNG/RAW media files and flag
    which files are already imported in the active SQLite catalog.
    """
    target = Path(folder_path)
    if not target.exists() or not target.is_dir():
        return []

    norm_existing = {p.rstrip("\\/").lower() for p in (existing_paths or set())}
    found: list[Path] = []

    if include_subfolders:
        for root, dirnames, filenames in os.walk(target):
            dirnames[:] = sorted(
                d for d in dirnames if not d.startswith(".") and not d.startswith("$") and d.lower() not in _SKIP_DIR_NAMES
            )
            for fn in sorted(filenames):
                p = Path(root) / fn
                if is_supported_image(p):
                    found.append(p)
                    if len(found) >= max_files:
                        break
            if len(found) >= max_files:
                break
    else:
        try:
            with os.scandir(target) as it:
                for entry in sorted(it, key=lambda e: e.name.lower()):
                    try:
                        if entry.is_file() and is_supported_image(Path(entry.name)):
                            found.append(Path(entry.path))
                            if len(found) >= max_files:
                                break
                    except OSError:
                        continue
        except OSError:
            return []

    results: list[dict[str, Any]] = []
    for p in found:
        try:
            st = p.stat()
            size_bytes = st.st_size
            mtime = datetime.fromtimestamp(st.st_mtime)
        except OSError:
            continue
        p_str = str(p)
        results.append(
            {
                "path": p_str,
                "fileName": p.name,
                "ext": p.suffix.lstrip(".").upper(),
                "isRaw": is_raw_file(p),
                "sizeBytes": size_bytes,
                "mtimeIso": mtime.isoformat(timespec="seconds"),
                "captureDate": mtime.strftime("%Y-%m-%d"),
                "alreadyImported": p_str.rstrip("\\/").lower() in norm_existing,
            }
        )
    return results


def _extract_raw_thumb_pil(src: Path, max_edge: int) -> Image.Image | None:
    """Phase 160: Ultra-fast embedded JPEG draft extraction (~3-8ms, <2MB RAM vs ~250MB float32!)."""
    try:
        import io
        import rawpy

        with rawpy.imread(str(src)) as raw:
            thumb = raw.extract_thumb()
        if thumb.format == rawpy.ThumbFormat.JPEG:
            with Image.open(io.BytesIO(thumb.data)) as im:
                try:
                    im.draft("RGB", (max_edge * 2, max_edge * 2))
                except Exception:
                    pass
                im = ImageOps.exif_transpose(im)
                return im.convert("RGB").copy()
        if thumb.format == rawpy.ThumbFormat.BITMAP:
            return Image.fromarray(thumb.data).convert("RGB")
    except Exception:
        return None
    return None


_ENSURED_THUMB_DIRS: set[str] = set()
_INFLIGHT_GUARD = __import__("threading").Lock()
_INFLIGHT_LOCKS: dict[str, __import__("threading").Lock] = {}


def _get_inflight_lock(key: str):
    import threading

    with _INFLIGHT_GUARD:
        lk = _INFLIGHT_LOCKS.get(key)
        if lk is None:
            lk = threading.Lock()
            _INFLIGHT_LOCKS[key] = lk
        return lk


def get_fast_fs_thumbnail(file_path: str, cache_dir: Path, max_edge: int = 260) -> Path | None:
    """
    Generate or return a cached fast 260px JPEG thumbnail for the Import Studio preview grid.
    Phase 160: Direct embedded JPEG draft via rawpy.extract_thumb() + single-flight lock +
    unique per-thread temp file (prevents Windows tmp.replace race collisions).
    """
    import os
    import threading

    src = Path(file_path)
    if not src.exists() or not src.is_file() or not is_supported_image(src):
        return None

    try:
        st = src.stat()
    except OSError:
        return None

    thumb_dir = cache_dir / "import_thumbs"
    td_key = str(thumb_dir)
    if td_key not in _ENSURED_THUMB_DIRS:
        thumb_dir.mkdir(parents=True, exist_ok=True)
        _ENSURED_THUMB_DIRS.add(td_key)

    key = hashlib.sha1(f"{str(src).lower()}:{st.st_size}:{int(st.st_mtime)}".encode("utf-8")).hexdigest()[:20]
    out_path = thumb_dir / f"{key}.jpg"
    if out_path.exists() and out_path.stat().st_size > 100:
        return out_path

    lock = _get_inflight_lock(key)
    with lock:
        # Re-check after acquiring lock in case another thread finished it first
        if out_path.exists() and out_path.stat().st_size > 100:
            return out_path

        pil_img: Image.Image | None = None
        if is_raw_file(src):
            pil_img = _extract_raw_thumb_pil(src, max_edge)
            if pil_img is None:
                try:
                    embedded = _extract_embedded_raw_preview(src)
                    if embedded is not None and embedded.size > 0:
                        u8 = np.clip(np.round(embedded * 255.0), 0, 255).astype(np.uint8)
                        pil_img = Image.fromarray(u8, mode="RGB")
                except Exception:
                    pil_img = None

        if pil_img is None:
            try:
                with Image.open(src) as im:
                    try:
                        im.draft("RGB", (max_edge * 2, max_edge * 2))
                    except Exception:
                        pass
                    im = ImageOps.exif_transpose(im)
                    pil_img = im.convert("RGB")
            except Exception:
                return None

        pil_img.thumbnail((max_edge, max_edge), Image.Resampling.BILINEAR)
        tmp = thumb_dir / f"{key}.{os.getpid()}.{threading.get_ident()}.tmp.jpg"
        try:
            pil_img.save(tmp, format="JPEG", quality=82)
            tmp.replace(out_path)
        finally:
            if tmp.exists():
                try:
                    tmp.unlink(missing_ok=True)
                except OSError:
                    pass
        return out_path
