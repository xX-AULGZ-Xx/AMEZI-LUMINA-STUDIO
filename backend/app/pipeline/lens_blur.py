"""Phase 21: AI Lens Blur / Creamy Bokeh Stage (Hybrid Depth Anything V2 ONNX + MODNet Depth Synthesis)."""

from __future__ import annotations

import threading
from collections import OrderedDict

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.face_parse import guided_filter_matte


def _disk_kernel(radius: int) -> np.ndarray:
    """Create a normalized circular bokeh disk kernel for optical-looking lens blur."""
    r = max(1, int(radius))
    y, x = np.ogrid[-r : r + 1, -r : r + 1]
    mask = (x * x + y * y) <= (r * r)
    k = mask.astype(np.float32)
    s = float(k.sum())
    return k / max(1.0, s)


class LensBlurStage(PipelineStage):
    """
    AI Lens Blur (f/1.2 - f/8.0) with Click-to-Focus and Specular Bokeh Boost.
    - Uses Depth Anything V2 Small ONNX (DirectML GPU) when installed in ModelRegistry.
    - Otherwise synthesizes a smooth Hybrid Studio Depth Map from MODNet subject matte +
      ground-plane depth falloff so it works immediately with zero downloads.
    """

    id = "lens_blur"
    version = "2.0"

    def __init__(self, registry: ModelRegistry | None = None) -> None:
        self.registry = registry
        self._depth_cache: OrderedDict[tuple[str, int, int, str], np.ndarray] = OrderedDict()
        self._cache_lock = threading.Lock()

    def clear_cache(self) -> None:
        with self._cache_lock:
            self._depth_cache.clear()

    def _estimate_depth_map(self, image: np.ndarray, ctx: PipelineContext) -> np.ndarray:
        """Return edge-guided depth map in [0, 1] (1.0 = near/foreground, 0.0 = far background) with RAM cache."""
        cached = ctx.masks.get("depth")
        h, w = image.shape[:2]
        if cached is not None and cached.shape[:2] == (h, w):
            return cached

        # Choose Ultra Depth Anything V2 Base if installed, else Small, else Hybrid Subject Matte
        model_id = "hybrid"
        if self.registry is not None:
            if self.registry.is_installed("depth_anything_v2_vitb"):
                model_id = "depth_anything_v2_vitb"
            elif self.registry.is_installed("depth_anything_v2_vits"):
                model_id = "depth_anything_v2_vits"

        cache_key = (ctx.image_hash, h, w, model_id) if ctx.image_hash else None
        if cache_key is not None:
            with self._cache_lock:
                hit = self._depth_cache.get(cache_key)
                if hit is not None:
                    self._depth_cache.move_to_end(cache_key)
                    depth_copy = hit.copy()
                    ctx.masks["depth"] = depth_copy
                    return depth_copy

        # 1. Optional Neural Monocular Depth (Depth Anything V2 Base Ultra or Small ONNX)
        if self.registry is not None and model_id != "hybrid":
            try:
                sess = self.registry.get_session(model_id)
                if sess is not None:
                    inp = sess.get_inputs()[0]
                    resized = cv2.resize(image, (518, 518), interpolation=cv2.INTER_AREA).astype(np.float32)
                    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
                    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
                    norm = (resized - mean) / std
                    tensor = np.transpose(norm, (2, 0, 1))[None, ...]
                    pred = sess.run(None, {inp.name: tensor})[0]
                    pred = np.squeeze(pred).astype(np.float32)
                    p_min, p_max = float(pred.min()), float(pred.max())
                    if p_max - p_min > 1e-5:
                        depth = (pred - p_min) / (p_max - p_min)
                    else:
                        depth = np.full_like(pred, 0.5)
                    depth = cv2.resize(depth, (w, h), interpolation=cv2.INTER_LINEAR)
                    # Edge-Guided Bilateral Depth Refinement snaps 518px depth razor-sharply onto hair & shoulders!
                    depth = guided_filter_matte(image, np.clip(depth, 0.0, 1.0).astype(np.float32), radius=8, eps=1.5e-3)
                    depth = np.clip(depth, 0.0, 1.0).astype(np.float32)
                    ctx.masks["depth"] = depth
                    if cache_key is not None:
                        with self._cache_lock:
                            self._depth_cache[cache_key] = depth.copy()
                            self._depth_cache.move_to_end(cache_key)
                            while len(self._depth_cache) > 16:
                                self._depth_cache.popitem(last=False)
                    return depth
            except Exception:
                pass

        # 2. Hybrid Instant Depth Map from MODNet/RMBG Subject Matte + Vertical Ground-Plane Gradient
        subj = ctx.masks.get("subject")
        if subj is not None and subj.shape[:2] == (h, w):
            yy = np.linspace(0.05, 0.38, h, dtype=np.float32)[:, None]
            bg_depth = np.broadcast_to(yy, (h, w)).copy()
            subj_s = cv2.GaussianBlur(np.clip(subj, 0.0, 1.0).astype(np.float32), (0, 0), 2.0)
            depth = bg_depth * (1.0 - subj_s) + (0.88 + 0.10 * subj_s) * subj_s
        else:
            yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
            xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
            radial = np.exp(-(((xx - 0.5) / 0.34) ** 2 + ((yy - 0.45) / 0.44) ** 2))
            depth = np.clip(0.15 + 0.80 * radial, 0.0, 1.0).astype(np.float32)

        depth = np.clip(depth, 0.0, 1.0).astype(np.float32)
        ctx.masks["depth"] = depth
        if cache_key is not None:
            with self._cache_lock:
                self._depth_cache[cache_key] = depth.copy()
                self._depth_cache.move_to_end(cache_key)
                while len(self._depth_cache) > 16:
                    self._depth_cache.popitem(last=False)
        return depth

    def run(self, image: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        lb = recipe.lensBlur
        if not lb.enabled:
            return image

        h, w = image.shape[:2]
        depth = self._estimate_depth_map(image, ctx)

        # Sample focal depth at clicked (focusX, focusY)
        fx = int(np.clip(round(float(lb.focusX) * (w - 1)), 0, w - 1))
        fy = int(np.clip(round(float(lb.focusY) * (h - 1)), 0, h - 1))
        y1, y2 = max(0, fy - 3), min(h, fy + 4)
        x1, x2 = max(0, fx - 3), min(w, fx + 4)
        focus_depth = float(np.mean(depth[y1:y2, x1:x2]))

        # Visualize Depth Map mode (false-color Turbo map with white focus-plane band)
        if lb.visualizeDepth:
            d8 = np.clip(depth * 255.0, 0, 255).astype(np.uint8)
            colored_bgr = cv2.applyColorMap(d8, cv2.COLORMAP_INFERNO)
            vis = cv2.cvtColor(colored_bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
            in_focus = np.abs(depth - focus_depth) <= max(0.03, float(lb.focalRange) * 0.25)
            vis[in_focus] = vis[in_focus] * 0.65 + np.array([0.2, 0.95, 0.55], dtype=np.float32) * 0.35
            return np.clip(vis, 0.0, 1.0)

        amount = float(lb.blurAmount)
        if amount < 1e-4:
            return image

        focal_range = max(0.05, float(lb.focalRange))
        dist = np.abs(depth - focus_depth)
        coc = np.clip((dist - focal_range * 0.35) / max(0.12, 1.0 - focal_range * 0.35), 0.0, 1.0)
        # Smooth S-curve falloff for natural optical transition
        coc = coc * coc * (3.0 - 2.0 * coc)
        coc = np.clip(coc * amount, 0.0, 1.0).astype(np.float32)

        # Specular Bokeh Boost: lift bright highlights before optical disk blur
        boost = float(lb.bokehBoost)
        if boost > 1e-4:
            lum = 0.2126 * image[..., 0] + 0.7152 * image[..., 1] + 0.0722 * image[..., 2]
            spec_gain = 1.0 + boost * 1.8 * np.clip((lum - 0.72) / 0.28, 0.0, 1.0) ** 2
            blur_src = image * spec_gain[..., None]
        else:
            blur_src = image

        # 3 progressive optical disk-blur tiers scaled to image resolution
        base_r = max(3, int(round(min(h, w) * 0.018 * amount)))
        r1 = max(2, int(round(base_r * 0.45)))
        r2 = max(3, int(round(base_r * 0.95)))
        r3 = max(5, int(round(base_r * 1.75)))

        b1 = cv2.filter2D(blur_src, -1, _disk_kernel(r1), borderType=cv2.BORDER_REPLICATE)
        b2 = cv2.filter2D(blur_src, -1, _disk_kernel(r2), borderType=cv2.BORDER_REPLICATE)
        b3 = cv2.filter2D(blur_src, -1, _disk_kernel(r3), borderType=cv2.BORDER_REPLICATE)

        # Smooth piecewise interpolation across sharp -> b1 -> b2 -> b3 by CoC
        t = coc[..., None] * 3.0
        out = np.where(
            t < 1.0,
            image * (1.0 - t) + b1 * t,
            np.where(
                t < 2.0,
                b1 * (2.0 - t) + b2 * (t - 1.0),
                b2 * (3.0 - t) + b3 * (t - 2.0),
            ),
        )
        return np.clip(out, 0.0, 1.0).astype(np.float32)
