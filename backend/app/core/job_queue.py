"""Pro Batch Export Worker: JPEG/WebP/PNG/TIFF8/TIFF16, Limit KB, Multi-Resize, DPI, Sharpen, ColorSpace, Metadata, Watermark."""

from __future__ import annotations

import asyncio
import gc
import io
import math
import re
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from app.core.export_16bit import encode_png16_bytes, encode_tiff16_bytes
from app.core.icc_profiles import convert_srgb_to_export_space_f32, get_icc_profile_bytes
from app.core.raw_loader import (
    get_available_ram_gb,
    is_raw_file,
    load_image_float32,
    load_raw_linear_scene,
    trim_proxy_ram_cache,
)
from app.core.recipe import EditRecipe, ExportSettings
from app.db.catalog import CatalogDB
from app.pipeline.base import PipelineContext, StageRegistry
from app.pipeline.local_masks import apply_local_masks

# Linear sRGB -> AdobeRGB (1998) matrix
SRGB_TO_ADOBERGB = np.array(
    [
        [0.715146, 0.284856, 0.000000],
        [0.000000, 1.000000, 0.000000],
        [0.000000, 0.041166, 0.958839],
    ],
    dtype=np.float32,
)

# Linear sRGB -> Display P3 matrix
SRGB_TO_DISPLAYP3 = np.array(
    [
        [0.822462, 0.177538, 0.000000],
        [0.033194, 0.966806, 0.000000],
        [0.017083, 0.072397, 0.910520],
    ],
    dtype=np.float32,
)


# Phase 117: Precomputed deterministic 64x64 TPDF (Triangular PDF) 1-LSB dithering tile
# Eliminates 8-bit staircase banding on blue skies & smooth studio backdrops in < 2ms on 24MP!
_TPDF_RNG = np.random.default_rng(2026117)
_TPDF_TILE = (
    (_TPDF_RNG.random((64, 64, 1), dtype=np.float32) + _TPDF_RNG.random((64, 64, 1), dtype=np.float32) - 1.0) * 0.5
).astype(np.float32)


def float32_to_uint8_dithered(img: np.ndarray) -> np.ndarray:
    """Convert float32 [0..1] RGB image to uint8 [0..255] with endpoint-gated 1-LSB TPDF dithering.
    Pure black (0.0 -> 0) and pure studio white (1.0 -> 255) remain bit-exact."""
    h, w = img.shape[:2]
    scaled = np.clip(img.astype(np.float32, copy=False), 0.0, 1.0) * 255.0
    tile_y = np.arange(h) & 63
    tile_x = np.arange(w) & 63
    noise = _TPDF_TILE[np.ix_(tile_y, tile_x)]
    mask = ((scaled > 0.5) & (scaled < 254.5)).astype(np.float32)
    return np.clip(np.rint(scaled + noise * mask), 0.0, 255.0).astype(np.uint8)


def _apply_watermark(img_rgb: np.ndarray, settings: ExportSettings) -> np.ndarray:
    wm = settings.watermark
    if not wm.enabled:
        return img_rgb

    h, w = img_rgb.shape[:2]
    base_rgba = Image.fromarray(np.clip(img_rgb * 255.0, 0, 255).astype(np.uint8), mode="RGB").convert("RGBA")
    overlay = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    margin = max(0, int(min(w, h) * (wm.marginPct / 100.0)))

    if wm.mode == "image" and wm.imagePath and Path(wm.imagePath).exists():
        with Image.open(wm.imagePath) as logo:
            logo_rgba = logo.convert("RGBA")
            target_w = max(8, int(w * wm.scale))
            ratio = target_w / max(1, logo_rgba.width)
            target_h = max(4, int(logo_rgba.height * ratio))
            logo_rgba = logo_rgba.resize((target_w, target_h), Image.Resampling.LANCZOS)
            alpha = logo_rgba.getchannel("A").point(lambda p: int(p * wm.opacity))
            logo_rgba.putalpha(alpha)

            pos = _compute_position(
                w, h, target_w, target_h, margin, wm.position, wm.offsetXPct, wm.offsetYPct
            )
            overlay.alpha_composite(logo_rgba, dest=pos)
    else:
        draw = ImageDraw.Draw(overlay)
        font_size = max(8, int(min(w, h) * wm.scale * 0.35))
        try:
            font = ImageFont.truetype("arial.ttf", font_size)
        except Exception:
            font = ImageFont.load_default()
        text = wm.text or "AMEZI Lumina Studio"
        bbox = draw.textbbox((0, 0), text, font=font)
        tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
        pos = _compute_position(w, h, tw, th, margin, wm.position, wm.offsetXPct, wm.offsetYPct)
        alpha_val = int(max(0, min(255, wm.opacity * 255)))
        # Subtle drop shadow for legibility
        draw.text((pos[0] + 2, pos[1] + 2), text, font=font, fill=(0, 0, 0, int(alpha_val * 0.65)))
        draw.text(pos, text, font=font, fill=(255, 255, 255, alpha_val))

    composited = Image.alpha_composite(base_rgba, overlay).convert("RGB")
    return np.asarray(composited, dtype=np.float32) / 255.0


