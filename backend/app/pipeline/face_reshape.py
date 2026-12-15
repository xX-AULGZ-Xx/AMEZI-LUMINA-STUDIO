"""AI Face Reshape Stage: 468-Point 3D Face Mesh ONNX + Smooth Local Liquify (cv2.remap)."""

from __future__ import annotations

import threading
from collections import OrderedDict

import cv2
import numpy as np

from app.core.recipe import EditRecipe, FaceReshapeSettings
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.face_parse import _detect_faces_yunet
from app.pipeline.meitu_balance import (
    get_portrait_master_strength,
    meitu_curve,
    meitu_signed_curve,
)


def _apply_local_translation(
    dx_map: np.ndarray,
    dy_map: np.ndarray,
    cx: float,
    cy: float,
    tx: float,
    ty: float,
    radius: float,
    strength: float,
) -> None:
    """Smooth cosine-falloff local Liquify push from (cx, cy) toward (tx, ty)."""
    if abs(strength) < 1e-4 or radius < 2.0:
        return
    h, w = dx_map.shape
    x0 = max(0, int(cx - radius))
    x1 = min(w, int(cx + radius) + 1)
    y0 = max(0, int(cy - radius))
    y1 = min(h, int(cy + radius) + 1)
    if x1 <= x0 or y1 <= y0:
        return

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dist2 = (xx - cx) ** 2 + (yy - cy) ** 2
    r2 = radius * radius
    inside = dist2 < r2
    if not np.any(inside):
        return

    # Smooth quadratic falloff: 1 at center, 0 at boundary (zero background distortion!)
    falloff = np.zeros_like(dist2)
    u = 1.0 - dist2[inside] / r2
    falloff[inside] = u * u

    # Inverse mapping for cv2.remap: pull pixels from opposite direction of desired visual motion
    vx = (tx - cx) * strength
    vy = (ty - cy) * strength
    dx_map[y0:y1, x0:x1] -= falloff * vx
    dy_map[y0:y1, x0:x1] -= falloff * vy


def _apply_radial_scale(
    dx_map: np.ndarray,
    dy_map: np.ndarray,
    cx: float,
    cy: float,
    radius: float,
    strength: float,
) -> None:
    """Smooth radial enlargement (strength > 0) or pinch (strength < 0) centered at (cx, cy)."""
    if abs(strength) < 1e-4 or radius < 2.0:
        return
    h, w = dx_map.shape
    x0 = max(0, int(cx - radius))
    x1 = min(w, int(cx + radius) + 1)
    y0 = max(0, int(cy - radius))
    y1 = min(h, int(cy + radius) + 1)
    if x1 <= x0 or y1 <= y0:
        return

    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    rx = xx - cx
    ry = yy - cy
    dist2 = rx * rx + ry * ry
    r2 = radius * radius
    inside = dist2 < r2
    if not np.any(inside):
        return

    falloff = np.zeros_like(dist2)
    u = 1.0 - dist2[inside] / r2
    falloff[inside] = u * u * strength

    # Inverse mapping: pull inward toward center to enlarge visually
    dx_map[y0:y1, x0:x1] -= rx * falloff
    dy_map[y0:y1, x0:x1] -= ry * falloff


def _extract_landmarks_from_mesh(session, crop_rgb: np.ndarray, x0: int, y0: int) -> np.ndarray | None:
    """Run MediaPipe 468-pt ONNX model on face crop and return (468, 2) pixel coordinates."""
    ch, cw = crop_rgb.shape[:2]
    inp_meta = session.get_inputs()[0]
    shape = inp_meta.shape
    # Handle either NCHW (1,3,192,192) or NHWC (1,192,192,3)
    if len(shape) == 4 and shape[1] == 3:
        size = int(shape[2]) if isinstance(shape[2], int) else 192
        resized = cv2.resize(crop_rgb, (size, size), interpolation=cv2.INTER_LINEAR)
        tensor = np.transpose(resized, (2, 0, 1))[None, ...].astype(np.float32)
    else:
        size = int(shape[1]) if len(shape) == 4 and isinstance(shape[1], int) else 192
        resized = cv2.resize(crop_rgb, (size, size), interpolation=cv2.INTER_LINEAR)
        tensor = resized[None, ...].astype(np.float32)

    try:
        outputs = session.run(None, {inp_meta.name: tensor})
        # Find the output tensor containing 468*3 = 1404 values
        pts_raw = None
        for out in outputs:
            flat = np.asarray(out, dtype=np.float32).reshape(-1)
            if flat.size >= 468 * 3:
                pts_raw = flat[: 468 * 3].reshape(468, 3)
                break
        if pts_raw is None:
            return None
        # Normalize whether coordinates are in [0, 1] or [0, size]
        max_xy = float(np.max(np.abs(pts_raw[:, :2])))
        scale_x = cw / (float(size) if max_xy > 2.0 else 1.0)
        scale_y = ch / (float(size) if max_xy > 2.0 else 1.0)
        pts = np.empty((468, 2), dtype=np.float32)
        pts[:, 0] = x0 + pts_raw[:, 0] * scale_x
        pts[:, 1] = y0 + pts_raw[:, 1] * scale_y
        return pts
    except Exception:
        return None


