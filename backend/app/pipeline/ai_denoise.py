"""Phase 21: AI Denoise Stage (Luminance + Chroma Noise Reduction with Edge-Preserving Detail Recovery)."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage


class AiDenoiseStage(PipelineStage):
    """
    Texture-preserving AI Denoise operating in perceptual CIE LAB space:
    - Chroma Denoise: Strong edge-preserving bilateral filter on a/b channels eliminates high-ISO color blotches.
    - Luminance Denoise: Adaptive edge-preserving detail filter on L channel cleans shadow grain.
    - Detail Recovery: Restores crisp high-frequency micro-contrast along true edges (eyes, hair, fabric)
      while keeping flat skin and dark shadows clean.
    """

    id = "ai_denoise"
    version = "1.0"

    def run(self, image: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        dn = recipe.aiDenoise
        if not dn.enabled or (dn.luminance < 1e-4 and dn.color < 1e-4):
            return image

        img8 = np.clip(image * 255.0, 0.0, 255.0).astype(np.uint8)
        lab = cv2.cvtColor(img8, cv2.COLOR_RGB2LAB)
        L, A, B = cv2.split(lab)

        L_f = L.astype(np.float32)

        # 1. Chroma Denoise (a / b channels) — safe to smooth aggressively without losing sharpness
        if dn.color > 1e-4:
            sigma_c = 12.0 + float(dn.color) * 48.0
            sigma_s = 4.0 + float(dn.color) * 10.0
            A_clean = cv2.bilateralFilter(A, d=0, sigmaColor=sigma_c, sigmaSpace=sigma_s)
            B_clean = cv2.bilateralFilter(B, d=0, sigmaColor=sigma_c, sigmaSpace=sigma_s)
            A = cv2.addWeighted(A, 1.0 - float(dn.color), A_clean, float(dn.color), 0.0)
            B = cv2.addWeighted(B, 1.0 - float(dn.color), B_clean, float(dn.color), 0.0)

        # 2. Luminance Denoise (L channel) — fast multi-scale bilateral / NLM hybrid
        if dn.luminance > 1e-4:
            luma_str = float(dn.luminance)
            h, w = L.shape[:2]
            if max(h, w) <= 1200:
                h_param = 3.0 + luma_str * 14.0
                L_dn = cv2.fastNlMeansDenoising(L, None, h=h_param, templateWindowSize=5, searchWindowSize=15)
            else:
                # High-res export path: 2-pass edge-preserving bilateral cascade (fast + clean)
                L_p1 = cv2.bilateralFilter(L, d=0, sigmaColor=10.0 + luma_str * 28.0, sigmaSpace=3.0 + luma_str * 5.0)
                L_dn = cv2.bilateralFilter(L_p1, d=0, sigmaColor=8.0 + luma_str * 20.0, sigmaSpace=2.5 + luma_str * 3.5)

            L_dn_f = L_dn.astype(np.float32)

            # 3. Edge-Gated Detail Recovery (restore micro-texture on real edges, keep flat areas smooth)
            if dn.detailRecovery > 1e-4:
                high_freq = L_f - L_dn_f
                gx = cv2.Sobel(L_dn_f, cv2.CV_32F, 1, 0, ksize=3)
                gy = cv2.Sobel(L_dn_f, cv2.CV_32F, 0, 1, ksize=3)
                grad = np.sqrt(gx * gx + gy * gy)
                # Edge gate: 0 on flat noise, rises smoothly to 1 on real edges
                edge_gate = np.clip((grad - 12.0) / 36.0, 0.0, 1.0)
                L_dn_f = np.clip(L_dn_f + high_freq * edge_gate * (float(dn.detailRecovery) * 0.85), 0.0, 255.0)

            L = np.clip(L_f * (1.0 - luma_str) + L_dn_f * luma_str, 0.0, 255.0).astype(np.uint8)

        merged = cv2.merge([L, A, B])
        out_rgb = cv2.cvtColor(merged, cv2.COLOR_LAB2RGB).astype(np.float32) / 255.0
        return np.clip(out_rgb, 0.0, 1.0)
