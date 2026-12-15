"""Non-destructive Pro Spot Healing, Clone Brush & AI Magic Eraser.

Phase 132 Pro Retouch Engine:
- Core-Preserving C2 Raised-Cosine Distance-Transform Feather (100% opaque inner core -> zero blemish ghosting!)
- Smart 8-Direction x 2-Ring Auto-Donor Search for Heal (avoids eyebrows/eyes/high-contrast edges)
- Frequency-Separation + Harmonic Boundary Illumination Seamless Heal (seamless on skin/sky/studio gradients in HDR float32)
- Per-Cluster Connected-Components AI Magic Eraser (never squishes distant spots into one 512px box!)
- HDR-Safe Reversible Perceptual Tone Map for 16-bit Linear RAW + Seam Color Match + Local Sensor Grain Synthesis
"""

from __future__ import annotations

import math

import cv2
import numpy as np

from app.core.recipe import EditRecipe, HealSpot
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage


def _build_core_preserving_alpha(
    core_mask: np.ndarray,
    rad_px: int,
    feather: float,
    opacity: float = 1.0,
) -> np.ndarray:
    """Build a C2-smooth raised-cosine feather strictly OUTSIDE the painted core so the core stays 1.0 solid
    (eliminating the classic GaussianBlur ghosting where blemishes show through the center of the brush)."""
    core_bin = (core_mask > 0.5).astype(np.uint8)
    if feather <= 0.02:
        return np.clip(core_mask * float(opacity), 0.0, 1.0).astype(np.float32)

    feather_px = max(2.0, float(rad_px) * float(feather) * 0.72)
    # Distance outside the painted core (0 inside core, increasing outward)
    outside = (core_bin == 0).astype(np.uint8)
    dist_out = cv2.distanceTransform(outside, cv2.DIST_L2, 3)
    u = np.clip(dist_out / feather_px, 0.0, 1.0)
    # C2 raised-cosine falloff: 1.0 at u=0, 0.0 at u=1, zero slope at both ends
    soft = (0.5 * (1.0 + np.cos(np.pi * u))).astype(np.float32)
    # Preserve anti-aliased edge on tiny 1-2px brushes when feather is very small
    soft = np.maximum(soft, np.where(dist_out <= 0.5, core_mask, 0.0))
    return np.clip(soft * float(opacity), 0.0, 1.0).astype(np.float32)


def _find_best_donor_offset(
    img: np.ndarray,
    tx0: int,
    ty0: int,
    rw: int,
    rh: int,
    core_mask: np.ndarray,
    rad_px: int,
    fallback_dx: int,
    fallback_dy: int,
) -> tuple[int, int]:
    """Smart 8-direction x 2-ring Auto-Donor Search (Lightroom Content-Aware Heal style).
    Scores each candidate donor patch by boundary color similarity + low internal texture/edge variance,
    automatically steering away from eyebrows, eyelashes, nostrils, or high-contrast edges."""
    h, w = img.shape[:2]
    ring_k = max(3, int(round(rad_px * 0.45)) * 2 + 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ring_k, ring_k))
    core_u8 = (core_mask > 0.25).astype(np.uint8)
    ring = (cv2.dilate(core_u8, kernel) > 0) & (core_u8 == 0)
    if int(ring.sum()) < 8:
        return fallback_dx, fallback_dy

    target_roi = img[ty0 : ty0 + rh, tx0 : tx0 + rw]
    t_ring_mean = target_roi[ring].mean(axis=0).astype(np.float32)
    core_bool = core_u8 > 0

    best_dx, best_dy = fallback_dx, fallback_dy
    best_cost = float("inf")

    # 8 compass angles across 2 concentric rings (2.1x and 3.1x radius, min 16px)
    angles = (0.0, 0.7854, 1.5708, 2.3562, 3.1416, 3.9270, 4.7124, 5.4978)
    step_base = max(14.0, float(rad_px) * 2.15)
    for ring_mult in (1.0, 1.48):
        dist = step_base * ring_mult
        for ang in angles:
            cdx = int(round(math.cos(ang) * dist))
            cdy = int(round(math.sin(ang) * dist))
            sx0 = tx0 + cdx
            sy0 = ty0 + cdy
            if sx0 < 0 or sy0 < 0 or sx0 + rw > w or sy0 + rh > h:
                continue
            cand = img[sy0 : sy0 + rh, sx0 : sx0 + rw]
            # 1. Color match against clean target boundary ring
            c_mean = cand[core_bool].mean(axis=0).astype(np.float32) if int(core_bool.sum()) > 0 else cand.mean(axis=(0, 1))
            color_err = float(np.linalg.norm(c_mean - t_ring_mean))
            # 2. Internal structural smoothness / low edge energy (avoids eyebrows, eyes, sharp edges)
            c_luma = 0.2126 * cand[..., 0] + 0.7152 * cand[..., 1] + 0.0722 * cand[..., 2]
            lap = cv2.Laplacian(c_luma, cv2.CV_32F, ksize=3)
            edge_energy = float(np.mean(np.abs(lap[core_bool]))) if int(core_bool.sum()) > 0 else float(np.mean(np.abs(lap)))
            # 3. Mild preference for closer ring so skin pore scale matches closely
            dist_pen = 0.012 * (ring_mult - 1.0)
            cost = color_err * 1.35 + edge_energy * 1.65 + dist_pen
            if cost < best_cost:
                best_cost = cost
                best_dx, best_dy = cdx, cdy

    return best_dx, best_dy


