"""Phase 53 Pro Local Masking & AI Selective Adjustment Engine (100% parity with WebGL2 8-layer packed mask shader).
Supports:
- Radial, Linear, Brush, AI Subject/Background/Skin/Hair/Clothing masks
- Universal Add/Subtract Brush refinement with Flow, Density (Dodge & Burn buildup), and Edge-Aware Auto-Mask
- Intersect Range Masking (Luminance Range & Color Range) on any layer
- Full 13 Local Adjustments: Exposure, Contrast, Highlights, Shadows, Whites, Blacks, Temp, Tint, Saturation, Dehaze, Clarity, Texture, Sharpness
"""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import LocalMaskLayer, MaskRangeSettings
from app.pipeline.white_balance import apply_bradford_wb


def apply_edge_shift(mask: np.ndarray, edge_shift: float) -> np.ndarray:
    """Smoothly contract (< 0) or expand (> 0) an AI matte while preserving [0..1] boundaries.
    Matches the frontend WebGL2 mask packer bit-for-bit.
    """
    s = float(np.clip(edge_shift, -1.0, 1.0))
    if abs(s) < 1e-4:
        return mask
    # Morphological contract/expand on the soft matte + monotonic power curve for sub-pixel shift
    m = np.clip(mask, 0.0, 1.0).astype(np.float32)
    h, w = m.shape[:2]
    px = max(1, int(round(abs(s) * min(h, w) * 0.008)))
    if px >= 2:
        k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (px * 2 + 1, px * 2 + 1))
        m_morph = cv2.dilate(m, k) if s > 0 else cv2.erode(m, k)
        m = m * (1.0 - abs(s) * 0.65) + m_morph * (abs(s) * 0.65)
    gamma = float(np.exp(-s * 1.45))
    return np.clip(np.power(np.clip(m, 0.0, 1.0), gamma), 0.0, 1.0).astype(np.float32)


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def _pivoted_power_scurve(x: np.ndarray, pivot: float, k: float) -> np.ndarray:
    xc = np.clip(x, 0.0, 1.0)
    lo = pivot * np.power(np.maximum(xc / pivot, 0.0), k)
    hi = 1.0 - (1.0 - pivot) * np.power(np.maximum((1.0 - xc) / (1.0 - pivot), 0.0), k)
    return np.where(xc <= pivot, lo, hi).astype(np.float32)


