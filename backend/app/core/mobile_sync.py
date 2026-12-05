"""Phase 81: Mobile-to-PC Live Sync Manager & Windows USB Android Phone Pull."""

from __future__ import annotations

import asyncio
import json
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from typing import Any

from app.core.raw_loader import is_raw_file, is_supported_image
from app.core.recipe import EditRecipe
from app.core.wifi_tether import get_local_lan_ips
from app.db.catalog import CatalogDB

_SUBPROCESS_FLAGS = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
_UNSAFE_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def _sanitize_filename(name: str) -> str:
    base = Path(name or "").name
    clean = _UNSAFE_CHARS_RE.sub("_", base).strip().strip(".")
    return clean or f"Mobile_{int(datetime.now().timestamp())}.jpg"


def _unique_path(folder: Path, filename: str) -> Path:
    cand = folder / filename
    if not cand.exists():
        return cand
    stem = cand.stem
    suffix = cand.suffix
    idx = 1
    while cand.exists():
        cand = folder / f"{stem}_{idx}{suffix}"
        idx += 1
    return cand


class MobileSyncManager:
    """
    Receives photos from AMEZI Lumina Mobile (Android) over Wi-Fi LAN / Tailscale
    or pulls photos from a USB-connected Android phone (Windows WPD/MTP) directly
    into the PC Desktop Catalog + Auto Collection + Live SSE Feed.
    """

    def __init__(self, catalog: CatalogDB) -> None:
        self.catalog = catalog
        self._config_path = catalog.cache_dir.parent / "mobile_sync.json"
        self._dest_folder = str((Path.home() / "Pictures" / "AMEZI_Mobile_Inbox").resolve())
        self._organize_by_date = True
        self._auto_collection = True
        self._skip_duplicates = True
        self._session_name = ""
        self._received_count = 0
        self._recent_uploads: list[dict[str, Any]] = []
        self._listeners: set[asyncio.Queue[dict[str, Any]]] = set()
        self._load_config()

    def set_catalog(self, catalog: CatalogDB) -> None:
        self.catalog = catalog

    def _load_config(self) -> None:
        if not self._config_path.exists():
            return
        try:
            data = json.loads(self._config_path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                if data.get("destFolder"):
                    self._dest_folder = str(data["destFolder"])
                if "organizeByDate" in data:
                    self._organize_by_date = bool(data["organizeByDate"])
                if "autoCollection" in data:
                    self._auto_collection = bool(data["autoCollection"])
                if "skipDuplicates" in data:
                    self._skip_duplicates = bool(data["skipDuplicates"])
                if "sessionName" in data:
                    self._session_name = str(data["sessionName"] or "")
        except Exception:
            pass

    def _save_config(self) -> None:
        try:
            self._config_path.parent.mkdir(parents=True, exist_ok=True)
            self._config_path.write_text(
                json.dumps(
                    {
                        "destFolder": self._dest_folder,
                        "organizeByDate": self._organize_by_date,
                        "autoCollection": self._auto_collection,
                        "skipDuplicates": self._skip_duplicates,
                        "sessionName": self._session_name,
                    },
                    indent=2,
                ),
                encoding="utf-8",
            )
        except Exception:
            pass

    def update_config(
        self,
        *,
        dest_folder: str | None = None,
        organize_by_date: bool | None = None,
        auto_collection: bool | None = None,
        skip_duplicates: bool | None = None,
        session_name: str | None = None,
    ) -> dict[str, Any]:
        if dest_folder is not None and dest_folder.strip():
            self._dest_folder = str(Path(dest_folder.strip()).expanduser())
        if organize_by_date is not None:
            self._organize_by_date = bool(organize_by_date)
        if auto_collection is not None:
            self._auto_collection = bool(auto_collection)
        if skip_duplicates is not None:
            self._skip_duplicates = bool(skip_duplicates)
        if session_name is not None:
            self._session_name = session_name.strip()
        self._save_config()
        return self.status()

    def status(self, *, port: int = 8765, pin_enabled: bool = False) -> dict[str, Any]:
        lan_ips = get_local_lan_ips()
        primary_ip = lan_ips[0] if lan_ips else "127.0.0.1"
        primary_url = f"http://{primary_ip}:{port}"
        return {
            "destFolder": self._dest_folder,
            "organizeByDate": self._organize_by_date,
            "autoCollection": self._auto_collection,
            "skipDuplicates": self._skip_duplicates,
            "sessionName": self._session_name,
            "receivedCount": self._received_count,
            "recentUploads": list(self._recent_uploads),
            "lanIps": lan_ips,
            "port": port,
            "primaryUrl": primary_url,
            "pinEnabled": pin_enabled,
        }

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._listeners.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._listeners.discard(q)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self._listeners):
            try:
                await q.put(payload)
            except Exception:
                pass

    def _resolve_target_dir(self) -> tuple[Path, str]:
        base = Path(self._dest_folder).expanduser()
        today = datetime.now().strftime("%Y-%m-%d")
        target = base / today if self._organize_by_date else base
        target.mkdir(parents=True, exist_ok=True)
        return target, today

    def _ensure_collection(self, today: str) -> str | None:
        if not self._auto_collection:
            return None
        label = self._session_name.strip() or today
        col_name = f"Mobile Sync · {label}"
        try:
            existing = self.catalog.list_collections()
            found = next((c for c in existing if c.get("name") == col_name and not c.get("isSmart")), None)
            if found:
                return str(found["id"])
            created = self.catalog.create_collection(col_name, is_smart=False)
            return str(created["id"])
        except Exception:
            return None

    async def receive_upload(
        self,
        *,
        file_bytes: bytes,
        file_name: str,
        recipe_json: str | None = None,
        pick_flag: str = "none",
        rating: int = 0,
        device_name: str = "AMEZI Mobile",
        is_baked: bool = False,
    ) -> dict[str, Any]:
        if not file_bytes:
            raise ValueError("Empty file upload")

        clean_name = _sanitize_filename(file_name)
        target_dir, today = self._resolve_target_dir()
        existing_cand = target_dir / clean_name

        # Duplicate check by filename + identical byte size
        if self._skip_duplicates and existing_cand.exists() and existing_cand.stat().st_size == len(file_bytes):
            return {
                "ok": True,
                "duplicate": True,
                "fileName": clean_name,
                "savedPath": str(existing_cand),
                "item": None,
            }

        dest_path = _unique_path(target_dir, clean_name)
        dest_path.write_bytes(file_bytes)

        parsed_recipe: EditRecipe | None = None
        if recipe_json and not is_baked:
            try:
                raw_rec = json.loads(recipe_json)
                if isinstance(raw_rec, dict):
                    parsed_recipe = EditRecipe.model_validate(raw_rec)
            except Exception:
                parsed_recipe = None

        item, skipped = self.catalog.import_single_file(
            dest_path,
            skip_duplicates=self._skip_duplicates,
            preset_recipe=parsed_recipe,
        )

        item_id: str | None = None
        if item is not None:
            item_id = str(item["id"])
            norm_flag = "pick" if pick_flag == "pick" else ("reject" if pick_flag == "reject" else "unflagged")
            safe_rating = max(0, min(5, int(rating or 0)))
            if norm_flag != "unflagged" or safe_rating > 0:
                try:
                    item = self.catalog.update_client_feedback(
                        item_id,
                        pick_flag=norm_flag,
                        rating=safe_rating,
                    )
                except Exception:
                    pass

            col_id = self._ensure_collection(today)
            if col_id:
                try:
                    self.catalog.add_to_collection(col_id, [item_id])
                except Exception:
                    pass

        summary = {
            "id": item_id,
            "fileName": dest_path.name,
            "savedPath": str(dest_path),
            "sizeBytes": len(file_bytes),
            "isRaw": is_raw_file(dest_path),
            "hasRecipe": parsed_recipe is not None,
            "isBaked": is_baked,
            "pickFlag": pick_flag,
            "rating": max(0, min(5, int(rating or 0))),
            "deviceName": device_name or "AMEZI Mobile",
            "receivedAt": datetime.now().isoformat(timespec="seconds"),
            "duplicate": bool(skipped),
        }

        if not skipped:
            self._received_count += 1
            self._recent_uploads.insert(0, summary)
            self._recent_uploads = self._recent_uploads[:40]
            await self._broadcast({"type": "mobile_photo_received", "upload": summary})

        return {
            "ok": True,
            "duplicate": bool(skipped),
            "fileName": dest_path.name,
            "savedPath": str(dest_path),
            "itemId": item_id,
            "upload": summary,
        }

    @staticmethod
    def detect_usb_android_devices() -> list[dict[str, str]]:
        """Detects USB-connected Android MTP phones / portable devices on Windows via WPD PnP."""
        if sys.platform != "win32":
            return []
        ps = (
            "$devs = Get-PnpDevice -Class WPD -Status OK -ErrorAction SilentlyContinue | "
            "Select-Object FriendlyName, InstanceId; "
            "if ($null -eq $devs) { '[]' } else { $devs | ConvertTo-Json -Compress }"
        )
        try:
            proc = subprocess.run(
                ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
                capture_output=True,
                text=True,
                timeout=6,
                creationflags=_SUBPROCESS_FLAGS,
            )
            raw = (proc.stdout or "").strip()
            if not raw:
                return []
            parsed = json.loads(raw)
            if isinstance(parsed, dict):
                parsed = [parsed]
            out: list[dict[str, str]] = []
            seen: set[str] = set()
            for d in parsed:
                if not isinstance(d, dict):
                    continue
                name = str(d.get("FriendlyName") or "").strip()
                inst = str(d.get("InstanceId") or "").strip()
                if not name or inst in seen:
                    continue
                seen.add(inst)
                out.append({"name": name, "instanceId": inst})
            return out
        except Exception:
            return []

    async def pull_from_usb_android(
        self,
        *,
        device_name: str,
        folder_hint: str = "AMEZI_Lumina",
        max_files: int = 80,
    ) -> dict[str, Any]:
        """Pulls image files from a USB-connected Android phone (MTP/WPD) into PC Inbox + Catalog."""
        if sys.platform != "win32":
            raise RuntimeError("USB MTP phone pull is only supported on Windows")

        target_dir, today = self._resolve_target_dir()
        safe_dev = device_name.replace("'", "''")
        safe_dest = str(target_dir).replace("'", "''")
        safe_hint = (folder_hint or "").strip().replace("'", "''").lower()
        limit = max(1, min(300, int(max_files or 80)))

        ps_script = f"""
$ErrorActionPreference = 'SilentlyContinue'
$shell = New-Object -ComObject Shell.Application
$pc = $shell.NameSpace(17)
$dev = $null
foreach ($item in $pc.Items()) {{
  if ($item.Name -like '*{safe_dev}*') {{ $dev = $item; break }}
}}
if ($null -eq $dev) {{ Write-Output '[]'; exit 0 }}
$destNs = $shell.NameSpace('{safe_dest}')
$hint = '{safe_hint}'
$pulled = New-Object System.Collections.Generic.List[string]
$exts = @('.jpg','.jpeg','.png','.webp','.heic','.dng','.cr2','.cr3','.nef','.arw','.raf','.orf','.rw2')

function Walk-Wpd($folder, $depth, $matched) {{
  if ($depth -gt 5 -or $pulled.Count -ge {limit}) {{ return }}
  foreach ($it in $folder.Items()) {{
    if ($pulled.Count -ge {limit}) {{ break }}
    $n = [string]$it.Name
    if ($it.IsFolder) {{
      $nl = $n.ToLowerInvariant()
      $nextMatch = $matched -or ($hint -eq '') -or ($hint -eq 'all') -or ($nl -like "*$hint*")
      Walk-Wpd $it.GetFolder $depth+1 $nextMatch
    }} elseif ($matched) {{
      $ext = [System.IO.Path]::GetExtension($n).ToLowerInvariant()
      if ($exts -contains $ext) {{
        $outPath = Join-Path '{safe_dest}' $n
        if (-not (Test-Path -LiteralPath $outPath)) {{
          $destNs.CopyHere($it, 20)
          if (Test-Path -LiteralPath $outPath) {{
            $pulled.Add($outPath)
          }}
        }}
      }}
    }}
  }}
}}

Walk-Wpd $dev.GetFolder 0 ($hint -eq '' -or $hint -eq 'all')
ConvertTo-Json -InputObject @($pulled) -Compress
"""
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            capture_output=True,
            text=True,
            timeout=90,
            creationflags=_SUBPROCESS_FLAGS,
        )
        raw_out = (proc.stdout or "").strip()
        copied_paths: list[str] = []
        if raw_out:
            try:
                parsed = json.loads(raw_out)
                if isinstance(parsed, str):
                    copied_paths = [parsed]
                elif isinstance(parsed, list):
                    copied_paths = [str(p) for p in parsed if p]
            except Exception:
                copied_paths = []

        imported = 0
        col_id = self._ensure_collection(today)
        for p_str in copied_paths:
            fpath = Path(p_str)
            if not fpath.exists() or not is_supported_image(fpath):
                continue
            item, skipped = self.catalog.import_single_file(fpath, skip_duplicates=self._skip_duplicates)
            if item is not None and not skipped:
                imported += 1
                self._received_count += 1
                if col_id:
                    try:
                        self.catalog.add_to_collection(col_id, [str(item["id"])])
                    except Exception:
                        pass
                summary = {
                    "id": str(item["id"]),
                    "fileName": fpath.name,
                    "savedPath": str(fpath),
                    "sizeBytes": fpath.stat().st_size,
                    "isRaw": is_raw_file(fpath),
                    "hasRecipe": False,
                    "isBaked": False,
                    "pickFlag": "none",
                    "rating": 0,
                    "deviceName": f"{device_name} (USB)",
                    "receivedAt": datetime.now().isoformat(timespec="seconds"),
                    "duplicate": False,
                }
                self._recent_uploads.insert(0, summary)
                self._recent_uploads = self._recent_uploads[:40]
                await self._broadcast({"type": "mobile_photo_received", "upload": summary})

        return {
            "ok": True,
            "pulledCount": len(copied_paths),
            "importedCount": imported,
            "destFolder": str(target_dir),
        }
