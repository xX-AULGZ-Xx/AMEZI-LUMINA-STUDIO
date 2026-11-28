"""Phase 22C-V2: Pro AI Sky Replacement (U-2-Net Neural Sky Segmentation ONNX + Fast Guided Filter + Perspective Skies + Horizon Haze + Edge Spill Fix)."""

from __future__ import annotations

from pathlib import Path
import threading

import cv2
import numpy as np

from app.core.recipe import EditRecipe
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage


def _fast_guided_filter(guide: np.ndarray, src: np.ndarray, radius: int = 12, eps: float = 1e-3) -> np.ndarray:
    """
    Closed-form Fast Guided Filter (He et al.) using OpenCV boxFilter.
    Snaps coarse sky probability masks cleanly to pixel-exact tree leaves, roofs, wires, and hair!
    """
    r = max(2, int(radius))
    ksize = (2 * r + 1, 2 * r + 1)
    I = guide.astype(np.float32)
    p = src.astype(np.float32)
    mean_I = cv2.boxFilter(I, cv2.CV_32F, ksize)
    mean_p = cv2.boxFilter(p, cv2.CV_32F, ksize)
    corr_I = cv2.boxFilter(I * I, cv2.CV_32F, ksize)
    corr_Ip = cv2.boxFilter(I * p, cv2.CV_32F, ksize)
    var_I = corr_I - mean_I * mean_I
    cov_Ip = corr_Ip - mean_I * mean_p
    a = cov_Ip / (var_I + eps)
    b = mean_p - a * mean_I
    mean_a = cv2.boxFilter(a, cv2.CV_32F, ksize)
    mean_b = cv2.boxFilter(b, cv2.CV_32F, ksize)
    return np.clip(mean_a * I + mean_b, 0.0, 1.0).astype(np.float32)


def _perspective_fbm_clouds(h: int, w: int, seed: int = 42, scale: float = 1.0, horizon_shift: float = 0.0) -> np.ndarray:
    """
    Multi-octave fBm clouds projected onto a realistic perspective sky dome so clouds shrink
    and layer naturally toward the horizon like real atmosphere.
    """
    rng = np.random.default_rng(seed)
    # Generate seamless base cloud plane
    base = np.zeros((256, 512), dtype=np.float32)
    amp = 0.55
    for gh, gw in ((6, 12), (14, 28), (30, 60), (64, 128), (128, 256)):
        n = rng.random((gh, gw), dtype=np.float32)
        base += cv2.resize(n, (512, 256), interpolation=cv2.INTER_CUBIC) * amp
        amp *= 0.5
    base = (base - float(base.min())) / max(1e-5, float(base.max() - base.min()))

    # Perspective sky-dome projection: near horizon (v -> 1), depth increases so clouds compress
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v = np.clip(yy - float(horizon_shift) * 0.5, 0.0, 0.995)
    # Depth factor grows smoothly toward horizon
    depth = 1.0 / (0.28 + 0.72 * (1.0 - v))
    zoom = max(1.0, float(scale))
    map_x = (((xx - 0.5) * depth / zoom) * 0.42 + 0.5) * 511.0
    map_y = ((v ** 0.75) / zoom) * 255.0
    map_x = np.mod(map_x, 511.0).astype(np.float32)
    map_y = np.broadcast_to(np.clip(map_y, 0.0, 255.0), (h, w)).astype(np.float32)
    proj = cv2.remap(base, map_x, map_y, interpolation=cv2.INTER_LINEAR, borderMode=cv2.BORDER_WRAP)
    return np.clip(proj, 0.0, 1.0).astype(np.float32)


