"""Kumoo-Style Pro Portrait AI Retouch Stage:
- Frequency Separation Skin Smoothing (pore-preserving)
- Targeted Blemish Removal
- Dark-Circle / Under-Eye Reduction
- Eye Brightening & Teeth Whitening
- Studio Backdrop Cleaner (Uniformity smooth + Whiten)
- Visual AI Mask Overlay helper
"""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.face_parse import guided_filter_rgb


def render_mask_overlay(img_rgb: np.ndarray, masks: dict[str, np.ndarray]) -> np.ndarray:
    """Blend translucent diagnostic tints over skin (coral), under-eye (amber), and backdrop (cyan)."""
    out = img_rgb.astype(np.float32, copy=True)

    bg = masks.get("backdrop")
    if bg is not None and float(bg.max()) > 1e-3:
        m = np.clip(bg, 0.0, 1.0)[..., None] * 0.28
        cyan = np.array([0.08, 0.72, 0.92], dtype=np.float32)
        out = out * (1.0 - m) + cyan * m

    clothing = masks.get("clothing")
    if clothing is not None and float(clothing.max()) > 1e-3:
        m = np.clip(clothing, 0.0, 1.0)[..., None] * 0.26
        violet = np.array([0.65, 0.36, 0.95], dtype=np.float32)
        out = out * (1.0 - m) + violet * m

    skin = masks.get("skin")
    if skin is not None and float(skin.max()) > 1e-3:
        m = np.clip(skin, 0.0, 1.0)[..., None] * 0.32
        coral = np.array([0.96, 0.32, 0.36], dtype=np.float32)
        out = out * (1.0 - m) + coral * m

    under = masks.get("under_eye")
    if under is not None and float(under.max()) > 1e-3:
        m = np.clip(under, 0.0, 1.0)[..., None] * 0.45
        amber = np.array([0.98, 0.75, 0.14], dtype=np.float32)
        out = out * (1.0 - m) + amber * m

    return np.clip(out, 0.0, 1.0)


