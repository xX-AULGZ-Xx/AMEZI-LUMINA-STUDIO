"""Parallel Async Image Import Queue with SHA256 Deduplication and WebSocket Progress."""

from __future__ import annotations

import asyncio
import gc
import re
import shutil
import threading
import uuid
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from app.core.raw_loader import (
    ensure_develop_preview_16bit,
    extract_exif,
    get_available_ram_gb,
    is_raw_file,
    is_supported_image,
)
from app.core.recipe import EditRecipe, RawSettings
from app.db.catalog import CatalogDB


def _resolve_capture_date(src_path: Path) -> datetime:
    try:
        exif = extract_exif(src_path)
        ct = exif.get("capture_time") or exif.get("captureTime")
        if ct:
            clean = str(ct).strip().replace(":", "-", 2)
            return datetime.fromisoformat(clean[:19])
    except Exception:
        pass
    try:
        return datetime.fromtimestamp(src_path.stat().st_mtime)
    except OSError:
        return datetime.now()


def _find_sidecar_xmp(src_path: Path) -> Path | None:
    """Locate a matching .xmp / .XMP sidecar file next to src_path if present."""
    for suffix in (".xmp", ".XMP"):
        cand = src_path.with_suffix(suffix)
        if cand.exists() and cand.is_file():
            return cand
    return None


def _safe_copy_or_move(src_path: Path, dest_path: Path, mode: str) -> None:
    """Copy or Safe-Verified Move:
    - copy: shutil.copy2
    - move: same-volume atomic replace; cross-volume copies to .amezi_tmp, verifies exact
      byte size matches src_path, atomically renames to dest_path, and only then removes src_path.
    """
    if mode != "move":
        shutil.copy2(str(src_path), str(dest_path))
        return

    src_size = src_path.stat().st_size
    try:
        same_dev = src_path.stat().st_dev == dest_path.parent.stat().st_dev
    except OSError:
        same_dev = False

    if same_dev:
        src_path.replace(dest_path)
        return

    tmp_path = dest_path.with_name(f"{dest_path.name}.{uuid.uuid4().hex[:6]}.amezi_tmp")
    try:
        shutil.copy2(str(src_path), str(tmp_path))
        if tmp_path.stat().st_size != src_size:
            raise IOError(f"Verified move size mismatch for {src_path.name}")
        tmp_path.replace(dest_path)
        src_path.unlink()
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise


def _make_backup_copy(src_path: Path, backup_dir: str, sidecar_xmp: Path | None = None) -> None:
    """Lightroom Classic 'Make a Second Copy To...': copies untouched original (+ .xmp)
    into BackupRoot/Imported_YYYY-MM-DD/<original_filename> before any Move deletes source.
    """
    bak_root = Path(backup_dir).expanduser() / f"Imported_{datetime.now().strftime('%Y-%m-%d')}"
    bak_root.mkdir(parents=True, exist_ok=True)
    bak_dest = bak_root / src_path.name
    counter = 1
    while bak_dest.exists():
        bak_dest = bak_root / f"{src_path.stem}_{counter}{src_path.suffix}"
        counter += 1
    shutil.copy2(str(src_path), str(bak_dest))
    if sidecar_xmp is not None and sidecar_xmp.exists():
        shutil.copy2(str(sidecar_xmp), str(bak_dest.with_suffix(".xmp")))


