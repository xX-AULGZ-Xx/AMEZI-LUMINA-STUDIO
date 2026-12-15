"""Managed Color Reference Library with Auto-Discovery & 5-Color Dominant Palette Extraction."""

from __future__ import annotations

import json
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import cv2
import numpy as np

VALID_REF_CATEGORIES = {"portrait", "film", "wedding", "night", "cosplay", "custom"}
IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".bmp"}


def sanitize_ref_category(cat: str | None) -> str:
    c = (cat or "custom").strip().lower()
    return c if c in VALID_REF_CATEGORIES else "custom"


def extract_dominant_palette(img_bgr: np.ndarray | None, k: int = 5) -> list[str]:
    """Extract k dominant #RRGGBB swatches via fast k-means on a 64x64 thumbnail (<5ms)."""
    if img_bgr is None or img_bgr.size == 0:
        return ["#334155", "#64748b", "#94a3b8", "#cbd5e1", "#e2e8f0"][:k]
    try:
        small = cv2.resize(img_bgr, (64, 64), interpolation=cv2.INTER_AREA)
        rgb = cv2.cvtColor(small, cv2.COLOR_BGR2RGB).reshape(-1, 3).astype(np.float32)
        n_pix = rgb.shape[0]
        k_eff = max(1, min(k, n_pix))
        criteria = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 12, 1.5)
        _, labels, centers = cv2.kmeans(
            rgb,
            k_eff,
            None,
            criteria,
            attempts=2,
            flags=cv2.KMEANS_PP_CENTERS,
        )
        counts = np.bincount(labels.flatten(), minlength=k_eff)
        order = np.argsort(-counts)
        swatches: list[str] = []
        for idx in order:
            r, g, b = [int(np.clip(round(float(v)), 0, 255)) for v in centers[idx]]
            swatches.append(f"#{r:02x}{g:02x}{b:02x}")
        while len(swatches) < k:
            swatches.append(swatches[-1] if swatches else "#64748b")
        return swatches[:k]
    except Exception:
        return ["#334155", "#64748b", "#94a3b8", "#cbd5e1", "#e2e8f0"][:k]


def _extract_palette_from_file(path: Path) -> list[str]:
    try:
        raw = np.fromfile(str(path), dtype=np.uint8)
        img = cv2.imdecode(raw, cv2.IMREAD_COLOR)
        return extract_dominant_palette(img, k=5)
    except Exception:
        return extract_dominant_palette(None, k=5)


def _derive_display_name(filename: str) -> str:
    stem = Path(filename).stem
    # Strip leading 8-hex-char uuid prefix if present (e.g. "a1b2c3d4_sunset")
    m = re.match(r"^[0-9a-fA-F]{8}_(.+)$", stem)
    return (m.group(1) if m else stem).strip() or stem


