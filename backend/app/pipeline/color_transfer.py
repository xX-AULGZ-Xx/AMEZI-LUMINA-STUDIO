"""AI Color Transfer Stage v2.0: 3-Zone (Shadows/Midtones/Highlights) CIE LAB Transfer
with Neutral-White/Black Protection and Skin-Tone Preservation.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

from app.core.raw_loader import load_image_float32
from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage


def _compute_3zone_lab_stats(lab: np.ndarray) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """Compute global + 3 tonal-zone (shadows, midtones, highlights) Lab mean/std."""
    flat = lab.reshape(-1, 3)
    g_mean = flat.mean(axis=0).astype(np.float32)
    g_std = np.maximum(flat.std(axis=0), 1.0).astype(np.float32)

    L = flat[:, 0]
    zones = {
        "shadows": L < 38.0,
        "midtones": (L >= 28.0) & (L <= 74.0),
        "highlights": L > 64.0,
    }
    stats: dict[str, tuple[np.ndarray, np.ndarray]] = {"global": (g_mean, g_std)}
    for name, mask in zones.items():
        if int(mask.sum()) >= 48:
            sub = flat[mask]
            stats[name] = (
                sub.mean(axis=0).astype(np.float32),
                np.maximum(sub.std(axis=0), 1.0).astype(np.float32),
            )
        else:
            stats[name] = (g_mean, g_std)
    return stats


@lru_cache(maxsize=24)
def _load_ref_lab_stats(ref_path_str: str) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    ref_rgb = load_image_float32(Path(ref_path_str), max_edge=512)
    ref_lab = cv2.cvtColor(np.clip(ref_rgb, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
    return _compute_3zone_lab_stats(ref_lab)


def _zone_weights(L: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Smooth C1 partition-of-unity tonal weights across Shadows, Midtones, Highlights."""
    # Shadows peak for L <= 25, taper to 0 by L = 48
    t_sh = np.clip((L - 22.0) / 26.0, 0.0, 1.0)
    w_sh = 1.0 - t_sh * t_sh * (3.0 - 2.0 * t_sh)

    # Highlights start at L = 54, peak for L >= 80
    t_hi = np.clip((L - 54.0) / 26.0, 0.0, 1.0)
    w_hi = t_hi * t_hi * (3.0 - 2.0 * t_hi)

    # Midtones fill the exact remainder so w_sh + w_mid + w_hi == 1.0 everywhere
    w_mid = np.clip(1.0 - w_sh - w_hi, 0.0, 1.0)
    total = np.maximum(w_sh + w_mid + w_hi, 1e-6)
    return (w_sh / total), (w_mid / total), (w_hi / total)


class ColorTransferStage(PipelineStage):
    id = "color_transfer"
    version = "2.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        ct = recipe.colorTransfer
        if not ct.enabled or ct.strength <= 1e-4 or not ct.referencePath:
            return img_rgb

        ref_path = Path(ct.referencePath)
        if not ref_path.exists():
            return img_rgb

        ref_stats = _load_ref_lab_stats(str(ref_path.resolve()))
        src_f32 = np.clip(img_rgb, 0.0, 1.0).astype(np.float32)
        src_lab = cv2.cvtColor(src_f32, cv2.COLOR_RGB2LAB)
        src_stats = _compute_3zone_lab_stats(src_lab)

        # Global luminance transfer preserves continuous tonal ordering without zone steps
        g_src_m, g_src_s = src_stats["global"]
        g_ref_m, g_ref_s = ref_stats["global"]
        l_ratio = float(np.clip(g_ref_s[0] / g_src_s[0], 0.55, 1.75))
        trans_L = np.clip((src_lab[..., 0] - g_src_m[0]) * l_ratio + g_ref_m[0], 0.0, 100.0)

        # 3-Zone chroma (a*, b*) transfer for authentic film/mood shadow-vs-highlight color grading
        w_sh, w_mid, w_hi = _zone_weights(src_lab[..., 0])
        trans_a = np.zeros_like(src_lab[..., 1])
        trans_b = np.zeros_like(src_lab[..., 2])
        for z_name, w_z in (("shadows", w_sh), ("midtones", w_mid), ("highlights", w_hi)):
            sm, ss = src_stats[z_name]
            rm, rs = ref_stats[z_name]
            ra = float(np.clip(rs[1] / ss[1], 0.50, 1.85))
            rb = float(np.clip(rs[2] / ss[2], 0.50, 1.85))
            za = np.clip((src_lab[..., 1] - sm[1]) * ra + rm[1], -127.0, 127.0)
            zb = np.clip((src_lab[..., 2] - sm[2]) * rb + rm[2], -127.0, 127.0)
            trans_a += za * w_z
            trans_b += zb * w_z

        # Neutral-White & Deep-Black Chroma Guard: keep pure whites/clouds/blacks clean & cast-free
        L_src = src_lab[..., 0]
        hi_t = np.clip((L_src - 82.0) / 14.0, 0.0, 1.0)
        white_guard = 1.0 - 0.96 * (hi_t * hi_t * (3.0 - 2.0 * hi_t))
        lo_t = np.clip((L_src - 2.0) / 8.0, 0.0, 1.0)
        black_guard = 0.20 + 0.80 * (lo_t * lo_t * (3.0 - 2.0 * lo_t))

        luma_w = float(ct.strength * ct.lumaMatch)
        chroma_w = np.full(src_lab.shape[:2], float(ct.strength), dtype=np.float32) * white_guard * black_guard

        if ct.protectSkin:
            skin_mask = ctx.masks.get("skin")
            if skin_mask is not None and float(skin_mask.max()) > 1e-3:
                # Attenuate chroma shift by 78% inside skin regions so portraits stay natural
                chroma_w = chroma_w * (1.0 - 0.78 * np.clip(skin_mask, 0.0, 1.0))

        out_lab = src_lab.copy()
        out_lab[..., 0] = src_lab[..., 0] * (1.0 - luma_w) + trans_L * luma_w
        out_lab[..., 1] = src_lab[..., 1] * (1.0 - chroma_w) + trans_a * chroma_w
        out_lab[..., 2] = src_lab[..., 2] * (1.0 - chroma_w) + trans_b * chroma_w

        out_rgb = cv2.cvtColor(out_lab, cv2.COLOR_LAB2RGB)
        return np.clip(out_rgb, 0.0, 1.0).astype(np.float32)