def _generate_procedural_sky(
    h: int, w: int, preset: str, horizon_shift: float, sky_scale: float = 1.0
) -> np.ndarray:
    """Synthesize realistic perspective-projected photographic skies with sunlit cloud rim lighting."""
    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    xx = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v = np.clip(yy - float(horizon_shift) * 0.55, 0.0, 1.0)
    clouds = _perspective_fbm_clouds(
        h,
        w,
        seed=101 if preset != "dramatic_sunset" else 207,
        scale=sky_scale,
        horizon_shift=horizon_shift,
    )
    # Cloud lighting gradient (brighter on top/sun-facing edge, slightly shadowed on underside)
    c_dy = cv2.Sobel(clouds, cv2.CV_32F, 0, 1, ksize=3)
    c_rim = np.clip(-c_dy * 3.2, 0.0, 1.0)
    c_belly = np.clip(c_dy * 2.8, 0.0, 1.0)

    if preset == "clear_blue":
        top = np.array([0.14, 0.39, 0.80], dtype=np.float32)
        mid = np.array([0.39, 0.66, 0.93], dtype=np.float32)
        hor = np.array([0.82, 0.90, 0.97], dtype=np.float32)
        sky = np.where(
            v[..., None] < 0.58,
            top + (mid - top) * (v[..., None] / 0.58),
            mid + (hor - mid) * ((v[..., None] - 0.58) / 0.42),
        )
        wisp = np.clip((clouds - 0.56) / 0.44, 0.0, 1.0) ** 1.45 * 0.42
        sky = sky * (1.0 - wisp[..., None]) + np.array([0.98, 0.99, 1.0], dtype=np.float32) * wisp[..., None]

    elif preset == "golden_hour":
        top = np.array([0.22, 0.36, 0.60], dtype=np.float32)
        mid = np.array([0.86, 0.58, 0.36], dtype=np.float32)
        hor = np.array([1.00, 0.84, 0.55], dtype=np.float32)
        sky = np.where(
            v[..., None] < 0.52,
            top + (mid - top) * (v[..., None] / 0.52),
            mid + (hor - mid) * ((v[..., None] - 0.52) / 0.48),
        )
        sun_y = float(np.clip(0.68 + horizon_shift * 0.45, 0.15, 0.92))
        sun_dist = np.sqrt(((xx - 0.68) * 1.1) ** 2 + ((yy - sun_y) * 1.4) ** 2)
        sun_glow = np.exp(-sun_dist * 4.2) * 0.58
        sky = np.clip(sky + sun_glow[..., None] * np.array([1.0, 0.86, 0.52], dtype=np.float32), 0.0, 1.0)
        c_mask = np.clip((clouds - 0.44) / 0.56, 0.0, 1.0) ** 1.25 * 0.48
        c_col = np.array([1.0, 0.88, 0.66], dtype=np.float32) * (0.85 + 0.30 * c_rim[..., None] - 0.18 * c_belly[..., None])
        sky = sky * (1.0 - c_mask[..., None]) + np.clip(c_col, 0.0, 1.0) * c_mask[..., None]

    elif preset == "dramatic_sunset":
        top = np.array([0.16, 0.15, 0.34], dtype=np.float32)
        mid = np.array([0.74, 0.29, 0.38], dtype=np.float32)
        hor = np.array([0.99, 0.60, 0.28], dtype=np.float32)
        sky = np.where(
            v[..., None] < 0.48,
            top + (mid - top) * (v[..., None] / 0.48),
            mid + (hor - mid) * ((v[..., None] - 0.48) / 0.52),
        )
        c_mask = np.clip((clouds - 0.42) / 0.58, 0.0, 1.0) * 0.65
        c_dark = np.array([0.22, 0.16, 0.28], dtype=np.float32)
        c_fire = np.array([1.0, 0.54, 0.32], dtype=np.float32)
        c_col = c_dark * (1.0 - c_rim[..., None]) + c_fire * np.clip(c_rim[..., None] + 0.35 * v[..., None], 0.0, 1.0)
        sky = sky * (1.0 - c_mask[..., None]) + c_col * c_mask[..., None]

    elif preset == "soft_clouds":
        top = np.array([0.28, 0.54, 0.85], dtype=np.float32)
        hor = np.array([0.84, 0.90, 0.97], dtype=np.float32)
        sky = top + (hor - top) * (v[..., None] ** 0.85)
        cumulus = np.clip((clouds - 0.36) / 0.64, 0.0, 1.0) ** 1.15 * 0.78
        c_col = np.array([0.98, 0.98, 0.99], dtype=np.float32) * (0.92 + 0.14 * c_rim[..., None] - 0.16 * c_belly[..., None])
        sky = sky * (1.0 - cumulus[..., None]) + np.clip(c_col, 0.0, 1.0) * cumulus[..., None]

    elif preset == "pink_dusk":
        top = np.array([0.26, 0.32, 0.62], dtype=np.float32)
        mid = np.array([0.78, 0.54, 0.72], dtype=np.float32)
        hor = np.array([0.99, 0.78, 0.75], dtype=np.float32)
        sky = np.where(
            v[..., None] < 0.48,
            top + (mid - top) * (v[..., None] / 0.48),
            mid + (hor - mid) * ((v[..., None] - 0.48) / 0.52),
        )
        wisp = np.clip((clouds - 0.46) / 0.54, 0.0, 1.0) * 0.42
        c_col = np.array([1.0, 0.85, 0.86], dtype=np.float32) * (0.90 + 0.15 * c_rim[..., None])
        sky = sky * (1.0 - wisp[..., None]) + np.clip(c_col, 0.0, 1.0) * wisp[..., None]

    else:  # starry_night
        top = np.array([0.03, 0.05, 0.14], dtype=np.float32)
        hor = np.array([0.11, 0.18, 0.35], dtype=np.float32)
        sky = top + (hor - top) * (v[..., None] ** 1.35)
        nebula = np.clip((clouds - 0.52) / 0.48, 0.0, 1.0) * 0.16
        sky = sky + nebula[..., None] * np.array([0.24, 0.32, 0.58], dtype=np.float32)
        rng_s = np.random.default_rng(777)
        star_prob = rng_s.random((h, w), dtype=np.float32)
        stars = (star_prob > 0.9972).astype(np.float32) * rng_s.uniform(0.45, 1.0, size=(h, w)).astype(np.float32)
        stars *= np.clip(1.15 - v * 1.1, 0.0, 1.0)
        sky = np.clip(sky + stars[..., None] * np.array([0.95, 0.97, 1.0], dtype=np.float32), 0.0, 1.0)

    return np.clip(sky, 0.0, 1.0).astype(np.float32)