def _build_geometric_face_anchors(fx: int, fy: int, fw: int, fh: int) -> dict[str, tuple[float, float]]:
    """Fallback proportional facial anchor points from a face bounding box."""
    return {
        "nose": (fx + fw * 0.50, fy + fh * 0.54),
        "l_eye": (fx + fw * 0.33, fy + fh * 0.38),
        "r_eye": (fx + fw * 0.67, fy + fh * 0.38),
        "l_cheek": (fx + fw * 0.12, fy + fh * 0.56),
        "r_cheek": (fx + fw * 0.88, fy + fh * 0.56),
        "l_jaw": (fx + fw * 0.20, fy + fh * 0.76),
        "r_jaw": (fx + fw * 0.80, fy + fh * 0.76),
        "l_zygoma": (fx + fw * 0.14, fy + fh * 0.44),
        "r_zygoma": (fx + fw * 0.86, fy + fh * 0.44),
        "l_alar": (fx + fw * 0.42, fy + fh * 0.58),
        "r_alar": (fx + fw * 0.58, fy + fh * 0.58),
        "l_mouth": (fx + fw * 0.36, fy + fh * 0.74),
        "r_mouth": (fx + fw * 0.64, fy + fh * 0.74),
        "chin": (fx + fw * 0.50, fy + fh * 0.94),
        "face_w": (float(fw), float(fh)),
    }


def _anchors_from_468(pts: np.ndarray) -> dict[str, tuple[float, float]]:
    """Map standard MediaPipe 468 landmark indices to studio reshape anchors."""
    p = lambda idx: (float(pts[idx, 0]), float(pts[idx, 1]))
    l_eye_c = ((pts[33, 0] + pts[133, 0]) * 0.5, (pts[159, 1] + pts[145, 1]) * 0.5)
    r_eye_c = ((pts[362, 0] + pts[263, 0]) * 0.5, (pts[386, 1] + pts[374, 1]) * 0.5)
    fw = max(20.0, float(np.linalg.norm(pts[454] - pts[234])))
    fh = max(20.0, float(np.linalg.norm(pts[152] - pts[10])))
    return {
        "nose": p(1),
        "l_eye": (float(l_eye_c[0]), float(l_eye_c[1])),
        "r_eye": (float(r_eye_c[0]), float(r_eye_c[1])),
        "l_cheek": p(234),
        "r_cheek": p(454),
        "l_jaw": p(172),
        "r_jaw": p(397),
        "l_zygoma": p(127),
        "r_zygoma": p(356),
        "l_alar": p(129),
        "r_alar": p(358),
        "l_mouth": p(61),
        "r_mouth": p(291),
        "chin": p(152),
        "face_w": (fw, fh),
    }