def prepare_destination_file(
    src_path: Path,
    *,
    import_mode: str = "add",
    destination_dir: str | None = None,
    organize_by: str = "flat",
    custom_subfolder: str | None = None,
    rename_mode: str = "original",
    rename_template: str = "{custom}_{seq}",
    custom_name: str = "Shoot",
    seq_num: int = 1,
    conflict_mode: str = "unique",
    backup_dir: str | None = None,
) -> Path:
    """
    Phase 76 Pro Lightroom / Capture One file handling:
    - add: Zero-copy in place (returns src_path)
    - copy / move: Copies or Safe-Verified Moves src_path (+ .xmp sidecar) into destination_dir
      with optional date / source_folder / custom organization, template renaming, conflict
      resolution (unique / skip / overwrite), and optional Second Copy backup drive.
    """
    mode = (import_mode or "add").lower().strip()
    if mode not in ("copy", "move") or not (destination_dir or "").strip():
        return src_path

    dest_root = Path(destination_dir).expanduser()
    dt = _resolve_capture_date(src_path)

    org = (organize_by or "flat").lower().strip()
    if org == "date_ymd":
        target_dir = dest_root / dt.strftime("%Y") / dt.strftime("%Y-%m-%d")
    elif org == "date_flat":
        target_dir = dest_root / dt.strftime("%Y-%m-%d")
    elif org == "source_folder":
        parent_name = re.sub(r'[<>:"/\\|?*]+', "_", src_path.parent.name.strip()) or "Imported"
        target_dir = dest_root / parent_name
    elif org == "custom" and (custom_subfolder or "").strip():
        safe_sub = re.sub(r'[<>:"/\\|?*]+', "_", custom_subfolder.strip())
        target_dir = dest_root / safe_sub
    else:
        target_dir = dest_root
    target_dir.mkdir(parents=True, exist_ok=True)

    ext = src_path.suffix
    if (rename_mode or "original").lower().strip() == "custom":
        safe_custom = re.sub(r'[<>:"/\\|?*]+', "_", (custom_name or "Photo").strip()) or "Photo"
        tpl = (rename_template or "{custom}_{seq}").strip() or "{custom}_{seq}"
        stem = (
            tpl.replace("{orig}", src_path.stem)
            .replace("{custom}", safe_custom)
            .replace("{date}", dt.strftime("%Y%m%d"))
            .replace("{seq}", f"{seq_num:03d}")
        )
        stem = re.sub(r'[<>:"/\\|?*]+', "_", stem).strip() or src_path.stem
    else:
        stem = src_path.stem

    dest_path = target_dir / f"{stem}{ext}"
    # If source and destination are already the exact same path, return as-is
    try:
        if dest_path.resolve() == src_path.resolve():
            return src_path
    except OSError:
        pass

    cmode = (conflict_mode or "unique").lower().strip()
    if dest_path.exists():
        if cmode == "skip":
            return dest_path
        if cmode != "overwrite":
            counter = 1
            while dest_path.exists():
                dest_path = target_dir / f"{stem}_{counter}{ext}"
                counter += 1

    sidecar_xmp = _find_sidecar_xmp(src_path)

    # Second Copy Backup BEFORE Move removes source!
    if (backup_dir or "").strip():
        _make_backup_copy(src_path, backup_dir.strip(), sidecar_xmp=sidecar_xmp)

    _safe_copy_or_move(src_path, dest_path, mode)

    # Copy or Move matching .xmp sidecar alongside photo (renamed to match dest_path stem)
    if sidecar_xmp is not None and sidecar_xmp.exists():
        dest_xmp = dest_path.with_suffix(".xmp")
        try:
            _safe_copy_or_move(sidecar_xmp, dest_xmp, mode)
        except Exception:
            pass

    return dest_path


def collect_supported_files(paths: list[Path]) -> list[Path]:
    files: list[Path] = []
    for p in paths:
        if p.is_dir():
            for child in sorted(p.rglob("*")):
                if child.is_file() and is_supported_image(child):
                    files.append(child)
        elif p.is_file() and is_supported_image(p):
            files.append(p)
    return files


def _compute_import_workers(max_workers: int, avail_ram_gb: float | None = None) -> int:
    """Phase 49 Smart RAM-Aware Import Worker Cap (1-3 workers for 16-bit preview generation)."""
    cap = max(1, int(max_workers))
    ram_gb = get_available_ram_gb() if avail_ram_gb is None else float(avail_ram_gb)
    if ram_gb < 4.0:
        return 1
    if ram_gb < 8.5:
        return min(cap, 2)
    return min(cap, 3)


