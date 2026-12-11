"""Geometry Stage: Non-destructive Rotate 90°, Flip H/V, Straighten, and Normalized Crop."""

from __future__ import annotations

import cv2
import numpy as np

from app.core.lens_profiles import resolve_lens_correction_params
from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, PipelineStage


class GeometryStage(PipelineStage):
    id = "geometry"
    version = "1.1"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        crop = recipe.crop
        out = img_rgb

        # 1. Orthogonal 90-degree clockwise rotations (0, 1=90° CW, 2=180°, 3=270° CW)
        rot90 = int(getattr(crop, "rotate90", 0) or 0) % 4
        if rot90 != 0:
            out = np.ascontiguousarray(np.rot90(out, k=-rot90))

        # 2. Horizontal / Vertical Flip
        if getattr(crop, "flipH", False):
            out = np.ascontiguousarray(cv2.flip(out, 1))
        if getattr(crop, "flipV", False):
            out = np.ascontiguousarray(cv2.flip(out, 0))

        h, w = out.shape[:2]

        # 3. Fine Straighten rotation around image center
        if abs(crop.angleDeg) > 1e-3:
            center = (w / 2.0, h / 2.0)
            mat = cv2.getRotationMatrix2D(center, crop.angleDeg, 1.0)
            out = cv2.warpAffine(
                out,
                mat,
                (w, h),
                flags=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_REFLECT_101,
            )

        # 3b. Lens Profile Corrections + Manual Lens Distortion & Upright Perspective Transform
        lt = getattr(recipe, "lensTransform", None)
        prof_k1 = 0.0
        prof_k2 = 0.0
        if lt is not None and getattr(lt, "profileEnabled", False):
            dist_mult = float(getattr(lt, "profileDistortion", 100.0)) / 100.0
            if dist_mult > 1e-4:
                lp = resolve_lens_correction_params(
                    getattr(lt, "profileId", "auto"),
                    lens_model=ctx.metadata.get("lens_model"),
                    camera_model=ctx.metadata.get("camera_model"),
                    focal_length=ctx.metadata.get("focal_length"),
                    aperture=ctx.metadata.get("aperture"),
                )
                prof_k1 = float(lp["k1"]) * dist_mult
                prof_k2 = float(lp["k2"]) * dist_mult

        if lt is not None and (
            abs(prof_k1) > 1e-5
            or abs(prof_k2) > 1e-5
            or abs(lt.distortion) > 1e-3
            or abs(lt.vertical) > 1e-3
            or abs(lt.horizontal) > 1e-3
            or abs(lt.aspect) > 1e-3
            or abs(lt.scale - 100.0) > 1e-3
        ):
            yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
            px = (xx / max(1.0, float(w - 1)) - 0.5) * 2.0
            py = (yy / max(1.0, float(h - 1)) - 0.5) * 2.0

            auto_scale = 1.0
            if abs(prof_k1) > 1e-5 or abs(prof_k2) > 1e-5:
                def _max_extent(s: float) -> float:
                    inv = 1.0 / s
                    m = 0.0
                    for i in range(9):
                        yv = i / 8.0
                        r2_s = (1.0 + yv * yv) * inv * inv
                        ext = inv * abs(1.0 + prof_k1 * r2_s + prof_k2 * r2_s * r2_s)
                        if ext > m:
                            m = ext
                    return m

                if _max_extent(1.0) > 1.0:
                    lo, hi = 1.0, 1.6
                    for _ in range(16):
                        mid = 0.5 * (lo + hi)
                        if _max_extent(mid) > 1.0:
                            lo = mid
                        else:
                            hi = mid
                    auto_scale = min(1.6, hi * 1.003)

            sc = max(0.5, min(1.8, (float(lt.scale) / 100.0) * auto_scale))
            px = px / sc
            py = py / sc

            asp = float(lt.aspect) / 100.0
            if abs(asp) > 1e-4:
                px = px * (1.0 + asp * 0.25)
                py = py * (1.0 - asp * 0.25)

            v_tilt = (float(lt.vertical) / 100.0) * 0.35
            h_tilt = (float(lt.horizontal) / 100.0) * 0.35
            if abs(v_tilt) > 1e-4 or abs(h_tilt) > 1e-4:
                denom = np.maximum(0.35, 1.0 + py * v_tilt + px * h_tilt)
                px = px / denom
                py = py / denom

            k1_total = (float(lt.distortion) / 100.0) * 0.28 + prof_k1
            if abs(k1_total) > 1e-5 or abs(prof_k2) > 1e-5:
                r2 = px * px + py * py
                rad = 1.0 + k1_total * r2 + prof_k2 * (r2 * r2)
                px = px * rad
                py = py * rad

            map_x = (px * 0.5 + 0.5) * float(w - 1)
            map_y = (py * 0.5 + 0.5) * float(h - 1)
            out = cv2.remap(
                out,
                map_x.astype(np.float32),
                map_y.astype(np.float32),
                interpolation=cv2.INTER_CUBIC,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=(0.0, 0.0, 0.0),
            )

        # 4. Normalized Crop [x, y, w, h]
        if crop.x > 1e-4 or crop.y > 1e-4 or crop.w < 0.9999 or crop.h < 0.9999:
            x0 = max(0, min(w - 1, int(round(crop.x * w))))
            y0 = max(0, min(h - 1, int(round(crop.y * h))))
            cw = max(1, int(round(crop.w * w)))
            ch = max(1, int(round(crop.h * h)))
            x1 = min(w, x0 + cw)
            y1 = min(h, y0 + ch)
            if x1 > x0 and y1 > y0:
                out = out[y0:y1, x0:x1].copy()

        # Preserve unclipped Linear RAW highlight headroom (> 1.0) when running before ColorToneStage!
        if ctx.metadata.get("is_linear_raw"):
            return np.maximum(out, 0.0).astype(np.float32, copy=False)
        return np.clip(out, 0.0, 1.0).astype(np.float32, copy=False)