def _apply_reshape_for_anchors(
    dx_map: np.ndarray,
    dy_map: np.ndarray,
    a: dict[str, tuple[float, float]],
    fr: FaceReshapeSettings,
    master: float = 1.0,
) -> None:
    fw, fh = a["face_w"]
    nx, ny = a["nose"]

    # Meitu-Balanced Perceptual Curves + Anatomically Safe Ceilings
    s_slim = meitu_curve(fr.faceSlim, 1.35, 0.105) * master
    s_jaw = meitu_curve(fr.jawline, 1.35, 0.115) * master
    s_cheek = meitu_curve(fr.cheekbone, 1.35, 0.095) * master
    s_eye = meitu_curve(fr.eyeEnlarge, 1.35, 0.145) * master
    s_nose = meitu_curve(fr.noseSlim, 1.35, 0.175) * master
    s_smile = meitu_curve(fr.smile, 1.35, 1.0) * master
    s_chin = meitu_signed_curve(fr.chinLength, 1.35, 1.0) * master

    if s_slim > 1e-4:
        # 4-point continuous jawline contour (zygoma -> mid-cheek -> gonial jaw -> pre-chin) for smooth V-line
        r_mid = fw * 0.42
        _apply_local_translation(dx_map, dy_map, a["l_cheek"][0], a["l_cheek"][1], nx, ny, r_mid, s_slim * 0.85)
        _apply_local_translation(dx_map, dy_map, a["r_cheek"][0], a["r_cheek"][1], nx, ny, r_mid, s_slim * 0.85)
        # Blend intermediate jaw point to eliminate cheek-to-jaw lumpiness
        lj_mid_x = 0.5 * (a["l_cheek"][0] + a["l_jaw"][0])
        lj_mid_y = 0.5 * (a["l_cheek"][1] + a["l_jaw"][1])
        rj_mid_x = 0.5 * (a["r_cheek"][0] + a["r_jaw"][0])
        rj_mid_y = 0.5 * (a["r_cheek"][1] + a["r_jaw"][1])
        _apply_local_translation(dx_map, dy_map, lj_mid_x, lj_mid_y, nx, ny + fh * 0.08, fw * 0.34, s_slim * 0.45)
        _apply_local_translation(dx_map, dy_map, rj_mid_x, rj_mid_y, nx, ny + fh * 0.08, fw * 0.34, s_slim * 0.45)

    if s_jaw > 1e-4:
        r = fw * 0.36
        _apply_local_translation(dx_map, dy_map, a["l_jaw"][0], a["l_jaw"][1], nx, ny, r, s_jaw * 0.85)
        _apply_local_translation(dx_map, dy_map, a["r_jaw"][0], a["r_jaw"][1], nx, ny, r, s_jaw * 0.85)
        # Pre-chin taper for continuous Meitu V-shape
        cx_chin, cy_chin = a["chin"]
        _apply_local_translation(
            dx_map, dy_map, 0.55 * a["l_jaw"][0] + 0.45 * cx_chin, 0.55 * a["l_jaw"][1] + 0.45 * cy_chin,
            cx_chin, cy_chin, fw * 0.28, s_jaw * 0.40,
        )
        _apply_local_translation(
            dx_map, dy_map, 0.55 * a["r_jaw"][0] + 0.45 * cx_chin, 0.55 * a["r_jaw"][1] + 0.45 * cy_chin,
            cx_chin, cy_chin, fw * 0.28, s_jaw * 0.40,
        )

    if s_cheek > 1e-4:
        r = fw * 0.30
        _apply_local_translation(dx_map, dy_map, a["l_zygoma"][0], a["l_zygoma"][1], nx, ny, r, s_cheek)
        _apply_local_translation(dx_map, dy_map, a["r_zygoma"][0], a["r_zygoma"][1], nx, ny, r, s_cheek)

    if s_eye > 1e-4:
        r = fw * 0.20
        _apply_radial_scale(dx_map, dy_map, a["l_eye"][0], a["l_eye"][1], r, s_eye)
        _apply_radial_scale(dx_map, dy_map, a["r_eye"][0], a["r_eye"][1], r, s_eye)

    if s_nose > 1e-4:
        r = fw * 0.16
        _apply_local_translation(dx_map, dy_map, a["l_alar"][0], a["l_alar"][1], nx, a["l_alar"][1], r, s_nose)
        _apply_local_translation(dx_map, dy_map, a["r_alar"][0], a["r_alar"][1], nx, a["r_alar"][1], r, s_nose)

    if s_smile > 1e-4:
        r = fw * 0.18
        lift = fh * 0.038 * s_smile
        out_x = fw * 0.022 * s_smile
        lx, ly = a["l_mouth"]
        rx, ry = a["r_mouth"]
        _apply_local_translation(dx_map, dy_map, lx, ly, lx - out_x, ly - lift, r, 1.0)
        _apply_local_translation(dx_map, dy_map, rx, ry, rx + out_x, ry - lift, r, 1.0)

    if abs(s_chin) > 1e-4:
        r = fw * 0.32
        cx, cy = a["chin"]
        shift_y = fh * 0.050 * s_chin
        _apply_local_translation(dx_map, dy_map, cx, cy, cx, cy + shift_y, r, 1.0)