class BackgroundPreviewQueue:
    """
    Phase 50 Capture One / Lightroom-style Background 16-bit Develop Preview Builder:
    - Runs automatically after Instant Add / Import finishes so browsing & culling start immediately.
    - Builds 2048px 16-bit Linear RAW caches ({file_hash}_linear16.npy) in low-priority background
      using RAM-aware concurrency (1-2 workers) + periodic gc.collect().
    - Auto-pauses whenever a Batch Export is active so it never competes for CPU or RAM.
    - Supports user pause/resume/cancel and live status reporting for the Top Bar pill.
    """

    def __init__(
        self,
        catalog: CatalogDB,
        export_active_fn: Callable[[], bool] | None = None,
        max_edge: int = 2048,
        max_edge_fn: Callable[[], int] | None = None,
    ) -> None:
        self.catalog = catalog
        self._export_active_fn = export_active_fn or (lambda: False)
        self.max_edge = int(max_edge)
        self._max_edge_fn = max_edge_fn
        self._lock = threading.Lock()
        self._queue: deque[tuple[Path, str, RawSettings | None, bool]] = deque()
        self._seen_hashes: set[str] = set()
        self._executor = ThreadPoolExecutor(max_workers=3)
        self._task: asyncio.Task[None] | None = None
        self._user_paused = False
        self._cancelled = False
        self._state: dict[str, Any] = {
            "status": "idle",
            "reason": "",
            "completed": 0,
            "total": 0,
            "currentFile": "",
        }

    def get_status(self) -> dict[str, Any]:
        with self._lock:
            return dict(self._state)

    def pause(self) -> dict[str, Any]:
        with self._lock:
            self._user_paused = True
            if self._state["status"] == "running":
                self._state["status"] = "paused"
                self._state["reason"] = "user"
            return dict(self._state)

    def resume(self) -> dict[str, Any]:
        with self._lock:
            self._user_paused = False
            if self._state["status"] == "paused" and self._state["reason"] == "user":
                self._state["status"] = "running"
                self._state["reason"] = ""
            return dict(self._state)

    def toggle_pause(self) -> dict[str, Any]:
        with self._lock:
            paused = self._user_paused
        return self.resume() if paused else self.pause()

    def cancel(self) -> dict[str, Any]:
        with self._lock:
            self._cancelled = True
            self._user_paused = False
            self._queue.clear()
            self._seen_hashes.clear()
            self._state.update(
                {
                    "status": "idle",
                    "reason": "",
                    "completed": 0,
                    "total": 0,
                    "currentFile": "",
                }
            )
            return dict(self._state)

    def enqueue(
        self,
        items: list[tuple[Path, str, RawSettings | None]] | list[tuple[Path, str, RawSettings | None, bool]],
        *,
        force_redecode: bool = False,
    ) -> int:
        """Enqueue RAW items for background 16-bit Linear RAW + Camera Match generation. Returns count added."""
        added = 0
        with self._lock:
            if self._state["status"] == "idle":
                self._state["completed"] = 0
                self._state["total"] = 0
                self._cancelled = False
            for entry in items:
                if len(entry) >= 4:
                    path, fhash, rs, item_force = entry[0], entry[1], entry[2], bool(entry[3])
                else:
                    path, fhash, rs, item_force = entry[0], entry[1], entry[2], bool(force_redecode)
                if not is_raw_file(path):
                    continue
                if not item_force and fhash in self._seen_hashes:
                    continue
                self._seen_hashes.add(fhash)
                self._queue.append((path, fhash, rs, item_force))
                added += 1
            if added > 0:
                self._state["total"] += added
                if not self._user_paused:
                    self._state["status"] = "running"
                    self._state["reason"] = ""
                else:
                    self._state["status"] = "paused"
                    self._state["reason"] = "user"

        if added > 0:
            self._ensure_worker_started()
        return added

    def _ensure_worker_started(self) -> None:
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return
        if self._task is None or self._task.done():
            self._task = loop.create_task(self._worker_loop())

    async def _worker_loop(self) -> None:
        loop = asyncio.get_running_loop()
        processed_since_gc = 0
        try:
            while True:
                with self._lock:
                    if self._cancelled or not self._queue:
                        self._queue.clear()
                        self._seen_hashes.clear()
                        self._state.update(
                            {
                                "status": "idle",
                                "reason": "",
                                "currentFile": "",
                            }
                        )
                        return
                    user_paused = self._user_paused

                if user_paused:
                    with self._lock:
                        self._state["status"] = "paused"
                        self._state["reason"] = "user"
                    await asyncio.sleep(0.35)
                    continue

                if self._export_active_fn():
                    with self._lock:
                        self._state["status"] = "paused"
                        self._state["reason"] = "export"
                    await asyncio.sleep(0.5)
                    continue

                # Phase 122: Adaptive RAM-aware concurrency (1-3 workers) — safe & fast with Smart 2-Tier decode
                avail_gb = get_available_ram_gb()
                workers = 3 if avail_gb >= 10.0 else (2 if avail_gb >= 5.0 else 1)
                batch: list[tuple[Path, str, RawSettings | None, bool]] = []
                with self._lock:
                    self._state["status"] = "running"
                    self._state["reason"] = ""
                    while len(batch) < workers and self._queue:
                        batch.append(self._queue.popleft())
                    if batch:
                        self._state["currentFile"] = batch[0][0].name

                effective_max_edge = self.max_edge
                if self._max_edge_fn is not None:
                    try:
                        effective_max_edge = max(1280, int(self._max_edge_fn()))
                    except Exception:
                        effective_max_edge = self.max_edge

                async def _build_one(p: Path, fh: str, rs: RawSettings | None, force: bool) -> None:
                    try:
                        await loop.run_in_executor(
                            self._executor,
                            lambda: ensure_develop_preview_16bit(
                                p,
                                self.catalog.cache_dir,
                                fh,
                                rs,
                                effective_max_edge,
                                force_redecode=force,
                                precompute_camera_match=True,
                            ),
                        )
                    except Exception:
                        pass
                    finally:
                        with self._lock:
                            if not self._cancelled:
                                self._state["completed"] = min(
                                    self._state["total"], self._state["completed"] + 1
                                )

                await asyncio.gather(*(_build_one(p, fh, rs, force) for p, fh, rs, force in batch))
                processed_since_gc += len(batch)
                if processed_since_gc >= 4:
                    gc.collect()
                    processed_since_gc = 0
        finally:
            if processed_since_gc > 0:
                gc.collect()


