"""AI Body Reshape Stage (Evoto / Kumoo Style): Silhouette-Guided Liquify with Background Straight-Line Protection."""

from __future__ import annotations

import threading
from collections import OrderedDict

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.face_reshape import _apply_radial_scale
from app.pipeline.meitu_balance import (
    get_portrait_master_strength,
    meitu_curve,
    meitu_signed_curve,
)
from app.pipeline.spot_heal import _inpaint_lama_roi


def _refine_alpha_guided(alpha: np.ndarray, img_rgb: np.ndarray, radius: int = 6, eps: float = 1e-3) -> np.ndarray:
    """
    Fast pure-OpenCV Edge-Guided Filter (He et al.) snapping upscaled 512px MODNet alpha
    pixel-accurately onto crisp 2048px+ sleeve, shoulder, and hair edges (<5ms).
    """
    guide = (0.2126 * img_rgb[..., 0] + 0.7152 * img_rgb[..., 1] + 0.0722 * img_rgb[..., 2]).astype(np.float32)
    p = np.clip(alpha, 0.0, 1.0).astype(np.float32)
    ksize = (radius * 2 + 1, radius * 2 + 1)

    mean_I = cv2.boxFilter(guide, cv2.CV_32F, ksize)
    mean_p = cv2.boxFilter(p, cv2.CV_32F, ksize)
    mean_Ip = cv2.boxFilter(guide * p, cv2.CV_32F, ksize)
    cov_Ip = mean_Ip - mean_I * mean_p

    mean_II = cv2.boxFilter(guide * guide, cv2.CV_32F, ksize)
    var_I = np.maximum(mean_II - mean_I * mean_I, 0.0)

    a = cov_Ip / (var_I + eps)
    b = mean_p - a * mean_I

    mean_a = cv2.boxFilter(a, cv2.CV_32F, ksize)
    mean_b = cv2.boxFilter(b, cv2.CV_32F, ksize)
    refined = np.clip(mean_a * guide + mean_b, 0.0, 1.0)
    # Only apply guided refinement along the transition band (0.02..0.98) to preserve solid interior/exterior
    band = ((p > 0.02) & (p < 0.98)).astype(np.float32)
    band = cv2.GaussianBlur(band, (0, 0), sigmaX=2.5)
    return np.clip(p * (1.0 - band) + refined * band, 0.0, 1.0).astype(np.float32)


def _tighten_body_alpha(subj_warped: np.ndarray, hair_warped: np.ndarray | None) -> np.ndarray:
    """
    Hair-safe alpha edge choke for 300%-zoom razor-clean sleeves/arms:
    - Trims MODNet's faint 0.05..0.22 milky outer halo on solid clothing/arms via smoothstep(0.22, 0.84).
    - Preserves 100% of soft wispy MODNet alpha along hair regions.
    """
    a = np.clip(subj_warped, 0.0, 1.0).astype(np.float32)
    t = np.clip((a - 0.22) / (0.84 - 0.22), 0.0, 1.0)
    tight = (t * t * (3.0 - 2.0 * t)).astype(np.float32)
    # Anti-alias micro-blur (0.7px) so tightened sleeve edge stays optically smooth at 300% zoom
    tight = cv2.GaussianBlur(tight, (0, 0), sigmaX=0.7)

    if hair_warped is not None and hair_warped.shape[:2] == a.shape[:2]:
        hair_prot = cv2.GaussianBlur(np.clip(hair_warped * 1.4, 0.0, 1.0).astype(np.float32), (0, 0), sigmaX=3.0)
        return np.clip(tight * (1.0 - hair_prot) + a * hair_prot, 0.0, 1.0).astype(np.float32)
    return np.clip(tight, 0.0, 1.0).astype(np.float32)


