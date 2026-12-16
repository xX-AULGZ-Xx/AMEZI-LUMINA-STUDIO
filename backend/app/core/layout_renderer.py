"""Phase 139–140: Pro Layout Studio v2.0 — High-Res 300 DPI Renderer (JPEG / PNG / Multi-Page PDF),
System Fonts, Photo Mask Shapes, Brand Assets, 4 Background Modes, Crop Marks & Template Store."""

from __future__ import annotations

import copy
import json
import math
import re
import threading
import time
import unicodedata
import uuid
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

from app.core.print_studio import (
    _extract_item_exif,
    _load_font,
    _make_rounded_mask,
    _parse_hex_rgb,
    format_exposure_line,
    render_graded_pil,
)


_BOLD_WEIGHT_HINTS = ("bold", "black", "heavy", "ultra", "extra", "semi", "demi", "700", "800", "900")


def _font_needs_faux_bold(font: ImageFont.FreeTypeFont | ImageFont.ImageFont, bold: bool) -> bool:
    """Return True when bold=True is requested but the loaded TTF/OTF is Regular/Normal weight."""
    if not bold:
        return False
    try:
        fam, style = font.getname()
        low = f"{fam or ''} {style or ''}".lower()
        return not any(h in low for h in _BOLD_WEIGHT_HINTS)
    except Exception:
        return False


def _load_styled_font(
    size: int,
    family: str = "sans",
    bold: bool = False,
    font_id: str | None = None,
    font_scanner: Any = None,
) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    size = max(10, int(size))
    if font_id and font_scanner is not None:
        fp = font_scanner.resolve_font_path(font_id)
        if fp is not None:
            try:
                loaded = ImageFont.truetype(str(fp), size=size)
                # If bold=True on a Regular font, check if the same family has a true Bold sibling font first
                if _font_needs_faux_bold(loaded, bold):
                    try:
                        fam_name = (loaded.getname()[0] or "").strip().lower()
                        if fam_name and hasattr(font_scanner, "list_fonts"):
                            for f_entry in font_scanner.list_fonts():
                                if (f_entry.get("family") or "").strip().lower() == fam_name:
                                    st = (f_entry.get("style") or "").lower()
                                    if "bold" in st and "italic" not in st and "oblique" not in st:
                                        bfp = font_scanner.resolve_font_path(f_entry.get("id"))
                                        if bfp is not None:
                                            return ImageFont.truetype(str(bfp), size=size)
                    except Exception:
                        pass
                return loaded
            except Exception:
                pass

    fam = (family or "sans").lower()
    if fam == "mono":
        return _load_font(size, bold=bold, mono=True)
    if fam == "serif":
        candidates = (
            ["C:/Windows/Fonts/georgiab.ttf", "C:/Windows/Fonts/timesbd.ttf"]
            if bold
            else ["C:/Windows/Fonts/georgia.ttf", "C:/Windows/Fonts/times.ttf"]
        )
        for p in candidates:
            if Path(p).exists():
                try:
                    return ImageFont.truetype(p, size=size)
                except Exception:
                    pass
    return _load_font(size, bold=bold, mono=False)


def _make_angled_gradient(width_px: int, height_px: int, rgb0: tuple[int, int, int], rgb1: tuple[int, int, int], angle_deg: float) -> Image.Image:
    return _make_multi_angled_gradient(width_px, height_px, [rgb0, rgb1], angle_deg)


def _make_multi_angled_gradient(
    width_px: int,
    height_px: int,
    stops_rgb: list[tuple[int, int, int]],
    angle_deg: float,
) -> Image.Image:
    w = max(1, int(width_px))
    h = max(1, int(height_px))
    if not stops_rgb:
        stops_rgb = [(255, 255, 255), (255, 255, 255)]
    if len(stops_rgb) == 1:
        return Image.new("RGBA", (w, h), (*stops_rgb[0], 255))

    rad = math.radians(float(angle_deg) % 360.0)
    dx = math.sin(rad)
    dy = -math.cos(rad)
    xs = np.linspace(-0.5, 0.5, w, dtype=np.float32)[None, :]
    ys = np.linspace(-0.5, 0.5, h, dtype=np.float32)[:, None]
    proj = xs * dx + ys * dy
    pmin, pmax = float(proj.min()), float(proj.max())
    span = max(1e-5, pmax - pmin)
    t = np.clip((proj - pmin) / span, 0.0, 1.0)

    n = len(stops_rgb)
    scaled = t * float(n - 1)
    idx0 = np.clip(np.floor(scaled).astype(np.int32), 0, n - 2)
    frac = (scaled - idx0)[..., None]
    palette = np.array(stops_rgb, dtype=np.float32)
    c0 = palette[idx0]
    c1 = palette[idx0 + 1]
    grad = np.clip(c0 * (1.0 - frac) + c1 * frac, 0.0, 255.0).astype(np.uint8)
    return Image.fromarray(grad, mode="RGB").convert("RGBA")


