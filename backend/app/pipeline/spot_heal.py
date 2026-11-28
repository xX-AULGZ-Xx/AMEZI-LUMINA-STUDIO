"""Non-destructive Spot Healing, Clone Brush & AI Magic Eraser (LaMa ONNX DirectML + Multi-Scale Inpaint Fallback)."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe, HealSpot
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage


def _apply_single_spot(img: np.ndarray, spot: HealSpot) -> None:
    """Apply a single Heal or Clone spot/stroke in-place on float32 RGB image (sRGB or Linear)."""
    if not spot.points or spot.opacity <= 1e-4:
        return

    h, w = img.shape[:2]
    min_dim = float(min(h, w))
    rad_px = max(2, int(round(spot.radius * min_dim)))
    feather_px = max(1, int(round(rad_px * float(spot.feather) * 0.65)))
    pad = rad_px + feather_px * 2 + 8

    pts_px = [
        (int(round(p[0] * (w - 1))), int(round(p[1] * (h - 1))))
        for p in spot.points
        if len(p) >= 2
    ]
    if not pts_px:
        return

    xs = [p[0] for p in pts_px]
    ys = [p[1] for p in pts_px]
    tx0 = max(0, min(xs) - pad)
    ty0 = max(0, min(ys) - pad)
    tx1 = min(w, max(xs) + pad + 1)
    ty1 = min(h, max(ys) + pad + 1)
    rw, rh = tx1 - tx0, ty1 - ty0
    if rw < 3 or rh < 3:
        return

    # Rasterize target spot/stroke mask inside local ROI
    mask = np.zeros((rh, rw), dtype=np.float32)
    local_pts = [(p[0] - tx0, p[1] - ty0) for p in pts_px]
    if len(local_pts) == 1:
        cv2.circle(mask, local_pts[0], rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
    else:
        for i in range(len(local_pts) - 1):
            cv2.line(mask, local_pts[i], local_pts[i + 1], 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)

    if spot.feather > 0.02:
        sigma = max(0.8, rad_px * float(spot.feather) * 0.45)
        soft_mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=sigma)
    else:
        soft_mask = mask

    # Compute source donor offset in pixels (clamped so donor ROI stays inside image bounds)
    dx_n = float(spot.srcOffset[0]) if len(spot.srcOffset) >= 1 else 0.06
    dy_n = float(spot.srcOffset[1]) if len(spot.srcOffset) >= 2 else 0.0
    dx_px = int(round(dx_n * w))
    dy_px = int(round(dy_n * h))

    sx0 = max(0, min(w - rw, tx0 + dx_px))
    sy0 = max(0, min(h - rh, ty0 + dy_px))
    sx1 = sx0 + rw
    sy1 = sy0 + rh

    target_roi = img[ty0:ty1, tx0:tx1]
    donor_roi = img[sy0:sy1, sx0:sx1].copy()

    if spot.mode == "clone":
        patch = donor_roi
    else:
        # Frequency-Matched Seamless Heal:
        # Match donor's low-frequency tone & brightness to the clean boundary ring around target!
        ring_k = max(3, int(round(rad_px * 0.6)) * 2 + 1)
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ring_k, ring_k))
        dilated = cv2.dilate((mask > 0.25).astype(np.uint8), kernel)
        ring = (dilated > 0) & (mask <= 0.15)
        if int(ring.sum()) >= 8:
            t_mean = target_roi[ring].mean(axis=0).astype(np.float32)
            d_mean = donor_roi[ring].mean(axis=0).astype(np.float32)
            patch = donor_roi + (t_mean - d_mean)[None, None, :]
        else:
            patch = donor_roi

    alpha = np.clip(soft_mask * float(spot.opacity), 0.0, 1.0)[..., None]
    blended = target_roi * (1.0 - alpha) + patch * alpha
    img[ty0:ty1, tx0:tx1] = np.maximum(blended, 0.0)


def _inpaint_lama_roi(roi_srgb: np.ndarray, mask_bin: np.ndarray, sess: object) -> np.ndarray:
    """Run LaMa ONNX (512x512 DirectML GPU) on a padded square ROI and resize back."""
    rh, rw = roi_srgb.shape[:2]
    img_512 = cv2.resize(roi_srgb, (512, 512), interpolation=cv2.INTER_AREA).astype(np.float32)
    mask_512 = cv2.resize(mask_bin.astype(np.float32), (512, 512), interpolation=cv2.INTER_NEAREST)
    mask_512 = (mask_512 > 0.5).astype(np.float32)

    img_t = np.transpose(img_512, (2, 0, 1))[None, ...].astype(np.float32)
    mask_t = mask_512[None, None, ...].astype(np.float32)

    inps = sess.get_inputs()  # type: ignore[attr-defined]
    feed = {inps[0].name: img_t, inps[1].name: mask_t}
    if len(inps) >= 2 and "mask" in inps[0].name.lower():
        feed = {inps[0].name: mask_t, inps[1].name: img_t}

    out = np.asarray(sess.run(None, feed)[0]).squeeze(0).astype(np.float32)
    out = np.transpose(out, (1, 2, 0))
    if float(out.max()) > 2.0:
        out = out / 255.0
    out = np.clip(out, 0.0, 1.0)
    return cv2.resize(out, (rw, rh), interpolation=cv2.INTER_CUBIC).astype(np.float32)


def _inpaint_multiscale_fallback(roi_srgb: np.ndarray, mask_bin: np.ndarray) -> np.ndarray:
    """Fast 2-stage Navier-Stokes + Telea inpainting with border grain transfer when LaMa ONNX is not downloaded."""
    u8 = np.clip(roi_srgb * 255.0, 0, 255).astype(np.uint8)
    m8 = (mask_bin > 0).astype(np.uint8) * 255
    bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)

    # Blend Navier-Stokes (better structure continuation) with Telea (smoother gradient)
    in_ns = cv2.inpaint(bgr, m8, inpaintRadius=7, flags=cv2.INPAINT_NS)
    in_te = cv2.inpaint(bgr, m8, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
    blended = cv2.addWeighted(in_ns, 0.55, in_te, 0.45, 0.0)
    res = cv2.cvtColor(blended, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0

    # Match subtle local film grain/noise from clean border ring so erased patch doesn't look flat
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
    ring = (cv2.dilate(m8, k) > 0) & (m8 == 0)
    if int(ring.sum()) > 32:
        blur_orig = cv2.GaussianBlur(roi_srgb, (0, 0), sigmaX=1.5)
        hf_std = float(np.std((roi_srgb - blur_orig)[ring]))
        if hf_std > 0.004:
            rng = np.random.default_rng(17)
            grain = rng.normal(0.0, min(0.03, hf_std * 0.65), size=(roi_srgb.shape[0], roi_srgb.shape[1], 1)).astype(np.float32)
            res = np.clip(res + grain * (mask_bin > 0)[..., None], 0.0, 1.0)
    return res


def _apply_erase_spots(
    img: np.ndarray,
    erase_spots: list[HealSpot],
    registry: ModelRegistry | None,
    is_linear_raw: bool,
) -> None:
    """Apply all AI Magic Eraser strokes in a coherent padded ROI pass (LaMa ONNX DirectML or Multi-Scale fallback)."""
    h, w = img.shape[:2]
    min_dim = float(min(h, w))
    combined_mask = np.zeros((h, w), dtype=np.float32)
    combined_alpha = np.zeros((h, w), dtype=np.float32)

    for spot in erase_spots:
        if not spot.points or spot.opacity <= 1e-4:
            continue
        rad_px = max(3, int(round(spot.radius * min_dim)))
        pts_px = [
            (int(round(p[0] * (w - 1))), int(round(p[1] * (h - 1))))
            for p in spot.points
            if len(p) >= 2
        ]
        if not pts_px:
            continue
        sm = np.zeros((h, w), dtype=np.float32)
        if len(pts_px) == 1:
            cv2.circle(sm, pts_px[0], rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
        else:
            for i in range(len(pts_px) - 1):
                cv2.line(sm, pts_px[i], pts_px[i + 1], 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)
        combined_mask = np.maximum(combined_mask, sm)
        if spot.feather > 0.02:
            sigma = max(1.0, rad_px * float(spot.feather) * 0.28)
            soft = cv2.GaussianBlur(sm, (0, 0), sigmaX=sigma)
        else:
            soft = sm
        combined_alpha = np.maximum(combined_alpha, np.clip(soft * float(spot.opacity), 0.0, 1.0))

    ys, xs = np.where(combined_mask > 0.25)
    if len(ys) == 0:
        return

    # Compute padded square-ish ROI around the erased area (2.2x span, min 256px) for rich neural context
    my0, my1 = int(ys.min()), int(ys.max())
    mx0, mx1 = int(xs.min()), int(xs.max())
    span = max(256, int(round(max(mx1 - mx0, my1 - my0) * 2.2)))
    cx, cy = (mx0 + mx1) // 2, (my0 + my1) // 2
    x0 = max(0, cx - span // 2)
    y0 = max(0, cy - span // 2)
    x1 = min(w, x0 + span)
    y1 = min(h, y0 + span)
    x0 = max(0, x1 - span)
    y0 = max(0, y1 - span)

    roi_raw = img[y0:y1, x0:x1]
    if is_linear_raw:
        roi_srgb = np.power(np.clip(roi_raw, 0.0, 1.0), 1.0 / 2.2)
    else:
        roi_srgb = np.clip(roi_raw, 0.0, 1.0)

    mask_bin = (combined_mask[y0:y1, x0:x1] > 0.25).astype(np.uint8)
    # Slightly dilate binary mask for clean edge coverage before inpainting
    dk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask_bin_dil = cv2.dilate(mask_bin, dk)

    inpainted: np.ndarray | None = None
    if registry is not None and registry.is_installed("lama_inpaint"):
        try:
            sess = registry.get_session("lama_inpaint")
            if sess is not None:
                inpainted = _inpaint_lama_roi(roi_srgb, mask_bin_dil, sess)
        except Exception:
            inpainted = None

    if inpainted is None:
        inpainted = _inpaint_multiscale_fallback(roi_srgb, mask_bin_dil)

    if is_linear_raw:
        inpainted_out = np.power(np.clip(inpainted, 0.0, 1.0), 2.2)
    else:
        inpainted_out = inpainted

    alpha = np.clip(combined_alpha[y0:y1, x0:x1], 0.0, 1.0)[..., None]
    img[y0:y1, x0:x1] = np.maximum(roi_raw * (1.0 - alpha) + inpainted_out * alpha, 0.0)


class SpotHealStage(PipelineStage):
    id = "spot_heal"
    version = "2.0"

    def __init__(self, registry: ModelRegistry | None = None) -> None:
        self.registry = registry

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        spots = getattr(recipe, "healSpots", None) or []
        if not spots:
            return img_rgb
        out = img_rgb.astype(np.float32, copy=True)
        is_linear = bool(ctx.metadata.get("is_linear_raw"))

        erase_spots = [s for s in spots if s.mode == "erase"]
        heal_clone_spots = [s for s in spots if s.mode != "erase"]

        if erase_spots:
            _apply_erase_spots(out, erase_spots, self.registry, is_linear)
        for spot in heal_clone_spots:
            _apply_single_spot(out, spot)

        if is_linear:
            return np.maximum(out, 0.0)
        return np.clip(out, 0.0, 1.0)
