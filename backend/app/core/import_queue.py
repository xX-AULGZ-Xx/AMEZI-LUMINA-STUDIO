"""Parallel Async Image Import Queue with SHA256 Deduplication and WebSocket Progress."""

from __future__ import annotations

import asyncio
import gc
import re
import shutil
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Any

from app.core.raw_loader import extract_exif, get_available_ram_gb, is_raw_file, is_supported_image
from app.core.recipe import EditRecipe
from app.db.catalog import CatalogDB


def _resolve_capture_date(src_path: Path) -> datetime:
    try:
        exif = extract_exif(src_path)
        ct = exif.get("captureTime")
        if ct:
            clean = str(ct).strip().replace(":", "-", 2)
            return datetime.fromisoformat(clean[:19])
    except Exception:
        pass
    try:
        return datetime.fromtimestamp(src_path.stat().st_mtime)
    except OSError:
        return datetime.now()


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
) -> Path:
    """
    Lightroom / Capture One file handling:
    - add: Zero-copy in place (returns src_path)
    - copy / move: Copies or moves src_path into destination_dir with optional date/custom
      subfolder organization and template-based renaming, safely avoiding overwrites.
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

    counter = 1
    while dest_path.exists():
        dest_path = target_dir / f"{stem}_{counter}{ext}"
        counter += 1

    if mode == "move":
        shutil.move(str(src_path), str(dest_path))
    else:
        shutil.copy2(str(src_path), str(dest_path))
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


class ImportJobManager:
    def __init__(self, catalog: CatalogDB, max_workers: int = 4) -> None:
        self.catalog = catalog
        self._max_workers = max(1, int(max_workers))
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
    ) -> None:
        state = self.jobs[job_id]
        state["status"] = "running"
        await self._broadcast(dict(state))

        preset_recipe: EditRecipe | None = None
        if preset_id:
            preset = self.catalog.get_preset(preset_id)
            if preset:
                preset_recipe = EditRecipe.model_validate(preset["recipe"])

        loop = asyncio.get_running_loop()

        async def _process_one(idx: int, fpath: Path) -> None:
            try:
                state["currentFile"] = (
                    f"Generating 16-bit preview: {fpath.name}" if is_raw_file(fpath) else fpath.name
                )
                await self._broadcast(dict(state))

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
                    )
                    return self.catalog.import_single_file(
                        effective_path,
                        skip_duplicates=skip_duplicates,
                        preset_recipe=preset_recipe,
                        keywords=keywords,
                        build_develop_preview=True,
                        preview_max_edge=2048,
                    )

                item, skipped = await loop.run_in_executor(self._executor, _do_import)
                if skipped:
                    state["skippedDuplicates"] += 1
                elif item is not None:
                    state["importedCount"] += 1
            except Exception as exc:
                state["errors"].append({"file": fpath.name, "error": str(exc)})
            finally:
                state["current"] += 1
                await self._broadcast(dict(state))

        # Process in RAM-aware bounded concurrent batches (Capture One / Lightroom-style 2048px 16-bit preview gen)
        batch_size = _compute_import_workers(self._max_workers)
        indexed = list(enumerate(files, start=1))
        for i in range(0, len(indexed), batch_size):
            batch = indexed[i : i + batch_size]
            await asyncio.gather(*(_process_one(idx, f) for idx, f in batch))
            gc.collect()

        state["status"] = "completed" if not state["errors"] else "completed_with_errors"
        state["currentFile"] = ""
        await self._broadcast(dict(state))