class ImportJobManager:
    def __init__(
        self,
        catalog: CatalogDB,
        max_workers: int = 6,
        preview_queue: BackgroundPreviewQueue | None = None,
    ) -> None:
        self.catalog = catalog
        self._max_workers = max(1, int(max_workers))
        self.preview_queue = preview_queue
        self.jobs: dict[str, dict[str, Any]] = {}
        self._listeners: set[asyncio.Queue[dict[str, Any]]] = set()
        self._executor = ThreadPoolExecutor(max_workers=self._max_workers)

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._listeners.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._listeners.discard(q)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self._listeners):
            await q.put(payload)

    def create_job(self, total: int) -> dict[str, Any]:
        job_id = str(uuid.uuid4())
        state: dict[str, Any] = {
            "jobId": job_id,
            "status": "queued",
            "current": 0,
            "total": total,
            "importedCount": 0,
            "skippedDuplicates": 0,
            "currentFile": "",
            "errors": [],
        }
        self.jobs[job_id] = state
        return state

    async def run_import_job(
        self,
        job_id: str,
        files: list[Path],
        *,
        skip_duplicates: bool = True,
        preset_id: str | None = None,
        keywords: list[str] | None = None,
        import_mode: str = "add",
        destination_dir: str | None = None,
        organize_by: str = "flat",
        custom_subfolder: str | None = None,
        rename_mode: str = "original",
        rename_template: str = "{custom}_{seq}",
        custom_name: str = "Shoot",
        conflict_mode: str = "unique",
        backup_dir: str | None = None,
        default_raw_settings: RawSettings | None = None,
        raw_override: RawSettings | None = None,
        auto_build_raw16: bool = True,
        camera_default_profiles: dict[str, str] | None = None,
    ) -> None:
        state = self.jobs[job_id]
        state["status"] = "running"
        await self._broadcast(dict(state))

        preset_recipe: EditRecipe | None = None
        if preset_id:
            preset = self.catalog.get_preset(preset_id)
            if preset:
                preset_recipe = EditRecipe.model_validate(preset["recipe"])

        # Precedence rule:
        # 1) Explicit user raw_override in Import Modal wins over Preset & Studio Defaults
        # 2) Selected Import Preset's recipe.raw
        # 3) Studio Settings default RAW decode settings
        if raw_override is not None:
            if preset_recipe is not None:
                effective_raw = preset_recipe.raw.model_copy(
                    update={
                        "highlightMode": raw_override.highlightMode,
                        "chromaticAberration": raw_override.chromaticAberration,
                        "hotPixelClean": raw_override.hotPixelClean,
                    }
                )
            else:
                effective_raw = raw_override
        elif preset_recipe is not None:
            effective_raw = preset_recipe.raw
        else:
            effective_raw = default_raw_settings

        raw_import_recipe: EditRecipe | None
        if preset_recipe is not None:
            raw_import_recipe = (
                preset_recipe.model_copy(update={"raw": effective_raw})
                if effective_raw is not None
                else preset_recipe
            )
        elif effective_raw is not None:
            raw_import_recipe = EditRecipe(raw=effective_raw)
        else:
            raw_import_recipe = None

        loop = asyncio.get_running_loop()
        # Phase 50 + Phase 105 Instant Add Import:
        # Use a sliding asyncio.Semaphore (zero chunk barrier!) for fast Stage-1 catalog + embedded JPEG import,
        # then enqueue newly imported RAWs into BackgroundPreviewQueue for 16-bit Linear RAW + Camera Match generation.
        sem = asyncio.Semaphore(self._max_workers)
        raw_preview_targets: list[tuple[Path, str, RawSettings | None]] = []

        async def _process_one(idx: int, fpath: Path) -> None:
            async with sem:
                try:
                    def _do_import() -> tuple[dict[str, Any] | None, bool]:
                        effective_path = prepare_destination_file(
                            fpath,
                            import_mode=import_mode,
                            destination_dir=destination_dir,
                            organize_by=organize_by,
                            custom_subfolder=custom_subfolder,
                            rename_mode=rename_mode,
                            rename_template=rename_template,
                            custom_name=custom_name,
                            seq_num=idx,
                            conflict_mode=conflict_mode,
                            backup_dir=backup_dir,
                        )
                        chosen_recipe = raw_import_recipe if is_raw_file(effective_path) else preset_recipe
                        return self.catalog.import_single_file(
                            effective_path,
                            skip_duplicates=skip_duplicates,
                            preset_recipe=chosen_recipe,
                            keywords=keywords,
                            build_develop_preview=False,
                        )

                    item, skipped = await loop.run_in_executor(self._executor, _do_import)
                    state["currentFile"] = fpath.name
                    if skipped:
                        state["skippedDuplicates"] += 1
                    elif item is not None:
                        state["importedCount"] += 1
                        item_path = Path(item["filePath"])
                        if is_raw_file(item_path):
                            # Phase 119: Per-camera default profile override when no preset was applied
                            if camera_default_profiles and preset_recipe is None:
                                cam_model = (item.get("cameraModel") or "").strip()
                                if cam_model:
                                    cam_prof = camera_default_profiles.get(cam_model)
                                    if not cam_prof:
                                        cam_low = cam_model.lower()
                                        for k, v in camera_default_profiles.items():
                                            if k.strip().lower() == cam_low:
                                                cam_prof = v
                                                break
                                    if cam_prof:
                                        cur_recipe = EditRecipe.model_validate(item["recipe"])
                                        if cur_recipe.raw.profile != cam_prof:
                                            updated = cur_recipe.model_copy(
                                                update={"raw": cur_recipe.raw.model_copy(update={"profile": cam_prof})}
                                            )
                                            self.catalog.update_recipe(item["id"], updated)
                            raw_preview_targets.append((item_path, item["fileHash"], effective_raw))
                except Exception as exc:
                    state["errors"].append({"file": fpath.name, "error": str(exc)})
                finally:
                    state["current"] += 1
                    await self._broadcast(dict(state))

        await asyncio.gather(*(_process_one(idx, f) for idx, f in enumerate(files, start=1)))

        state["status"] = "completed" if not state["errors"] else "completed_with_errors"
        state["currentFile"] = ""
        await self._broadcast(dict(state))

        # Kick off Capture One / Lightroom-style Background 16-bit RAW + Camera Match Generation right after Add finishes!
        if auto_build_raw16 and self.preview_queue is not None and raw_preview_targets:
            self.preview_queue.enqueue(raw_preview_targets)
