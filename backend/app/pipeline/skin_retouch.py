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
from app.pipeline.meitu_balance import get_portrait_master_strength, meitu_curve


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

        master = get_portrait_master_strength(recipe)
        has_scene_tools = (
            rt.backdropClean > 1e-4
            or rt.backdropWhiten > 1e-4
            or rt.clothingDeWrinkle > 1e-4
            or rt.eyeglassGlare > 1e-4
            or rt.strayHairCleanup > 1e-4
        )
        if master <= 1e-4 and not has_scene_tools:
            return img_rgb

        # Meitu-Balanced Perceptual Response Curves (0-60% silky fine control, safe anatomical cap at 100%)
        eff_blemish = meitu_curve(rt.blemishRemoval, 1.35, 0.88) * master
        eff_smooth = meitu_curve(rt.skinSmooth, 1.35, 0.78) * master
        eff_even = meitu_curve(rt.evenSkinTone, 1.35, 0.65) * master
        eff_whiten = meitu_curve(getattr(rt, "skinWhiten", 0.0), 1.35, 1.0) * master
        eff_rosy = meitu_curve(getattr(rt, "skinRosy", 0.0), 1.35, 1.0) * master
        eff_dark_circle = meitu_curve(rt.darkCircleRemoval, 1.35, 0.78) * master
        eff_eye_bright = meitu_curve(rt.eyeBrighten, 1.35, 0.80) * master
        eff_teeth = meitu_curve(rt.teethWhiten, 1.35, 0.85) * master

        out = img_rgb.astype(np.float32, copy=True)
        h, w = out.shape[:2]
        skin_mask = ctx.masks.get("skin")

        if skin_mask is not None and float(skin_mask.max()) > 1e-3:
            mask_3 = np.clip(skin_mask, 0.0, 1.0)[..., None]

            # 1. Multi-Scale DoG Blemish Removal v2 (removes isolated acne/spots without blurring eyelashes/pores)
            if eff_blemish > 1e-4:
                dim_ref = float(min(h, w))
                sig_s = max(1.4, min(2.8, dim_ref * 0.0022))
                sig_l = max(4.8, min(11.0, dim_ref * 0.0085))
                blur_s = cv2.GaussianBlur(out, (0, 0), sigmaX=sig_s)
                blur_l = cv2.GaussianBlur(out, (0, 0), sigmaX=sig_l)

                # Spots/acne are locally darker in luma or redder than surrounding clean skin (blur_l)
                luma_s = 0.2126 * blur_s[..., 0] + 0.7152 * blur_s[..., 1] + 0.0722 * blur_s[..., 2]
                luma_l = 0.2126 * blur_l[..., 0] + 0.7152 * blur_l[..., 1] + 0.0722 * blur_l[..., 2]
                dark_outlier = np.maximum(luma_l - luma_s, 0.0)
                red_diff = np.maximum((blur_s[..., 0] - blur_s[..., 1]) - (blur_l[..., 0] - blur_l[..., 1]), 0.0)
                spot_score = dark_outlier * 1.15 + red_diff * 1.45

                # Edge-magnitude guard protects high-contrast structural boundaries (eyelashes, lip edges, nostrils)
                gx = cv2.Sobel(luma_l, cv2.CV_32F, 1, 0, ksize=3)
                gy = cv2.Sobel(luma_l, cv2.CV_32F, 0, 1, ksize=3)
                grad = np.hypot(gx, gy)
                edge_guard = 1.0 - np.clip((grad - 0.08) / 0.14, 0.0, 1.0)

                # Exclude facial features explicitly
                feat_guard = np.clip(skin_mask, 0.0, 1.0).astype(np.float32)
                for feat_key in ("eyes", "lips", "brows", "teeth"):
                    fm = ctx.masks.get(feat_key)
                    if fm is not None and fm.shape[:2] == (h, w):
                        feat_guard = feat_guard * (1.0 - np.clip(fm, 0.0, 1.0))

                spot_mask = np.clip((spot_score - 0.022) * 14.0, 0.0, 1.0) * edge_guard * feat_guard
                spot_mask = cv2.GaussianBlur(spot_mask, (0, 0), sigmaX=max(1.2, sig_s * 0.7))
                spot_alpha = np.clip(spot_mask * eff_blemish, 0.0, 0.92)[..., None]
                # Preserve fine high-frequency micro-texture while replacing the spot's base tone
                micro_tex = out - blur_s
                healed = np.clip(blur_l + micro_tex * 0.45, 0.0, 1.0)
                out = out * (1.0 - spot_alpha) + healed * spot_alpha

            # 2. Meitu Natural Glow Guided-Filter Frequency Separation + Lab Even Skin Tone
            if eff_smooth > 1e-4 or eff_even > 1e-4:
                rad = max(3, int(round(min(h, w) * 0.0075 * (0.55 + eff_smooth * 0.75))))
                rad = min(rad, 22)
                # Edge-preserving low-frequency base in pure Float32 (zero 8-bit banding, zero hair/jawline halo)
                eps_base = 0.0014 + 0.011 * max(eff_smooth, eff_even * 0.8)
                low_freq = guided_filter_rgb(out, radius=rad, eps=eps_base)
                high_freq = out - low_freq

                # Second wider edge-preserving pass smooths low-frequency blotchiness while respecting contours
                smooth_low = guided_filter_rgb(
                    low_freq,
                    radius=max(4, int(round(rad * 1.3))),
                    eps=eps_base * 1.45,
                )

                # Even Skin Tone: smooth chromatic blotchiness/redness in CIE Lab a/b channels only
                if eff_even > 1e-4:
                    lab_cur = cv2.cvtColor(np.clip(smooth_low, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
                    chroma_sigma = max(4.0, min(h, w) * 0.015)
                    a_even = cv2.GaussianBlur(lab_cur[..., 1], (0, 0), sigmaX=chroma_sigma)
                    b_even = cv2.GaussianBlur(lab_cur[..., 2], (0, 0), sigmaX=chroma_sigma)
                    ev = float(np.clip(eff_even * 0.55, 0.0, 0.55))
                    lab_cur[..., 1] = lab_cur[..., 1] * (1.0 - ev) + a_even * ev
                    lab_cur[..., 2] = lab_cur[..., 2] * (1.0 - ev) + b_even * ev
                    smooth_low = np.clip(cv2.cvtColor(lab_cur, cv2.COLOR_LAB2RGB), 0.0, 1.0).astype(np.float32)

                # Meitu Natural Glow pore preservation: floor 0.46 prevents waxy/plastic skin even at high smooth
                tex_keep = 0.46 + 0.54 * float(np.clip(rt.texturePreserve, 0.0, 1.0))
                recombined = np.clip(smooth_low + high_freq * tex_keep, 0.0, 1.0)
                blend = mask_3 * min(0.78, max(eff_smooth, eff_even * 0.80))
                out = out * (1.0 - blend) + recombined * blend

            # 2B. Meitu Translucent Skin Whiten & Natural Rosy Glow (CIE Lab, highlight- & feature-protected)
            if eff_whiten > 1e-4 or eff_rosy > 1e-4:
                tone_m = np.clip(skin_mask, 0.0, 1.0).astype(np.float32)
                for feat_key in ("eyes", "lips", "brows", "teeth"):
                    fm = ctx.masks.get(feat_key)
                    if fm is not None and fm.shape[:2] == (h, w):
                        tone_m = tone_m * (1.0 - np.clip(fm, 0.0, 1.0))
                if float(tone_m.max()) > 1e-3:
                    lab = cv2.cvtColor(np.clip(out, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
                    l_norm = np.clip(lab[..., 0] / 100.0, 0.0, 1.0)
                    # Smooth highlight & deep-shadow guards so highlights never clip & shadows never turn chalky
                    hi_t = np.clip((l_norm - 0.76) / 0.20, 0.0, 1.0)
                    hi_guard = 1.0 - hi_t * hi_t * (3.0 - 2.0 * hi_t)
                    lo_t = np.clip((l_norm - 0.08) / 0.14, 0.0, 1.0)
                    lo_guard = lo_t * lo_t * (3.0 - 2.0 * lo_t)
                    mid_guard = hi_guard * lo_guard * tone_m

                    if eff_whiten > 1e-4:
                        lab[..., 0] = np.clip(lab[..., 0] + (eff_whiten * 9.5) * mid_guard, 0.0, 100.0)
                        # Gently neutralize sallow yellow cast for luminous translucent skin
                        lab[..., 2] = lab[..., 2] - (eff_whiten * 3.2) * mid_guard
                    if eff_rosy > 1e-4:
                        # Subtle peach-pink vitality in CIE Lab a* + soft luminosity kiss
                        lab[..., 1] = lab[..., 1] + (eff_rosy * 3.6) * mid_guard
                        lab[..., 0] = np.clip(lab[..., 0] + (eff_rosy * 1.4) * mid_guard, 0.0, 100.0)

                    toned_rgb = np.clip(cv2.cvtColor(lab, cv2.COLOR_LAB2RGB), 0.0, 1.0).astype(np.float32)
                    # Bit-exact mask blend so background, eyes, lips & clothing suffer zero Lab roundtrip drift
                    active_m = (tone_m > 1e-4).astype(np.float32)[..., None]
                    out = out * (1.0 - active_m) + toned_rgb * active_m

            # 3. Dark-Circle / Under-Eye Reduction (softened to preserve natural lower-eyelid anatomy)
            under_eye = ctx.masks.get("under_eye")
            if eff_dark_circle > 1e-4 and under_eye is not None and float(under_eye.max()) > 1e-3:
                um = np.clip(under_eye, 0.0, 1.0)[..., None] * eff_dark_circle * 0.50
                sigma_u = max(4.0, min(h, w) * 0.014)
                soft_ref = cv2.GaussianBlur(out, (0, 0), sigmaX=sigma_u)
                lifted = np.maximum(out, soft_ref * 1.045)
                lifted = np.clip(lifted * np.array([1.022, 1.010, 0.992], dtype=np.float32) + 0.006, 0.0, 1.0)
                out = out * (1.0 - um) + lifted * um

        # 4. Eye Brightening (crisp iris/sclera clarity without glowing washout)
        eyes_mask = ctx.masks.get("eyes")
        if eff_eye_bright > 1e-4 and eyes_mask is not None and float(eyes_mask.max()) > 1e-3:
            em = np.clip(eyes_mask, 0.0, 1.0)[..., None] * eff_eye_bright
            brightened = np.clip(out * 1.10 + 0.012, 0.0, 1.0)
            out = out * (1.0 - em) + brightened * em

        # 5. Teeth Whitening (CIE Lab yellow b* neutralization + highlight-safe L* lift)
        teeth_mask = ctx.masks.get("teeth")
        if eff_teeth > 1e-4 and teeth_mask is not None and float(teeth_mask.max()) > 1e-3:
            tm = np.clip(teeth_mask, 0.0, 1.0).astype(np.float32) * eff_teeth
            lab_t = cv2.cvtColor(np.clip(out, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
            # Only neutralize warm yellow cast (b* > 2) so teeth become clean ivory-white, never blue-gray
            yellow_w = np.clip((lab_t[..., 2] - 2.0) / 14.0, 0.0, 1.0)
            lab_t[..., 2] = lab_t[..., 2] - (tm * 7.5 * yellow_w)
            l_hi = np.clip((lab_t[..., 0] / 100.0 - 0.80) / 0.18, 0.0, 1.0)
            l_guard = 1.0 - l_hi * l_hi * (3.0 - 2.0 * l_hi)
            lab_t[..., 0] = np.clip(lab_t[..., 0] + tm * 5.2 * l_guard, 0.0, 100.0)
            teeth_rgb = np.clip(cv2.cvtColor(lab_t, cv2.COLOR_LAB2RGB), 0.0, 1.0).astype(np.float32)
            active_t = (tm > 1e-4).astype(np.float32)[..., None]
            out = out * (1.0 - active_t) + teeth_rgb * active_t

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