def _fill_revealed_background(
    img_rgb: np.ndarray,
    orig_subj: np.ndarray,
    registry: ModelRegistry | None = None,
) -> tuple[np.ndarray, str]:
    """
    Phase 40: Hybrid AI Auto-Gen Background Plate Generator.
    1. If LaMa Neural Inpainting (`lama_inpaint`) is installed, runs Fast Fourier Convolution
       generative fill strictly outside the dilated subject occlusion mask (zero arm/sleeve ghosting!).
    2. Otherwise falls back to Structural OpenCV Telea Inpainting + local background micro-grain
       matching (preserving crisp railings/walls instead of blurry Gaussian smudges).
    Returns (bg_plate_f32, engine_label).
    """
    h, w = img_rgb.shape[:2]
    # Strictly occlude entire original subject + optical lens bloom rim around sunlit clothing
    k_dil = max(7, min(21, int(round(min(h, w) * 0.008)) | 1))
    k_elem = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_dil, k_dil))
    occ_bin = cv2.dilate((orig_subj >= 0.04).astype(np.uint8), k_elem)
    bg_valid = (1 - occ_bin).astype(np.float32)

    ys, xs = np.where(occ_bin > 0)
    if len(ys) < 16 or float(bg_valid.mean()) < 0.04:
        return img_rgb.copy(), "Bypass"

    # Padded ROI around the occluded subject so LaMa/Telea has rich surrounding background context
    pad = max(32, int(round(min(h, w) * 0.14)))
    y0 = max(0, int(ys.min()) - pad)
    y1 = min(h, int(ys.max()) + pad + 1)
    x0 = max(0, int(xs.min()) - pad)
    x1 = min(w, int(xs.max()) + pad + 1)

    roi_srgb = np.clip(img_rgb[y0:y1, x0:x1], 0.0, 1.0).astype(np.float32)
    roi_mask = occ_bin[y0:y1, x0:x1]

    inpainted_roi: np.ndarray | None = None
    engine_label = "Telea Structural Fill"

    # Path A: LaMa Neural Auto-Gen Fill (Fourier Convolutions -> crisp straight lines, text & bokeh!)
    if registry is not None and registry.is_installed("lama_inpaint"):
        try:
            sess = registry.get_session("lama_inpaint")
            if sess is not None:
                inpainted_roi = _inpaint_lama_roi(roi_srgb, roi_mask, sess)
                engine_label = "LaMa Neural Auto-Gen"
        except Exception:
            inpainted_roi = None

    # Path B: Structural Telea Inpainting + Background Micro-Grain Match Fallback
    if inpainted_roi is None:
        rh, rw = roi_srgb.shape[:2]
        # Downscale large ROIs to <= 768px for crisp, fast (<40ms) Telea propagation
        scale = min(1.0, 768.0 / float(max(rh, rw)))
        if scale < 0.98:
            sw, sh = max(16, int(round(rw * scale))), max(16, int(round(rh * scale)))
            small_u8 = np.clip(cv2.resize(roi_srgb, (sw, sh), interpolation=cv2.INTER_AREA) * 255.0, 0, 255).astype(np.uint8)
            small_m = (cv2.resize(roi_mask.astype(np.float32), (sw, sh), interpolation=cv2.INTER_NEAREST) > 0.5).astype(np.uint8) * 255
            inp_s = cv2.inpaint(small_u8, small_m, inpaintRadius=7, flags=cv2.INPAINT_TELEA).astype(np.float32) / 255.0
            inpainted_roi = cv2.resize(inp_s, (rw, rh), interpolation=cv2.INTER_CUBIC)
        else:
            u8 = np.clip(roi_srgb * 255.0, 0, 255).astype(np.uint8)
            inpainted_roi = cv2.inpaint(u8, roi_mask * 255, inpaintRadius=7, flags=cv2.INPAINT_TELEA).astype(np.float32) / 255.0

        # Match natural background micro-grain so filled strip never looks plastic-smooth vs real photo
        bg_ring = (cv2.dilate(roi_mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21))) > 0) & (roi_mask == 0)
        if int(bg_ring.sum()) > 64:
            luma_roi = 0.2126 * roi_srgb[..., 0] + 0.7152 * roi_srgb[..., 1] + 0.0722 * roi_srgb[..., 2]
            hp = luma_roi - cv2.GaussianBlur(luma_roi, (0, 0), sigmaX=1.5)
            grain_std = float(np.clip(np.std(hp[bg_ring]), 0.0, 0.025))
            if grain_std > 0.0015:
                rng = np.random.default_rng(101)
                g_noise = rng.normal(0.0, grain_std * 0.75, size=(rh, rw, 1)).astype(np.float32)
                inpainted_roi = np.clip(inpainted_roi + g_noise, 0.0, 1.0)

    filled = img_rgb.copy()
    filled[y0:y1, x0:x1] = np.clip(inpainted_roi, 0.0, 1.0)
    # Keep 100% untouched original background outside occ_bin with smooth 2px transition
    keep = cv2.GaussianBlur(bg_valid, (0, 0), sigmaX=1.8)[..., None]
    return (img_rgb * keep + filled * (1.0 - keep)).astype(np.float32, copy=False), engine_label


