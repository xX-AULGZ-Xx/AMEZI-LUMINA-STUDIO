"""Phase 22B: AI Virtual Makeup Stage (Lipstick + Gloss, Blush, Eyeshadow, Eyebrow, 3D Contour/Highlight)."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage


def _hex_to_rgb01(hex_color: str, fallback: tuple[float, float, float]) -> np.ndarray:
    s = (hex_color or "").strip().lstrip("#")
    if len(s) == 6:
        try:
            r = int(s[0:2], 16) / 255.0
            g = int(s[2:4], 16) / 255.0
            b = int(s[4:6], 16) / 255.0
            return np.array([r, g, b], dtype=np.float32)
        except ValueError:
            pass
    return np.array(fallback, dtype=np.float32)


def _soft_light_blend(base: np.ndarray, color: np.ndarray) -> np.ndarray:
    """Photographic soft-light blend preserving skin/lip micro-texture."""
    return (1.0 - 2.0 * color) * (base * base) + 2.0 * color * base


class MakeupStage(PipelineStage):
    """
    Evoto / Kumoo-style AI Virtual Makeup built on BiSeNet 19-class masks (lips, brows, eyes, skin).
    Preserves natural skin pores, lip creases, and eyelashes via perceptual soft-light & multiply blending.
    """

    id = "makeup"
    version = "1.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        mk = getattr(recipe, "makeup", None)
        if mk is None or not mk.enabled:
            return img_rgb

        if (
            mk.lipAmount < 1e-4
            and mk.lipGloss < 1e-4
            and mk.blushAmount < 1e-4
            and mk.eyeshadowAmount < 1e-4
            and mk.eyebrowAmount < 1e-4
            and mk.contourAmount < 1e-4
        ):
            return img_rgb

        h, w = img_rgb.shape[:2]
        out = img_rgb.astype(np.float32, copy=True)

        skin = ctx.masks.get("skin")
        if skin is None or skin.shape[:2] != (h, w):
            skin = np.zeros((h, w), dtype=np.float32)
        eyes = ctx.masks.get("eyes")
        if eyes is None or eyes.shape[:2] != (h, w):
            eyes = np.zeros((h, w), dtype=np.float32)
        lips = ctx.masks.get("lips")
        if lips is None or lips.shape[:2] != (h, w):
            lips = np.zeros((h, w), dtype=np.float32)
        brows = ctx.masks.get("brows")
        if brows is None or brows.shape[:2] != (h, w):
            brows = np.zeros((h, w), dtype=np.float32)

        # Locate face bounding anchor from skin mask for geometric cheek/contour placement
        sy, sx = np.where(skin > 0.35)
        has_skin = len(sy) > 32
        if has_skin:
            fy0, fy1 = int(sy.min()), int(sy.max())
            fx0, fx1 = int(sx.min()), int(sx.max())
            fw = max(16.0, float(fx1 - fx0))
            fh = max(16.0, float(fy1 - fy0))
            fcx = (fx0 + fx1) * 0.5
            fcy = (fy0 + fy1) * 0.5
        else:
            fy0, fy1, fx0, fx1 = 0, h, 0, w
            fw, fh, fcx, fcy = float(w), float(h), w * 0.5, h * 0.5

        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)

        # 1. Eyeshadow (upper eyelid band derived directly above eyes mask)
        if mk.eyeshadowAmount > 1e-4 and float(eyes.max()) > 0.15:
            ey, ex = np.where(eyes > 0.35)
            eye_h = max(4, int(ey.max() - ey.min())) if len(ey) > 0 else 8
            shift_up = max(2, int(round(eye_h * 0.60)))
            shifted = np.zeros_like(eyes)
            if shift_up < h:
                shifted[: h - shift_up, :] = eyes[shift_up:, :]
            k = min(21, max(3, int(round(eye_h * 0.9)) | 1))
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
            lid = cv2.dilate(shifted, kernel)
            lid = np.clip(lid * (1.0 - eyes) * (1.0 - brows), 0.0, 1.0)
            lid = cv2.GaussianBlur(lid, (0, 0), sigmaX=max(2.0, eye_h * 0.45))
            es_col = _hex_to_rgb01(mk.eyeshadowColor, (0.54, 0.35, 0.27))
            blended = out * (0.45 + 0.55 * es_col[None, None, :]) * 0.6 + _soft_light_blend(out, es_col[None, None, :]) * 0.4
            alpha = np.clip(lid * float(mk.eyeshadowAmount) * 0.72, 0.0, 0.78)[..., None]
            out = out * (1.0 - alpha) + blended * alpha

        # 2. Eyebrow Definition (natural darkening & micro-contrast inside brows mask)
        if mk.eyebrowAmount > 1e-4 and float(brows.max()) > 0.15:
            b_alpha = np.clip(brows * float(mk.eyebrowAmount) * 0.50, 0.0, 0.55)[..., None]
            darkened = np.clip(out * 0.62, 0.0, 1.0)
            out = out * (1.0 - b_alpha) + darkened * b_alpha

        # 3. Blush (feathered cheekbone ovals masked strictly inside skin)
        if mk.blushAmount > 1e-4 and has_skin:
            cheek_y = fy0 + fh * 0.54
            left_x = fcx - fw * 0.27
            right_x = fcx + fw * 0.27
            rx = max(8.0, fw * 0.16)
            ry = max(6.0, fh * 0.11)
            g_l = np.exp(-0.5 * (((xx - left_x) / rx) ** 2 + ((yy - cheek_y) / ry) ** 2))
            g_r = np.exp(-0.5 * (((xx - right_x) / rx) ** 2 + ((yy - cheek_y) / ry) ** 2))
            cheek_mask = np.clip(np.maximum(g_l, g_r) * skin * (1.0 - eyes) * (1.0 - lips), 0.0, 1.0)
            bl_col = _hex_to_rgb01(mk.blushColor, (0.91, 0.48, 0.48))
            blended = _soft_light_blend(out, bl_col[None, None, :]) * 0.55 + (out * (0.55 + 0.45 * bl_col[None, None, :])) * 0.45
            alpha = np.clip(cheek_mask * float(mk.blushAmount) * 0.58, 0.0, 0.62)[..., None]
            out = out * (1.0 - alpha) + blended * alpha

        # 4. 3D Contour & Highlight (nose bridge highlight + cheekbone/jawline sculpting)
        if mk.contourAmount > 1e-4 and has_skin:
            c_str = float(mk.contourAmount)
            # Highlight: nose bridge + forehead center + upper cheek
            nose_hl = np.exp(-0.5 * (((xx - fcx) / max(4.0, fw * 0.055)) ** 2 + ((yy - (fy0 + fh * 0.46)) / max(8.0, fh * 0.16)) ** 2))
            hl_mask = np.clip(nose_hl * skin * (1.0 - eyes) * (1.0 - lips), 0.0, 1.0)[..., None]
            out = np.clip(out + hl_mask * (c_str * 0.14) * (1.0 - out), 0.0, 1.0)

            # Contour shadow: outer cheek hollows & jawline edges
            sh_l = np.exp(-0.5 * (((xx - (fcx - fw * 0.36)) / max(6.0, fw * 0.12)) ** 2 + ((yy - (fy0 + fh * 0.62)) / max(8.0, fh * 0.16)) ** 2))
            sh_r = np.exp(-0.5 * (((xx - (fcx + fw * 0.36)) / max(6.0, fw * 0.12)) ** 2 + ((yy - (fy0 + fh * 0.62)) / max(8.0, fh * 0.16)) ** 2))
            sh_mask = np.clip(np.maximum(sh_l, sh_r) * skin * (1.0 - lips), 0.0, 1.0)[..., None]
            out = np.clip(out * (1.0 - sh_mask * (c_str * 0.22)), 0.0, 1.0)

        # 5. Lipstick & Lip Gloss (luminance-preserving tint + specular ridge sheen)
        if (mk.lipAmount > 1e-4 or mk.lipGloss > 1e-4) and float(lips.max()) > 0.15:
            lip_m = np.clip(lips, 0.0, 1.0)[..., None]
            if mk.lipAmount > 1e-4:
                lip_col = _hex_to_rgb01(mk.lipColor, (0.78, 0.29, 0.36))
                # Preserve natural lip shading by scaling target color by local lip luminance ratio
                lum = 0.2126 * out[..., 0:1] + 0.7152 * out[..., 1:2] + 0.0722 * out[..., 2:3]
                target_lum = float(0.2126 * lip_col[0] + 0.7152 * lip_col[1] + 0.0722 * lip_col[2])
                shade_ratio = np.clip(lum / max(0.18, target_lum + 0.18), 0.35, 1.45)
                tinted = np.clip(lip_col[None, None, :] * shade_ratio, 0.0, 1.0)
                alpha = lip_m * (float(mk.lipAmount) * 0.80)
                out = out * (1.0 - alpha) + tinted * alpha

            if mk.lipGloss > 1e-4:
                # Specular gloss highlight concentrated on the brightest 35% of lip pixels
                lum_now = 0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]
                lip_vals = lum_now[lips > 0.35]
                if lip_vals.size > 8:
                    thresh = float(np.percentile(lip_vals, 68))
                    spec = np.clip((lum_now - thresh) / max(0.08, 1.0 - thresh), 0.0, 1.0) ** 1.6
                    spec = cv2.GaussianBlur(spec, (0, 0), sigmaX=1.2)
                    gloss_add = (spec * lips * float(mk.lipGloss) * 0.55)[..., None]
                    out = np.clip(out + gloss_add, 0.0, 1.0)

        return np.clip(out, 0.0, 1.0).astype(np.float32)
