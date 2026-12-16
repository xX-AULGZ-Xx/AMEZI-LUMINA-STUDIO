"""Phase 140: Pro Layout Studio v2.0 — System Font Scanner, Brand Assets Library & Project Store."""

from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from PIL import Image, ImageFont


_MONO_HINTS = ("mono", "consolas", "courier", "code", "fira code", "jetbrains", "cascadia", "lucida console")
_SERIF_HINTS = ("serif", "georgia", "times", "garamond", "palatino", "cambria", "baskerville", "bodoni", "playfair", "angsana", "browallia", "cordia", "dillenia", "eucrosia", "freesia", "iris", "jasmine", "kodchiang", "lily", "sarabun", "charmonman", "taviraj", "pridi")
_SCRIPT_HINTS = ("script", "brush", "italic", "cursive", "hand", "comic", "chiller", "freestyle", "french", "kunstler", "mistral", "pristina", "segoe print", "segoe script", "vivaldi", "charm", "sriracha", "itim", "pattaya", "chonburi", "mali", "srisakdi")
_THAI_NAME_HINTS = ("thai", "leelawadee", "tahoma", "sarabun", "prompt", "kanit", "mitr", "athiti", "pridi", "taviraj", "itim", "mali", "pattaya", "sriracha", "charm", "chonburi", "angsana", "cordia", "browallia", "dillenia", "eucrosia", "freesia", "iris", "jasmine", "kodchiang", "lily", "sukhumvit", "noto sans thai", "noto serif thai", "ibm plex sans thai", "krungthep", "thonburi", "ayuthaya")


def _classify_font(family: str, style: str, has_thai: bool) -> str:
    low = f"{family} {style}".lower()
    if any(h in low for h in _MONO_HINTS):
        return "mono"
    if any(h in low for h in _SCRIPT_HINTS) and not has_thai:
        return "script"
    if has_thai:
        return "thai"
    if any(h in low for h in _SERIF_HINTS):
        return "serif"
    return "sans"


def _check_thai_glyphs(font: ImageFont.FreeTypeFont, family: str) -> bool:
    low = family.lower()
    if any(h in low for h in _THAI_NAME_HINTS):
        return True
    try:
        m1 = font.getmask("ก")
        m2 = font.getmask("อ")
        b1 = m1.getbbox()
        b2 = m2.getbbox()
        if not b1 or not b2:
            return False
        # Guard against identical .notdef box for both glyphs
        if b1 == b2 and list(m1) == list(m2):
            return False
        return True
    except Exception:
        return False