def _load_custom_sky(image_path: str, h: int, w: int, horizon_shift: float, sky_scale: float = 1.0) -> np.ndarray | None:
    p = Path(image_path)
    if not p.exists():
        return None
    bgr = cv2.imread(str(p), cv2.IMREAD_COLOR)
    if bgr is None:
        return None
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    sh, sw = rgb.shape[:2]
    zoom = max(1.0, float(sky_scale))
    scale = max(w / max(1, sw), (h * 1.25) / max(1, sh)) * zoom
    nw, nh = max(w, int(round(sw * scale))), max(h, int(round(sh * scale)))
    resized = cv2.resize(rgb, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1.0 else cv2.INTER_CUBIC)
    x0 = max(0, (nw - w) // 2)
    max_y0 = max(0, nh - h)
    y_frac = float(np.clip(0.5 - horizon_shift, 0.0, 1.0))
    y0 = int(round(y_frac * max_y0))
    return resized[y0 : y0 + h, x0 : x0 + w]


def _run_skyseg_onnx(sess: object, img_rgb: np.ndarray) -> np.ndarray:
    """Run U-2-Net skyseg.onnx (1x3x320x320 ImageNet-normalized) and return raw probability map in [0, 1]."""
    h, w = img_rgb.shape[:2]
    resized = cv2.resize(img_rgb, (320, 320), interpolation=cv2.INTER_AREA).astype(np.float32)
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    norm = (resized - mean) / std
    tensor = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)
    inp_name = sess.get_inputs()[0].name  # type: ignore[attr-defined]
    out_name = sess.get_outputs()[0].name  # type: ignore[attr-defined]
    pred = np.asarray(sess.run([out_name], {inp_name: tensor})[0]).squeeze().astype(np.float32)
    p_min, p_max = float(pred.min()), float(pred.max())
    if p_max - p_min > 1e-5:
        pred = (pred - p_min) / (p_max - p_min)
    else:
        pred = np.zeros_like(pred)
    return cv2.resize(pred, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)


