"""Phase 21: AI Smart Culling Engine (Focus/Sharpness, Eye-Open/Blink Detection & Burst Grouping)."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
from typing import Any

import cv2
import numpy as np

from app.models.registry import ModelRegistry

# MediaPipe 468-pt landmark indices for Left & Right Eye Aspect Ratio (EAR)
_LEFT_EYE = (33, 160, 158, 133, 153, 144)
_RIGHT_EYE = (362, 385, 387, 263, 373, 380)


def _compute_dhash(gray: np.ndarray) -> int:
    """Compute 64-bit perceptual difference hash (dHash) for fast burst/duplicate clustering."""
    small = cv2.resize(gray, (9, 8), interpolation=cv2.INTER_AREA)
    diff = small[:, 1:] > small[:, :-1]
    bits = 0
    for val in diff.flatten():
        bits = (bits << 1) | int(bool(val))
    return bits


def _hamming_distance(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def _compute_sharpness_score(gray: np.ndarray, roi: tuple[int, int, int, int] | None = None) -> float:
    """
    Compute normalized sharpness score (0..100) using Laplacian variance + Sobel Tenengrad energy.
    Normalized to a consistent 512px long-edge scale so different image resolutions compare fairly.
    """
    h, w = gray.shape[:2]
    if roi is not None:
        x1, y1, x2, y2 = roi
        x1 = max(0, min(w - 4, x1))
        y1 = max(0, min(h - 4, y1))
        x2 = max(x1 + 4, min(w, x2))
        y2 = max(y1 + 4, min(h, y2))
        patch = gray[y1:y2, x1:x2]
    else:
        patch = gray

    ph, pw = patch.shape[:2]
    scale = 512.0 / max(1, max(ph, pw))
    if scale < 1.0:
        patch = cv2.resize(patch, (max(8, int(pw * scale)), max(8, int(ph * scale))), interpolation=cv2.INTER_AREA)

    f = patch.astype(np.float32) / 255.0
    lap = cv2.Laplacian(f, cv2.CV_32F, ksize=3)
    lap_var = float(np.var(lap))

    gx = cv2.Sobel(f, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(f, cv2.CV_32F, 0, 1, ksize=3)
    tenengrad = float(np.mean(gx * gx + gy * gy))

    # Map typical portrait/sharp photo energy smoothly into 0..100
    raw_energy = lap_var * 1400.0 + tenengrad * 320.0
    score = 100.0 * (1.0 - float(np.exp(-raw_energy / 8.5)))
    return float(np.clip(round(score, 1), 0.0, 100.0))


def _eye_aspect_ratio(pts: np.ndarray, idxs: tuple[int, int, int, int, int, int]) -> float:
    p1, p2, p3, p4, p5, p6 = [pts[i] for i in idxs]
    v1 = float(np.linalg.norm(p2 - p6))
    v2 = float(np.linalg.norm(p3 - p5))
    h = float(np.linalg.norm(p1 - p4))
    if h < 1e-4:
        return 0.3
    return (v1 + v2) / (2.0 * h)


def _detect_faces_and_blinks(
    bgr: np.ndarray,
    registry: ModelRegistry | None,
) -> tuple[int, bool, tuple[int, int, int, int] | None]:
    """
    Detect faces (YuNet if installed) and eye blinks (MediaPipe 468-pt FaceMesh if installed).
    Returns (face_count, eyes_closed, primary_face_roi).
    """
    if registry is None:
        return 0, False, None

    h, w = bgr.shape[:2]
    face_boxes: list[tuple[int, int, int, int]] = []

    if registry.is_installed("yunet_face_detect"):
        try:
            det = cv2.FaceDetectorYN.create(
                str(registry.model_path("yunet_face_detect")),
                "",
                (w, h),
                score_threshold=0.6,
                nms_threshold=0.3,
                top_k=10,
            )
            _, faces = det.detect(bgr)
            if faces is not None:
                for row in faces:
                    fx, fy, fw, fh = int(row[0]), int(row[1]), int(row[2]), int(row[3])
                    if fw > 16 and fh > 16:
                        face_boxes.append((max(0, fx), max(0, fy), min(w, fx + fw), min(h, fy + fh)))
        except Exception:
            pass

    if not face_boxes:
        return 0, False, None

    # Sort largest face first
    face_boxes.sort(key=lambda b: (b[2] - b[0]) * (b[3] - b[1]), reverse=True)
    primary_roi = face_boxes[0]

    eyes_closed = False
    if registry.is_installed("mediapipe_face_mesh"):
        try:
            sess = registry.get_session("mediapipe_face_mesh")
            inp_name = sess.get_inputs()[0].name
            rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
            for fx1, fy1, fx2, fy2 in face_boxes[:3]:
                bw = fx2 - fx1
                bh = fy2 - fy1
                pad = int(max(bw, bh) * 0.22)
                cx1 = max(0, fx1 - pad)
                cy1 = max(0, fy1 - pad)
                cx2 = min(w, fx2 + pad)
                cy2 = min(h, fy2 + pad)
                crop = rgb[cy1:cy2, cx1:cx2]
                if crop.size == 0:
                    continue
                resized = cv2.resize(crop, (192, 192), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
                inp_shape = sess.get_inputs()[0].shape
                if len(inp_shape) == 4 and inp_shape[1] == 3:
                    tensor = np.transpose(resized, (2, 0, 1))[None, ...]
                else:
                    tensor = resized[None, ...]
                out = sess.run(None, {inp_name: tensor})[0]
                pts = out.reshape(-1, 3)
                if pts.shape[0] >= 468:
                    pts2d = pts[:468, :2]
                    ear_l = _eye_aspect_ratio(pts2d, _LEFT_EYE)
                    ear_r = _eye_aspect_ratio(pts2d, _RIGHT_EYE)
                    if min(ear_l, ear_r) < 0.165:
                        eyes_closed = True
                        break
        except Exception:
            pass

    return len(face_boxes), eyes_closed, primary_roi


def analyze_catalog_cull(
    items: list[dict[str, Any]],
    registry: ModelRegistry | None = None,
    *,
    sharp_threshold: float = 35.0,
) -> dict[str, dict[str, Any]]:
    """
    Analyze a list of catalog items for Sharpness, Eye-Blink, and Burst/Duplicate Grouping.
    Returns mapping { assetId: cullInfoDict }.
    """
    # Deduplicate by assetId
    seen_assets: dict[str, dict[str, Any]] = {}
    for it in items:
        aid = it.get("assetId")
        if aid and aid not in seen_assets:
            seen_assets[aid] = it

    def _analyze_one(entry: tuple[str, dict[str, Any]]) -> dict[str, Any] | None:
        aid, it = entry
        img_path = Path(it.get("proxyPath") or it.get("filePath") or "")
        if not img_path.exists():
            img_path = Path(it.get("filePath") or "")
        if not img_path.exists():
            return None

        bgr = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
        if bgr is None:
            return None

        h, w = bgr.shape[:2]
        # Downscale very large images to 768px max edge for rapid batch culling
        max_edge = max(h, w)
        if max_edge > 768:
            sc = 768.0 / max_edge
            bgr = cv2.resize(bgr, (max(16, int(w * sc)), max(16, int(h * sc))), interpolation=cv2.INTER_AREA)

        gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        face_count, eyes_closed, face_roi = _detect_faces_and_blinks(bgr, registry)

        # Compute sharpness weighted toward detected face ROI when present
        global_sharp = _compute_sharpness_score(gray, None)
        if face_roi is not None:
            face_sharp = _compute_sharpness_score(gray, face_roi)
            sharpness = round(face_sharp * 0.72 + global_sharp * 0.28, 1)
        else:
            sharpness = global_sharp

        if eyes_closed:
            status = "blink"
        elif sharpness < sharp_threshold:
            status = "soft"
        else:
            status = "sharp"

        dhash = _compute_dhash(gray)
        return {
            "assetId": aid,
            "sharpness": sharpness,
            "status": status,
            "eyesClosed": eyes_closed,
            "faceCount": face_count,
            "dhash": dhash,
            "burstGroup": None,
            "burstRank": 1,
            "burstSize": 1,
        }

    entries = list(seen_assets.items())
    if len(entries) <= 1:
        analyzed = [r for r in (_analyze_one(e) for e in entries) if r is not None]
    else:
        workers = min(4, max(2, os.cpu_count() or 2), len(entries))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            analyzed = [r for r in pool.map(_analyze_one, entries) if r is not None]

    # Burst / Near-Duplicate Clustering via dHash Hamming distance <= 10
    groups: list[list[dict[str, Any]]] = []
    for rec in analyzed:
        placed = False
        for grp in groups:
            if _hamming_distance(rec["dhash"], grp[0]["dhash"]) <= 10:
                grp.append(rec)
                placed = True
                break
        if not placed:
            groups.append([rec])

    burst_idx = 0
    results: dict[str, dict[str, Any]] = {}
    for grp in groups:
        if len(grp) > 1:
            burst_idx += 1
            # Rank best frame first: penalize closed eyes, then highest sharpness
            grp.sort(key=lambda r: (0 if r["eyesClosed"] else 1, r["sharpness"]), reverse=True)
            for rank, rec in enumerate(grp, start=1):
                rec["burstGroup"] = burst_idx
                rec["burstRank"] = rank
                rec["burstSize"] = len(grp)
        for rec in grp:
            results[rec["assetId"]] = {
                "sharpness": rec["sharpness"],
                "status": rec["status"],
                "eyesClosed": rec["eyesClosed"],
                "faceCount": rec["faceCount"],
                "burstGroup": rec["burstGroup"],
                "burstRank": rec["burstRank"],
                "burstSize": rec["burstSize"],
            }

    return results