class ColorReferenceLibrary:
    """Thread-safe managed library of Color Transfer reference images in `references/`."""

    def __init__(self, references_dir: Path) -> None:
        self.references_dir = references_dir
        self.references_dir.mkdir(parents=True, exist_ok=True)
        self.meta_path = self.references_dir / "library.json"
        self._lock = threading.Lock()
        self._meta: dict[str, dict[str, Any]] = {}
        self._load_and_sync_locked()

    def _load_and_sync_locked(self) -> None:
        loaded: dict[str, dict[str, Any]] = {}
        if self.meta_path.exists():
            try:
                raw = json.loads(self.meta_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    for k, v in raw.items():
                        if isinstance(v, dict):
                            loaded[k] = v
            except Exception:
                loaded = {}

        changed = False
        existing_files: dict[str, Path] = {}
        for p in self.references_dir.iterdir():
            if p.is_file() and p.suffix.lower() in IMAGE_EXTS:
                existing_files[p.name] = p

        # Remove stale entries whose files were deleted externally
        for fname in list(loaded.keys()):
            if fname not in existing_files:
                loaded.pop(fname, None)
                changed = True

        # Auto-discover any pre-existing reference photos on disk
        for fname, fpath in existing_files.items():
            entry = loaded.get(fname)
            if entry is None:
                mtime = float(fpath.stat().st_mtime)
                loaded[fname] = {
                    "filename": fname,
                    "name": _derive_display_name(fname),
                    "category": "custom",
                    "favorite": False,
                    "palette": _extract_palette_from_file(fpath),
                    "createdAt": mtime,
                }
                changed = True
            else:
                if not isinstance(entry.get("palette"), list) or len(entry["palette"]) < 5:
                    entry["palette"] = _extract_palette_from_file(fpath)
                    changed = True
                entry["category"] = sanitize_ref_category(entry.get("category"))
                entry["favorite"] = bool(entry.get("favorite", False))
                entry["name"] = str(entry.get("name") or _derive_display_name(fname))
                entry["createdAt"] = float(entry.get("createdAt") or fpath.stat().st_mtime)

        self._meta = loaded
        if changed:
            self._save_locked()

    def _save_locked(self) -> None:
        tmp = self.meta_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(self._meta, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.meta_path)

    def _serialize(self, fname: str, entry: dict[str, Any]) -> dict[str, Any]:
        fpath = (self.references_dir / fname).resolve()
        return {
            "filename": fname,
            "name": str(entry.get("name") or _derive_display_name(fname)),
            "path": str(fpath),
            "category": sanitize_ref_category(entry.get("category")),
            "favorite": bool(entry.get("favorite", False)),
            "palette": list(entry.get("palette") or []),
            "createdAt": float(entry.get("createdAt") or 0.0),
        }

    def list_items(self) -> list[dict[str, Any]]:
        with self._lock:
            self._load_and_sync_locked()
            items = [self._serialize(fn, e) for fn, e in self._meta.items()]
        items.sort(key=lambda it: (0 if it["favorite"] else 1, -it["createdAt"]))
        return items

    def add_bytes(
        self,
        data: bytes,
        orig_name: str,
        category: str = "custom",
        name: str | None = None,
    ) -> dict[str, Any]:
        safe_orig = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(orig_name or "reference.jpg").name).strip()
        if not safe_orig:
            safe_orig = "reference.jpg"
        ext = Path(safe_orig).suffix.lower()
        if ext not in IMAGE_EXTS:
            safe_orig = f"{Path(safe_orig).stem or 'reference'}.jpg"
        dest_name = f"{uuid.uuid4().hex[:8]}_{safe_orig}"
        dest = self.references_dir / dest_name
        dest.write_bytes(data)

        arr = np.frombuffer(data, dtype=np.uint8)
        img_bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        palette = extract_dominant_palette(img_bgr, k=5)
        clean_name = (name or "").strip() or Path(safe_orig).stem
        cat = sanitize_ref_category(category)

        with self._lock:
            entry = {
                "filename": dest_name,
                "name": clean_name,
                "category": cat,
                "favorite": False,
                "palette": palette,
                "createdAt": time.time(),
            }
            self._meta[dest_name] = entry
            self._save_locked()
            return self._serialize(dest_name, entry)

    def resolve_image_path(self, filename: str) -> Path | None:
        if not filename or "/" in filename or "\\" in filename or ".." in filename:
            return None
        candidate = (self.references_dir / filename).resolve()
        try:
            if candidate.parent != self.references_dir.resolve():
                return None
        except Exception:
            return None
        if not candidate.is_file() or candidate.suffix.lower() not in IMAGE_EXTS:
            return None
        return candidate

    def update_item(
        self,
        filename: str,
        name: str | None = None,
        category: str | None = None,
        favorite: bool | None = None,
    ) -> dict[str, Any] | None:
        if self.resolve_image_path(filename) is None:
            return None
        with self._lock:
            self._load_and_sync_locked()
            entry = self._meta.get(filename)
            if entry is None:
                return None
            if name is not None and name.strip():
                entry["name"] = name.strip()[:80]
            if category is not None:
                entry["category"] = sanitize_ref_category(category)
            if favorite is not None:
                entry["favorite"] = bool(favorite)
            self._save_locked()
            return self._serialize(filename, entry)

    def delete_item(self, filename: str) -> bool:
        target = self.resolve_image_path(filename)
        if target is None:
            return False
        with self._lock:
            try:
                target.unlink(missing_ok=True)
            except Exception:
                return False
            self._meta.pop(filename, None)
            self._save_locked()
            return True
