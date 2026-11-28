"""Local Masking & AI Selective Adjustment Engine (100% parity with WebGL2 8-layer packed mask shader)."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import LocalMaskLayer


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return (t * t * (3.0 - 2.0 * t)).astype(np.float32)


def _pivoted_power_scurve(x: np.ndarray, pivot: float, k: float) -> np.ndarray:
    xc = np.clip(x, 0.0, 1.0)
    lo = pivot * np.power(np.maximum(xc / pivot, 0.0), k)
    hi = 1.0 - (1.0 - pivot) * np.power(np.maximum((1.0 - xc) / (1.0 - pivot), 0.0), k)
    return np.where(xc <= pivot, lo, hi).astype(np.float32)


def rasterize_mask_layer(
    layer: LocalMaskLayer,
    h: int,
    w: int,
    ctx_masks: dict[str, np.ndarray] | None = None,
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
        # 1.0 at start (x0, y0), smoothly transitioning to 0.0 at end (x1, y1)
        mask = 1.0 - _smoothstep(0.0, 1.0, t)

    elif mtype in ("ai_subject", "ai_background", "ai_skin", "ai_hair", "ai_clothing"):
        src_map = ctx_masks or {}
        if mtype == "ai_skin":
            raw_m = src_map.get("skin")
        elif mtype == "ai_hair":
            raw_m = src_map.get("hair")
        elif mtype == "ai_clothing":
            raw_m = src_map.get("clothing")
        else:
            raw_m = src_map.get("subject")
            if raw_m is None and "backdrop" in src_map:
                raw_m = 1.0 - src_map["backdrop"]
        if raw_m is not None:
            resized = cv2.resize(raw_m.astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
            mask = np.clip(resized, 0.0, 1.0)
            if mtype == "ai_background":
                mask = 1.0 - mask
            if layer.feather > 0.05:
                sigma = max(0.5, float(layer.feather) * max(w, h) * 0.005)
                mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=sigma)

    if layer.invert:
        mask = 1.0 - mask

    # Universal Add / Subtract Brush Refinement on ANY mask layer (AI, Radial, Linear, or Brush)
    if layer.strokes:
        min_dim = float(min(h, w))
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
            if len(pts) == 1:
                cv2.circle(stroke_canvas, pts[0], rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
            else:
                for i in range(len(pts) - 1):
                    cv2.line(stroke_canvas, pts[i], pts[i + 1], 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)
            if stroke.feather > 0.05:
                sigma = max(1.0, rad_px * float(stroke.feather) * 0.55)
                stroke_canvas = cv2.GaussianBlur(stroke_canvas, (0, 0), sigmaX=sigma)
            if stroke.erase:
                mask = np.clip(mask * (1.0 - stroke_canvas), 0.0, 1.0)
            else:
                mask = np.clip(np.maximum(mask, stroke_canvas), 0.0, 1.0)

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
        if not any(
            abs(v) > 1e-4
            for v in (
                adj.exposure,
                adj.contrast,
                adj.highlights,
                adj.shadows,
                adj.temperature,
                adj.tint,
                adj.saturation,
                adj.dehaze,
            )
        ):
            continue

        alpha = rasterize_mask_layer(layer, h, w, ctx_masks=ctx_masks)
        if float(alpha.max()) <= 1e-4:
            continue

        col = out.copy()

        # 1. Linear Exposure, Temp/Tint, Highlights & Shadows
        if any(abs(v) > 1e-4 for v in (adj.temperature, adj.tint, adj.exposure, adj.highlights, adj.shadows)):
            lin = np.power(np.clip(col, 0.0, 1.0), 2.2)
            if abs(adj.temperature) > 1e-4 or abs(adj.tint) > 1e-4:
                t = adj.temperature / 100.0
                ti = adj.tint / 100.0
                gains = np.array(
                    [
                        float(2.0 ** (t * 0.40 + ti * 0.14)),
                        float(2.0 ** (-ti * 0.24)),
                        float(2.0 ** (-t * 0.40 + ti * 0.14)),
                    ],
                    dtype=np.float32,
                )
                lin *= gains
            if abs(adj.exposure) > 1e-4:
                lin *= float(2.0 ** adj.exposure)
            if abs(adj.highlights) > 1e-4 or abs(adj.shadows) > 1e-4:
                luma = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                p_luma = luma / (luma + 0.5)
                ev = np.zeros_like(p_luma)
                if abs(adj.highlights) > 1e-4:
                    ev += (adj.highlights / 100.0) * 1.25 * _smoothstep(0.38, 0.86, p_luma)
                if abs(adj.shadows) > 1e-4:
                    ev += (adj.shadows / 100.0) * 1.25 * (1.0 - _smoothstep(0.02, 0.42, p_luma))
                lin *= np.power(2.0, ev)[..., None]
            # Soft filmic highlight knee so local +Exposure never clips harshly
            knee = 0.82
            over = np.maximum(lin - knee, 0.0)
            lin = np.where(lin > knee, knee + (1.0 - knee) * (1.0 - np.exp(-over / (1.0 - knee))), lin)
            col = np.power(np.clip(lin, 0.0, 1.0), 1.0 / 2.2)

        # 2. Local Contrast (18% Middle Grey Power S-Curve)
        if abs(adj.contrast) > 1e-4:
            c = float(np.clip(adj.contrast / 100.0, -1.0, 1.0))
            k = float(2.0 ** (c * 0.80))
            col = _pivoted_power_scurve(col, 0.46, k)

        # 3. Local Dehaze
        if abs(adj.dehaze) > 1e-4:
            dh = adj.dehaze / 100.0
            col = np.clip((col - dh * 0.07) * (1.0 + dh * 0.20), 0.0, 1.0)

        # 4. Local Saturation
        if abs(adj.saturation) > 1e-4:
            luma = (0.2126 * col[..., 0] + 0.7152 * col[..., 1] + 0.0722 * col[..., 2])[..., None]
            col = np.clip(luma + (col - luma) * (1.0 + adj.saturation / 100.0), 0.0, 1.0)

        a3 = alpha[..., None]
        out = np.clip(out * (1.0 - a3) + col * a3, 0.0, 1.0)

    return out
