"""Phase 51-52: SiKram-Class Pro Backdrop Studio Engine — Multi-Event Profiles, Photo Lab Moderation Queue, Built-in Fast Sync Watched Folder, Beauty AI Quick Retouch, Auto Landscape/Portrait PNG Overlays, Direct Windows Silent Printing, Hot Folder, Print Queue/Reprint, Live Slideshow Feed & Immich Event Album Upload."""

from __future__ import annotations

import gc
import hashlib
import io
import json
import re
import subprocess
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import httpx
import numpy as np
from PIL import Image
from pydantic import BaseModel, Field

from app.core.job_queue import _render_developed_image
from app.core.raw_loader import is_supported_image
from app.core.recipe import EditRecipe
from app.db.catalog import CatalogDB
from app.pipeline.base import StageRegistry

PaperSize = Literal["4x6", "5x7", "6x8", "original"]
PrintMode = Literal["direct", "hot_folder", "both"]
ModerationMode = Literal["auto", "manual"]

# Paper sizes in inches (landscape width x height)
PAPER_INCHES: dict[str, tuple[float, float]] = {
    "4x6": (6.0, 4.0),
    "5x7": (7.0, 5.0),
    "6x8": (8.0, 6.0),
}

_TEMP_SUFFIXES = {".tmp", ".part", ".crdownload", ".partial", ".download"}


class ImmichConfig(BaseModel):
    enabled: bool = False
    serverUrl: str = ""
    apiKey: str = ""
    albumId: str = ""
    albumName: str = ""
    shareUrl: str = ""


class BackdropConfig(BaseModel):
    eventId: str = "default"
    eventName: str = "Event Backdrop"
    eventDate: str = ""
    paperSize: PaperSize = "4x6"
    dpi: int = Field(default=300, ge=150, le=600)
    landscapeOverlay: str = ""
    portraitOverlay: str = ""
    overlayOpacity: float = Field(default=1.0, ge=0.0, le=1.0)
    presetId: str = ""
    printMode: PrintMode = "direct"
    printerName: str = ""
    copies: int = Field(default=1, ge=1, le=10)
    hotFolderDir: str = ""
    exportDir: str = ""
    watchFolderDir: str = ""
    moderationMode: ModerationMode = "auto"
    beautyEnabled: bool = False
    beautySkinSmooth: float = Field(default=0.35, ge=0.0, le=1.0)
    beautyBrighten: float = Field(default=0.15, ge=0.0, le=0.6)
    slideshowIntervalSec: int = Field(default=6, ge=2, le=30)
    autoApplyPreset: bool = False
    autoOverlay: bool = True
    autoExport: bool = False
    autoPrint: bool = False
    autoUploadImmich: bool = False
    automationEnabled: bool = False
    immich: ImmichConfig = Field(default_factory=ImmichConfig)


class BackdropFraming(BaseModel):
    scale: float = Field(default=1.0, ge=1.0, le=3.0)
    offsetX: float = Field(default=0.0, ge=-1.0, le=1.0)
    offsetY: float = Field(default=0.0, ge=-1.0, le=1.0)


def _norm_url(url: str) -> str:
    u = (url or "").strip().rstrip("/")
    if u and not u.startswith(("http://", "https://")):
        u = "http://" + u
    return u


def _immich_headers(api_key: str) -> dict[str, str]:
    return {
        "x-api-key": (api_key or "").strip(),
        "Accept": "application/json",
    }


def list_windows_printers() -> list[dict[str, Any]]:
    """Enumerate installed Windows printers via built-in PowerShell Get-Printer (zero extra pip deps)."""
    if sys.platform != "win32":
        return []
    ps_cmd = (
        "Get-Printer | Select-Object Name, Default, PrinterStatus, DriverName | "
        "ConvertTo-Json -Compress"
    )
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=10,
            check=False,
        )
        raw = (proc.stdout or "").strip()
        if not raw:
            return []
        data = json.loads(raw)
        if isinstance(data, dict):
            data = [data]
        printers: list[dict[str, Any]] = []
        for row in data:
            if not isinstance(row, dict) or not row.get("Name"):
                continue
            printers.append(
                {
                    "name": str(row["Name"]),
                    "isDefault": bool(row.get("Default", False)),
                    "status": str(row.get("PrinterStatus", "Normal")),
                    "driver": str(row.get("DriverName", "")),
                }
            )
        printers.sort(key=lambda p: (not p["isDefault"], p["name"].lower()))
        return printers
    except Exception:
        return []


