"""Phase 26: Print, Contact Sheet & Social Collage Studio Engine (PDF/JPG Contact Sheets, Polaroid/35mm/Gallery Borders, IG Seamless Carousel)."""

from __future__ import annotations

import hashlib
import json
import math
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps

from app.core.raw_loader import is_raw_file, linear16_cache_path, load_image_float32, load_raw_linear_scene
from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, StageRegistry
from app.pipeline.color_tone import ColorToneStage
from app.pipeline.geometry import GeometryStage
from app.pipeline.local_masks import apply_local_masks


PAPER_INCHES: dict[str, tuple[float, float]] = {
    "a4_portrait": (8.27, 11.69),
    "a4_landscape": (11.69, 8.27),
    "letter_portrait": (8.5, 11.0),
    "letter_landscape": (11.0, 8.5),
    "square": (10.0, 10.0),
}


def _parse_hex_rgb(hex_color: str, fallback: tuple[int, int, int] = (255, 255, 255)) -> tuple[int, int, int]:
    s = (hex_color or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return fallback
    try:
        return (int(s[0:2], 16), int(s[2:4], 16), int(s[4:6], 16))
    except ValueError:
        return fallback


def _is_dark(rgb: tuple[int, int, int]) -> bool:
    luma = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
    return luma < 128.0


def _load_font(size: int, bold: bool = False, mono: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(10, int(size))
    candidates: list[str] = []
    if mono:
        candidates = [
            "C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf",
            "C:/Windows/Fonts/courbd.ttf" if bold else "C:/Windows/Fonts/cour.ttf",
        ]
    else:
        candidates = [
            "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf" if bold else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    for path in candidates:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except Exception:
                pass
    return ImageFont.load_default()


def _extract_item_exif(item: dict[str, Any]) -> dict[str, Any]:
    """Read EXIF fields from BOTH top-level catalog item keys and nested item['exif']."""
    nested = item.get("exif") if isinstance(item.get("exif"), dict) else {}

    def pick(*keys: str) -> Any:
        for k in keys:
            v = item.get(k)
            if v is not None and str(v).strip() != "":
                return v
            v2 = nested.get(k)
            if v2 is not None and str(v2).strip() != "":
                return v2
        return None

    return {
        "camera": pick("cameraModel", "camera_model", "camera"),
        "lens": pick("lensModel", "lens_model", "lens"),
        "focalLength": pick("focalLength", "focal_length"),
        "aperture": pick("aperture", "fNumber", "f_number"),
        "shutter": pick("shutter", "shutterSpeed", "exposureTime", "exposure_time"),
        "iso": pick("iso", "ISOSpeedRatings"),
        "captureTime": pick("captureTime", "capture_time", "dateTimeOriginal"),
    }


def _fmt_focal(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    if s.lower().endswith("mm"):
        s = s[:-2].strip()
    try:
        f = float(s)
        if f <= 0:
            return ""
        return f"{int(round(f))}mm" if abs(f - round(f)) < 0.05 else f"{f:.1f}mm"
    except ValueError:
        return f"{s}mm"


def _fmt_aperture(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    if s.lower().startswith("f/"):
        s = s[2:].strip()
    try:
        f = float(s)
        if f <= 0:
            return ""
        return f"f/{int(round(f))}" if abs(f - round(f)) < 0.05 else f"f/{f:.1f}"
    except ValueError:
        return f"f/{s}"


def _fmt_shutter(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    if s.lower().endswith("s"):
        return s
    return f"{s}s"


def _fmt_date(val: Any) -> str:
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    # Handle "2026:12:08 14:15:00" or "2026-12-08T14:15:00"
    date_part = s.split("T")[0].split(" ")[0].replace(":", ".").replace("-", ".")
    return date_part[:16]


def format_exposure_line(item: dict[str, Any], *, sep: str = "  ") -> str:
    """Format clean exposure triangle: '50mm  f/1.4  1/500s  ISO 100'."""
    ex = _extract_item_exif(item)
    parts: list[str] = []
    fl = _fmt_focal(ex.get("focalLength"))
    if fl:
        parts.append(fl)
    ap = _fmt_aperture(ex.get("aperture"))
    if ap:
        parts.append(ap)
    sh = _fmt_shutter(ex.get("shutter"))
    if sh:
        parts.append(sh)
    iso = ex.get("iso")
    if iso is not None and str(iso).strip():
        parts.append(f"ISO {str(iso).strip()}")
    return sep.join(parts)


def format_exif_stamp(
    item: dict[str, Any],
    *,
    show_camera: bool = True,
    show_lens: bool = False,
    show_exposure: bool = True,
    show_date: bool = False,
    custom_camera: str = "",
    custom_lens: str = "",
    custom_date: str = "",
) -> str:
    """Format clean single-line camera, lens, exposure & date EXIF string."""
    ex = _extract_item_exif(item)
    parts: list[str] = []
    if show_camera:
        cam = (custom_camera or "").strip() or str(ex.get("camera") or "").strip()
        if cam:
            parts.append(cam)
    if show_lens:
        lens = (custom_lens or "").strip() or str(ex.get("lens") or "").strip()
        if lens:
            parts.append(lens)
    if show_exposure:
        exp = format_exposure_line(item, sep=" · ")
        if exp:
            parts.append(exp)
    if show_date:
        dt = (custom_date or "").strip() or _fmt_date(ex.get("captureTime"))
        if dt:
            parts.append(dt)
    return " · ".join(parts)


_GRADED_PIL_CACHE: OrderedDict[tuple[str, str, int, int, str, int, bool, bool], Image.Image] = OrderedDict()
_GRADED_PIL_CACHE_LOCK = threading.Lock()
_GRADED_PIL_CACHE_MAX = 32


def invalidate_print_graded_cache(item_id: str | None = None) -> None:
    """Clear cached Print & Social / Preview graded PIL images (all or for a specific item after RAW re-decode)."""
    with _GRADED_PIL_CACHE_LOCK:
        if not item_id:
            _GRADED_PIL_CACHE.clear()
            return
        keys = [k for k in _GRADED_PIL_CACHE.keys() if k[0] == str(item_id)]
        for k in keys:
            _GRADED_PIL_CACHE.pop(k, None)


def render_graded_pil(
    item: dict[str, Any],
    *,
    max_edge: int = 1600,
    use_proxy: bool = False,
    cache_dir: Path | None = None,
    stage_registry: StageRegistry | None = None,
    auto_raw_capture_sharpening: bool = False,
    color_stage: ColorToneStage | None = None,
    geo_stage: GeometryStage | None = None,
) -> Image.Image:
    """Single unified 16-bit full-develop renderer shared by Develop preview, Library Loupe/Survey,
    Print & Social Studio, and Batch Export Preview.

    When `stage_registry` is provided, executes the exact full Develop/Export stage sequence
    (spot_heal -> geometry -> color_tone -> AI retouch/sky/backdrop/blur -> local_masks) with a
    thread-safe 32-entry RAM LRU cache for instant (~10ms) cross-page hits.
    """
    recipe_dict = item.get("recipe") or {}
    file_path = Path(item.get("filePath") or "")
    proxy_path = Path(item.get("proxyPath") or "")
    file_hash = str(item.get("fileHash") or "")
    is_raw = file_path.exists() and is_raw_file(file_path)

    linear_cache_path: Path | None = None
    linear_mtime_ns = 0
    if is_raw and cache_dir is not None and file_hash:
        cpath = linear16_cache_path(cache_dir, file_hash, 2048)
        if cpath.exists():
            linear_cache_path = cpath
            try:
                linear_mtime_ns = cpath.stat().st_mtime_ns
            except OSError:
                linear_mtime_ns = 0

    src_path = file_path if is_raw else (proxy_path if (use_proxy and proxy_path.exists()) else file_path)
    if not src_path.exists():
        src_path = proxy_path if proxy_path.exists() else file_path

    try:
        mtime_ns = src_path.stat().st_mtime_ns if src_path.exists() else 0
    except OSError:
        mtime_ns = 0

    recipe_sig = hashlib.sha1(
        json.dumps(recipe_dict, sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()[:16]
    full_pipe = stage_registry is not None
    cache_key = (
        str(item.get("id") or ""),
        str(src_path),
        mtime_ns,
        linear_mtime_ns,
        recipe_sig,
        int(max_edge),
        bool(use_proxy),
        full_pipe,
    )

    with _GRADED_PIL_CACHE_LOCK:
        cached = _GRADED_PIL_CACHE.get(cache_key)
        if cached is not None:
            _GRADED_PIL_CACHE.move_to_end(cache_key)
            return cached.copy()

    recipe = EditRecipe.model_validate(recipe_dict)

    img_f32: np.ndarray | None = None
    is_linear = False

    if is_raw:
        # 1. Reuse pre-decoded 2048px 16-bit Linear RAW cache (~15ms) for previews or <=2048px exports
        if linear_cache_path is not None and (use_proxy or max_edge <= 2048):
            try:
                cached_arr = np.load(linear_cache_path)
                if cached_arr.ndim == 3 and cached_arr.shape[2] == 3:
                    arr = cached_arr.astype(np.float32, copy=False)
                    h, w = arr.shape[:2]
                    longest = max(h, w)
                    if longest > max_edge:
                        sc = max_edge / float(longest)
                        arr = cv2.resize(
                            arr,
                            (max(16, int(round(w * sc))), max(16, int(round(h * sc)))),
                            interpolation=cv2.INTER_AREA,
                        )
                    img_f32 = arr
                    is_linear = True
            except Exception:
                img_f32 = None

        # 2. High-res export (>2048px) or cold RAW without 16-bit cache yet -> 16-bit Linear RAW decode
        if img_f32 is None:
            try:
                img_f32 = load_raw_linear_scene(file_path, max_edge=max_edge, raw_settings=recipe.raw)
                is_linear = True
            except Exception:
                img_f32 = None

    if img_f32 is None and use_proxy and proxy_path.exists():
        bgr = cv2.imread(str(proxy_path), cv2.IMREAD_COLOR)
        if bgr is not None and bgr.size > 0:
            h, w = bgr.shape[:2]
            longest = max(h, w)
            if longest > max_edge:
                sc = max_edge / float(longest)
                bgr = cv2.resize(bgr, (max(16, int(w * sc)), max(16, int(h * sc))), interpolation=cv2.INTER_AREA)
            img_f32 = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            is_linear = False

    if img_f32 is None:
        img_f32 = load_image_float32(src_path, max_edge=max_edge, raw_settings=recipe.raw)
        is_linear = False

    ctx = PipelineContext(
        image_hash=file_hash,
        metadata={
            "is_linear_raw": is_linear,
            "src_path": str(file_path if file_path.exists() else src_path),
            "cache_dir": str(cache_dir) if cache_dir else "",
            "auto_raw_capture_sharpening": bool(auto_raw_capture_sharpening),
            "camera_model": item.get("cameraModel"),
            "lens_model": item.get("lensModel"),
            "focal_length": item.get("focalLength"),
            "aperture": item.get("aperture"),
        },
    )

    if stage_registry is not None:
        if is_linear:
            out = stage_registry._stages["spot_heal"].run(img_f32, recipe, ctx)
            out = stage_registry._stages["geometry"].run(out, recipe, ctx)
            out = stage_registry._stages["color_tone"].run(out, recipe, ctx)
            ctx.metadata["is_linear_raw"] = False
            for st_name in (
                "ai_denoise",
                "face_parse",
                "face_reshape",
                "body_reshape",
                "skin_retouch",
                "makeup",
                "backdrop_replace",
                "sky_replace",
                "relighting",
                "lens_blur",
                "color_transfer",
            ):
                if st_name in stage_registry._stages:
                    out = stage_registry._stages[st_name].run(out, recipe, ctx)
        else:
            out = stage_registry.run_all(img_f32, recipe, ctx)
        if recipe.masks:
            out = apply_local_masks(out, recipe.masks, ctx.masks)
    else:
        c_stage = color_stage or ColorToneStage()
        g_stage = geo_stage or GeometryStage()
        out = g_stage.run(img_f32, recipe, ctx) if is_linear else img_f32
        out = c_stage.run(out, recipe, ctx)
        ctx.metadata["is_linear_raw"] = False
        if not is_linear:
            out = g_stage.run(out, recipe, ctx)
        if recipe.masks:
            out = apply_local_masks(out, recipe.masks, ctx.masks)

    u8 = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
    result = Image.fromarray(u8, mode="RGB")

    with _GRADED_PIL_CACHE_LOCK:
        _GRADED_PIL_CACHE[cache_key] = result
        _GRADED_PIL_CACHE.move_to_end(cache_key)
        while len(_GRADED_PIL_CACHE) > _GRADED_PIL_CACHE_MAX:
            _GRADED_PIL_CACHE.popitem(last=False)

    return result.copy()


def _fit_image(img: Image.Image, target_w: int, target_h: int, mode: str = "contain") -> Image.Image:
    target_w = max(8, int(target_w))
    target_h = max(8, int(target_h))
    if mode == "cover":
        return ImageOps.fit(img, (target_w, target_h), method=Image.Resampling.LANCZOS)
    copy = img.copy()
    copy.thumbnail((target_w, target_h), Image.Resampling.LANCZOS)
    return copy


def render_contact_sheet_pages(
    items: list[dict[str, Any]],
    *,
    paper_size: str = "a4_portrait",
    dpi: int = 200,
    rows: int = 3,
    cols: int = 3,
    margin_pct: float = 5.0,
    gutter_pct: float = 2.5,
    bg_color: str = "#ffffff",
    header_title: str = "AMEZI LUMINA STUDIO — CONTACT SHEET",
    show_filename: bool = True,
    show_exif: bool = False,
    show_page_number: bool = True,
    fit_mode: str = "contain",
    preview: bool = False,
    page_index: int | None = None,
    cache_dir: Path | None = None,
    stage_registry: StageRegistry | None = None,
    auto_raw_capture_sharpening: bool = False,
) -> list[Image.Image]:
    """Render one or more Contact Sheet pages as RGB PIL Images."""
    w_in, h_in = PAPER_INCHES.get(paper_size, PAPER_INCHES["a4_portrait"])
    eff_dpi = max(72, min(300, int(dpi)))
    if preview:
        # Cap preview canvas at ~1080px longest edge for instant WYSIWYG responsiveness
        scale = 1080.0 / max(w_in * eff_dpi, h_in * eff_dpi)
        page_w = max(480, int(round(w_in * eff_dpi * min(1.0, scale))))
        page_h = max(480, int(round(h_in * eff_dpi * min(1.0, scale))))
    else:
        page_w = int(round(w_in * eff_dpi))
        page_h = int(round(h_in * eff_dpi))

    r_cnt = max(1, min(8, int(rows)))
    c_cnt = max(1, min(8, int(cols)))
    per_page = r_cnt * c_cnt
    total_pages = max(1, math.ceil(len(items) / per_page))
    if preview:
        target_p = max(0, min(total_pages - 1, int(page_index or 0)))
        page_indices = [target_p]
    elif page_index is not None:
        target_p = max(0, min(total_pages - 1, int(page_index)))
        page_indices = [target_p]
    else:
        page_indices = list(range(total_pages))

    bg_rgb = _parse_hex_rgb(bg_color, (255, 255, 255))
    dark_bg = _is_dark(bg_rgb)
    text_primary = (238, 240, 244) if dark_bg else (28, 30, 36)
    text_muted = (156, 163, 175) if dark_bg else (107, 114, 128)
    rule_col = (55, 60, 70) if dark_bg else (222, 226, 232)

    margin = int(round(min(page_w, page_h) * (max(1.5, min(15.0, margin_pct)) / 100.0)))
    gutter = int(round(min(page_w, page_h) * (max(0.5, min(8.0, gutter_pct)) / 100.0)))

    header_h = int(round(page_h * 0.055)) if header_title.strip() else 0
    footer_h = int(round(page_h * 0.032)) if show_page_number else 0

    grid_x0 = margin
    grid_y0 = margin + header_h
    grid_w = max(64, page_w - 2 * margin)
    grid_h = max(64, page_h - 2 * margin - header_h - footer_h)

    cell_w = max(32, (grid_w - (c_cnt - 1) * gutter) // c_cnt)
    cell_h = max(32, (grid_h - (r_cnt - 1) * gutter) // r_cnt)

    caption_lines = (1 if show_filename else 0) + (1 if show_exif else 0)
    caption_font_sz = max(10, int(round(min(page_w, page_h) * 0.0115)))
    caption_h = int(round(caption_lines * (caption_font_sz * 1.45) + (6 if caption_lines else 0)))
    img_box_h = max(24, cell_h - caption_h)

    title_font = _load_font(max(13, int(round(min(page_w, page_h) * 0.018))), bold=True)
    meta_font = _load_font(caption_font_sz, bold=False)
    fname_font = _load_font(caption_font_sz, bold=True)

    c_stage = ColorToneStage()
    g_stage = GeometryStage()
    cell_max_edge = max(320, int(max(cell_w, img_box_h) * 1.25))

    pages: list[Image.Image] = []
    for p_idx in page_indices:
        canvas = Image.new("RGB", (page_w, page_h), bg_rgb)
        draw = ImageDraw.Draw(canvas)

        if header_title.strip():
            draw.text((margin, margin), header_title.strip(), fill=text_primary, font=title_font)
            sub_txt = f"{len(items)} Photos · {c_cnt}×{r_cnt} Grid"
            sub_bbox = draw.textbbox((0, 0), sub_txt, font=meta_font)
            sub_w = sub_bbox[2] - sub_bbox[0]
            draw.text((page_w - margin - sub_w, margin + 2), sub_txt, fill=text_muted, font=meta_font)
            rule_y = margin + header_h - max(6, int(header_h * 0.25))
            draw.line([(margin, rule_y), (page_w - margin, rule_y)], fill=rule_col, width=max(1, page_w // 1200))

        chunk = items[p_idx * per_page : (p_idx + 1) * per_page]
        for idx, item in enumerate(chunk):
            r = idx // c_cnt
            c = idx % c_cnt
            cx = grid_x0 + c * (cell_w + gutter)
            cy = grid_y0 + r * (cell_h + gutter)

            try:
                pil_img = render_graded_pil(
                    item,
                    max_edge=cell_max_edge,
                    use_proxy=preview,
                    cache_dir=cache_dir,
                    stage_registry=stage_registry,
                    auto_raw_capture_sharpening=auto_raw_capture_sharpening,
                    color_stage=c_stage,
                    geo_stage=g_stage,
                )
            except Exception:
                pil_img = Image.new("RGB", (cell_w, img_box_h), (48, 52, 60))

            fitted = _fit_image(pil_img, cell_w, img_box_h, mode=fit_mode)
            fx = cx + (cell_w - fitted.width) // 2
            fy = cy + (img_box_h - fitted.height) // 2
            canvas.paste(fitted, (fx, fy))
            # Delicate hairline frame around photo
            draw.rectangle([fx, fy, fx + fitted.width - 1, fy + fitted.height - 1], outline=rule_col, width=1)

            ty = cy + img_box_h + 4
            if show_filename:
                fn = str(item.get("fileName") or Path(item.get("filePath") or "photo").name)
                if len(fn) > 34:
                    fn = fn[:31] + "..."
                draw.text((cx, ty), fn, fill=text_primary, font=fname_font)
                ty += int(caption_font_sz * 1.4)
            if show_exif:
                ex = format_exif_stamp(item) or f"{item.get('width', '')}×{item.get('height', '')}"
                if len(ex) > 40:
                    ex = ex[:37] + "..."
                draw.text((cx, ty), ex, fill=text_muted, font=meta_font)

        if show_page_number:
            pg_txt = f"Page {p_idx + 1} / {total_pages}"
            pg_bbox = draw.textbbox((0, 0), pg_txt, font=meta_font)
            pg_w = pg_bbox[2] - pg_bbox[0]
            draw.text((page_w - margin - pg_w, page_h - margin - footer_h + 4), pg_txt, fill=text_muted, font=meta_font)

        pages.append(canvas)

    return pages


def _sample_ambient_rgb(img: Image.Image) -> tuple[int, int, int]:
    """Extract a tasteful softened dominant mood color from the photo for Ambient Color borders."""
    small = img.resize((32, 32), Image.Resampling.BILINEAR)
    arr = np.asarray(small, dtype=np.float32).reshape(-1, 3)
    mean_rgb = arr.mean(axis=0)
    # Gently pull 22% toward neutral charcoal/cream so extreme neons stay gallery-friendly
    luma = float(0.2126 * mean_rgb[0] + 0.7152 * mean_rgb[1] + 0.0722 * mean_rgb[2])
    target = np.array([28.0, 30.0, 34.0], dtype=np.float32) if luma < 132.0 else np.array([242.0, 240.0, 236.0], dtype=np.float32)
    blended = mean_rgb * 0.78 + target * 0.22
    return (int(np.clip(blended[0], 0, 255)), int(np.clip(blended[1], 0, 255)), int(np.clip(blended[2], 0, 255)))


def _make_rounded_mask(w: int, h: int, radius: int) -> Image.Image:
    mask = Image.new("L", (w, h), 0)
    d = ImageDraw.Draw(mask)
    r = max(0, min(radius, min(w, h) // 2))
    if r <= 0:
        d.rectangle([0, 0, w, h], fill=255)
    else:
        d.rounded_rectangle([0, 0, w, h], radius=r, fill=255)
    return mask


def _paste_styled_photo(
    canvas: Image.Image,
    img: Image.Image,
    x: int,
    y: int,
    *,
    corner_radius: int = 0,
    drop_shadow: bool = False,
) -> None:
    """Paste an RGB photo onto canvas with optional rounded corners and soft drop shadow."""
    iw, ih = img.size
    r = max(0, min(int(corner_radius), min(iw, ih) // 2))
    mask = _make_rounded_mask(iw, ih, r) if r > 0 else None

    if drop_shadow:
        blur = max(6, int(round(max(iw, ih) * 0.018)))
        offset_y = max(3, int(round(blur * 0.45)))
        pad = blur * 2
        shadow_layer = Image.new("RGBA", (iw + pad * 2, ih + pad * 2), (0, 0, 0, 0))
        shadow_shape = Image.new("RGBA", (iw, ih), (0, 0, 0, 118))
        if mask is not None:
            shadow_layer.paste(shadow_shape, (pad, pad), mask)
        else:
            shadow_layer.paste(shadow_shape, (pad, pad))
        shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=blur))
        canvas_rgba = canvas.convert("RGBA")
        canvas_rgba.alpha_composite(shadow_layer, (x - pad, y - pad + offset_y))
        canvas.paste(canvas_rgba.convert("RGB"))

    if mask is not None:
        canvas.paste(img, (x, y), mask)
    else:
        canvas.paste(img, (x, y))


def _paste_studio_logo(
    canvas: Image.Image,
    logo_path: str | None,
    right_x: int,
    center_y: int,
    max_h: int,
    *,
    align: str = "right",
) -> int:
    """Composite a PNG studio logo cleanly onto canvas; returns rendered width (0 if skipped)."""
    if not logo_path:
        return 0
    p = Path(logo_path)
    if not p.exists():
        return 0
    try:
        logo = Image.open(p).convert("RGBA")
        lw, lh = logo.size
        if lw <= 0 or lh <= 0:
            return 0
        scale = min(max_h / float(lh), (max_h * 3.5) / float(lw))
        nw = max(8, int(round(lw * scale)))
        nh = max(8, int(round(lh * scale)))
        logo = logo.resize((nw, nh), Image.Resampling.LANCZOS)
        if align == "center":
            lx = int(round(right_x - nw / 2))
        elif align == "left":
            lx = right_x
        else:
            lx = right_x - nw
        ly = int(round(center_y - nh / 2))
        canvas_rgba = canvas.convert("RGBA")
        canvas_rgba.alpha_composite(logo, (lx, ly))
        canvas.paste(canvas_rgba.convert("RGB"))
        return nw
    except Exception:
        return 0


def render_framed_photo(
    img: Image.Image,
    item: dict[str, Any],
    *,
    frame_style: str = "polaroid",
    bg_color: str = "#ffffff",
    border_scale: float = 1.0,
    caption: str = "",
    show_exif: bool = True,
    aspect_target: str = "original",
    frame_index: int = 1,
    drop_shadow: bool = False,
    corner_radius: int = 0,
    font_scale: float = 1.0,
    logo_path: str | None = None,
    accent_color: str = "#e11d48",
    exif_layout: str = "split",
    show_camera: bool = True,
    show_lens: bool = True,
    show_exposure: bool = True,
    show_date: bool = False,
    custom_camera: str = "",
    custom_lens: str = "",
    custom_date: str = "",
) -> Image.Image:
    """Wrap a graded photo in Polaroid, 35mm Film Strip, Gallery Mat, or Camera EXIF Frame borders."""
    iw, ih = img.size
    base = max(iw, ih)
    scale = max(0.5, min(1.8, float(border_scale)))
    f_scale = max(0.75, min(1.5, float(font_scale)))
    scaled_radius = int(round(max(0, corner_radius) * (base / 1200.0)))
    exif_str = (
        format_exif_stamp(
            item,
            show_camera=show_camera,
            show_lens=show_lens,
            show_exposure=show_exposure,
            show_date=show_date,
            custom_camera=custom_camera,
            custom_lens=custom_lens,
            custom_date=custom_date,
        )
        if show_exif
        else ""
    )
    cap_str = (caption or "").strip()

    if frame_style == "camera_exif":
        # Leica / Sony / Fuji / Canon museum EXIF frame (supports Split & Minimal Center layouts)
        bg_rgb = _parse_hex_rgb(bg_color, (255, 255, 255))
        dark_bg = _is_dark(bg_rgb)
        accent_rgb = _parse_hex_rgb(accent_color, (225, 29, 72))
        side = max(20, int(round(base * 0.048 * scale)))
        top = max(20, int(round(base * 0.048 * scale)))
        bottom = max(76, int(round(base * 0.15 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        if not drop_shadow and scaled_radius <= 0:
            line_col = (56, 58, 66) if dark_bg else (226, 228, 232)
            draw.rectangle([side - 1, top - 1, side + iw, top + ih], outline=line_col, width=1)

        ex = _extract_item_exif(item)
        cam_val = (custom_camera or "").strip() or str(ex.get("camera") or "").strip()
        cam_name = (cam_val if show_camera else "") or cap_str or "AMEZI LUMINA STUDIO"
        lens_val = (custom_lens or "").strip() or str(ex.get("lens") or "").strip()
        date_val = (custom_date or "").strip() or _fmt_date(ex.get("captureTime"))

        sub_parts: list[str] = []
        if show_lens and lens_val:
            sub_parts.append(lens_val)
        elif cap_str and cap_str != cam_name:
            sub_parts.append(cap_str)
        if show_date and date_val:
            sub_parts.append(date_val)
        sub_line = "  ·  ".join(sub_parts)

        exp_str = format_exposure_line(item, sep="   ") if (show_exif and show_exposure) else ""

        text_primary = (242, 244, 248) if dark_bg else (22, 24, 28)
        text_muted = (154, 160, 170) if dark_bg else (112, 118, 128)
        divider_col = (64, 68, 76) if dark_bg else (214, 218, 224)

        title_font = _load_font(max(14, int(round(bottom * 0.215 * f_scale))), bold=True)
        sub_font = _load_font(max(11, int(round(bottom * 0.145 * f_scale))), bold=False)
        exp_font = _load_font(max(12, int(round(bottom * 0.17 * f_scale))), bold=True, mono=True)
        footer_mid_y = top + ih + bottom // 2

        if exif_layout == "center":
            # Minimal Center Museum Layout
            lines: list[tuple[str, Any, tuple[int, int, int]]] = []
            if cam_name:
                lines.append((cam_name[:48], title_font, text_primary))
            detail_bits = [b for b in [exp_str, sub_line] if b]
            if detail_bits:
                lines.append(("   |   ".join(detail_bits)[:78], sub_font, text_muted))

            total_h = sum((draw.textbbox((0, 0), t, font=f)[3] - draw.textbbox((0, 0), t, font=f)[1]) for t, f, _ in lines)
            gap_y = max(6, int(bottom * 0.08))
            total_h += gap_y * max(0, len(lines) - 1)
            cy = footer_mid_y - total_h // 2
            for txt, fnt, col in lines:
                bb = draw.textbbox((0, 0), txt, font=fnt)
                tw, th = bb[2] - bb[0], bb[3] - bb[1]
                tx = (cw - tw) // 2
                draw.text((tx, cy), txt, fill=col, font=fnt)
                cy += th + gap_y
            _paste_studio_logo(canvas, logo_path, cw - side, footer_mid_y, int(bottom * 0.38), align="right")
        else:
            # Clean Split Left/Right Layout
            text_x = side
            if sub_line:
                draw.text((text_x, footer_mid_y - int(bottom * 0.24)), cam_name[:42], fill=text_primary, font=title_font)
                draw.text((text_x, footer_mid_y + int(bottom * 0.04)), sub_line[:54], fill=text_muted, font=sub_font)
            else:
                bbox = draw.textbbox((0, 0), cam_name[:42], font=title_font)
                th = bbox[3] - bbox[1]
                draw.text((text_x, footer_mid_y - th // 2 - 2), cam_name[:42], fill=text_primary, font=title_font)

            right_cursor = cw - side
            logo_w = _paste_studio_logo(canvas, logo_path, right_cursor, footer_mid_y, int(bottom * 0.44), align="right")
            if logo_w > 0:
                right_cursor -= logo_w + max(12, int(bottom * 0.14))
                draw.line(
                    [(right_cursor, footer_mid_y - int(bottom * 0.22)), (right_cursor, footer_mid_y + int(bottom * 0.22))],
                    fill=divider_col,
                    width=max(1, base // 1000),
                )
                right_cursor -= max(12, int(bottom * 0.14))

            if exp_str:
                bbox = draw.textbbox((0, 0), exp_str, font=exp_font)
                tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
                draw.text((right_cursor - tw, footer_mid_y - th // 2 - 1), exp_str, fill=text_primary, font=exp_font)

        out = canvas

    elif frame_style == "film_35mm":
        bg_rgb = (17, 17, 20)
        side = max(14, int(round(base * 0.032 * scale)))
        rail = max(44, int(round(base * 0.115 * scale)))
        cw = iw + 2 * side
        ch = ih + 2 * rail
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        canvas.paste(img, (side, rail))
        draw = ImageDraw.Draw(canvas)

        # Sprocket holes along top & bottom rails
        hole_w = max(14, int(round(rail * 0.42)))
        hole_h = max(18, int(round(rail * 0.50)))
        hole_r = max(3, int(round(hole_w * 0.22)))
        step = int(round(hole_w * 1.95))
        top_y = (rail - hole_h) // 2
        bot_y = ch - rail + (rail - hole_h) // 2
        hole_col = (232, 234, 238)
        x = max(side, step // 3)
        while x + hole_w < cw - side // 2:
            draw.rounded_rectangle([x, top_y, x + hole_w, top_y + hole_h], radius=hole_r, fill=hole_col)
            draw.rounded_rectangle([x, bot_y, x + hole_w, bot_y + hole_h], radius=hole_r, fill=hole_col)
            x += step

        # Warm amber Kodak-style edge markings
        amber = (235, 168, 68)
        edge_font = _load_font(max(11, int(round(rail * 0.19))), bold=True, mono=True)
        top_mark = f"AMEZI LUMINA 400   ▶ {frame_index:02d}A"
        draw.text((side + 8, max(2, top_y - int(rail * 0.22))), top_mark, fill=amber, font=edge_font)
        bot_mark = cap_str or exif_str or f"FRAME {frame_index:02d} · 35MM FILM"
        draw.text((side + 8, ch - max(14, int(rail * 0.24))), bot_mark[:56], fill=amber, font=edge_font)

        # Thin inner rebate line
        draw.rectangle([side - 1, rail - 1, side + iw, rail + ih], outline=(42, 42, 48), width=1)
        out = canvas

    elif frame_style == "gallery_mat":
        bg_rgb = _parse_hex_rgb(bg_color, (248, 246, 241))
        dark_bg = _is_dark(bg_rgb)
        side = max(32, int(round(base * 0.145 * scale)))
        top = max(32, int(round(base * 0.135 * scale)))
        bottom = max(44, int(round(base * 0.185 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        if not drop_shadow and scaled_radius <= 0:
            bevel_col = (72, 74, 82) if dark_bg else (206, 202, 194)
            pad_b = max(4, int(round(base * 0.008)))
            draw.rectangle([side - pad_b, top - pad_b, side + iw + pad_b, top + ih + pad_b], outline=bevel_col, width=max(1, base // 900))
            draw.rectangle([side - 1, top - 1, side + iw, top + ih], outline=bevel_col, width=1)

        text_primary = (232, 234, 240) if dark_bg else (40, 42, 48)
        text_muted = (156, 160, 170) if dark_bg else (120, 124, 134)
        cap_font = _load_font(max(13, int(round(bottom * 0.17 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.12 * f_scale))), bold=False)

        ty = top + ih + int(bottom * 0.28)
        if cap_str:
            bbox = draw.textbbox((0, 0), cap_str, font=cap_font)
            tw = bbox[2] - bbox[0]
            draw.text(((cw - tw) // 2, ty), cap_str, fill=text_primary, font=cap_font)
            ty += int(bottom * 0.24)
        if exif_str:
            bbox = draw.textbbox((0, 0), exif_str, font=ex_font)
            tw = bbox[2] - bbox[0]
            draw.text(((cw - tw) // 2, ty), exif_str, fill=text_muted, font=ex_font)
        _paste_studio_logo(canvas, logo_path, cw - side, top + ih + bottom // 2, int(bottom * 0.36), align="right")
        out = canvas

    elif frame_style == "glass_blur":
        # Apple / IG Aesthetic: heavily blurred photo backdrop + floating crisp photo with shadow
        side = max(28, int(round(base * 0.09 * scale)))
        top = max(28, int(round(base * 0.09 * scale)))
        bottom = max(72, int(round(base * 0.16 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        blur_bg = ImageOps.fit(img, (cw, ch), method=Image.Resampling.BILINEAR)
        blur_radius = max(18, int(round(max(cw, ch) * 0.035)))
        blur_bg = blur_bg.filter(ImageFilter.GaussianBlur(radius=blur_radius))
        # Subtle dark scrim so white typography stays crisp on bright photos
        scrim = Image.new("RGBA", (cw, ch), (10, 12, 16, 88))
        canvas = Image.alpha_composite(blur_bg.convert("RGBA"), scrim).convert("RGB")
        _paste_styled_photo(canvas, img, side, top, corner_radius=max(scaled_radius, max(6, int(base * 0.012))), drop_shadow=True)
        draw = ImageDraw.Draw(canvas)

        text_primary = (248, 250, 252)
        text_muted = (212, 218, 226)
        cap_font = _load_font(max(14, int(round(bottom * 0.21 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.145 * f_scale))), bold=False, mono=True)
        footer_cy = top + ih + bottom // 2
        if cap_str and exif_str:
            bb1 = draw.textbbox((0, 0), cap_str, font=cap_font)
            bb2 = draw.textbbox((0, 0), exif_str[:76], font=ex_font)
            draw.text(((cw - (bb1[2] - bb1[0])) // 2, footer_cy - int(bottom * 0.25)), cap_str, fill=text_primary, font=cap_font)
            draw.text(((cw - (bb2[2] - bb2[0])) // 2, footer_cy + int(bottom * 0.05)), exif_str[:76], fill=text_muted, font=ex_font)
        elif cap_str or exif_str:
            line = cap_str or exif_str
            fnt = cap_font if cap_str else ex_font
            bb = draw.textbbox((0, 0), line[:76], font=fnt)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line[:76], fill=text_primary, font=fnt)
        _paste_studio_logo(canvas, logo_path, cw - side, footer_cy, int(bottom * 0.36), align="right")
        out = canvas

    elif frame_style == "ambient_edge":
        # Auto-extracted mood color border from the photo
        bg_rgb = _sample_ambient_rgb(img)
        dark_bg = _is_dark(bg_rgb)
        side = max(24, int(round(base * 0.08 * scale)))
        top = max(24, int(round(base * 0.08 * scale)))
        bottom = max(68, int(round(base * 0.155 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        text_primary = (244, 246, 250) if dark_bg else (22, 24, 28)
        text_muted = (196, 202, 212) if dark_bg else (84, 90, 100)
        cap_font = _load_font(max(14, int(round(bottom * 0.20 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.14 * f_scale))), bold=False, mono=True)
        footer_cy = top + ih + bottom // 2
        if cap_str and exif_str:
            bb1 = draw.textbbox((0, 0), cap_str, font=cap_font)
            bb2 = draw.textbbox((0, 0), exif_str[:76], font=ex_font)
            draw.text(((cw - (bb1[2] - bb1[0])) // 2, footer_cy - int(bottom * 0.24)), cap_str, fill=text_primary, font=cap_font)
            draw.text(((cw - (bb2[2] - bb2[0])) // 2, footer_cy + int(bottom * 0.06)), exif_str[:76], fill=text_muted, font=ex_font)
        elif cap_str or exif_str:
            line = cap_str or exif_str
            fnt = cap_font if cap_str else ex_font
            bb = draw.textbbox((0, 0), line[:76], font=fnt)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line[:76], fill=text_primary, font=fnt)
        _paste_studio_logo(canvas, logo_path, cw - side, footer_cy, int(bottom * 0.36), align="right")
        out = canvas

    elif frame_style == "film_120":
        # 120 Medium Format Film Rebate (Kodak Portra 400 / 6x7)
        bg_rgb = (16, 16, 18)
        side = max(24, int(round(base * 0.055 * scale)))
        rail = max(44, int(round(base * 0.095 * scale)))
        cw = iw + 2 * side
        ch = ih + 2 * rail
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        canvas.paste(img, (side, rail))
        draw = ImageDraw.Draw(canvas)

        amber = (234, 174, 78)
        muted_amber = (196, 142, 66)
        edge_font = _load_font(max(11, int(round(rail * 0.25 * f_scale))), bold=True, mono=True)
        sub_font = _load_font(max(10, int(round(rail * 0.19 * f_scale))), bold=False, mono=True)

        # Top & bottom film rebate text
        top_left = f"KODAK PORTRA 400   6×7   ▶ {frame_index:02d}"
        top_right = f"SAFETY FILM  {frame_index:02d}A"
        draw.text((side + 4, (rail - int(rail * 0.30)) // 2), top_left, fill=amber, font=edge_font)
        tr_bb = draw.textbbox((0, 0), top_right, font=sub_font)
        draw.text((cw - side - (tr_bb[2] - tr_bb[0]) - 4, (rail - int(rail * 0.22)) // 2), top_right, fill=muted_amber, font=sub_font)

        bot_left = cap_str or exif_str or f"120 MEDIUM FORMAT · FRAME {frame_index:02d}"
        draw.text((side + 4, ch - rail + (rail - int(rail * 0.26)) // 2), bot_left[:60], fill=amber, font=sub_font)

        # Subtle medium-format registration notches along left & right edges
        notch_r = max(3, int(round(side * 0.16)))
        for ny in (rail + ih // 4, rail + (ih * 3) // 4):
            draw.ellipse([side - notch_r, ny - notch_r, side + notch_r, ny + notch_r], fill=(24, 24, 28))
            draw.ellipse([side + iw - notch_r, ny - notch_r, side + iw + notch_r, ny + notch_r], fill=(24, 24, 28))

        draw.rectangle([side - 1, rail - 1, side + iw, rail + ih], outline=(48, 48, 54), width=1)
        out = canvas

    elif frame_style == "instax_wide":
        # Fujifilm Instax Wide proportions
        bg_rgb = _parse_hex_rgb(bg_color, (252, 251, 248))
        dark_bg = _is_dark(bg_rgb)
        side = max(24, int(round(base * 0.058 * scale)))
        top = max(24, int(round(base * 0.062 * scale)))
        bottom = max(68, int(round(base * 0.21 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=max(2, scaled_radius), drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        # Classic recessed inner lip shadow
        recess = (64, 66, 74) if dark_bg else (212, 210, 204)
        draw.rectangle([side - 2, top - 2, side + iw + 1, top + ih + 1], outline=recess, width=2)

        text_primary = (238, 240, 244) if dark_bg else (34, 36, 42)
        text_muted = (154, 160, 170) if dark_bg else (116, 122, 132)
        cap_font = _load_font(max(14, int(round(bottom * 0.19 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.125 * f_scale))), bold=False, mono=True)
        footer_cy = top + ih + bottom // 2
        if cap_str and exif_str:
            bb1 = draw.textbbox((0, 0), cap_str, font=cap_font)
            bb2 = draw.textbbox((0, 0), exif_str[:72], font=ex_font)
            draw.text(((cw - (bb1[2] - bb1[0])) // 2, footer_cy - int(bottom * 0.22)), cap_str, fill=text_primary, font=cap_font)
            draw.text(((cw - (bb2[2] - bb2[0])) // 2, footer_cy + int(bottom * 0.06)), exif_str[:72], fill=text_muted, font=ex_font)
        elif cap_str or exif_str:
            line = cap_str or exif_str
            fnt = cap_font if cap_str else ex_font
            bb = draw.textbbox((0, 0), line[:72], font=fnt)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line[:72], fill=text_primary, font=fnt)
        _paste_studio_logo(canvas, logo_path, cw - side, footer_cy, int(bottom * 0.34), align="right")
        out = canvas

    elif frame_style == "cinema_239":
        # Cinema Letterbox (Matte black film-still bars top & bottom)
        bg_rgb = (10, 10, 12)
        bar_h = max(48, int(round(base * 0.125 * scale)))
        cw = iw
        ch = ih + 2 * bar_h
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        canvas.paste(img, (0, bar_h))
        draw = ImageDraw.Draw(canvas)

        cap_font = _load_font(max(14, int(round(bar_h * 0.26 * f_scale))), bold=True)
        ex_font = _load_font(max(10, int(round(bar_h * 0.17 * f_scale))), bold=False, mono=True)
        footer_cy = bar_h + ih + bar_h // 2
        if cap_str and exif_str:
            bb1 = draw.textbbox((0, 0), cap_str.upper(), font=cap_font)
            bb2 = draw.textbbox((0, 0), exif_str[:80], font=ex_font)
            draw.text(((cw - (bb1[2] - bb1[0])) // 2, footer_cy - int(bar_h * 0.28)), cap_str.upper(), fill=(240, 242, 246), font=cap_font)
            draw.text(((cw - (bb2[2] - bb2[0])) // 2, footer_cy + int(bar_h * 0.06)), exif_str[:80], fill=(156, 162, 174), font=ex_font)
        elif cap_str or exif_str:
            line = (cap_str.upper() if cap_str else exif_str)[:80]
            fnt = cap_font if cap_str else ex_font
            bb = draw.textbbox((0, 0), line, font=fnt)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line, fill=(236, 238, 242), font=fnt)
        _paste_studio_logo(canvas, logo_path, cw - max(20, int(cw * 0.04)), footer_cy, int(bar_h * 0.40), align="right")
        out = canvas

    elif frame_style == "magazine_cover":
        # Swiss Editorial Magazine layout (masthead header + thin rules + EXIF footer)
        bg_rgb = _parse_hex_rgb(bg_color, (250, 249, 246))
        dark_bg = _is_dark(bg_rgb)
        side = max(28, int(round(base * 0.07 * scale)))
        top_h = max(62, int(round(base * 0.115 * scale)))
        bot_h = max(56, int(round(base * 0.105 * scale)))
        cw = iw + 2 * side
        ch = ih + top_h + bot_h
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top_h, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        text_primary = (242, 244, 248) if dark_bg else (20, 22, 26)
        text_muted = (154, 160, 170) if dark_bg else (112, 118, 128)
        rule_col = (64, 68, 76) if dark_bg else (206, 210, 218)

        head_font = _load_font(max(16, int(round(top_h * 0.34 * f_scale))), bold=True)
        meta_font = _load_font(max(11, int(round(bot_h * 0.22 * f_scale))), bold=False, mono=True)
        masthead = (cap_str or "AMEZI LUMINA").upper()
        ex = _extract_item_exif(item)
        issue_date = (custom_date or "").strip() or _fmt_date(ex.get("captureTime")) or f"NO. {frame_index:02d}"

        draw.text((side, int(top_h * 0.26)), masthead[:36], fill=text_primary, font=head_font)
        db = draw.textbbox((0, 0), issue_date, font=meta_font)
        draw.text((cw - side - (db[2] - db[0]), int(top_h * 0.38)), issue_date, fill=text_muted, font=meta_font)
        draw.line([(side, top_h - max(10, int(top_h * 0.16))), (cw - side, top_h - max(10, int(top_h * 0.16)))], fill=rule_col, width=max(1, base // 900))

        # Bottom editorial rule + EXIF + logo
        bot_rule_y = top_h + ih + max(10, int(bot_h * 0.16))
        draw.line([(side, bot_rule_y), (cw - side, bot_rule_y)], fill=rule_col, width=max(1, base // 900))
        footer_y = bot_rule_y + max(8, int(bot_h * 0.18))
        if exif_str:
            draw.text((side, footer_y), exif_str[:74], fill=text_muted, font=meta_font)
        _paste_studio_logo(canvas, logo_path, cw - side, bot_rule_y + (ch - bot_rule_y) // 2, int(bot_h * 0.42), align="right")
        out = canvas

    elif frame_style == "minimal_thin":
        # Ultra-clean Minimal Thin Border maximizing photo area
        bg_rgb = _parse_hex_rgb(bg_color, (255, 255, 255))
        dark_bg = _is_dark(bg_rgb)
        side = max(12, int(round(base * 0.024 * scale)))
        top = side
        bottom = max(34, int(round(base * 0.068 * scale))) if (exif_str or cap_str or logo_path) else side
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        text_muted = (176, 182, 192) if dark_bg else (96, 102, 112)
        ex_font = _load_font(max(10, int(round(bottom * 0.29 * f_scale))), bold=False, mono=True)
        line = "  ·  ".join([s for s in [cap_str, exif_str] if s])
        footer_cy = top + ih + bottom // 2
        if line:
            bb = draw.textbbox((0, 0), line[:86], font=ex_font)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line[:86], fill=text_muted, font=ex_font)
        _paste_studio_logo(canvas, logo_path, cw - side, footer_cy, int(bottom * 0.48), align="right")
        out = canvas

    elif frame_style == "double_hairline":
        # Fine-Art Double Hairline Exhibition Print
        bg_rgb = _parse_hex_rgb(bg_color, (250, 248, 244))
        dark_bg = _is_dark(bg_rgb)
        side = max(34, int(round(base * 0.125 * scale)))
        top = max(34, int(round(base * 0.125 * scale)))
        bottom = max(64, int(round(base * 0.175 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        rule_col = (92, 96, 108) if dark_bg else (168, 164, 156)
        w1 = max(1, base // 900)
        pad1 = max(8, int(round(side * 0.18)))
        pad2 = max(16, int(round(side * 0.34)))
        draw.rectangle([side - pad1, top - pad1, side + iw + pad1, top + ih + pad1], outline=rule_col, width=w1)
        draw.rectangle([side - pad2, top - pad2, side + iw + pad2, top + ih + pad2], outline=rule_col, width=w1)

        text_primary = (238, 240, 244) if dark_bg else (34, 36, 42)
        text_muted = (156, 162, 172) if dark_bg else (112, 118, 128)
        cap_font = _load_font(max(13, int(round(bottom * 0.17 * f_scale))), bold=True)
        ex_font = _load_font(max(10, int(round(bottom * 0.12 * f_scale))), bold=False, mono=True)
        footer_cy = top + ih + pad2 + (bottom - pad2) // 2
        if cap_str and exif_str:
            bb1 = draw.textbbox((0, 0), cap_str, font=cap_font)
            bb2 = draw.textbbox((0, 0), exif_str[:76], font=ex_font)
            draw.text(((cw - (bb1[2] - bb1[0])) // 2, footer_cy - int(bottom * 0.18)), cap_str, fill=text_primary, font=cap_font)
            draw.text(((cw - (bb2[2] - bb2[0])) // 2, footer_cy + int(bottom * 0.05)), exif_str[:76], fill=text_muted, font=ex_font)
        elif cap_str or exif_str:
            line = cap_str or exif_str
            fnt = cap_font if cap_str else ex_font
            bb = draw.textbbox((0, 0), line[:76], font=fnt)
            draw.text(((cw - (bb[2] - bb[0])) // 2, footer_cy - (bb[3] - bb[1]) // 2 - 1), line[:76], fill=text_primary, font=fnt)
        _paste_studio_logo(canvas, logo_path, cw - side, footer_cy, int(bottom * 0.34), align="right")
        out = canvas

    else:
        # Classic Polaroid instant-film frame
        bg_rgb = _parse_hex_rgb(bg_color, (255, 255, 255))
        dark_bg = _is_dark(bg_rgb)
        side = max(20, int(round(base * 0.065 * scale)))
        top = max(20, int(round(base * 0.065 * scale)))
        bottom = max(56, int(round(base * 0.22 * scale)))
        cw = iw + 2 * side
        ch = ih + top + bottom
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
        _paste_styled_photo(canvas, img, side, top, corner_radius=scaled_radius, drop_shadow=drop_shadow)
        draw = ImageDraw.Draw(canvas)

        if not drop_shadow and scaled_radius <= 0:
            inner_line = (58, 60, 68) if dark_bg else (218, 220, 226)
            draw.rectangle([side - 1, top - 1, side + iw, top + ih], outline=inner_line, width=max(1, base // 1000))

        text_primary = (236, 238, 242) if dark_bg else (32, 34, 40)
        text_muted = (156, 162, 172) if dark_bg else (118, 124, 134)
        cap_font = _load_font(max(14, int(round(bottom * 0.19 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.12 * f_scale))), bold=False)

        ty = top + ih + int(bottom * 0.24)
        if cap_str:
            bbox = draw.textbbox((0, 0), cap_str, font=cap_font)
            tw = bbox[2] - bbox[0]
            draw.text(((cw - tw) // 2, ty), cap_str, fill=text_primary, font=cap_font)
            ty += int(bottom * 0.28)
        if exif_str:
            bbox = draw.textbbox((0, 0), exif_str, font=ex_font)
            tw = bbox[2] - bbox[0]
            draw.text(((cw - tw) // 2, ty), exif_str, fill=text_muted, font=ex_font)
        _paste_studio_logo(canvas, logo_path, cw - side, top + ih + bottom // 2, int(bottom * 0.34), align="right")
        out = canvas

    # Optional Social aspect canvas pad (4:5, 1:1, or 9:16 Story)
    if aspect_target in ("4:5", "1:1", "9:16"):
        target_ratio = 0.8 if aspect_target == "4:5" else (1.0 if aspect_target == "1:1" else 9.0 / 16.0)
        ow, oh = out.size
        cur_ratio = ow / float(max(1, oh))
        if abs(cur_ratio - target_ratio) > 0.01:
            if cur_ratio > target_ratio:
                nw = ow
                nh = int(round(ow / target_ratio))
            else:
                nh = oh
                nw = int(round(oh * target_ratio))
            if frame_style in ("film_35mm", "film_120"):
                pad_bg = (16, 16, 18)
                padded = Image.new("RGB", (nw, nh), pad_bg)
            elif frame_style == "cinema_239":
                padded = Image.new("RGB", (nw, nh), (10, 10, 12))
            elif frame_style == "ambient_edge":
                padded = Image.new("RGB", (nw, nh), _sample_ambient_rgb(img))
            elif frame_style == "glass_blur":
                blur_pad = ImageOps.fit(img, (nw, nh), method=Image.Resampling.BILINEAR)
                blur_pad = blur_pad.filter(ImageFilter.GaussianBlur(radius=max(18, int(round(max(nw, nh) * 0.035)))))
                padded = Image.alpha_composite(blur_pad.convert("RGBA"), Image.new("RGBA", (nw, nh), (10, 12, 16, 88))).convert("RGB")
            else:
                padded = Image.new("RGB", (nw, nh), _parse_hex_rgb(bg_color, (255, 255, 255)))
            padded.paste(out, ((nw - ow) // 2, (nh - oh) // 2))
            out = padded

    return out


COLLAGE_ASPECT_DIMS: dict[str, tuple[int, int]] = {
    "4:5": (1600, 2000),
    "9:16": (1440, 2560),
    "1:1": (1800, 1800),
    "16:9": (2560, 1440),
    "4:6": (1200, 1800),
    "6:4": (1800, 1200),
}


def _fit_collage_slot(
    src: Image.Image,
    sw: int,
    sh: int,
    fit_mode: str,
    *,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
    zoom: float = 1.0,
) -> tuple[Image.Image, int, int]:
    """Fit a photo into a collage cell (sw x sh) with per-slot pan (-1..+1) and zoom (1..2.5)."""
    ox_n = max(-1.0, min(1.0, float(offset_x)))
    oy_n = max(-1.0, min(1.0, float(offset_y)))
    zm = max(1.0, min(2.5, float(zoom)))

    if fit_mode == "contain" and zm <= 1.01 and abs(ox_n) < 1e-3 and abs(oy_n) < 1e-3:
        im = _fit_image(src, sw, sh, mode="contain")
        ox = (sw - im.width) // 2
        oy = (sh - im.height) // 2
        return im, ox, oy

    iw, ih = src.size
    if fit_mode == "contain":
        # Allow zooming/panning even from contain mode
        base_scale = min(sw / float(max(1, iw)), sh / float(max(1, ih)))
    else:
        base_scale = max(sw / float(max(1, iw)), sh / float(max(1, ih)))

    eff_scale = base_scale * zm
    # Visible crop window in source pixel coordinates
    vis_w = min(float(iw), sw / eff_scale)
    vis_h = min(float(ih), sh / eff_scale)

    base_cx = 0.5
    base_cy = 0.22 if fit_mode == "cover_top" else 0.5
    # Panning right (positive ox_n) moves image right -> crop window shifts left
    cx = max(0.0, min(1.0, base_cx - ox_n * 0.5))
    cy = max(0.0, min(1.0, base_cy - oy_n * 0.5))

    max_x0 = max(0.0, iw - vis_w)
    max_y0 = max(0.0, ih - vis_h)
    x0 = max_x0 * cx
    y0 = max_y0 * cy

    cropped = src.crop((int(round(x0)), int(round(y0)), int(round(x0 + vis_w)), int(round(y0 + vis_h))))
    target_w = min(sw, max(8, int(round(vis_w * eff_scale))))
    target_h = min(sh, max(8, int(round(vis_h * eff_scale))))
    im = cropped.resize((target_w, target_h), Image.Resampling.LANCZOS)
    return im, (sw - target_w) // 2, (sh - target_h) // 2


def render_social_collage(
    images: list[Image.Image],
    *,
    template: str = "four_cut_strip",
    aspect: str = "9:16",
    bg_color: str = "#ffffff",
    bg_mode: str = "solid",  # "solid" | "glass_blur" | "ambient"
    fit_mode: str = "cover_top",  # "cover_top" | "cover_center" | "contain"
    margin_pct: float = 5.0,
    gutter_pct: float = 2.5,
    corner_radius: int = 12,
    drop_shadow: bool = False,
    cell_border_px: int = 0,
    header_title: str = "",
    caption: str = "AMEZI LUMINA STUDIO",
    font_scale: float = 1.0,
    logo_path: str | None = None,
    exif_text: str = "",
    slot_offsets: dict[str, dict[str, float]] | None = None,
    layout_out: dict[str, Any] | None = None,
    preview: bool = False,
) -> Image.Image:
    """Render a 12-template Social Collage, Story, or 4x6 Print Postcard layout."""
    if template == "four_cut_strip" and aspect == "9:16":
        cw, ch = (720, 1800) if preview else (1200, 3000)
    else:
        base_w, base_h = COLLAGE_ASPECT_DIMS.get(aspect, (1440, 2560))
        cw, ch = (base_w // 2, base_h // 2) if preview else (base_w, base_h)

    # Background Mode: solid / glass_blur / ambient
    if bg_mode == "glass_blur" and images:
        blur_bg = ImageOps.fit(images[0], (cw, ch), method=Image.Resampling.BILINEAR)
        blur_radius = max(18, int(round(max(cw, ch) * 0.032)))
        blur_bg = blur_bg.filter(ImageFilter.GaussianBlur(radius=blur_radius))
        scrim = Image.new("RGBA", (cw, ch), (10, 12, 16, 102))
        canvas = Image.alpha_composite(blur_bg.convert("RGBA"), scrim).convert("RGB")
        dark_bg = True
    elif bg_mode == "ambient" and images:
        bg_rgb = _sample_ambient_rgb(images[0])
        dark_bg = _is_dark(bg_rgb)
        canvas = Image.new("RGB", (cw, ch), bg_rgb)
    else:
        bg_rgb = _parse_hex_rgb(bg_color, (255, 255, 255))
        dark_bg = _is_dark(bg_rgb)
        canvas = Image.new("RGB", (cw, ch), bg_rgb)

    draw = ImageDraw.Draw(canvas)

    min_side = min(cw, ch)
    margin = max(12, int(round(min_side * max(1.0, min(16.0, float(margin_pct))) / 100.0)))
    gutter = max(4, int(round(min_side * max(0.0, min(10.0, float(gutter_pct))) / 100.0)))
    f_scale = max(0.75, min(1.5, float(font_scale)))
    head_str = (header_title or "").strip()
    cap_str = (caption or "").strip()
    ex_str = (exif_text or "").strip()

    header_h = max(40, int(round(ch * 0.06))) if head_str else 0
    footer_h = max(48, int(round(ch * (0.085 if (cap_str and ex_str) else 0.075)))) if (cap_str or ex_str or logo_path) else 0

    area_x = margin
    area_y = margin + header_h
    area_w = max(64, cw - 2 * margin)
    area_h = max(64, ch - 2 * margin - header_h - footer_h)

    def _grid_slots(r_cnt: int, c_cnt: int) -> list[tuple[int, int, int, int]]:
        sw = max(24, (area_w - gutter * (c_cnt - 1)) // c_cnt)
        sh = max(24, (area_h - gutter * (r_cnt - 1)) // r_cnt)
        out_slots: list[tuple[int, int, int, int]] = []
        for r in range(r_cnt):
            for c in range(c_cnt):
                x = area_x + c * (sw + gutter)
                y = area_y + r * (sh + gutter)
                w = (area_x + area_w - x) if c == c_cnt - 1 else sw
                h = (area_y + area_h - y) if r == r_cnt - 1 else sh
                out_slots.append((x, y, max(16, w), max(16, h)))
        return out_slots

    slots: list[tuple[int, int, int, int]] = []
    if template == "two_up_v":
        slots = _grid_slots(2, 1)
    elif template == "two_up_h":
        slots = _grid_slots(1, 2)
    elif template == "three_cut_strip":
        slots = _grid_slots(3, 1)
    elif template == "four_cut_strip":
        slots = _grid_slots(4, 1)
    elif template == "triptych_h":
        slots = _grid_slots(1, 3)
    elif template == "editorial_trio":
        left_w = max(48, int(round((area_w - gutter) * 0.58)))
        right_w = max(32, area_w - left_w - gutter)
        right_h = max(32, (area_h - gutter) // 2)
        slots = [
            (area_x, area_y, left_w, area_h),
            (area_x + left_w + gutter, area_y, right_w, right_h),
            (area_x + left_w + gutter, area_y + right_h + gutter, right_w, area_h - right_h - gutter),
        ]
    elif template == "hero_top_2":
        top_h = max(48, int(round((area_h - gutter) * 0.58)))
        bot_h = max(32, area_h - top_h - gutter)
        bot_w = max(32, (area_w - gutter) // 2)
        slots = [
            (area_x, area_y, area_w, top_h),
            (area_x, area_y + top_h + gutter, bot_w, bot_h),
            (area_x + bot_w + gutter, area_y + top_h + gutter, area_w - bot_w - gutter, bot_h),
        ]
    elif template == "hero_top_3":
        top_h = max(48, int(round((area_h - gutter) * 0.60)))
        bot_h = max(32, area_h - top_h - gutter)
        bot_w = max(24, (area_w - gutter * 2) // 3)
        slots = [
            (area_x, area_y, area_w, top_h),
            (area_x, area_y + top_h + gutter, bot_w, bot_h),
            (area_x + bot_w + gutter, area_y + top_h + gutter, bot_w, bot_h),
            (area_x + (bot_w + gutter) * 2, area_y + top_h + gutter, area_w - (bot_w + gutter) * 2, bot_h),
        ]
    elif template == "grid_2x3":
        slots = _grid_slots(3, 2)
    elif template == "grid_3x3":
        slots = _grid_slots(3, 3)
    elif template == "editorial_overlap":
        # Hero full-area photo with 2 crisp floating inset cards in bottom-right & top-left
        card_w = max(48, int(round(area_w * 0.44)))
        card_h = max(48, int(round(area_h * 0.36)))
        pad_in = max(14, int(round(min_side * 0.035)))
        slots = [
            (area_x, area_y, area_w, area_h),
            (area_x + pad_in, area_y + pad_in, card_w, card_h),
            (area_x + area_w - card_w - pad_in, area_y + area_h - card_h - pad_in, card_w, card_h),
        ]
    else:
        # grid_2x2
        slots = _grid_slots(2, 2)

    scaled_radius = int(round(max(0, corner_radius) * (min_side / 1200.0)))
    border_w = max(0, int(round(max(0, min(12, cell_border_px)) * (min_side / 1200.0))))
    border_col = (242, 244, 248) if dark_bg else (34, 38, 46)

    if layout_out is not None:
        layout_out["canvasW"] = cw
        layout_out["canvasH"] = ch
        layout_out["radius"] = scaled_radius
        layout_out["borderPx"] = border_w
        layout_out["slots"] = [
            {"index": idx, "x": sx, "y": sy, "w": sw, "h": sh}
            for idx, (sx, sy, sw, sh) in enumerate(slots)
        ]

    offsets_map = slot_offsets or {}
    if images:
        for idx, (sx, sy, sw, sh) in enumerate(slots):
            src = images[idx % len(images)]
            so = offsets_map.get(str(idx)) or {}
            fitted, ox, oy = _fit_collage_slot(
                src,
                sw,
                sh,
                fit_mode,
                offset_x=float(so.get("x", 0.0)),
                offset_y=float(so.get("y", 0.0)),
                zoom=float(so.get("zoom", 1.0)),
            )
            px, py = sx + ox, sy + oy
            is_overlap_card = template == "editorial_overlap" and idx > 0
            _paste_styled_photo(
                canvas,
                fitted,
                px,
                py,
                corner_radius=scaled_radius,
                drop_shadow=(drop_shadow or is_overlap_card),
            )
            eff_bw = border_w if border_w > 0 else (max(2, int(min_side * 0.004)) if is_overlap_card else 0)
            if eff_bw > 0:
                draw = ImageDraw.Draw(canvas)
                if scaled_radius > 0:
                    draw.rounded_rectangle(
                        [px, py, px + fitted.width - 1, py + fitted.height - 1],
                        radius=scaled_radius,
                        outline=(255, 255, 255) if is_overlap_card else border_col,
                        width=eff_bw,
                    )
                else:
                    draw.rectangle(
                        [px, py, px + fitted.width - 1, py + fitted.height - 1],
                        outline=(255, 255, 255) if is_overlap_card else border_col,
                        width=eff_bw,
                    )

    draw = ImageDraw.Draw(canvas)
    text_col = (240, 242, 246) if dark_bg else (24, 26, 32)
    muted_col = (182, 188, 198) if dark_bg else (106, 112, 122)

    if header_h > 0 and head_str:
        head_font = _load_font(max(14, int(round(header_h * 0.42 * f_scale))), bold=True)
        hbb = draw.textbbox((0, 0), head_str, font=head_font)
        htw, hth = hbb[2] - hbb[0], hbb[3] - hbb[1]
        head_cy = margin + header_h // 2 - max(2, int(header_h * 0.08))
        draw.text(((cw - htw) // 2, head_cy - hth // 2), head_str, fill=text_col, font=head_font)

    if footer_h > 0:
        footer_cy = ch - margin // 2 - footer_h // 2
        cap_font = _load_font(max(13, int(round(footer_h * 0.30 * f_scale))), bold=True)
        ex_font = _load_font(max(11, int(round(footer_h * 0.21 * f_scale))), bold=False, mono=True)
        if logo_path:
            _paste_studio_logo(canvas, logo_path, cw - margin, footer_cy, int(footer_h * 0.50), align="right")
            if cap_str and ex_str:
                draw.text((margin, footer_cy - int(footer_h * 0.28)), cap_str, fill=text_col, font=cap_font)
                draw.text((margin, footer_cy + int(footer_h * 0.05)), ex_str[:70], fill=muted_col, font=ex_font)
            elif cap_str or ex_str:
                line = cap_str or ex_str
                fnt = cap_font if cap_str else ex_font
                bbox = draw.textbbox((0, 0), line, font=fnt)
                th = bbox[3] - bbox[1]
                draw.text((margin, footer_cy - th // 2 - 1), line, fill=text_col, font=fnt)
        else:
            if cap_str and ex_str:
                bb1 = draw.textbbox((0, 0), cap_str, font=cap_font)
                bb2 = draw.textbbox((0, 0), ex_str[:76], font=ex_font)
                tw1 = bb1[2] - bb1[0]
                tw2 = bb2[2] - bb2[0]
                draw.text(((cw - tw1) // 2, footer_cy - int(footer_h * 0.28)), cap_str, fill=text_col, font=cap_font)
                draw.text(((cw - tw2) // 2, footer_cy + int(footer_h * 0.06)), ex_str[:76], fill=muted_col, font=ex_font)
            elif cap_str or ex_str:
                line = cap_str or ex_str
                fnt = cap_font if cap_str else ex_font
                bbox = draw.textbbox((0, 0), line, font=fnt)
                tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
                draw.text(((cw - tw) // 2, footer_cy - th // 2 - 1), line, fill=text_col, font=fnt)

    return canvas


def render_instagram_carousel_slides(
    images: list[Image.Image],
    *,
    slide_count: int = 3,
    slide_aspect: str = "4:5",
    layout_mode: str = "panoramic_split",
    bg_color: str = "#111114",
    padding_pct: float = 0.0,
    preview: bool = False,
) -> tuple[list[Image.Image], Image.Image]:
    """
    Build a seamless Instagram Carousel strip and slice it into exact 4:5 (1080x1350)
    or 1:1 (1080x1080) slides. Returns (slides, preview_strip_with_guides).
    """
    n_slides = max(2, min(6, int(slide_count)))
    if slide_aspect == "1:1":
        sw, sh = (540, 540) if preview else (1080, 1080)
    else:
        sw, sh = (540, 675) if preview else (1080, 1350)

    total_w = sw * n_slides
    total_h = sh
    bg_rgb = _parse_hex_rgb(bg_color, (17, 17, 20))
    canvas = Image.new("RGB", (total_w, total_h), bg_rgb)

    pad = int(round(sh * (max(0.0, min(18.0, padding_pct)) / 100.0)))
    inner_w = max(64, total_w - 2 * pad)
    inner_h = max(64, total_h - 2 * pad)

    if images:
        if layout_mode == "multi_strip" and len(images) > 1:
            # Stitch multiple photos horizontally at uniform height, then center-crop/fit into inner_w x inner_h
            gap = max(0, int(round(pad * 0.5)))
            resized: list[Image.Image] = []
            for im in images:
                sc = inner_h / float(max(1, im.height))
                rw = max(16, int(round(im.width * sc)))
                resized.append(im.resize((rw, inner_h), Image.Resampling.LANCZOS))
            strip_w = sum(im.width for im in resized) + gap * (len(resized) - 1)
            strip = Image.new("RGB", (max(1, strip_w), inner_h), bg_rgb)
            cx = 0
            for im in resized:
                strip.paste(im, (cx, 0))
                cx += im.width + gap
            fitted = ImageOps.fit(strip, (inner_w, inner_h), method=Image.Resampling.LANCZOS)
            canvas.paste(fitted, (pad, pad))
        else:
            # Panoramic single-photo split seamlessly across N slides
            hero = images[0]
            fitted = ImageOps.fit(hero, (inner_w, inner_h), method=Image.Resampling.LANCZOS)
            canvas.paste(fitted, (pad, pad))

    slides: list[Image.Image] = []
    for i in range(n_slides):
        slides.append(canvas.crop((i * sw, 0, (i + 1) * sw, sh)))

    # Build annotated preview strip with vertical cut lines & slide badges
    guide_img = canvas.copy()
    if preview:
        draw = ImageDraw.Draw(guide_img)
        badge_font = _load_font(max(14, sh // 28), bold=True)
        for i in range(1, n_slides):
            x = i * sw
            y = 0
            dash = max(10, sh // 40)
            while y < sh:
                draw.line([(x, y), (x, min(sh, y + dash))], fill=(56, 189, 248), width=3)
                y += dash * 2
        for i in range(n_slides):
            bx = i * sw + 14
            by = 14
            label = f"SLIDE {i + 1}/{n_slides}"
            bbox = draw.textbbox((0, 0), label, font=badge_font)
            tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
            draw.rounded_rectangle([bx - 6, by - 4, bx + tw + 10, by + th + 8], radius=6, fill=(15, 23, 42))
            draw.text((bx + 2, by + 1), label, fill=(240, 249, 255), font=badge_font)

    return slides, guide_img