def _apply_procedural_texture(base_rgba: Image.Image, texture_kind: str) -> Image.Image:
    w, h = base_rgba.size
    rng = np.random.default_rng(1402026)
    # Generate noise at 1/2 scale for natural organic paper/grain fiber feel, then resize
    sw, sh = max(64, w // 2), max(64, h // 2)
    arr = np.array(base_rgba.convert("RGB"), dtype=np.float32)

    kind = (texture_kind or "paper_warm").lower()
    if kind == "linen":
        # Subtle woven horizontal + vertical linen threads
        xs = np.arange(w, dtype=np.float32)[None, :]
        ys = np.arange(h, dtype=np.float32)[:, None]
        weave = (np.sin(xs * 1.15) * 3.5 + np.sin(ys * 1.15) * 3.5)[..., None]
        noise = rng.normal(0.0, 3.2, size=(sh, sw, 1)).astype(np.float32)
        noise_full = np.array(
            Image.fromarray(np.clip(noise[..., 0] + 128.0, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )[..., None] - 128.0
        out = np.clip(arr + weave + noise_full, 0, 255).astype(np.uint8)
    elif kind == "film_grain":
        noise = rng.normal(0.0, 7.5, size=(sh, sw, 1)).astype(np.float32)
        noise_full = np.array(
            Image.fromarray(np.clip(noise[..., 0] + 128.0, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.NEAREST),
            dtype=np.float32,
        )[..., None] - 128.0
        out = np.clip(arr + noise_full, 0, 255).astype(np.uint8)
    elif kind == "dark_slate":
        noise = rng.normal(0.0, 5.0, size=(sh, sw, 1)).astype(np.float32)
        noise_full = np.array(
            Image.fromarray(np.clip(noise[..., 0] + 128.0, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )[..., None] - 128.0
        # Slight radial vignette
        vx = np.linspace(-1.0, 1.0, w, dtype=np.float32)[None, :]
        vy = np.linspace(-1.0, 1.0, h, dtype=np.float32)[:, None]
        vig = (1.0 - 0.16 * np.clip(vx * vx + vy * vy, 0.0, 1.5))[..., None]
        out = np.clip(arr * vig + noise_full, 0, 255).astype(np.uint8)
    else:
        # paper_warm: fine warm fiber grain
        noise = rng.normal(0.0, 4.5, size=(sh, sw, 1)).astype(np.float32)
        noise_full = np.array(
            Image.fromarray(np.clip(noise[..., 0] + 128.0, 0, 255).astype(np.uint8)).resize((w, h), Image.Resampling.BILINEAR),
            dtype=np.float32,
        )[..., None] - 128.0
        out = np.clip(arr + noise_full, 0, 255).astype(np.uint8)
    return Image.fromarray(out, mode="RGB").convert("RGBA")


def _make_background(
    width_px: int,
    height_px: int,
    page: dict[str, Any],
    items_by_id: dict[str, dict[str, Any]],
    cache_dir: Path | None = None,
    stage_registry: Any = None,
    use_proxy: bool = False,
) -> Image.Image:
    bg_color = str(page.get("bgColor") or "#ffffff")
    bg_gradient = page.get("bgGradient")
    bg_mode = str(page.get("bgMode") or ("gradient" if bg_gradient else "solid")).lower()
    rgb0 = _parse_hex_rgb(bg_color, (255, 255, 255))

    if bg_mode == "gradient" and bg_gradient and str(bg_gradient).strip():
        parts = [p.strip() for p in str(bg_gradient).split(",") if p.strip()]
        rgb1 = _parse_hex_rgb(parts[-1], rgb0)
        rgb_start = _parse_hex_rgb(parts[0], rgb0) if len(parts) >= 2 else rgb0
        angle = float(page.get("bgGradientAngle", 180.0))
        return _make_angled_gradient(width_px, height_px, rgb_start, rgb1, angle)

    if bg_mode == "blur_photo":
        bg_item_id = page.get("bgPhotoItemId")
        if not bg_item_id:
            for el in page.get("elements") or []:
                if el.get("type") == "photo" and el.get("itemId"):
                    bg_item_id = el.get("itemId")
                    break
        if bg_item_id and bg_item_id in items_by_id:
            graded = render_graded_pil(
                items_by_id[bg_item_id],
                max_edge=min(1400, max(600, max(width_px, height_px) // 2)),
                use_proxy=use_proxy,
                cache_dir=cache_dir,
                stage_registry=stage_registry,
            )
            fitted = _crop_cover_pan_zoom(graded, width_px, height_px, 0.0, 0.0, 1.08)
            blur_rad = max(12, int(round(min(width_px, height_px) * 0.032)))
            blurred = fitted.filter(ImageFilter.GaussianBlur(radius=blur_rad)).convert("RGBA")
            ov_op = float(np.clip(float(page.get("bgOverlayOpacity", 0.35)), 0.0, 0.92))
            if ov_op > 0.01:
                scrim = Image.new("RGBA", (width_px, height_px), (*rgb0, int(round(ov_op * 255))))
                blurred.alpha_composite(scrim, (0, 0))
            return blurred

    base = Image.new("RGBA", (width_px, height_px), (*rgb0, 255))
    if bg_mode == "texture":
        return _apply_procedural_texture(base, str(page.get("bgTexture") or "paper_warm"))
    return base


def _crop_cover_pan_zoom(
    src: Image.Image,
    target_w: int,
    target_h: int,
    pan_x: float = 0.0,
    pan_y: float = 0.0,
    zoom: float = 1.0,
) -> Image.Image:
    target_w = max(4, int(target_w))
    target_h = max(4, int(target_h))
    z = max(1.0, min(5.0, float(zoom)))
    sw, sh = src.size
    if sw <= 0 or sh <= 0:
        return Image.new("RGB", (target_w, target_h), (24, 24, 28))

    scale_base = max(target_w / float(sw), target_h / float(sh))
    scale = scale_base * z
    rw = max(target_w, int(round(sw * scale)))
    rh = max(target_h, int(round(sh * scale)))
    resized = src.resize((rw, rh), Image.Resampling.LANCZOS)

    max_ox = max(0.0, (rw - target_w) * 0.5)
    max_oy = max(0.0, (rh - target_h) * 0.5)
    cx = max_ox - float(np.clip(pan_x, -1.0, 1.0)) * max_ox
    cy = max_oy - float(np.clip(pan_y, -1.0, 1.0)) * max_oy
    x0 = int(np.clip(round(cx), 0, max(0, rw - target_w)))
    y0 = int(np.clip(round(cy), 0, max(0, rh - target_h)))
    return resized.crop((x0, y0, x0 + target_w, y0 + target_h))


def _blend_rgb_float32(base: np.ndarray, src: np.ndarray, mode: str) -> np.ndarray:
    """W3C / Photoshop float32 RGB blend equations in [0..1]."""
    m = (mode or "normal").lower()
    if m == "multiply":
        return base * src
    if m == "screen":
        return 1.0 - (1.0 - base) * (1.0 - src)
    if m == "overlay":
        return np.where(base < 0.5, 2.0 * base * src, 1.0 - 2.0 * (1.0 - base) * (1.0 - src))
    if m == "soft-light":
        # Pegtop smooth soft-light formula matching CSS/Photoshop
        return (1.0 - 2.0 * src) * (base * base) + 2.0 * src * base
    if m == "darken":
        return np.minimum(base, src)
    if m == "lighten":
        return np.maximum(base, src)
    return src


def _apply_layer_fx_shadow(layer_rgba: Image.Image, fx_shadow: dict[str, Any], canvas_min: int) -> Image.Image:
    """Apply Photoshop-style Drop Shadow Layer FX behind any RGBA element."""
    if not fx_shadow or not fx_shadow.get("enabled"):
        return layer_rgba
    scale = canvas_min / 1000.0
    ox = int(round(float(fx_shadow.get("offsetX", 4.0)) * scale))
    oy = int(round(float(fx_shadow.get("offsetY", 6.0)) * scale))
    # CSS drop-shadow blur radius == 2 * Gaussian sigma; match 1:1 with canvas preview
    blur_sigma = max(0.8, float(fx_shadow.get("blur", 12.0)) * scale * 0.5)
    op = float(np.clip(float(fx_shadow.get("opacity", 0.55)), 0.0, 1.0))
    rgb = _parse_hex_rgb(str(fx_shadow.get("color") or "#000000"), (0, 0, 0))

    pad = max(int(math.ceil(blur_sigma * 3.0)) + max(abs(ox), abs(oy)) + 6, 8)
    out = Image.new("RGBA", (layer_rgba.width + pad * 2, layer_rgba.height + pad * 2), (0, 0, 0, 0))
    alpha = layer_rgba.split()[3]
    sh_alpha = alpha.point(lambda v: int(round(v * op)))
    sh_fill = Image.new("RGBA", layer_rgba.size, (*rgb, 255))
    sh_fill.putalpha(sh_alpha)

    sh_layer = Image.new("RGBA", out.size, (0, 0, 0, 0))
    sh_layer.paste(sh_fill, (pad + ox, pad + oy), sh_alpha)
    sh_layer = sh_layer.filter(ImageFilter.GaussianBlur(radius=blur_sigma))
    out.alpha_composite(sh_layer, (0, 0))
    out.alpha_composite(layer_rgba, (pad, pad))
    return out


def _composite_rotated(
    canvas: Image.Image,
    layer_rgba: Image.Image,
    center_x: float,
    center_y: float,
    rotation_deg: float = 0.0,
    opacity: float = 1.0,
    flip_x: bool = False,
    flip_y: bool = False,
    blend_mode: str = "normal",
    fx_shadow: dict[str, Any] | None = None,
    canvas_min: int = 1000,
) -> None:
    op = float(np.clip(opacity, 0.0, 1.0))
    if op <= 1e-4:
        return
    work = layer_rgba
    if flip_x:
        work = work.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    if flip_y:
        work = work.transpose(Image.Transpose.FLIP_TOP_BOTTOM)
    if fx_shadow and fx_shadow.get("enabled"):
        work = _apply_layer_fx_shadow(work, fx_shadow, canvas_min)
    if op < 0.999:
        r, g, b, a = work.split()
        a = a.point(lambda v: int(round(v * op)))
        work = Image.merge("RGBA", (r, g, b, a))
    if abs(rotation_deg) > 0.05:
        work = work.rotate(-float(rotation_deg), expand=True, resample=Image.Resampling.BICUBIC)
    px = int(round(center_x - work.width * 0.5))
    py = int(round(center_y - work.height * 0.5))

    mode = (blend_mode or "normal").lower()
    if mode == "normal":
        canvas.alpha_composite(work, (px, py))
        return

    # Compute clamped overlap ROI for fast float32 Photoshop Blend Mode compositing
    cw, ch = canvas.size
    x0 = max(0, px)
    y0 = max(0, py)
    x1 = min(cw, px + work.width)
    y1 = min(ch, py + work.height)
    if x1 <= x0 or y1 <= y0:
        return

    sx0, sy0 = x0 - px, y0 - py
    sx1, sy1 = sx0 + (x1 - x0), sy0 + (y1 - y0)
    dst_crop = np.array(canvas.crop((x0, y0, x1, y1)), dtype=np.float32) / 255.0
    src_crop = np.array(work.crop((sx0, sy0, sx1, sy1)), dtype=np.float32) / 255.0

    dst_rgb = dst_crop[..., :3]
    src_rgb = src_crop[..., :3]
    src_a = src_crop[..., 3:4]
    blended = _blend_rgb_float32(dst_rgb, src_rgb, mode)
    out_rgb = np.clip(dst_rgb * (1.0 - src_a) + blended * src_a, 0.0, 1.0)
    out_rgba = np.concatenate([out_rgb, np.ones_like(src_a)], axis=-1)
    canvas.paste(Image.fromarray((out_rgba * 255.0 + 0.5).astype(np.uint8), mode="RGBA"), (x0, y0))


def _make_shape_mask(w: int, h: int, mask_shape: str, radius_px: int) -> Image.Image:
    shape = (mask_shape or "rect").lower()
    if shape == "circle":
        mask = Image.new("L", (w * 2, h * 2), 0)
        d = ImageDraw.Draw(mask)
        d.ellipse([0, 0, w * 2 - 1, h * 2 - 1], fill=255)
        return mask.resize((w, h), Image.Resampling.LANCZOS)
    if shape == "arch":
        # Semicircular top dome + straight bottom half
        mask = Image.new("L", (w * 2, h * 2), 0)
        d = ImageDraw.Draw(mask)
        arch_h = min(w * 2, h * 2)
        d.ellipse([0, 0, w * 2 - 1, arch_h - 1], fill=255)
        d.rectangle([0, arch_h // 2, w * 2 - 1, h * 2 - 1], fill=255)
        return mask.resize((w, h), Image.Resampling.LANCZOS)
    if shape == "pill":
        return _make_rounded_mask(w, h, min(w, h) // 2)
    if radius_px > 0:
        return _make_rounded_mask(w, h, radius_px)
    return Image.new("L", (w, h), 255)


def _render_photo_element(
    el: dict[str, Any],
    el_w: int,
    el_h: int,
    canvas_min: int,
    items_by_id: dict[str, dict[str, Any]],
    cache_dir: Path | None,
    stage_registry: Any,
    use_proxy: bool,
) -> Image.Image:
    item_id = el.get("itemId")
    zoom = max(1.0, min(5.0, float(el.get("zoom", 1.0))))
    pan_x = float(el.get("panX", 0.0))
    pan_y = float(el.get("panY", 0.0))
    mask_shape = str(el.get("maskShape") or "rect").lower()
    radius_px = int(round(float(el.get("radiusPx", 0.0)) * (canvas_min / 1000.0)))
    border_w = int(round(float(el.get("borderWidth", 0.0)) * (canvas_min / 1000.0)))
    border_rgb = _parse_hex_rgb(str(el.get("borderColor") or "#ffffff"), (255, 255, 255))
    has_shadow = bool(el.get("shadow", False)) or (mask_shape == "polaroid")

    # Polaroid frame inset: classic white matte border + taller bottom chin
    if mask_shape == "polaroid":
        side_pad = max(6, int(round(min(el_w, el_h) * 0.06)))
        bottom_pad = max(18, int(round(el_h * 0.19)))
        inner_w = max(8, el_w - side_pad * 2)
        inner_h = max(8, el_h - side_pad - bottom_pad)
    else:
        side_pad = 0
        inner_w, inner_h = el_w, el_h

    if item_id and item_id in items_by_id:
        need_edge = max(600, min(6000, int(round(max(inner_w, inner_h) * zoom * 1.05))))
        graded = render_graded_pil(
            items_by_id[item_id],
            max_edge=need_edge,
            use_proxy=use_proxy,
            cache_dir=cache_dir,
            stage_registry=stage_registry,
        )
        fitted = _crop_cover_pan_zoom(graded, inner_w, inner_h, pan_x=pan_x, pan_y=pan_y, zoom=zoom)
    else:
        fitted = Image.new("RGB", (inner_w, inner_h), (34, 38, 46))
        d = ImageDraw.Draw(fitted)
        d.line([(0, 0), (inner_w - 1, inner_h - 1)], fill=(60, 66, 78), width=max(1, inner_w // 220))
        d.line([(inner_w - 1, 0), (0, inner_h - 1)], fill=(60, 66, 78), width=max(1, inner_w // 220))

    if mask_shape == "polaroid":
        card = Image.new("RGBA", (el_w, el_h), (250, 249, 246, 255))
        card.paste(fitted.convert("RGBA"), (side_pad, side_pad))
        # Crisp subtle hairline around inner photo
        d_card = ImageDraw.Draw(card)
        d_card.rectangle(
            [side_pad, side_pad, side_pad + inner_w - 1, side_pad + inner_h - 1],
            outline=(220, 218, 214, 255),
            width=max(1, canvas_min // 1400),
        )
        photo_rgba = card
        shape_mask = _make_rounded_mask(el_w, el_h, max(2, int(round(canvas_min * 0.004))))
        photo_rgba.putalpha(shape_mask)
    else:
        photo_rgba = fitted.convert("RGBA")
        shape_mask = _make_shape_mask(el_w, el_h, mask_shape, radius_px)
        photo_rgba.putalpha(shape_mask)

    pad = max(18, int(round(canvas_min * 0.025))) if has_shadow else max(0, border_w)
    out = Image.new("RGBA", (el_w + pad * 2, el_h + pad * 2), (0, 0, 0, 0))

    if has_shadow:
        sh_blur = max(6, int(round(canvas_min * 0.014)))
        sh_off = max(3, int(round(canvas_min * 0.006)))
        sh_layer = Image.new("RGBA", out.size, (0, 0, 0, 0))
        sh_fill = Image.new("RGBA", (el_w, el_h), (0, 0, 0, 105))
        sh_layer.paste(sh_fill, (pad, pad + sh_off), shape_mask)
        sh_layer = sh_layer.filter(ImageFilter.GaussianBlur(radius=sh_blur))
        out.alpha_composite(sh_layer, (0, 0))

    out.alpha_composite(photo_rgba, (pad, pad))

    if border_w > 0 and mask_shape != "polaroid":
        draw = ImageDraw.Draw(out)
        bbox = [pad, pad, pad + el_w - 1, pad + el_h - 1]
        if mask_shape == "circle":
            draw.ellipse(bbox, outline=(*border_rgb, 255), width=border_w)
        elif mask_shape == "pill":
            draw.rounded_rectangle(bbox, radius=min(el_w, el_h) // 2, outline=(*border_rgb, 255), width=border_w)
        elif mask_shape == "arch":
            # Trace arch border via dilated mask difference
            pass
        elif radius_px > 0:
            draw.rounded_rectangle(bbox, radius=radius_px, outline=(*border_rgb, 255), width=border_w)
        else:
            draw.rectangle(bbox, outline=(*border_rgb, 255), width=border_w)

    return out


def _render_image_asset_element(
    el: dict[str, Any],
    el_w: int,
    el_h: int,
    brand_asset_store: Any,
) -> Image.Image:
    out = Image.new("RGBA", (el_w, el_h), (0, 0, 0, 0))
    asset_id = el.get("assetId")
    if not asset_id or brand_asset_store is None:
        return out
    fp = brand_asset_store.get_asset_path(asset_id)
    if fp is None or fp.suffix.lower() == ".svg":
        return out
    try:
        with Image.open(fp) as raw:
            im = raw.convert("RGBA")
        sw, sh = im.size
        if sw <= 0 or sh <= 0:
            return out
        scale = min(el_w / float(sw), el_h / float(sh))
        rw = max(2, int(round(sw * scale)))
        rh = max(2, int(round(sh * scale)))
        resized = im.resize((rw, rh), Image.Resampling.LANCZOS)

        tint_hex = str(el.get("tintColor") or "").strip()
        if tint_hex and tint_hex != "transparent":
            tr, tg, tb = _parse_hex_rgb(tint_hex, (255, 255, 255))
            _, _, _, a = resized.split()
            tinted = Image.new("RGBA", resized.size, (tr, tg, tb, 255))
            tinted.putalpha(a)
            resized = tinted

        ox = (el_w - rw) // 2
        oy = (el_h - rh) // 2
        out.alpha_composite(resized, (ox, oy))
    except Exception:
        pass
    return out


def _render_shape_element(el: dict[str, Any], el_w: int, el_h: int, canvas_min: int) -> Image.Image:
    out = Image.new("RGBA", (el_w, el_h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)
    kind = str(el.get("shapeKind") or "rect").lower()
    fill_hex = str(el.get("fillColor") or "")
    stroke_hex = str(el.get("strokeColor") or "")
    stroke_w = max(0, int(round(float(el.get("strokeWidth", 0.0)) * (canvas_min / 1000.0))))
    radius_px = max(0, int(round(float(el.get("radiusPx", 0.0)) * (canvas_min / 1000.0))))

    fill_rgba = (*_parse_hex_rgb(fill_hex), 255) if fill_hex and fill_hex != "transparent" else None
    stroke_rgba = (*_parse_hex_rgb(stroke_hex), 255) if (stroke_hex and stroke_hex != "transparent" and stroke_w > 0) else None

    if kind == "line":
        cy = el_h // 2
        col = fill_rgba or stroke_rgba or (255, 255, 255, 255)
        lw = max(1, stroke_w if stroke_w > 0 else max(2, el_h))
        draw.line([(0, cy), (el_w - 1, cy)], fill=col, width=lw)
    elif kind == "circle":
        draw.ellipse([0, 0, el_w - 1, el_h - 1], fill=fill_rgba, outline=stroke_rgba, width=stroke_w)
    else:
        if radius_px > 0:
            draw.rounded_rectangle([0, 0, el_w - 1, el_h - 1], radius=radius_px, fill=fill_rgba, outline=stroke_rgba, width=stroke_w)
        else:
            draw.rectangle([0, 0, el_w - 1, el_h - 1], fill=fill_rgba, outline=stroke_rgba, width=stroke_w)
    return out


_THAI_UPPER_VOWELS = frozenset("\u0e31\u0e34\u0e35\u0e36\u0e37\u0e47")
_THAI_TONE_MARKS = frozenset("\u0e48\u0e49\u0e4a\u0e4b\u0e4c\u0e4d")
_THAI_TALL_CONSONANTS = frozenset("\u0e1b\u0e1d\u0e1f\u0e2c")


def _split_graphemes(text: str) -> list[str]:
    """Group base characters with trailing Unicode combining marks (Thai vowels/tones, accents)."""
    clusters: list[str] = []
    for ch in text:
        cat = unicodedata.category(ch)
        if clusters and cat in ("Mn", "Mc", "Me"):
            clusters[-1] += ch
        else:
            clusters.append(ch)
    return clusters


def _cluster_advance(font: ImageFont.FreeTypeFont | ImageFont.ImageFont, cluster: str, draw: ImageDraw.ImageDraw) -> float:
    try:
        adv = float(font.getlength(cluster))
        if adv > 0.0 or cluster.strip() == "":
            return adv
    except Exception:
        pass
    bbox = draw.textbbox((0, 0), cluster, font=font)
    return float(max(0, bbox[2] - bbox[0]))


def _draw_cluster(
    draw: ImageDraw.ImageDraw,
    x: float,
    y: float,
    cluster: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    fill: tuple[int, int, int, int],
    kwargs: dict[str, Any],
) -> None:
    """Draw a single grapheme cluster, lifting stacked Thai tone marks above upper vowels when libraqm is absent."""
    if len(cluster) >= 2:
        has_upper = any(c in _THAI_UPPER_VOWELS for c in cluster[1:])
        has_tone = any(c in _THAI_TONE_MARKS for c in cluster[1:])
        if has_upper and has_tone:
            base_part = "".join(c for c in cluster if c not in _THAI_TONE_MARKS)
            tone_part = "".join(c for c in cluster if c in _THAI_TONE_MARKS)
            draw.text((x, y), base_part, font=font, fill=fill, **kwargs)
            fsize = float(getattr(font, "size", 32))
            adv = _cluster_advance(font, base_part, draw)
            # Lift tone mark cleanly above the upper vowel (e.g. กั้, นี้, หิ้ว)
            lift_y = fsize * 0.22
            shift_x = -fsize * 0.08 if cluster[0] in _THAI_TALL_CONSONANTS else 0.0
            draw.text((x + adv + shift_x, y - lift_y), tone_part, font=font, fill=fill, **kwargs)
            return
    draw.text((x, y), cluster, font=font, fill=fill, **kwargs)


def _draw_spaced_text(
    draw: ImageDraw.ImageDraw,
    x: float,
    y: float,
    line: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    fill: tuple[int, int, int, int],
    tracking_px: float,
    stroke_width: int = 0,
    stroke_fill: tuple[int, int, int, int] | None = None,
) -> None:
    kwargs: dict[str, Any] = {}
    if stroke_width > 0 and stroke_fill is not None:
        kwargs["stroke_width"] = stroke_width
        kwargs["stroke_fill"] = stroke_fill
    clusters = _split_graphemes(line)
    has_stacked_thai = any(
        len(cl) >= 2 and any(c in _THAI_UPPER_VOWELS for c in cl[1:]) and any(c in _THAI_TONE_MARKS for c in cl[1:])
        for cl in clusters
    )
    if abs(tracking_px) < 0.25 and not has_stacked_thai:
        draw.text((x, y), line, font=font, fill=fill, **kwargs)
        return
    cx = x
    for cl in clusters:
        _draw_cluster(draw, cx, y, cl, font, fill, kwargs)
        cx += _cluster_advance(font, cl, draw) + tracking_px


def _measure_spaced_line(
    draw: ImageDraw.ImageDraw,
    line: str,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    tracking_px: float,
) -> tuple[float, float]:
    if not line:
        bbox = draw.textbbox((0, 0), "Ag", font=font)
        return 0.0, float(bbox[3] - bbox[1])
    bbox_full = draw.textbbox((0, 0), line, font=font)
    line_h = float(max(1, bbox_full[3] - bbox_full[1]))
    if abs(tracking_px) < 0.25:
        return _cluster_advance(font, line, draw), line_h
    clusters = _split_graphemes(line)
    total_w = 0.0
    for idx, cl in enumerate(clusters):
        total_w += _cluster_advance(font, cl, draw)
        if idx < len(clusters) - 1:
            total_w += tracking_px
    return total_w, line_h


def _apply_text_case(text: str, text_case: str) -> str:
    c = (text_case or "none").lower()
    if c == "upper":
        return text.upper()
    if c == "lower":
        return text.lower()
    if c == "title":
        return re.sub(r"\b([a-zA-Z])(\w*)", lambda m: m.group(1).upper() + m.group(2).lower(), text)
    return text


def _render_curved_text_rgba(
    text: str,
    el_w: int,
    el_h: int,
    pad: int,
    font: ImageFont.FreeTypeFont | ImageFont.ImageFont,
    fill_rgba: tuple[int, int, int, int],
    tracking_px: float,
    curve_deg: float,
    stroke_px: int = 0,
    stroke_rgba: tuple[int, int, int, int] | None = None,
) -> Image.Image:
    """Render characters along a circular arc matching SVG textPath curvature."""
    canvas = Image.new("RGBA", (el_w + pad * 2, el_h + pad * 2), (0, 0, 0, 0))
    clean = " ".join((text or "").splitlines()).strip()
    if not clean:
        return canvas

    tmp_draw = ImageDraw.Draw(canvas)
    clusters = _split_graphemes(clean)
    char_widths: list[float] = []
    max_h = 0.0
    for cl in clusters:
        bb = tmp_draw.textbbox((0, 0), cl, font=font)
        char_widths.append(max(4.0, _cluster_advance(font, cl, tmp_draw)))
        max_h = max(max_h, float(bb[3] - bb[1]))
    total_w = sum(char_widths) + tracking_px * max(0, len(clusters) - 1)
    if total_w <= 1.0:
        return canvas

    arc_rad = math.radians(max(-180.0, min(180.0, float(curve_deg))))
    if abs(arc_rad) < 0.02:
        return canvas
    radius = total_w / abs(arc_rad)
    cx = pad + el_w * 0.5
    # Center arc vertically inside el_h
    arc_sag = radius * (1.0 - math.cos(abs(arc_rad) * 0.5))
    cy = (pad + el_h * 0.5 + radius - arc_sag * 0.5) if arc_rad > 0 else (pad + el_h * 0.5 - radius + arc_sag * 0.5)

    cur_pos = -total_w * 0.5
    for cl, cw in zip(clusters, char_widths):
        mid = cur_pos + cw * 0.5
        theta = (mid / total_w) * arc_rad
        if arc_rad > 0:
            px = cx + radius * math.sin(theta)
            py = cy - radius * math.cos(theta)
            rot_deg = -math.degrees(theta)
        else:
            px = cx - radius * math.sin(theta)
            py = cy + radius * math.cos(theta)
            rot_deg = -math.degrees(theta)

        g_pad = max(12, stroke_px * 2 + 8)
        gw = int(math.ceil(cw + g_pad * 2))
        gh = int(math.ceil(max_h * 1.65 + g_pad * 2))
        glyph = Image.new("RGBA", (gw, gh), (0, 0, 0, 0))
        gd = ImageDraw.Draw(glyph)
        kwargs: dict[str, Any] = {}
        if stroke_px > 0 and stroke_rgba is not None:
            kwargs["stroke_width"] = stroke_px
            kwargs["stroke_fill"] = stroke_rgba
        _draw_cluster(gd, g_pad, g_pad + max_h * 0.2, cl, font, fill_rgba, kwargs)
        rotated = glyph.rotate(rot_deg, expand=True, resample=Image.Resampling.BICUBIC)
        canvas.alpha_composite(rotated, (int(round(px - rotated.width * 0.5)), int(round(py - rotated.height * 0.5))))
        cur_pos += cw + tracking_px
    return canvas


def _render_text_element(
    text: str,
    el_w: int,
    el_h: int,
    canvas_min: int,
    *,
    font_family: str = "sans",
    font_id: str | None = None,
    font_scanner: Any = None,
    font_size_pct: float = 4.0,
    bold: bool = False,
    italic: bool = False,
    underline: bool = False,
    strikethrough: bool = False,
    text_case: str = "none",
    vertical_align: str = "middle",
    vertical_text: bool = False,
    letter_spacing: float = 0.0,
    line_height: float = 1.25,
    color_hex: str = "#111111",
    text_gradient: str | None = None,
    text_gradient_angle: float = 135.0,
    align: str = "center",
    bg_hex: str | None = None,
    bg_opacity: float = 0.85,
    bg_radius: float = 8.0,
    bg_padding: float = 8.0,
    stroke_width: float = 0.0,
    stroke_color: str = "#000000",
    stroke_style: str = "round",
    outer_stroke_width: float = 0.0,
    outer_stroke_color: str = "#ffffff",
    shadow: bool = False,
    shadow_color: str = "#000000",
    shadow_blur: float = 6.0,
    glow_color: str | None = None,
    glow_blur: float = 0.0,
    extrude_depth: float = 0.0,
    extrude_color: str = "#000000",
    extrude_angle: float = 135.0,
    extrude_end_color: str | None = None,
    backing_extrude_depth: float = 0.0,
    backing_extrude_color: str = "#0c4a6e",
    die_cut_width: float = 0.0,
    die_cut_color: str = "#ffffff",
    inner_bevel: float = 0.0,
    slant_deg: float = 0.0,
    curve_deg: float = 0.0,
) -> Image.Image:
    scale = canvas_min / 1000.0
    glow_r = max(0, int(round(float(glow_blur or 0.0) * scale))) if glow_color else 0
    extrude_px = max(0, int(round(float(extrude_depth or 0.0) * scale * 1.15)))
    backing_px = max(0, int(round(float(backing_extrude_depth or 0.0) * scale * 1.15)))
    outer_stroke_px = max(0, int(round(float(outer_stroke_width or 0.0) * scale * 1.15)))
    stroke_px = max(0, int(round(float(stroke_width or 0.0) * scale * 1.15)))
    die_cut_px = max(0, int(round(float(die_cut_width or 0.0) * scale * 1.15)))

    pad = max(
        16 if shadow else 0,
        glow_r * 2 + 8 if glow_r > 0 else 0,
        extrude_px + backing_px + outer_stroke_px + die_cut_px + 12,
        int(round(el_h * 0.35)) if abs(float(curve_deg or 0.0)) > 2.0 else 0,
        int(round(el_w * 0.25)) if abs(float(slant_deg or 0.0)) > 0.5 else 0,
    )
    out = Image.new("RGBA", (el_w + pad * 2, el_h + pad * 2), (0, 0, 0, 0))
    draw = ImageDraw.Draw(out)

    # Background Pill / Badge Box
    if bg_hex and bg_hex != "transparent":
        bg_rgb = _parse_hex_rgb(bg_hex, (0, 0, 0))
        bg_a = int(round(float(np.clip(bg_opacity, 0.0, 1.0)) * 255))
        rad_px = int(round(float(bg_radius) * scale))
        rad_px = min(rad_px, min(el_w, el_h) // 2)
        draw.rounded_rectangle([pad, pad, pad + el_w - 1, pad + el_h - 1], radius=max(0, rad_px), fill=(*bg_rgb, bg_a))

    px_size = max(10, int(round(canvas_min * (float(font_size_pct) / 100.0))))
    font = _load_styled_font(px_size, family=font_family, bold=bold, font_id=font_id, font_scanner=font_scanner)
    # Match Chromium font-synthesis: weight when bold=True on single-weight Regular fonts (e.g. Sriracha, Pattaya)
    faux_bold_px = max(1, int(round(px_size * 0.028))) if _font_needs_faux_bold(font, bold) else 0
    fill_rgba = (*_parse_hex_rgb(color_hex, (17, 17, 17)), 255)
    stroke_rgba = (*_parse_hex_rgb(stroke_color, (0, 0, 0)), 255) if stroke_px > 0 else None
    outer_stroke_rgba = (*_parse_hex_rgb(outer_stroke_color, (255, 255, 255)), 255) if outer_stroke_px > 0 else None
    tracking_px = float(letter_spacing) * (px_size * 0.04)
    processed_text = _apply_text_case(text or "", text_case)

    # Helper to paint text onto a transparent RGBA layer (supports curved, vertical, or multiline horizontal)
    def _paint_text_pass(
        pass_fill: tuple[int, int, int, int],
        pass_stroke_w: int = 0,
        pass_stroke_rgba: tuple[int, int, int, int] | None = None,
        dx: float = 0.0,
        dy: float = 0.0,
        draw_decor: bool = False,
    ) -> Image.Image:
        eff_stroke_w = pass_stroke_w
        eff_stroke_rgba = pass_stroke_rgba
        if faux_bold_px > 0:
            if eff_stroke_w > 0 and eff_stroke_rgba is not None:
                eff_stroke_w = eff_stroke_w + faux_bold_px
            else:
                eff_stroke_w = faux_bold_px
                eff_stroke_rgba = pass_fill

        if abs(float(curve_deg or 0.0)) > 2.0 and not vertical_text:
            curved = _render_curved_text_rgba(
                processed_text, el_w, el_h, pad, font, pass_fill, tracking_px, float(curve_deg), eff_stroke_w, eff_stroke_rgba
            )
            if abs(dx) > 0.1 or abs(dy) > 0.1:
                shifted = Image.new("RGBA", curved.size, (0, 0, 0, 0))
                shifted.alpha_composite(curved, (int(round(dx)), int(round(dy))))
                return shifted
            return curved

        layer = Image.new("RGBA", out.size, (0, 0, 0, 0))
        ld = ImageDraw.Draw(layer)
        pad_in = max(4.0, float(bg_padding) * scale) if (bg_hex and bg_hex != "transparent") else 4.0

        if vertical_text:
            chars = _split_graphemes("".join(processed_text.splitlines()))
            if not chars:
                return layer
            step_y = px_size * max(0.85, float(line_height or 1.1))
            tot_h = step_y * len(chars)
            sy = pad + max(pad_in, (el_h - tot_h) * 0.5) + dy
            for ch in chars:
                cw = _cluster_advance(font, ch, ld)
                lx = pad + (el_w - cw) * 0.5 + dx
                _draw_spaced_text(ld, lx, sy, ch, font, pass_fill, 0.0, eff_stroke_w, eff_stroke_rgba)
                sy += step_y
            return layer

        max_line_w = max(40.0, el_w - pad_in * 2.0)
        raw_lines = processed_text.splitlines() or [""]
        lines: list[str] = []
        for raw_ln in raw_lines:
            lw_full, _ = _measure_spaced_line(ld, raw_ln, font, tracking_px)
            if lw_full <= max_line_w or " " not in raw_ln:
                lines.append(raw_ln)
                continue
            words = raw_ln.split(" ")
            cur_ln = ""
            for w_tok in words:
                cand = f"{cur_ln} {w_tok}".strip() if cur_ln else w_tok
                cw_cand, _ = _measure_spaced_line(ld, cand, font, tracking_px)
                if cw_cand <= max_line_w or not cur_ln:
                    cur_ln = cand
                else:
                    lines.append(cur_ln)
                    cur_ln = w_tok
            if cur_ln:
                lines.append(cur_ln)
        measured = [_measure_spaced_line(ld, ln, font, tracking_px) for ln in lines]
        lh_mult = max(0.85, min(2.4, float(line_height or 1.25)))
        line_gap = max(2.0, px_size * (lh_mult - 1.0))
        total_h = sum(m[1] for m in measured) + line_gap * max(0, len(lines) - 1)

        if vertical_align == "top":
            cur_y = pad + pad_in + dy
        elif vertical_align == "bottom":
            cur_y = pad + max(pad_in, el_h - total_h - pad_in) + dy
        else:
            cur_y = pad + max(0.0, (el_h - total_h) * 0.5) + dy

        dec_w = max(1, int(round(px_size * 0.07)))
        for ln, (lw, lh) in zip(lines, measured):
            if align == "left":
                lx = pad + pad_in + dx
            elif align == "right":
                lx = pad + max(pad_in, el_w - lw - pad_in) + dx
            else:
                lx = pad + (el_w - lw) * 0.5 + dx
            _draw_spaced_text(ld, lx, cur_y, ln, font, pass_fill, tracking_px, eff_stroke_w, eff_stroke_rgba)
            if draw_decor and lw > 2:
                if underline:
                    uy = cur_y + lh + max(2.0, px_size * 0.08)
                    ld.line([(lx, uy), (lx + lw, uy)], fill=pass_fill, width=dec_w)
                if strikethrough:
                    sy_mid = cur_y + lh * 0.54
                    ld.line([(lx, sy_mid), (lx + lw, sy_mid)], fill=pass_fill, width=dec_w)
            cur_y += lh + line_gap
        return layer

    # Helper: Isotropic Smooth Rounded Contour (matches GPU SVG feGaussianBlur + feComponentTransfer 1:1!)
    def _dilate_contour(mask_alpha: Image.Image, radius_px: int, rgb: tuple[int, int, int], soft: bool = False) -> Image.Image:
        blurred = mask_alpha.filter(ImageFilter.GaussianBlur(radius=max(1.0, radius_px * 0.62)))
        a_arr = np.array(blurred, dtype=np.float32) / 255.0
        slope = 4.5 if soft else 28.0
        intercept = -0.15 if soft else -0.8
        dilated_a = np.clip(a_arr * slope + intercept, 0.0, 1.0)
        res = Image.new("RGBA", mask_alpha.size, (*rgb, 255))
        res.putalpha(Image.fromarray((dilated_a * 255.0 + 0.5).astype(np.uint8), mode="L"))
        return res

    # Directional 3D vector
    ang_rad = math.radians(float(extrude_angle or 135.0) - 90.0)
    dir_x = math.cos(ang_rad)
    dir_y = math.sin(ang_rad)
    base_mask_layer = _paint_text_pass((255, 255, 255, 255), draw_decor=True)
    base_alpha = base_mask_layer.split()[3]
    is_soft = (stroke_style or "round").lower() == "soft"
    is_sharp = (stroke_style or "round").lower() == "sharp"

    # 1. Neon Glow & Ground Drop Shadow Pass
    if glow_color and glow_r > 0:
        g_rgb = _parse_hex_rgb(glow_color, (56, 189, 248))
        glow_base = _paint_text_pass((*g_rgb, 240))
        out.alpha_composite(glow_base.filter(ImageFilter.GaussianBlur(radius=glow_r)), (0, 0))
        out.alpha_composite(glow_base.filter(ImageFilter.GaussianBlur(radius=max(1, glow_r // 3))), (0, 0))

    if shadow:
        sh_rgb = _parse_hex_rgb(shadow_color or "#000000", (0, 0, 0))
        sh_dist = max(3.0, (backing_px + extrude_px * 0.4 + 4.0 * scale))
        # Cast shadow from the outermost contour silhouette so white sticker rims pop off bright skies
        outer_rad = die_cut_px + outer_stroke_px + stroke_px
        if outer_rad > 0:
            sh_src = _dilate_contour(base_alpha, outer_rad, sh_rgb, soft=False)
            r_s, g_s, b_s, a_s = sh_src.split()
            sh_src = Image.merge("RGBA", (r_s, g_s, b_s, a_s.point(lambda v: int(round(v * 0.65)))))
            sh_layer = Image.new("RGBA", out.size, (0, 0, 0, 0))
            sh_layer.alpha_composite(sh_src, (int(round(dir_x * sh_dist)), int(round(dir_y * sh_dist + 2.0 * scale))))
        else:
            sh_layer = _paint_text_pass((*sh_rgb, 185), dx=dir_x * sh_dist, dy=dir_y * sh_dist + 2.0 * scale)
        blur_sigma = max(1.0, float(shadow_blur or 6.0) * scale * 0.5)
        out.alpha_composite(sh_layer.filter(ImageFilter.GaussianBlur(radius=blur_sigma)), (0, 0))

    # 2. Outermost White Die-Cut Sticker Rim (Tropical Crush)
    if die_cut_px > 0:
        dc_rgb = _parse_hex_rgb(die_cut_color or "#ffffff", (255, 255, 255))
        dc_rad = max(2, outer_stroke_px + stroke_px + die_cut_px)
        dc_layer = _dilate_contour(base_alpha, dc_rad, dc_rgb, soft=False)
        if backing_px > 0:
            out.alpha_composite(dc_layer, (int(round(dir_x * backing_px)), int(round(dir_y * backing_px))))
        out.alpha_composite(dc_layer, (0, 0))

    # 3. Outer Sticker 3D Backing Extrude (Chill / Tropical Crush / Good Vibes)
    if outer_stroke_px > 0 and backing_px > 0:
        bak_rgb = _parse_hex_rgb(backing_extrude_color or "#0c4a6e", (12, 74, 110))
        bak_contour = _dilate_contour(base_alpha, outer_stroke_px + stroke_px, bak_rgb, soft=False)
        b_steps = max(2, min(14, backing_px))
        for s in range(b_steps, 0, -1):
            d = (s / float(b_steps)) * backing_px
            out.alpha_composite(bak_contour, (int(round(dir_x * d)), int(round(dir_y * d))))

    # 4. Outer Rounded Sticker Contour (Double Outline)
    if outer_stroke_px > 0 and outer_stroke_rgba is not None:
        if is_sharp:
            outer_layer = _paint_text_pass(outer_stroke_rgba, outer_stroke_px + stroke_px, outer_stroke_rgba)
        else:
            outer_layer = _dilate_contour(base_alpha, outer_stroke_px + stroke_px, outer_stroke_rgba[:3], soft=is_soft)
        out.alpha_composite(outer_layer, (0, 0))

    # 5. Directional 3D Extrude / Metallic Gradient Side-Wall (BiNi / Gold / Tropical)
    if extrude_px > 0:
        c_start = _parse_hex_rgb(extrude_color or "#000000", (0, 0, 0))
        c_end = _parse_hex_rgb(extrude_end_color, c_start) if extrude_end_color else c_start
        steps = max(2, min(28, extrude_px))
        for s in range(steps, 0, -1):
            t = s / float(steps)
            d = t * extrude_px
            col = (
                int(round(c_start[0] + (c_end[0] - c_start[0]) * t)),
                int(round(c_start[1] + (c_end[1] - c_start[1]) * t)),
                int(round(c_start[2] + (c_end[2] - c_start[2]) * t)),
                255,
            )
            ex_layer = _paint_text_pass(col, dx=dir_x * d, dy=dir_y * d)
            out.alpha_composite(ex_layer, (0, 0))

    # 6. Inner Outline 1 Pass
    if stroke_px > 0 and stroke_rgba is not None:
        if is_sharp:
            st_layer = _paint_text_pass(stroke_rgba, stroke_px, stroke_rgba)
        else:
            st_layer = _dilate_contour(base_alpha, stroke_px, stroke_rgba[:3], soft=is_soft)
        out.alpha_composite(st_layer, (0, 0))

    # 7. Primary Crisp Text Fill (Solid or Multi-Stop Gradient mapped strictly to tight text bbox!)
    if text_gradient and "," in str(text_gradient):
        parts = [p.strip() for p in str(text_gradient).split(",") if p.strip()]
        stops_rgb = [_parse_hex_rgb(p, (255, 255, 255)) for p in parts]
        bbox = base_alpha.getbbox()
        if bbox is not None:
            bx0, by0, bx1, by1 = bbox
            grad_crop = _make_multi_angled_gradient(
                max(1, bx1 - bx0),
                max(1, by1 - by0),
                stops_rgb,
                float(text_gradient_angle or 135.0),
            )
            grad_img = Image.new("RGBA", out.size, (0, 0, 0, 0))
            grad_img.paste(grad_crop, (bx0, by0))
        else:
            grad_img = _make_multi_angled_gradient(out.width, out.height, stops_rgb, float(text_gradient_angle or 135.0))
        grad_img.putalpha(base_alpha)
        main_layer = grad_img
    else:
        main_layer = _paint_text_pass(fill_rgba, draw_decor=True)

    # Glossy Inner Bevel Highlight strictly on top/bottom rim (matches CSS bevelFilter 1:1 — never washes out interior!)
    if float(inner_bevel or 0.0) > 0.1:
        bev_off = max(1, int(round(float(inner_bevel) * scale * 0.35)))
        base_a_f = np.array(base_alpha, dtype=np.float32) / 255.0
        h_a, w_a = base_a_f.shape
        # Top inner rim: pixels inside base_alpha whose neighbor `bev_off` above is outside base_alpha
        shifted_down = np.zeros_like(base_a_f)
        if bev_off < h_a:
            shifted_down[bev_off:, :] = base_a_f[:-bev_off, :]
        top_rim = np.clip(base_a_f - shifted_down, 0.0, 1.0) * base_a_f * 0.72

        # Bottom inner rim: subtle dark edge along bottom `bev_off` pixels
        shifted_up = np.zeros_like(base_a_f)
        if bev_off < h_a:
            shifted_up[:-bev_off, :] = base_a_f[bev_off:, :]
        bot_rim = np.clip(base_a_f - shifted_up, 0.0, 1.0) * base_a_f * 0.22

        hi_layer = Image.new("RGBA", out.size, (255, 255, 255, 255))
        hi_layer.putalpha(Image.fromarray((top_rim * 255.0 + 0.5).astype(np.uint8), mode="L"))
        lo_layer = Image.new("RGBA", out.size, (0, 0, 0, 255))
        lo_layer.putalpha(Image.fromarray((bot_rim * 255.0 + 0.5).astype(np.uint8), mode="L"))
        main_layer.alpha_composite(hi_layer, (0, 0))
        main_layer.alpha_composite(lo_layer, (0, 0))

    out.alpha_composite(main_layer, (0, 0))

    # Apply Italic shear or 3D Slant (skewY) to the full stacked badge
    if italic:
        shear = 0.16
        out = out.transform(
            out.size,
            Image.Transform.AFFINE,
            (1.0, shear, -shear * out.height * 0.5, 0.0, 1.0, 0.0),
            resample=Image.Resampling.BICUBIC,
        )
    if abs(float(slant_deg or 0.0)) > 0.2:
        k = math.tan(math.radians(-float(slant_deg)))
        out = out.transform(
            out.size,
            Image.Transform.AFFINE,
            (1.0, 0.0, 0.0, k, 1.0, -k * out.width * 0.5),
            resample=Image.Resampling.BICUBIC,
        )

    return out


def _format_exif_block(el: dict[str, Any], items_by_id: dict[str, dict[str, Any]]) -> str:
    src_id = el.get("sourceItemId")
    item = items_by_id.get(src_id) if src_id else None
    if item is None:
        return "Shot on AMEZI Lumina Studio"
    ex = _extract_item_exif(item)
    parts: list[str] = []
    if el.get("showCamera", True) and ex.get("camera"):
        parts.append(str(ex["camera"]))
    if el.get("showLens", True) and ex.get("lens"):
        parts.append(str(ex["lens"]))
    if el.get("showExposure", True):
        exp = format_exposure_line(item, sep=" · ")
        if exp:
            parts.append(exp)
    return "  |  ".join(parts) if parts else str(item.get("fileName") or "EXIF")


def _apply_print_crop_marks(
    page_rgb: Image.Image,
    dpi: int = 300,
    is_spread: bool = False,
) -> Image.Image:
    """Wrap rendered page in a press-ready bleed + slug frame with hairline crop & fold marks."""
    w, h = page_rgb.size
    slug = max(36, int(round(dpi * 0.25)))  # 0.25 inch outer slug for crop marks
    sheet = Image.new("RGB", (w + slug * 2, h + slug * 2), (255, 255, 255))
    sheet.paste(page_rgb, (slug, slug))

    draw = ImageDraw.Draw(sheet)
    mark_len = max(18, int(round(slug * 0.58)))
    gap = max(6, int(round(slug * 0.16)))
    lw = max(1, int(round(dpi / 150.0)))

    corners = [
        # (trim_x, trim_y, dir_x, dir_y)
        (slug, slug, -1, -1),
        (slug + w - 1, slug, 1, -1),
        (slug, slug + h - 1, -1, 1),
        (slug + w - 1, slug + h - 1, 1, 1),
    ]
    for tx, ty, dx, dy in corners:
        # Horizontal crop tick
        draw.line([(tx + dx * gap, ty), (tx + dx * (gap + mark_len), ty)], fill=(18, 18, 18), width=lw)
        # Vertical crop tick
        draw.line([(tx, ty + dy * gap), (tx, ty + dy * (gap + mark_len))], fill=(18, 18, 18), width=lw)

    if is_spread:
        cx = slug + w // 2
        draw.line([(cx, slug - gap), (cx, slug - gap - mark_len)], fill=(18, 18, 18), width=lw)
        draw.line([(cx, slug + h + gap), (cx, slug + h + gap + mark_len)], fill=(18, 18, 18), width=lw)

    return sheet


def render_pro_layout_page(
    page: dict[str, Any],
    width_px: int,
    height_px: int,
    items_by_id: dict[str, dict[str, Any]],
    *,
    cache_dir: Path | None = None,
    stage_registry: Any = None,
    font_scanner: Any = None,
    brand_asset_store: Any = None,
    use_proxy: bool = False,
) -> Image.Image:
    """Render a single Pro Layout Studio page to an RGB PIL Image at exact target pixels."""
    w = max(64, int(width_px))
    h = max(64, int(height_px))
    canvas_min = min(w, h)
    canvas = _make_background(w, h, page, items_by_id, cache_dir=cache_dir, stage_registry=stage_registry, use_proxy=use_proxy)

    elements = list(page.get("elements") or [])
    elements.sort(key=lambda e: int(e.get("zIndex", 0)))

    for el in elements:
        if el.get("hidden"):
            continue
        el_type = str(el.get("type") or "")
        nx = float(el.get("x", 0.0))
        ny = float(el.get("y", 0.0))
        nw = max(0.005, float(el.get("w", 0.2)))
        nh = max(0.005, float(el.get("h", 0.2)))
        el_w = max(4, int(round(nw * w)))
        el_h = max(4, int(round(nh * h)))
        cx = (nx + nw * 0.5) * w
        cy = (ny + nh * 0.5) * h
        rot = float(el.get("rotationDeg", 0.0))
        op = float(el.get("opacity", 1.0))

        layer: Image.Image | None = None
        if el_type == "photo":
            layer = _render_photo_element(
                el, el_w, el_h, canvas_min, items_by_id, cache_dir, stage_registry, use_proxy
            )
        elif el_type == "image":
            layer = _render_image_asset_element(el, el_w, el_h, brand_asset_store)
        elif el_type == "shape":
            layer = _render_shape_element(el, el_w, el_h, canvas_min)
        elif el_type == "text":
            layer = _render_text_element(
                str(el.get("text") or ""),
                el_w,
                el_h,
                canvas_min,
                font_family=str(el.get("fontFamily") or "sans"),
                font_id=el.get("fontId"),
                font_scanner=font_scanner,
                font_size_pct=float(el.get("fontSizePct", 4.0)),
                bold=str(el.get("fontWeight") or "normal") == "bold",
                italic=str(el.get("fontStyle") or "normal") == "italic",
                underline=bool(el.get("underline", False)),
                strikethrough=bool(el.get("strikethrough", False)),
                text_case=str(el.get("textCase") or "none"),
                vertical_align=str(el.get("verticalAlign") or "middle"),
                vertical_text=bool(el.get("verticalText", False)),
                letter_spacing=float(el.get("letterSpacing", 0.0)),
                line_height=float(el.get("lineHeight", 1.25)),
                color_hex=str(el.get("color") or "#111111"),
                text_gradient=el.get("textGradient"),
                text_gradient_angle=float(el.get("textGradientAngle", 135.0)),
                align=str(el.get("align") or "center"),
                bg_hex=el.get("bgColor"),
                bg_opacity=float(el.get("bgOpacity", 0.85)),
                bg_radius=float(el.get("bgRadius", 8.0)),
                bg_padding=float(el.get("bgPadding", 8.0)),
                stroke_width=float(el.get("strokeWidth", 0.0)),
                stroke_color=str(el.get("strokeColor") or "#000000"),
                stroke_style=str(el.get("strokeStyle") or "round"),
                outer_stroke_width=float(el.get("outerStrokeWidth", 0.0)),
                outer_stroke_color=str(el.get("outerStrokeColor") or "#ffffff"),
                shadow=bool(el.get("shadow", False)),
                shadow_color=str(el.get("shadowColor") or "#000000"),
                shadow_blur=float(el.get("shadowBlur", 6.0)),
                glow_color=el.get("glowColor"),
                glow_blur=float(el.get("glowBlur", 0.0)),
                extrude_depth=float(el.get("extrudeDepth", 0.0)),
                extrude_color=str(el.get("extrudeColor") or "#000000"),
                extrude_angle=float(el.get("extrudeAngle", 135.0)),
                extrude_end_color=el.get("extrudeEndColor"),
                backing_extrude_depth=float(el.get("backingExtrudeDepth", 0.0)),
                backing_extrude_color=str(el.get("backingExtrudeColor") or "#0c4a6e"),
                die_cut_width=float(el.get("dieCutWidth", 0.0)),
                die_cut_color=str(el.get("dieCutColor") or "#ffffff"),
                inner_bevel=float(el.get("innerBevel", 0.0)),
                slant_deg=float(el.get("slantDeg", 0.0)),
                curve_deg=float(el.get("curveDeg", 0.0)),
            )
        elif el_type == "exif":
            exif_text = _format_exif_block(el, items_by_id)
            layer = _render_text_element(
                exif_text,
                el_w,
                el_h,
                canvas_min,
                font_family=str(el.get("fontFamily") or "mono"),
                font_id=el.get("fontId"),
                font_scanner=font_scanner,
                font_size_pct=float(el.get("fontSizePct", 1.8)),
                bold=str(el.get("fontWeight") or "normal") == "bold",
                italic=str(el.get("fontStyle") or "normal") == "italic",
                text_case=str(el.get("textCase") or "none"),
                letter_spacing=float(el.get("letterSpacing", 1.0)),
                color_hex=str(el.get("color") or "#555555"),
                text_gradient=el.get("textGradient"),
                text_gradient_angle=float(el.get("textGradientAngle", 135.0)),
                align=str(el.get("align") or "center"),
                bg_hex=el.get("bgColor"),
                bg_opacity=float(el.get("bgOpacity", 0.85)),
                bg_radius=float(el.get("bgRadius", 8.0)),
                bg_padding=float(el.get("bgPadding", 8.0)),
                stroke_width=float(el.get("strokeWidth", 0.0)),
                stroke_color=str(el.get("strokeColor") or "#000000"),
                stroke_style=str(el.get("strokeStyle") or "round"),
                outer_stroke_width=float(el.get("outerStrokeWidth", 0.0)),
                outer_stroke_color=str(el.get("outerStrokeColor") or "#ffffff"),
                shadow=bool(el.get("shadow", False)),
                shadow_color=str(el.get("shadowColor") or "#000000"),
                shadow_blur=float(el.get("shadowBlur", 6.0)),
                glow_color=el.get("glowColor"),
                glow_blur=float(el.get("glowBlur", 0.0)),
                extrude_depth=float(el.get("extrudeDepth", 0.0)),
                extrude_color=str(el.get("extrudeColor") or "#000000"),
                extrude_angle=float(el.get("extrudeAngle", 135.0)),
                extrude_end_color=el.get("extrudeEndColor"),
                backing_extrude_depth=float(el.get("backingExtrudeDepth", 0.0)),
                backing_extrude_color=str(el.get("backingExtrudeColor") or "#0c4a6e"),
                die_cut_width=float(el.get("dieCutWidth", 0.0)),
                die_cut_color=str(el.get("dieCutColor") or "#ffffff"),
                inner_bevel=float(el.get("innerBevel", 0.0)),
                slant_deg=float(el.get("slantDeg", 0.0)),
            )

        if layer is not None:
            _composite_rotated(
                canvas,
                layer,
                cx,
                cy,
                rotation_deg=rot,
                opacity=op,
                flip_x=bool(el.get("flipX", False)),
                flip_y=bool(el.get("flipY", False)),
                blend_mode=str(el.get("blendMode") or "normal"),
                fx_shadow=el.get("fxShadow") if isinstance(el.get("fxShadow"), dict) else None,
                canvas_min=canvas_min,
            )

    return canvas.convert("RGB")


def export_pro_layout_document(
    doc: dict[str, Any],
    *,
    fmt: str = "jpeg",
    quality: int = 94,
    output_dir: Path,
    prefix: str = "AMEZI_Layout",
    items_by_id: dict[str, dict[str, Any]],
    cache_dir: Path | None = None,
    stage_registry: Any = None,
    font_scanner: Any = None,
    brand_asset_store: Any = None,
    include_crop_marks: bool = False,
) -> dict[str, Any]:
    """Export all pages of a Pro Layout Studio document at full 300 DPI (JPEG / PNG / Multi-Page PDF)."""
    output_dir.mkdir(parents=True, exist_ok=True)
    width_px = max(256, min(9600, int(doc.get("widthPx") or 2400)))
    height_px = max(256, min(9600, int(doc.get("heightPx") or 3000)))
    dpi = max(72, min(600, int(doc.get("dpi") or 300)))
    is_spread = bool(doc.get("showCenterFold", False))
    pages = list(doc.get("pages") or [])
    if not pages:
        raise ValueError("Layout document has no pages")

    safe_prefix = re.sub(r"[^A-Za-z0-9._ -]+", "_", (prefix or "AMEZI_Layout").strip()) or "AMEZI_Layout"
    stamp = time.strftime("%Y%m%d_%H%M%S")
    fmt_l = (fmt or "jpeg").lower()

    rendered: list[Image.Image] = []
    for p in pages:
        img = render_pro_layout_page(
            p,
            width_px,
            height_px,
            items_by_id,
            cache_dir=cache_dir,
            stage_registry=stage_registry,
            font_scanner=font_scanner,
            brand_asset_store=brand_asset_store,
            use_proxy=False,
        )
        if include_crop_marks:
            img = _apply_print_crop_marks(img, dpi=dpi, is_spread=is_spread)
        rendered.append(img)

    exported_paths: list[str] = []
    if fmt_l == "pdf":
        dest = output_dir / f"{safe_prefix}_{stamp}.pdf"
        rendered[0].save(
            str(dest),
            format="PDF",
            resolution=float(dpi),
            save_all=len(rendered) > 1,
            append_images=rendered[1:] if len(rendered) > 1 else [],
        )
        exported_paths.append(str(dest.resolve()))
    else:
        ext = "png" if fmt_l == "png" else "jpg"
        for idx, img in enumerate(rendered, start=1):
            suffix = f"_p{idx:02d}" if len(rendered) > 1 else ""
            dest = output_dir / f"{safe_prefix}_{stamp}{suffix}.{ext}"
            if ext == "png":
                img.save(str(dest), format="PNG", dpi=(dpi, dpi))
            else:
                img.save(str(dest), format="JPEG", quality=max(60, min(100, int(quality))), subsampling=0, dpi=(dpi, dpi))
            exported_paths.append(str(dest.resolve()))

    return {
        "outputs": exported_paths,
        "outputDir": str(output_dir.resolve()),
        "pageCount": len(rendered),
        "format": fmt_l,
    }


def _strip_photo_ids_for_template(doc: dict[str, Any]) -> dict[str, Any]:
    clean = copy.deepcopy(doc)
    for p in clean.get("pages") or []:
        p["bgPhotoItemId"] = None
        for el in p.get("elements") or []:
            if el.get("type") == "photo":
                el["itemId"] = None
            elif el.get("type") == "exif":
                el["sourceItemId"] = None
    return clean


class ProLayoutTemplateStore:
    """Thread-safe JSON persistence for reusable user-created Pro Layout templates."""

    def __init__(self, store_path: Path) -> None:
        self.store_path = store_path
        self.store_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()

    def _read_locked(self) -> list[dict[str, Any]]:
        if not self.store_path.exists():
            return []
        try:
            raw = json.loads(self.store_path.read_text(encoding="utf-8"))
            return raw if isinstance(raw, list) else []
        except Exception:
            return []

    def _write_locked(self, items: list[dict[str, Any]]) -> None:
        tmp = self.store_path.with_suffix(".json.tmp")
        tmp.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        tmp.replace(self.store_path)

    def list_templates(self) -> list[dict[str, Any]]:
        with self._lock:
            return self._read_locked()

    def save_template(self, name: str, doc: dict[str, Any]) -> dict[str, Any]:
        clean_name = (name or "").strip()[:64] or "Custom Layout"
        entry = {
            "id": f"tpl_{uuid.uuid4().hex[:8]}",
            "name": clean_name,
            "createdAt": time.time(),
            "document": _strip_photo_ids_for_template(doc),
        }
        with self._lock:
            items = self._read_locked()
            items.insert(0, entry)
            self._write_locked(items)
        return entry

    def delete_template(self, template_id: str) -> bool:
        with self._lock:
            items = self._read_locked()
            next_items = [it for it in items if it.get("id") != template_id]
            if len(next_items) == len(items):
                return False
            self._write_locked(next_items)
            return True