def print_image_windows(
    image_path: Path,
    printer_name: str,
    paper_size: PaperSize = "4x6",
    copies: int = 1,
) -> tuple[bool, str]:
    """
    Silent full-bleed Windows photo printing via built-in .NET System.Drawing.Printing.PrintDocument.
    Zero dialog popups, exact printer targeting, auto landscape/portrait rotation, and copy count.
    """
    if not image_path.exists():
        return False, f"Image file not found: {image_path}"
    if sys.platform != "win32":
        return False, "Direct Windows printing is only available on Windows"

    safe_img = str(image_path.resolve()).replace("'", "''")
    safe_printer = (printer_name or "").strip().replace("'", "''")
    num_copies = max(1, min(10, int(copies)))

    ps_script = f"""
Add-Type -AssemblyName System.Drawing
$img = [System.Drawing.Image]::FromFile('{safe_img}')
try {{
    $pd = New-Object System.Drawing.Printing.PrintDocument
    if ('{safe_printer}' -ne '') {{
        $pd.PrinterSettings.PrinterName = '{safe_printer}'
    }}
    if (-not $pd.PrinterSettings.IsValid) {{
        throw "Invalid printer: $($pd.PrinterSettings.PrinterName)"
    }}
    $pd.PrinterSettings.Copies = [int16]{num_copies}
    $pd.DefaultPageSettings.Landscape = ($img.Width -gt $img.Height)
    $pd.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 0, 0)
    $pd.OriginAtMargins = $false
    $pd.DocumentName = 'AMEZI Lumina Backdrop'
    $handler = [System.Drawing.Printing.PrintPageEventHandler]{{
        param($sender, $e)
        $bounds = $e.PageBounds
        $e.Graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $e.Graphics.DrawImage($img, $bounds)
        $e.HasMorePages = $false
    }}
    $pd.add_PrintPage($handler)
    $pd.Print()
    Write-Output "OK:$($pd.PrinterSettings.PrinterName)"
}} finally {{
    $img.Dispose()
}}
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        if proc.returncode == 0 and "OK:" in (proc.stdout or ""):
            return True, (proc.stdout or "").strip()
        err = (proc.stderr or proc.stdout or f"exit code {proc.returncode}").strip()
        return False, err[:300]
    except Exception as exc:
        return False, str(exc)


# --- Immich REST Client (httpx) ---


def test_immich_connection(server_url: str, api_key: str) -> dict[str, Any]:
    base = _norm_url(server_url)
    if not base or not (api_key or "").strip():
        return {"ok": False, "error": "Server URL and API Key are required"}
    try:
        with httpx.Client(timeout=10.0, verify=True) as client:
            r = client.get(f"{base}/api/users/me", headers=_immich_headers(api_key))
            if r.status_code == 200:
                u = r.json()
                return {
                    "ok": True,
                    "user": u.get("name") or u.get("email") or "Connected",
                    "email": u.get("email", ""),
                }
            return {"ok": False, "error": f"HTTP {r.status_code}: {r.text[:160]}"}
    except Exception as exc:
        return {"ok": False, "error": str(exc)}


def list_immich_albums(server_url: str, api_key: str) -> list[dict[str, Any]]:
    base = _norm_url(server_url)
    if not base or not (api_key or "").strip():
        return []
    with httpx.Client(timeout=12.0) as client:
        r = client.get(f"{base}/api/albums", headers=_immich_headers(api_key))
        r.raise_for_status()
        rows = r.json()
        out: list[dict[str, Any]] = []
        for a in rows if isinstance(rows, list) else []:
            out.append(
                {
                    "id": str(a.get("id", "")),
                    "albumName": str(a.get("albumName", "Untitled")),
                    "assetCount": int(a.get("assetCount", 0) or 0),
                }
            )
        return out


def create_immich_album(server_url: str, api_key: str, album_name: str) -> dict[str, Any]:
    base = _norm_url(server_url)
    name = (album_name or "Event Backdrop").strip()
    with httpx.Client(timeout=12.0) as client:
        r = client.post(
            f"{base}/api/albums",
            headers={**_immich_headers(api_key), "Content-Type": "application/json"},
            json={"albumName": name},
        )
        r.raise_for_status()
        a = r.json()
        return {
            "id": str(a.get("id", "")),
            "albumName": str(a.get("albumName", name)),
            "assetCount": int(a.get("assetCount", 0) or 0),
        }


def ensure_immich_shared_album_link(server_url: str, api_key: str, album_id: str) -> str:
    """Create or reuse an Immich Shared Album link for guests to scan via QR code."""
    base = _norm_url(server_url)
    with httpx.Client(timeout=12.0) as client:
        try:
            lr = client.get(f"{base}/api/shared-links", headers=_immich_headers(api_key))
            if lr.status_code == 200:
                for link in lr.json() if isinstance(lr.json(), list) else []:
                    alb = link.get("album") or {}
                    if str(alb.get("id", "")) == str(album_id) and link.get("key"):
                        return f"{base}/share/{link['key']}"
        except Exception:
            pass

        r = client.post(
            f"{base}/api/shared-links",
            headers={**_immich_headers(api_key), "Content-Type": "application/json"},
            json={
                "type": "ALBUM",
                "albumId": str(album_id),
                "allowDownload": True,
                "allowUpload": False,
                "showMetadata": False,
            },
        )
        r.raise_for_status()
        data = r.json()
        key = data.get("key") or data.get("slug") or ""
        if not key:
            raise RuntimeError("Immich did not return a shared link key")
        return f"{base}/share/{key}"


def upload_photo_to_immich_album(
    server_url: str,
    api_key: str,
    album_id: str,
    jpeg_path: Path,
) -> dict[str, Any]:
    """Upload a rendered Backdrop JPEG to Immich and attach it to the Event Album."""
    base = _norm_url(server_url)
    raw_bytes = jpeg_path.read_bytes()
    stat = jpeg_path.stat()
    now_iso = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
    digest = hashlib.sha1(raw_bytes).hexdigest()[:16]
    device_asset_id = f"backdrop-{jpeg_path.stem}-{digest}"

    with httpx.Client(timeout=30.0) as client:
        up = client.post(
            f"{base}/api/assets",
            headers=_immich_headers(api_key),
            data={
                "deviceAssetId": device_asset_id,
                "deviceId": "amezi-lumina-backdrop",
                "fileCreatedAt": now_iso,
                "fileModifiedAt": now_iso,
                "isFavorite": "false",
            },
            files={"assetData": (jpeg_path.name, raw_bytes, "image/jpeg")},
        )
        up.raise_for_status()
        up_data = up.json()
        asset_id = str(up_data.get("id", ""))

        if album_id and asset_id:
            add_r = client.put(
                f"{base}/api/albums/{album_id}/assets",
                headers={**_immich_headers(api_key), "Content-Type": "application/json"},
                json={"ids": [asset_id]},
            )
            add_r.raise_for_status()

        return {"ok": True, "assetId": asset_id, "status": up_data.get("status", "created")}


# --- Core SiKram-Class Backdrop Studio Manager ---


class BackdropStudioManager:
    def __init__(self, root_dir: Path, catalog: CatalogDB, registry: StageRegistry) -> None:
        self.root_dir = root_dir
        self.catalog = catalog
        self.registry = registry
        self.legacy_config_path = root_dir / "backdrop_config.json"
        self.events_path = root_dir / "backdrop_events.json"
        self.overlays_dir = root_dir / "backdrop_overlays"
        self.renders_dir = root_dir / "backdrop_renders"
        self.overlays_dir.mkdir(parents=True, exist_ok=True)
        self.renders_dir.mkdir(parents=True, exist_ok=True)

        self._lock = threading.Lock()
        self._events: dict[str, BackdropConfig] = {}
        self._active_event_id: str = "default"
        self._load_events()

        self._history: list[dict[str, Any]] = []
        self._queue: list[dict[str, Any]] = []
        self._slideshow_rev: int = 0

        # Built-in Fast Sync Watched Folder state
        self._sync_active: bool = False
        self._sync_folder: Path | None = None
        self._sync_stop_evt = threading.Event()
        self._sync_thread: threading.Thread | None = None
        self._sync_seen: set[str] = set()
        self._sync_count: int = 0
        self._sync_last_file: str = ""

    # --- Multi-Event Profile Persistence ---

    def _load_events(self) -> None:
        if self.events_path.exists():
            try:
                raw = json.loads(self.events_path.read_text(encoding="utf-8"))
                active_id = str(raw.get("activeEventId") or "default")
                ev_map: dict[str, BackdropConfig] = {}
                for row in raw.get("events") or []:
                    cfg = BackdropConfig.model_validate(row)
                    ev_map[cfg.eventId] = cfg
                if ev_map:
                    self._events = ev_map
                    self._active_event_id = active_id if active_id in ev_map else next(iter(ev_map))
                    return
            except Exception:
                pass

        # Auto-migrate legacy backdrop_config.json if present
        base_cfg = BackdropConfig(eventId="default", eventName="Event Backdrop", eventDate=datetime.now().strftime("%Y-%m-%d"))
        if self.legacy_config_path.exists():
            try:
                raw_old = json.loads(self.legacy_config_path.read_text(encoding="utf-8"))
                raw_old.setdefault("eventId", "default")
                raw_old.setdefault("eventDate", datetime.now().strftime("%Y-%m-%d"))
                base_cfg = BackdropConfig.model_validate(raw_old)
            except Exception:
                pass
        self._events = {base_cfg.eventId: base_cfg}
        self._active_event_id = base_cfg.eventId

    def _persist_events_locked(self) -> None:
        payload = {
            "activeEventId": self._active_event_id,
            "events": [c.model_dump() for c in self._events.values()],
        }
        self.events_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def get_config(self) -> BackdropConfig:
        with self._lock:
            return self._events[self._active_event_id].model_copy(deep=True)

    def save_config(self, cfg: BackdropConfig) -> BackdropConfig:
        with self._lock:
            eid = cfg.eventId or self._active_event_id
            saved = cfg.model_copy(deep=True)
            saved.eventId = eid
            self._events[eid] = saved
            self._active_event_id = eid
            self._persist_events_locked()
            return saved.model_copy(deep=True)

    def list_events(self) -> dict[str, Any]:
        with self._lock:
            return {
                "activeEventId": self._active_event_id,
                "events": [
                    {
                        "eventId": c.eventId,
                        "eventName": c.eventName,
                        "eventDate": c.eventDate,
                        "paperSize": c.paperSize,
                        "moderationMode": c.moderationMode,
                        "albumName": c.immich.albumName,
                    }
                    for c in self._events.values()
                ],
            }

    def create_event(self, event_name: str, event_date: str = "") -> BackdropConfig:
        with self._lock:
            eid = f"evt_{uuid.uuid4().hex[:8]}"
            cur = self._events[self._active_event_id]
            new_cfg = BackdropConfig(
                eventId=eid,
                eventName=(event_name or "New Event").strip() or "New Event",
                eventDate=event_date.strip() or datetime.now().strftime("%Y-%m-%d"),
                paperSize=cur.paperSize,
                dpi=cur.dpi,
                printMode=cur.printMode,
                printerName=cur.printerName,
                copies=cur.copies,
                hotFolderDir=cur.hotFolderDir,
                immich=ImmichConfig(
                    enabled=cur.immich.enabled,
                    serverUrl=cur.immich.serverUrl,
                    apiKey=cur.immich.apiKey,
                ),
            )
            self._events[eid] = new_cfg
            self._active_event_id = eid
            self._persist_events_locked()
            return new_cfg.model_copy(deep=True)

    def activate_event(self, event_id: str) -> BackdropConfig:
        with self._lock:
            if event_id not in self._events:
                raise KeyError(f"Event not found: {event_id}")
            self._active_event_id = event_id
            self._persist_events_locked()
            return self._events[event_id].model_copy(deep=True)

    def delete_event(self, event_id: str) -> bool:
        with self._lock:
            if event_id not in self._events or len(self._events) <= 1:
                return False
            del self._events[event_id]
            if self._active_event_id == event_id:
                self._active_event_id = next(iter(self._events))
            self._persist_events_locked()
            return True

    # --- Overlay Library ---

    def list_overlays(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        if not self.overlays_dir.exists():
            return items
        for p in sorted(self.overlays_dir.iterdir(), key=lambda f: f.name.lower()):
            if not p.is_file() or p.suffix.lower() not in {".png", ".webp"}:
                continue
            w, h = 0, 0
            try:
                with Image.open(p) as im:
                    w, h = im.size
            except Exception:
                pass
            items.append(
                {
                    "name": p.name,
                    "width": w,
                    "height": h,
                    "orientation": "landscape" if w >= h else "portrait",
                    "sizeBytes": p.stat().st_size,
                }
            )
        return items

    def save_overlay(self, filename: str, content: bytes) -> dict[str, Any]:
        safe_base = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(filename or "overlay.png").name).strip("._")
        if not safe_base:
            safe_base = f"overlay_{uuid.uuid4().hex[:6]}.png"
        if not safe_base.lower().endswith((".png", ".webp")):
            safe_base += ".png"
        dest = self.overlays_dir / safe_base
        dest.write_bytes(content)
        w, h = 0, 0
        with Image.open(dest) as im:
            w, h = im.size
        return {
            "name": dest.name,
            "width": w,
            "height": h,
            "orientation": "landscape" if w >= h else "portrait",
            "sizeBytes": dest.stat().st_size,
        }

    def get_overlay_path(self, name: str) -> Path | None:
        if not name:
            return None
        safe = Path(name).name
        p = self.overlays_dir / safe
        return p if p.exists() and p.is_file() else None

    def get_render_path(self, filename: str) -> Path | None:
        if not filename:
            return None
        safe = Path(filename).name
        p = self.renders_dir / safe
        return p if p.exists() and p.is_file() else None

    def delete_overlay(self, name: str) -> bool:
        p = self.get_overlay_path(name)
        if p is None:
            return False
        p.unlink(missing_ok=True)
        return True

    def _pick_overlay_path(self, cfg: BackdropConfig, is_landscape: bool) -> Path | None:
        if not cfg.autoOverlay:
            return None
        primary = cfg.landscapeOverlay if is_landscape else cfg.portraitOverlay
        fallback = cfg.portraitOverlay if is_landscape else cfg.landscapeOverlay
        return self.get_overlay_path(primary) or self.get_overlay_path(fallback)

    # --- Beauty AI Non-Destructive Recipe Helper ---

    def _apply_beauty_override(self, recipe: EditRecipe, cfg: BackdropConfig) -> EditRecipe:
        if not cfg.beautyEnabled:
            return recipe
        rec = recipe.model_copy(deep=True)
        smooth = float(np.clip(cfg.beautySkinSmooth, 0.0, 1.0))
        bright = float(np.clip(cfg.beautyBrighten, 0.0, 0.6))
        if smooth > 1e-3:
            rec.retouch.enabled = True
            rec.retouch.skinSmooth = max(float(rec.retouch.skinSmooth), smooth)
            rec.retouch.texturePreserve = max(float(rec.retouch.texturePreserve), 0.78)
            rec.retouch.evenSkinTone = max(float(rec.retouch.evenSkinTone), round(smooth * 0.5, 2))
            rec.retouch.darkCircleRemoval = max(float(rec.retouch.darkCircleRemoval), round(smooth * 0.4, 2))
        if bright > 1e-3:
            rec.basic.exposure = float(np.clip(rec.basic.exposure + bright, -5.0, 5.0))
        return rec

    # --- 300 DPI Compositor (Cover-Fill + Pan/Zoom + Auto Landscape/Portrait Overlay) ---

    def _target_canvas_size(
        self,
        src_w: int,
        src_h: int,
        paper_size: PaperSize,
        dpi: int,
        preview_max_edge: int | None,
    ) -> tuple[int, int]:
        is_landscape = src_w >= src_h
        if paper_size in PAPER_INCHES:
            in_w, in_h = PAPER_INCHES[paper_size]
            if not is_landscape:
                in_w, in_h = in_h, in_w
            tw, th = int(round(in_w * dpi)), int(round(in_h * dpi))
        else:
            tw, th = max(1, src_w), max(1, src_h)

        if preview_max_edge is not None and max(tw, th) > preview_max_edge:
            sc = preview_max_edge / float(max(tw, th))
            tw = max(1, int(round(tw * sc)))
            th = max(1, int(round(th * sc)))
        return tw, th

    def compose_backdrop_pil(
        self,
        developed_rgb_f32: np.ndarray,
        cfg: BackdropConfig,
        framing: BackdropFraming | None = None,
        *,
        preview_max_edge: int | None = None,
    ) -> Image.Image:
        fr = framing or BackdropFraming()
        sh, sw = developed_rgb_f32.shape[:2]
        is_landscape = sw >= sh
        tw, th = self._target_canvas_size(sw, sh, cfg.paperSize, cfg.dpi, preview_max_edge)

        u8 = np.clip(developed_rgb_f32 * 255.0 + 0.5, 0, 255).astype(np.uint8)
        src_pil = Image.fromarray(u8, mode="RGB")

        cover_scale = max(tw / float(sw), th / float(sh)) * float(fr.scale)
        rw = max(tw, int(round(sw * cover_scale)))
        rh = max(th, int(round(sh * cover_scale)))
        resized = src_pil.resize((rw, rh), Image.Resampling.LANCZOS)

        max_dx = max(0, rw - tw)
        max_dy = max(0, rh - th)
        left = int(round((max_dx / 2.0) - (fr.offsetX * (max_dx / 2.0))))
        top = int(round((max_dy / 2.0) - (fr.offsetY * (max_dy / 2.0))))
        left = max(0, min(max_dx, left))
        top = max(0, min(max_dy, top))
        canvas = resized.crop((left, top, left + tw, top + th)).convert("RGBA")

        overlay_path = self._pick_overlay_path(cfg, is_landscape)
        if overlay_path is not None:
            try:
                with Image.open(overlay_path) as ov_raw:
                    ov = ov_raw.convert("RGBA").resize((tw, th), Image.Resampling.LANCZOS)
                    if cfg.overlayOpacity < 0.999:
                        alpha = ov.getchannel("A").point(lambda a: int(a * cfg.overlayOpacity))
                        ov.putalpha(alpha)
                    canvas = Image.alpha_composite(canvas, ov)
            except Exception:
                pass

        return canvas.convert("RGB")

    def render_preview_jpeg(
        self,
        vc_id: str,
        cfg: BackdropConfig | None = None,
        framing: BackdropFraming | None = None,
        max_edge: int = 1280,
    ) -> bytes:
        use_cfg = cfg or self.get_config()
        item = self.catalog.get_virtual_copy(vc_id)
        recipe = self._apply_beauty_override(EditRecipe.model_validate(item["recipe"]), use_cfg)
        developed = _render_developed_image(
            item,
            recipe,
            self.registry,
            cache_dir=self.catalog.cache_dir,
            decode_max_edge=max_edge,
        )
        try:
            composed = self.compose_backdrop_pil(developed, use_cfg, framing, preview_max_edge=max_edge)
            buf = io.BytesIO()
            composed.save(buf, format="JPEG", quality=88)
            return buf.getvalue()
        finally:
            del developed
            gc.collect()

    # --- Full Process (Render 300 DPI + Export / Hot Folder / Direct Print / Immich Upload) ---

    def get_history(self) -> list[dict[str, Any]]:
        with self._lock:
            eid = self._active_event_id
            return [h for h in self._history if h.get("eventId", eid) == eid][:50]

    def _record_history(self, rec: dict[str, Any]) -> None:
        with self._lock:
            self._history.insert(0, rec)
            if len(self._history) > 120:
                self._history = self._history[:120]
            self._slideshow_rev += 1

    def get_slideshow_feed(self) -> dict[str, Any]:
        """Return live approved/rendered Backdrop photos for the Fullscreen TV/Projector display."""
        cfg = self.get_config()
        with self._lock:
            eid = cfg.eventId
            rev = self._slideshow_rev
            items: list[dict[str, Any]] = []
            seen_files: set[str] = set()
            for h in self._history:
                if h.get("eventId", eid) != eid:
                    continue
                rp = Path(h.get("renderedPath", ""))
                if not rp.name or rp.name in seen_files or not rp.exists():
                    continue
                seen_files.add(rp.name)
                items.append(
                    {
                        "id": h["id"],
                        "fileName": h["fileName"],
                        "imageUrl": f"/api/backdrop/renders/{rp.name}",
                        "createdAt": h["createdAt"],
                    }
                )
                if len(items) >= 40:
                    break
        return {
            "eventId": cfg.eventId,
            "eventName": cfg.eventName,
            "eventDate": cfg.eventDate,
            "shareUrl": cfg.immich.shareUrl,
            "albumName": cfg.immich.albumName,
            "intervalSec": cfg.slideshowIntervalSec,
            "revision": rev,
            "total": len(items),
            "photos": items,
        }

    def process_photo(
        self,
        vc_id: str,
        *,
        cfg_override: BackdropConfig | None = None,
        framing: BackdropFraming | None = None,
        do_export: bool | None = None,
        do_print: bool | None = None,
        do_immich: bool | None = None,
        copies_override: int | None = None,
        trigger: str = "manual",
    ) -> dict[str, Any]:
        cfg = cfg_override or self.get_config()
        item = self.catalog.get_virtual_copy(vc_id)

        if trigger in ("tether", "fast_sync", "approve") and cfg.autoApplyPreset and cfg.presetId:
            preset = self.catalog.get_preset(cfg.presetId)
            if preset:
                self.catalog.update_recipe(vc_id, EditRecipe.model_validate(preset["recipe"]))
                item = self.catalog.get_virtual_copy(vc_id)

        recipe = self._apply_beauty_override(EditRecipe.model_validate(item["recipe"]), cfg)
        decode_edge = None if cfg.paperSize == "original" else max(2400, int(round(8.0 * cfg.dpi * 1.25)))

        developed = _render_developed_image(
            item,
            recipe,
            self.registry,
            cache_dir=self.catalog.cache_dir,
            decode_max_edge=decode_edge,
        )
        try:
            composed = self.compose_backdrop_pil(developed, cfg, framing, preview_max_edge=None)
        finally:
            del developed
            gc.collect()

        ts = datetime.now().strftime("%Y%m%d_%H%M%S_%f")[:18]
        stem = re.sub(r"[^A-Za-z0-9._-]+", "_", Path(item["fileName"]).stem) or "photo"
        out_name = f"{stem}_{ts}.jpg"
        rendered_path = self.renders_dir / out_name
        composed.save(rendered_path, format="JPEG", quality=95, dpi=(cfg.dpi, cfg.dpi))

        want_export = cfg.autoExport if do_export is None else bool(do_export)
        want_print = cfg.autoPrint if do_print is None else bool(do_print)
        want_immich = (cfg.autoUploadImmich and cfg.immich.enabled) if do_immich is None else bool(do_immich)
        copies = max(1, min(10, int(copies_override if copies_override is not None else cfg.copies)))

        exported_paths: list[str] = []
        errors: list[str] = []
        printed = False
        immich_uploaded = False

        if want_export and cfg.exportDir.strip():
            try:
                exp_dir = Path(cfg.exportDir.strip()).expanduser()
                exp_dir.mkdir(parents=True, exist_ok=True)
                exp_file = exp_dir / out_name
                exp_file.write_bytes(rendered_path.read_bytes())
                exported_paths.append(str(exp_file))
            except Exception as exc:
                errors.append(f"Export: {exc}")

        if want_print:
            if cfg.printMode in ("hot_folder", "both") and cfg.hotFolderDir.strip():
                try:
                    hf_dir = Path(cfg.hotFolderDir.strip()).expanduser()
                    hf_dir.mkdir(parents=True, exist_ok=True)
                    for c_idx in range(copies):
                        hf_name = out_name if copies == 1 else f"{stem}_{ts}_c{c_idx + 1}.jpg"
                        hf_file = hf_dir / hf_name
                        hf_file.write_bytes(rendered_path.read_bytes())
                        exported_paths.append(str(hf_file))
                    printed = True
                except Exception as exc:
                    errors.append(f"HotFolder: {exc}")

            if cfg.printMode in ("direct", "both"):
                ok_p, msg_p = print_image_windows(rendered_path, cfg.printerName, cfg.paperSize, copies=copies)
                if ok_p:
                    printed = True
                else:
                    errors.append(f"Print: {msg_p}")

        if want_immich and cfg.immich.serverUrl.strip() and cfg.immich.apiKey.strip():
            try:
                upload_photo_to_immich_album(
                    cfg.immich.serverUrl,
                    cfg.immich.apiKey,
                    cfg.immich.albumId,
                    rendered_path,
                )
                immich_uploaded = True
            except Exception as exc:
                errors.append(f"Immich: {exc}")

        record = {
            "id": str(uuid.uuid4()),
            "eventId": cfg.eventId,
            "vcId": vc_id,
            "fileName": item["fileName"],
            "renderedPath": str(rendered_path),
            "renderUrl": f"/api/backdrop/renders/{rendered_path.name}",
            "exportedPaths": exported_paths,
            "printed": printed,
            "copies": copies if want_print else 0,
            "immichUploaded": immich_uploaded,
            "trigger": trigger,
            "errors": errors,
            "createdAt": datetime.now().isoformat(timespec="seconds"),
        }
        self._record_history(record)
        return record

    def reprint_job(self, job_id: str, copies: int | None = None) -> dict[str, Any]:
        with self._lock:
            found = next((h for h in self._history if h["id"] == job_id), None)
        if found is None:
            raise KeyError("Print job not found")

        cfg = self.get_config()
        rendered_path = Path(found["renderedPath"])
        if not rendered_path.exists():
            return self.process_photo(
                found["vcId"],
                do_export=False,
                do_print=True,
                do_immich=False,
                copies_override=copies,
                trigger="reprint",
            )

        num_copies = max(1, min(10, int(copies if copies is not None else cfg.copies)))
        errors: list[str] = []
        printed = False
        if cfg.printMode in ("hot_folder", "both") and cfg.hotFolderDir.strip():
            try:
                hf_dir = Path(cfg.hotFolderDir.strip()).expanduser()
                hf_dir.mkdir(parents=True, exist_ok=True)
                ts = datetime.now().strftime("%H%M%S")
                for c_idx in range(num_copies):
                    hf_file = hf_dir / f"{rendered_path.stem}_reprint_{ts}_{c_idx + 1}.jpg"
                    hf_file.write_bytes(rendered_path.read_bytes())
                printed = True
            except Exception as exc:
                errors.append(f"HotFolder: {exc}")
        if cfg.printMode in ("direct", "both"):
            ok_p, msg_p = print_image_windows(rendered_path, cfg.printerName, cfg.paperSize, copies=num_copies)
            if ok_p:
                printed = True
            else:
                errors.append(f"Print: {msg_p}")

        record = {
            "id": str(uuid.uuid4()),
            "eventId": cfg.eventId,
            "vcId": found["vcId"],
            "fileName": found["fileName"],
            "renderedPath": str(rendered_path),
            "renderUrl": f"/api/backdrop/renders/{rendered_path.name}",
            "exportedPaths": [],
            "printed": printed,
            "copies": num_copies,
            "immichUploaded": False,
            "trigger": "reprint",
            "errors": errors,
            "createdAt": datetime.now().isoformat(timespec="seconds"),
        }
        self._record_history(record)
        return record

    # --- Photo Lab Moderation Queue (SiKram Photo Lab) ---

    def enqueue_pending(self, item: dict[str, Any], source: str = "fast_sync") -> dict[str, Any]:
        cfg = self.get_config()
        entry = {
            "id": str(uuid.uuid4()),
            "eventId": cfg.eventId,
            "vcId": str(item["id"]),
            "fileName": str(item.get("fileName", "")),
            "status": "pending",
            "source": source,
            "createdAt": datetime.now().isoformat(timespec="seconds"),
        }
        with self._lock:
            self._queue.insert(0, entry)
            if len(self._queue) > 200:
                self._queue = self._queue[:200]
        return entry

    def get_queue(self, status: str | None = None) -> list[dict[str, Any]]:
        with self._lock:
            eid = self._active_event_id
            rows = [q for q in self._queue if q.get("eventId") == eid]
            if status:
                rows = [q for q in rows if q.get("status") == status]
            return list(rows[:100])

    def approve_queue_item(
        self,
        queue_id: str,
        *,
        framing: BackdropFraming | None = None,
        do_export: bool | None = None,
        do_print: bool | None = None,
        do_immich: bool | None = None,
        copies: int | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            found = next((q for q in self._queue if q["id"] == queue_id), None)
            if found is None:
                raise KeyError("Queue item not found")
            found["status"] = "approved"
            vc_id = found["vcId"]

        job = self.process_photo(
            vc_id,
            framing=framing,
            do_export=do_export,
            do_print=do_print,
            do_immich=do_immich,
            copies_override=copies,
            trigger="approve",
        )
        return {"queueItem": found, "job": job}

    def reject_queue_item(self, queue_id: str) -> dict[str, Any]:
        with self._lock:
            found = next((q for q in self._queue if q["id"] == queue_id), None)
            if found is None:
                raise KeyError("Queue item not found")
            found["status"] = "rejected"
            return dict(found)

    # --- Incoming Shot Dispatcher (Tether & Fast Sync) ---

    def _dispatch_incoming_item(self, item: dict[str, Any], source: str) -> None:
        cfg = self.get_config()
        if cfg.moderationMode == "manual":
            self.enqueue_pending(item, source=source)
            return
        if not (cfg.autoApplyPreset or cfg.autoExport or cfg.autoPrint or (cfg.autoUploadImmich and cfg.immich.enabled) or cfg.autoOverlay):
            return
        vc_id = item.get("id")
        if not vc_id:
            return
        threading.Thread(
            target=self.process_photo,
            args=(vc_id,),
            kwargs={"trigger": source},
            daemon=True,
        ).start()

    def handle_tether_shot(self, item: dict[str, Any]) -> None:
        """Background callback invoked by TetherManager on every new shot when Backdrop Automation is active."""
        cfg = self.get_config()
        if not cfg.automationEnabled:
            return
        self._dispatch_incoming_item(item, source="tether")

    # --- Built-in Fast Sync Watched Folder (SiKram Fast Sync) ---

    def get_fast_sync_status(self) -> dict[str, Any]:
        with self._lock:
            return {
                "active": self._sync_active,
                "folder": str(self._sync_folder) if self._sync_folder else "",
                "syncedCount": self._sync_count,
                "lastFile": self._sync_last_file,
            }

    def start_fast_sync(self, folder_path: str) -> dict[str, Any]:
        folder = Path((folder_path or "").strip()).expanduser()
        if not folder.exists() or not folder.is_dir():
            raise ValueError(f"Watch folder not found: {folder}")

        self.stop_fast_sync()

        # Snapshot existing files so only NEW incoming shots trigger automation
        existing: set[str] = set()
        for child in folder.iterdir():
            if child.is_file() and is_supported_image(child):
                existing.add(str(child.resolve()))

        with self._lock:
            self._sync_folder = folder
            self._sync_seen = existing
            self._sync_count = 0
            self._sync_last_file = ""
            self._sync_active = True
            self._sync_stop_evt.clear()
            cur = self._events[self._active_event_id]
            cur.watchFolderDir = str(folder)
            self._persist_events_locked()

        self._sync_thread = threading.Thread(target=self._fast_sync_loop, daemon=True)
        self._sync_thread.start()
        return self.get_fast_sync_status()

    def stop_fast_sync(self) -> dict[str, Any]:
        self._sync_stop_evt.set()
        t = self._sync_thread
        if t is not None and t.is_alive():
            t.join(timeout=2.0)
        with self._lock:
            self._sync_active = False
            self._sync_thread = None
        return self.get_fast_sync_status()

    def _is_file_stable(self, fpath: Path) -> bool:
        try:
            s1 = fpath.stat().st_size
            if s1 <= 0:
                return False
            time.sleep(0.12)
            s2 = fpath.stat().st_size
            return s1 == s2
        except OSError:
            return False

    def _fast_sync_loop(self) -> None:
        while not self._sync_stop_evt.is_set():
            folder = self._sync_folder
            if folder is None or not folder.exists():
                self._sync_stop_evt.wait(0.5)
                continue
            try:
                for child in sorted(folder.iterdir(), key=lambda p: p.stat().st_mtime if p.exists() else 0):
                    if self._sync_stop_evt.is_set():
                        break
                    if not child.is_file() or child.suffix.lower() in _TEMP_SUFFIXES:
                        continue
                    if not is_supported_image(child):
                        continue
                    key = str(child.resolve())
                    if key in self._sync_seen:
                        continue
                    if not self._is_file_stable(child):
                        continue
                    self._sync_seen.add(key)
                    item, skipped = self.catalog.import_single_file(child, skip_duplicates=False)
                    if item is not None and not skipped:
                        with self._lock:
                            self._sync_count += 1
                            self._sync_last_file = child.name
                        self._dispatch_incoming_item(item, source="fast_sync")
            except Exception:
                pass
            self._sync_stop_evt.wait(0.35)