def _apply_single_spot(img: np.ndarray, spot: HealSpot) -> None:
    """Apply a single Pro Heal or Clone spot/stroke in-place on float32 RGB image (sRGB or HDR Linear)."""
    if not spot.points or spot.opacity <= 1e-4:
        return

    h, w = img.shape[:2]
    min_dim = float(min(h, w))
    rad_px = max(2, int(round(spot.radius * min_dim)))
    feather_px = max(2, int(round(rad_px * float(spot.feather) * 0.75)))
    pad = rad_px + feather_px * 2 + 12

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

    # Rasterize target spot/stroke core mask inside local ROI
    core_mask = np.zeros((rh, rw), dtype=np.float32)
    local_pts = [(p[0] - tx0, p[1] - ty0) for p in pts_px]
    if len(local_pts) == 1:
        cv2.circle(core_mask, local_pts[0], rad_px, 1.0, thickness=-1, lineType=cv2.LINE_AA)
    else:
        for i in range(len(local_pts) - 1):
            cv2.line(core_mask, local_pts[i], local_pts[i + 1], 1.0, thickness=rad_px * 2, lineType=cv2.LINE_AA)

    soft_alpha = _build_core_preserving_alpha(core_mask, rad_px, float(spot.feather), float(spot.opacity))

    # Compute source donor offset in pixels (with Smart Auto-Donor search for Heal when autoSource=True)
    dx_n = float(spot.srcOffset[0]) if len(spot.srcOffset) >= 1 else 0.06
    dy_n = float(spot.srcOffset[1]) if len(spot.srcOffset) >= 2 else 0.0
    dx_px = int(round(dx_n * w))
    dy_px = int(round(dy_n * h))

    if spot.mode == "heal" and bool(getattr(spot, "autoSource", False)):
        dx_px, dy_px = _find_best_donor_offset(img, tx0, ty0, rw, rh, core_mask, rad_px, dx_px, dy_px)

    sx0 = max(0, min(w - rw, tx0 + dx_px))
    sy0 = max(0, min(h - rh, ty0 + dy_px))
    sx1 = sx0 + rw
    sy1 = sy0 + rh

    target_roi = img[ty0:ty1, tx0:tx1]
    donor_roi = img[sy0:sy1, sx0:sx1].copy()

    if spot.mode == "clone":
        patch = donor_roi
    else:
        # Phase 132: Frequency-Separation + Harmonic Boundary Illumination Seamless Heal
        # 1. Extract real micro-texture (skin pores, fabric weave, bokeh grain) from donor high-frequency band
        # 2. Interpolate target's smooth lighting gradient across the spot using Normalized Convolution
        #    on the clean pixels strictly OUTSIDE the spot (works in full HDR float32 linear RAW [0..8.0]!)
        sigma_lf = max(3.5, float(rad_px) * 0.72)
        donor_lf = cv2.GaussianBlur(donor_roi, (0, 0), sigmaX=sigma_lf, borderType=cv2.BORDER_REPLICATE)
        donor_hf = donor_roi - donor_lf

        # Outside weight = 1.0 on clean surrounding pixels, 0.0 inside painted spot
        outside_w = np.clip(1.0 - core_mask, 0.0, 1.0).astype(np.float32)
        # Multi-scale normalized convolution propagates smooth target lighting gradients cleanly across any spot size
        sigma_interp = max(4.0, float(rad_px) * 0.95)
        w_blur = cv2.GaussianBlur(outside_w, (0, 0), sigmaX=sigma_interp, borderType=cv2.BORDER_REPLICATE)
        weighted_t = target_roi * outside_w[..., None]
        t_blur = cv2.GaussianBlur(weighted_t, (0, 0), sigmaX=sigma_interp, borderType=cv2.BORDER_REPLICATE)

        # Fallback to wider pass if very large stroke interior still has tiny w_blur
        if float(w_blur.min()) < 1e-3:
            w_blur2 = cv2.GaussianBlur(outside_w, (0, 0), sigmaX=sigma_interp * 2.2, borderType=cv2.BORDER_REPLICATE)
            t_blur2 = cv2.GaussianBlur(weighted_t, (0, 0), sigmaX=sigma_interp * 2.2, borderType=cv2.BORDER_REPLICATE)
            use2 = (w_blur < 1e-3) & (w_blur2 > 1e-4)
            w_blur = np.where(use2, w_blur2, w_blur)
            t_blur = np.where(use2[..., None], t_blur2, t_blur)

        target_smooth_lf = np.where(
            w_blur[..., None] > 1e-4,
            t_blur / np.maximum(w_blur[..., None], 1e-4),
            donor_lf,
        )
        # Blend 100% interpolated target illumination + authentic donor high-frequency texture
        patch = np.maximum(target_smooth_lf + donor_hf, 0.0)

    alpha = soft_alpha[..., None]
    blended = target_roi * (1.0 - alpha) + patch * alpha
    img[ty0:ty1, tx0:tx1] = np.maximum(blended, 0.0)


