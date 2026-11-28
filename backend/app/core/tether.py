"""Phase 23: Live Tethering Watched Folder Auto-Import Manager (Sony/Canon/Nikon/Fuji Tether Compatible)."""

from __future__ import annotations

import asyncio
import threading
import time
from pathlib import Path
from typing import Any

from app.core.raw_loader import is_supported_image
from app.core.recipe import EditRecipe
from app.db.catalog import CatalogDB


class TetherManager:
    """
    Watches a local camera-tether folder on a lightweight background daemon thread.
    Whenever a new RAW/JPEG finishes writing, auto-imports it with an optional studio preset
    and broadcasts `{type: "new_shot", item, autoJump}` to connected `/ws/tether` clients.
    """

    def __init__(self, catalog: CatalogDB) -> None:
        self.catalog = catalog
        self._active: bool = False
        self._folder: Path | None = None
        self._preset_id: str | None = None
        self._auto_jump: bool = True
        self._imported_count: int = 0
        self._last_file: str | None = None
        self._seen_files: set[str] = set()
        self._stop_evt = threading.Event()
        self._thread: threading.Thread | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._listeners: set[asyncio.Queue[dict[str, Any]]] = set()

    def set_catalog(self, catalog: CatalogDB) -> None:
        self.catalog = catalog

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._listeners.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._listeners.discard(q)

    def _broadcast_threadsafe(self, payload: dict[str, Any]) -> None:
        loop = self._loop
        for q in list(self._listeners):
            if loop is not None and not loop.is_closed():
                try:
                    loop.call_soon_threadsafe(q.put_nowait, payload)
                except RuntimeError:
                    pass

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self._listeners):
            await q.put(payload)

    def status(self) -> dict[str, Any]:
        return {
            "active": self._active,
            "folder": str(self._folder) if self._folder else None,
            "presetId": self._preset_id,
            "autoJump": self._auto_jump,
            "importedCount": self._imported_count,
            "lastFile": self._last_file,
        }

    async def start(
        self,
        folder: str,
        preset_id: str | None = None,
        auto_jump: bool = True,
        import_existing: bool = False,
    ) -> dict[str, Any]:
        p = Path(folder).expanduser()
        if not p.exists() or not p.is_dir():
            raise ValueError(f"Watched folder does not exist: {folder}")

        await self.stop()
        self._loop = asyncio.get_running_loop()
        self._folder = p.resolve()
        self._preset_id = preset_id or None
        self._auto_jump = bool(auto_jump)
        self._imported_count = 0
        self._last_file = None
        self._seen_files = set()

        if not import_existing:
            for child in self._folder.iterdir():
                if child.is_file() and is_supported_image(child):
                    self._seen_files.add(str(child.resolve()))

        self._active = True
        self._stop_evt.clear()
        self._thread = threading.Thread(target=self._watch_thread, name="amezi-tether", daemon=True)
        self._thread.start()
        await self._broadcast({"type": "status", "status": self.status()})
        return self.status()

    async def stop(self) -> dict[str, Any]:
        self._active = False
        self._stop_evt.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None
        await self._broadcast({"type": "status", "status": self.status()})
        return self.status()

    def _watch_thread(self) -> None:
        while self._active and not self._stop_evt.is_set() and self._folder is not None:
            try:
                if self._folder.exists():
                    candidates: list[Path] = []
                    for child in sorted(self._folder.iterdir(), key=lambda x: x.stat().st_mtime):
                        if not child.is_file() or not is_supported_image(child):
                            continue
                        key = str(child.resolve())
                        if key not in self._seen_files:
                            candidates.append(child)

                    for fpath in candidates:
                        if self._stop_evt.is_set():
                            break
                        try:
                            s1 = fpath.stat().st_size
                            time.sleep(0.15)
                            s2 = fpath.stat().st_size
                            if s2 <= 0 or s2 != s1:
                                continue
                        except OSError:
                            continue

                        self._seen_files.add(str(fpath.resolve()))
                        preset_recipe: EditRecipe | None = None
                        if self._preset_id:
                            p_obj = self.catalog.get_preset(self._preset_id)
                            if p_obj and "recipe" in p_obj:
                                preset_recipe = EditRecipe.model_validate(p_obj["recipe"])

                        item, skipped = self.catalog.import_single_file(
                            fpath,
                            skip_duplicates=False,
                            preset_recipe=preset_recipe,
                        )
                        if item is not None and not skipped:
                            self._imported_count += 1
                            self._last_file = fpath.name
                            self._broadcast_threadsafe(
                                {
                                    "type": "new_shot",
                                    "item": item,
                                    "autoJump": self._auto_jump,
                                    "status": self.status(),
                                }
                            )
            except Exception:
                pass
            self._stop_evt.wait(0.35)
