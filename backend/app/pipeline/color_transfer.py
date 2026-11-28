"""AI Color Transfer Stage: CIE LAB Reinhard Statistical Transfer with Skin-Tone Protection."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

from app.core.raw_loader import load_image_float32
from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage


@lru_cache(maxsize=16)
def _load_ref_lab_stats(ref_path_str: str) -> tuple[np.ndarray, np.ndarray]:
    ref_rgb = load_image_float32(Path(ref_path_str), max_edge=512)
    ref_lab = cv2.cvtColor(np.clip(ref_rgb, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
    mean = ref_lab.reshape(-1, 3).mean(axis=0)
    std = np.maximum(ref_lab.reshape(-1, 3).std(axis=0), 1e-3)
    return mean, std


class ColorTransferStage(PipelineStage):
    id = "color_transfer"
    version = "1.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        ct = recipe.colorTransfer
        if not ct.enabled or ct.strength <= 1e-4 or not ct.referencePath:
            return img_rgb

        ref_path = Path(ct.referencePath)
        if not ref_path.exists():
            return img_rgb

        ref_mean, ref_std = _load_ref_lab_stats(str(ref_path.resolve()))
        src_f32 = np.clip(img_rgb, 0.0, 1.0).astype(np.float32)
        src_lab = cv2.cvtColor(src_f32, cv2.COLOR_RGB2LAB)

        src_mean = src_lab.reshape(-1, 3).mean(axis=0)
        src_std = np.maximum(src_lab.reshape(-1, 3).std(axis=0), 1e-3)
        ratio = np.clip(ref_std / src_std, 0.45, 2.2)

        transferred_lab = (src_lab - src_mean) * ratio + ref_mean
        transferred_lab[..., 0] = np.clip(transferred_lab[..., 0], 0.0, 100.0)
        transferred_lab[..., 1] = np.clip(transferred_lab[..., 1], -127.0, 127.0)
        transferred_lab[..., 2] = np.clip(transferred_lab[..., 2], -127.0, 127.0)

        # Blend Luminance by lumaMatch * strength, and Chroma (a, b) by strength
        luma_w = ct.strength * ct.lumaMatch
        chroma_w = np.full(src_lab.shape[:2], ct.strength, dtype=np.float32)

        if ct.protectSkin:
            skin_mask = ctx.masks.get("skin")
            if skin_mask is not None and float(skin_mask.max()) > 1e-3:
                # Attenuate chroma shift by 75% inside skin regions so portraits stay natural
                chroma_w = chroma_w * (1.0 - 0.75 * np.clip(skin_mask, 0.0, 1.0))

        out_lab = src_lab.copy()
        out_lab[..., 0] = src_lab[..., 0] * (1.0 - luma_w) + transferred_lab[..., 0] * luma_w
        out_lab[..., 1] = src_lab[..., 1] * (1.0 - chroma_w) + transferred_lab[..., 1] * chroma_w
        out_lab[..., 2] = src_lab[..., 2] * (1.0 - chroma_w) + transferred_lab[..., 2] * chroma_w

        out_rgb = cv2.cvtColor(out_lab, cv2.COLOR_LAB2RGB)
        return np.clip(out_rgb, 0.0, 1.0)
