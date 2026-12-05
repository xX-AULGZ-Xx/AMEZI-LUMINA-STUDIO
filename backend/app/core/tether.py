"""Phase 44: Pro Live Tethering Manager (Hybrid Direct USB WPD/MTP + digiCamControl + Watched Folder Pro)."""

from __future__ import annotations

import asyncio
import threading
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Literal

from app.core.camera_bridge import pull_new_wpd_shots, snapshot_wpd_existing_names
from app.core.canon_edsdk import CanonEDSDKSession, detect_canon_tools, is_canon_camera_name
from app.core.raw_loader import is_raw_file, is_supported_image
from app.core.recipe import EditRecipe
from app.core.wifi_tether import (
    SonyPTPIPClient,
    StudioFTPServer,
    get_local_lan_ips,
    pull_new_ccapi_shots,
    snapshot_ccapi_urls,
)
from app.db.catalog import CatalogDB

TetherSourceMode = Literal["folder", "usb_wpd", "digicamcontrol", "canon_edsdk", "wifi_ftp", "wifi_ccapi", "wifi_ptpip"]
TetherCopyMode = Literal["none", "preset", "last_shot", "active_photo"]
TetherFileFilter = Literal["all", "raw_only", "jpeg_only"]

_TEMP_SUFFIXES = {".tmp", ".part", ".crdownload", ".partial", ".download"}


def _build_shot_summary(item: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": item.get("id"),
        "fileName": item.get("fileName"),
        "cameraModel": item.get("cameraModel"),
        "lensModel": item.get("lensModel"),
        "iso": item.get("iso"),
        "shutter": item.get("shutter"),
        "aperture": item.get("aperture"),
        "focalLength": item.get("focalLength"),
        "width": item.get("width"),
        "height": item.get("height"),
        "importedAt": datetime.now().isoformat(timespec="seconds"),
    }


