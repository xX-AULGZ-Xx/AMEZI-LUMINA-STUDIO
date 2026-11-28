"""Phase 21: AI 2x Super-Resolution Upscale (Real-ESRGAN ONNX DirectML + Edge-Directed 2x Fallback)."""

from __future__ import annotations

import cv2
import numpy as np

from app.models.registry import ModelRegistry


def _upscale_onnx_tiled(image: np.ndarray, sess: object, tile_size: int = 256, pad: int = 16) -> np.ndarray:
    """Run tiled ONNX super-resolution and normalize output to exact 2x dimensions."""
    h, w = image.shape[:2]
    inp = sess.get_inputs()[0]  # type: ignore[attr-defined]
    out_h, out_w = h * 2, w * 2
    accum = np.zeros((out_h, out_w, 3), dtype=np.float32)
    weight = np.zeros((out_h, out_w, 1), dtype=np.float32)

    for y in range(0, h, tile_size):
        for x in range(0, w, tile_size):
            y1 = max(0, y - pad)
            x1 = max(0, x - pad)
            y2 = min(h, y + tile_size + pad)
            x2 = min(w, x + tile_size + pad)
            patch = image[y1:y2, x1:x2]
            tensor = np.transpose(patch, (2, 0, 1))[None, ...].astype(np.float32)
            pred = sess.run(None, {inp.name: tensor})[0]  # type: ignore[attr-defined]
            pred = np.transpose(np.squeeze(pred, axis=0), (1, 2, 0)).astype(np.float32)
            # If model is 4x (e.g. Real-ESRGAN-x4plus), downsample smoothly to crisp 2x target
            target_pw = (x2 - x1) * 2
            target_ph = (y2 - y1) * 2
            if pred.shape[1] != target_pw or pred.shape[0] != target_ph:
                pred = cv2.resize(pred, (target_pw, target_ph), interpolation=cv2.INTER_AREA)

            # Crop inner non-overlapping region
            cy1 = (y - y1) * 2
            cx1 = (x - x1) * 2
            cy2 = cy1 + min(tile_size, h - y) * 2
            cx2 = cx1 + min(tile_size, w - x) * 2
            accum[y * 2 : y * 2 + (cy2 - cy1), x * 2 : x * 2 + (cx2 - cx1)] += pred[cy1:cy2, cx1:cx2]
            weight[y * 2 : y * 2 + (cy2 - cy1), x * 2 : x * 2 + (cx2 - cx1)] += 1.0

    return np.clip(accum / np.maximum(weight, 1.0), 0.0, 1.0).astype(np.float32)


def upscale_2x(image: np.ndarray, registry: ModelRegistry | None = None) -> np.ndarray:
    """
    2x Super-Resolution Upscale for Pro Export Studio.
    - Uses Real-ESRGAN ONNX (DirectML GPU) if installed in ModelRegistry.
    - Otherwise uses Edge-Directed 2x Super-Resolution (Lanczos4 + multi-scale edge-gated detail restoration).
    """
    h, w = image.shape[:2]
    if h == 0 or w == 0:
        return image

    if registry is not None and registry.is_installed("realesrgan_x2plus"):
        try:
            sess = registry.get_session("realesrgan_x2plus")
            return _upscale_onnx_tiled(np.clip(image, 0.0, 1.0).astype(np.float32), sess)
        except Exception:
            pass

    # Instant High-Detail Edge-Directed 2x Super-Resolution
    up = cv2.resize(image, (w * 2, h * 2), interpolation=cv2.INTER_LANCZOS4).astype(np.float32)
    up = np.clip(up, 0.0, 1.0)

    # Multi-scale edge-gated unsharp restoration (avoids ringing on smooth skin/sky)
    lum = 0.2126 * up[..., 0] + 0.7152 * up[..., 1] + 0.0722 * up[..., 2]
    gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
    edge = np.clip((np.sqrt(gx * gx + gy * gy) - 0.03) / 0.14, 0.0, 1.0)[..., None]

    blur_fine = cv2.GaussianBlur(up, (0, 0), 1.0)
    blur_mid = cv2.GaussianBlur(up, (0, 0), 2.2)
    detail = (up - blur_fine) * 0.55 + (up - blur_mid) * 0.22
    out = np.clip(up + detail * (0.35 + 0.65 * edge), 0.0, 1.0)
    return out.astype(np.float32)