class BodyReshapeStage(PipelineStage):
    id = "body_reshape"
    version = "3.0"

    def __init__(self, registry: ModelRegistry | None = None) -> None:
        self.registry = registry
        self._bg_plate_cache: OrderedDict[tuple[str, int, int, str], tuple[np.ndarray, str]] = OrderedDict()
        self._cache_lock = threading.Lock()

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        br = getattr(recipe, "bodyReshape", None)
        if br is None or not br.enabled:
            return img_rgb
        if (
            br.slimWaist < 1e-4
            and br.slimArms < 1e-4
            and br.slimLegs < 1e-4
            and abs(br.headSize) < 1e-4
            and br.heightStretch < 1e-4
        ):
            return img_rgb

        h, w = img_rgb.shape[:2]
        subj = ctx.masks.get("subject")
        if subj is None or subj.shape[:2] != (h, w):
            # Fallback to soft center ellipse if subject mask unavailable
            yy_f, xx_f = np.mgrid[0:h, 0:w].astype(np.float32)
            subj = np.clip(
                1.0 - (((xx_f - w * 0.5) / max(1.0, w * 0.35)) ** 2 + ((yy_f - h * 0.55) / max(1.0, h * 0.45)) ** 2),
                0.0,
                1.0,
            )

        ys, xs = np.where(subj > 0.35)
        if len(ys) < 64:
            return img_rgb

        y_top = float(ys.min())
        y_bot = float(ys.max())
        x_left = float(xs.min())
        x_right = float(xs.max())
        body_h = max(32.0, y_bot - y_top)
        body_w = max(24.0, x_right - x_left)
        cx_body = float(np.mean(xs))

        # Anchor head/chin from YuNet face box if detected, else estimate from top of subject
        face_boxes = ctx.metadata.get("face_boxes") or []
        if face_boxes:
            fx, fy, fw, fh = max(face_boxes, key=lambda b: b[2] * b[3])
            head_cx = fx + fw * 0.5
            head_cy = fy + fh * 0.45
            head_r = max(fw, fh) * 0.95
            chin_y = fy + fh * 1.05
        else:
            head_cx = cx_body
            head_cy = y_top + body_h * 0.14
            head_r = min(body_w * 0.42, body_h * 0.18)
            chin_y = y_top + body_h * 0.24

        torso_h = max(32.0, y_bot - chin_y)

        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        dx_map = np.zeros((h, w), dtype=np.float32)
        dy_map = np.zeros((h, w), dtype=np.float32)

        # 1. Head Size (-0.5 shrink .. +0.5 enlarge) — Meitu-Balanced perceptual ceiling
        master = get_portrait_master_strength(recipe)
        if master <= 1e-4:
            return img_rgb
        if abs(br.headSize) > 1e-4:
            head_eff = meitu_signed_curve(float(br.headSize) * 2.0, 1.35, 0.15) * master
            _apply_radial_scale(dx_map, dy_map, head_cx, head_cy, head_r, head_eff)

        # Helper for smooth vertical-zone horizontal slimming toward body centerline
        def _apply_zone_slim(y_center: float, y_sigma: float, strength: float) -> None:
            eff_s = meitu_curve(strength, 1.35, 0.125) * master
            if eff_s < 1e-4 or y_sigma < 4.0:
                return
            vy = np.exp(-0.5 * ((yy - y_center) / y_sigma) ** 2)
            # Horizontal envelope peaking around subject edges, tapering to 0 at centerline and far outside
            rel_x = (xx - cx_body) / max(16.0, body_w * 0.55)
            hx = np.exp(-0.5 * (rel_x / 1.15) ** 2)
            # Inverse remap: to visually pull inward (slim), sample from further outward (+rel_x)
            dx_map[:] += (xx - cx_body) * eff_s * vy * hx

        # 2. Slim Arms / Shoulders (upper torso)
        _apply_zone_slim(chin_y + torso_h * 0.22, torso_h * 0.16, float(br.slimArms))

        # 3. Slim Waist (mid torso)
        _apply_zone_slim(chin_y + torso_h * 0.48, torso_h * 0.17, float(br.slimWaist))

        # 4. Slim Hips / Legs (lower body)
        _apply_zone_slim(chin_y + torso_h * 0.78, torso_h * 0.22, float(br.slimLegs))

        # 5. Height Stretch (gently elongates lower body below waist)
        eff_stretch = meitu_curve(float(br.heightStretch), 1.35, 0.065) * master
        if eff_stretch > 1e-4:
            waist_y = chin_y + torso_h * 0.45
            lower_w = np.clip((yy - waist_y) / max(16.0, torso_h * 0.55), 0.0, 1.0)
            # Inverse remap: sample slightly higher to elongate lower body downward
            dy_map -= (yy - waist_y) * eff_stretch * (lower_w * lower_w)

        # 6. Smooth, fold-free warp + 2-Layer Foreground/Background Straight-Line Protection!
        # Never gate dx_map by a sharp silhouette mask (that causes Jacobian < 0 folding / ghost edges!).
        # Instead, warp the foreground smoothly and composite over an un-warped, seamlessly filled background.
        map_x = (xx + dx_map).astype(np.float32)
        map_y = (yy + dy_map).astype(np.float32)
        fg_warped = cv2.remap(
            img_rgb,
            map_x,
            map_y,
            interpolation=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_REFLECT_101,
        )
        # Phase 38: Zero-Soften Warp — preserve bit-exact original pixels wherever displacement is negligible
        disp = np.hypot(dx_map, dy_map)
        warp_w = np.clip((disp - 0.02) / 0.23, 0.0, 1.0)[..., None]
        fg_warped = img_rgb * (1.0 - warp_w) + fg_warped * warp_w

        # Keep subject/backdrop masks synchronized with the reshaped body for downstream BackdropReplaceStage!
        orig_subj = _refine_alpha_guided(subj, img_rgb)
        for mkey in ("subject", "backdrop", "skin", "hair", "clothing"):
            m = ctx.masks.get(mkey)
            if m is not None and m.shape[:2] == (h, w):
                src_m = orig_subj if mkey == "subject" else m
                ctx.masks[mkey] = np.clip(
                    cv2.remap(src_m, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE),
                    0.0,
                    1.0,
                )

        subj_warped = ctx.masks.get("subject")
        if subj_warped is None or subj_warped.shape[:2] != (h, w):
            subj_warped = np.clip(
                cv2.remap(orig_subj, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE),
                0.0,
                1.0,
            )

        hair_warped = ctx.masks.get("hair")
        alpha_clean = _tighten_body_alpha(subj_warped, hair_warped)

        # Save exact warp state so 16-bit RAW highlight headroom (excess > 1.0) warps in 100% pixel lockstep!
        ctx.metadata["body_reshape_warp"] = (map_x, map_y, orig_subj, alpha_clean, warp_w)

        if br.protectBackground and float((orig_subj < 0.05).mean()) > 0.04:
            has_lama = bool(self.registry is not None and self.registry.is_installed("lama_inpaint"))
            engine_key = "lama" if has_lama else "telea"
            cache_key = (ctx.image_hash, h, w, engine_key) if ctx.image_hash else None
            cached_plate = None
            if cache_key is not None:
                with self._cache_lock:
                    hit = self._bg_plate_cache.get(cache_key)
                    if hit is not None:
                        self._bg_plate_cache.move_to_end(cache_key)
                        cached_plate = hit

            if cached_plate is not None:
                bg_clean, bg_engine = cached_plate
            else:
                bg_clean, bg_engine = _fill_revealed_background(img_rgb, orig_subj, registry=self.registry)
                if cache_key is not None:
                    with self._cache_lock:
                        self._bg_plate_cache[cache_key] = (bg_clean, bg_engine)
                        self._bg_plate_cache.move_to_end(cache_key)
                        while len(self._bg_plate_cache) > 8:
                            self._bg_plate_cache.popitem(last=False)

            ctx.metadata["body_bg_engine"] = bg_engine
            # Hair-safe tightened alpha matte of the reshaped subject over the auto-generated background plate
            alpha = alpha_clean[..., None]
            warped = fg_warped * alpha + bg_clean * (1.0 - alpha)
        else:
            warped = fg_warped

        if ctx.metadata.get("is_linear_raw"):
            return np.maximum(warped, 0.0).astype(np.float32, copy=False)
        return np.clip(warped, 0.0, 1.0).astype(np.float32, copy=False)