class SystemFontScanner:
    """Scans Windows System & User Fonts directories read-only and maps safe fontId -> Path."""

    def __init__(self, extra_dirs: list[Path] | None = None) -> None:
        self._lock = threading.Lock()
        self._extra_dirs = extra_dirs or []
        self._fonts_list: list[dict[str, Any]] | None = None
        self._id_to_path: dict[str, Path] = {}

    def _candidate_dirs(self) -> list[Path]:
        import sys
        dirs: list[Path] = []
        # Bundled AMEZI Studio Display & Thai Fonts (always scanned first!)
        repo_fonts = Path(__file__).resolve().parents[2] / "assets" / "fonts"
        if repo_fonts.exists():
            dirs.append(repo_fonts)
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            mp_fonts = Path(meipass) / "assets" / "fonts"
            if mp_fonts.exists():
                dirs.append(mp_fonts)
        win_dir = os.environ.get("WINDIR") or "C:/Windows"
        dirs.append(Path(win_dir) / "Fonts")
        local_app = os.environ.get("LOCALAPPDATA")
        if local_app:
            dirs.append(Path(local_app) / "Microsoft" / "Windows" / "Fonts")
        dirs.extend(self._extra_dirs)
        return [d for d in dirs if d.exists() and d.is_dir()]

    def _scan_locked(self) -> None:
        entries: list[dict[str, Any]] = []
        id_map: dict[str, Path] = {}
        seen_names: set[str] = set()

        for folder in self._candidate_dirs():
            try:
                files = sorted(folder.iterdir(), key=lambda p: p.name.lower())
            except Exception:
                continue
            for fp in files:
                if not fp.is_file():
                    continue
                ext = fp.suffix.lower()
                if ext not in (".ttf", ".otf"):
                    continue
                try:
                    tf = ImageFont.truetype(str(fp), size=24)
                    fam, sty = tf.getname()
                    fam = (fam or fp.stem).strip()
                    sty = (sty or "Regular").strip()
                    low_fam = fam.lower()
                    # Skip symbol / wingdings / emoji-only system utility fonts
                    if any(skip in low_fam for skip in ("wingding", "webding", "symbol", "marlett", "holomdl", "segmdl", "fluent icons", "mdl2")):
                        continue
                    display = fam if sty.lower() in ("regular", "normal", "roman", "book", "medium") else f"{fam} {sty}"
                    key = display.lower()
                    if key in seen_names:
                        continue
                    seen_names.add(key)

                    has_thai = _check_thai_glyphs(tf, fam)
                    cat = _classify_font(fam, sty, has_thai)
                    fid = "fnt_" + hashlib.sha1(str(fp).lower().encode("utf-8")).hexdigest()[:12]
                    id_map[fid] = fp
                    is_bundled = fp.parent.name.lower() == "fonts" and fp.parent.parent.name.lower() == "assets"
                    entries.append(
                        {
                            "id": fid,
                            "family": fam,
                            "style": sty,
                            "displayName": display,
                            "category": cat,
                            "hasThai": has_thai,
                            "isBold": "bold" in sty.lower() or "black" in sty.lower() or "heavy" in sty.lower(),
                            "isItalic": "italic" in sty.lower() or "oblique" in sty.lower(),
                            "bundled": is_bundled,
                            "ext": ext.lstrip("."),
                        }
                    )
                except Exception:
                    continue

        # Sort: Bundled Studio Display/Thai fonts first, then by category & displayName
        cat_order = {"thai": 0, "serif": 1, "sans": 2, "script": 3, "mono": 4}
        entries.sort(key=lambda e: (0 if e.get("bundled") else 1, cat_order.get(e["category"], 9), e["displayName"].lower()))
        self._fonts_list = entries
        self._id_to_path = id_map

    def list_fonts(self, refresh: bool = False) -> list[dict[str, Any]]:
        with self._lock:
            if self._fonts_list is None or refresh:
                self._scan_locked()
            return copy.deepcopy(self._fonts_list or [])

    def resolve_font_path(self, font_id: str | None) -> Path | None:
        if not font_id:
            return None
        with self._lock:
            if self._fonts_list is None:
                self._scan_locked()
            p = self._id_to_path.get(font_id)
            if p and p.exists():
                return p
            return None


