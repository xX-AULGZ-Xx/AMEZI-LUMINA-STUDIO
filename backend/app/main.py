"""AMEZI Lumina Studio Local FastAPI Worker: Catalog, Develop AI Preview, Presets, Models & Batch Export."""

from __future__ import annotations

import asyncio
import io
import json
import os
import platform
import re
import shutil
import sqlite3
import sys
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path
from typing import Any

import numpy as np
from fastapi import BackgroundTasks, FastAPI, File, Form, HTTPException, Query, Request, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel, Field

from app.core.camera_profiles import (
    _extract_embedded_raw_preview,
    align_embedded_to_raw,
    get_camera_profile_params,
    get_user_profiles_dir,
    list_profiles_for_camera,
    parse_dcp_metadata,
    scan_dcp_profiles,
    scan_icc_profiles,
)
from app.core.film_presets import get_builtin_film_presets
from app.core.lens_profiles import (
    clear_lens_profile_caches,
    get_user_lens_profiles_dir,
    list_lens_profiles_for_photo,
    parse_lcp_file,
    parse_lensfun_xml,
    resolve_lens_correction_params,
    set_user_lens_profiles_dir,
    sync_lensfun_database,
)
from app.core.backdrop_studio import (
    BackdropConfig,
    BackdropFraming,
    BackdropStudioManager,
    create_immich_album,
    ensure_immich_shared_album_link,
    list_immich_albums,
    list_windows_printers,
    test_immich_connection,
)
from app.core.import_queue import BackgroundPreviewQueue, ImportJobManager, collect_supported_files
from app.updater import check_for_updates, update_downloader
from app.version import APP_VERSION
from app.core.job_queue import (
    BatchJobManager,
    export_single_item,
    finalize_gpu_export_bytes,
    prepare_gpu_export_payload,
)
from app.core.raw_loader import (
    clear_proxy_cache,
    ensure_develop_preview_16bit,
    ensure_proxy_and_thumbnail,
    extract_camera_as_shot_wb,
    get_proxy_cache_stats,
    is_raw_file,
    is_supported_image,
    load_chunk16_rgb_float16,
    load_image_float32,
    linear16_cache_path,
    load_proxy16_rgba_float16,
    load_raw_linear_scene,
    load_tile16_rgb_float16,
    prune_disk_cache,
    relocate_disk_cache,
    set_disk_cache_limit_gb,
    warm_full_proxy16,
)
from app.core.recipe import EditRecipe, ExportSettings, RawSettings
from app.core.xmp_lut import (
    export_recipe_to_xmp,
    generate_cube_lut_from_recipe,
    parse_cube_lut,
    parse_cube_lut_full,
    parse_lrtemplate_preset,
    parse_xmp_preset_with_meta,
)
from app.db.catalog import CatalogDB
from app.core.batch_match import (
    compute_batch_match_recipe,
    extract_photo_metrics,
    load_analysis_rgb,
)
from app.core.fs_browser import (
    get_fast_fs_thumbnail,
    list_fs_roots,
    list_subfolders,
    scan_folder_media,
)
from app.core.layout_assets import BrandAssetStore, ProLayoutProjectStore, SystemFontScanner
from app.core.layout_renderer import ProLayoutTemplateStore, export_pro_layout_document
from app.core.print_studio import (
    format_exif_stamp,
    invalidate_print_graded_cache,
    render_contact_sheet_pages,
    render_framed_photo,
    render_graded_pil,
    render_instagram_carousel_slides,
    render_social_collage,
)
from app.core.proofing_gallery import render_client_gallery_html
from app.core.smart_cull import analyze_catalog_cull
from app.core.studio_settings import (
    load_studio_settings,
    merge_and_save_studio_settings,
    reset_studio_settings,
)
from app.core.mobile_sync import MobileSyncManager
from app.core.tether import TetherManager
from app.models.registry import ModelRegistry
from app.pipeline.ai_denoise import AiDenoiseStage
from app.pipeline.ai_orchestrator import AiPipelineOrchestrator
from app.pipeline.backdrop_replace import BackdropReplaceStage
from app.pipeline.base import PipelineContext, StageRegistry
from app.pipeline.body_reshape import BodyReshapeStage
from app.pipeline.color_tone import ColorToneStage
from app.pipeline.color_transfer import ColorTransferStage
from app.pipeline.face_parse import (
    FaceParseStage,
    _detect_faces_yunet,
    build_person_spatial_mask,
    detect_people_info,
)
from app.pipeline.face_reshape import FaceReshapeStage
from app.pipeline.geometry import GeometryStage
from app.pipeline.lens_blur import LensBlurStage
from app.pipeline.makeup import MakeupStage
from app.pipeline.relighting import RelightingStage
from app.pipeline.skin_retouch import SkinRetouchStage, render_mask_overlay
from app.pipeline.sky_replace import SkyReplaceStage
from app.pipeline.spot_heal import SpotHealStage
from app.services.reference_library import ColorReferenceLibrary


class ImportRequest(BaseModel):
    paths: list[str]


class AsyncImportRequest(BaseModel):
    paths: list[str]
    skipDuplicates: bool = True
    presetId: str | None = None
    keywords: list[str] = []
    importMode: str = "add"  # "add" | "copy" | "move"
    destinationDir: str | None = None
    organizeBy: str = "flat"  # "flat" | "date_ymd" | "date_flat" | "custom"
    customSubfolder: str | None = None
    renameMode: str = "original"  # "original" | "custom"
    renameTemplate: str = "{custom}_{seq}"
    customName: str = "Shoot"
    conflictMode: str = "unique"  # "unique" | "skip" | "overwrite"
    backupDir: str | None = None
    autoBuildRaw16: bool | None = None
    rawSettings: RawSettings | None = None


class BatchRedecodeRawReq(BaseModel):
    itemIds: list[str]
    rawSettings: RawSettings | None = None
    updateRecipe: bool = True


class FolderSyncReq(BaseModel):
    folderPath: str
    includeSubfolders: bool = False
    removeMissing: bool = False


class CullingUpdate(BaseModel):
    rating: int | None = None
    colorLabel: str | None = None
    pickFlag: str | None = None


class VirtualCopyReq(BaseModel):
    copyName: str | None = None


class SyncReq(BaseModel):
    sourceId: str
    targetIds: list[str]


class KeywordReq(BaseModel):
    keyword: str


class CollectionReq(BaseModel):
    name: str
    isSmart: bool = False
    rules: dict[str, Any] | None = None


class AddToColReq(BaseModel):
    itemIds: list[str]


class CatalogNameReq(BaseModel):
    name: str


class RemoveItemsReq(BaseModel):
    itemIds: list[str]
    deleteFromDisk: bool = False


class DeleteRejectedReq(BaseModel):
    deleteFromDisk: bool = False


class AiCullReq(BaseModel):
    itemIds: list[str] | None = None
    sharpThreshold: float = 35.0


class AiBatchMatchReq(BaseModel):
    anchorId: str
    targetIds: list[str]
    copyCreativeLook: bool = True
    matchExposure: bool = True
    matchWhiteBalance: bool = True
    matchSkinTone: bool = True
    strength: float = 0.85


class PrintStudioReq(BaseModel):
    mode: str = "contact_sheet"  # "contact_sheet" | "frame" | "collage" | "carousel"
    itemIds: list[str] = []
    outputDir: str | None = None
    outputName: str = "AMEZI_Print"
    previewPage: int = 1
    previewSlide: int = 0  # 0 = stitched full strip, 1..N = individual slide
    # Contact Sheet options
    paperSize: str = "a4_portrait"
    dpi: int = 200
    rows: int = 3
    cols: int = 3
    marginPct: float = 5.0
    gutterPct: float = 2.5
    bgColor: str = "#ffffff"
    headerTitle: str = "AMEZI LUMINA STUDIO — CONTACT SHEET"
    showFilename: bool = True
    showExif: bool = False
    showPageNumber: bool = True
    fitMode: str = "contain"
    contactFormat: str = "pdf"  # "pdf" | "jpeg"
    # Frame options
    frameStyle: str = "polaroid"  # "polaroid" | "film_35mm" | "gallery_mat" | "camera_exif"
    borderScale: float = 1.0
    caption: str = ""
    aspectTarget: str = "original"  # "original" | "4:5" | "1:1" | "9:16"
    frameFormat: str = "jpeg"  # "jpeg" | "png"
    # Social Collage & Story options
    collageTemplate: str = "four_cut_strip"
    collageAspect: str = "9:16"  # "4:5" | "9:16" | "1:1" | "16:9" | "4:6" | "6:4"
    collageFormat: str = "jpeg"  # "jpeg" | "png"
    collageFitMode: str = "cover_top"  # "cover_top" | "cover_center" | "contain"
    collageBgMode: str = "solid"  # "solid" | "glass_blur" | "ambient"
    collageHeader: str = ""
    cellBorderPx: int = 0
    collageSlotOffsets: dict[str, dict[str, float]] = Field(default_factory=dict)
    # Shared Pro Styling options
    dropShadow: bool = False
    cornerRadius: int = 0
    fontScale: float = 1.0
    logoPath: str | None = None
    accentColor: str = "#e11d48"
    # EXIF Display & Custom Override options
    exifLayout: str = "split"  # "split" | "center"
    showCamera: bool = True
    showLens: bool = True
    showExposure: bool = True
    showDate: bool = False
    customCamera: str = ""
    customLens: str = ""
    customDate: str = ""
    # IG Carousel options
    slideCount: int = 3
    slideAspect: str = "4:5"  # "4:5" | "1:1"
    carouselLayout: str = "panoramic_split"  # "panoramic_split" | "multi_strip"
    paddingPct: float = 0.0
    carouselFormat: str = "jpeg"  # "jpeg" | "png"


class RenderPreviewReq(BaseModel):
    recipe: EditRecipe
    includeColor: bool = False
    showMaskOverlay: bool = False
    maxEdge: int = Field(default=2048, ge=128, le=4096)
    outputFormat: str = "jpeg"  # "jpeg" | "float16"


class SavePresetReq(BaseModel):
    name: str
    category: str = "User"
    recipe: EditRecipe


class ImportXmpReq(BaseModel):
    path: str
    name: str | None = None


class InspectLutReq(BaseModel):
    path: str


class BatchExportReq(BaseModel):
    itemIds: list[str]
    settings: ExportSettings
    recipes: list[ExportSettings] | None = None


class GpuExportPrepareReq(BaseModel):
    vcId: str
    settings: ExportSettings
    recipes: list[ExportSettings] | None = None
    maxTextureSize: int = 8192
    seq: int = 1


class FsMkdirReq(BaseModel):
    parent: str
    name: str


class BackdropPreviewReq(BaseModel):
    vcId: str
    config: BackdropConfig | None = None
    framing: BackdropFraming | None = None
    maxEdge: int = 1280


class BackdropProcessReq(BaseModel):
    vcId: str
    config: BackdropConfig | None = None
    framing: BackdropFraming | None = None
    doExport: bool | None = None
    doPrint: bool | None = None
    doImmich: bool | None = None
    copies: int | None = None


class BackdropReprintReq(BaseModel):
    copies: int | None = None


class ImmichConnReq(BaseModel):
    serverUrl: str
    apiKey: str
    albumName: str = ""
    albumId: str = ""


class BackdropEventCreateReq(BaseModel):
    eventName: str
    eventDate: str = ""


class BackdropApproveReq(BaseModel):
    framing: BackdropFraming | None = None
    doExport: bool | None = None
    doPrint: bool | None = None
    doImmich: bool | None = None
    copies: int | None = None


class BackdropFastSyncReq(BaseModel):
    folderPath: str


class UpdateDownloadRequest(BaseModel):
    url: str
    filename: str | None = None


class MobileSyncConfigReq(BaseModel):
    destFolder: str | None = None
    organizeByDate: bool | None = None
    autoCollection: bool | None = None
    skipDuplicates: bool | None = None
    sessionName: str | None = None


class MobileUsbPullReq(BaseModel):
    deviceName: str
    folderHint: str = "AMEZI_Lumina"
    maxFiles: int = 80


