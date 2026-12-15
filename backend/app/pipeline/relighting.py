"""Phase 22B: 3D Studio Relighting Stage (Subject 3D Normal Field + Key Light, Rim Edge Light & Ambient Fill)."""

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


class RelightingStage(PipelineStage):
    """
    3D Studio Relighting for Portraits:
    - Estimates a smooth 3D convex surface normal field (Nx, Ny, Nz) from the MODNet subject silhouette
      distance field + subtle luminance relief so directional light wraps naturally across the subject.
    - Key Light: Interactive 3D directional studio softbox/spotlight with color temp & softness wrap.
    - Rim Light: Grazing edge backlight along the subject silhouette & hair edge.
    - Ambient Fill: Lifts or deepens shadow side for High-Key or Low-Key studio contrast.
    """

    id = "relighting"
    version = "1.0"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        rl = getattr(recipe, "relighting", None)
        if rl is None or not rl.enabled:
            return img_rgb

        if rl.keyIntensity < 1e-4 and rl.rimIntensity < 1e-4 and abs(rl.fillIntensity) < 1e-4:
            return img_rgb

        h, w = img_rgb.shape[:2]
        out = img_rgb.astype(np.float32, copy=True)

        subj = ctx.masks.get("subject")
        if subj is None or subj.shape[:2] != (h, w):
            # Fallback soft oval subject mask if MODNet matte not present
            yy0, xx0 = np.mgrid[0:h, 0:w].astype(np.float32)
            subj = np.exp(-(((xx0 / max(1, w) - 0.5) / 0.35) ** 2 + ((yy0 / max(1, h) - 0.5) / 0.45) ** 2)).astype(np.float32)
        else:
            subj = np.clip(subj, 0.0, 1.0).astype(np.float32)

        # 1. Build smooth 3D height field from subject silhouette distance transform + soft luminance relief
        subj_bin = (subj > 0.35).astype(np.uint8)
        dist = cv2.distanceTransform(subj_bin, cv2.DIST_L2, 5).astype(np.float32)
        max_d = float(dist.max())
        if max_d > 1e-3:
            dome = np.sqrt(np.clip(dist / max_d, 0.0, 1.0))
        else:
            dome = subj.copy()

        sigma_n = max(3.0, min(h, w) * 0.035)
        dome_smooth = cv2.GaussianBlur(dome, (0, 0), sigmaX=sigma_n)

        lum = 0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]
        lum_smooth = cv2.GaussianBlur(lum, (0, 0), sigmaX=max(2.0, min(h, w) * 0.012))
        height_field = dome_smooth * 0.82 + lum_smooth * 0.18

        gx = cv2.Sobel(height_field, cv2.CV_32F, 1, 0, ksize=5)
        gy = cv2.Sobel(height_field, cv2.CV_32F, 0, 1, ksize=5)
        # Scale normal XY tilt so edges curve naturally toward +/- X, +/- Y
        nx = -gx * 2.4
        ny = -gy * 2.4
        nz = np.full((h, w), 0.65, dtype=np.float32)
        n_len = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
        nx /= n_len
        ny /= n_len
        nz /= n_len

        # Normalized pixel coordinates
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        ux = xx / max(1.0, float(w - 1))
        uy = yy / max(1.0, float(h - 1))

        # 2. Directional 3D Key Light
        if rl.keyIntensity > 1e-4:
            lx = float(rl.lightX) - ux
            ly = float(rl.lightY) - uy
            lz = np.full((h, w), 0.55, dtype=np.float32)
            l_len = np.sqrt(lx * lx + ly * ly + lz * lz) + 1e-6
            lx /= l_len
            ly /= l_len
            lz /= l_len

            ndotl = nx * lx + ny * ly + nz * lz
            # Wrap diffuse shading controlled by softness (0.1 = hard dramatic, 1.0 = wide softbox)
            wrap = 0.15 + float(rl.softness) * 0.85
            diffuse = np.clip((ndotl + wrap) / (1.0 + wrap), 0.0, 1.0)
            # Distance falloff from light source position
            dist_sq = (ux - float(rl.lightX)) ** 2 + (uy - float(rl.lightY)) ** 2
            falloff = np.exp(-dist_sq / (0.35 + float(rl.softness) * 1.45))
            light_map = diffuse * (0.45 + 0.55 * falloff)

            key_col = _hex_to_rgb01(rl.keyColor, (1.0, 0.96, 0.90))
            k_str = float(rl.keyIntensity)
            # Highlight-protection guard: softly compress positive key boost on already-bright skin highlights
            luma_in = (0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2]).astype(np.float32)
            hi_t = np.clip((luma_in - 0.75) / 0.23, 0.0, 1.0)
            hi_guard = 1.0 - 0.55 * (hi_t * hi_t * (3.0 - 2.0 * hi_t))
            raw_delta = (light_map - 0.35) * (k_str * 1.05)
            guarded_delta = np.where(raw_delta > 0.0, raw_delta * hi_guard, raw_delta)
            gain = 1.0 + guarded_delta
            gain_rgb = (1.0 - k_str * 0.32) + (gain[..., None] - (1.0 - k_str * 0.32)) * key_col[None, None, :]
            gain_rgb = np.clip(gain_rgb, 0.50, 1.68)

            # Apply smoothly weighted by subject mask (subtle 20% spill on background for realism)
            subj_w = (0.15 + 0.85 * subj)[..., None]
            lit = np.clip(out * gain_rgb, 0.0, 1.0)
            out = out * (1.0 - subj_w) + lit * subj_w

        # 3. Grazing Silhouette Rim Light
        if rl.rimIntensity > 1e-4:
            # Rim band: pixels inside subject near the outer silhouette boundary
            erode_r = max(3, int(round(min(h, w) * 0.025)) | 1)
            kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (erode_r, erode_r))
            inner = cv2.erode(subj, kernel)
            rim_band = np.clip(subj - inner, 0.0, 1.0)
            rim_band = cv2.GaussianBlur(rim_band, (0, 0), sigmaX=max(2.0, min(h, w) * 0.012))
            # Bias rim light slightly toward the light side so it feels physically motivated
            side_bias = np.clip(
                0.55 + 0.45 * ((ux - 0.5) * (float(rl.lightX) - 0.5) * 4.0 + (uy - 0.5) * (float(rl.lightY) - 0.5) * 4.0),
                0.25,
                1.0,
            )
            rim_col = _hex_to_rgb01(rl.rimColor, (1.0, 0.85, 0.66))
            rim_add = (rim_band * side_bias * float(rl.rimIntensity) * 0.95)[..., None] * rim_col[None, None, :]
            # Screen-style additive glow so highlights don't clip harshly
            out = np.clip(out + rim_add * (1.0 - out * 0.55), 0.0, 1.0)

        # 4. Ambient Fill (lift or deepen shadows on the subject)
        if abs(rl.fillIntensity) > 1e-4:
            fill = float(rl.fillIntensity)
            lum_now = (0.2126 * out[..., 0] + 0.7152 * out[..., 1] + 0.0722 * out[..., 2])[..., None]
            shadow_w = np.clip(1.0 - lum_now, 0.0, 1.0) ** 1.4
            subj_m = subj[..., None]
            if fill > 0:
                out = np.clip(out + shadow_w * subj_m * (fill * 0.55), 0.0, 1.0)
            else:
                out = np.clip(out * (1.0 + shadow_w * subj_m * (fill * 0.65)), 0.0, 1.0)

        return np.clip(out, 0.0, 1.0).astype(np.float32)