class BrandAssetStore:
    """Stores reusable PNG/WebP/SVG studio logos, watermarks & stickers."""

    ALLOWED_EXTS = {".png", ".webp", ".jpg", ".jpeg", ".svg"}

    def __init__(self, data_dir: Path) -> None:
        self._dir = data_dir / "brand_assets"
        self._meta_path = data_dir / "brand_assets.json"
        self._lock = threading.Lock()
        self._dir.mkdir(parents=True, exist_ok=True)

    def _read_all(self) -> list[dict[str, Any]]:
        if not self._meta_path.exists():
            return []
        try:
            raw = json.loads(self._meta_path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, list) else []
        except Exception:
            return []

    def _write_all(self, items: list[dict[str, Any]]) -> None:
        self._meta_path.parent.mkdir(parents=True, exist_ok=True)
        self._meta_path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")

    def list_assets(self) -> list[dict[str, Any]]:
        with self._lock:
            return [a for a in self._read_all() if (self._dir / str(a.get("fileName", ""))).exists()]

    def save_asset(self, original_filename: str, raw_bytes: bytes, name: str | None = None) -> dict[str, Any]:
        ext = Path(original_filename or "asset.png").suffix.lower()
        if ext not in self.ALLOWED_EXTS:
            raise ValueError(f"Unsupported asset format '{ext}'. Use PNG, WebP, JPG, or SVG.")
        if not raw_bytes or len(raw_bytes) > 25 * 1024 * 1024:
            raise ValueError("Asset file is empty or exceeds 25 MB limit.")

        asset_id = f"ast_{uuid.uuid4().hex[:10]}"
        safe_stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(original_filename).stem).strip("._-") or "logo"
        stored_name = f"{asset_id}_{safe_stem[:32]}{ext}"
        dest = self._dir / stored_name
        self._dir.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(raw_bytes)

        width, height = 512, 512
        if ext != ".svg":
            try:
                with Image.open(dest) as im:
                    width, height = im.size
            except Exception:
                dest.unlink(missing_ok=True)
                raise ValueError("Invalid image file.")

        entry = {
            "id": asset_id,
            "name": (name or Path(original_filename).stem or "Studio Logo").strip()[:80],
            "fileName": stored_name,
            "ext": ext.lstrip("."),
            "width": int(width),
            "height": int(height),
            "createdAt": int(time.time() * 1000),
        }
        with self._lock:
            items = self._read_all()
            items.insert(0, entry)
            self._write_all(items)
        return entry

    def get_asset_path(self, asset_id: str | None) -> Path | None:
        if not asset_id:
            return None
        with self._lock:
            for item in self._read_all():
                if item.get("id") == asset_id:
                    p = (self._dir / str(item.get("fileName", ""))).resolve()
                    if p.parent == self._dir.resolve() and p.exists():
                        return p
        return None

    def delete_asset(self, asset_id: str) -> bool:
        with self._lock:
            items = self._read_all()
            target = next((a for a in items if a.get("id") == asset_id), None)
            if not target:
                return False
            p = (self._dir / str(target.get("fileName", ""))).resolve()
            if p.parent == self._dir.resolve():
                p.unlink(missing_ok=True)
            kept = [a for a in items if a.get("id") != asset_id]
            self._write_all(kept)
            return True


class ProLayoutProjectStore:
    """Persists full .amezilayout projects (preserving itemId & sourceItemId)."""

    def __init__(self, path: Path) -> None:
        self._path = path
        self._lock = threading.Lock()

    def _read_all(self) -> list[dict[str, Any]]:
        if not self._path.exists():
            return []
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, list) else []
        except Exception:
            return []

    def _write_all(self, items: list[dict[str, Any]]) -> None:
        self._path.parent.mkdir(parents=True, exist_ok=True)
        self._path.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")

    def list_projects(self) -> list[dict[str, Any]]:
        with self._lock:
            items = self._read_all()
            items.sort(key=lambda x: int(x.get("updatedAt", 0)), reverse=True)
            return items

    def save_project(self, name: str, document: dict[str, Any], project_id: str | None = None) -> dict[str, Any]:
        clean_name = (name or "Untitled Layout Project").strip()[:96]
        doc_copy = copy.deepcopy(document)
        now = int(time.time() * 1000)
        pid = (project_id or "").strip() or f"prj_{uuid.uuid4().hex[:10]}"
        entry = {
            "id": pid,
            "name": clean_name,
            "presetId": str(doc_copy.get("presetId") or "ig_4x5"),
            "pageCount": len(doc_copy.get("pages") or []),
            "updatedAt": now,
            "document": doc_copy,
        }
        with self._lock:
            items = self._read_all()
            idx = next((i for i, p in enumerate(items) if p.get("id") == pid), -1)
            if idx >= 0:
                items[idx] = entry
            else:
                items.insert(0, entry)
            self._write_all(items[:50])
        return entry

    def delete_project(self, project_id: str) -> bool:
        with self._lock:
            items = self._read_all()
            kept = [p for p in items if p.get("id") != project_id]
            if len(kept) == len(items):
                return False
            self._write_all(kept)
            return True