def _compute_position(
    w: int,
    h: int,
    ow: int,
    oh: int,
    margin: int,
    position: str,
    offset_x_pct: float = 0.0,
    offset_y_pct: float = 0.0,
) -> tuple[int, int]:
    # Horizontal alignment
    if position.endswith("-left"):
        x = margin
    elif position.endswith("-right"):
        x = max(0, w - ow - margin)
    else:
        x = max(0, (w - ow) // 2)

    # Vertical alignment
    if position.startswith("top-"):
        y = margin
    elif position.startswith("bottom-"):
        y = max(0, h - oh - margin)
    else:
        y = max(0, (h - oh) // 2)

    dx = int(round((max(-50.0, min(50.0, float(offset_x_pct or 0.0))) / 100.0) * w))
    dy = int(round((max(-50.0, min(50.0, float(offset_y_pct or 0.0))) / 100.0) * h))
    x = max(0, min(max(0, w - ow), x + dx))
    y = max(0, min(max(0, h - oh), y + dy))

    return (x, y)


def _format_filename(
    template: str,
    orig_stem: str,
    seq: int,
    ext: str,
    camera: str | None = None,
    rating: int = 0,
) -> str:
    date_str = datetime.now().strftime("%Y%m%d")
    cam_clean = re.sub(r"[^A-Za-z0-9_-]+", "_", (camera or "Camera").strip()).strip("_") or "Camera"
    name = (
        (template or "{orig}_{seq}")
        .replace("{orig}", orig_stem)
        .replace("{seq}", f"{seq:04d}")
        .replace("{date}", date_str)
        .replace("{camera}", cam_clean)
        .replace("{rating}", f"{rating}star")
    )
    name = re.sub(r'[<>:"/\\|?*]+', "_", name).strip(" .") or f"{orig_stem}_{seq:04d}"
    return f"{name}.{ext}"


def _resolve_conflict_path(out_path: Path, conflict_mode: str) -> tuple[Path, bool]:
    """Return (resolved_path, should_skip)."""
    if not out_path.exists() or conflict_mode == "overwrite":
        return out_path, False
    if conflict_mode == "skip":
        return out_path, True
    # unique mode: append _1, _2, ...
    stem = out_path.stem
    suffix = out_path.suffix
    parent = out_path.parent
    counter = 1
    while True:
        cand = parent / f"{stem}_{counter}{suffix}"
        if not cand.exists():
            return cand, False
        counter += 1


def _resize_image(out: np.ndarray, settings: ExportSettings) -> np.ndarray:
    h, w = out.shape[:2]
    mode = settings.resizeMode
    # Backward compatibility: if resizeMode == "none" but resizeLongEdge is provided
    if mode == "none" and settings.resizeLongEdge is not None:
        mode = "long_edge"

    scale = 1.0
    if mode == "long_edge" and settings.resizeLongEdge:
        long_edge = max(h, w)
        scale = settings.resizeLongEdge / float(max(1, long_edge))
    elif mode == "short_edge" and settings.resizeLongEdge:
        short_edge = min(h, w)
        scale = settings.resizeLongEdge / float(max(1, short_edge))
    elif mode == "fit" and (settings.resizeWidth or settings.resizeHeight):
        tw = settings.resizeWidth or w
        th = settings.resizeHeight or h
        scale = min(tw / float(max(1, w)), th / float(max(1, h)))
    elif mode == "megapixels" and settings.resizeMegapixels:
        cur_mp = (w * h) / 1_000_000.0
        if cur_mp > 0:
            scale = math.sqrt(settings.resizeMegapixels / cur_mp)
    else:
        return out

    if settings.dontEnlarge and scale >= 1.0:
        return out
    if abs(scale - 1.0) < 1e-4:
        return out

    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    # Phase 34: Lanczos4 for crisp moderate downscale & upscale; INTER_AREA for heavy (>2.2x) downscale
    interp = cv2.INTER_AREA if scale < 0.45 else cv2.INTER_LANCZOS4
    return cv2.resize(out, (new_w, new_h), interpolation=interp)


def _build_exif_bytes(src_path: Path, settings: ExportSettings) -> bytes | None:
    if settings.metadataMode == "strip":
        return None
    exif = Image.Exif()
    if settings.metadataMode == "all":
        try:
            with Image.open(src_path) as src_img:
                src_exif = src_img.getexif()
                if src_exif:
                    exif = src_exif
        except Exception:
            exif = Image.Exif()
    if settings.copyright.strip():
        # EXIF 0x8298 is ASCII-only in Pillow; normalize © -> (c) to prevent '?' corruption
        exif[0x8298] = settings.copyright.strip().replace("©", "(c)")
    if settings.creator.strip():
        exif[0x013B] = settings.creator.strip().replace("©", "(c)")
    if len(exif) == 0:
        return None
    try:
        return exif.tobytes()
    except Exception:
        return None


def _encode_with_size_limit(
    pil_img: Image.Image,
    fmt: str,
    base_quality: int,
    limit_kb: int | None,
    dpi: int,
    exif_bytes: bytes | None,
    icc_profile: bytes | None = None,
) -> bytes:
    """Encode JPEG or WebP, binary-searching quality if limit_kb is set."""
    def _encode_q(q: int) -> bytes:
        buf = io.BytesIO()
        save_kwargs: dict[str, Any] = {"quality": q, "dpi": (dpi, dpi)}
        if fmt == "JPEG":
            save_kwargs["subsampling"] = 0 if q >= 90 else 2
        if exif_bytes:
            save_kwargs["exif"] = exif_bytes
        if icc_profile:
            save_kwargs["icc_profile"] = icc_profile
        pil_img.save(buf, format=fmt, **save_kwargs)
        return buf.getvalue()

    data = _encode_q(base_quality)
    if not limit_kb:
        return data
    limit_bytes = limit_kb * 1024
    if len(data) <= limit_bytes:
        return data

    lo, hi = 20, max(20, base_quality - 1)
    best = _encode_q(lo)
    if len(best) > limit_bytes:
        return best
    while lo <= hi:
        mid = (lo + hi) // 2
        cand = _encode_q(mid)
        if len(cand) <= limit_bytes:
            best = cand
            lo = mid + 1
        else:
            hi = mid - 1
    return best


def _recipe_uses_heavy_ai(recipe: EditRecipe) -> bool:
    """Return True if the recipe enables any heavy neural/AI stage that allocates large tensors."""
    return bool(
        getattr(recipe.aiDenoise, "enabled", False)
        or getattr(recipe.faceReshape, "enabled", False)
        or getattr(recipe.bodyReshape, "enabled", False)
        or getattr(recipe.retouch, "enabled", False)
        or getattr(recipe.makeup, "enabled", False)
        or getattr(recipe.backdrop, "enabled", False)
        or getattr(recipe.sky, "enabled", False)
        or getattr(recipe.relighting, "enabled", False)
        or getattr(recipe.lensBlur, "enabled", False)
    )


def _compute_safe_concurrency(
    recipes: list[ExportSettings],
    items: list[dict[str, Any]] | None = None,
    avail_ram_gb: float | None = None,
) -> int:
    """
    Phase 49 Smart Auto-RAM Concurrency:
    Dynamically caps parallel export workers based on real free system RAM and active AI/2x stages
    to prevent 4-10 GB RAM spikes during batch export.
    """
    requested = max(1, min(4, max((int(getattr(r, "concurrency", 3)) for r in recipes), default=3)))
    if any(getattr(r, "aiUpscale", "none") == "2x" for r in recipes):
        return 1
    if items:
        for it in items:
            try:
                rec = EditRecipe.model_validate(it["recipe"])
                if _recipe_uses_heavy_ai(rec):
                    return 1
            except Exception:
                pass

    ram_gb = get_available_ram_gb() if avail_ram_gb is None else float(avail_ram_gb)
    if ram_gb < 4.5:
        return 1
    if ram_gb < 9.0:
        return min(requested, 2)
    return min(requested, 3)


def _compute_decode_max_edge(recipe: EditRecipe, recipes: list[ExportSettings]) -> int | None:
    """
    Phase 49 Crop-Aware Early Smart Resize:
    When ALL export recipes use bounded dimensions (long_edge / short_edge / fit) and none use 2x AI upscale,
    compute a safe decode max_edge that accounts for the photo's crop factor + 1.25x safety margin (min 2048px).
    Returns None (100% full-res decode) if any recipe exports full-res, megapixels, 2x upscale, or tight crop.
    """
    if not recipes:
        return None

    max_target = 0
    for s in recipes:
        if getattr(s, "aiUpscale", "none") == "2x":
            return None
        mode = getattr(s, "resizeMode", "none")
        if mode == "long_edge":
            target = int(getattr(s, "resizeLongEdge", 0) or 0)
        elif mode == "short_edge":
            # Conservatively cover 3:2 / 16:9 aspect ratios from short edge
            target = int(math.ceil(int(getattr(s, "resizeShortEdge", 0) or 0) * 1.65))
        elif mode == "fit":
            target = max(int(getattr(s, "resizeWidth", 0) or 0), int(getattr(s, "resizeHeight", 0) or 0))
        else:
            # "none" (Full-Res) or "megapixels" -> always decode full sensor resolution
            return None
        if target <= 0:
            return None
        max_target = max(max_target, target)

    crop = getattr(recipe, "crop", None)
    crop_w = float(getattr(crop, "w", 1.0) or 1.0) if crop is not None else 1.0
    crop_h = float(getattr(crop, "h", 1.0) or 1.0) if crop is not None else 1.0
    min_crop = max(0.1, min(1.0, crop_w, crop_h))

    angle = abs(float(getattr(crop, "angle", 0.0) or 0.0)) if crop is not None else 0.0
    rot_margin = 1.15 if angle > 0.5 else 1.0

    needed = int(math.ceil((max_target / min_crop) * 1.25 * rot_margin))
    needed = max(2048, needed)
    if needed >= 5600:
        return None
    return needed


def _resolve_output_path(item: dict[str, Any], settings: ExportSettings, seq: int) -> tuple[Path, bool]:
    src_path = Path(item["filePath"])
    out_dir = src_path.parent if getattr(settings, "sameFolderAsOriginal", False) else Path(settings.outputDir)
    if settings.subfolder and settings.subfolder.strip():
        sub = settings.subfolder.strip().replace("{date}", datetime.now().strftime("%Y%m%d"))
        sub = re.sub(r'[<>:"|?*]+', "_", sub)
        out_dir = out_dir / sub
    if getattr(settings, "recipeLabel", None) and str(settings.recipeLabel).strip():
        rsub = re.sub(r'[<>:"/\\|?*]+', "_", str(settings.recipeLabel).strip())
        if rsub:
            out_dir = out_dir / rsub
    out_dir.mkdir(parents=True, exist_ok=True)

    ext_map = {"jpeg": "jpg", "webp": "webp", "png": "png", "png16": "png", "tiff8": "tiff", "tiff16": "tiff"}
    ext = ext_map.get(settings.format, "jpg")
    effective_seq = settings.seqStart + max(0, seq - 1)
    raw_out_path = out_dir / _format_filename(
        settings.filenameTemplate,
        src_path.stem,
        effective_seq,
        ext,
        camera=item.get("cameraModel"),
        rating=int(item.get("rating") or 0),
    )
    return _resolve_conflict_path(raw_out_path, settings.conflictMode)


def _render_developed_image(
    item: dict[str, Any],
    recipe: EditRecipe,
    registry: StageRegistry,
    cache_dir: Path | None = None,
    decode_max_edge: int | None = None,
) -> np.ndarray:
    """Decode source image once and run full Develop + AI pipeline with immediate memory release."""
    src_path = Path(item["filePath"])
    if is_raw_file(src_path):
        from app.core.studio_settings import load_studio_settings

        auto_raw_sharp = (
            load_studio_settings(cache_dir.parent / "settings.json").autoRawCaptureSharpening
            if cache_dir is not None
            else True
        )
        img = load_raw_linear_scene(src_path, max_edge=decode_max_edge, raw_settings=recipe.raw)
        ctx = PipelineContext(
            image_hash=item["fileHash"],
            metadata={
                "src_path": str(src_path),
                "cache_dir": str(cache_dir) if cache_dir else "",
                "is_linear_raw": True,
                "auto_raw_capture_sharpening": auto_raw_sharp,
                "lens_model": item.get("lensModel"),
                "camera_model": item.get("cameraModel"),
                "focal_length": item.get("focalLength"),
                "aperture": item.get("aperture"),
            },
        )
        out = registry._stages["spot_heal"].run(img, recipe, ctx)
        del img
        out = registry._stages["geometry"].run(out, recipe, ctx)
        out = registry._stages["color_tone"].run(out, recipe, ctx)
        # ColorToneStage outputs perceptual sRGB [0, 1]; clear is_linear_raw so downstream AI stages match Develop 100% WYSIWYG!
        ctx.metadata["is_linear_raw"] = False
        out = registry._stages["ai_denoise"].run(out, recipe, ctx)
        out = registry._stages["face_parse"].run(out, recipe, ctx)
        out = registry._stages["face_reshape"].run(out, recipe, ctx)
        out = registry._stages["body_reshape"].run(out, recipe, ctx)
        out = registry._stages["skin_retouch"].run(out, recipe, ctx)
        out = registry._stages["makeup"].run(out, recipe, ctx)
        out = registry._stages["backdrop_replace"].run(out, recipe, ctx)
        out = registry._stages["sky_replace"].run(out, recipe, ctx)
        out = registry._stages["relighting"].run(out, recipe, ctx)
        out = registry._stages["lens_blur"].run(out, recipe, ctx)
        out = registry._stages["color_transfer"].run(out, recipe, ctx)
        if recipe.masks:
            out = apply_local_masks(out, recipe.masks, ctx.masks)
        ctx.masks.clear()
        del ctx
        return out

    img = load_image_float32(src_path, max_edge=decode_max_edge, raw_settings=recipe.raw)
    ctx = PipelineContext(
        image_hash=item["fileHash"],
        metadata={
            "src_path": str(src_path),
            "cache_dir": str(cache_dir) if cache_dir else "",
            "is_linear_raw": False,
            "lens_model": item.get("lensModel"),
            "camera_model": item.get("cameraModel"),
            "focal_length": item.get("focalLength"),
            "aperture": item.get("aperture"),
        },
    )
    out = registry.run_all(img, recipe, ctx)
    del img
    if recipe.masks:
        out = apply_local_masks(out, recipe.masks, ctx.masks)
    ctx.masks.clear()
    del ctx
    return out


def _finalize_and_save_recipe(
    developed_img: np.ndarray,
    src_path: Path,
    out_path: Path,
    settings: ExportSettings,
    registry: StageRegistry,
    *,
    copy_input: bool = False,
) -> Path:
    """Apply recipe-specific 2x Upscale, Resize, Output Sharpen, ColorSpace, Watermark, and Encode/Save."""
    out = developed_img.copy() if copy_input else developed_img

    # 0. Phase 21: AI 2x Super-Resolution Upscale (before resize/sharpening/watermark)
    if settings.aiUpscale == "2x":
        from app.pipeline.ai_upscale import upscale_2x

        lens_blur_stage = registry._stages.get("lens_blur")
        model_reg = getattr(lens_blur_stage, "registry", None)
        out = upscale_2x(out, model_reg)

    # 1. Image Sizing (Long Edge / Short Edge / Fit WxH / Megapixels)
    out = _resize_image(out, settings)

    # 2. Phase 34: Luminance-Only Halo-Suppressed Output Sharpening (Media x Amount)
    if settings.outputSharpening != "none":
        from app.pipeline.color_tone import apply_capture_one_sharpen

        base_amt = {
            "screen": 24.0,
            "print": 40.0,
            "glossy": 36.0,
            "matte": 48.0,
        }.get(settings.outputSharpening, 24.0)
        mult = {"low": 0.65, "standard": 1.0, "high": 1.45}.get(settings.sharpeningAmount, 1.0)
        radius = 0.85 if settings.outputSharpening == "screen" else 1.20
        out = apply_capture_one_sharpen(
            out,
            amount=min(100.0, base_amt * mult),
            radius=radius,
            threshold=10.0,
            halo_suppression=50.0,
        )

    # 3. Color Space transform (exact float32 sRGB -> DisplayP3 / AdobeRGB / ProPhotoRGB)
    out = convert_srgb_to_export_space_f32(out, settings.colorSpace)
    icc_bytes = get_icc_profile_bytes(settings.colorSpace)

    # 4. Watermark
    out = _apply_watermark(out, settings)

    exif_bytes = _build_exif_bytes(src_path, settings)

    # 5. Encode & Save (True 16-bit TIFF16 / PNG16 with embedded ICC + DPI + Lossless Compression)
    if settings.format == "tiff16":
        u16_rgb = np.clip(np.round(out * 65535.0), 0, 65535).astype(np.uint16)
        tiff_bytes = encode_tiff16_bytes(
            u16_rgb,
            dpi=settings.dpi,
            icc_profile=icc_bytes,
            copyright_text=settings.copyright or None,
            compress=True,
        )
        out_path.write_bytes(tiff_bytes)
        del u16_rgb, tiff_bytes
    elif settings.format == "png16":
        u16_rgb = np.clip(np.round(out * 65535.0), 0, 65535).astype(np.uint16)
        png16_bytes = encode_png16_bytes(
            u16_rgb,
            dpi=settings.dpi,
            icc_profile=icc_bytes,
            icc_name=settings.colorSpace,
            exif_bytes=exif_bytes,
        )
        out_path.write_bytes(png16_bytes)
        del u16_rgb, png16_bytes
    elif settings.format == "tiff8":
        u8 = float32_to_uint8_dithered(out)
        save_kw: dict[str, Any] = {"dpi": (settings.dpi, settings.dpi), "icc_profile": icc_bytes}
        if exif_bytes:
            save_kw["exif"] = exif_bytes
        Image.fromarray(u8, mode="RGB").save(out_path, format="TIFF", **save_kw)
        del u8
    elif settings.format == "png":
        u8 = float32_to_uint8_dithered(out)
        Image.fromarray(u8, mode="RGB").save(
            out_path, format="PNG", dpi=(settings.dpi, settings.dpi), icc_profile=icc_bytes
        )
        del u8
    elif settings.format == "webp":
        u8 = float32_to_uint8_dithered(out)
        raw_bytes = _encode_with_size_limit(
            Image.fromarray(u8, mode="RGB"),
            "WEBP",
            settings.quality,
            settings.limitFileSizeKb,
            settings.dpi,
            exif_bytes,
            icc_profile=icc_bytes,
        )
        out_path.write_bytes(raw_bytes)
        del u8, raw_bytes
    else:
        u8 = float32_to_uint8_dithered(out)
        raw_bytes = _encode_with_size_limit(
            Image.fromarray(u8, mode="RGB"),
            "JPEG",
            settings.quality,
            settings.limitFileSizeKb,
            settings.dpi,
            exif_bytes,
            icc_profile=icc_bytes,
        )
        out_path.write_bytes(raw_bytes)
        del u8, raw_bytes

    del out
    return out_path


def export_single_item(
    item: dict[str, Any],
    settings: ExportSettings,
    registry: StageRegistry,
    seq: int,
    cache_dir: Path | None = None,
) -> Path:
    out_path, should_skip = _resolve_output_path(item, settings, seq)
    if should_skip:
        return out_path

    src_path = Path(item["filePath"])
    recipe = EditRecipe.model_validate(item["recipe"])
    decode_max_edge = _compute_decode_max_edge(recipe, [settings])
    developed = _render_developed_image(
        item,
        recipe,
        registry,
        cache_dir=cache_dir,
        decode_max_edge=decode_max_edge,
    )
    try:
        return _finalize_and_save_recipe(
            developed,
            src_path,
            out_path,
            settings,
            registry,
            copy_input=False,
        )
    finally:
        del developed
        gc.collect()


class BatchJobManager:
    def __init__(self, catalog: CatalogDB, registry: StageRegistry) -> None:
        self.catalog = catalog
        self.registry = registry
        self.jobs: dict[str, dict[str, Any]] = {}
        self._cancel_flags: set[str] = set()
        self._listeners: set[asyncio.Queue[dict[str, Any]]] = set()

    def cancel_job(self, job_id: str) -> bool:
        if job_id not in self.jobs:
            return False
        self._cancel_flags.add(job_id)
        return True

    def has_active_jobs(self) -> bool:
        """Return True while any batch export job is queued or running (used to auto-pause background preview gen)."""
        return any(j.get("status") in ("queued", "running") for j in self.jobs.values())

    def subscribe(self) -> asyncio.Queue[dict[str, Any]]:
        q: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        self._listeners.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[dict[str, Any]]) -> None:
        self._listeners.discard(q)

    async def _broadcast(self, payload: dict[str, Any]) -> None:
        for q in list(self._listeners):
            await q.put(payload)

    def create_job(self, vc_ids: list[str], total_override: int | None = None) -> dict[str, Any]:
        job_id = str(uuid.uuid4())
        state: dict[str, Any] = {
            "jobId": job_id,
            "status": "queued",
            "current": 0,
            "total": total_override if total_override is not None else len(vc_ids),
            "filename": "",
            "etaMs": 0,
            "outputs": [],
            "errors": [],
        }
        self.jobs[job_id] = state
        return state

    async def start_batch_export(self, vc_ids: list[str], settings: ExportSettings) -> dict[str, Any]:
        state = self.create_job(vc_ids)
        asyncio.create_task(self.run_job(state["jobId"], vc_ids, settings))
        return state

    async def run_job(self, job_id: str, vc_ids: list[str], settings: ExportSettings) -> None:
        await self.run_multi_recipe_job(job_id, vc_ids, [settings])

    async def run_multi_recipe_job(
        self,
        job_id: str,
        vc_ids: list[str],
        recipes: list[ExportSettings],
    ) -> None:
        state = self.jobs[job_id]
        state["status"] = "running"
        t0 = time.perf_counter()
        await self._broadcast(dict(state))

        avail_ram = get_available_ram_gb()
        if avail_ram < 6.0:
            trim_proxy_ram_cache(keep_items=2)

        sample_items: list[dict[str, Any]] = []
        for vid in vc_ids[:16]:
            try:
                sample_items.append(self.catalog.get_virtual_copy(vid))
            except Exception:
                pass
        max_workers = _compute_safe_concurrency(recipes, sample_items, avail_ram_gb=avail_ram)
        sem = asyncio.Semaphore(max_workers)

        total_tasks = len(vc_ids) * len(recipes)
        state["total"] = total_tasks
        completed_cnt = 0

        async def _advance_progress() -> None:
            nonlocal completed_cnt
            completed_cnt += 1
            state["current"] = completed_cnt
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            per_item = elapsed_ms / max(1, completed_cnt)
            state["etaMs"] = int(per_item * max(0, total_tasks - completed_cnt))
            await self._broadcast(dict(state))

        async def _worker_photo(seq: int, vc_id: str) -> None:
            async with sem:
                if job_id in self._cancel_flags:
                    return
                try:
                    item = self.catalog.get_virtual_copy(vc_id)
                except Exception as exc:
                    for _ in recipes:
                        state["errors"].append({"id": vc_id, "error": str(exc)})
                        await _advance_progress()
                    return

                # Resolve output paths for all recipes first so skipped recipes don't trigger a decode
                active_targets: list[tuple[ExportSettings, Path]] = []
                for rec in recipes:
                    if job_id in self._cancel_flags:
                        return
                    try:
                        out_p, should_skip = _resolve_output_path(item, rec, seq)
                        if should_skip:
                            state["outputs"].append(str(out_p))
                            await _advance_progress()
                        else:
                            active_targets.append((rec, out_p))
                    except Exception as exc:
                        state["errors"].append({"id": vc_id, "error": str(exc)})
                        await _advance_progress()

                if not active_targets:
                    return

                src_path = Path(item["filePath"])
                recipe_obj = EditRecipe.model_validate(item["recipe"])
                active_settings = [r for r, _ in active_targets]
                decode_max_edge = _compute_decode_max_edge(recipe_obj, active_settings)

                first_label = (
                    f"[{active_targets[0][0].recipeLabel}] "
                    if getattr(active_targets[0][0], "recipeLabel", None)
                    else ""
                )
                state["filename"] = f"{first_label}{item['fileName']}"

                developed: np.ndarray | None = None
                try:
                    # Single-Pass Multi-Recipe: decode + develop ONCE per photo, fan out to all recipes!
                    developed = await asyncio.to_thread(
                        _render_developed_image,
                        item,
                        recipe_obj,
                        self.registry,
                        self.catalog.cache_dir,
                        decode_max_edge,
                    )
                except Exception as exc:
                    for _ in active_targets:
                        msg = str(exc)
                        if msg.startswith("b'") and msg.endswith("'"):
                            msg = msg[2:-1]
                        state["errors"].append({"id": vc_id, "error": f"{item.get('fileName', vc_id)}: {msg}"})
                        await _advance_progress()
                    gc.collect()
                    return

                try:
                    multi = len(active_targets) > 1
                    for rec, out_p in active_targets:
                        if job_id in self._cancel_flags:
                            break
                        label_prefix = f"[{rec.recipeLabel}] " if getattr(rec, "recipeLabel", None) else ""
                        state["filename"] = f"{label_prefix}{item['fileName']}"
                        try:
                            saved = await asyncio.to_thread(
                                _finalize_and_save_recipe,
                                developed,
                                src_path,
                                out_p,
                                rec,
                                self.registry,
                                copy_input=multi,
                            )
                            state["outputs"].append(str(saved))
                        except Exception as exc:
                            msg = str(exc)
                            if msg.startswith("b'") and msg.endswith("'"):
                                msg = msg[2:-1]
                            state["errors"].append({"id": vc_id, "error": f"{item.get('fileName', vc_id)}: {msg}"})
                        finally:
                            await _advance_progress()
                finally:
                    del developed
                    gc.collect()

        await asyncio.gather(*(_worker_photo(idx, vid) for idx, vid in enumerate(vc_ids, start=1)))

        # Phase 75: Release ONNX GPU sessions after Batch Export finishes so VRAM drops cleanly
        try:
            for stg in self.registry._stages.values():
                mreg = getattr(stg, "registry", None)
                if mreg is not None and hasattr(mreg, "release_all_sessions"):
                    mreg.release_all_sessions()
                    break
        except Exception:
            pass
        gc.collect()

        if job_id in self._cancel_flags:
            self._cancel_flags.discard(job_id)
            state["status"] = "cancelled"
        else:
            state["status"] = "completed_with_errors" if state["errors"] else "completed"
        state["etaMs"] = 0
        await self._broadcast(dict(state))


# ---------------------------------------------------------------------------
# Phase 90: Hybrid GPU-Accelerated Export Helpers (WebGL2 16-bit + DirectML)
# ---------------------------------------------------------------------------

def recipe_needs_backend_ai(recipe: EditRecipe) -> bool:
    """Return True if the recipe enables any backend-only AI/heal/LUT stage not executed in WebGL2 alone."""
    if recipe.retouch.enabled:
        return True
    if recipe.faceReshape.enabled:
        return True
    if getattr(recipe, "bodyReshape", None) is not None and recipe.bodyReshape.enabled:
        return True
    if getattr(recipe, "backdropReplace", None) is not None and recipe.backdropReplace.enabled:
        return True
    if getattr(recipe, "skyReplace", None) is not None and recipe.skyReplace.enabled:
        return True
    if getattr(recipe, "lensBlur", None) is not None and recipe.lensBlur.enabled:
        return True
    if getattr(recipe, "relighting", None) is not None and recipe.relighting.enabled:
        return True
    if getattr(recipe, "makeup", None) is not None and recipe.makeup.enabled:
        return True
    if (
        getattr(recipe, "aiDenoise", None) is not None
        and recipe.aiDenoise.enabled
        and max(float(recipe.aiDenoise.luminance), float(recipe.aiDenoise.color)) > 1e-4
    ):
        return True
    if recipe.colorTransfer.enabled:
        return True
    heal_spots = getattr(recipe, "healSpots", None)
    if heal_spots and len(heal_spots) > 0:
        return True
    # Phase 92: 3D .cube LUTs and all 8 Local Masks now run 100% on the WebGL2 GPU shader!
    return False


_AI_EXPORT_LOCK = threading.Lock()


def prepare_gpu_export_payload(
    item: dict[str, Any],
    recipe: EditRecipe,
    settings_list: list[ExportSettings],
    registry: StageRegistry,
    cache_dir: Path | None = None,
    max_texture_size: int = 8192,
) -> dict[str, Any]:
    """
    Stage 1 of Hybrid GPU Export:
    - Automatically routes TIFF16 or 2x AI Upscale to CPU 16-bit fallback.
    - Applies Crop-Aware Early Resize capped to GPU `max_texture_size`.
    - For standard Develop recipes (WB, 4-Zone HDR, HSL, Tone Curve, Color Grading, Point Color,
      Calibration, Sharpen/Clarity/Texture, Vignette, Film Grain, Optical FX, Camera Match):
      returns packed float16 (`RGB16F`) binary for ~25ms WebGL2 GPU rendering.
    - For recipes with Backend AI stages (Retouch/Sky/Reshape/Masks/3D LUT):
      runs DirectML GPU AI + Develop at the early-resized target edge and returns ready lossless PNG.
    """
    for s in settings_list:
        if s.format in ("tiff16", "png16") or getattr(s, "aiUpscale", "none") == "2x":
            return {"fallback": True, "reason": "16bit_or_upscale"}

    src_path = Path(item["filePath"])
    if not src_path.exists():
        raise FileNotFoundError(f"Source file not found: {src_path}")

    decode_max_edge = _compute_decode_max_edge(recipe, settings_list)
    gpu_cap = max(2048, min(16384, int(max_texture_size or 8192)))
    target_edge = min(decode_max_edge, gpu_cap) if decode_max_edge is not None else gpu_cap

    if recipe_needs_backend_ai(recipe):
        with _AI_EXPORT_LOCK:
            developed = _render_developed_image(
                item,
                recipe,
                registry,
                cache_dir=cache_dir,
                decode_max_edge=target_edge,
            )
            try:
                h, w = developed.shape[:2]
                u8_bgr = cv2.cvtColor(np.clip(developed * 255.0, 0, 255).astype(np.uint8), cv2.COLOR_RGB2BGR)
                ok, buf = cv2.imencode(".png", u8_bgr, [cv2.IMWRITE_PNG_COMPRESSION, 1])
                if not ok:
                    raise RuntimeError("Failed to encode DirectML stage PNG")
                payload_bytes = buf.tobytes()
                return {
                    "fallback": False,
                    "mode": "directml_ready",
                    "width": int(w),
                    "height": int(h),
                    "isLinear": False,
                    "cropApplied": True,
                    "profileParams": None,
                    "payload": payload_bytes,
                }
            finally:
                del developed
                gc.collect()

    # Fast 100% WebGL2 GPU path: decode RAW linear / sRGB + geometry crop/rotate only
    is_raw = is_raw_file(src_path)
    if is_raw:
        img = None
        # Phase 92: Instant ~35ms reuse of 2048px _linear16_v4.npy cache when exporting <=2048px with default RAW decode
        rs = recipe.raw
        is_default_raw = (
            rs.wbPreset == "as_shot"
            and rs.highlightMode == "blend"
            and rs.chromaticAberration
            and not rs.hotPixelClean
        )
        if cache_dir is not None and target_edge <= 2048 and is_default_raw:
            from app.core.raw_loader import linear16_cache_path

            cpath = linear16_cache_path(cache_dir, item["fileHash"], 2048)
            if cpath.exists():
                try:
                    cached_arr = np.load(cpath)
                    if cached_arr.ndim == 3 and cached_arr.shape[2] == 3:
                        img = cached_arr.astype(np.float32, copy=False)
                except Exception:
                    img = None
        if img is None:
            img = load_raw_linear_scene(src_path, max_edge=target_edge, raw_settings=recipe.raw)
    else:
        img = load_image_float32(src_path, max_edge=target_edge, raw_settings=recipe.raw)

    ctx = PipelineContext(
        image_hash=item["fileHash"],
        metadata={
            "src_path": str(src_path),
            "cache_dir": str(cache_dir) if cache_dir else "",
            "is_linear_raw": is_raw,
            "lens_model": item.get("lensModel"),
            "camera_model": item.get("cameraModel"),
            "focal_length": item.get("focalLength"),
            "aperture": item.get("aperture"),
        },
    )
    out = registry._stages["geometry"].run(img, recipe, ctx)
    del img

    profile_params = None
    if is_raw:
        try:
            from app.core.camera_profiles import get_camera_profile_params

            profile_params = get_camera_profile_params(
                recipe.raw.profile,
                src_path=src_path,
                cache_dir=cache_dir,
                file_hash=item["fileHash"],
            )
        except Exception:
            profile_params = None

    h, w = out.shape[:2]
    f16_bytes = np.ascontiguousarray(out, dtype=np.float16).tobytes()
    del out
    return {
        "fallback": False,
        "mode": "webgl2_16bit",
        "width": int(w),
        "height": int(h),
        "isLinear": is_raw,
        "cropApplied": True,
        "profileParams": profile_params,
        "payload": f16_bytes,
    }


def _splice_exif_into_jpeg(jpeg_bytes: bytes, exif_bytes: bytes | None) -> bytes:
    """Losslessly inject EXIF APP1 segment into a GPU-encoded JPEG without re-encoding pixels (<2ms)."""
    if not exif_bytes or len(jpeg_bytes) < 4 or jpeg_bytes[0:2] != b"\xff\xd8":
        return jpeg_bytes
    payload = exif_bytes if exif_bytes.startswith(b"Exif\x00\x00") else (b"Exif\x00\x00" + exif_bytes)
    if len(payload) + 2 > 65535:
        return jpeg_bytes
    app1 = b"\xff\xe1" + (len(payload) + 2).to_bytes(2, "big") + payload
    return jpeg_bytes[:2] + app1 + jpeg_bytes[2:]


def finalize_gpu_export_bytes(
    image_bytes: bytes,
    item: dict[str, Any],
    settings_list: list[ExportSettings],
    seq: int,
    registry: StageRegistry,
    *,
    payload_format: str = "png",
    width: int = 0,
    height: int = 0,
) -> dict[str, Any]:
    """
    Stage 3 of Hybrid GPU Export:
    - `direct_jpeg`: GPU already encoded exact-size sRGB JPEG -> lossless EXIF splice + write (<10ms!)
    - `raw_rgba`: Raw gl.readPixels RGBA8 bytes -> zero-PNG vertical flip + RGB slice (<8ms!)
    - `png`: Lossless PNG fallback (used by DirectML-ready AI frames).
    """
    src_path = Path(item["filePath"])
    if payload_format == "direct_jpeg" and len(settings_list) == 1:
        rec = settings_list[0]
        out_p, should_skip = _resolve_output_path(item, rec, seq)
        if should_skip:
            return {"outputs": [], "skipped": 1}
        exif_bytes = _build_exif_bytes(src_path, rec)
        final_bytes = _splice_exif_into_jpeg(image_bytes, exif_bytes)
        out_p.write_bytes(final_bytes)
        return {"outputs": [str(out_p)], "skipped": 0}

    if payload_format == "raw_rgba" and width > 0 and height > 0:
        expected = width * height * 4
        if len(image_bytes) != expected:
            raise ValueError(f"Invalid raw_rgba size: expected {expected}, got {len(image_bytes)}")
        rgba = np.frombuffer(image_bytes, dtype=np.uint8).reshape((height, width, 4))
        # WebGL gl.readPixels origin is bottom-left -> flip vertically in O(1) slice view, copy RGB to float32
        developed = np.ascontiguousarray(rgba[::-1, :, :3], dtype=np.float32) * (1.0 / 255.0)
        del rgba
    else:
        arr = np.frombuffer(image_bytes, dtype=np.uint8)
        bgr = cv2.imdecode(arr, cv2.IMREAD_COLOR)
        if bgr is None or bgr.size == 0:
            raise ValueError("Invalid GPU export image bytes")
        developed = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) * (1.0 / 255.0)
        del bgr

    outputs: list[str] = []
    skipped = 0
    multi = len(settings_list) > 1
    try:
        for rec in settings_list:
            out_p, should_skip = _resolve_output_path(item, rec, seq)
            if should_skip:
                skipped += 1
                continue
            saved = _finalize_and_save_recipe(
                developed,
                src_path,
                out_p,
                rec,
                registry,
                copy_input=multi,
            )
            outputs.append(str(saved))
    finally:
        del developed
    return {"outputs": outputs, "skipped": skipped}
