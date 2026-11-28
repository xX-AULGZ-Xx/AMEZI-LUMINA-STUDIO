"""AI Studio Backdrop Replacement Stage: Solid Color, Radial Spotlight Gradient, or Custom Image + Hair Spill Suppression."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.body_reshape import _refine_alpha_guided


def _hex_to_rgb01(hex_str: str, fallback: tuple[float, float, float] = (0.85, 0.86, 0.89)) -> np.ndarray:
    s = (hex_str or "").strip().lstrip("#")
    if len(s) == 3:
        s = "".join(c * 2 for c in s)
    if len(s) != 6:
        return np.array(fallback, dtype=np.float32)
    try:
        r = int(s[0:2], 16) / 255.0
        g = int(s[2:4], 16) / 255.0
        b = int(s[4:6], 16) / 255.0
        return np.array([r, g, b], dtype=np.float32)
    except ValueError:
        return np.array(fallback, dtype=np.float32)


def _load_backdrop_image(path_str: str, target_w: int, target_h: int) -> np.ndarray | None:
    p = Path(path_str)
    if not p.exists():
        return None
    try:
        with Image.open(p) as im:
            rgb = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
        sh, sw = rgb.shape[:2]
        # Aspect-fill center crop so backdrop never stretches
        scale = max(target_w / max(1, sw), target_h / max(1, sh))
        nw = max(target_w, int(round(sw * scale)))
        nh = max(target_h, int(round(sh * scale)))
        resized = cv2.resize(rgb, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC)
        x0 = max(0, (nw - target_w) // 2)
        y0 = max(0, (nh - target_h) // 2)
        return resized[y0 : y0 + target_h, x0 : x0 + target_w].copy()
    except Exception:
        return None


class BackdropReplaceStage(PipelineStage):
    id = "backdrop_replace"
    version = "2.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        br = getattr(recipe, "backdropReplace", None)
        if br is None or not br.enabled:
            return img_rgb

        h, w = img_rgb.shape[:2]
        subj = ctx.masks.get("subject")
        if subj is None or subj.shape[:2] != (h, w):
            return img_rgb

        # 1. Edge-Guided Alpha Refinement (snaps 512px MODNet matte to crisp 2048px+ sleeve/hair edges!)
        alpha = _refine_alpha_guided(np.clip(subj.astype(np.float32), 0.0, 1.0), img_rgb, radius=6, eps=1e-3)
        hair_mask = ctx.masks.get("hair")

        # Hair-safe base contrast tighten on solid clothing/arms so milky outer halo is trimmed cleanly
        t_solid = np.clip((alpha - 0.16) / (0.88 - 0.16), 0.0, 1.0)
        solid_alpha = (t_solid * t_solid * (3.0 - 2.0 * t_solid)).astype(np.float32)
        if hair_mask is not None and hair_mask.shape[:2] == (h, w):
            hair_prot = cv2.GaussianBlur(np.clip(hair_mask * 1.4, 0.0, 1.0).astype(np.float32), (0, 0), sigmaX=3.0)
            alpha = np.clip(solid_alpha * (1.0 - hair_prot) + alpha * hair_prot, 0.0, 1.0)
        else:
            alpha = solid_alpha

        # Edge Shift (smooth sub-pixel contract/expand) + Edge Feather (gentle anti-aliased edge)
        shift = float(br.edgeShift)
        if abs(shift) > 0.05:
            k = max(3, min(21, int(round(abs(shift) * 1.6)) | 1))
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
            shifted = cv2.erode(alpha, kernel) if shift < 0 else cv2.dilate(alpha, kernel)
            frac = min(1.0, abs(shift) / max(1.0, (k - 1) * 0.5))
            alpha = alpha * (1.0 - frac) + shifted * frac
        if br.edgeFeather > 0.05:
            # Gentle controlled feathering (avoids massive ghostly halo at higher slider values)
            sigma_f = float(np.clip(br.edgeFeather * 0.45, 0.3, 4.5))
            alpha = cv2.GaussianBlur(alpha, (0, 0), sigmaX=sigma_f)
        alpha = np.clip(alpha, 0.0, 1.0)
        ctx.masks["backdrop_replace_alpha"] = alpha

        # 2. Generate target backdrop in sRGB [0, 1]
        c1 = _hex_to_rgb01(br.colorPrimary, (0.85, 0.86, 0.89))
        c2 = _hex_to_rgb01(br.colorSecondary, (0.42, 0.45, 0.50))

        bg: np.ndarray | None = None
        if br.mode == "image" and br.imagePath:
            bg = _load_backdrop_image(br.imagePath, w, h)
            if bg is not None and br.backdropBlur > 0.5:
                sigma = max(0.8, (float(br.backdropBlur) / 100.0) * (min(h, w) * 0.04))
                bg = cv2.GaussianBlur(bg, (0, 0), sigmaX=sigma)

        if bg is None:
            if br.mode == "solid":
                bg = np.broadcast_to(c1[None, None, :], (h, w, 3)).copy()
            else:
                # Classic studio radial spotlight gradient centered slightly above middle
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                nx = (xx / max(1.0, float(w - 1)) - 0.5) * 2.0
                ny = (yy / max(1.0, float(h - 1)) - 0.42) * 2.0
                dist = np.clip(np.sqrt(nx * nx + ny * ny) * 0.72, 0.0, 1.0)
                t = dist * dist * (3.0 - 2.0 * dist)
                bg = c1[None, None, :] * (1.0 - t[..., None]) + c2[None, None, :] * t[..., None]

        # Match linear RAW space if running before ColorToneStage
        is_lin = bool(ctx.metadata.get("is_linear_raw"))
        fg = img_rgb.astype(np.float32, copy=True)
        if is_lin:
            bg_work = np.power(np.clip(bg, 0.0, 1.0), 2.2)
        else:
            bg_work = np.clip(bg, 0.0, 1.0)

        # 3. Studio-Grade Hair & Edge Color Decontamination (removes red/green/blue old-backdrop spill!)
        if br.spillSuppress > 1e-4:
            halo = ((alpha > 0.02) & (alpha < 0.96)).astype(np.float32)
            if float(halo.max()) > 0.0:
                sp_str = float(np.clip(br.spillSuppress, 0.0, 1.0))
                k_sp = max(7, min(25, int(round(min(h, w) * 0.015)) | 1))

                # A. Estimate solid interior foreground color near edge
                core_mask = (alpha >= 0.94).astype(np.float32)[..., None]
                fg_num = cv2.GaussianBlur(fg * core_mask, (k_sp, k_sp), 0)
                fg_den = cv2.GaussianBlur(core_mask, (k_sp, k_sp), 0)
                clean_fg = np.where(fg_den > 1e-4, fg_num / np.maximum(fg_den, 1e-4), fg)

                # B. Estimate old background color right outside edge for Porter-Duff un-premultiplication
                bg_orig_mask = (alpha <= 0.06).astype(np.float32)[..., None]
                bg_num = cv2.GaussianBlur(fg * bg_orig_mask, (k_sp, k_sp), 0)
                bg_den = cv2.GaussianBlur(bg_orig_mask, (k_sp, k_sp), 0)
                old_bg = np.where(bg_den > 1e-4, bg_num / np.maximum(bg_den, 1e-4), bg_work)

                # Un-premultiply old backdrop bleed: F_decon = (I - (1 - a) * B_old) / max(a, 0.28)
                a_safe = np.maximum(alpha[..., None], 0.28)
                fg_unpre = np.clip((fg - (1.0 - alpha[..., None]) * old_bg) / a_safe, 0.0, 1.0)
                decon = fg_unpre * 0.55 + clean_fg * 0.45

                # Apply strongest decontamination on semi-transparent fringe + gentle inward edge rim
                rim = cv2.GaussianBlur(halo, (0, 0), sigmaX=1.5)
                spill_w = np.clip(np.maximum(halo, rim * 0.65) * sp_str * 0.92, 0.0, 0.95)[..., None]
                fg = fg * (1.0 - spill_w) + decon * spill_w

                # C. Subtle studio light-wrap (5%) so subject blends organically into new backdrop
                wrap_w = (halo * (1.0 - alpha) * sp_str * 0.18)[..., None]
                fg = fg * (1.0 - wrap_w) + bg_work * wrap_w

        a3 = alpha[..., None]
        out = fg * a3 + bg_work * (1.0 - a3)
        if is_lin:
            return np.maximum(out, 0.0).astype(np.float32, copy=False)
        return np.clip(out, 0.0, 1.0).astype(np.float32, copy=False)