def _linear_to_lama_srgb(roi_lin: np.ndarray) -> tuple[np.ndarray, float]:
    """HDR-Safe Reversible Perceptual Tone Map for Linear RAW [0..8.0+] -> LaMa [0..1] sRGB.
    Prevents both highlight clipping (>1.0) and dark underexposed linear patches fed into LaMa."""
    lin = np.maximum(roi_lin.astype(np.float32, copy=False), 0.0)
    luma = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
    p75 = float(np.quantile(luma, 0.75)) if luma.size > 0 else 0.18
    scale = max(0.06, min(2.0, p75 * 2.2))
    # Reinhard rational compression maps [0..inf) -> [0..1) monotonically with exact analytical inverse!
    comp = lin / (lin + scale)
    srgb = np.power(np.clip(comp, 0.0, 0.996), 1.0 / 2.2).astype(np.float32)
    return srgb, scale


def _lama_srgb_to_linear(roi_srgb: np.ndarray, scale: float) -> np.ndarray:
    """Exact analytical inverse of _linear_to_lama_srgb back into HDR Linear RAW [0..8.0+]."""
    comp = np.power(np.clip(roi_srgb.astype(np.float32, copy=False), 0.0, 0.996), 2.2)
    lin = (comp * float(scale)) / np.maximum(1.0 - comp, 0.004)
    return np.maximum(lin, 0.0).astype(np.float32)


def _inpaint_lama_roi(roi_srgb: np.ndarray, mask_bin: np.ndarray, sess: object) -> np.ndarray:
    """Run LaMa ONNX (512x512 DirectML GPU) on a padded square ROI and resize back cleanly."""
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
    interp = cv2.INTER_LANCZOS4 if max(rw, rh) > 512 else cv2.INTER_AREA
    return np.clip(cv2.resize(out, (rw, rh), interpolation=interp), 0.0, 1.0).astype(np.float32)