def create_app(data_dir: Path | None = None) -> FastAPI:
    root_dir = data_dir or Path(os.environ.get("AMEZI_LUMINA_DATA_DIR", Path.home() / ".amezi_lumina"))
    catalogs_dir = root_dir / "catalogs"
    catalogs_dir.mkdir(parents=True, exist_ok=True)
    default_db_path = root_dir / "studio.lumina_catalog.db"
    active_catalog_state = {"name": "Default"}

    def _resolve_catalog_path(name: str) -> tuple[str, Path]:
        clean = name.strip()
        if not clean or clean.lower() == "default":
            return "Default", default_db_path
        safe = "".join(ch if (ch.isalnum() or ch in ("-", "_", " ")) else "_" for ch in clean).strip()
        safe = safe or "Project"
        return safe, catalogs_dir / f"{safe}.lumina_catalog.db"

    default_cache_dir = root_dir / ".lumina_cache"
    startup_settings = load_studio_settings(root_dir / "settings.json")
    set_disk_cache_limit_gb(startup_settings.diskCacheLimitGb)
    effective_cache_dir = default_cache_dir
    if startup_settings.customCacheDir and startup_settings.customCacheDir.strip():
        cand_dir = Path(startup_settings.customCacheDir.strip())
        try:
            cand_dir.mkdir(parents=True, exist_ok=True)
            effective_cache_dir = cand_dir
        except Exception:
            effective_cache_dir = default_cache_dir

    catalog = CatalogDB(default_db_path, effective_cache_dir)
    model_registry = ModelRegistry(config_dir=root_dir)

    stage_registry = StageRegistry()
    stage_registry.register(GeometryStage())
    stage_registry.register(SpotHealStage(model_registry))
    stage_registry.register(AiDenoiseStage())
    stage_registry.register(FaceParseStage(model_registry))
    stage_registry.register(FaceReshapeStage(model_registry))
    stage_registry.register(BodyReshapeStage(model_registry))
    stage_registry.register(SkinRetouchStage())
    stage_registry.register(MakeupStage())
    stage_registry.register(BackdropReplaceStage())
    stage_registry.register(SkyReplaceStage(model_registry))
    stage_registry.register(RelightingStage())
    stage_registry.register(LensBlurStage(model_registry))
    stage_registry.register(ColorTransferStage())
    stage_registry.register(ColorToneStage())
    ai_orchestrator = AiPipelineOrchestrator(stage_registry)

    # Seed built-in studio presets if empty
    if not catalog.list_presets():
        catalog.save_preset(
            "Studio Natural Portrait",
            EditRecipe.model_validate(
                {
                    "basic": {"exposure": 0.15, "contrast": 8, "highlights": -15, "shadows": 18, "vibrance": 10},
                    "retouch": {"enabled": True, "skinSmooth": 0.45, "texturePreserve": 0.75, "blemishRemoval": 0.5},
                }
            ),
            category="Portrait AI",
        )
        catalog.save_preset(
            "Clean Editorial Warm",
            EditRecipe.model_validate(
                {
                    "basic": {"temperature": 12, "contrast": 14, "highlights": -22, "shadows": 15, "clarity": 8},
                    "retouch": {"enabled": True, "skinSmooth": 0.35, "texturePreserve": 0.85, "evenSkinTone": 0.35},
                }
            ),
            category="Editorial",
        )
        catalog.save_preset(
            "Monochrome High Contrast",
            EditRecipe.model_validate(
                {
                    "basic": {"contrast": 35, "highlights": -10, "shadows": -12, "clarity": 22, "saturation": -100},
                }
            ),
            category="B&W",
        )

    def _default_raw_settings_from_studio() -> RawSettings:
        st = load_studio_settings(settings_file)
        return RawSettings(
            profile=st.defaultRawProfile or "pro_standard",
            baseCurve=st.defaultRawBaseCurve or "film_standard",
            highlightMode=st.defaultRawHighlightMode,
            chromaticAberration=bool(st.defaultRawAutoCa),
            hotPixelClean=bool(st.defaultRawHotPixelClean),
        )

    job_manager = BatchJobManager(catalog, stage_registry)
    preview_queue = BackgroundPreviewQueue(
        catalog,
        export_active_fn=job_manager.has_active_jobs,
        max_edge=2048,
        max_edge_fn=lambda: int(load_studio_settings(settings_file).rawPreviewMaxEdge),
    )
    import_manager = ImportJobManager(catalog, max_workers=6, preview_queue=preview_queue)
    tether_manager = TetherManager(catalog)
    mobile_sync_manager = MobileSyncManager(catalog)
    backdrop_manager = BackdropStudioManager(root_dir, catalog, stage_registry)
    tether_manager.set_on_new_shot_hook(backdrop_manager.handle_tether_shot)
    managed_imports_dir = root_dir / "imports"
    managed_imports_dir.mkdir(parents=True, exist_ok=True)
    references_dir = root_dir / "references"
    references_dir.mkdir(parents=True, exist_ok=True)
    ref_library = ColorReferenceLibrary(references_dir)
    layout_template_store = ProLayoutTemplateStore(root_dir / "layout_templates.json")
    layout_project_store = ProLayoutProjectStore(root_dir / "layout_projects.json")
    brand_asset_store = BrandAssetStore(root_dir)
    system_font_scanner = SystemFontScanner()
    luts_dir = root_dir / "luts"
    luts_dir.mkdir(parents=True, exist_ok=True)
    watermarks_dir = root_dir / "watermarks"
    watermarks_dir.mkdir(parents=True, exist_ok=True)
    backdrops_dir = root_dir / "backdrops"
    backdrops_dir.mkdir(parents=True, exist_ok=True)
    skies_dir = root_dir / "skies"
    skies_dir.mkdir(parents=True, exist_ok=True)
    set_user_lens_profiles_dir(root_dir / "lens_profiles")

    app = FastAPI(title="AMEZI Lumina Studio Worker", version=APP_VERSION)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=[
            "X-Image-Width",
            "X-Image-Height",
            "X-Bit-Depth",
            "X-Channels",
            "X-Color-Encoding",
            "X-Camera-Wb-Kelvin",
            "X-Camera-Wb-Tint",
            "X-AI-Engine",
            "X-AI-Timing-Ms",
            "X-AI-Cache-Hits",
            "X-AI-Stage-Trace",
            "X-Lut-Size",
            "X-Domain-Min",
            "X-Domain-Max",
            "X-Print-Total-Pages",
            "X-Print-Total-Slides",
            "X-Print-Collage-Layout",
            "X-Tile-X",
            "X-Tile-Y",
            "X-Tile-W",
            "X-Tile-H",
            "X-Full-Width",
            "X-Full-Height",
            "X-Chunk-X",
            "X-Chunk-Y",
            "X-Chunk-Size",
            "X-Chunk-Source",
        ],
    )

    # Optional Tailnet Access PIN protection (disabled by default unless AMEZI_ACCESS_PIN is set)
    access_pin = os.environ.get("AMEZI_ACCESS_PIN", "").strip()
    if access_pin:
        @app.middleware("http")
        async def pin_guard(request: Request, call_next):
            path = request.url.path
            if path.startswith("/api/") and path not in ("/api/health", "/api/auth/unlock"):
                provided = (
                    request.headers.get("X-Studio-Pin")
                    or request.cookies.get("amezi_pin")
                    or request.query_params.get("pin")
                )
                if provided != access_pin:
                    return JSONResponse(status_code=401, content={"detail": "Access PIN required"})
            return await call_next(request)

    @app.post("/api/auth/unlock")
    def unlock_pin(pin: str = Query(default="")) -> Response:
        if access_pin and pin != access_pin:
            raise HTTPException(status_code=401, detail="Invalid PIN")
        resp = JSONResponse({"unlocked": True})
        if access_pin:
            resp.set_cookie("amezi_pin", access_pin, httponly=True, samesite="lax")
        return resp

    app.state.catalog = catalog
    app.state.model_registry = model_registry
    app.state.stage_registry = stage_registry
    app.state.job_manager = job_manager
    app.state.preview_queue = preview_queue
    app.state.backdrop_manager = backdrop_manager

    # --- Health & System ---
    @app.get("/api/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ready",
            "app": "AMEZI Lumina Studio",
            "accelerator": model_registry.active_accelerator(),
            "providers": model_registry.available_providers(),
            "stages": stage_registry.list_stages(),
        }

    @app.get("/api/system/previews/status")
    def preview_queue_status() -> dict[str, Any]:
        return preview_queue.get_status()

    @app.post("/api/system/previews/pause")
    def preview_queue_toggle_pause() -> dict[str, Any]:
        return preview_queue.toggle_pause()

    @app.post("/api/system/previews/cancel")
    def preview_queue_cancel() -> dict[str, Any]:
        return preview_queue.cancel()

    # --- Catalog & Library ---
    @app.post("/api/catalog/import")
    def import_assets(req: ImportRequest) -> dict[str, Any]:
        st = load_studio_settings(settings_file)
        default_rs = _default_raw_settings_from_studio()
        raw_recipe = EditRecipe(raw=default_rs)
        files = collect_supported_files([Path(p) for p in req.paths])
        items: list[dict[str, Any]] = []
        raw_targets: list[tuple[Path, str, RawSettings | None]] = []
        for fpath in files:
            item, was_skipped = catalog.import_single_file(
                fpath,
                skip_duplicates=True,
                preset_recipe=raw_recipe if is_raw_file(fpath) else None,
                build_develop_preview=False,
            )
            if not was_skipped and item is not None:
                items.append(item)
                p = Path(item["filePath"])
                if is_raw_file(p):
                    raw_targets.append((p, item["fileHash"], default_rs))
        if st.autoBuildRaw16AfterImport and raw_targets:
            preview_queue.enqueue(raw_targets)
        return {"imported": len(items), "items": items}

    @app.post("/api/catalog/import/async")
    async def import_assets_async(req: AsyncImportRequest, background_tasks: BackgroundTasks) -> dict[str, Any]:
        st = load_studio_settings(settings_file)
        default_rs = _default_raw_settings_from_studio()
        auto_build = st.autoBuildRaw16AfterImport if req.autoBuildRaw16 is None else bool(req.autoBuildRaw16)
        files = collect_supported_files([Path(p) for p in req.paths])
        state = import_manager.create_job(len(files))
        background_tasks.add_task(
            import_manager.run_import_job,
            state["jobId"],
            files,
            skip_duplicates=req.skipDuplicates,
            preset_id=req.presetId,
            keywords=req.keywords,
            import_mode=req.importMode,
            destination_dir=req.destinationDir,
            organize_by=req.organizeBy,
            custom_subfolder=req.customSubfolder,
            rename_mode=req.renameMode,
            rename_template=req.renameTemplate,
            custom_name=req.customName,
            conflict_mode=req.conflictMode,
            backup_dir=req.backupDir,
            default_raw_settings=default_rs,
            raw_override=req.rawSettings,
            auto_build_raw16=auto_build,
            camera_default_profiles=st.cameraDefaultProfiles,
        )
        return state

    # --- Phase 29: Local Filesystem Browser & Lightroom Folder Sync ---
    @app.get("/api/fs/roots")
    def fs_roots() -> dict[str, Any]:
        return list_fs_roots()

    @app.get("/api/fs/dirs")
    def fs_dirs(path: str = Query(...)) -> dict[str, Any]:
        return {"path": path, "dirs": list_subfolders(path)}

    @app.post("/api/fs/mkdir")
    def fs_mkdir(body: FsMkdirReq) -> dict[str, Any]:
        parent = Path(body.parent.strip())
        if not parent.exists() or not parent.is_dir():
            raise HTTPException(status_code=400, detail="Parent folder does not exist")
        clean_name = re.sub(r'[<>:"/\\|?*]+', "_", body.name.strip()).strip(". ")
        if not clean_name:
            raise HTTPException(status_code=400, detail="Invalid folder name")
        new_dir = parent / clean_name
        new_dir.mkdir(parents=True, exist_ok=True)
        return {"path": str(new_dir.resolve()), "name": new_dir.name}

    @app.get("/api/fs/scan")
    def fs_scan(
        path: str = Query(...),
        includeSubfolders: bool = Query(default=False),
    ) -> dict[str, Any]:
        existing_paths = {it["filePath"] for it in catalog.query_items()}
        files = scan_folder_media(
            path,
            include_subfolders=includeSubfolders,
            existing_paths=existing_paths,
        )
        new_count = sum(1 for f in files if not f["alreadyImported"])
        return {
            "path": path,
            "total": len(files),
            "newCount": new_count,
            "files": files,
        }

    @app.get("/api/fs/thumb")
    def fs_thumb(path: str = Query(...)) -> FileResponse:
        thumb = get_fast_fs_thumbnail(path, catalog.cache_dir)
        if thumb is None or not thumb.exists():
            raise HTTPException(status_code=404, detail="Thumbnail unavailable")
        return FileResponse(
            str(thumb),
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400, immutable"},
        )

    @app.post("/api/catalog/folders/sync")
    def sync_catalog_folder(body: FolderSyncReq) -> dict[str, Any]:
        """Lightroom-style Synchronize Folder: import new files on disk and optionally prune missing ones."""
        folder = Path(body.folderPath)
        if not folder.exists() or not folder.is_dir():
            raise HTTPException(status_code=404, detail=f"Folder not found: {body.folderPath}")

        all_items = catalog.query_items()
        existing_paths = {it["filePath"] for it in all_items}
        scanned = scan_folder_media(
            str(folder),
            include_subfolders=body.includeSubfolders,
            existing_paths=existing_paths,
        )

        st = load_studio_settings(settings_file)
        default_rs = _default_raw_settings_from_studio()
        raw_recipe = EditRecipe(raw=default_rs)
        added = 0
        skipped = 0
        sync_raw_targets: list[tuple[Path, str, Any]] = []
        for entry in scanned:
            if entry["alreadyImported"]:
                skipped += 1
                continue
            entry_path = Path(entry["path"])
            item, was_skipped = catalog.import_single_file(
                entry_path,
                skip_duplicates=True,
                preset_recipe=raw_recipe if is_raw_file(entry_path) else None,
                build_develop_preview=False,
            )
            if was_skipped:
                skipped += 1
            elif item is not None:
                added += 1
                if is_raw_file(Path(item["filePath"])):
                    sync_raw_targets.append((Path(item["filePath"]), item["fileHash"], default_rs))
        if st.autoBuildRaw16AfterImport and sync_raw_targets:
            preview_queue.enqueue(sync_raw_targets)

        removed_missing = 0
        if body.removeMissing:
            norm_folder = str(folder).rstrip("\\/").lower()
            missing_ids: list[str] = []
            for it in all_items:
                p = Path(it["filePath"])
                parent_norm = str(p.parent).rstrip("\\/").lower()
                in_scope = (
                    parent_norm == norm_folder
                    or (body.includeSubfolders and parent_norm.startswith(norm_folder + "\\"))
                )
                if in_scope and not p.exists():
                    missing_ids.append(it["id"])
            if missing_ids:
                res_rm = catalog.remove_items(missing_ids, delete_from_disk=False)
                removed_missing = int(res_rm.get("removed", 0))

        return {
            "folderPath": str(folder),
            "added": added,
            "skipped": skipped,
            "removedMissing": removed_missing,
        }

    @app.post("/api/catalog/import/upload")
    async def import_assets_upload(
        background_tasks: BackgroundTasks,
        files: list[UploadFile] = File(...),
        skipDuplicates: bool = Form(default=True),
        presetId: str | None = Form(default=None),
        keywords: str = Form(default=""),
    ) -> dict[str, Any]:
        date_dir = managed_imports_dir / datetime.now().strftime("%Y%m%d")
        date_dir.mkdir(parents=True, exist_ok=True)

        saved_paths: list[Path] = []
        for uf in files:
            orig_name = Path(uf.filename or "upload.jpg").name
            candidate = Path(orig_name)
            if not is_supported_image(candidate):
                continue
            dest = date_dir / orig_name
            if dest.exists():
                dest = date_dir / f"{candidate.stem}_{uuid.uuid4().hex[:6]}{candidate.suffix}"
            with dest.open("wb") as out_f:
                shutil.copyfileobj(uf.file, out_f)
            saved_paths.append(dest)

        st = load_studio_settings(settings_file)
        default_rs = _default_raw_settings_from_studio()
        kw_list = [k.strip() for k in keywords.split(",") if k.strip()]
        state = import_manager.create_job(len(saved_paths))
        background_tasks.add_task(
            import_manager.run_import_job,
            state["jobId"],
            saved_paths,
            skip_duplicates=skipDuplicates,
            preset_id=presetId or None,
            keywords=kw_list,
            default_raw_settings=default_rs,
            auto_build_raw16=bool(st.autoBuildRaw16AfterImport),
        )
        return state

    @app.get("/api/catalog/import/jobs/{job_id}")
    def get_import_job(job_id: str) -> dict[str, Any]:
        if job_id not in import_manager.jobs:
            raise HTTPException(status_code=404, detail="Import job not found")
        return import_manager.jobs[job_id]

    @app.websocket("/ws/imports")
    async def ws_imports(ws: WebSocket) -> None:
        await ws.accept()
        q = import_manager.subscribe()
        try:
            while True:
                msg = await q.get()
                await ws.send_json(msg)
        except WebSocketDisconnect:
            pass
        finally:
            import_manager.unsubscribe(q)

    @app.get("/api/catalogs")
    def list_catalogs() -> dict[str, Any]:
        names = ["Default"]
        for p in sorted(catalogs_dir.glob("*.lumina_catalog.db")):
            stem = p.name.removesuffix(".lumina_catalog.db")
            if stem and stem.lower() != "default":
                names.append(stem)
        return {"activeCatalog": active_catalog_state["name"], "catalogs": names}

    @app.post("/api/catalogs")
    def create_catalog(body: CatalogNameReq) -> dict[str, Any]:
        name, db_path = _resolve_catalog_path(body.name)
        catalog.switch_db(db_path)
        active_catalog_state["name"] = name
        return list_catalogs()

    @app.post("/api/catalogs/switch")
    def switch_catalog(body: CatalogNameReq) -> dict[str, Any]:
        name, db_path = _resolve_catalog_path(body.name)
        if name != "Default" and not db_path.exists():
            raise HTTPException(status_code=404, detail=f"Catalog not found: {name}")
        catalog.switch_db(db_path)
        active_catalog_state["name"] = name
        return list_catalogs()

    @app.get("/api/catalog/folders")
    def list_folders() -> dict[str, Any]:
        return {"folders": catalog.list_folders()}

    @app.get("/api/catalog/items")
    def list_items(
        minRating: int | None = Query(default=None),
        pickFlag: str | None = Query(default=None),
        colorLabel: str | None = Query(default=None),
        keyword: str | None = Query(default=None),
        search: str | None = Query(default=None),
        cameraModel: str | None = Query(default=None),
        maxIso: int | None = Query(default=None),
        collectionId: str | None = Query(default=None),
        folder: str | None = Query(default=None),
        sortBy: str = Query(default="added"),
        sortDir: str = Query(default="desc"),
    ) -> dict[str, Any]:
        items = catalog.query_items(
            min_rating=minRating,
            pick_flag=pickFlag,
            color_label=colorLabel,
            keyword=keyword,
            search=search,
            camera_model=cameraModel,
            max_iso=maxIso,
            collection_id=collectionId,
            folder=folder,
            sort_by=sortBy,
            sort_dir=sortDir,
        )
        return {"items": items}

    @app.post("/api/catalog/items/remove")
    def remove_items(body: RemoveItemsReq) -> dict[str, Any]:
        return catalog.remove_items(body.itemIds, delete_from_disk=body.deleteFromDisk)

    @app.post("/api/catalog/items/delete-rejected")
    def delete_rejected_items(body: DeleteRejectedReq) -> dict[str, Any]:
        return catalog.delete_rejected(delete_from_disk=body.deleteFromDisk)

    @app.patch("/api/catalog/items/{vc_id}/culling")
    def update_culling(vc_id: str, body: CullingUpdate) -> dict[str, Any]:
        try:
            return catalog.update_culling(
                vc_id,
                rating=body.rating,
                color_label=body.colorLabel,
                pick_flag=body.pickFlag,
            )
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.put("/api/catalog/items/{vc_id}/recipe")
    def update_recipe(vc_id: str, recipe: EditRecipe) -> dict[str, Any]:
        try:
            return catalog.update_recipe(vc_id, recipe)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/catalog/items/{vc_id}/virtual-copy")
    def create_vc(vc_id: str, body: VirtualCopyReq) -> dict[str, Any]:
        try:
            return catalog.create_virtual_copy(vc_id, body.copyName)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/catalog/sync-settings")
    def sync_settings(body: SyncReq) -> dict[str, Any]:
        count = catalog.sync_recipe(body.sourceId, body.targetIds)
        return {"synced": count}

    @app.post("/api/catalog/ai-batch-match")
    def ai_batch_match(body: AiBatchMatchReq) -> dict[str, Any]:
        """Phase 25: AI Batch Exposure, White Balance & Skin Tone Match against a graded Anchor photo."""
        try:
            anchor_item = catalog.get_virtual_copy(body.anchorId)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"Anchor item not found: {body.anchorId}") from exc

        anchor_path = Path(anchor_item.get("proxyPath") or anchor_item.get("filePath") or "")
        if not anchor_path.exists():
            anchor_path = Path(anchor_item.get("filePath") or "")
        anchor_rgb = load_analysis_rgb(anchor_path, max_edge=512)
        if anchor_rgb is None:
            raise HTTPException(status_code=400, detail="Could not load Anchor photo pixels for analysis")

        anchor_recipe = EditRecipe.model_validate(anchor_item["recipe"])
        color_stage = ColorToneStage()
        anchor_rendered = color_stage.run(
            anchor_rgb,
            anchor_recipe,
            PipelineContext(metadata={"is_linear_raw": False}),
        )
        anchor_metrics = extract_photo_metrics(np.clip(anchor_rendered, 0.0, 1.0), registry=model_registry)

        strength = max(0.0, min(1.0, float(body.strength)))
        target_items: list[dict[str, Any]] = []
        seen: set[str] = set()
        for tid in body.targetIds:
            if not tid or tid == body.anchorId or tid in seen:
                continue
            seen.add(tid)
            try:
                target_items.append(catalog.get_virtual_copy(tid))
            except KeyError:
                continue

        def _match_one(t_item: dict[str, Any]) -> tuple[str, dict[str, Any], EditRecipe, dict[str, Any]] | None:
            t_path = Path(t_item.get("proxyPath") or t_item.get("filePath") or "")
            if not t_path.exists():
                t_path = Path(t_item.get("filePath") or "")
            t_rgb = load_analysis_rgb(t_path, max_edge=512)
            if t_rgb is None:
                return None
            t_recipe = EditRecipe.model_validate(t_item["recipe"])
            matched_recipe, info = compute_batch_match_recipe(
                anchor_metrics=anchor_metrics,
                target_img=t_rgb,
                anchor_recipe=anchor_recipe,
                target_recipe=t_recipe,
                copy_creative_look=body.copyCreativeLook,
                match_exposure=body.matchExposure,
                match_wb=body.matchWhiteBalance,
                match_skin=body.matchSkinTone,
                strength=strength,
                registry=model_registry,
                color_stage=ColorToneStage(),
            )
            return (t_item["id"], t_item, matched_recipe, info)

        if len(target_items) <= 1:
            computed = [r for r in (_match_one(it) for it in target_items) if r is not None]
        else:
            workers = min(4, max(2, os.cpu_count() or 2), len(target_items))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                computed = [r for r in pool.map(_match_one, target_items) if r is not None]

        summary: list[dict[str, Any]] = []
        for tid, t_item, matched_recipe, info in computed:
            catalog.update_recipe(tid, matched_recipe)
            summary.append(
                {
                    "id": tid,
                    "fileName": t_item.get("fileName") or Path(t_item.get("filePath") or tid).name,
                    "deltaExposure": info["deltaExposure"],
                    "deltaTemp": info["deltaTemp"],
                    "deltaTint": info["deltaTint"],
                    "skinMatched": info["skinMatched"],
                }
            )

        return {
            "matched": len(summary),
            "anchorId": body.anchorId,
            "anchorFaceDetected": bool(anchor_metrics.get("face_detected")),
            "anchorHasSkin": bool(anchor_metrics.get("has_skin")),
            "summary": summary,
        }

    @app.post("/api/catalog/ai-cull")
    def run_ai_cull(body: AiCullReq | None = None) -> dict[str, Any]:
        """Phase 21: Batch AI Smart Culling (Sharpness, Blink Detection, Burst Grouping)."""
        req_body = body or AiCullReq()
        all_items = catalog.query_items()
        if req_body.itemIds:
            wanted = set(req_body.itemIds)
            target_items = [it for it in all_items if it["id"] in wanted]
        else:
            target_items = all_items

        results = analyze_catalog_cull(
            target_items,
            model_registry,
            sharp_threshold=float(req_body.sharpThreshold),
        )
        catalog.save_cull_results(results)

        sharp_cnt = sum(1 for v in results.values() if v["status"] == "sharp")
        soft_cnt = sum(1 for v in results.values() if v["status"] == "soft")
        blink_cnt = sum(1 for v in results.values() if v["status"] == "blink")
        burst_groups = len({v["burstGroup"] for v in results.values() if v["burstGroup"] is not None})
        return {
            "analyzed": len(results),
            "sharp": sharp_cnt,
            "soft": soft_cnt,
            "blink": blink_cnt,
            "burstGroups": burst_groups,
        }

    @app.post("/api/catalog/ai-cull/auto-flag")
    def auto_flag_ai_cull(body: AiCullReq | None = None) -> dict[str, Any]:
        """Non-destructively set pick/reject flags based on AI Smart Culling results."""
        req_body = body or AiCullReq()
        all_items = catalog.query_items()
        if req_body.itemIds:
            wanted = set(req_body.itemIds)
            target_items = [it for it in all_items if it["id"] in wanted]
        else:
            target_items = all_items

        updates: list[tuple[str, str]] = []
        picked = 0
        rejected = 0
        for it in target_items:
            ci = it.get("cullInfo")
            if not ci:
                continue
            status = ci.get("status")
            burst_rank = int(ci.get("burstRank") or 1)
            burst_size = int(ci.get("burstSize") or 1)
            if status in ("soft", "blink"):
                updates.append((it["id"], "reject"))
                rejected += 1
            elif status == "sharp" and (burst_size <= 1 or burst_rank == 1):
                updates.append((it["id"], "pick"))
                picked += 1
            elif burst_size > 1 and burst_rank > 1:
                updates.append((it["id"], "unflagged"))

        catalog.bulk_set_pick_flags(updates)
        return {"updated": len(updates), "picked": picked, "rejected": rejected}

    @app.post("/api/catalog/assets/{asset_id}/keywords")
    def add_keyword(asset_id: str, body: KeywordReq) -> dict[str, Any]:
        kws = catalog.add_keyword(asset_id, body.keyword)
        return {"keywords": kws}

    @app.get("/api/catalog/collections")
    def list_collections() -> dict[str, Any]:
        return {"collections": catalog.list_collections()}

    @app.post("/api/catalog/collections")
    def create_collection(body: CollectionReq) -> dict[str, Any]:
        return catalog.create_collection(body.name, body.isSmart, body.rules)

    @app.post("/api/catalog/collections/{col_id}/items")
    def add_to_collection(col_id: str, body: AddToColReq) -> dict[str, Any]:
        catalog.add_to_collection(col_id, body.itemIds)
        return {"ok": True}

    @app.post("/api/catalog/collections/{col_id}/remove-items")
    def remove_from_collection(col_id: str, body: AddToColReq) -> dict[str, Any]:
        catalog.remove_from_collection(col_id, body.itemIds)
        return {"ok": True}

    @app.delete("/api/catalog/collections/{col_id}")
    def delete_collection(col_id: str) -> dict[str, Any]:
        catalog.delete_collection(col_id)
        return {"ok": True}

    # --- Media Proxy & Thumbnail Serving ---
    @app.get("/api/media/{vc_id}/thumb")
    def get_thumb(vc_id: str) -> FileResponse:
        item = catalog.get_virtual_copy(vc_id)
        edited_thumb = catalog.cache_dir / f"{vc_id}_edited_thumb.jpg"
        if edited_thumb.exists() and edited_thumb.stat().st_size > 0:
            return FileResponse(
                str(edited_thumb),
                media_type="image/jpeg",
                headers={"Cache-Control": "no-cache"},
            )
        p = Path(item["thumbPath"])
        if not p.exists() or p.stat().st_size == 0:
            alt = catalog.cache_dir / f"{item['fileHash']}_thumb.jpg"
            if alt.exists() and alt.stat().st_size > 0:
                p = alt
            else:
                src = Path(item["filePath"])
                if src.exists():
                    _, p, _, _ = ensure_proxy_and_thumbnail(src, catalog.cache_dir, item["fileHash"])
                else:
                    raise HTTPException(status_code=404, detail="Thumbnail cache missing and source file offline")
        return FileResponse(
            str(p),
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400, immutable"},
        )

    @app.post("/api/media/{vc_id}/thumb-preview")
    async def save_edited_thumb_preview(vc_id: str, file: UploadFile = File(...)) -> dict[str, Any]:
        """Persist a compact (~10 KB) WebGL-rendered edited thumbnail for a Virtual Copy."""
        try:
            catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        data = await file.read()
        if not data or len(data) > 512 * 1024:
            raise HTTPException(status_code=400, detail="Invalid thumbnail payload")
        catalog.cache_dir.mkdir(parents=True, exist_ok=True)
        out = catalog.cache_dir / f"{vc_id}_edited_thumb.jpg"
        out.write_bytes(data)
        return {"ok": True, "size": len(data)}

    @app.delete("/api/media/{vc_id}/thumb-preview")
    def clear_edited_thumb_preview(vc_id: str) -> dict[str, Any]:
        """Remove persisted edited thumbnail so Library/Filmstrip reverts to original."""
        out = catalog.cache_dir / f"{vc_id}_edited_thumb.jpg"
        out.unlink(missing_ok=True)
        return {"ok": True}

    @app.get("/api/media/{vc_id}/proxy")
    def get_proxy(vc_id: str) -> FileResponse:
        item = catalog.get_virtual_copy(vc_id)
        p = Path(item["proxyPath"])
        # Phase 31: Transparently upgrade legacy 15MB _proxy16.png to fast ~250KB _proxy8.jpg
        if p.suffix.lower() == ".png":
            fast_jpg = catalog.cache_dir / f"{item['fileHash']}_proxy8.jpg"
            if not fast_jpg.exists() and p.exists():
                try:
                    with Image.open(p) as im:
                        im.convert("RGB").save(fast_jpg, format="JPEG", quality=90, subsampling=0)
                except Exception:
                    pass
            if fast_jpg.exists():
                p = fast_jpg
        if not p.exists() or p.stat().st_size == 0:
            alt = catalog.cache_dir / f"{item['fileHash']}_proxy8.jpg"
            if alt.exists() and alt.stat().st_size > 0:
                p = alt
            else:
                src = Path(item["filePath"])
                if src.exists():
                    p, _, _, _ = ensure_proxy_and_thumbnail(src, catalog.cache_dir, item["fileHash"])
                else:
                    raise HTTPException(status_code=404, detail="Proxy cache missing and source file offline")
        media_type = "image/png" if p.suffix.lower() == ".png" else "image/jpeg"
        return FileResponse(
            str(p),
            media_type=media_type,
            headers={"Cache-Control": "public, max-age=3600"},
        )

    @app.get("/api/media/{vc_id}/proxy16")
    def get_proxy16(
        vc_id: str,
        maxEdge: int = Query(default=2048, ge=256, le=8192),
        profile: str | None = Query(default=None),
        amount: float | None = Query(default=None, ge=0.0, le=1.5),
        format: str = Query(default="rgba16"),
    ) -> Response:
        """Return true 16-bit half-float RGB/RGBA pixel buffer for WebGL2 Develop viewport."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        recipe = EditRecipe.model_validate(item["recipe"])
        if profile:
            recipe.raw.profile = profile
        elif recipe.raw.profile == "standard" and is_raw_file(Path(item["filePath"])):
            # Upgrade legacy catalog RAW items automatically to direct back-of-camera color
            recipe.raw.profile = "camera_match"
        if amount is not None:
            recipe.raw.profileAmount = amount
        channels = 3 if format == "rgb16" else 4
        w, h, raw_bytes, encoding = load_proxy16_rgba_float16(
            Path(item["filePath"]),
            catalog.cache_dir,
            item["fileHash"],
            raw_settings=recipe.raw,
            max_edge=maxEdge,
            channels=channels,
        )
        cam_wb = extract_camera_as_shot_wb(
            Path(item["filePath"]),
            catalog.cache_dir,
            item["fileHash"],
        )
        headers: dict[str, str] = {
            "X-Image-Width": str(w),
            "X-Image-Height": str(h),
            "X-Bit-Depth": "16",
            "X-Channels": str(channels),
            "X-Color-Encoding": encoding,
            "Cache-Control": "no-store",
        }
        if cam_wb is not None:
            headers["X-Camera-Wb-Kelvin"] = str(cam_wb[0])
            headers["X-Camera-Wb-Tint"] = str(cam_wb[1])
        return Response(
            content=raw_bytes,
            media_type="application/octet-stream",
            headers=headers,
        )

    @app.get("/api/media/{vc_id}/tile16")
    def get_tile16(
        vc_id: str,
        x: float = Query(default=0.0, ge=0.0, le=1.0),
        y: float = Query(default=0.0, ge=0.0, le=1.0),
        w: float = Query(default=1.0, gt=0.0, le=1.0),
        h: float = Query(default=1.0, gt=0.0, le=1.0),
        maxEdge: int = Query(default=2048, ge=256, le=4096),
    ) -> Response:
        """Phase 126: Return native 1:1 sensor resolution RGB16F ROI tile for Lightroom-style zero-flicker zoom."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        recipe = EditRecipe.model_validate(item["recipe"])
        tw, th, rx, ry, rw, rh, full_w, full_h, raw_bytes, encoding = load_tile16_rgb_float16(
            Path(item["filePath"]),
            catalog.cache_dir,
            item["fileHash"],
            x=x,
            y=y,
            w=w,
            h=h,
            raw_settings=recipe.raw,
            max_edge=maxEdge,
        )
        headers: dict[str, str] = {
            "X-Image-Width": str(tw),
            "X-Image-Height": str(th),
            "X-Tile-X": f"{rx:.6f}",
            "X-Tile-Y": f"{ry:.6f}",
            "X-Tile-W": f"{rw:.6f}",
            "X-Tile-H": f"{rh:.6f}",
            "X-Full-Width": str(full_w),
            "X-Full-Height": str(full_h),
            "X-Bit-Depth": "16",
            "X-Channels": "3",
            "X-Color-Encoding": encoding,
            "Cache-Control": "no-store",
        }
        return Response(
            content=raw_bytes,
            media_type="application/octet-stream",
            headers=headers,
        )

    @app.get("/api/media/{vc_id}/chunk16")
    def get_chunk16(
        vc_id: str,
        cx: int = Query(default=0, ge=0),
        cy: int = Query(default=0, ge=0),
        size: int | None = Query(default=None, ge=256, le=1024),
    ) -> Response:
        """Phase 127: Lightroom-style Adaptive 1:1 Chunked Tile (512px/768px) with Local Bayer Demosaic + Disk Cache."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        recipe = EditRecipe.model_validate(item["recipe"])
        tw, th, rcx, rcy, eff_size, rx, ry, rw, rh, full_w, full_h, raw_bytes, encoding, source = load_chunk16_rgb_float16(
            Path(item["filePath"]),
            catalog.cache_dir,
            item["fileHash"],
            cx=cx,
            cy=cy,
            chunk_size=size,
            raw_settings=recipe.raw,
        )
        headers: dict[str, str] = {
            "X-Image-Width": str(tw),
            "X-Image-Height": str(th),
            "X-Chunk-X": str(rcx),
            "X-Chunk-Y": str(rcy),
            "X-Chunk-Size": str(eff_size),
            "X-Tile-X": f"{rx:.6f}",
            "X-Tile-Y": f"{ry:.6f}",
            "X-Tile-W": f"{rw:.6f}",
            "X-Tile-H": f"{rh:.6f}",
            "X-Full-Width": str(full_w),
            "X-Full-Height": str(full_h),
            "X-Bit-Depth": "16",
            "X-Channels": "3",
            "X-Color-Encoding": encoding,
            "X-Chunk-Source": source,
            "Cache-Control": "no-store",
        }
        return Response(
            content=raw_bytes,
            media_type="application/octet-stream",
            headers=headers,
        )

    @app.post("/api/media/{vc_id}/warm-1to1")
    def warm_media_1to1(
        vc_id: str,
        maxEdge: int = Query(default=6144, ge=3201, le=8192),
        profile: str | None = Query(default=None),
        amount: float | None = Query(default=None, ge=0.0, le=1.5),
    ) -> dict[str, Any]:
        """Phase 67: Silently pre-warm 1:1 RGB16F buffer in backend RAM (zero HTTP payload until zoom)."""
        if job_manager.has_active_jobs():
            return {"ok": False, "skipped": "export_active"}
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        recipe = EditRecipe.model_validate(item["recipe"])
        if profile:
            recipe.raw.profile = profile
        elif recipe.raw.profile == "standard" and is_raw_file(Path(item["filePath"])):
            recipe.raw.profile = "camera_match"
        if amount is not None:
            recipe.raw.profileAmount = amount
        w, h = warm_full_proxy16(
            Path(item["filePath"]),
            catalog.cache_dir,
            item["fileHash"],
            raw_settings=recipe.raw,
            max_edge=maxEdge,
        )
        return {"ok": True, "width": w, "height": h}

    @app.get("/api/media/{vc_id}/full-preview")
    def get_full_preview(
        vc_id: str,
        maxEdge: int = Query(default=6144, ge=1024, le=8192),
    ) -> Response:
        """Phase 64: Fast 1:1 Full-Resolution JPEG for Lightroom-style Library Loupe zoom focus inspection."""
        import cv2 as _cv2

        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        src_path = Path(item["filePath"])
        if not src_path.exists():
            proxy_p = Path(item["proxyPath"])
            if proxy_p.exists():
                return FileResponse(proxy_p, media_type="image/jpeg")
            raise HTTPException(status_code=404, detail="Source media not found")

        orig_long = max(int(item.get("width") or 0), int(item.get("height") or 0))
        if is_raw_file(src_path):
            # Fast path (~30ms): use camera's full-res embedded JPEG if it meets 1:1 target
            embedded = _extract_embedded_raw_preview(src_path)
            if embedded is not None and max(embedded.shape[:2]) >= min(max(orig_long - 64, 3200), maxEdge):
                img_rgb = embedded
                h, w = img_rgb.shape[:2]
                if max(h, w) > maxEdge:
                    sc = maxEdge / float(max(h, w))
                    img_rgb = _cv2.resize(
                        img_rgb,
                        (max(1, int(round(w * sc))), max(1, int(round(h * sc)))),
                        interpolation=_cv2.INTER_AREA,
                    )
                u8 = (np.clip(img_rgb, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)
            else:
                # Full-res 16-bit RAW decode fallback
                recipe = EditRecipe.model_validate(item["recipe"])
                lin = load_raw_linear_scene(src_path, max_edge=maxEdge, raw_settings=recipe.raw)
                knee = 0.78
                over = np.maximum(lin - knee, 0.0)
                lin = np.where(lin > knee, knee + (1.0 - knee) * (1.0 - np.exp(-over / (1.0 - knee))), lin)
                srgb = np.power(np.clip(lin, 0.0, 1.0), 1.0 / 2.2)
                u8 = (srgb * 255.0 + 0.5).astype(np.uint8)
        else:
            img_f32 = load_image_float32(src_path, max_edge=maxEdge)
            u8 = (np.clip(img_f32, 0.0, 1.0) * 255.0 + 0.5).astype(np.uint8)

        bgr = _cv2.cvtColor(u8, _cv2.COLOR_RGB2BGR)
        ok, enc = _cv2.imencode(".jpg", bgr, [int(_cv2.IMWRITE_JPEG_QUALITY), 93])
        if not ok:
            raise HTTPException(status_code=500, detail="Failed to encode 1:1 preview")
        h, w = u8.shape[:2]
        return Response(
            content=enc.tobytes(),
            media_type="image/jpeg",
            headers={
                "X-Image-Width": str(w),
                "X-Image-Height": str(h),
                "Cache-Control": "public, max-age=3600",
            },
        )

    def _get_cache_stats_payload() -> dict[str, Any]:
        st_cur = load_studio_settings(root_dir / "settings.json")
        return get_proxy_cache_stats(
            catalog.cache_dir,
            active_hashes=catalog.get_active_file_hashes(),
            active_vc_ids=catalog.get_active_vc_ids(),
            default_cache_dir=default_cache_dir,
            disk_limit_gb=st_cur.diskCacheLimitGb,
        )

    @app.get("/api/system/cache")
    def system_cache_stats() -> dict[str, Any]:
        """Return RAM LRU and categorized Disk Proxy cache metrics."""
        return _get_cache_stats_payload()

    @app.post("/api/system/cache/clear")
    def system_cache_clear(body: dict[str, Any] | None = None) -> dict[str, Any]:
        """Clear RAM LRU proxy16 cache and/or selective disk cache scope."""
        payload = body or {}
        clear_disk = bool(payload.get("clearDisk", False))
        scope = payload.get("scope")
        if scope is not None:
            scope = str(scope)
        return clear_proxy_cache(
            catalog.cache_dir,
            clear_disk=clear_disk,
            scope=scope,
            active_hashes=catalog.get_active_file_hashes(),
            active_vc_ids=catalog.get_active_vc_ids(),
            default_cache_dir=default_cache_dir,
        )

    @app.post("/api/system/cache/prune")
    def system_cache_prune(body: dict[str, Any] | None = None) -> dict[str, Any]:
        """Prune stale/orphaned files and oldest LRU 16-bit RAW/AI masks down to disk limit."""
        st_cur = load_studio_settings(root_dir / "settings.json")
        raw_lim = (body or {}).get("limitGb", st_cur.diskCacheLimitGb)
        limit_gb = float(raw_lim) if raw_lim is not None else float(st_cur.diskCacheLimitGb)
        res = prune_disk_cache(
            catalog.cache_dir,
            max_gb=limit_gb,
            active_hashes=catalog.get_active_file_hashes(),
            active_vc_ids=catalog.get_active_vc_ids(),
        )
        stats = _get_cache_stats_payload()
        stats.update(res)
        return stats

    @app.post("/api/system/cache/location")
    def system_cache_location(body: dict[str, Any]) -> dict[str, Any]:
        """Live-switch the active cache directory (move existing files or start fresh) without restart."""
        raw_path = str((body or {}).get("path", "") or "").strip()
        mode = str((body or {}).get("mode", "move") or "move").lower()
        delete_old = bool((body or {}).get("deleteOld", False))
        new_dir = Path(raw_path) if raw_path else default_cache_dir
        old_dir = catalog.cache_dir

        try:
            reloc = relocate_disk_cache(
                old_dir,
                new_dir,
                move_existing=(mode != "fresh"),
                delete_old=delete_old,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        catalog.set_cache_dir(new_dir)
        is_default = False
        try:
            is_default = new_dir.resolve() == default_cache_dir.resolve()
        except Exception:
            is_default = str(new_dir) == str(default_cache_dir)

        merge_and_save_studio_settings(
            root_dir / "settings.json",
            {"customCacheDir": "" if is_default else str(new_dir)},
        )
        resp = _build_settings_response()
        resp["cacheStats"] = _get_cache_stats_payload()
        resp["relocation"] = reloc
        return resp

    @app.post("/api/system/cache/open")
    def system_cache_open() -> dict[str, Any]:
        """Open the active disk cache folder in the OS file explorer."""
        target = catalog.cache_dir
        target.mkdir(parents=True, exist_ok=True)
        try:
            if sys.platform == "win32":
                os.startfile(str(target))  # type: ignore[attr-defined]
            elif sys.platform == "darwin":
                subprocess.Popen(["open", str(target)])
            else:
                subprocess.Popen(["xdg-open", str(target)])
            return {"ok": True, "path": str(target)}
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Failed to open folder: {exc}") from exc

    @app.get("/api/system/gpu")
    def system_gpu_status() -> dict[str, Any]:
        """Phase 28: Return live NVIDIA/DirectML/CPU hardware detection, providers & GPU config."""
        return model_registry.get_gpu_status()

    @app.post("/api/system/gpu/config")
    def system_gpu_config(body: dict[str, Any]) -> dict[str, Any]:
        """Phase 28: Persist GPU backend preference & hot-reload ONNX sessions."""
        return model_registry.update_gpu_config(body or {})

    # --- Phase 32: Studio System Settings, WAL-Safe Catalog Backup & Diagnostics ---
    settings_file = root_dir / "settings.json"
    from app.core.raw_loader import set_default_demosaic_quality
    set_default_demosaic_quality(load_studio_settings(settings_file).rawDemosaicQuality)

    def _build_settings_response() -> dict[str, Any]:
        st = load_studio_settings(settings_file)
        cat_size_mb = 0.0
        try:
            if catalog.db_path.exists():
                cat_size_mb = round(catalog.db_path.stat().st_size / (1024 * 1024), 2)
        except OSError:
            pass
        return {
            "settings": st.model_dump(),
            "paths": {
                "dataDir": str(root_dir),
                "catalogPath": str(catalog.db_path),
                "catalogSizeMb": cat_size_mb,
                "activeCatalog": active_catalog_state["name"],
                "modelsDir": str(model_registry.models_dir),
                "cacheDir": str(catalog.cache_dir),
                "defaultExportDir": st.defaultExportDir or str(root_dir / "exports"),
            },
        }

    @app.get("/api/system/settings")
    def get_system_settings() -> dict[str, Any]:
        return _build_settings_response()

    @app.put("/api/system/settings")
    def put_system_settings(body: dict[str, Any]) -> dict[str, Any]:
        saved_st = merge_and_save_studio_settings(settings_file, body or {})
        set_default_demosaic_quality(saved_st.rawDemosaicQuality)
        set_disk_cache_limit_gb(saved_st.diskCacheLimitGb)
        return _build_settings_response()

    @app.post("/api/system/settings/reset")
    def post_reset_system_settings() -> dict[str, Any]:
        reset_st = reset_studio_settings(settings_file)
        set_default_demosaic_quality(reset_st.rawDemosaicQuality)
        set_disk_cache_limit_gb(reset_st.diskCacheLimitGb)
        return _build_settings_response()

    @app.post("/api/system/catalog/backup")
    def backup_active_catalog() -> dict[str, Any]:
        backups_dir = root_dir / "backups"
        backups_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        safe_cat = re.sub(r"[^A-Za-z0-9_\-]", "_", active_catalog_state["name"]) or "Default"
        dest = backups_dir / f"{safe_cat}_{stamp}.lumina_catalog.db"
        src_conn = sqlite3.connect(str(catalog.db_path))
        dst_conn = sqlite3.connect(str(dest))
        try:
            src_conn.backup(dst_conn)
        finally:
            dst_conn.close()
            src_conn.close()
        size_mb = round(dest.stat().st_size / (1024 * 1024), 3) if dest.exists() else 0.0
        return {"ok": True, "backupPath": str(dest), "sizeMb": size_mb}

    @app.get("/api/system/diagnostics")
    def get_system_diagnostics() -> dict[str, Any]:
        try:
            import onnxruntime as _ort
            ort_ver = getattr(_ort, "__version__", "unknown")
        except Exception:
            ort_ver = "not installed"
        gpu = model_registry.get_gpu_status()
        cache = get_proxy_cache_stats(catalog.cache_dir)
        return {
            "appVersion": f"v{APP_VERSION}",
            "os": f"{platform.system()} {platform.release()} ({platform.machine()})",
            "pythonVersion": platform.python_version(),
            "cpuCores": os.cpu_count() or 1,
            "onnxRuntimeVersion": ort_ver,
            "accelerator": gpu["accelerator"],
            "availableProviders": gpu["availableProviders"],
            "gpus": gpu["gpus"],
            "catalogItems": len(catalog.query_items()),
            "activeCatalog": active_catalog_state["name"],
            "cache": cache,
        }

    # --- Phase 59: Auto-Update Checker & In-App Installer ---

    @app.get("/api/updater/check")
    def api_updater_check() -> dict[str, Any]:
        return check_for_updates(current_version=APP_VERSION)

    @app.post("/api/updater/download")
    def api_updater_download(req: UpdateDownloadRequest) -> dict[str, Any]:
        try:
            return update_downloader.start_download(req.url, req.filename)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/updater/download/status")
    def api_updater_download_status() -> dict[str, Any]:
        return update_downloader.get_status()

    @app.post("/api/updater/download/cancel")
    def api_updater_download_cancel() -> dict[str, Any]:
        return update_downloader.cancel()

    @app.post("/api/updater/install")
    def api_updater_install() -> dict[str, Any]:
        try:
            return update_downloader.launch_installer()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/media/{vc_id}/camera-lcd")
    def get_camera_lcd(vc_id: str) -> Response:
        """Return the camera's own orientation-aligned embedded JPEG preview for 1:1 LCD comparison."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        src_path = Path(item["filePath"])
        if is_raw_file(src_path):
            embedded = _extract_embedded_raw_preview(src_path)
            if embedded is not None:
                ref_proxy = load_image_float32(Path(item["proxyPath"]), max_edge=256)
                aligned = align_embedded_to_raw(ref_proxy, embedded)
                u8 = np.clip(aligned * 255.0, 0, 255).astype(np.uint8)
                buf = io.BytesIO()
                Image.fromarray(u8, mode="RGB").save(buf, format="JPEG", quality=95, subsampling=0)
                return Response(content=buf.getvalue(), media_type="image/jpeg")
        return FileResponse(item["proxyPath"])

    @app.post("/api/catalog/refresh-camera-thumbs")
    def refresh_camera_thumbs() -> dict[str, Any]:
        """Regenerate Library thumbnails from aligned embedded camera JPEGs for all RAW items."""
        import cv2 as _cv2

        items = catalog.query_items()
        seen_hashes: set[str] = set()
        updated = 0
        for it in items:
            fh = it["fileHash"]
            if fh in seen_hashes:
                continue
            seen_hashes.add(fh)
            src_path = Path(it["filePath"])
            if not is_raw_file(src_path) or not src_path.exists():
                continue
            embedded = _extract_embedded_raw_preview(src_path)
            if embedded is None:
                continue
            ref_proxy = load_image_float32(Path(it["thumbPath"]), max_edge=128)
            aligned = align_embedded_to_raw(ref_proxy, embedded)
            ah, aw = aligned.shape[:2]
            proxy_p = Path(it["proxyPath"])
            proxy_img = aligned
            if max(ah, aw) > 2048:
                ps = 2048.0 / float(max(ah, aw))
                proxy_img = _cv2.resize(
                    aligned,
                    (max(1, int(round(aw * ps))), max(1, int(round(ah * ps)))),
                    interpolation=_cv2.INTER_AREA,
                )
            u8_proxy = np.clip(proxy_img * 255.0, 0, 255).astype(np.uint8)
            Image.fromarray(u8_proxy, mode="RGB").save(proxy_p, format="JPEG", quality=88)

            thumb_img = aligned
            if max(ah, aw) > 320:
                scale = 320.0 / float(max(ah, aw))
                thumb_img = _cv2.resize(
                    aligned,
                    (max(1, int(round(aw * scale))), max(1, int(round(ah * scale)))),
                    interpolation=_cv2.INTER_AREA,
                )
            u8 = np.clip(thumb_img * 255.0, 0, 255).astype(np.uint8)
            Image.fromarray(u8, mode="RGB").save(Path(it["thumbPath"]), format="JPEG", quality=88, subsampling=0)
            updated += 1
        return {"updated": updated}

    @app.get("/api/develop/{vc_id}/people")
    def get_detected_people(vc_id: str) -> dict[str, Any]:
        """Detect people (YuNet face boxes sorted left-to-right) for Auto Multi-Person Mask Picker."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        img = load_image_float32(Path(item["proxyPath"]), max_edge=1024)
        people = detect_people_info(model_registry, img)
        return {"people": people, "count": len(people)}

    @app.get("/api/develop/{vc_id}/ai-mask")
    def get_ai_mask(
        vc_id: str,
        kind: str = Query(
            default="subject",
            pattern="^(subject|background|sky|skin|face_skin|eyes|eyebrows|lips|teeth|hair|clothing|depth)$",
        ),
        person: int = Query(default=-1, ge=-1, le=15),
    ) -> Response:
        """
        Phase 87 Single-Pass AI Mask Engine:
        Generates & caches crisp 1024px Guided-Filter AI mattes (`_aimask_v3_`).
        Computing any portrait mask populates all 10 sibling portrait mattes in ONE pass (<15ms for 2nd/3rd masks).
        """
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        person_tag = f"p{person}" if person >= 0 else "all"
        cache_path = catalog.cache_dir / f"{item['fileHash']}_aimask_v3_{kind}_{person_tag}.png"
        if cache_path.exists():
            return FileResponse(str(cache_path), media_type="image/png")

        img = load_image_float32(Path(item["proxyPath"]), max_edge=1024)
        dummy_recipe = EditRecipe()
        ctx = PipelineContext(
            image_hash=item["fileHash"],
            metadata={"src_path": item["filePath"]},
        )
        h, w = img.shape[:2]

        if kind == "sky":
            dummy_recipe.retouch.enabled = True
            dummy_recipe.retouch.backdropClean = 0.5
            stage_registry._stages["face_parse"].run(img, dummy_recipe, ctx)
            dummy_recipe.skyReplace.enabled = True
            dummy_recipe.skyReplace.opacity = 0.0
            stage_registry._stages["sky_replace"].run(img, dummy_recipe, ctx)
            matte = ctx.masks.get("sky")
        elif kind == "depth":
            dummy_recipe.retouch.enabled = True
            dummy_recipe.retouch.backdropClean = 0.5
            stage_registry._stages["face_parse"].run(img, dummy_recipe, ctx)
            lb_stage = stage_registry._stages.get("lens_blur")
            if lb_stage is not None and hasattr(lb_stage, "_estimate_depth_map"):
                matte = lb_stage._estimate_depth_map(img, ctx)
            else:
                matte = ctx.masks.get("depth")
        else:
            # Single-pass full portrait bundle: compute face + subject + clothing once and cache all siblings!
            dummy_recipe.retouch.enabled = True
            dummy_recipe.retouch.backdropClean = 0.5
            dummy_recipe.retouch.clothingDeWrinkle = 0.5
            stage_registry._stages["face_parse"].run(img, dummy_recipe, ctx)

            person_gate: np.ndarray | None = None
            if person >= 0:
                boxes = _detect_faces_yunet(model_registry, img, ctx=ctx)
                if len(boxes) > 1 and person < len(boxes):
                    person_gate = build_person_spatial_mask(h, w, boxes, person)

            subj = ctx.masks.get("subject")
            if subj is None and "backdrop" in ctx.masks:
                subj = np.clip(1.0 - ctx.masks["backdrop"], 0.0, 1.0)
            if subj is None:
                subj = np.zeros((h, w), dtype=np.float32)

            bundle: dict[str, np.ndarray | None] = {
                "subject": subj,
                "background": np.clip(1.0 - subj, 0.0, 1.0),
                "skin": ctx.masks.get("skin"),
                "face_skin": ctx.masks.get("face_skin") if ctx.masks.get("face_skin") is not None else ctx.masks.get("skin"),
                "eyes": ctx.masks.get("eyes"),
                "eyebrows": ctx.masks.get("brows"),
                "lips": ctx.masks.get("lips"),
                "teeth": ctx.masks.get("teeth"),
                "hair": ctx.masks.get("hair"),
                "clothing": ctx.masks.get("clothing"),
            }

            # Save all sibling portrait mattes to disk cache in one shot so 2nd/3rd masks load in <15ms
            for b_kind, b_matte in bundle.items():
                if b_matte is None:
                    continue
                m_out = b_matte
                if person_gate is not None and b_kind != "background":
                    m_out = np.clip(b_matte * person_gate, 0.0, 1.0)
                elif person_gate is not None and b_kind == "background":
                    m_out = np.clip(1.0 - subj * person_gate, 0.0, 1.0)
                b_path = catalog.cache_dir / f"{item['fileHash']}_aimask_v3_{b_kind}_{person_tag}.png"
                if not b_path.exists():
                    Image.fromarray(np.clip(m_out * 255.0, 0, 255).astype(np.uint8), mode="L").save(
                        b_path, format="PNG"
                    )

            matte = bundle.get(kind)
            if matte is not None and person_gate is not None:
                if kind == "background":
                    matte = np.clip(1.0 - subj * person_gate, 0.0, 1.0)
                else:
                    matte = np.clip(matte * person_gate, 0.0, 1.0)

        if matte is None:
            matte = np.zeros((h, w), dtype=np.float32)

        if not cache_path.exists():
            u8 = np.clip(matte * 255.0, 0, 255).astype(np.uint8)
            Image.fromarray(u8, mode="L").save(cache_path, format="PNG")
        return FileResponse(str(cache_path), media_type="image/png")

    @app.post("/api/develop/{vc_id}/object-mask")
    def generate_object_mask(
        vc_id: str,
        body: dict[str, float],
    ) -> Response:
        """Phase 71: Lightroom-style Object Select (GrabCut + edge refinement) from normalized box {x,y,w,h}."""
        from app.pipeline.local_masks import segment_object_grabcut

        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        bx = float(np.clip(body.get("x", 0.0), 0.0, 1.0))
        by = float(np.clip(body.get("y", 0.0), 0.0, 1.0))
        bw = float(np.clip(body.get("w", 0.0), 0.0, 1.0))
        bh = float(np.clip(body.get("h", 0.0), 0.0, 1.0))
        box_key = f"{int(round(bx * 1000))}_{int(round(by * 1000))}_{int(round(bw * 1000))}_{int(round(bh * 1000))}"
        cache_path = catalog.cache_dir / f"{item['fileHash']}_objmask_{box_key}.png"
        if cache_path.exists():
            return FileResponse(str(cache_path), media_type="image/png")

        img = load_image_float32(Path(item["proxyPath"]), max_edge=1024)
        matte = segment_object_grabcut(img, (bx, by, bw, bh))
        u8 = np.clip(matte * 255.0, 0, 255).astype(np.uint8)
        Image.fromarray(u8, mode="L").save(cache_path, format="PNG")
        return FileResponse(str(cache_path), media_type="image/png")

    @app.get("/api/develop/{vc_id}/profile-params")
    def get_develop_profile_params(
        vc_id: str,
        profile: str = Query(default="camera_match"),
    ) -> dict[str, Any]:
        """Return unified GPU/CPU Camera Profile matrix, tone params, and 256x3 RGB LUT for 100% WYSIWYG parity."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        src_path = Path(item["filePath"])
        return get_camera_profile_params(
            profile,
            src_path=src_path,
            cache_dir=catalog.cache_dir,
            file_hash=item["fileHash"],
            camera_model=item.get("cameraModel"),
        )

    @app.post("/api/develop/{vc_id}/redecode-raw")
    def redecode_raw(vc_id: str, raw_settings: RawSettings) -> dict[str, Any]:
        """Re-decode source RAW file with updated Highlight Reconstruction / CA / Hot-Pixel settings (Single-Pass)."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        src_path = Path(item["filePath"])
        st = load_studio_settings(settings_file)
        if is_raw_file(src_path):
            ensure_develop_preview_16bit(
                src_path,
                catalog.cache_dir,
                item["fileHash"],
                raw_settings=raw_settings,
                max_edge=int(st.rawPreviewMaxEdge),
                force_redecode=True,
                precompute_camera_match=True,
                also_write_proxy8=True,
            )
            proxy_path = catalog.cache_dir / f"{item['fileHash']}_proxy8.jpg"
            w = int(item.get("width") or 0)
            h = int(item.get("height") or 0)
        else:
            proxy_path, _, w, h = ensure_proxy_and_thumbnail(
                src_path,
                catalog.cache_dir,
                item["fileHash"],
                raw_settings=raw_settings,
                force_redecode=True,
            )
        invalidate_print_graded_cache(vc_id)
        return {"ok": True, "proxyPath": str(proxy_path), "width": w, "height": h}

    @app.post("/api/develop/batch-redecode-raw")
    def batch_redecode_raw(body: BatchRedecodeRawReq) -> dict[str, Any]:
        """Enqueue selected RAW photos into the background 16-bit Linear RAW + Camera Match queue."""
        targets: list[tuple[Path, str, RawSettings | None, bool]] = []
        for vc_id in body.itemIds:
            try:
                item = catalog.get_virtual_copy(vc_id)
            except KeyError:
                continue
            src_path = Path(item["filePath"])
            if not is_raw_file(src_path) or not src_path.exists():
                continue
            recipe_obj = EditRecipe.model_validate(item["recipe"])
            if body.rawSettings is not None:
                merged_raw = recipe_obj.raw.model_copy(
                    update={
                        "highlightMode": body.rawSettings.highlightMode,
                        "chromaticAberration": body.rawSettings.chromaticAberration,
                        "hotPixelClean": body.rawSettings.hotPixelClean,
                    }
                )
                if body.updateRecipe:
                    updated_recipe = recipe_obj.model_copy(update={"raw": merged_raw})
                    catalog.update_recipe(vc_id, updated_recipe)
                effective_rs = merged_raw
            else:
                effective_rs = recipe_obj.raw
            targets.append((src_path, item["fileHash"], effective_rs, True))

        queued = preview_queue.enqueue(targets, force_redecode=True) if targets else 0
        return {"queued": queued, "status": preview_queue.get_status()}

    @app.post("/api/develop/{vc_id}/render-ai")
    def render_ai_preview(vc_id: str, body: RenderPreviewReq) -> Response:
        """
        Run local AI Retouch, Face Reshape, Backdrop Cleaner & Color Transfer.
        Supports outputFormat='float16' to return true 16-bit Linear RGBA16F for RAW files
        so Develop stays in full RAW 16-BIT Linear mode even while AI is active!
        """
        import cv2 as _cv2

        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        src_path = Path(item["filePath"])
        is_raw = is_raw_file(src_path)
        st = load_studio_settings(settings_file)
        ctx = PipelineContext(
            image_hash=item["fileHash"],
            metadata={
                "show_mask_overlay": body.showMaskOverlay,
                "src_path": str(src_path),
                "auto_raw_capture_sharpening": st.autoRawCaptureSharpening,
            },
        )

        if body.outputFormat == "float16" and is_raw:
            # Phase 134: When requesting >2048px (e.g. 4096px 1:1 Heal/AI zoom), pull directly from
            # _FULL16_RAM_CACHE via load_proxy16_rgba_float16 (~2ms RAM hit, zero 2s RAW re-decode!).
            if body.maxEdge > 2048:
                pw, ph, raw_f16_bytes, _enc = load_proxy16_rgba_float16(
                    src_path,
                    catalog.cache_dir,
                    item["fileHash"],
                    max_edge=int(body.maxEdge),
                    raw_settings=body.recipe.raw,
                    channels=3,
                )
                lin_in = np.frombuffer(raw_f16_bytes, dtype=np.float16).reshape(ph, pw, 3).astype(np.float32)
            else:
                lin_cache = linear16_cache_path(catalog.cache_dir, item["fileHash"], 2048)
                if lin_cache.exists():
                    lin_in = np.load(lin_cache).astype(np.float32)
                else:
                    from app.core.raw_loader import load_raw_linear_scene

                    lin_in = load_raw_linear_scene(src_path, max_edge=body.maxEdge, raw_settings=body.recipe.raw)
                    np.save(lin_cache, lin_in.astype(np.float16))

                h, w = lin_in.shape[:2]
                if max(h, w) > body.maxEdge:
                    scale = body.maxEdge / float(max(h, w))
                    interp = _cv2.INTER_LANCZOS4 if scale >= 0.45 else _cv2.INTER_AREA
                    lin_in = _cv2.resize(
                        lin_in,
                        (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
                        interpolation=interp,
                    )

            # Separate unclipped highlight headroom (> 1.0 linear) so ONNX sees perceptual sRGB [0..1]
            # while RAW highlight detail above 1.0 stays 100% preserved!
            if body.recipe.healSpots:
                ctx_lin = PipelineContext(image_hash=item["fileHash"], metadata={"is_linear_raw": True})
                lin_in = stage_registry._stages["spot_heal"].run(lin_in, body.recipe, ctx_lin)

            # Phase 134: Zero-Overhead Linear Fast-Path for Heal-Only edits —
            # skips pow(1/2.2) -> 10 no-op AI stages -> pow(2.2) on 4096px (~350ms faster, bit-exact pixels!)
            rec_b = body.recipe
            has_heavy_ai = bool(
                body.showMaskOverlay
                or rec_b.retouch.enabled
                or rec_b.faceReshape.enabled
                or rec_b.bodyReshape.enabled
                or rec_b.backdropReplace.enabled
                or rec_b.skyReplace.enabled
                or rec_b.relighting.enabled
                or rec_b.lensBlur.enabled
                or rec_b.colorTransfer.enabled
                or getattr(rec_b, "makeup", None) and rec_b.makeup.enabled
                or getattr(rec_b, "aiDenoise", None) and rec_b.aiDenoise.enabled
            )
            if not has_heavy_ai:
                oh, ow = lin_in.shape[:2]
                rgba = np.ones((oh, ow, 4), dtype=np.float16)
                rgba[..., :3] = np.clip(lin_in, 0.0, 65000.0).astype(np.float16)
                return Response(
                    content=rgba.tobytes(),
                    media_type="application/octet-stream",
                    headers={
                        "X-Image-Width": str(ow),
                        "X-Image-Height": str(oh),
                        "X-Bit-Depth": "16",
                        "X-Color-Encoding": "linear",
                        "X-AI-Engine": "SpotHeal 16-bit Linear",
                    },
                )

            excess = np.maximum(lin_in - 1.0, 0.0)
            srgb_in = np.power(np.clip(lin_in, 0.0, 1.0), 1.0 / 2.2)

            ai_res = ai_orchestrator.run_ai_stages(
                srgb_in,
                body.recipe,
                ctx,
                excess=excess,
                enable_cache=True,
            )
            out_srgb = ai_res.out_srgb
            excess_out = ai_res.excess if ai_res.excess is not None else excess

            if body.showMaskOverlay and ctx.masks:
                out_srgb = render_mask_overlay(out_srgb, ctx.masks)

            lin_out = np.power(np.clip(out_srgb, 0.0, 1.0), 2.2) + excess_out
            oh, ow = lin_out.shape[:2]
            rgba = np.ones((oh, ow, 4), dtype=np.float16)
            rgba[..., :3] = np.clip(lin_out, 0.0, 65000.0).astype(np.float16)
            return Response(
                content=rgba.tobytes(),
                media_type="application/octet-stream",
                headers={
                    "X-Image-Width": str(ow),
                    "X-Image-Height": str(oh),
                    "X-Bit-Depth": "16",
                    "X-Color-Encoding": "linear",
                    "X-AI-Engine": ai_res.engine_label,
                    "X-AI-Timing-Ms": str(int(round(ai_res.total_ms))),
                    "X-AI-Cache-Hits": str(ai_res.cache_hits),
                    "X-AI-Stage-Trace": ai_res.stage_trace,
                },
            )

        load_src = src_path if src_path.exists() else Path(item["proxyPath"])
        img = load_image_float32(load_src, max_edge=body.maxEdge)
        ai_res_jpg = None
        if body.includeColor:
            out = stage_registry.run_all(img, body.recipe, ctx)
        else:
            out = stage_registry._stages["spot_heal"].run(img, body.recipe, ctx)
            ai_res_jpg = ai_orchestrator.run_ai_stages(
                out,
                body.recipe,
                ctx,
                excess=None,
                enable_cache=True,
            )
            out = ai_res_jpg.out_srgb

        if body.showMaskOverlay and ctx.masks:
            out = render_mask_overlay(out, ctx.masks)

        u8 = np.clip(out * 255.0, 0, 255).astype(np.uint8)
        buf = io.BytesIO()
        Image.fromarray(u8, mode="RGB").save(buf, format="JPEG", quality=95, subsampling=0)
        ai_eng_jpg = (
            ai_res_jpg.engine_label
            if ai_res_jpg is not None
            else str(ctx.metadata.get("face_parse_engine", "Idle"))
        )
        jpg_headers = {"X-AI-Engine": ai_eng_jpg}
        if ai_res_jpg is not None:
            jpg_headers["X-AI-Timing-Ms"] = str(int(round(ai_res_jpg.total_ms)))
            jpg_headers["X-AI-Cache-Hits"] = str(ai_res_jpg.cache_hits)
            jpg_headers["X-AI-Stage-Trace"] = ai_res_jpg.stage_trace
        return Response(
            content=buf.getvalue(),
            media_type="image/jpeg",
            headers=jpg_headers,
        )

    @app.post("/api/develop/color-transfer/reference")
    async def upload_color_reference(
        file: UploadFile = File(...),
        category: str = Form("custom"),
        name: str | None = Form(None),
    ) -> dict[str, Any]:
        """Upload a reference photo into the Managed Color Reference Library."""
        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Empty file")
        return ref_library.add_bytes(
            raw_bytes,
            orig_name=file.filename or "reference.jpg",
            category=category,
            name=name,
        )

    @app.get("/api/develop/references")
    def list_color_references() -> dict[str, Any]:
        """List all saved Color Transfer reference photos with 5-color dominant palettes."""
        return {"references": ref_library.list_items()}

    @app.post("/api/develop/references/from-item")
    def save_item_as_color_reference(body: dict[str, Any]) -> dict[str, Any]:
        """Render the active edited catalog item (1024px WYSIWYG) and save it into the Ref Library."""
        item_id = str(body.get("itemId") or "").strip()
        if not item_id:
            raise HTTPException(status_code=400, detail="itemId is required")
        item = catalog.get_item(item_id)
        if not item:
            raise HTTPException(status_code=404, detail="Catalog item not found")
        pil_img = render_graded_pil(
            item,
            max_edge=1024,
            use_proxy=True,
            cache_dir=catalog.cache_dir,
            stage_registry=stage_registry,
        )
        buf = io.BytesIO()
        pil_img.convert("RGB").save(buf, format="JPEG", quality=92)
        default_name = Path(item.get("fileName") or "photo").stem
        custom_name = str(body.get("name") or "").strip() or f"{default_name} (Ref)"
        cat = str(body.get("category") or "custom")
        return ref_library.add_bytes(
            buf.getvalue(),
            orig_name=f"{default_name}_ref.jpg",
            category=cat,
            name=custom_name,
        )

    @app.patch("/api/develop/references/{filename}")
    def update_color_reference(filename: str, body: dict[str, Any]) -> dict[str, Any]:
        """Update display name, category, or favorite flag of a saved Color Reference."""
        updated = ref_library.update_item(
            filename,
            name=body.get("name") if "name" in body else None,
            category=body.get("category") if "category" in body else None,
            favorite=body.get("favorite") if "favorite" in body else None,
        )
        if updated is None:
            raise HTTPException(status_code=404, detail="Reference not found")
        return updated

    @app.get("/api/develop/references/{filename}/image")
    def get_color_reference_image(filename: str) -> FileResponse:
        """Serve a saved Color Reference image with safe path validation."""
        target = ref_library.resolve_image_path(filename)
        if target is None:
            raise HTTPException(status_code=404, detail="Reference image not found")
        return FileResponse(str(target), headers={"Cache-Control": "public, max-age=3600"})

    @app.delete("/api/develop/references/{filename}")
    def delete_color_reference(filename: str) -> dict[str, Any]:
        """Delete a saved Color Reference image and metadata entry."""
        if not ref_library.delete_item(filename):
            raise HTTPException(status_code=404, detail="Reference not found")
        return {"deleted": filename}

    @app.post("/api/develop/backdrop/upload")
    async def upload_backdrop_image(file: UploadFile = File(...)) -> dict[str, Any]:
        """Upload a custom studio backdrop image for AI Backdrop Replacement."""
        orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "backdrop.jpg").name)
        dest = backdrops_dir / f"{uuid.uuid4().hex[:8]}_{orig_name}"
        with dest.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        return {"path": str(dest.resolve()), "filename": orig_name}

    @app.post("/api/develop/sky/upload")
    async def upload_sky_image(file: UploadFile = File(...)) -> dict[str, Any]:
        """Upload a custom sky photo for AI Sky Replacement."""
        orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "sky.jpg").name)
        dest = skies_dir / f"{uuid.uuid4().hex[:8]}_{orig_name}"
        with dest.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        return {"path": str(dest.resolve()), "filename": dest.name, "name": Path(orig_name).stem}

    @app.get("/api/develop/skies")
    def list_custom_skies() -> dict[str, Any]:
        """List all saved custom sky photos in the Managed Sky Library."""
        exts = {".jpg", ".jpeg", ".png", ".webp"}
        items: list[dict[str, Any]] = []
        for p in sorted(skies_dir.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True):
            if p.is_file() and p.suffix.lower() in exts:
                display = p.stem.split("_", 1)[1] if "_" in p.stem and len(p.stem.split("_", 1)[0]) == 8 else p.stem
                items.append({"filename": p.name, "name": display, "path": str(p.resolve())})
        return {"skies": items}

    @app.get("/api/develop/skies/{filename}")
    def get_custom_sky_image(filename: str) -> FileResponse:
        safe = Path(filename).name
        p = skies_dir / safe
        if not p.exists():
            raise HTTPException(status_code=404, detail="Sky image not found")
        return FileResponse(str(p))

    @app.delete("/api/develop/skies/{filename}")
    def delete_custom_sky_image(filename: str) -> dict[str, Any]:
        safe = Path(filename).name
        p = skies_dir / safe
        if not p.exists():
            raise HTTPException(status_code=404, detail="Sky image not found")
        p.unlink()
        return {"ok": True, "filename": safe}

    @app.get("/api/develop/{vc_id}/profiles")
    def get_camera_profiles(vc_id: str) -> dict[str, Any]:
        """List Camera Match, Brand Matching, discovered Adobe .dcp, and Lumina profiles for this photo."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return list_profiles_for_camera(item.get("cameraModel"))

    @app.post("/api/profiles/import-dcp")
    async def import_dcp_profile(file: UploadFile = File(...)) -> dict[str, Any]:
        """Import a custom Adobe .dcp or ICC/ICM (.icc/.icm) camera profile into the user profiles directory."""
        orig_name = Path(file.filename or "custom.dcp").name
        ext = Path(orig_name).suffix.lower()
        if ext not in {".dcp", ".icc", ".icm"}:
            raise HTTPException(status_code=400, detail="Unsupported profile format. Use .dcp, .icc, or .icm")
        dest = get_user_profiles_dir() / orig_name
        with dest.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        scan_dcp_profiles.cache_clear()
        scan_icc_profiles.cache_clear()
        if ext in {".icc", ".icm"}:
            return {
                "id": f"icc:{dest.resolve()}",
                "name": dest.stem.replace("_", " ").strip() or dest.stem,
                "group": "ICC / Capture One Profiles",
                "path": str(dest.resolve()),
            }
        meta = parse_dcp_metadata(dest)
        meta["id"] = f"dcp:{dest.resolve()}"
        meta["group"] = "Adobe DCP Profiles"
        return meta

    # --- Hybrid Lens Profile Corrections (Built-in + Adobe .lcp) ---
    @app.get("/api/develop/{vc_id}/lens-profiles")
    def get_lens_profiles(vc_id: str) -> dict[str, Any]:
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return list_lens_profiles_for_photo(item.get("lensModel"), item.get("cameraModel"))

    @app.get("/api/develop/{vc_id}/lens-profile-params")
    def get_lens_profile_params(vc_id: str, profileId: str = Query(default="auto")) -> dict[str, Any]:
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return resolve_lens_correction_params(
            profileId,
            lens_model=item.get("lensModel"),
            camera_model=item.get("cameraModel"),
            focal_length=item.get("focalLength"),
            aperture=item.get("aperture"),
        )

    @app.post("/api/lens-profiles/import-lcp")
    async def import_lcp_profile(file: UploadFile = File(...)) -> dict[str, Any]:
        orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "custom.lcp").name)
        if not orig_name.lower().endswith(".lcp"):
            raise HTTPException(status_code=400, detail="File must have .lcp extension")
        dest = get_user_lens_profiles_dir() / orig_name
        with dest.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        try:
            parsed = parse_lcp_file(dest)
        except Exception as exc:
            dest.unlink(missing_ok=True)
            raise HTTPException(status_code=400, detail=f"Invalid .lcp file: {exc}") from exc
        clear_lens_profile_caches()
        return {
            "id": parsed["id"],
            "name": parsed["name"],
            "make": parsed["make"],
            "source": "lcp",
        }

    @app.post("/api/lens-profiles/import")
    async def import_lens_profile_files(files: list[UploadFile] = File(...)) -> dict[str, Any]:
        """Import one or more Adobe .lcp or Lensfun .xml lens correction profile files."""
        imported: list[dict[str, Any]] = []
        skipped: list[dict[str, str]] = []
        base_dir = get_user_lens_profiles_dir()

        for file in files:
            orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "custom.lcp").name)
            low = orig_name.lower()
            if not (low.endswith(".lcp") or low.endswith(".xml")):
                skipped.append({"file": orig_name, "reason": "Must be .lcp or .xml"})
                continue
            dest = base_dir / orig_name
            with dest.open("wb") as out_f:
                shutil.copyfileobj(file.file, out_f)
            try:
                if low.endswith(".lcp"):
                    parsed = parse_lcp_file(dest)
                    imported.append(
                        {"id": parsed["id"], "name": parsed["name"], "make": parsed["make"], "source": "lcp"}
                    )
                else:
                    lf_items = parse_lensfun_xml(dest)
                    if not lf_items:
                        raise ValueError("No valid <lens> calibration entries found in XML")
                    for it in lf_items:
                        imported.append(
                            {"id": it["id"], "name": it["name"], "make": it["make"], "source": "lensfun"}
                        )
            except Exception as exc:
                dest.unlink(missing_ok=True)
                skipped.append({"file": orig_name, "reason": str(exc)})

        clear_lens_profile_caches()
        return {"imported": imported, "skipped": skipped, "count": len(imported)}

    @app.post("/api/lens-profiles/sync-lensfun")
    async def sync_lensfun_profiles_route() -> dict[str, Any]:
        """Download official open-source Lensfun XML database packs offline into user lens_profiles dir."""
        return await asyncio.to_thread(sync_lensfun_database)

    # --- Develop Per-Photo Snapshots ---
    @app.get("/api/develop/{vc_id}/snapshots")
    def list_snapshots(vc_id: str) -> dict[str, Any]:
        return {"snapshots": catalog.list_snapshots(vc_id)}

    @app.post("/api/develop/{vc_id}/snapshots")
    def create_snapshot(vc_id: str, body: SavePresetReq) -> dict[str, Any]:
        return catalog.create_snapshot(vc_id, body.name, body.recipe)

    @app.delete("/api/develop/snapshots/{snap_id}")
    def delete_snapshot(snap_id: str) -> dict[str, Any]:
        if not catalog.delete_snapshot(snap_id):
            raise HTTPException(status_code=404, detail="Snapshot not found")
        return {"ok": True, "id": snap_id}

    # --- Presets, .xmp & .cube LUT Interop ---
    @app.get("/api/presets")
    def list_presets() -> dict[str, Any]:
        builtin = get_builtin_film_presets()
        user_presets = catalog.list_presets()
        return {"presets": builtin + user_presets}

    @app.post("/api/presets")
    def save_preset(body: SavePresetReq) -> dict[str, Any]:
        return catalog.save_preset(body.name, body.recipe, body.category)

    @app.post("/api/presets/import-xmp")
    def import_xmp(body: ImportXmpReq) -> dict[str, Any]:
        p = Path(body.path)
        if not p.exists():
            raise HTTPException(status_code=404, detail="XMP file not found")
        text = p.read_text(encoding="utf-8", errors="ignore")
        if p.suffix.lower() == ".lrtemplate":
            parsed_name, parsed_group, recipe = parse_lrtemplate_preset(text, fallback_name=p.stem)
        else:
            parsed_name, parsed_group, recipe = parse_xmp_preset_with_meta(text, fallback_name=p.stem)
        preset_name = body.name or parsed_name
        return catalog.save_preset(preset_name, recipe, category=parsed_group)

    @app.post("/api/presets/import-files")
    async def import_preset_files(files: list[UploadFile] = File(...)) -> dict[str, Any]:
        """Import one or many Lightroom .xmp, .lrtemplate, or .zip preset pack files."""
        imported: list[dict[str, Any]] = []
        skipped: list[dict[str, str]] = []

        def _ingest_text(filename: str, text: str, default_group: str) -> None:
            p = Path(filename)
            ext = p.suffix.lower()
            try:
                if ext == ".xmp":
                    pname, pgroup, rec = parse_xmp_preset_with_meta(
                        text, fallback_name=p.stem, fallback_group=default_group
                    )
                elif ext == ".lrtemplate":
                    pname, pgroup, rec = parse_lrtemplate_preset(
                        text, fallback_name=p.stem, fallback_group=default_group
                    )
                else:
                    skipped.append({"file": filename, "reason": "Unsupported extension"})
                    return
                saved = catalog.save_preset(pname, rec, category=pgroup)
                imported.append(saved)
            except Exception as exc:
                skipped.append({"file": filename, "reason": str(exc)})

        for up in files:
            raw_name = up.filename or "preset.xmp"
            ext = Path(raw_name).suffix.lower()
            data = await up.read()
            if ext == ".zip":
                zip_stem = Path(raw_name).stem or "Imported Pack"
                try:
                    with zipfile.ZipFile(io.BytesIO(data)) as zf:
                        for info in zf.infolist():
                            if info.is_dir():
                                continue
                            inner = info.filename
                            if "__MACOSX" in inner or Path(inner).name.startswith("._"):
                                continue
                            inner_ext = Path(inner).suffix.lower()
                            if inner_ext not in (".xmp", ".lrtemplate"):
                                continue
                            parent_folder = Path(inner).parent.name
                            default_grp = parent_folder if parent_folder and parent_folder != "." else zip_stem
                            inner_text = zf.read(info).decode("utf-8", errors="ignore")
                            _ingest_text(Path(inner).name, inner_text, default_grp)
                except Exception as exc:
                    skipped.append({"file": raw_name, "reason": f"Invalid zip: {exc}"})
            elif ext in (".xmp", ".lrtemplate"):
                _ingest_text(Path(raw_name).name, data.decode("utf-8", errors="ignore"), "Imported XMP")
            else:
                skipped.append({"file": raw_name, "reason": "Unsupported file type"})

        return {"imported": imported, "skipped": skipped}

    @app.delete("/api/presets/{preset_id}")
    def delete_preset(preset_id: str) -> dict[str, Any]:
        if preset_id.startswith(("film_", "tone_", "retro_")):
            raise HTTPException(status_code=400, detail="Built-in presets cannot be deleted")
        deleted = catalog.delete_preset(preset_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Preset not found")
        return {"ok": True, "id": preset_id}

    @app.post("/api/presets/export-xmp")
    def export_preset_xmp(body: SavePresetReq) -> Response:
        xml_str = export_recipe_to_xmp(
            name=body.name or "AMEZI Preset",
            recipe=body.recipe,
            group=body.category or "AMEZI Lumina Studio",
        )
        safe_fn = re.sub(r"[^A-Za-z0-9._ -]+", "_", (body.name or "AMEZI_Preset").strip()) or "AMEZI_Preset"
        return Response(
            content=xml_str.encode("utf-8"),
            media_type="application/rdf+xml",
            headers={"Content-Disposition": f'attachment; filename="{safe_fn}.xmp"'},
        )

    @app.post("/api/lut/inspect")
    def inspect_lut(body: InspectLutReq) -> dict[str, Any]:
        p = Path(body.path)
        if not p.exists():
            raise HTTPException(status_code=404, detail="LUT file not found")
        size, _ = parse_cube_lut(p)
        return {"path": str(p.resolve()), "name": p.stem, "size": size}

    # --- Managed Cinema 3D .cube LUT Library, Binary GPU Stream & .cube Export ---
    @app.get("/api/luts")
    def list_luts() -> dict[str, Any]:
        entries: list[dict[str, Any]] = []
        for p in sorted(luts_dir.glob("*.cube"), key=lambda x: x.name.lower()):
            size = 33
            try:
                with p.open("r", encoding="utf-8", errors="ignore") as f:
                    for _ in range(40):
                        ln = f.readline()
                        if not ln:
                            break
                        if ln.strip().upper().startswith("LUT_3D_SIZE"):
                            size = int(ln.strip().split()[-1])
                            break
            except Exception:
                pass
            entries.append(
                {
                    "id": p.name,
                    "name": p.stem,
                    "filename": p.name,
                    "path": str(p.resolve()),
                    "size": size,
                }
            )
        return {"luts": entries}

    @app.post("/api/luts/import-files")
    async def import_lut_files(files: list[UploadFile] = File(...)) -> dict[str, Any]:
        imported: list[dict[str, Any]] = []
        skipped: list[dict[str, str]] = []

        def _save_cube_bytes(raw_filename: str, content: bytes) -> None:
            safe_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(raw_filename).name).strip()
            if not safe_name.lower().endswith(".cube"):
                skipped.append({"file": raw_filename, "reason": "Not a .cube file"})
                return
            dest = luts_dir / safe_name
            try:
                dest.write_bytes(content)
                size, _, _, _ = parse_cube_lut_full(dest)
                imported.append(
                    {
                        "id": dest.name,
                        "name": dest.stem,
                        "filename": dest.name,
                        "path": str(dest.resolve()),
                        "size": size,
                    }
                )
            except Exception as exc:
                if dest.exists():
                    dest.unlink(missing_ok=True)
                skipped.append({"file": raw_filename, "reason": str(exc)})

        for up in files:
            raw_name = up.filename or "lut.cube"
            ext = Path(raw_name).suffix.lower()
            data = await up.read()
            if ext == ".zip":
                try:
                    with zipfile.ZipFile(io.BytesIO(data)) as zf:
                        for info in zf.infolist():
                            if info.is_dir():
                                continue
                            inner = info.filename
                            if "__MACOSX" in inner or Path(inner).name.startswith("._"):
                                continue
                            if Path(inner).suffix.lower() != ".cube":
                                continue
                            _save_cube_bytes(Path(inner).name, zf.read(info))
                except Exception as exc:
                    skipped.append({"file": raw_name, "reason": f"Invalid zip: {exc}"})
            elif ext == ".cube":
                _save_cube_bytes(raw_name, data)
            else:
                skipped.append({"file": raw_name, "reason": "Unsupported file type"})

        return {"imported": imported, "skipped": skipped}

    @app.delete("/api/luts/{filename}")
    def delete_lut(filename: str) -> dict[str, Any]:
        safe = Path(filename).name
        target = luts_dir / safe
        if not target.exists() or target.parent.resolve() != luts_dir.resolve():
            raise HTTPException(status_code=404, detail="LUT not found")
        target.unlink()
        return {"ok": True, "filename": safe}

    @app.get("/api/luts/data")
    def get_lut_binary_data(path: str = Query(...)) -> Response:
        """
        Return parsed 3D LUT as compact RGBA8 bytes in (B, G, R, 4) order for direct WebGL2 gl.texImage3D upload.
        """
        p = Path(path)
        if not p.exists():
            raise HTTPException(status_code=404, detail="LUT file not found")
        size, table_rgb, dmin, dmax = parse_cube_lut_full(p)
        # table_rgb is (R, G, B, 3) -> transpose to (B, G, R, 3) for WebGL2 texImage3D (x=R, y=G, z=B)
        bgr_order = np.transpose(table_rgb, (2, 1, 0, 3))
        rgba = np.empty((size, size, size, 4), dtype=np.uint8)
        rgba[..., :3] = np.clip(np.rint(bgr_order * 255.0), 0, 255).astype(np.uint8)
        rgba[..., 3] = 255
        return Response(
            content=rgba.tobytes(),
            media_type="application/octet-stream",
            headers={
                "X-Lut-Size": str(size),
                "X-Domain-Min": f"{dmin[0]},{dmin[1]},{dmin[2]}",
                "X-Domain-Max": f"{dmax[0]},{dmax[1]},{dmax[2]}",
                "Cache-Control": "public, max-age=3600",
            },
        )

    @app.post("/api/luts/export-cube")
    def export_cube_lut(body: SavePresetReq, size: int = Query(default=33, ge=9, le=65)) -> Response:
        cube_text = generate_cube_lut_from_recipe(body.name or "AMEZI_Grade", body.recipe, size=size)
        safe_fn = re.sub(r"[^A-Za-z0-9._ -]+", "_", (body.name or "AMEZI_Grade").strip()) or "AMEZI_Grade"
        return Response(
            content=cube_text.encode("utf-8"),
            media_type="text/plain; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{safe_fn}.cube"'},
        )

    # --- On-Demand ONNX Model Registry ---
    @app.get("/api/models")
    def list_models() -> dict[str, Any]:
        return {
            "modelsDir": str(model_registry.models_dir),
            "accelerator": model_registry.active_accelerator(),
            "models": model_registry.status(),
        }

    @app.post("/api/models/{model_id}/download")
    def download_model(model_id: str) -> dict[str, Any]:
        try:
            path = model_registry.download_model(model_id)
            # Clear cached fallback masks so newly downloaded ONNX model activates immediately
            fp_stage = stage_registry._stages.get("face_parse")
            if fp_stage is not None and hasattr(fp_stage, "_mask_cache"):
                fp_stage._mask_cache.clear()
            return {"id": model_id, "installed": True, "path": str(path)}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=f"Unknown model: {model_id}") from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    # --- Pro Batch Export & WebSocket Progress ---
    @app.post("/api/export/batch")
    async def start_batch(body: BatchExportReq, background_tasks: BackgroundTasks) -> dict[str, Any]:
        if body.recipes and len(body.recipes) > 0:
            total = len(body.itemIds) * len(body.recipes)
            state = job_manager.create_job(body.itemIds, total_override=total)
            background_tasks.add_task(
                job_manager.run_multi_recipe_job, state["jobId"], body.itemIds, body.recipes
            )
            return state
        state = job_manager.create_job(body.itemIds)
        background_tasks.add_task(job_manager.run_job, state["jobId"], body.itemIds, body.settings)
        return state

    @app.post("/api/export/jobs/{job_id}/cancel")
    def cancel_job(job_id: str) -> dict[str, Any]:
        if not job_manager.cancel_job(job_id):
            raise HTTPException(status_code=404, detail="Job not found")
        return {"ok": True, "jobId": job_id}

    @app.post("/api/export/gpu-prepare")
    def gpu_export_prepare(body: GpuExportPrepareReq) -> Response:
        """
        Stage 1 of Hybrid GPU Export:
        Returns binary `[4-byte LE meta_len][UTF-8 JSON meta][RGB16F float16 or DirectML PNG payload]`
        so the Offscreen WebGL2 GPU runner can render Develop color/tone/HSL/LUT in ~25ms.
        """
        try:
            item = catalog.get_virtual_copy(body.vcId)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        recipe = EditRecipe.model_validate(item["recipe"])
        settings_list = body.recipes if (body.recipes and len(body.recipes) > 0) else [body.settings]
        res = prepare_gpu_export_payload(
            item=item,
            recipe=recipe,
            settings_list=settings_list,
            registry=stage_registry,
            cache_dir=catalog.cache_dir,
            max_texture_size=body.maxTextureSize,
        )
        payload: bytes = res.pop("payload", b"")
        res["fileName"] = item.get("fileName", body.vcId)
        meta_bytes = json.dumps(res, separators=(",", ":")).encode("utf-8")
        header = len(meta_bytes).to_bytes(4, byteorder="little", signed=False)
        return Response(content=header + meta_bytes + payload, media_type="application/octet-stream")

    @app.post("/api/export/gpu-finalize")
    async def gpu_export_finalize(
        vcId: str = Form(...),
        seq: int = Form(1),
        settingsJson: str = Form(...),
        recipesJson: str = Form(""),
        payloadFormat: str = Form("png"),
        width: int = Form(0),
        height: int = Form(0),
        image: UploadFile = File(...),
    ) -> dict[str, Any]:
        """
        Stage 3 of Hybrid GPU Export:
        Supports `direct_jpeg` (<10ms lossless EXIF splice), `raw_rgba` (<8ms zero-PNG readback),
        and `png` (DirectML-ready frames).
        """
        try:
            item = catalog.get_virtual_copy(vcId)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        base_settings = ExportSettings.model_validate_json(settingsJson)
        if recipesJson.strip():
            raw_list = json.loads(recipesJson)
            settings_list = [ExportSettings.model_validate(r) for r in raw_list]
        else:
            settings_list = [base_settings]

        img_bytes = await image.read()
        result = await asyncio.to_thread(
            finalize_gpu_export_bytes,
            img_bytes,
            item,
            settings_list,
            int(seq),
            stage_registry,
            payload_format=payloadFormat,
            width=int(width),
            height=int(height),
        )
        return result

    @app.post("/api/export/gpu-fallback")
    async def gpu_export_fallback(body: GpuExportPrepareReq) -> dict[str, Any]:
        """Automatic 16-bit CPU fallback for single items (e.g. TIFF16 or 2x AI Upscale)."""
        try:
            item = catalog.get_virtual_copy(body.vcId)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        settings_list = body.recipes if (body.recipes and len(body.recipes) > 0) else [body.settings]

        def _run() -> list[str]:
            outs: list[str] = []
            for rec in settings_list:
                saved = export_single_item(
                    item,
                    rec,
                    stage_registry,
                    seq=int(body.seq),
                    cache_dir=catalog.cache_dir,
                )
                outs.append(str(saved))
            return outs

        outputs = await asyncio.to_thread(_run)
        return {"outputs": outputs, "skipped": 0}

    @app.get("/api/export/preview/{vc_id}")
    def export_edited_preview(
        vc_id: str,
        maxEdge: int = Query(default=1200, ge=240, le=2048),
        saveThumb: bool = Query(default=False),
    ) -> Response:
        """Render a fast WYSIWYG edited preview matching the exact 16-bit Develop & Batch Export pipeline
        (shared 32-slot RAM LRU cache). Optional saveThumb=True persists a 320px edited thumbnail on disk."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        src_path = Path(item["filePath"])
        if not src_path.exists():
            raise HTTPException(status_code=404, detail="Source file not found")

        st = load_studio_settings(settings_file)
        pil_out = render_graded_pil(
            item,
            max_edge=maxEdge,
            use_proxy=False,
            cache_dir=catalog.cache_dir,
            stage_registry=stage_registry,
            auto_raw_capture_sharpening=bool(st.autoRawCaptureSharpening),
        )
        buf = io.BytesIO()
        pil_out.save(buf, format="JPEG", quality=90 if maxEdge > 400 else 84, subsampling=0)
        jpeg_bytes = buf.getvalue()

        if saveThumb and maxEdge <= 400:
            try:
                safe_vc = re.sub(r"[^a-zA-Z0-9_-]", "_", vc_id)
                thumb_file = catalog.cache_dir / f"{safe_vc}_edited_thumb.jpg"
                thumb_file.write_bytes(jpeg_bytes)
            except Exception:
                pass

        return Response(
            content=jpeg_bytes,
            media_type="image/jpeg",
            headers={"Cache-Control": "private, max-age=120"},
        )

    @app.get("/api/export/jobs/{job_id}")
    def get_job(job_id: str) -> dict[str, Any]:
        if job_id not in job_manager.jobs:
            raise HTTPException(status_code=404, detail="Job not found")
        return job_manager.jobs[job_id]

    @app.get("/api/export/jobs/{job_id}/zip")
    def download_export_job_zip(job_id: str) -> Response:
        if job_id not in job_manager.jobs:
            raise HTTPException(status_code=404, detail="Job not found")
        outputs = [Path(p) for p in job_manager.jobs[job_id].get("outputs", []) if Path(p).exists()]
        if not outputs:
            raise HTTPException(status_code=404, detail="No exported files available")
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
            used_names: set[str] = set()
            for p in outputs:
                arcname = p.name
                if arcname in used_names:
                    arcname = f"{p.stem}_{len(used_names)}{p.suffix}"
                used_names.add(arcname)
                zf.write(p, arcname=arcname)
        return Response(
            content=buf.getvalue(),
            media_type="application/zip",
            headers={"Content-Disposition": f'attachment; filename="AMEZI_Export_{job_id[:8]}.zip"'},
        )

    @app.post("/api/export/watermark-logo")
    async def upload_watermark_logo(file: UploadFile = File(...)) -> dict[str, Any]:
        orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "logo.png").name)
        dest = watermarks_dir / f"{uuid.uuid4().hex[:8]}_{orig_name}"
        with dest.open("wb") as out_f:
            shutil.copyfileobj(file.file, out_f)
        return {"path": str(dest.resolve()), "filename": orig_name}

    @app.get("/api/export/watermark-logo")
    def get_watermark_logo(path: str = Query(...)) -> FileResponse:
        target = Path(path).resolve()
        if not target.exists() or target.parent != watermarks_dir.resolve():
            raise HTTPException(status_code=404, detail="Watermark logo not found")
        return FileResponse(str(target))

    @app.post("/api/export/open-folder")
    def open_export_folder(body: dict[str, str]) -> dict[str, Any]:
        raw_path = (body.get("path") or "").strip()
        if not raw_path:
            raise HTTPException(status_code=400, detail="Missing path")
        target = Path(raw_path)
        if not target.exists():
            target.mkdir(parents=True, exist_ok=True)
        if hasattr(os, "startfile"):
            os.startfile(str(target))
        return {"ok": True, "path": str(target.resolve())}

    @app.post("/api/fs/reveal")
    def reveal_in_explorer(body: dict[str, str]) -> dict[str, Any]:
        """Reveal and highlight an existing file (or folder) in the OS file manager."""
        import subprocess

        raw_path = (body.get("path") or "").strip()
        if not raw_path:
            raise HTTPException(status_code=400, detail="Missing path")
        target = Path(raw_path)
        if not target.exists():
            raise HTTPException(status_code=404, detail=f"Path not found: {raw_path}")
        resolved = target.resolve()
        if sys.platform == "win32":
            if resolved.is_file():
                subprocess.Popen(["explorer", "/select,", str(resolved)])
            else:
                os.startfile(str(resolved))
        elif sys.platform == "darwin":
            subprocess.Popen(["open", "-R", str(resolved)])
        else:
            parent = resolved.parent if resolved.is_file() else resolved
            subprocess.Popen(["xdg-open", str(parent)])
        return {"ok": True, "path": str(resolved)}

    @app.websocket("/ws/jobs")
    async def ws_jobs(ws: WebSocket) -> None:
        await ws.accept()
        q = job_manager.subscribe()
        try:
            while True:
                msg = await q.get()
                await ws.send_json(msg)
        except WebSocketDisconnect:
            pass
        finally:
            job_manager.unsubscribe(q)

    # --- Phase 44 & 45: Pro Live Tethering Studio + Hybrid USB & WiFi Camera Bridge ---
    @app.get("/api/tether/cameras")
    def list_tether_cameras(customDccDir: str | None = Query(default=None)) -> dict[str, Any]:
        from app.core.camera_bridge import detect_connected_cameras, detect_digicamcontrol
        from app.core.canon_edsdk import detect_canon_tools
        from app.core.wifi_tether import get_local_lan_ips

        return {
            "cameras": detect_connected_cameras(),
            "digicamcontrol": detect_digicamcontrol(custom_dir=customDccDir),
            "canonTools": detect_canon_tools(data_dir),
            "lanIps": get_local_lan_ips(),
            "defaultFtpPort": 2121,
        }

    @app.post("/api/tether/usb/pull")
    def manual_pull_tether_usb() -> dict[str, Any]:
        try:
            return tether_manager.manual_pull_usb_shots()
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/tether/canon/launch-eos-utility")
    def launch_canon_eos_utility_endpoint() -> dict[str, Any]:
        from app.core.canon_edsdk import launch_eos_utility

        try:
            return launch_eos_utility(data_dir)
        except Exception as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/tether/wifi-info")
    def get_tether_wifi_info(request: Request) -> dict[str, Any]:
        from app.core.wifi_tether import get_local_lan_ips

        lan_ips = get_local_lan_ips()
        port = request.url.port or 8765
        primary_ip = lan_ips[0] if lan_ips else "127.0.0.1"
        base_lan = f"http://{primary_ip}:{port}"
        return {
            "lanIps": lan_ips,
            "defaultFtpPort": 2121,
            "uploadUrl": f"{base_lan}/tether-upload",
            "monitorUrl": f"{base_lan}/tether-monitor",
        }

    @app.get("/api/tether/wifi/discover")
    def discover_tether_wifi_cameras() -> dict[str, Any]:
        from app.core.wifi_tether import discover_wifi_cameras, get_local_lan_ips

        return {
            "cameras": discover_wifi_cameras(),
            "lanIps": get_local_lan_ips(),
            "defaultFtpPort": 2121,
        }

    @app.post("/api/tether/ptpip/probe")
    def probe_tether_ptpip(body: dict[str, Any]) -> dict[str, Any]:
        from app.core.wifi_tether import probe_ptpip_camera

        ip = str(body.get("ip") or "").strip()
        port = int(body.get("port") or 15740)
        if not ip:
            raise HTTPException(status_code=400, detail="Missing camera WiFi IP address")
        try:
            return probe_ptpip_camera(ip, port)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Cannot reach PTP/IP camera at {ip}:{port} — {exc}") from exc

    @app.post("/api/tether/ccapi/probe")
    def probe_tether_ccapi(body: dict[str, Any]) -> dict[str, Any]:
        from app.core.wifi_tether import probe_canon_ccapi

        ip = str(body.get("ip") or "").strip()
        port = int(body.get("port") or 8080)
        if not ip:
            raise HTTPException(status_code=400, detail="Missing Canon camera IP address")
        try:
            return probe_canon_ccapi(ip, port)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Cannot reach Canon CCAPI at {ip}:{port} — {exc}") from exc

    @app.get("/api/tether/status")
    def get_tether_status() -> dict[str, Any]:
        return tether_manager.status()

    @app.post("/api/tether/start")
    async def start_tether(body: dict[str, Any]) -> dict[str, Any]:
        folder = str(body.get("folder") or "").strip()
        if not folder:
            raise HTTPException(status_code=400, detail="Missing watched folder path")
        try:
            return await tether_manager.start(
                folder=folder,
                preset_id=body.get("presetId") or None,
                auto_jump=bool(body.get("autoJump", True)),
                import_existing=bool(body.get("importExisting", False)),
                source_mode=str(body.get("sourceMode") or "folder"),  # type: ignore[arg-type]
                camera_name=body.get("cameraName") or None,
                session_name=body.get("sessionName") or None,
                auto_collection=bool(body.get("autoCollection", False)),
                copy_mode=body.get("copyMode") or None,
                active_source_id=body.get("activeSourceId") or None,
                file_filter=str(body.get("fileFilter") or "all"),  # type: ignore[arg-type]
                include_subfolders=bool(body.get("includeSubfolders", False)),
                ftp_port=int(body["ftpPort"]) if body.get("ftpPort") is not None else 2121,
                ftp_user=body.get("ftpUser") or None,
                ftp_pass=body.get("ftpPass") or None,
                ccapi_ip=body.get("ccapiIp") or None,
                ccapi_port=int(body.get("ccapiPort") or 8080),
                ptpip_ip=body.get("ptpipIp") or None,
                ptpip_port=int(body.get("ptpipPort") or 15740),
            )
        except (ValueError, OSError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/tether/config")
    async def update_tether_config(body: dict[str, Any]) -> dict[str, Any]:
        kwargs: dict[str, Any] = {}
        if "paused" in body:
            kwargs["paused"] = bool(body["paused"])
        if "autoJump" in body:
            kwargs["auto_jump"] = bool(body["autoJump"])
        if "copyMode" in body and body["copyMode"] is not None:
            kwargs["copy_mode"] = str(body["copyMode"])
        if "presetId" in body:
            kwargs["preset_id"] = body["presetId"] or None
        if "activeSourceId" in body:
            kwargs["active_source_id"] = body["activeSourceId"] or None
        if "fileFilter" in body and body["fileFilter"] is not None:
            kwargs["file_filter"] = str(body["fileFilter"])
        if "includeSubfolders" in body:
            kwargs["include_subfolders"] = bool(body["includeSubfolders"])
        return await tether_manager.update_config(**kwargs)

    @app.post("/api/tether/capture")
    def trigger_tether_capture(body: dict[str, Any] | None = None) -> dict[str, Any]:
        from app.core.camera_bridge import trigger_remote_capture
        from app.core.wifi_tether import trigger_ccapi_capture

        st = tether_manager.status()
        if st.get("sourceMode") == "canon_edsdk":
            try:
                return tether_manager.trigger_edsdk_capture()
            except Exception as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc
        if st.get("sourceMode") == "wifi_ptpip":
            try:
                return tether_manager.trigger_ptpip_capture()
            except Exception as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc
        if st.get("sourceMode") == "wifi_ccapi":
            wifi = st.get("wifiInfo") or {}
            ccapi_ip = wifi.get("ccapiIp")
            ccapi_port = int(wifi.get("ccapiPort") or 8080)
            if not ccapi_ip:
                raise HTTPException(status_code=400, detail="Canon CCAPI camera IP not configured")
            try:
                return trigger_ccapi_capture(str(ccapi_ip), ccapi_port)
            except Exception as exc:
                raise HTTPException(status_code=503, detail=str(exc)) from exc

        dest_str = (body or {}).get("folder") or st.get("folder")
        if not dest_str:
            raise HTTPException(status_code=400, detail="Start a Tether session or provide a folder first")
        try:
            return trigger_remote_capture(Path(dest_str))
        except Exception as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.post("/api/tether/upload")
    async def upload_tether_wifi_photo(file: UploadFile = File(...)) -> dict[str, Any]:
        """Receive a photo pushed over WiFi from a phone/tablet/device into the active Tether folder."""
        st = tether_manager.status()
        folder_str = st.get("folder")
        if not st.get("active") or not folder_str:
            raise HTTPException(status_code=400, detail="Start a Live Tether session first")
        dest_dir = Path(folder_str)
        dest_dir.mkdir(parents=True, exist_ok=True)
        orig_name = re.sub(r"[^A-Za-z0-9._ -]+", "_", Path(file.filename or "wifi_shot.jpg").name).strip()
        if not orig_name:
            orig_name = f"wifi_{uuid.uuid4().hex[:6]}.jpg"
        target = dest_dir / orig_name
        if target.exists():
            target = dest_dir / f"{target.stem}_{uuid.uuid4().hex[:4]}{target.suffix}"
        part = dest_dir / f".{target.name}.part"
        data = await file.read()
        part.write_bytes(data)
        os.replace(part, target)
        return {"ok": True, "fileName": target.name, "bytes": len(data)}

    @app.get("/tether-upload", response_class=HTMLResponse)
    def tether_wifi_upload_page() -> HTMLResponse:
        """Mobile-friendly dark-studio WiFi Photo Uploader for phones/tablets on the same WiFi."""
        html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>AMEZI WiFi Tether Upload</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #0c0c0e; color: #f4f4f5; font-family: system-ui, -apple-system, sans-serif; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 20px; }
  .card { width: 100%; max-width: 420px; background: #16161a; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 22px; display: flex; flex-direction: column; gap: 14px; }
  h1 { font-size: 17px; display: flex; align-items: center; gap: 8px; }
  p { font-size: 13px; color: #a1a1aa; line-height: 1.5; }
  .drop { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; border: 2px dashed rgba(56,189,248,0.45); border-radius: 12px; padding: 32px 16px; background: rgba(56,189,248,0.06); cursor: pointer; text-align: center; }
  input[type=file] { display: none; }
  .log { font-size: 12px; color: #34d399; max-height: 160px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
  .err { color: #f87171; }
</style>
</head>
<body>
<div class="card">
  <h1>AMEZI WiFi Tether Upload</h1>
  <p>Select or shoot photos on this phone/tablet to beam them directly into the active AMEZI Lumina Studio Tether session over WiFi.</p>
  <label class="drop">
    <strong style="color:#38bdf8;font-size:15px;">Tap to Select / Capture Photos</strong>
    <span style="font-size:12px;color:#a1a1aa;">Supports RAW, JPEG, PNG, TIFF</span>
    <input id="picker" type="file" accept="image/*,.cr2,.cr3,.arw,.nef,.dng,.raf" multiple />
  </label>
  <div id="log" class="log"></div>
</div>
<script>
const picker = document.getElementById('picker');
const log = document.getElementById('log');
picker.addEventListener('change', async () => {
  for (const file of picker.files) {
    const row = document.createElement('div');
    row.textContent = 'Sending ' + file.name + '...';
    log.prepend(row);
    try {
      const fd = new FormData();
      fd.append('file', file, file.name);
      const res = await fetch('/api/tether/upload', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || ('HTTP ' + res.status));
      row.textContent = '✓ Sent ' + data.fileName;
    } catch (e) {
      row.className = 'err';
      row.textContent = '✗ ' + file.name + ': ' + e.message;
    }
  }
  picker.value = '';
});
</script>
</body>
</html>"""
        return HTMLResponse(content=html)

    @app.get("/api/tether/camera-props")
    def get_tether_camera_props() -> dict[str, Any]:
        from app.core.camera_bridge import get_camera_properties

        return get_camera_properties()

    @app.post("/api/tether/camera-props")
    def set_tether_camera_prop(body: dict[str, Any]) -> dict[str, Any]:
        from app.core.camera_bridge import set_camera_property

        prop = str(body.get("prop") or "").strip()
        value = str(body.get("value") or "").strip()
        if not prop or not value:
            raise HTTPException(status_code=400, detail="Missing prop or value")
        try:
            return set_camera_property(prop, value)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.post("/api/tether/stop")
    async def stop_tether() -> dict[str, Any]:
        return await tether_manager.stop()

    @app.get("/tether-monitor", response_class=HTMLResponse)
    def tether_live_monitor() -> HTMLResponse:
        """Fullscreen Dark-Studio Client Live Monitor for iPad / 2nd Screen over LAN / Tailscale."""
        html = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<title>AMEZI Lumina Studio — Live Tether Monitor</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; background: #0c0c0e; color: #f4f4f5; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
  .wrap { display: flex; flex-direction: column; width: 100%; height: 100%; }
  .top { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px; background: rgba(18,18,22,0.92); border-bottom: 1px solid rgba(255,255,255,0.08); gap: 12px; }
  .brand { display: flex; align-items: center; gap: 10px; font-weight: 700; font-size: 13px; letter-spacing: 0.06em; }
  .dot { width: 9px; height: 9px; border-radius: 50%; background: #71717a; }
  .dot.live { background: #34d399; box-shadow: 0 0 10px #34d399; }
  .dot.paused { background: #fbbf24; }
  .meta { font-size: 12px; color: #a1a1aa; display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .stage { flex: 1; min-height: 0; position: relative; display: flex; align-items: center; justify-content: center; background: #09090b; padding: 12px; }
  .stage img { max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 4px; box-shadow: 0 12px 40px rgba(0,0,0,0.65); transition: opacity 0.18s ease; }
  .empty { text-align: center; color: #71717a; font-size: 14px; line-height: 1.7; }
  .exif { position: absolute; bottom: 16px; left: 50%; transform: translateX(-50%); background: rgba(12,12,15,0.82); border: 1px solid rgba(255,255,255,0.12); backdrop-filter: blur(8px); padding: 6px 14px; border-radius: 999px; font-size: 12px; color: #e4e4e7; white-space: nowrap; }
  .strip { height: 84px; background: #121216; border-top: 1px solid rgba(255,255,255,0.08); display: flex; align-items: center; gap: 8px; padding: 8px 14px; overflow-x: auto; }
  .thumb { height: 64px; min-width: 64px; border-radius: 5px; overflow: hidden; border: 2px solid transparent; cursor: pointer; opacity: 0.72; transition: all 0.12s; flex-shrink: 0; background: #1e1e24; }
  .thumb.active { border-color: #38bdf8; opacity: 1; }
  .thumb img { height: 100%; width: auto; display: block; }
  .btn { background: rgba(255,255,255,0.08); color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12); border-radius: 6px; padding: 5px 10px; font-size: 11px; cursor: pointer; }
  .btn:hover { background: rgba(255,255,255,0.16); }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div class="brand">
      <span id="dot" class="dot"></span>
      <span>AMEZI LIVE TETHER MONITOR</span>
      <span id="sessionLabel" style="font-weight:500;color:#38bdf8;font-size:12px;"></span>
    </div>
    <div class="meta">
      <span id="statusText">Connecting...</span>
      <button class="btn" onclick="toggleExif()">EXIF</button>
      <button class="btn" onclick="toggleFs()">Fullscreen</button>
    </div>
  </div>
  <div class="stage">
    <div id="empty" class="empty">Waiting for live tethered shots...<br/>Shoot a photo on your camera and it will appear here automatically.</div>
    <img id="hero" style="display:none;" alt="Live Shot" />
    <div id="exif" class="exif" style="display:none;"></div>
  </div>
  <div id="strip" class="strip"></div>
</div>
<script>
let shots = [];
let activeId = null;
let showExif = true;
const dot = document.getElementById('dot');
const statusText = document.getElementById('statusText');
const sessionLabel = document.getElementById('sessionLabel');
const hero = document.getElementById('hero');
const empty = document.getElementById('empty');
const exifEl = document.getElementById('exif');
const strip = document.getElementById('strip');

function fmtExif(s) {
  if (!s) return '';
  const parts = [s.fileName];
  if (s.focalLength) parts.push(s.focalLength + 'mm');
  if (s.aperture) parts.push('f/' + s.aperture);
  if (s.shutter) parts.push(s.shutter + 's');
  if (s.iso) parts.push('ISO ' + s.iso);
  if (s.cameraModel) parts.push(s.cameraModel);
  return parts.filter(Boolean).join(' · ');
}

function showShot(s) {
  if (!s || !s.id) return;
  activeId = s.id;
  empty.style.display = 'none';
  hero.style.opacity = '0.45';
  const nextUrl = '/api/export/preview/' + encodeURIComponent(s.id) + '?maxEdge=1920&t=' + Date.now();
  const img = new Image();
  img.onload = () => {
    hero.src = nextUrl;
    hero.style.display = 'block';
    hero.style.opacity = '1';
  };
  img.onerror = () => {
    hero.src = '/api/media/' + encodeURIComponent(s.id) + '/proxy';
    hero.style.display = 'block';
    hero.style.opacity = '1';
  };
  img.src = nextUrl;
  const txt = fmtExif(s);
  exifEl.textContent = txt;
  exifEl.style.display = (showExif && txt) ? 'block' : 'none';
  renderStrip();
}

function renderStrip() {
  strip.innerHTML = '';
  shots.forEach((s) => {
    const d = document.createElement('div');
    d.className = 'thumb' + (s.id === activeId ? ' active' : '');
    d.title = s.fileName || '';
    d.onclick = () => showShot(s);
    const im = document.createElement('img');
    im.src = '/api/media/' + encodeURIComponent(s.id) + '/thumb';
    d.appendChild(im);
    strip.appendChild(d);
  });
}

function applyStatus(st) {
  if (!st) return;
  dot.className = 'dot' + (st.active ? (st.paused ? ' paused' : ' live') : '');
  sessionLabel.textContent = st.sessionName ? ('· ' + st.sessionName) : (st.cameraName ? ('· ' + st.cameraName) : '');
  statusText.textContent = st.active
    ? (st.paused ? 'PAUSED' : 'LIVE') + ' · ' + (st.importedCount || 0) + ' shots'
    : 'Standby';
  if (Array.isArray(st.recentShots) && st.recentShots.length > 0 && shots.length === 0) {
    shots = st.recentShots.slice();
    showShot(shots[0]);
  }
}

function toggleExif() {
  showExif = !showExif;
  exifEl.style.display = (showExif && exifEl.textContent) ? 'block' : 'none';
}

function toggleFs() {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.();
  else document.exitFullscreen?.();
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const ws = new WebSocket(proto + '//' + location.host + '/ws/tether');
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.status) applyStatus(msg.status);
      if (msg.type === 'new_shot' && msg.shot) {
        shots = [msg.shot, ...shots.filter(x => x.id !== msg.shot.id)].slice(0, 24);
        showShot(msg.shot);
      }
    } catch {}
  };
  ws.onclose = () => {
    dot.className = 'dot';
    statusText.textContent = 'Reconnecting...';
    setTimeout(connect, 2000);
  };
}
connect();
</script>
</body>
</html>"""
        return HTMLResponse(content=html)

    @app.websocket("/ws/tether")
    async def ws_tether(ws: WebSocket) -> None:
        await ws.accept()
        q = tether_manager.subscribe()
        try:
            await ws.send_json({"type": "status", "status": tether_manager.status()})
            while True:
                msg = await q.get()
                await ws.send_json(msg)
        except WebSocketDisconnect:
            pass
        finally:
            tether_manager.unsubscribe(q)

    # --- Phase 23: Client Proofing Web Gallery (/gallery/{token}) ---
    @app.get("/api/galleries")
    def list_galleries() -> dict[str, Any]:
        return {"galleries": catalog.list_proofing_galleries()}

    @app.post("/api/galleries")
    def create_gallery(body: dict[str, Any]) -> dict[str, Any]:
        item_ids = body.get("itemIds") or []
        if not isinstance(item_ids, list) or len(item_ids) == 0:
            item_ids = [it["id"] for it in catalog.query_items()]
        return catalog.create_proofing_gallery(
            title=str(body.get("title") or "Client Proofing"),
            item_ids=[str(x) for x in item_ids],
            pin=str(body.get("pin") or ""),
            watermark_text=str(body.get("watermarkText") or "PROOF · AMEZI STUDIO"),
        )

    @app.delete("/api/galleries/{gallery_id}")
    def delete_gallery(gallery_id: str) -> dict[str, Any]:
        ok = catalog.delete_proofing_gallery(gallery_id)
        if not ok:
            raise HTTPException(status_code=404, detail="Gallery not found")
        return {"ok": True}

    def _require_gallery(token: str, pin: str) -> dict[str, Any]:
        gal = catalog.get_proofing_gallery_by_token(token)
        if not gal:
            raise HTTPException(status_code=404, detail="Gallery not found")
        if gal["pin"] and pin.strip() != gal["pin"]:
            raise HTTPException(status_code=403, detail="Invalid PIN")
        return gal

    @app.get("/gallery/{token}", response_class=HTMLResponse, include_in_schema=False)
    def serve_client_gallery(token: str) -> HTMLResponse:
        gal = catalog.get_proofing_gallery_by_token(token)
        if not gal:
            return HTMLResponse("<h2>Gallery not found or expired</h2>", status_code=404)
        return HTMLResponse(
            render_client_gallery_html(
                token=gal["token"],
                title=gal["title"],
                has_pin=gal["hasPin"],
                watermark_text=gal["watermarkText"],
            )
        )

    @app.get("/api/galleries/{token}/items")
    def get_gallery_items(token: str, pin: str = Query(default="")) -> dict[str, Any]:
        gal = _require_gallery(token, pin)
        items: list[dict[str, Any]] = []
        for vc_id in gal["itemIds"]:
            try:
                it = catalog.get_virtual_copy(vc_id)
                items.append(
                    {
                        "id": it["id"],
                        "fileName": it["fileName"],
                        "pickFlag": it["pickFlag"],
                        "rating": it["rating"],
                        "clientNote": it.get("clientNote", ""),
                    }
                )
            except KeyError:
                continue
        return {"title": gal["title"], "items": items}

    @app.get("/api/galleries/{token}/image/{vc_id}")
    def get_gallery_image(token: str, vc_id: str, pin: str = Query(default="")) -> FileResponse:
        gal = _require_gallery(token, pin)
        if vc_id not in gal["itemIds"]:
            raise HTTPException(status_code=404, detail="Photo not in gallery")
        it = catalog.get_virtual_copy(vc_id)
        p = Path(it["proxyPath"])
        media_type = "image/png" if p.suffix.lower() == ".png" else "image/jpeg"
        return FileResponse(str(p), media_type=media_type)

    @app.post("/api/galleries/{token}/feedback")
    def post_gallery_feedback(token: str, body: dict[str, Any], pin: str = Query(default="")) -> dict[str, Any]:
        gal = _require_gallery(token, pin)
        vc_id = str(body.get("itemId") or "")
        if vc_id not in gal["itemIds"]:
            raise HTTPException(status_code=404, detail="Photo not in gallery")
        updated = catalog.update_client_feedback(
            vc_id,
            pick_flag=body.get("pickFlag"),
            rating=body.get("rating"),
            client_note=body.get("clientNote"),
        )
        return {
            "id": updated["id"],
            "pickFlag": updated["pickFlag"],
            "rating": updated["rating"],
            "clientNote": updated.get("clientNote", ""),
        }

    # --- Phase 26: Print, Contact Sheet & Social Collage Studio ---
    def _resolve_print_items(item_ids: list[str]) -> list[dict[str, Any]]:
        resolved: list[dict[str, Any]] = []
        if item_ids:
            for vc_id in item_ids:
                try:
                    resolved.append(catalog.get_virtual_copy(vc_id))
                except KeyError:
                    continue
        if not resolved:
            resolved = catalog.query_items()[:24]
        return resolved

    @app.post("/api/print/preview")
    def print_studio_preview(body: PrintStudioReq) -> Response:
        items = _resolve_print_items(body.itemIds)
        if not items:
            raise HTTPException(status_code=400, detail="No photos selected for preview")

        headers: dict[str, str] = {
            "X-Print-Total-Pages": "1",
            "X-Print-Total-Slides": "1",
            "Access-Control-Expose-Headers": "X-Print-Total-Pages, X-Print-Total-Slides",
        }

        if body.mode == "contact_sheet":
            r_cnt = max(1, min(8, int(body.rows)))
            c_cnt = max(1, min(8, int(body.cols)))
            per_page = r_cnt * c_cnt
            total_pages = max(1, (len(items) + per_page - 1) // per_page)
            page_idx = max(0, min(total_pages - 1, int(body.previewPage) - 1))
            pages = render_contact_sheet_pages(
                items,
                paper_size=body.paperSize,
                dpi=body.dpi,
                rows=body.rows,
                cols=body.cols,
                margin_pct=body.marginPct,
                gutter_pct=body.gutterPct,
                bg_color=body.bgColor,
                header_title=body.headerTitle,
                show_filename=body.showFilename,
                show_exif=body.showExif,
                show_page_number=body.showPageNumber,
                fit_mode=body.fitMode,
                preview=True,
                page_index=page_idx,
                cache_dir=catalog.cache_dir,
                stage_registry=stage_registry,
            )
            preview_img = pages[0]
            headers["X-Print-Total-Pages"] = str(total_pages)
        elif body.mode == "frame":
            hero = render_graded_pil(items[0], max_edge=960, use_proxy=True, cache_dir=catalog.cache_dir, stage_registry=stage_registry)
            preview_img = render_framed_photo(
                hero,
                items[0],
                frame_style=body.frameStyle,
                bg_color=body.bgColor,
                border_scale=body.borderScale,
                caption=body.caption,
                show_exif=body.showExif,
                aspect_target=body.aspectTarget,
                frame_index=1,
                drop_shadow=body.dropShadow,
                corner_radius=body.cornerRadius,
                font_scale=body.fontScale,
                logo_path=body.logoPath,
                accent_color=body.accentColor,
                exif_layout=body.exifLayout,
                show_camera=body.showCamera,
                show_lens=body.showLens,
                show_exposure=body.showExposure,
                show_date=body.showDate,
                custom_camera=body.customCamera,
                custom_lens=body.customLens,
                custom_date=body.customDate,
            )
        elif body.mode == "collage":
            imgs = [render_graded_pil(it, max_edge=960, use_proxy=True, cache_dir=catalog.cache_dir, stage_registry=stage_registry) for it in items[:9]]
            collage_exif = (
                format_exif_stamp(
                    items[0],
                    show_camera=body.showCamera,
                    show_lens=body.showLens,
                    show_exposure=body.showExposure,
                    show_date=body.showDate,
                    custom_camera=body.customCamera,
                    custom_lens=body.customLens,
                    custom_date=body.customDate,
                )
                if body.showExif
                else ""
            )
            collage_layout: dict[str, Any] = {}
            preview_img = render_social_collage(
                imgs,
                template=body.collageTemplate,
                aspect=body.collageAspect,
                bg_color=body.bgColor,
                bg_mode=body.collageBgMode,
                fit_mode=body.collageFitMode,
                margin_pct=body.marginPct,
                gutter_pct=body.gutterPct,
                corner_radius=body.cornerRadius,
                drop_shadow=body.dropShadow,
                cell_border_px=body.cellBorderPx,
                header_title=body.collageHeader,
                caption=body.caption,
                font_scale=body.fontScale,
                logo_path=body.logoPath,
                exif_text=collage_exif,
                slot_offsets=body.collageSlotOffsets,
                layout_out=collage_layout,
                preview=True,
            )
            if collage_layout:
                headers["X-Print-Collage-Layout"] = json.dumps(collage_layout, separators=(",", ":"))
        else:
            src_items = items[:6] if body.carouselLayout == "multi_strip" else items[:1]
            imgs = [render_graded_pil(it, max_edge=1200, use_proxy=True, cache_dir=catalog.cache_dir, stage_registry=stage_registry) for it in src_items]
            slides, guide_img = render_instagram_carousel_slides(
                imgs,
                slide_count=body.slideCount,
                slide_aspect=body.slideAspect,
                layout_mode=body.carouselLayout,
                bg_color=body.bgColor,
                padding_pct=body.paddingPct,
                preview=True,
            )
            headers["X-Print-Total-Slides"] = str(len(slides))
            if body.previewSlide >= 1 and body.previewSlide <= len(slides):
                preview_img = slides[body.previewSlide - 1]
            else:
                preview_img = guide_img

        buf = io.BytesIO()
        preview_img.save(buf, format="JPEG", quality=88)
        return Response(content=buf.getvalue(), media_type="image/jpeg", headers=headers)

    @app.post("/api/print/export")
    def print_studio_export(body: PrintStudioReq) -> dict[str, Any]:
        items = _resolve_print_items(body.itemIds)
        if not items:
            raise HTTPException(status_code=400, detail="No photos selected for export")

        out_dir = Path(body.outputDir).expanduser() if (body.outputDir or "").strip() else (root_dir / "exports" / "print_studio")
        out_dir.mkdir(parents=True, exist_ok=True)
        safe_prefix = re.sub(r"[^A-Za-z0-9_\-]", "_", (body.outputName or "AMEZI_Print").strip()) or "AMEZI_Print"
        exported_files: list[str] = []

        if body.mode == "contact_sheet":
            pages = render_contact_sheet_pages(
                items,
                paper_size=body.paperSize,
                dpi=body.dpi,
                rows=body.rows,
                cols=body.cols,
                margin_pct=body.marginPct,
                gutter_pct=body.gutterPct,
                bg_color=body.bgColor,
                header_title=body.headerTitle,
                show_filename=body.showFilename,
                show_exif=body.showExif,
                show_page_number=body.showPageNumber,
                fit_mode=body.fitMode,
                preview=False,
                cache_dir=catalog.cache_dir,
                stage_registry=stage_registry,
            )
            if body.contactFormat == "pdf":
                pdf_path = out_dir / f"{safe_prefix}_ContactSheet.pdf"
                pages[0].save(
                    pdf_path,
                    format="PDF",
                    save_all=True,
                    append_images=pages[1:],
                    resolution=float(max(72, min(300, body.dpi))),
                )
                exported_files.append(str(pdf_path))
            else:
                for idx, pg in enumerate(pages, start=1):
                    p = out_dir / f"{safe_prefix}_Page_{idx:02d}.jpg"
                    pg.save(p, format="JPEG", quality=94, dpi=(body.dpi, body.dpi))
                    exported_files.append(str(p))

        elif body.mode == "frame":
            c_stage = ColorToneStage()
            g_stage = GeometryStage()
            ext = "png" if body.frameFormat == "png" else "jpg"
            fmt = "PNG" if ext == "png" else "JPEG"
            for idx, it in enumerate(items, start=1):
                pil_img = render_graded_pil(it, max_edge=2600, use_proxy=False, cache_dir=catalog.cache_dir, stage_registry=stage_registry, color_stage=c_stage, geo_stage=g_stage)
                framed = render_framed_photo(
                    pil_img,
                    it,
                    frame_style=body.frameStyle,
                    bg_color=body.bgColor,
                    border_scale=body.borderScale,
                    caption=body.caption,
                    show_exif=body.showExif,
                    aspect_target=body.aspectTarget,
                    frame_index=idx,
                    drop_shadow=body.dropShadow,
                    corner_radius=body.cornerRadius,
                    font_scale=body.fontScale,
                    logo_path=body.logoPath,
                    accent_color=body.accentColor,
                    exif_layout=body.exifLayout,
                    show_camera=body.showCamera,
                    show_lens=body.showLens,
                    show_exposure=body.showExposure,
                    show_date=body.showDate,
                    custom_camera=body.customCamera,
                    custom_lens=body.customLens,
                    custom_date=body.customDate,
                )
                stem = Path(it.get("fileName") or f"photo_{idx:02d}").stem
                dest = out_dir / f"{stem}_{body.frameStyle}.{ext}"
                if fmt == "JPEG":
                    framed.save(dest, format="JPEG", quality=94)
                else:
                    framed.save(dest, format="PNG")
                exported_files.append(str(dest))

        elif body.mode == "collage":
            c_stage = ColorToneStage()
            g_stage = GeometryStage()
            imgs = [
                render_graded_pil(it, max_edge=2200, use_proxy=False, cache_dir=catalog.cache_dir, stage_registry=stage_registry, color_stage=c_stage, geo_stage=g_stage)
                for it in items[:9]
            ]
            collage_exif = (
                format_exif_stamp(
                    items[0],
                    show_camera=body.showCamera,
                    show_lens=body.showLens,
                    show_exposure=body.showExposure,
                    show_date=body.showDate,
                    custom_camera=body.customCamera,
                    custom_lens=body.customLens,
                    custom_date=body.customDate,
                )
                if body.showExif
                else ""
            )
            collage_img = render_social_collage(
                imgs,
                template=body.collageTemplate,
                aspect=body.collageAspect,
                bg_color=body.bgColor,
                bg_mode=body.collageBgMode,
                fit_mode=body.collageFitMode,
                margin_pct=body.marginPct,
                gutter_pct=body.gutterPct,
                corner_radius=body.cornerRadius,
                drop_shadow=body.dropShadow,
                cell_border_px=body.cellBorderPx,
                header_title=body.collageHeader,
                caption=body.caption,
                font_scale=body.fontScale,
                logo_path=body.logoPath,
                exif_text=collage_exif,
                slot_offsets=body.collageSlotOffsets,
                preview=False,
            )
            ext = "png" if body.collageFormat == "png" else "jpg"
            fmt = "PNG" if ext == "png" else "JPEG"
            dest = out_dir / f"{safe_prefix}_{body.collageTemplate}.{ext}"
            if fmt == "JPEG":
                collage_img.save(dest, format="JPEG", quality=95)
            else:
                collage_img.save(dest, format="PNG")
            exported_files.append(str(dest))

        else:
            src_items = items[:12] if body.carouselLayout == "multi_strip" else items[:1]
            c_stage = ColorToneStage()
            g_stage = GeometryStage()
            imgs = [
                render_graded_pil(it, max_edge=3200, use_proxy=False, cache_dir=catalog.cache_dir, stage_registry=stage_registry, color_stage=c_stage, geo_stage=g_stage)
                for it in src_items
            ]
            slides, _ = render_instagram_carousel_slides(
                imgs,
                slide_count=body.slideCount,
                slide_aspect=body.slideAspect,
                layout_mode=body.carouselLayout,
                bg_color=body.bgColor,
                padding_pct=body.paddingPct,
                preview=False,
            )
            ext = "png" if body.carouselFormat == "png" else "jpg"
            fmt = "PNG" if ext == "png" else "JPEG"
            for idx, sl in enumerate(slides, start=1):
                dest = out_dir / f"{safe_prefix}_Slide_{idx:02d}.{ext}"
                if fmt == "JPEG":
                    sl.save(dest, format="JPEG", quality=95)
                else:
                    sl.save(dest, format="PNG")
                exported_files.append(str(dest))

        return {
            "ok": True,
            "mode": body.mode,
            "outputDir": str(out_dir),
            "files": exported_files,
            "count": len(exported_files),
        }

    # --- Phase 139–140: Pro Layout Studio v2.0 (300 DPI Export, Fonts, Brand Assets, Projects & Templates) ---

    @app.post("/api/print/pro-layout/export")
    async def export_pro_layout(body: dict[str, Any]) -> dict[str, Any]:
        """Export single or multi-page Pro Layout Studio document at full 300 DPI (JPEG / PNG / PDF)."""
        doc = body.get("document")
        if not isinstance(doc, dict) or not doc.get("pages"):
            raise HTTPException(status_code=400, detail="Valid layout document with pages is required")

        fmt = str(body.get("format") or "jpeg").lower()
        quality = int(body.get("quality") or 94)
        prefix = str(body.get("filenamePrefix") or "AMEZI_Layout")
        include_crop_marks = bool(body.get("includeCropMarks", False))
        raw_out = str(body.get("outputDir") or "").strip()
        out_dir = Path(raw_out) if raw_out else (root_dir / "exports" / "pro_layout")

        # Collect only catalog items referenced by any page element or blurred background
        needed_ids: set[str] = set()
        for page in doc.get("pages") or []:
            if page.get("bgPhotoItemId"):
                needed_ids.add(str(page["bgPhotoItemId"]))
            for el in page.get("elements") or []:
                if el.get("type") == "photo" and el.get("itemId"):
                    needed_ids.add(str(el["itemId"]))
                elif el.get("type") == "exif" and el.get("sourceItemId"):
                    needed_ids.add(str(el["sourceItemId"]))

        items_by_id: dict[str, dict[str, Any]] = {}
        for vid in needed_ids:
            try:
                items_by_id[vid] = catalog.get_virtual_copy(vid)
            except KeyError:
                pass

        result = await asyncio.to_thread(
            export_pro_layout_document,
            doc,
            fmt=fmt,
            quality=quality,
            output_dir=out_dir,
            prefix=prefix,
            items_by_id=items_by_id,
            cache_dir=catalog.cache_dir,
            stage_registry=stage_registry,
            font_scanner=system_font_scanner,
            brand_asset_store=brand_asset_store,
            include_crop_marks=include_crop_marks,
        )
        return {"ok": True, **result}

    @app.get("/api/print/pro-layout/fonts")
    async def list_pro_layout_fonts(refresh: bool = False) -> dict[str, Any]:
        fonts = await asyncio.to_thread(system_font_scanner.list_fonts, refresh)
        return {"fonts": fonts}

    @app.get("/api/print/pro-layout/photo/{vc_id}")
    async def get_pro_layout_photo(vc_id: str, max_edge: int = 1600, sig: str = "") -> FileResponse:
        """Serve razor-sharp graded preview (up to 2400px, Q92 4:4:4) cached per recipe signature for Pro Layout Studio."""
        try:
            item = catalog.get_virtual_copy(vc_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

        edge = max(400, min(2400, int(max_edge)))
        recipe_sig = sig or hashlib.sha1(json.dumps(item.get("recipe") or {}, sort_keys=True).encode("utf-8")).hexdigest()[:12]
        safe_sig = re.sub(r"[^A-Za-z0-9_-]+", "_", recipe_sig)[:24]
        prev_dir = catalog.cache_dir / "pro_layout_previews"
        prev_dir.mkdir(parents=True, exist_ok=True)
        cache_path = prev_dir / f"{vc_id}_{safe_sig}_{edge}.jpg"

        if not cache_path.exists() or cache_path.stat().st_size == 0:
            def _render_and_save() -> None:
                from app.core.print_studio import render_graded_pil
                im = render_graded_pil(
                    item,
                    max_edge=edge,
                    use_proxy=edge <= 1800,
                    cache_dir=catalog.cache_dir,
                    stage_registry=stage_registry,
                )
                tmp = cache_path.with_suffix(".jpg.tmp")
                im.convert("RGB").save(str(tmp), format="JPEG", quality=92, subsampling=0)
                tmp.replace(cache_path)

            await asyncio.to_thread(_render_and_save)

        return FileResponse(
            str(cache_path),
            media_type="image/jpeg",
            headers={"Cache-Control": "public, max-age=86400, immutable"},
        )

    @app.get("/api/print/pro-layout/fonts/{font_id}/file")
    def get_pro_layout_font_file(font_id: str) -> FileResponse:
        fp = system_font_scanner.resolve_font_path(font_id)
        if fp is None:
            raise HTTPException(status_code=404, detail="Font not found")
        media = "font/otf" if fp.suffix.lower() == ".otf" else "font/ttf"
        return FileResponse(str(fp), media_type=media, headers={"Cache-Control": "public, max-age=86400"})

    @app.get("/api/print/pro-layout/assets")
    def list_pro_layout_assets() -> dict[str, Any]:
        return {"assets": brand_asset_store.list_assets()}

    @app.post("/api/print/pro-layout/assets")
    async def upload_pro_layout_asset(file: UploadFile = File(...), name: str | None = Form(default=None)) -> dict[str, Any]:
        raw = await file.read()
        try:
            return brand_asset_store.save_asset(file.filename or "logo.png", raw, name=name)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.get("/api/print/pro-layout/assets/{asset_id}/file")
    def get_pro_layout_asset_file(asset_id: str) -> FileResponse:
        fp = brand_asset_store.get_asset_path(asset_id)
        if fp is None:
            raise HTTPException(status_code=404, detail="Brand asset not found")
        ext = fp.suffix.lower()
        media = (
            "image/svg+xml" if ext == ".svg"
            else "image/webp" if ext == ".webp"
            else "image/jpeg" if ext in (".jpg", ".jpeg")
            else "image/png"
        )
        return FileResponse(str(fp), media_type=media, headers={"Cache-Control": "public, max-age=86400"})

    @app.delete("/api/print/pro-layout/assets/{asset_id}")
    def delete_pro_layout_asset(asset_id: str) -> dict[str, Any]:
        if not brand_asset_store.delete_asset(asset_id):
            raise HTTPException(status_code=404, detail="Brand asset not found")
        return {"deleted": asset_id}

    @app.get("/api/print/pro-layout/projects")
    def list_pro_layout_projects() -> dict[str, Any]:
        return {"projects": layout_project_store.list_projects()}

    @app.post("/api/print/pro-layout/projects")
    def save_pro_layout_project(body: dict[str, Any]) -> dict[str, Any]:
        name = str(body.get("name") or "").strip()
        doc = body.get("document")
        project_id = body.get("projectId")
        if not name or not isinstance(doc, dict):
            raise HTTPException(status_code=400, detail="name and document are required")
        return layout_project_store.save_project(name, doc, project_id=project_id)

    @app.delete("/api/print/pro-layout/projects/{project_id}")
    def delete_pro_layout_project(project_id: str) -> dict[str, Any]:
        if not layout_project_store.delete_project(project_id):
            raise HTTPException(status_code=404, detail="Project not found")
        return {"deleted": project_id}

    @app.get("/api/print/pro-layout/templates")
    def list_pro_layout_templates() -> dict[str, Any]:
        return {"templates": layout_template_store.list_templates()}

    @app.post("/api/print/pro-layout/templates")
    def save_pro_layout_template(body: dict[str, Any]) -> dict[str, Any]:
        name = str(body.get("name") or "").strip()
        doc = body.get("document")
        if not name or not isinstance(doc, dict):
            raise HTTPException(status_code=400, detail="name and document are required")
        return layout_template_store.save_template(name, doc)

    @app.delete("/api/print/pro-layout/templates/{template_id}")
    def delete_pro_layout_template(template_id: str) -> dict[str, Any]:
        if not layout_template_store.delete_template(template_id):
            raise HTTPException(status_code=404, detail="Template not found")
        return {"deleted": template_id}

    # --- Phase 51: Pro Backdrop Studio (Overlays, Direct Print, Hot Folder, Immich Album QR & Automation) ---

    @app.get("/api/backdrop/config")
    def get_backdrop_config() -> dict[str, Any]:
        return {"config": backdrop_manager.get_config().model_dump()}

    @app.put("/api/backdrop/config")
    def put_backdrop_config(cfg: BackdropConfig) -> dict[str, Any]:
        saved = backdrop_manager.save_config(cfg)
        return {"config": saved.model_dump()}

    @app.get("/api/backdrop/overlays")
    def list_backdrop_overlays() -> dict[str, Any]:
        return {"overlays": backdrop_manager.list_overlays()}

    @app.post("/api/backdrop/overlays/upload")
    async def upload_backdrop_overlay(file: UploadFile = File(...)) -> dict[str, Any]:
        content = await file.read()
        if not content:
            raise HTTPException(status_code=400, detail="Empty overlay file")
        try:
            meta = backdrop_manager.save_overlay(file.filename or "overlay.png", content)
            return {"ok": True, "overlay": meta}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid overlay image: {exc}") from exc

    @app.get("/api/backdrop/overlays/{name}")
    def get_backdrop_overlay_file(name: str) -> FileResponse:
        p = backdrop_manager.get_overlay_path(name)
        if p is None:
            raise HTTPException(status_code=404, detail="Overlay not found")
        return FileResponse(str(p))

    @app.delete("/api/backdrop/overlays/{name}")
    def delete_backdrop_overlay(name: str) -> dict[str, Any]:
        if not backdrop_manager.delete_overlay(name):
            raise HTTPException(status_code=404, detail="Overlay not found")
        return {"ok": True, "deleted": name}

    @app.get("/api/backdrop/printers")
    def get_backdrop_printers() -> dict[str, Any]:
        return {"printers": list_windows_printers()}

    @app.post("/api/backdrop/preview")
    def preview_backdrop_photo(body: BackdropPreviewReq) -> Response:
        try:
            jpg = backdrop_manager.render_preview_jpeg(
                body.vcId,
                cfg=body.config,
                framing=body.framing,
                max_edge=max(400, min(2048, int(body.maxEdge))),
            )
            return Response(content=jpg, media_type="image/jpeg")
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    @app.post("/api/backdrop/process")
    def process_backdrop_photo(body: BackdropProcessReq) -> dict[str, Any]:
        try:
            rec = backdrop_manager.process_photo(
                body.vcId,
                cfg_override=body.config,
                framing=body.framing,
                do_export=body.doExport,
                do_print=body.doPrint,
                do_immich=body.doImmich,
                copies_override=body.copies,
                trigger="manual",
            )
            return {"ok": len(rec["errors"]) == 0, "job": rec}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    @app.get("/api/backdrop/history")
    def get_backdrop_history() -> dict[str, Any]:
        return {"history": backdrop_manager.get_history()}

    @app.post("/api/backdrop/reprint/{job_id}")
    def reprint_backdrop_job(job_id: str, body: BackdropReprintReq | None = None) -> dict[str, Any]:
        try:
            rec = backdrop_manager.reprint_job(job_id, copies=(body.copies if body else None))
            return {"ok": len(rec["errors"]) == 0, "job": rec}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/backdrop/immich/test")
    def backdrop_immich_test(body: ImmichConnReq) -> dict[str, Any]:
        return test_immich_connection(body.serverUrl, body.apiKey)

    @app.post("/api/backdrop/immich/albums")
    def backdrop_immich_albums(body: ImmichConnReq) -> dict[str, Any]:
        try:
            return {"ok": True, "albums": list_immich_albums(body.serverUrl, body.apiKey)}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/backdrop/immich/albums/create")
    def backdrop_immich_create_album(body: ImmichConnReq) -> dict[str, Any]:
        try:
            alb = create_immich_album(body.serverUrl, body.apiKey, body.albumName)
            share_url = ensure_immich_shared_album_link(body.serverUrl, body.apiKey, alb["id"])
            return {"ok": True, "album": alb, "shareUrl": share_url}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/backdrop/immich/share-link")
    def backdrop_immich_share_link(body: ImmichConnReq) -> dict[str, Any]:
        if not body.albumId:
            raise HTTPException(status_code=400, detail="albumId is required")
        try:
            share_url = ensure_immich_shared_album_link(body.serverUrl, body.apiKey, body.albumId)
            return {"ok": True, "shareUrl": share_url}
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # --- Phase 52: SiKram Multi-Event Profiles, Photo Lab Moderation, Fast Sync & Live Display ---

    @app.get("/api/backdrop/events")
    def list_backdrop_events() -> dict[str, Any]:
        return backdrop_manager.list_events()

    @app.post("/api/backdrop/events")
    def create_backdrop_event(body: BackdropEventCreateReq) -> dict[str, Any]:
        cfg = backdrop_manager.create_event(body.eventName, body.eventDate)
        return {"ok": True, "config": cfg.model_dump(), **backdrop_manager.list_events()}

    @app.post("/api/backdrop/events/{event_id}/activate")
    def activate_backdrop_event(event_id: str) -> dict[str, Any]:
        try:
            cfg = backdrop_manager.activate_event(event_id)
            return {"ok": True, "config": cfg.model_dump(), **backdrop_manager.list_events()}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.delete("/api/backdrop/events/{event_id}")
    def delete_backdrop_event(event_id: str) -> dict[str, Any]:
        if not backdrop_manager.delete_event(event_id):
            raise HTTPException(status_code=400, detail="Cannot delete event (not found or last remaining event)")
        return {"ok": True, "config": backdrop_manager.get_config().model_dump(), **backdrop_manager.list_events()}

    @app.get("/api/backdrop/queue")
    def get_backdrop_queue(status: str | None = None) -> dict[str, Any]:
        return {"queue": backdrop_manager.get_queue(status=status)}

    @app.post("/api/backdrop/queue/{queue_id}/approve")
    def approve_backdrop_queue_item(queue_id: str, body: BackdropApproveReq | None = None) -> dict[str, Any]:
        try:
            res = backdrop_manager.approve_queue_item(
                queue_id,
                framing=body.framing if body else None,
                do_export=body.doExport if body else None,
                do_print=body.doPrint if body else None,
                do_immich=body.doImmich if body else None,
                copies=body.copies if body else None,
            )
            return {"ok": True, **res}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.post("/api/backdrop/queue/{queue_id}/reject")
    def reject_backdrop_queue_item(queue_id: str) -> dict[str, Any]:
        try:
            item = backdrop_manager.reject_queue_item(queue_id)
            return {"ok": True, "queueItem": item}
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @app.get("/api/backdrop/fast-sync/status")
    def get_backdrop_fast_sync_status() -> dict[str, Any]:
        return backdrop_manager.get_fast_sync_status()

    @app.post("/api/backdrop/fast-sync/start")
    def start_backdrop_fast_sync(body: BackdropFastSyncReq) -> dict[str, Any]:
        try:
            return {"ok": True, **backdrop_manager.start_fast_sync(body.folderPath)}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.post("/api/backdrop/fast-sync/stop")
    def stop_backdrop_fast_sync() -> dict[str, Any]:
        return {"ok": True, **backdrop_manager.stop_fast_sync()}

    @app.get("/api/backdrop/renders/{filename}")
    def get_backdrop_render_file(filename: str) -> FileResponse:
        p = backdrop_manager.get_render_path(filename)
        if p is None:
            raise HTTPException(status_code=404, detail="Rendered photo not found")
        return FileResponse(str(p), media_type="image/jpeg")

    @app.get("/api/backdrop/slideshow/feed")
    def get_backdrop_slideshow_feed() -> dict[str, Any]:
        return backdrop_manager.get_slideshow_feed()

    @app.post("/api/mobile/offload-ai")
    async def mobile_offload_ai(
        file: UploadFile = File(...),
        mode: str = Form("portrait_retouch"),
        strength: float = Form(0.65),
    ) -> Response:
        """Phase 77 Hybrid Mobile AI Offload: runs Desktop GPU/ONNX AI stages for AMEZI Lumina Mobile."""
        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Empty image upload")
        try:
            pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Invalid image: {exc}") from exc

        arr = np.asarray(pil_img, dtype=np.float32) / 255.0
        s = float(max(0.0, min(1.0, strength)))
        rec = EditRecipe()
        m = (mode or "portrait_retouch").strip().lower()
        if m == "ai_denoise":
            rec.aiDenoise.enabled = True
            rec.aiDenoise.luminance = max(0.25, s)
            rec.aiDenoise.color = max(0.35, s)
            rec.aiDenoise.detailRecovery = 0.45
        elif m == "relight":
            rec.relighting.enabled = True
            rec.relighting.keyIntensity = max(0.3, s)
            rec.relighting.fillIntensity = 0.25
        else:
            rec.retouch.enabled = True
            rec.retouch.skinSmooth = max(0.25, s * 0.75)
            rec.retouch.blemishRemoval = max(0.25, s * 0.75)
            rec.retouch.evenSkinTone = max(0.15, s * 0.45)
            rec.retouch.eyeBrighten = 0.22

        ctx = PipelineContext(metadata={"is_linear_raw": False, "model_registry": model_registry})
        out_arr = stage_registry.run_all(arr, rec, ctx)
        out_u8 = np.clip(out_arr * 255.0, 0, 255).astype(np.uint8)
        out_buf = io.BytesIO()
        Image.fromarray(out_u8).save(out_buf, format="JPEG", quality=93)
        return Response(content=out_buf.getvalue(), media_type="image/jpeg")

    @app.post("/api/mobile/demosaic-raw")
    async def mobile_demosaic_raw(
        file: UploadFile = File(...),
        max_edge: int = Form(2560),
        output_format: str = Form("jpeg"),
    ) -> Response:
        """Phase 80 + Phase 145 Hybrid PC 16-bit RAW Demosaic v2.0:
        Decodes camera RAW (.NEF/.CR3/.CR2/.ARW/.DNG) via Capture One Engine v6
        (16-bit ProPhoto +3 EV unclipped linear scene + smooth gamut compression + As-Shot WB).
        - output_format='jpeg' (legacy): returns crisp Filmic sRGB JPEG Q94 4:4:4.
        - output_format='float16' (v2.0): returns AMZ2 binary packet containing JSON meta,
          8-bit Filmic preview JPEG, and zlib-compressed RGB16F float16 linear buffer.
        """
        import struct
        import tempfile
        import zlib
        from PIL import ImageOps
        from app.core.raw_loader import (
            extract_camera_as_shot_wb,
            is_raw_file,
            load_image_float32,
            load_raw_linear_scene,
        )

        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Empty RAW upload")

        target_max = int(max(800, min(4096, max_edge or 2560)))
        fmt = (output_format or "jpeg").strip().lower()
        suffix = Path(file.filename or "photo.dng").suffix or ".dng"
        tmp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tf:
                tf.write(raw_bytes)
                tmp_path = Path(tf.name)

            img_f32: np.ndarray | None = None
            is_linear = False
            wb_kelvin: float | None = None
            wb_tint: float | None = None

            if is_raw_file(tmp_path):
                try:
                    img_f32 = load_raw_linear_scene(tmp_path, max_edge=target_max)
                    is_linear = True
                    wb_info = extract_camera_as_shot_wb(tmp_path)
                    if wb_info:
                        wb_kelvin = float(wb_info[0])
                        wb_tint = float(wb_info[1])
                except Exception:
                    img_f32 = None

            if img_f32 is None:
                try:
                    img_f32 = load_image_float32(tmp_path, max_edge=target_max)
                    is_linear = False
                except Exception:
                    try:
                        pil_fallback = ImageOps.exif_transpose(Image.open(io.BytesIO(raw_bytes))).convert("RGB")
                        img_f32 = np.asarray(pil_fallback, dtype=np.float32) / 255.0
                        is_linear = False
                    except Exception as exc:
                        raise HTTPException(status_code=400, detail=f"Unable to decode RAW/image: {exc}") from exc

            h, w = img_f32.shape[:2]
            if max(w, h) > target_max:
                scale = target_max / float(max(w, h))
                nw = max(1, int(round(w * scale)))
                nh = max(1, int(round(h * scale)))
                img_f32 = cv2.resize(img_f32, (nw, nh), interpolation=cv2.INTER_AREA if scale < 0.5 else cv2.INTER_LANCZOS4)
                h, w = img_f32.shape[:2]

            # Build crisp 8-bit Filmic sRGB preview JPEG for thumbnails / fallback
            if is_linear:
                # Filmic shoulder compression matching Capture One Engine v6 (knee=0.76) -> sRGB OETF
                lin_pos = np.maximum(img_f32, 0.0)
                mx = np.max(lin_pos, axis=-1, keepdims=True)
                knee = 0.76
                excess = np.maximum(mx - knee, 0.0)
                comp_mx = knee + (1.0 - knee) * (excess / (excess + (1.0 - knee) + 1e-6))
                scale_f = np.where(mx > knee, comp_mx / np.maximum(mx, 1e-6), 1.0)
                filmic = np.clip(lin_pos * scale_f, 0.0, 1.0)
                srgb_prev = np.where(filmic <= 0.0031308, filmic * 12.92, 1.055 * np.power(filmic, 1.0 / 2.4) - 0.055)
                rgb8 = np.clip(np.round(srgb_prev * 255.0), 0, 255).astype(np.uint8)
            else:
                rgb8 = np.clip(np.round(np.clip(img_f32, 0.0, 1.0) * 255.0), 0, 255).astype(np.uint8)

            prev_buf = io.BytesIO()
            Image.fromarray(rgb8, mode="RGB").save(prev_buf, format="JPEG", quality=93, subsampling=0)
            preview_jpeg = prev_buf.getvalue()

            if fmt != "float16":
                return Response(
                    content=preview_jpeg,
                    media_type="image/jpeg",
                    headers={"X-Amezi-Raw-Source": "pc_demosaic"},
                )

            # Pack AMZ2 binary packet: [4B "AMZ2"][4B LE meta_len][JSON meta][preview_jpeg][zlib RGB16F]
            f16_bytes = np.ascontiguousarray(np.clip(img_f32, 0.0, 65000.0).astype(np.float16)).tobytes()
            f16_zlib = zlib.compress(f16_bytes, level=4)
            meta_bytes = json.dumps(
                {
                    "width": int(w),
                    "height": int(h),
                    "channels": 3,
                    "isLinear": bool(is_linear),
                    "compressed": "zlib",
                    "previewJpegLen": len(preview_jpeg),
                    "wbKelvin": wb_kelvin,
                    "wbTint": wb_tint,
                    "engine": "capture_one_v6_16bit",
                }
            ).encode("utf-8")
            packet = b"AMZ2" + struct.pack("<I", len(meta_bytes)) + meta_bytes + preview_jpeg + f16_zlib
            return Response(
                content=packet,
                media_type="application/octet-stream",
                headers={
                    "X-Amezi-Raw-Source": "pc_demosaic",
                    "X-Amezi-Raw-Format": "amz2_rgb16f",
                },
            )
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass

    @app.get("/api/mobile/sync/status")
    def mobile_sync_status(request: Request) -> dict[str, Any]:
        port = request.url.port or 8765
        return mobile_sync_manager.status(port=port, pin_enabled=bool(access_pin))

    @app.post("/api/mobile/sync/config")
    def mobile_sync_update_config(body: MobileSyncConfigReq, request: Request) -> dict[str, Any]:
        mobile_sync_manager.update_config(
            dest_folder=body.destFolder,
            organize_by_date=body.organizeByDate,
            auto_collection=body.autoCollection,
            skip_duplicates=body.skipDuplicates,
            session_name=body.sessionName,
        )
        port = request.url.port or 8765
        return mobile_sync_manager.status(port=port, pin_enabled=bool(access_pin))

    @app.post("/api/mobile/upload-photo")
    async def mobile_upload_photo(
        file: UploadFile = File(...),
        recipe_json: str = Form(""),
        pick_flag: str = Form("none"),
        rating: int = Form(0),
        device_name: str = Form("AMEZI Mobile"),
        is_baked: bool = Form(False),
    ) -> dict[str, Any]:
        """Phase 81 Mobile-to-PC Live Upload: receives RAW/JPEG + EditRecipe + Pick/Rating into PC Catalog."""
        raw_bytes = await file.read()
        if not raw_bytes:
            raise HTTPException(status_code=400, detail="Empty photo upload")
        try:
            return await mobile_sync_manager.receive_upload(
                file_bytes=raw_bytes,
                file_name=file.filename or "MobilePhoto.jpg",
                recipe_json=recipe_json or None,
                pick_flag=pick_flag,
                rating=rating,
                device_name=device_name,
                is_baked=is_baked,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @app.get("/api/mobile/sync/events")
    async def mobile_sync_events() -> StreamingResponse:
        q = mobile_sync_manager.subscribe()

        async def gen():
            try:
                yield f"data: {json.dumps({'type': 'connected'})}\n\n"
                while True:
                    try:
                        ev = await asyncio.wait_for(q.get(), timeout=20.0)
                        yield f"data: {json.dumps(ev)}\n\n"
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                mobile_sync_manager.unsubscribe(q)

        return StreamingResponse(gen(), media_type="text/event-stream")

    @app.get("/api/mobile/usb/devices")
    def mobile_usb_devices() -> dict[str, Any]:
        return {"devices": mobile_sync_manager.detect_usb_android_devices()}

    @app.post("/api/mobile/usb/pull")
    async def mobile_usb_pull(body: MobileUsbPullReq) -> dict[str, Any]:
        if not body.deviceName.strip():
            raise HTTPException(status_code=400, detail="deviceName is required")
        try:
            return await mobile_sync_manager.pull_from_usb_android(
                device_name=body.deviceName.strip(),
                folder_hint=body.folderHint,
                max_files=body.maxFiles,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    # Single-Port Studio Server: serve built React SPA (supports PyInstaller frozen bundle & dev repo)
    repo_root = Path(__file__).resolve().parents[2]
    frozen_meipass = getattr(sys, "_MEIPASS", None)
    dist_candidates = [
        Path(frozen_meipass) / "frontend_dist" if frozen_meipass else None,
        Path(sys.executable).resolve().parent / "frontend_dist" if getattr(sys, "frozen", False) else None,
        repo_root / "apps" / "desktop" / "dist",
    ]
    dist_dir = next(
        (p for p in dist_candidates if p is not None and (p / "index.html").exists()),
        repo_root / "apps" / "desktop" / "dist",
    )
    assets_dir = dist_dir / "assets"

    no_cache_headers = {
        "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
        "Pragma": "no-cache",
    }

    @app.get("/backdrop-display", include_in_schema=False)
    def serve_backdrop_display() -> Response:
        if dist_dir.exists() and (dist_dir / "index.html").exists():
            return FileResponse(str(dist_dir / "index.html"), headers=no_cache_headers)
        return HTMLResponse(
            "<!doctype html><html><head><meta charset='utf-8'><title>AMEZI Live Backdrop Display</title></head>"
            "<body style='margin:0;background:#000;color:#fff;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh'>"
            "<div>AMEZI Lumina Live Backdrop Display — Feed ready at /api/backdrop/slideshow/feed</div></body></html>"
        )

    if dist_dir.exists() and (dist_dir / "index.html").exists():
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        def serve_spa(full_path: str) -> FileResponse:
            candidate = dist_dir / full_path
            if full_path and candidate.is_file():
                if candidate.name == "index.html":
                    return FileResponse(str(candidate), headers=no_cache_headers)
                return FileResponse(str(candidate))
            return FileResponse(str(dist_dir / "index.html"), headers=no_cache_headers)

    return app


app = create_app()