class SkinRetouchStage(PipelineStage):
    id = "skin_retouch"
    version = "2.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        rt = recipe.retouch
        if not rt.enabled:
            return img_rgb

        out = img_rgb.astype(np.float32, copy=True)
        h, w = out.shape[:2]
        skin_mask = ctx.masks.get("skin")

        if skin_mask is not None and float(skin_mask.max()) > 1e-3:
            mask_3 = np.clip(skin_mask, 0.0, 1.0)[..., None]

            # 1. Targeted Blemish Removal (median outlier healing inside skin mask)
            if rt.blemishRemoval > 1e-4:
                ksize = max(3, int(round(min(h, w) * 0.008)) | 1)
                ksize = min(ksize, 15)
                u8 = np.clip(out * 255.0, 0, 255).astype(np.uint8)
                med = cv2.medianBlur(u8, ksize).astype(np.float32) / 255.0
                diff = np.abs(out - med).mean(axis=-1, keepdims=True)
                spot_mask = np.clip((diff - 0.025) * 14.0, 0.0, 1.0) * mask_3 * rt.blemishRemoval
                out = out * (1.0 - spot_mask) + med * spot_mask

            # 2. Phase 87 Float32 Edge-Preserving Guided-Filter Frequency Separation + Lab Even Skin Tone
            if rt.skinSmooth > 1e-4 or rt.evenSkinTone > 1e-4:
                rad = max(3, int(round(min(h, w) * 0.008 * (0.6 + rt.skinSmooth * 0.8))))
                rad = min(rad, 24)
                # Edge-preserving low-frequency base in pure Float32 (zero 8-bit banding, zero hair/jawline halo)
                eps_base = 0.0018 + 0.014 * max(rt.skinSmooth, rt.evenSkinTone * 0.8)
                low_freq = guided_filter_rgb(out, radius=rad, eps=eps_base)
                high_freq = out - low_freq

                # Second wider edge-preserving pass smooths low-frequency blotchiness while respecting contours
                smooth_low = guided_filter_rgb(
                    low_freq,
                    radius=max(4, int(round(rad * 1.35))),
                    eps=eps_base * 1.6,
                )

                # Even Skin Tone: smooth chromatic blotchiness/redness in CIE Lab a/b channels only
                if rt.evenSkinTone > 1e-4:
                    lab_cur = cv2.cvtColor(np.clip(smooth_low, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
                    chroma_sigma = max(4.0, min(h, w) * 0.015)
                    a_even = cv2.GaussianBlur(lab_cur[..., 1], (0, 0), sigmaX=chroma_sigma)
                    b_even = cv2.GaussianBlur(lab_cur[..., 2], (0, 0), sigmaX=chroma_sigma)
                    ev = float(np.clip(rt.evenSkinTone * 0.65, 0.0, 0.65))
                    lab_cur[..., 1] = lab_cur[..., 1] * (1.0 - ev) + a_even * ev
                    lab_cur[..., 2] = lab_cur[..., 2] * (1.0 - ev) + b_even * ev
                    smooth_low = np.clip(cv2.cvtColor(lab_cur, cv2.COLOR_LAB2RGB), 0.0, 1.0).astype(np.float32)

                tex_keep = 0.30 + 0.70 * rt.texturePreserve
                recombined = np.clip(smooth_low + high_freq * tex_keep, 0.0, 1.0)
                blend = mask_3 * max(rt.skinSmooth, rt.evenSkinTone * 0.85)
                out = out * (1.0 - blend) + recombined * blend

            # 3. Dark-Circle / Under-Eye Reduction
            under_eye = ctx.masks.get("under_eye")
            if rt.darkCircleRemoval > 1e-4 and under_eye is not None and float(under_eye.max()) > 1e-3:
                um = np.clip(under_eye, 0.0, 1.0)[..., None] * rt.darkCircleRemoval * 0.65
                # Smooth surrounding cheek tone to lift dark shadows & neutralize cool/purple under-eye cast
                sigma_u = max(4.0, min(h, w) * 0.014)
                soft_ref = cv2.GaussianBlur(out, (0, 0), sigmaX=sigma_u)
                # Gently lift shadowed regions toward local surrounding skin + subtle warm neutralize
                lifted = np.maximum(out, soft_ref * 1.06)
                lifted = np.clip(lifted * np.array([1.03, 1.015, 0.99], dtype=np.float32) + 0.015, 0.0, 1.0)
                out = out * (1.0 - um) + lifted * um

        # 4. Eye Brightening
        eyes_mask = ctx.masks.get("eyes")
        if rt.eyeBrighten > 1e-4 and eyes_mask is not None and float(eyes_mask.max()) > 1e-3:
            em = np.clip(eyes_mask, 0.0, 1.0)[..., None] * rt.eyeBrighten
            brightened = np.clip(out * 1.18 + 0.03, 0.0, 1.0)
            out = out * (1.0 - em) + brightened * em

        # 5. Teeth Whitening
        teeth_mask = ctx.masks.get("teeth")
        if rt.teethWhiten > 1e-4 and teeth_mask is not None and float(teeth_mask.max()) > 1e-3:
            tm = np.clip(teeth_mask, 0.0, 1.0)[..., None] * rt.teethWhiten
            luma = (0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2])[..., None]
            whitened = np.clip((out * 0.55 + luma * 0.45) * 1.10 + 0.02, 0.0, 1.0)
            out = out * (1.0 - tm) + whitened * tm

        # 6. Studio Backdrop Cleaner (Uniformity smooth + Whiten strictly in backdrop mask)
        bg_mask = ctx.masks.get("backdrop")
        if bg_mask is not None and (rt.backdropClean > 1e-4 or rt.backdropWhiten > 1e-4):
            bm = np.clip(bg_mask, 0.0, 1.0)
            if float(bm.max()) > 1e-3:
                # Slightly erode & feather high-confidence backdrop so fine hair edges stay untouched
                bm_clean = np.clip((bm - 0.15) / 0.85, 0.0, 1.0)[..., None]
                bg_work = out

                if rt.backdropClean > 1e-4:
                    # Large-radius smooth flattens stains, scuffs, paper wrinkles & uneven vignette
                    sigma_bg = max(12.0, min(h, w) * 0.035)
                    # Normalized convolution inside backdrop mask to avoid subject color bleeding into backdrop
                    num = cv2.GaussianBlur(out * bm_clean, (0, 0), sigmaX=sigma_bg)
                    den = np.maximum(cv2.GaussianBlur(bm_clean[..., 0], (0, 0), sigmaX=sigma_bg), 1e-4)[..., None]
                    uniform_bg = np.clip(num / den, 0.0, 1.0)
                    # Pull slightly toward overall backdrop median for studio-even tone
                    bg_pixels = out[bm > 0.7]
                    if len(bg_pixels) > 32:
                        med_bg = np.median(bg_pixels, axis=0).astype(np.float32)
                        uniform_bg = uniform_bg * 0.65 + med_bg * 0.35
                    bg_work = bg_work * (1.0 - rt.backdropClean) + uniform_bg * rt.backdropClean

                if rt.backdropWhiten > 1e-4:
                    # Smoothly lift backdrop toward clean neutral studio white
                    luma_bg = (0.2126 * bg_work[..., 0] + 0.7152 * bg_work[..., 1] + 0.0722 * bg_work[..., 2])[..., None]
                    neutralized = bg_work * (1.0 - 0.55 * rt.backdropWhiten) + luma_bg * (0.55 * rt.backdropWhiten)
                    whitened_bg = np.clip(neutralized + (1.0 - neutralized) * (rt.backdropWhiten * 0.65), 0.0, 1.0)
                    bg_work = whitened_bg

                out = out * (1.0 - bm_clean) + bg_work * bm_clean

        # 7. Clothing De-Wrinkle (Edge-Preserving Multi-Scale Frequency Ironing)
        # Smooths mid-frequency shirt/dress wrinkles while preserving buttons, embroidered logos & fabric weave
        cloth_mask = ctx.masks.get("clothing")
        if rt.clothingDeWrinkle > 1e-4 and cloth_mask is not None and float(cloth_mask.max()) > 1e-3:
            cm = np.clip(cloth_mask, 0.0, 1.0)
            gray = 0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]
            gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
            grad = np.sqrt(gx * gx + gy * gy)
            # Strong edges (buttons, embroidered name/logos, collar seams) are protected
            edge_protect = np.clip((grad - 0.14) / 0.18, 0.0, 1.0)
            edge_protect = cv2.GaussianBlur(edge_protect, (0, 0), sigmaX=1.8)

            sigma_mid = max(4.0, min(h, w) * 0.012 * (0.6 + rt.clothingDeWrinkle))
            low_cloth = cv2.GaussianBlur(out, (0, 0), sigmaX=sigma_mid)
            fine_weave = out - cv2.GaussianBlur(out, (0, 0), sigmaX=1.4)

            u8_cloth = np.clip(low_cloth * 255.0, 0, 255).astype(np.uint8)
            ironed_low = (
                cv2.bilateralFilter(
                    u8_cloth,
                    d=9,
                    sigmaColor=30 + 60 * rt.clothingDeWrinkle,
                    sigmaSpace=12 + 20 * rt.clothingDeWrinkle,
                ).astype(np.float32)
                / 255.0
            )
            ironed = np.clip(ironed_low + fine_weave * 0.65, 0.0, 1.0)
            blend = (cm * (1.0 - edge_protect) * rt.clothingDeWrinkle)[..., None]
            out = out * (1.0 - blend) + ironed * blend

        # 8. AI Eyeglass Glare Removal (Targeted specular highlight inpainting inside dilated eye region)
        glare_amt = float(getattr(rt, "eyeglassGlare", 0.0) or 0.0)
        if glare_amt > 1e-4 and eyes_mask is not None and float(eyes_mask.max()) > 1e-3:
            k_g = max(5, int(min(h, w) * 0.028) | 1)
            k_g = min(k_g, 35)
            eye_zone = cv2.dilate((eyes_mask > 0.25).astype(np.float32), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_g, k_g)))
            luma_g = 0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]
            max_g = np.max(out, axis=-1)
            min_g = np.min(out, axis=-1)
            sat_g = (max_g - min_g) / np.maximum(max_g, 1e-4)
            glare_bin = ((eye_zone > 0.5) & (luma_g > 0.76) & (sat_g < 0.28)).astype(np.uint8) * 255
            if int(glare_bin.max()) > 0:
                glare_bin = cv2.dilate(glare_bin, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
                u8_in = np.clip(out * 255.0, 0, 255).astype(np.uint8)
                inpainted = cv2.inpaint(u8_in, glare_bin, inpaintRadius=5, flags=cv2.INPAINT_TELEA).astype(np.float32) / 255.0
                g_w = (cv2.GaussianBlur(glare_bin.astype(np.float32) / 255.0, (0, 0), sigmaX=1.5) * glare_amt)[..., None]
                out = out * (1.0 - g_w) + inpainted * g_w

        # 9. AI Stray Hair Cleanup (Smooths isolated wispy strands in the outer backdrop halo around head/hair)
        stray_amt = float(getattr(rt, "strayHairCleanup", 0.0) or 0.0)
        if stray_amt > 1e-4 and bg_mask is not None and float(bg_mask.max()) > 1e-3:
            subj_m = 1.0 - np.clip(bg_mask, 0.0, 1.0)
            k_sh = max(7, int(min(h, w) * 0.025) | 1)
            k_sh = min(k_sh, 31)
            outer_ring = cv2.dilate((subj_m > 0.45).astype(np.float32), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sh, k_sh)))
            halo_bg = np.clip(outer_ring * np.clip((bg_mask - 0.50) / 0.50, 0.0, 1.0), 0.0, 1.0)
            if float(halo_bg.max()) > 1e-3:
                u8_bg = np.clip(out * 255.0, 0, 255).astype(np.uint8)
                med = cv2.medianBlur(u8_bg, 9).astype(np.float32) / 255.0
                # Target pixels noticeably darker than local clean backdrop (stray hair wisps)
                diff = np.linalg.norm(med - out, axis=-1)
                wisp_mask = np.clip((diff - 0.04) / 0.14, 0.0, 1.0) * halo_bg * stray_amt
                out = out * (1.0 - wisp_mask[..., None]) + med * wisp_mask[..., None]

        return np.clip(out, 0.0, 1.0)