def apply_body_reshape_to_excess(
    excess: np.ndarray,
    ctx: PipelineContext,
    protect_background: bool = True,
) -> np.ndarray:
    """
    Phase 39: Apply the exact BodyReshapeStage warp & 2-layer background matte to 16-bit RAW
    highlight headroom (excess = max(lin - 1.0, 0.0)) so sunlit white clothing highlights move
    100% in lockstep with the slimmed body and NEVER leave a glowing outline on the background!
    """
    warp_state = ctx.metadata.get("body_reshape_warp")
    if warp_state is None:
        return excess
    map_x, map_y, orig_subj, subj_warped, warp_w = warp_state
    if excess.shape[:2] != map_x.shape[:2]:
        return excess

    fg_ex = cv2.remap(
        excess.astype(np.float32),
        map_x,
        map_y,
        interpolation=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REFLECT_101,
    )
    fg_ex = np.maximum(excess * (1.0 - warp_w) + fg_ex * warp_w, 0.0)

    if protect_background and float((orig_subj < 0.05).mean()) > 0.04:
        # Keep un-occluded sunlit background highlights 100% untouched, and strictly zero-out
        # excess in the newly revealed strip behind the slimmed sleeve (zero glowing halo!)
        bg_keep = np.clip((0.08 - orig_subj) / 0.08, 0.0, 1.0)[..., None]
        bg_ex = excess * bg_keep
        alpha = np.clip(subj_warped, 0.0, 1.0)[..., None]
        return np.maximum(fg_ex * alpha + bg_ex * (1.0 - alpha), 0.0).astype(np.float32, copy=False)
    return fg_ex.astype(np.float32, copy=False)