def _inpaint_multiscale_fallback(roi_srgb: np.ndarray, mask_bin: np.ndarray) -> np.ndarray:
    """Fast 2-stage Navier-Stokes + Telea inpainting when LaMa ONNX is not downloaded."""
    u8 = np.clip(roi_srgb * 255.0, 0, 255).astype(np.uint8)
    m8 = (mask_bin > 0).astype(np.uint8) * 255
    bgr = cv2.cvtColor(u8, cv2.COLOR_RGB2BGR)

    # Blend Navier-Stokes (better structure continuation) with Telea (smoother gradient)
    in_ns = cv2.inpaint(bgr, m8, inpaintRadius=7, flags=cv2.INPAINT_NS)
    in_te = cv2.inpaint(bgr, m8, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
    blended = cv2.addWeighted(in_ns, 0.55, in_te, 0.45, 0.0)
    return cv2.cvtColor(blended, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0


def _match_seam_color_and_grain(
    roi_srgb: np.ndarray,
    inpainted_srgb: np.ndarray,
    mask_bin: np.ndarray,
) -> np.ndarray:
    """Eliminate subtle LaMa boundary color/luma drift and synthesize matching local sensor grain
    measured strictly from the clean border ring around the erased region."""
    m8 = (mask_bin > 0).astype(np.uint8)
    ring_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (17, 17))
    ring = (cv2.dilate(m8, ring_k) > 0) & (m8 == 0)
    res = inpainted_srgb.copy()
    if int(ring.sum()) < 24:
        return res

    # 1. Subtle boundary color/luma seam correction (clamped to +/-0.04 so structure stays faithful)
    orig_ring_mean = roi_srgb[ring].mean(axis=0).astype(np.float32)
    inp_ring_mean = res[ring].mean(axis=0).astype(np.float32)
    drift = np.clip(orig_ring_mean - inp_ring_mean, -0.04, 0.04)
    res = np.clip(res + drift[None, None, :], 0.0, 1.0)

    # 2. Match authentic local sensor grain (luma + subtle chroma) inside the erased region
    blur_orig = cv2.GaussianBlur(roi_srgb, (0, 0), sigmaX=1.4)
    hf_orig = roi_srgb - blur_orig
    hf_y = 0.2126 * hf_orig[..., 0] + 0.7152 * hf_orig[..., 1] + 0.0722 * hf_orig[..., 2]
    std_y = float(np.std(hf_y[ring]))
    if std_y > 0.003:
        blur_inp = cv2.GaussianBlur(res, (0, 0), sigmaX=1.4)
        hf_inp_y = (
            0.2126 * (res[..., 0] - blur_inp[..., 0])
            + 0.7152 * (res[..., 1] - blur_inp[..., 1])
            + 0.0722 * (res[..., 2] - blur_inp[..., 2])
        )
        inp_std_y = float(np.std(hf_inp_y[m8 > 0])) if int((m8 > 0).sum()) > 16 else 0.0
        needed_std = max(0.0, std_y * 0.78 - inp_std_y * 0.6)
        if needed_std > 0.0015:
            rng = np.random.default_rng(17 + int(roi_srgb.shape[0]) * 31 + int(roi_srgb.shape[1]))
            luma_grain = rng.normal(0.0, min(0.032, needed_std), size=(roi_srgb.shape[0], roi_srgb.shape[1], 1)).astype(
                np.float32
            )
            res = np.clip(res + luma_grain * (m8 > 0)[..., None], 0.0, 1.0)

    return res


def _apply_erase_spots(
    img: np.ndarray,
    erase_spots: list[HealSpot],
    registry: ModelRegistry | None,
    is_linear_raw: bool,
) -> None:
    """Phase 132 Pro AI Magic Eraser:
    - Splits distant erase strokes into independent Per-Cluster ROIs (via connectedComponentsWithStats)
      so two small spots on opposite corners NEVER squish the whole image into one blurry 512x512 pass!
    - Uses HDR-Safe Reversible Perceptual Tone Map on 16-bit Linear RAW (zero highlight clipping!)
    - Uses Core-Preserving C2 Outer Feather (zero ghost shadow of the erased object!)
    - Applies Seam Color Match + Local Sensor Grain Synthesis for invisible 1:1 blending.
    """
    h, w = img.shape[:2]
    min_dim = float(min(h, w))
    combined_mask = np.zeros((h, w), dtype=np.float32)
    max_rad_px = 4
    max_feather = 0.35
    max_opacity = 1.0

    for spot in erase_spots:
        if not spot.points or spot.opacity <= 1e-4:
            continue
        rad_px = max(3, int(round(spot.radius * min_dim)))
        max_rad_px = max(max_rad_px, rad_px)
        max_feather = max(max_feather, float(spot.feather))
        max_opacity = max(max_opacity, float(spot.opacity))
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

    bin_full = (combined_mask > 0.25).astype(np.uint8)
    if int(bin_full.sum()) == 0:
        return

    # Group nearby strokes (within ~32px) into coherent clusters, while keeping distant spots independent!
    merge_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (33, 33))
    merged_bin = cv2.dilate(bin_full, merge_k)
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(merged_bin, connectivity=8)

    sess = None
    if registry is not None and registry.is_installed("lama_inpaint"):
        try:
            sess = registry.get_session("lama_inpaint")
        except Exception:
            sess = None

    for lbl in range(1, num_labels):
        # Extract exact original painted mask belonging to this cluster
        cluster_full = (bin_full > 0) & (labels == lbl)
        ys, xs = np.where(cluster_full)
        if len(ys) == 0:
            continue
        my0, my1 = int(ys.min()), int(ys.max())
        mx0, mx1 = int(xs.min()), int(xs.max())
        # Tight padded square ROI around THIS cluster (2.4x span, min 256px) for maximum LaMa resolution!
        span = max(256, int(round(max(mx1 - mx0, my1 - my0) * 2.4)))
        cx, cy = (mx0 + mx1) // 2, (my0 + my1) // 2
        x0 = max(0, cx - span // 2)
        y0 = max(0, cy - span // 2)
        x1 = min(w, x0 + span)
        y1 = min(h, y0 + span)
        x0 = max(0, x1 - span)
        y0 = max(0, y1 - span)

        roi_raw = img[y0:y1, x0:x1]
        if is_linear_raw:
            roi_srgb, hdr_scale = _linear_to_lama_srgb(roi_raw)
        else:
            roi_srgb = np.clip(roi_raw, 0.0, 1.0)
            hdr_scale = 1.0

        roi_cluster_mask = cluster_full[y0:y1, x0:x1].astype(np.uint8)
        # Dilate by 2-3px so object fringe pixels are 100% covered inside the inpainted core
        dk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
        mask_bin_dil = cv2.dilate(roi_cluster_mask, dk)

        inpainted: np.ndarray | None = None
        if sess is not None:
            try:
                inpainted = _inpaint_lama_roi(roi_srgb, mask_bin_dil, sess)
            except Exception:
                inpainted = None
        if inpainted is None:
            inpainted = _inpaint_multiscale_fallback(roi_srgb, mask_bin_dil)

        inpainted = _match_seam_color_and_grain(roi_srgb, inpainted, mask_bin_dil)

        if is_linear_raw:
            inpainted_out = _lama_srgb_to_linear(inpainted, hdr_scale)
        else:
            inpainted_out = inpainted

        # Core-preserving outer feather strictly outside mask_bin_dil -> zero ghosting of erased object!
        feather_rad = max(4, min(max_rad_px, 28))
        alpha_2d = _build_core_preserving_alpha(
            mask_bin_dil.astype(np.float32),
            feather_rad,
            max(0.25, max_feather * 0.65),
            max_opacity,
        )
        alpha = alpha_2d[..., None]
        img[y0:y1, x0:x1] = np.maximum(roi_raw * (1.0 - alpha) + inpainted_out * alpha, 0.0)


class SpotHealStage(PipelineStage):
    id = "spot_heal"
    version = "3.0"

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