def _rgb_to_hsv_np(rgb: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Vectorized sRGB [0..1] -> (H_deg [0..360], S [0..1], V [0..1])."""
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    maxc = np.maximum(np.maximum(r, g), b)
    minc = np.minimum(np.minimum(r, g), b)
    delta = maxc - minc

    s = np.where(maxc > 1e-6, delta / np.maximum(maxc, 1e-6), 0.0).astype(np.float32)
    h = np.zeros_like(maxc, dtype=np.float32)
    nz = delta > 1e-6
    inv_d = np.where(nz, 1.0 / np.maximum(delta, 1e-6), 0.0)

    rm = nz & (maxc == r)
    gm = nz & (~rm) & (maxc == g)
    bm = nz & (~rm) & (~gm)

    h = np.where(rm, (60.0 * (((g - b) * inv_d) % 6.0)), h)
    h = np.where(gm, (60.0 * (((b - r) * inv_d) + 2.0)), h)
    h = np.where(bm, (60.0 * (((r - g) * inv_d) + 4.0)), h)
    h = np.mod(h, 360.0).astype(np.float32)
    return h, s, maxc.astype(np.float32)


def compute_range_mask_weight(img_srgb: np.ndarray, rm: MaskRangeSettings | None) -> np.ndarray | None:
    """
    Compute Intersect Range Mask matte [0..1] matching WebGL2 shader bit-for-bit.
    Returns None when mode == 'off'.
    """
    if rm is None or rm.mode == "off":
        return None

    if rm.mode == "luminance":
        y = (0.2126 * img_srgb[..., 0] + 0.7152 * img_srgb[..., 1] + 0.0722 * img_srgb[..., 2]).astype(np.float32)
        lo = float(np.clip(rm.lumaMin, 0.0, 1.0))
        hi = float(np.clip(rm.lumaMax, 0.0, 1.0))
        sm = max(0.01, float(rm.lumaSmooth))
        lo_w = np.ones_like(y) if lo <= 0.001 else _smoothstep(lo - sm, lo, y)
        hi_w = np.ones_like(y) if hi >= 0.999 else (1.0 - _smoothstep(hi, hi + sm, y))
        return np.clip(lo_w * hi_w, 0.0, 1.0).astype(np.float32)

    if rm.mode == "color":
        h_deg, s, _ = _rgb_to_hsv_np(img_srgb)
        dh = np.abs(((h_deg - float(rm.colorHue) + 180.0) % 360.0) - 180.0) / 180.0
        ds = np.abs(s - float(rm.colorSat))
        dist = np.sqrt((dh * 1.45) ** 2 + (ds * 0.65) ** 2).astype(np.float32)
        tol = float(rm.colorTolerance) * 0.55
        sm = max(0.02, float(rm.colorSmooth) * 0.45)
        w = (1.0 - _smoothstep(tol, tol + sm, dist)) * _smoothstep(0.03, 0.14, s)
        return np.clip(w, 0.0, 1.0).astype(np.float32)

    return None


def segment_object_grabcut(
    img_rgb: np.ndarray,
    box_norm: tuple[float, float, float, float],
) -> np.ndarray:
    """Fast 100% offline OpenCV GrabCut + soft edge refinement for Lightroom-style Object Select.
    `box_norm` is (x, y, w, h) in [0..1]. Returns float32 matte in [0..1] matching img_rgb.shape[:2].
    """
    h, w = img_rgb.shape[:2]
    bx, by, bw, bh = box_norm
    if bw < 0.01 or bh < 0.01:
        return np.zeros((h, w), dtype=np.float32)

    # Run GrabCut at <= 640px long edge for fast (~120ms) interactive segmentation
    max_edge = 640
    scale = min(1.0, max_edge / max(1, max(h, w)))
    sw = max(32, int(round(w * scale)))
    sh = max(32, int(round(h * scale)))
    small_u8 = np.clip(
        cv2.resize(img_rgb, (sw, sh), interpolation=cv2.INTER_AREA) * 255.0,
        0.0,
        255.0,
    ).astype(np.uint8)
    small_bgr = cv2.cvtColor(small_u8, cv2.COLOR_RGB2BGR)

    rx = max(1, min(sw - 3, int(round(bx * sw))))
    ry = max(1, min(sh - 3, int(round(by * sh))))
    rw = max(2, min(sw - rx - 1, int(round(bw * sw))))
    rh = max(2, min(sh - ry - 1, int(round(bh * sh))))

    gc_mask = np.zeros((sh, sw), dtype=np.uint8)
    bgd_model = np.zeros((1, 65), dtype=np.float64)
    fgd_model = np.zeros((1, 65), dtype=np.float64)
    try:
        cv2.grabCut(
            small_bgr,
            gc_mask,
            (rx, ry, rw, rh),
            bgd_model,
            fgd_model,
            5,
            cv2.GC_INIT_WITH_RECT,
        )
        fg = np.where((gc_mask == cv2.GC_FGD) | (gc_mask == cv2.GC_PR_FGD), 1.0, 0.0).astype(np.float32)
    except Exception:
        fg = np.zeros((sh, sw), dtype=np.float32)
        fg[ry : ry + rh, rx : rx + rw] = 1.0

    # If GrabCut collapsed to empty (e.g. uniform solid box), fall back to soft box interior
    if float(fg.sum()) < 16.0:
        fg[ry : ry + rh, rx : rx + rw] = 1.0

    # Light morphological clean + feather for crisp natural object boundary
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    fg = cv2.morphologyEx(fg, cv2.MORPH_CLOSE, k)
    fg = cv2.GaussianBlur(fg, (0, 0), sigmaX=1.2)
    if (sh, sw) != (h, w):
        fg = cv2.resize(fg, (w, h), interpolation=cv2.INTER_LINEAR)
    return np.clip(fg, 0.0, 1.0).astype(np.float32)


def rasterize_mask_layer(
    layer: LocalMaskLayer,
    h: int,
    w: int,
    ctx_masks: dict[str, np.ndarray] | None = None,
    guide_rgb: np.ndarray | None = None,
) -> np.ndarray:
    """Rasterize a single LocalMaskLayer into a smooth float32 matte [0.0 .. 1.0] of shape (h, w)."""
    mask = np.zeros((h, w), dtype=np.float32)
    mtype = layer.type

    if mtype == "radial":
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        nx = xx / max(1.0, float(w - 1))
        ny = yy / max(1.0, float(h - 1))
        dx = nx - float(layer.radial.cx)
        dy = ny - float(layer.radial.cy)
        rad = np.deg2rad(float(layer.radial.angleDeg))
        ca, sa = float(np.cos(rad)), float(np.sin(rad))
        rx_coord = dx * ca + dy * sa
        ry_coord = -dx * sa + dy * ca
        dist = np.sqrt(
            (rx_coord / max(1e-4, float(layer.radial.rx))) ** 2
            + (ry_coord / max(1e-4, float(layer.radial.ry))) ** 2
        )
        inner = max(0.0, 1.0 - float(layer.feather))
        mask = 1.0 - _smoothstep(inner, 1.0 + 1e-4, dist)

    elif mtype == "linear":
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        nx = xx / max(1.0, float(w - 1))
        ny = yy / max(1.0, float(h - 1))
        vx = float(layer.linear.x1 - layer.linear.x0)
        vy = float(layer.linear.y1 - layer.linear.y0)
        len2 = max(1e-6, vx * vx + vy * vy)
        t = ((nx - float(layer.linear.x0)) * vx + (ny - float(layer.linear.y0)) * vy) / len2
        mask = 1.0 - _smoothstep(0.0, 1.0, t)

    elif mtype in ("color_range", "luminance_range"):
        # Standalone Range Masks start from full-frame base; rangeMask gates the exact Color/Luma range
        mask = np.ones((h, w), dtype=np.float32)

    elif mtype == "ai_object":
        src_map = ctx_masks or {}
        raw_m = src_map.get(f"object:{layer.id}")
        if raw_m is None and guide_rgb is not None and layer.objectBox.w > 0.01 and layer.objectBox.h > 0.01:
            raw_m = segment_object_grabcut(
                guide_rgb,
                (layer.objectBox.x, layer.objectBox.y, layer.objectBox.w, layer.objectBox.h),
            )
        if raw_m is not None:
            resized = cv2.resize(raw_m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
            mask = np.clip(resized, 0.0, 1.0)
            if layer.feather > 0.05:
                sigma = max(0.5, float(layer.feather) * max(w, h) * 0.005)
                mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=sigma)

    elif mtype == "ai_depth":
        src_map = ctx_masks or {}
        raw_m = src_map.get("depth")
        if raw_m is not None:
            depth = np.clip(
                cv2.resize(raw_m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR),
                0.0,
                1.0,
            )
            rm = layer.rangeMask
            lo = float(np.clip(rm.lumaMin, 0.0, 1.0)) if rm else 0.5
            hi = float(np.clip(rm.lumaMax, 0.0, 1.0)) if rm else 1.0
            sm = max(0.01, float(rm.lumaSmooth)) if rm else 0.15
            lo_w = np.ones_like(depth) if lo <= 0.001 else _smoothstep(lo - sm, lo, depth)
            hi_w = np.ones_like(depth) if hi >= 0.999 else (1.0 - _smoothstep(hi, hi + sm, depth))
            mask = np.clip(lo_w * hi_w, 0.0, 1.0).astype(np.float32)
            if layer.feather > 0.05:
                sigma = max(0.5, float(layer.feather) * max(w, h) * 0.004)
                mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=sigma)

    elif mtype in (
        "ai_subject",
        "ai_background",
        "ai_sky",
        "ai_skin",
        "ai_face_skin",
        "ai_eyes",
        "ai_eyebrows",
        "ai_lips",
        "ai_teeth",
        "ai_hair",
        "ai_clothing",
    ):
        src_map = ctx_masks or {}
        if mtype == "ai_skin":
            raw_m = src_map.get("skin")
        elif mtype == "ai_face_skin":
            raw_m = src_map.get("face_skin")
            if raw_m is None:
                raw_m = src_map.get("skin")
        elif mtype == "ai_eyes":
            raw_m = src_map.get("eyes")
        elif mtype == "ai_eyebrows":
            raw_m = src_map.get("brows")
            if raw_m is None:
                raw_m = src_map.get("eyebrows")
        elif mtype == "ai_lips":
            raw_m = src_map.get("lips")
        elif mtype == "ai_teeth":
            raw_m = src_map.get("teeth")
        elif mtype == "ai_hair":
            raw_m = src_map.get("hair")
        elif mtype == "ai_clothing":
            raw_m = src_map.get("clothing")
        elif mtype == "ai_sky":
            raw_m = src_map.get("sky")
        else:
            raw_m = src_map.get("subject")
            if raw_m is None and "backdrop" in src_map:
                raw_m = 1.0 - src_map["backdrop"]
        if raw_m is not None:
            resized = cv2.resize(raw_m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
            mask = np.clip(resized, 0.0, 1.0)
            if mtype == "ai_background":
                mask = 1.0 - mask
            edge_shift = float(getattr(layer, "edgeShift", 0.0) or 0.0)
            if abs(edge_shift) > 1e-4:
                mask = apply_edge_shift(mask, edge_shift)
            if layer.feather > 0.05:
                sigma = max(0.5, float(layer.feather) * max(w, h) * 0.005)
                mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=sigma)

    if layer.invert:
        mask = 1.0 - mask

    # Universal Add / Subtract Brush Refinement with Flow, Density & Edge-Aware Auto-Mask
    if layer.strokes:
        min_dim = float(min(h, w))
        guide_luma: np.ndarray | None = None
        for stroke in layer.strokes:
            if not stroke.points:
                continue
            stroke_canvas = np.zeros((h, w), dtype=np.float32)
            rad_px = max(2, int(round(stroke.radius * min_dim)))
            pts = [
                (int(round(p[0] * (w - 1))), int(round(p[1] * (h - 1))))
                for p in stroke.points
                if len(p) >= 2
            ]
            if not pts:
                continue
            if len(pts) == 1:
                cv2.circle(stroke_canvas, pts[0], rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
            else:
                for i in range(len(pts) - 1):
                    cv2.line(stroke_canvas, pts[i], pts[i + 1], 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)
            if stroke.feather > 0.05:
                sigma = max(1.0, rad_px * float(stroke.feather) * 0.55)
                stroke_canvas = cv2.GaussianBlur(stroke_canvas, (0, 0), sigmaX=sigma)

            # Phase 133: Pro Edge-Aware Auto-Mask (Live Per-Segment Center Sampling + Perceptual YCbCr
            # + Sharp Smoothstep + Local Connected-Component Edge Barrier — 1:1 parity with WebGL2!)
            if bool(getattr(stroke, "autoMask", False)) and guide_rgb is not None:
                if guide_luma is None:
                    guide_luma = (
                        0.2126 * guide_rgb[..., 0]
                        + 0.7152 * guide_rgb[..., 1]
                        + 0.0722 * guide_rgb[..., 2]
                    ).astype(np.float32)
                sens = float(np.clip(getattr(stroke, "autoMaskSensitivity", 55.0), 0.0, 100.0))
                tol_scale = 1.85 + (0.42 - 1.85) * (sens / 100.0)
                inv_y_tol = 1.0 / max(1e-4, 0.145 * tol_scale)
                inv_c_tol = 1.0 / max(1e-4, 0.068 * tol_scale)
                pad_px = rad_px + (int(round(rad_px * float(stroke.feather) * 1.4)) if stroke.feather > 0.05 else 4) + 4
                seed_r = max(2, int(round(rad_px * 0.14)))

                auto_stroke_canvas = np.zeros((h, w), dtype=np.float32)
                seg_count = max(1, len(pts) - 1)
                for si in range(seg_count):
                    p0 = pts[si]
                    p1 = pts[min(si + 1, len(pts) - 1)]
                    bx0 = max(0, min(p0[0], p1[0]) - pad_px)
                    by0 = max(0, min(p0[1], p1[1]) - pad_px)
                    bx1 = min(w, max(p0[0], p1[0]) + pad_px + 1)
                    by1 = min(h, max(p0[1], p1[1]) + pad_px + 1)
                    if bx1 <= bx0 or by1 <= by0:
                        continue

                    rw_s, rh_s = bx1 - bx0, by1 - by0
                    lp0 = (p0[0] - bx0, p0[1] - by0)
                    lp1 = (p1[0] - bx0, p1[1] - by0)

                    # Local soft segment mask
                    seg_m = np.zeros((rh_s, rw_s), dtype=np.float32)
                    if lp0 == lp1:
                        cv2.circle(seg_m, lp0, rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
                    else:
                        cv2.line(seg_m, lp0, lp1, 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)
                    if stroke.feather > 0.05:
                        sigma = max(1.0, rad_px * float(stroke.feather) * 0.55)
                        seg_m = cv2.GaussianBlur(seg_m, (0, 0), sigmaX=sigma)

                    # Live Center Crosshair 5x5 sample at p1
                    sy0, sy1 = max(0, p1[1] - 2), min(h, p1[1] + 3)
                    sx0, sx1 = max(0, p1[0] - 2), min(w, p1[0] + 3)
                    ref_rgb = guide_rgb[sy0:sy1, sx0:sx1].mean(axis=(0, 1)).astype(np.float32)
                    ref_y = float(0.2126 * ref_rgb[0] + 0.7152 * ref_rgb[1] + 0.0722 * ref_rgb[2])
                    ref_cb = float(ref_rgb[2] - ref_y)
                    ref_cr = float(ref_rgb[0] - ref_y)

                    roi_rgb = guide_rgb[by0:by1, bx0:bx1]
                    roi_y = guide_luma[by0:by1, bx0:bx1]
                    dy = (roi_y - ref_y) * inv_y_tol
                    dcb = ((roi_rgb[..., 2] - roi_y) - ref_cb) * inv_c_tol
                    dcr = ((roi_rgb[..., 0] - roi_y) - ref_cr) * inv_c_tol
                    dist = np.sqrt(dy * dy + dcb * dcb + dcr * dcr)
                    t_s = np.clip((dist - 0.62) / (1.38 - 0.62), 0.0, 1.0)
                    aff = (1.0 - t_s * t_s * (3.0 - 2.0 * t_s)).astype(np.float32)

                    # Local Edge-Barrier Connected Components starting from stroke centerline seed
                    seed_m = np.zeros((rh_s, rw_s), dtype=np.uint8)
                    if lp0 == lp1:
                        cv2.circle(seed_m, lp0, seed_r, 1, thickness=-1)
                    else:
                        cv2.line(seed_m, lp0, lp1, 1, thickness=seed_r * 2)
                    passable = ((aff > 0.08) | (seed_m > 0)).astype(np.uint8)
                    _n_lbl, lbl_map = cv2.connectedComponents(passable, connectivity=8)
                    seed_lbls = np.unique(lbl_map[seed_m > 0])
                    seed_lbls = seed_lbls[seed_lbls > 0]
                    if seed_lbls.size > 0:
                        connected = np.isin(lbl_map, seed_lbls)
                        gate = np.where(connected, np.where(seed_m > 0, np.maximum(aff, 0.85), aff), 0.0).astype(
                            np.float32
                        )
                    else:
                        gate = aff

                    auto_stroke_canvas[by0:by1, bx0:bx1] = np.maximum(
                        auto_stroke_canvas[by0:by1, bx0:bx1],
                        seg_m * gate,
                    )
                stroke_canvas = auto_stroke_canvas

            flow = float(np.clip(getattr(stroke, "flow", 1.0), 0.05, 1.0))
            density = float(np.clip(getattr(stroke, "density", 1.0), 0.05, 1.0))

            if stroke.erase:
                mask = np.clip(mask * (1.0 - stroke_canvas * flow), 0.0, 1.0)
            else:
                if flow >= 0.999 and density >= 0.999:
                    mask = np.clip(np.maximum(mask, stroke_canvas), 0.0, 1.0)
                else:
                    # Smooth Lightroom/Photoshop Dodge & Burn buildup capped at `density`
                    buildup = mask + (stroke_canvas * flow) * np.maximum(0.0, 1.0 - mask / max(density, 1e-4))
                    buildup = np.minimum(density, buildup)
                    mask = np.where(mask < density, np.maximum(mask, buildup), mask).astype(np.float32)

    return np.clip(mask * float(layer.opacity), 0.0, 1.0).astype(np.float32)


def apply_local_masks(
    img_srgb: np.ndarray,
    masks: list[LocalMaskLayer],
    ctx_masks: dict[str, np.ndarray] | None = None,
) -> np.ndarray:
    """
    Apply up to 8 LocalMaskLayers onto sRGB float32 [0..1] image.
    Matches WebGL2 FRAG_SRC local mask adjustment loop 100%.
    """
    if not masks:
        return img_srgb

    out = np.clip(img_srgb.astype(np.float32, copy=True), 0.0, 1.0)
    h, w = out.shape[:2]

    for layer in masks[:8]:
        if not layer.enabled or layer.opacity <= 1e-4:
            continue
        adj = layer.adjustments
        whites = float(getattr(adj, "whites", 0.0))
        blacks = float(getattr(adj, "blacks", 0.0))
        clarity = float(getattr(adj, "clarity", 0.0))
        texture = float(getattr(adj, "texture", 0.0))
        sharpness = float(getattr(adj, "sharpness", 0.0))

        if not any(
            abs(v) > 1e-4
            for v in (
                adj.exposure,
                adj.contrast,
                adj.highlights,
                adj.shadows,
                whites,
                blacks,
                adj.temperature,
                adj.tint,
                adj.saturation,
                adj.dehaze,
                clarity,
                texture,
                sharpness,
            )
        ):
            continue

        alpha = rasterize_mask_layer(layer, h, w, ctx_masks=ctx_masks, guide_rgb=out)
        if layer.type != "ai_depth":
            range_w = compute_range_mask_weight(out, getattr(layer, "rangeMask", None))
            if range_w is not None:
                alpha = alpha * range_w
        if float(alpha.max()) <= 1e-4:
            continue

        col = out.copy()

        # 1. Linear Exposure, Temp/Tint, Highlights, Shadows, Whites & Blacks
        if any(
            abs(v) > 1e-4
            for v in (adj.temperature, adj.tint, adj.exposure, adj.highlights, adj.shadows, whites, blacks)
        ):
            lin = np.power(np.clip(col, 0.0, 1.0), 2.2)
            if abs(adj.temperature) > 1e-4 or abs(adj.tint) > 1e-4:
                # Phase 68: Luminance-preserving Bradford LMS White Balance in Local Masks
                lin = apply_bradford_wb(lin, adj.temperature, adj.tint)
            if abs(adj.exposure) > 1e-4:
                lin *= float(2.0 ** adj.exposure)
            if any(abs(v) > 1e-4 for v in (adj.highlights, adj.shadows, whites, blacks)):
                # Phase 60: Capture One Pro 4-Zone HDR in Local Masks (matching WebGL2)
                luma = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                p_luma = luma / (luma + 0.5)
                ev = np.zeros_like(p_luma)
                if abs(adj.highlights) > 1e-4:
                    hi_w = _smoothstep(0.32, 0.66, p_luma)
                    if adj.highlights < 0.0:
                        spec_guard = 1.0 - 0.22 * _smoothstep(0.76, 0.94, p_luma)
                        ev += (adj.highlights / 100.0) * 1.65 * hi_w * spec_guard
                    else:
                        ev += (adj.highlights / 100.0) * 1.30 * hi_w
                if abs(adj.shadows) > 1e-4:
                    black_anchor = (
                        0.04 + 0.96 * _smoothstep(0.002, 0.025, p_luma)
                        if adj.shadows > 0.0
                        else 0.14 + 0.86 * _smoothstep(0.0005, 0.008, p_luma)
                    )
                    sh_w = (1.0 - _smoothstep(0.05, 0.38, p_luma)) * black_anchor
                    ev += (adj.shadows / 100.0) * (1.55 if adj.shadows > 0.0 else 1.25) * sh_w
                if abs(whites) > 1e-4:
                    ev += (whites / 100.0) * 1.25 * _smoothstep(0.46, 0.70, p_luma)
                if abs(blacks) > 1e-4:
                    ev += (blacks / 100.0) * 1.20 * (1.0 - _smoothstep(0.0, 0.14, p_luma))
                lin *= np.power(2.0, ev)[..., None]
                if abs(blacks) > 1e-4:
                    if blacks < 0.0:
                        toe_cut = (-blacks / 100.0) * 0.016 * (1.0 - _smoothstep(0.0, 0.24, p_luma))
                        lin = np.maximum(lin - toe_cut[..., None], 0.0)
                    else:
                        toe_lift = (blacks / 100.0) * 0.012 * (1.0 - _smoothstep(0.0, 0.22, p_luma))
                        lin = lin + toe_lift[..., None]
            # Soft filmic highlight knee so local +Exposure/+Whites never clips harshly
            knee = 0.82
            over = np.maximum(lin - knee, 0.0)
            soft = knee + (1.0 - knee) * (1.0 - np.exp(-over / (1.0 - knee)))
            lin = np.where(lin > knee, soft, lin)
            col = np.power(np.clip(lin, 0.0, 1.0), 1.0 / 2.2)

        # 2. Local Contrast
        if abs(adj.contrast) > 1e-3:
            c_val = float(np.clip(adj.contrast / 100.0, -1.0, 1.0))
            col = _pivoted_power_scurve(col, 0.46, float(2.0 ** (c_val * 0.80)))

        # 3. Local Dehaze
        if abs(adj.dehaze) > 1e-3:
            dh = adj.dehaze / 100.0
            col = np.clip((col - dh * 0.07) * (1.0 + dh * 0.20), 0.0, 1.0)

        # 4. Local Saturation
        if abs(adj.saturation) > 1e-3:
            l2 = (0.2126 * col[..., 0] + 0.7152 * col[..., 1] + 0.0722 * col[..., 2])[..., None]
            col = np.clip(l2 + (col - l2) * (1.0 + adj.saturation / 100.0), 0.0, 1.0)

        # 5. Local Clarity, Texture & Sharpness (Luminance-Only Highpass — zero color halos)
        if abs(clarity) > 1e-3 or abs(texture) > 1e-3 or abs(sharpness) > 1e-3:
            col_y = (0.2126 * col[..., 0] + 0.7152 * col[..., 1] + 0.0722 * col[..., 2]).astype(np.float32)
            delta_y = np.zeros_like(col_y)
            long_e = float(max(h, w))
            if abs(clarity) > 1e-3:
                sig_c = max(3.5, long_e * 0.012)
                blur_c = cv2.GaussianBlur(col_y, (0, 0), sigmaX=sig_c)
                mid_w = _smoothstep(0.06, 0.28, col_y) * (1.0 - _smoothstep(0.72, 0.94, col_y))
                delta_y += (col_y - blur_c) * (clarity / 100.0) * 0.55 * mid_w
            if abs(texture) > 1e-3:
                sig_t = max(1.6, long_e * 0.003)
                blur_t = cv2.GaussianBlur(col_y, (0, 0), sigmaX=sig_t)
                delta_y += (col_y - blur_t) * (texture / 100.0) * 0.45
            if abs(sharpness) > 1e-3:
                sig_s = max(0.8, long_e * 0.0009)
                blur_s = cv2.GaussianBlur(col_y, (0, 0), sigmaX=sig_s)
                delta_y += (col_y - blur_s) * (sharpness / 100.0) * 0.65
            col = np.clip(col + delta_y[..., None], 0.0, 1.0)

        a3 = alpha[..., None]
        out = np.clip(out * (1.0 - a3) + col * a3, 0.0, 1.0)

    return out