class FaceReshapeStage(PipelineStage):
    id = "face_reshape"
    version = "2.0"

    def __init__(self, registry: ModelRegistry) -> None:
        self.registry = registry
        self._landmark_cache: OrderedDict[tuple[str, int, int], list[dict[str, tuple[float, float]]]] = OrderedDict()
        self._cache_lock = threading.Lock()

    def clear_cache(self) -> None:
        with self._cache_lock:
            self._landmark_cache.clear()

    def _resolve_anchors(
        self,
        img_rgb: np.ndarray,
        ctx: PipelineContext,
    ) -> list[dict[str, tuple[float, float]]]:
        h, w = img_rgb.shape[:2]
        cache_key = (ctx.image_hash, h, w) if ctx.image_hash else None
        if cache_key is not None:
            with self._cache_lock:
                hit = self._landmark_cache.get(cache_key)
                if hit is not None:
                    self._landmark_cache.move_to_end(cache_key)
                    return hit

        boxes = _detect_faces_yunet(self.registry, img_rgb, ctx=ctx) if self.registry is not None else []
        if not boxes:
            skin = ctx.masks.get("skin")
            if skin is not None and float(skin.max()) > 0.3:
                ys, xs = np.where(skin > 0.35)
                if len(xs) > 32:
                    boxes = [(int(xs.min()), int(ys.min()), int(xs.max() - xs.min()), int(ys.max() - ys.min()))]
        if not boxes:
            return []

        mesh_session = self.registry.get_session("mediapipe_face_mesh") if self.registry is not None else None
        resolved: list[dict[str, tuple[float, float]]] = []
        for fx, fy, fw, fh in boxes:
            anchors = None
            if mesh_session is not None:
                cx, cy = fx + fw * 0.5, fy + fh * 0.5
                side = max(fw, fh) * 1.45
                x0 = max(0, int(round(cx - side * 0.5)))
                y0 = max(0, int(round(cy - side * 0.5)))
                x1 = min(w, int(round(cx + side * 0.5)))
                y1 = min(h, int(round(cy + side * 0.5)))
                if x1 - x0 >= 16 and y1 - y0 >= 16:
                    pts = _extract_landmarks_from_mesh(mesh_session, img_rgb[y0:y1, x0:x1], x0, y0)
                    if pts is not None:
                        anchors = _anchors_from_468(pts)
            if anchors is None:
                anchors = _build_geometric_face_anchors(fx, fy, fw, fh)
            resolved.append(anchors)

        if cache_key is not None and resolved:
            with self._cache_lock:
                self._landmark_cache[cache_key] = resolved
                self._landmark_cache.move_to_end(cache_key)
                while len(self._landmark_cache) > 24:
                    self._landmark_cache.popitem(last=False)
        return resolved

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        fr = recipe.faceReshape
        if not fr.enabled:
            return img_rgb
        master = get_portrait_master_strength(recipe)
        if master <= 1e-4:
            return img_rgb
        if not any(
            abs(v) > 1e-4
            for v in (fr.faceSlim, fr.jawline, fr.cheekbone, fr.eyeEnlarge, fr.noseSlim, fr.smile, fr.chinLength)
        ):
            return img_rgb

        h, w = img_rgb.shape[:2]
        anchors_list = self._resolve_anchors(img_rgb, ctx)
        if not anchors_list:
            return img_rgb

        dx_map = np.zeros((h, w), dtype=np.float32)
        dy_map = np.zeros((h, w), dtype=np.float32)
        for anchors in anchors_list:
            _apply_reshape_for_anchors(dx_map, dy_map, anchors, fr, master=master)

        # Background-Safe Warp Guard: smoothly attenuate face warp outside dilated subject silhouette
        subj = ctx.masks.get("subject")
        if subj is not None and subj.shape[:2] == (h, w) and float((subj < 0.05).mean()) > 0.04:
            k_dil = max(9, min(31, int(round(min(h, w) * 0.014)) | 1))
            dil = cv2.dilate(
                np.clip(subj, 0.0, 1.0).astype(np.float32),
                cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_dil, k_dil)),
            )
            bg_guard = cv2.GaussianBlur(dil, (0, 0), sigmaX=max(6.0, min(h, w) * 0.012))
            dx_map *= bg_guard
            dy_map *= bg_guard

        grid_y, grid_x = np.mgrid[0:h, 0:w].astype(np.float32)
        map_x = grid_x + dx_map
        map_y = grid_y + dy_map
        warped = cv2.remap(
            img_rgb.astype(np.float32),
            map_x,
            map_y,
            interpolation=cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_REFLECT_101,
        )
        # Phase 38: Zero-Soften Warp — preserve bit-exact original pixels where displacement is negligible
        disp = np.hypot(dx_map, dy_map)
        warp_w = np.clip((disp - 0.02) / 0.23, 0.0, 1.0)[..., None]
        # Save exact warp state so HDR linear highlight headroom (excess > 1.0) reuses it in 0ms!
        ctx.metadata["face_reshape_warp"] = (map_x, map_y, warp_w)
        blended = img_rgb.astype(np.float32) * (1.0 - warp_w) + warped * warp_w
        return np.clip(blended, 0.0, 1.0)


def apply_face_reshape_to_excess(excess: np.ndarray, ctx: PipelineContext) -> np.ndarray:
    """Reuse the exact FaceReshapeStage warp field on 16-bit HDR highlight headroom (zero duplicate ONNX!)."""
    warp_state = ctx.metadata.get("face_reshape_warp")
    if warp_state is None:
        return excess
    map_x, map_y, warp_w = warp_state
    if excess.shape[:2] != map_x.shape[:2]:
        return excess
    warped_ex = cv2.remap(
        excess.astype(np.float32),
        map_x,
        map_y,
        interpolation=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_REFLECT_101,
    )
    return np.maximum(excess * (1.0 - warp_w) + warped_ex * warp_w, 0.0).astype(np.float32, copy=False)