class TetherManager:
    """
    Hybrid Studio Live Tethering Manager:
    - Watched Folder Pro (EOS Utility / Imaging Edge / NX Tether / X Acquire)
    - Direct USB Camera Pull via Windows WPD/MTP (zero extra software)
    - digiCamControl Remote Capture Bridge
    Supports Next Capture Adjustments (none/preset/last_shot/active_photo),
    RAW+JPEG filtering, subfolder watching, auto-collection creation, pause/resume,
    and live EXIF broadcasts to Studio HUD & Client Live Monitor (/tether-monitor).
    """

    def __init__(self, catalog: CatalogDB) -> None:
        self.catalog = catalog
        self._active: bool = False
        self._paused: bool = False
        self._on_new_shot_hook: Callable[[dict[str, Any]], None] | None = None

    def set_on_new_shot_hook(self, fn: Callable[[dict[str, Any]], None] | None) -> None:
        self._on_new_shot_hook = fn
        self._source_mode: TetherSourceMode = "folder"
        self._camera_name: str | None = None
        self._folder: Path | None = None
        self._session_name: str | None = None
        self._collection_id: str | None = None
        self._copy_mode: TetherCopyMode = "none"
        self._preset_id: str | None = None
        self._active_source_id: str | None = None
        self._last_imported_id: str | None = None
        self._file_filter: TetherFileFilter = "all"
        self._include_subfolders: bool = False
        self._auto_jump: bool = True
        self._imported_count: int = 0
        self._last_file: str | None = None
        self._last_shot: dict[str, Any] | None = None
        self._recent_shots: list[dict[str, Any]] = []
        self._seen_files: set[str] = set()
        self._seen_wpd_names: set[str] = set()
        self._seen_ccapi_urls: set[str] = set()
        self._seen_ptpip_handles: set[int] = set()
        self._ptpip_client: SonyPTPIPClient | None = None
        self._edsdk_session: CanonEDSDKSession | None = None
        self._wpd_auto_poll: bool = True
        self._ftp_server: StudioFTPServer | None = None
        self._ftp_port: int = 2121
        self._ftp_user: str | None = None
        self._ccapi_ip: str | None = None
        self._ccapi_port: int = 8080
        self._ptpip_ip: str | None = None
        self._ptpip_port: int = 15740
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
            "paused": self._paused,
            "sourceMode": self._source_mode,
            "cameraName": self._camera_name,
            "folder": str(self._folder) if self._folder else None,
            "sessionName": self._session_name,
            "collectionId": self._collection_id,
            "copyMode": self._copy_mode,
            "presetId": self._preset_id,
            "activeSourceId": self._active_source_id,
            "fileFilter": self._file_filter,
            "includeSubfolders": self._include_subfolders,
            "autoJump": self._auto_jump,
            "importedCount": self._imported_count,
            "lastFile": self._last_file,
            "lastShot": self._last_shot,
            "recentShots": list(self._recent_shots),
            "wpdAutoPoll": self._wpd_auto_poll,
            "edsdkConnected": bool(self._edsdk_session and self._edsdk_session.connected),
            "wifiInfo": {
                "lanIps": get_local_lan_ips(),
                "ftpActive": bool(self._ftp_server and self._ftp_server.active),
                "ftpPort": self._ftp_server.port if self._ftp_server else self._ftp_port,
                "ftpUser": self._ftp_user or "anonymous",
                "ftpFilesReceived": self._ftp_server.status()["filesReceived"] if self._ftp_server else 0,
                "ccapiIp": self._ccapi_ip,
                "ccapiPort": self._ccapi_port,
                "ptpipIp": self._ptpip_ip,
                "ptpipPort": self._ptpip_port,
                "sdioReady": bool(self._ptpip_client and self._ptpip_client.sdio_ready),
            },
        }

    def _matches_filter(self, fpath: Path) -> bool:
        if not is_supported_image(fpath):
            return False
        if self._file_filter == "raw_only":
            return is_raw_file(fpath)
        if self._file_filter == "jpeg_only":
            return not is_raw_file(fpath)
        return True

    def _iter_folder_images(self, folder: Path) -> list[Path]:
        it = folder.rglob("*") if self._include_subfolders else folder.iterdir()
        files: list[Path] = []
        for child in it:
            try:
                if not child.is_file():
                    continue
                if child.name.startswith(".") or child.suffix.lower() in _TEMP_SUFFIXES:
                    continue
                if is_supported_image(child):
                    files.append(child)
            except OSError:
                continue
        files.sort(key=lambda x: x.stat().st_mtime)
        return files

    @staticmethod
    def _is_file_ready(fpath: Path) -> bool:
        """Verify 2-step size stability AND readable OS file lock release before decoding."""
        try:
            s1 = fpath.stat().st_size
            if s1 <= 0:
                return False
            time.sleep(0.15)
            s2 = fpath.stat().st_size
            if s2 <= 0 or s2 != s1:
                return False
            # Confirm write handle is released / readable
            with fpath.open("rb") as fh:
                head = fh.read(16)
            return len(head) > 0
        except OSError:
            return False

    def _resolve_next_capture_recipe(self) -> EditRecipe | None:
        """Compute Next Capture Adjustments according to `copyMode`."""
        mode = self._copy_mode
        if mode == "none":
            return None

        if mode == "active_photo" and self._active_source_id:
            try:
                src_item = self.catalog.get_virtual_copy(self._active_source_id)
                if src_item and "recipe" in src_item:
                    return EditRecipe.model_validate(src_item["recipe"])
            except Exception:
                pass

        if mode == "last_shot" and self._last_imported_id:
            try:
                prev_item = self.catalog.get_virtual_copy(self._last_imported_id)
                if prev_item and "recipe" in prev_item:
                    return EditRecipe.model_validate(prev_item["recipe"])
            except Exception:
                pass

        # Fallback (or explicit preset mode): apply configured preset if present
        if self._preset_id:
            try:
                p_obj = self.catalog.get_preset(self._preset_id)
                if p_obj and "recipe" in p_obj:
                    return EditRecipe.model_validate(p_obj["recipe"])
            except Exception:
                pass
        return None

    async def start(
        self,
        folder: str,
        preset_id: str | None = None,
        auto_jump: bool = True,
        import_existing: bool = False,
        *,
        source_mode: TetherSourceMode = "folder",
        camera_name: str | None = None,
        session_name: str | None = None,
        auto_collection: bool = False,
        copy_mode: TetherCopyMode | None = None,
        active_source_id: str | None = None,
        file_filter: TetherFileFilter = "all",
        include_subfolders: bool = False,
        ftp_port: int = 2121,
        ftp_user: str | None = None,
        ftp_pass: str | None = None,
        ccapi_ip: str | None = None,
        ccapi_port: int = 8080,
        ptpip_ip: str | None = None,
        ptpip_port: int = 15740,
    ) -> dict[str, Any]:
        p = Path(folder).expanduser()
        if source_mode in ("usb_wpd", "digicamcontrol", "canon_edsdk", "wifi_ftp", "wifi_ccapi", "wifi_ptpip"):
            p.mkdir(parents=True, exist_ok=True)
        if not p.exists() or not p.is_dir():
            raise ValueError(f"Watched folder does not exist: {folder}")

        await self.stop()
        self._loop = asyncio.get_running_loop()
        self._folder = p.resolve()
        valid_modes = ("folder", "usb_wpd", "digicamcontrol", "canon_edsdk", "wifi_ftp", "wifi_ccapi", "wifi_ptpip")
        self._source_mode = source_mode if source_mode in valid_modes else "folder"
        self._camera_name = (camera_name or "").strip() or None
        # Phase 48+ Anti-BUSY Guard: Never auto-poll WPD on Canon EOS cameras (locks shutter with BUSY!)
        is_canon_usb = is_canon_camera_name(self._camera_name)
        if self._source_mode == "usb_wpd" and not is_canon_usb:
            try:
                from app.core.camera_bridge import detect_connected_cameras
                for cam_info in detect_connected_cameras():
                    if str(cam_info.get("brand") or "").lower() == "canon" or "04a9" in str(cam_info.get("instanceId") or "").lower():
                        if not self._camera_name or cam_info.get("name") == self._camera_name:
                            is_canon_usb = True
                            break
            except Exception:
                pass
        self._wpd_auto_poll = not (self._source_mode == "usb_wpd" and is_canon_usb)
        self._ftp_port = int(ftp_port) if ftp_port is not None else 2121
        self._ftp_user = (ftp_user or "").strip() or None
        self._ccapi_ip = (ccapi_ip or "").strip() or None
        self._ccapi_port = int(ccapi_port or 8080)
        self._ptpip_ip = (ptpip_ip or "").strip() or None
        self._ptpip_port = int(ptpip_port or 15740)
        self._seen_ccapi_urls = set()
        self._seen_ptpip_handles = set()

        if self._source_mode == "canon_edsdk":
            tools = detect_canon_tools(self.catalog.cache_dir.parent)
            if not tools.get("edsdkFound") or not tools.get("edsdkPath"):
                raise ValueError(
                    "Canon EDSDK.dll not found. Install Canon EOS Utility or digiCamControl, "
                    "or copy 64-bit EDSDK.dll into ~/.amezi_lumina/sdk/"
                )
            sess = CanonEDSDKSession(str(tools["edsdkPath"]), self._folder)
            info = sess.start()
            self._edsdk_session = sess
            if not self._camera_name:
                self._camera_name = info.get("cameraName") or "Canon EOS (EDSDK Direct)"
        elif self._source_mode == "wifi_ftp":
            self._ftp_server = StudioFTPServer(
                dest_folder=self._folder,
                port=self._ftp_port,
                username=self._ftp_user,
                password=(ftp_pass or "").strip() or None,
            )
            await self._ftp_server.start()
            self._ftp_port = self._ftp_server.port
            if not self._camera_name:
                self._camera_name = f"WiFi FTP (:{self._ftp_port})"
        elif self._source_mode == "wifi_ccapi":
            if not self._ccapi_ip:
                raise ValueError("Missing Canon CCAPI camera IP address")
            if not self._camera_name:
                self._camera_name = f"Canon WiFi ({self._ccapi_ip})"
        elif self._source_mode == "wifi_ptpip":
            if not self._ptpip_ip:
                raise ValueError("Missing Sony / PTP-IP camera IP address")
            # Open persistent Sony SDIO PTP/IP session immediately so `-PC-` turns ORANGE -> WHITE!
            client = SonyPTPIPClient(self._ptpip_ip, port=self._ptpip_port, timeout=4.0)
            try:
                info = client.connect(run_sdio_handshake=True)
                self._ptpip_client = client
                if not self._camera_name:
                    self._camera_name = str(info.get("model") or f"Sony WiFi ({self._ptpip_ip})")
            except Exception:
                client.close()
                self._ptpip_client = None
                if not self._camera_name:
                    self._camera_name = f"Sony WiFi PTP/IP ({self._ptpip_ip})"
        self._preset_id = preset_id or None
        if copy_mode in ("none", "preset", "last_shot", "active_photo"):
            self._copy_mode = copy_mode
        else:
            self._copy_mode = "preset" if self._preset_id else "none"
        self._active_source_id = active_source_id or None
        self._last_imported_id = None
        self._file_filter = file_filter if file_filter in ("all", "raw_only", "jpeg_only") else "all"
        self._include_subfolders = bool(include_subfolders)
        self._auto_jump = bool(auto_jump)
        self._paused = False
        self._imported_count = 0
        self._last_file = None
        self._last_shot = None
        self._recent_shots = []
        self._seen_files = set()
        self._seen_wpd_names = set()
        self._session_name = (session_name or "").strip() or None
        self._collection_id = None

        # Auto-create or reuse Session Collection if requested
        if auto_collection and self._session_name:
            col_name = f"Tether · {self._session_name}"
            existing_cols = self.catalog.list_collections()
            found = next((c for c in existing_cols if c.get("name") == col_name and not c.get("isSmart")), None)
            if found:
                self._collection_id = str(found["id"])
            else:
                created = self.catalog.create_collection(col_name, is_smart=False)
                self._collection_id = str(created["id"])

        if not import_existing:
            for child in self._iter_folder_images(self._folder):
                self._seen_files.add(str(child.resolve()))
            if self._source_mode == "usb_wpd" and self._camera_name and self._wpd_auto_poll:
                self._seen_wpd_names = snapshot_wpd_existing_names(self._camera_name)
            elif self._source_mode == "wifi_ccapi" and self._ccapi_ip:
                self._seen_ccapi_urls = snapshot_ccapi_urls(self._ccapi_ip, self._ccapi_port)
            elif self._source_mode == "wifi_ptpip" and self._ptpip_client is not None:
                try:
                    self._seen_ptpip_handles = set(self._ptpip_client.list_object_handles())
                except Exception:
                    self._seen_ptpip_handles = set()

        self._active = True
        self._stop_evt.clear()
        self._thread = threading.Thread(target=self._watch_thread, name="amezi-tether", daemon=True)
        self._thread.start()
        await self._broadcast({"type": "status", "status": self.status()})
        return self.status()

    async def update_config(
        self,
        *,
        paused: bool | None = None,
        auto_jump: bool | None = None,
        copy_mode: TetherCopyMode | None = None,
        preset_id: str | None = ...,  # type: ignore[assignment]
        active_source_id: str | None = ...,  # type: ignore[assignment]
        file_filter: TetherFileFilter | None = None,
        include_subfolders: bool | None = None,
    ) -> dict[str, Any]:
        if paused is not None:
            self._paused = bool(paused)
        if auto_jump is not None:
            self._auto_jump = bool(auto_jump)
        if copy_mode in ("none", "preset", "last_shot", "active_photo"):
            self._copy_mode = copy_mode
        if preset_id is not ...:
            self._preset_id = preset_id or None
        if active_source_id is not ...:
            self._active_source_id = active_source_id or None
        if file_filter in ("all", "raw_only", "jpeg_only"):
            self._file_filter = file_filter
        if include_subfolders is not None:
            self._include_subfolders = bool(include_subfolders)
        await self._broadcast({"type": "status", "status": self.status()})
        return self.status()

    def trigger_ptpip_capture(self) -> dict[str, Any]:
        if self._ptpip_client is None or not self._ptpip_client.is_connected:
            raise RuntimeError("Sony WiFi PTP/IP camera is not connected")
        return self._ptpip_client.trigger_sony_shutter()

    def trigger_edsdk_capture(self) -> dict[str, Any]:
        if self._edsdk_session is None or not self._edsdk_session.connected:
            raise RuntimeError("Canon EDSDK camera is not connected")
        return self._edsdk_session.trigger_shutter()

    def manual_pull_usb_shots(self) -> dict[str, Any]:
        if not self._active or self._folder is None:
            raise RuntimeError("Tether session is not active")
        if not self._camera_name:
            raise RuntimeError("No USB camera selected")
        pulled = pull_new_wpd_shots(self._camera_name, self._folder, self._seen_wpd_names)
        return {"ok": True, "pulled": len(pulled), "files": [p.name for p in pulled]}

    async def stop(self) -> dict[str, Any]:
        self._active = False
        self._paused = False
        self._stop_evt.set()
        if self._ftp_server is not None:
            await self._ftp_server.stop()
            self._ftp_server = None
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=1.5)
        self._thread = None
        if self._ptpip_client is not None:
            self._ptpip_client.close()
            self._ptpip_client = None
        if self._edsdk_session is not None:
            self._edsdk_session.stop()
            self._edsdk_session = None
        await self._broadcast({"type": "status", "status": self.status()})
        return self.status()

    def _watch_thread(self) -> None:
        wpd_poll_counter = 0
        while self._active and not self._stop_evt.is_set() and self._folder is not None:
            try:
                if self._paused:
                    self._stop_evt.wait(0.35)
                    continue

                # If Direct USB WPD/MTP (non-Canon, where auto-poll does not lock shutter) is active
                if self._source_mode == "usb_wpd" and self._camera_name and self._wpd_auto_poll:
                    wpd_poll_counter += 1
                    if wpd_poll_counter >= 4:
                        wpd_poll_counter = 0
                        pull_new_wpd_shots(
                            self._camera_name,
                            self._folder,
                            self._seen_wpd_names,
                        )
                elif self._source_mode == "wifi_ccapi" and self._ccapi_ip:
                    wpd_poll_counter += 1
                    if wpd_poll_counter >= 4:
                        wpd_poll_counter = 0
                        pull_new_ccapi_shots(
                            self._ccapi_ip,
                            self._ccapi_port,
                            self._folder,
                            self._seen_ccapi_urls,
                        )
                elif self._source_mode == "wifi_ptpip" and self._ptpip_ip:
                    # Persistent Sony SDIO PC Remote session (keeps -PC- WHITE and streams shots from RAM!)
                    if self._ptpip_client is None or not self._ptpip_client.is_connected:
                        wpd_poll_counter += 1
                        if wpd_poll_counter >= 6:
                            wpd_poll_counter = 0
                            try:
                                cli = SonyPTPIPClient(self._ptpip_ip, port=self._ptpip_port, timeout=3.5)
                                cli.connect(run_sdio_handshake=True)
                                self._ptpip_client = cli
                                self._broadcast_threadsafe({"type": "status", "status": self.status()})
                            except Exception:
                                pass
                    else:
                        try:
                            # Drain up to 2 pending RAM shots per tick (handles RAW+JPEG pairs smoothly!)
                            for _ in range(2):
                                if not self._ptpip_client.poll_ram_object_ready():
                                    break
                                saved = self._ptpip_client.download_ram_shot(self._folder)
                                if saved is None:
                                    break
                            if not self._ptpip_client.sdio_ready:
                                # Fallback to standard PTP object handle polling for non-SDIO cameras
                                wpd_poll_counter += 1
                                if wpd_poll_counter >= 4:
                                    wpd_poll_counter = 0
                                    for h in self._ptpip_client.list_object_handles():
                                        if h in self._seen_ptpip_handles:
                                            continue
                                        fn = self._ptpip_client.get_object_filename(h)
                                        self._seen_ptpip_handles.add(h)
                                        if fn:
                                            self._ptpip_client.download_object(h, self._folder, fn)
                        except (ConnectionError, BrokenPipeError, ConnectionResetError):
                            # Only drop & reconnect when the underlying TCP connection actually died!
                            self._ptpip_client.close()
                            self._ptpip_client = None
                            self._broadcast_threadsafe({"type": "status", "status": self.status()})
                        except Exception:
                            # Keep persistent session alive (-PC- stays WHITE!) on transient timeouts/busy
                            pass

                if self._folder.exists():
                    candidates: list[Path] = []
                    for child in self._iter_folder_images(self._folder):
                        key = str(child.resolve())
                        if key in self._seen_files:
                            continue
                        if not self._matches_filter(child):
                            self._seen_files.add(key)
                            continue
                        candidates.append(child)

                    for fpath in candidates:
                        if self._stop_evt.is_set() or self._paused:
                            break
                        if not self._is_file_ready(fpath):
                            continue

                        self._seen_files.add(str(fpath.resolve()))
                        preset_recipe = self._resolve_next_capture_recipe()

                        item, skipped = self.catalog.import_single_file(
                            fpath,
                            skip_duplicates=False,
                            preset_recipe=preset_recipe,
                        )
                        if item is not None and not skipped:
                            self._imported_count += 1
                            self._last_file = fpath.name
                            self._last_imported_id = str(item["id"])
                            if self._collection_id:
                                try:
                                    self.catalog.add_to_collection(self._collection_id, [str(item["id"])])
                                except Exception:
                                    pass
                            shot_summary = _build_shot_summary(item)
                            self._last_shot = shot_summary
                            self._recent_shots.insert(0, shot_summary)
                            if len(self._recent_shots) > 16:
                                self._recent_shots = self._recent_shots[:16]
                            self._broadcast_threadsafe(
                                {
                                    "type": "new_shot",
                                    "item": item,
                                    "shot": shot_summary,
                                    "autoJump": self._auto_jump,
                                    "status": self.status(),
                                }
                            )
                            if self._on_new_shot_hook is not None:
                                try:
                                    self._on_new_shot_hook(item)
                                except Exception:
                                    pass
            except Exception:
                pass
            self._stop_evt.wait(0.35)