def _fallback_sky_prob(img_rgb: np.ndarray, ctx: PipelineContext) -> np.ndarray:
    """Improved V2 heuristic sky probability estimator when skyseg.onnx is not yet downloaded."""
    h, w = img_rgb.shape[:2]
    lum = 0.2126 * img_rgb[..., 0] + 0.7152 * img_rgb[..., 1] + 0.0722 * img_rgb[..., 2]
    subj = ctx.masks.get("subject")
    has_subj = subj is not None and subj.shape[:2] == (h, w)

    top_h = max(4, h // 12)
    top_rgb = img_rgb[:top_h, :, :]
    top_lum = lum[:top_h, :]
    if has_subj:
        non_subj_top = subj[:top_h, :] < 0.35
        if int(non_subj_top.sum()) > 16:
            ref_rgb = np.median(top_rgb[non_subj_top], axis=0)
            ref_lum = float(np.median(top_lum[non_subj_top]))
        else:
            ref_rgb = np.median(top_rgb.reshape(-1, 3), axis=0)
            ref_lum = float(np.median(top_lum))
    else:
        ref_rgb = np.median(top_rgb.reshape(-1, 3), axis=0)
        ref_lum = float(np.median(top_lum))

    color_dist = np.linalg.norm(img_rgb - ref_rgb[None, None, :], axis=-1)
    gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
    grad_smooth = cv2.GaussianBlur(np.sqrt(gx * gx + gy * gy), (0, 0), sigmaX=2.0)

    yy = np.linspace(0.0, 1.0, h, dtype=np.float32)[:, None]
    # Soft probability scores
    sim_score = np.clip(1.0 - color_dist / 0.36, 0.0, 1.0)
    bright_score = np.clip((lum - max(0.35, ref_lum - 0.22)) / 0.25, 0.0, 1.0) * np.clip(1.0 - grad_smooth / 0.26, 0.0, 1.0)
    blue_score = np.clip((img_rgb[..., 2] - img_rgb[..., 0] - 0.02) / 0.14, 0.0, 1.0) * np.clip((lum - 0.22) / 0.25, 0.0, 1.0)
    raw_prob = np.maximum.reduce([sim_score, bright_score, blue_score]) * np.clip((0.86 - yy) / 0.14, 0.0, 1.0)

    # Restrict to connected components touching top edge so bright foreground objects are ignored
    cand = (raw_prob > 0.35).astype(np.uint8)
    if has_subj:
        cand[subj > 0.55] = 0
    _, labels = cv2.connectedComponents(cand, connectivity=8)
    top_labels = set(np.unique(labels[: max(2, h // 40), :])) - {0}
    if not top_labels:
        return np.zeros((h, w), dtype=np.float32)
    connected = np.isin(labels, list(top_labels)).astype(np.float32)
    connected = cv2.GaussianBlur(connected, (0, 0), sigmaX=max(2.0, min(h, w) * 0.008))
    return np.clip(raw_prob * np.clip(connected * 1.35, 0.0, 1.0), 0.0, 1.0).astype(np.float32)


class SkyReplaceStage(PipelineStage):
    """Pro AI Sky Replacement V2 with U-2-Net ONNX, Fast Guided Filter, Horizon Haze, Edge Spill Fix & Relighting."""

    id = "sky_replace"
    version = "2.0"

    def __init__(self, registry: ModelRegistry | None = None) -> None:
        self.registry = registry
        self._raw_sky_cache: dict[str, np.ndarray] = {}
        self._cache_lock = threading.Lock()

    def _get_raw_sky_prob(self, img_rgb: np.ndarray, ctx: PipelineContext) -> tuple[np.ndarray, str]:
        h, w = img_rgb.shape[:2]
        use_onnx = self.registry is not None and self.registry.is_installed("skyseg_u2net")
        cache_key = f"{ctx.image_hash}:{h}x{w}:{'onnx' if use_onnx else 'heur'}" if ctx.image_hash else None
        if cache_key:
            with self._cache_lock:
                hit = self._raw_sky_cache.get(cache_key)
            if hit is not None:
                return hit.copy(), "SkySeg U-2-Net (Cached)" if use_onnx else "Guided Sky V2"

        engine = "Guided Sky V2"
        prob: np.ndarray | None = None
        if use_onnx and self.registry is not None:
            try:
                sess = self.registry.get_session("skyseg_u2net")
                if sess is not None:
                    prob = _run_skyseg_onnx(sess, img_rgb)
                    engine = f"SkySeg U-2-Net ({self.registry.active_accelerator()})"
            except Exception:
                prob = None

        if prob is None:
            prob = _fallback_sky_prob(img_rgb, ctx)

        if cache_key:
            with self._cache_lock:
                if len(self._raw_sky_cache) > 16:
                    self._raw_sky_cache.pop(next(iter(self._raw_sky_cache)))
                self._raw_sky_cache[cache_key] = prob.copy()
        return prob, engine

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        sr = getattr(recipe, "skyReplace", None)
        if sr is None or not sr.enabled:
            return img_rgb

        h, w = img_rgb.shape[:2]
        raw_prob, engine_label = self._get_raw_sky_prob(img_rgb, ctx)
        ctx.metadata["sky_engine"] = engine_label

        # Apply Sky Sensitivity Threshold with smooth S-curve
        thresh = float(getattr(sr, "skyThreshold", 0.5))
        soft_w = 0.22
        sky_mask = np.clip((raw_prob - (thresh - soft_w * 0.5)) / max(0.05, soft_w), 0.0, 1.0)

        # Fast Guided Filter snaps the mask cleanly to pixel-exact tree leaves, roofs & hair!
        guide_gray = (0.2126 * img_rgb[..., 0] + 0.7152 * img_rgb[..., 1] + 0.0722 * img_rgb[..., 2]).astype(np.float32)
        gf_radius = max(4, int(round(min(h, w) * 0.014)))
        sky_mask = _fast_guided_filter(guide_gray, sky_mask, radius=gf_radius, eps=1.5e-3)

        # Morphological Edge Shift (shrink/expand)
        edge_shift = float(sr.edgeShift)
        if abs(edge_shift) > 1e-3:
            r = max(1, int(round(abs(edge_shift) * max(3.0, min(h, w) * 0.015))))
            k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (r * 2 + 1, r * 2 + 1))
            if edge_shift > 0:
                sky_mask = cv2.dilate(sky_mask, k)
            else:
                sky_mask = cv2.erode(sky_mask, k)

        # Edge Feather
        if sr.edgeFeather > 1e-3:
            sigma = 0.5 + float(sr.edgeFeather) * max(2.5, min(h, w) * 0.010)
            sky_mask = cv2.GaussianBlur(sky_mask, (0, 0), sigmaX=sigma)

        # Hard protection for foreground portrait subject (MODNet matte)
        subj = ctx.masks.get("subject")
        if subj is not None and subj.shape[:2] == (h, w):
            sky_mask = sky_mask * np.clip(1.0 - subj, 0.0, 1.0)

        sky_mask = np.clip(sky_mask, 0.0, 1.0).astype(np.float32)
        ctx.masks["sky"] = sky_mask

        # Visualize Sky Mask mode (bright cyan overlay on sky matte)
        if bool(getattr(sr, "visualizeMask", False)):
            cyan = np.array([0.08, 0.88, 0.96], dtype=np.float32)
            vis = img_rgb * (1.0 - sky_mask[..., None] * 0.62) + cyan[None, None, :] * (sky_mask[..., None] * 0.62)
            return np.clip(vis, 0.0, 1.0).astype(np.float32)

        opacity = float(getattr(sr, "opacity", 1.0))
        if opacity < 1e-4 or float(sky_mask.max()) < 1e-3:
            return img_rgb

        # 1. Generate or load replacement sky (with Sky Scale & Horizon Shift)
        sky_scale = float(getattr(sr, "skyScale", 1.0))
        sky_img: np.ndarray | None = None
        if sr.preset == "custom" and sr.imagePath:
            sky_img = _load_custom_sky(sr.imagePath, h, w, float(sr.horizonShift), sky_scale)
        if sky_img is None:
            preset_key = sr.preset if sr.preset != "custom" else "golden_hour"
            sky_img = _generate_procedural_sky(h, w, preset_key, float(sr.horizonShift), sky_scale)

        if sr.flipHorizontal:
            sky_img = np.ascontiguousarray(sky_img[:, ::-1, :])

        # 2. Sky Optical Defocus (Bokeh)
        if sr.skyDefocus > 1e-3:
            sigma = 0.8 + float(sr.skyDefocus) * max(4.0, min(h, w) * 0.022)
            sky_img = cv2.GaussianBlur(sky_img, (0, 0), sigmaX=sigma)

        # 3. Sky Brightness & Temperature
        if abs(sr.skyBrightness) > 1e-3:
            gain = float(2.0 ** (float(sr.skyBrightness) * 1.1))
            sky_img = np.clip(sky_img * gain, 0.0, 1.0)
        if abs(sr.skyTemp) > 1e-3:
            t = float(sr.skyTemp)
            sky_img = sky_img.copy()
            sky_img[..., 0] = np.clip(sky_img[..., 0] * (1.0 + t * 0.22), 0.0, 1.0)
            sky_img[..., 2] = np.clip(sky_img[..., 2] * (1.0 - t * 0.22), 0.0, 1.0)

        # 4. Foreground Atmospheric Relighting (separate Color Match & Exposure Match)
        fg = img_rgb.astype(np.float32, copy=True)
        rel_col = float(getattr(sr, "relightColor", sr.foregroundRelight))
        rel_exp = float(getattr(sr, "relightExposure", sr.foregroundRelight * 0.7))
        if rel_col > 1e-3 or rel_exp > 1e-3:
            sky_mean = np.mean(sky_img[: max(4, int(h * 0.65)), :, :], axis=(0, 1))
            sky_lum = float(0.2126 * sky_mean[0] + 0.7152 * sky_mean[1] + 0.0722 * sky_mean[2])
            sky_tint = np.clip(sky_mean / max(0.12, sky_lum), 0.70, 1.35)
            mood_gain = float(np.clip(0.66 + sky_lum * 0.50, 0.58, 1.14))
            tint_mult = 1.0 - rel_col * 0.50 + rel_col * 0.50 * sky_tint[None, None, :]
            exp_mult = 1.0 - rel_exp * 0.45 + rel_exp * 0.45 * mood_gain
            fg = np.clip(fg * tint_mult * exp_mult, 0.0, 1.0)

        # 5. Edge Spill Fix (decontaminate old white/blue sky fringing on tree leaves & hair edges)
        spill_fix = float(getattr(sr, "edgeSpillFix", 0.45))
        if spill_fix > 1e-3:
            edge_band = np.clip(4.0 * sky_mask * (1.0 - sky_mask), 0.0, 1.0)
            edge_band = cv2.GaussianBlur(edge_band, (0, 0), sigmaX=max(1.0, min(h, w) * 0.004))
            fg = fg * (1.0 - edge_band[..., None] * spill_fix * 0.45) + sky_img * (edge_band[..., None] * spill_fix * 0.45)

        # 6. Alpha composite sky & foreground
        m = sky_mask[..., None]
        comp = fg * (1.0 - m) + sky_img * m

        # 7. Horizon Atmospheric Haze Blend (softens hard cut along sky/ground boundary)
        hor_blend = float(getattr(sr, "horizonBlend", 0.3))
        if hor_blend > 1e-3:
            # Find soft boundary band where sky meets horizon
            blur_wide = cv2.GaussianBlur(sky_mask, (0, 0), sigmaX=max(6.0, min(h, w) * 0.032))
            horizon_band = np.clip(4.0 * blur_wide * (1.0 - blur_wide), 0.0, 1.0)
            # Exclude foreground portrait subject from horizon haze
            if subj is not None and subj.shape[:2] == (h, w):
                horizon_band = horizon_band * np.clip(1.0 - subj, 0.0, 1.0)
            # Sample lower horizon color of the replacement sky
            haze_col = np.mean(sky_img[int(h * 0.45) : int(h * 0.75), :, :], axis=(0, 1))
            haze_w = (horizon_band * hor_blend * 0.42)[..., None]
            comp = comp * (1.0 - haze_w) + haze_col[None, None, :] * haze_w

        # 8. Global Sky Opacity blend
        out = img_rgb * (1.0 - opacity) + comp * opacity
        return np.clip(out, 0.0, 1.0).astype(np.float32)
