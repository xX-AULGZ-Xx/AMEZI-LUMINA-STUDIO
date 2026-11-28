"""Phase 26: Print, Contact Sheet & Social Collage Studio Engine (PDF/JPG Contact Sheets, Polaroid/35mm/Gallery Borders, IG Seamless Carousel)."""

from __future__ import annotations

import math
from pathlib import Path
from typing import Any

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageOps

from app.core.raw_loader import load_image_float32
from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage
from app.pipeline.geometry import GeometryStage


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


def format_exif_stamp(item: dict[str, Any]) -> str:
    """Format clean single-line camera & exposure EXIF string for captions/borders."""
    exif = item.get("exif") or {}
    parts: list[str] = []
    cam = exif.get("cameraModel") or exif.get("camera") or ""
    if cam:
        parts.append(str(cam).strip())
    fl = exif.get("focalLength")
    if fl:
        parts.append(f"{fl}mm" if not str(fl).endswith("mm") else str(fl))
    ap = exif.get("aperture") or exif.get("fNumber")
    if ap:
        ap_s = str(ap)
        parts.append(ap_s if ap_s.lower().startswith("f/") else f"f/{ap_s}")
    sh = exif.get("shutterSpeed") or exif.get("exposureTime")
    if sh:
        parts.append(str(sh))
    iso = exif.get("iso")
    if iso:
        parts.append(f"ISO {iso}")
    return " · ".join(parts)


def render_graded_pil(
    item: dict[str, Any],
    *,
    max_edge: int = 1600,
    use_proxy: bool = False,
    color_stage: ColorToneStage | None = None,
    geo_stage: GeometryStage | None = None,
) -> Image.Image:
    """Load an item's pixels and apply its saved non-destructive ColorTone + Geometry EditRecipe."""
    recipe = EditRecipe.model_validate(item.get("recipe") or {})
    src_path = Path(item.get("proxyPath") or item.get("filePath") or "") if use_proxy else Path(item.get("filePath") or "")
    if not src_path.exists():
        src_path = Path(item.get("proxyPath") or item.get("filePath") or "")

    img_f32: np.ndarray | None = None
    is_linear = False
    if use_proxy and src_path.exists():
        bgr = cv2.imread(str(src_path), cv2.IMREAD_COLOR)
        if bgr is not None and bgr.size > 0:
            h, w = bgr.shape[:2]
            longest = max(h, w)
            if longest > max_edge:
                sc = max_edge / float(longest)
                bgr = cv2.resize(bgr, (max(16, int(w * sc)), max(16, int(h * sc))), interpolation=cv2.INTER_AREA)
            img_f32 = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0

    if img_f32 is None:
        img_f32 = load_image_float32(src_path, max_edge=max_edge, raw_settings=recipe.raw)
        is_linear = False

    c_stage = color_stage or ColorToneStage()
    g_stage = geo_stage or GeometryStage()
    ctx = PipelineContext(metadata={"is_linear_raw": is_linear, "src_path": str(src_path)})
    out = c_stage.run(img_f32, recipe, ctx)
    ctx.metadata["is_linear_raw"] = False
    out = g_stage.run(out, recipe, ctx)
    u8 = np.clip(np.round(out * 255.0), 0, 255).astype(np.uint8)
    return Image.fromarray(u8, mode="RGB")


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
        total_pages_to_render = 1
    else:
        total_pages_to_render = total_pages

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
    for p_idx in range(total_pages_to_render):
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
) -> Image.Image:
    """Wrap a graded photo in Polaroid, 35mm Film Strip, or Fine-Art Gallery Mat borders."""
    iw, ih = img.size
    base = max(iw, ih)
    scale = max(0.5, min(1.8, float(border_scale)))
    exif_str = format_exif_stamp(item) if show_exif else ""
    cap_str = (caption or "").strip()

    if frame_style == "film_35mm":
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
        canvas.paste(img, (side, top))
        draw = ImageDraw.Draw(canvas)

        bevel_col = (72, 74, 82) if dark_bg else (206, 202, 194)
        pad_b = max(4, int(round(base * 0.008)))
        draw.rectangle([side - pad_b, top - pad_b, side + iw + pad_b, top + ih + pad_b], outline=bevel_col, width=max(1, base // 900))
        draw.rectangle([side - 1, top - 1, side + iw, top + ih], outline=bevel_col, width=1)

        text_primary = (232, 234, 240) if dark_bg else (40, 42, 48)
        text_muted = (156, 160, 170) if dark_bg else (120, 124, 134)
        cap_font = _load_font(max(13, int(round(bottom * 0.17))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.12))), bold=False)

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
        canvas.paste(img, (side, top))
        draw = ImageDraw.Draw(canvas)

        inner_line = (58, 60, 68) if dark_bg else (218, 220, 226)
        draw.rectangle([side - 1, top - 1, side + iw, top + ih], outline=inner_line, width=max(1, base // 1000))

        text_primary = (236, 238, 242) if dark_bg else (32, 34, 40)
        text_muted = (156, 162, 172) if dark_bg else (118, 124, 134)
        cap_font = _load_font(max(14, int(round(bottom * 0.19))), bold=True)
        ex_font = _load_font(max(11, int(round(bottom * 0.12))), bold=False)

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
        out = canvas

    # Optional Instagram aspect canvas pad (4:5 or 1:1)
    if aspect_target in ("4:5", "1:1"):
        target_ratio = 0.8 if aspect_target == "4:5" else 1.0
        ow, oh = out.size
        cur_ratio = ow / float(max(1, oh))
        if abs(cur_ratio - target_ratio) > 0.01:
            if cur_ratio > target_ratio:
                nw = ow
                nh = int(round(ow / target_ratio))
            else:
                nh = oh
                nw = int(round(oh * target_ratio))
            pad_bg = (17, 17, 20) if frame_style == "film_35mm" else _parse_hex_rgb(bg_color, (255, 255, 255))
            padded = Image.new("RGB", (nw, nh), pad_bg)
            padded.paste(out, ((nw - ow) // 2, (nh - oh) // 2))
            out = padded

    return out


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
