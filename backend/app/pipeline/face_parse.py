"""Phase 87 Pro Portrait AI Parsing & Matting Engine:
- Fast O(N) Edge-Aware Guided Filter (snaps AI mattes to crisp RGB edges in ~8ms)
- 2-Stage Softmax BiSeNet Face Parsing with Post-Feather Anti-Bleed Exclusion
- Optional 1024px BRIA RMBG-1.4 FP16 Matting (auto-preferred over MODNet when installed)
- Anti-Prop-Bleed Seeded Connected-Component Body Skin Extension (MAD Lab + Hue Guard + Guided Filter)
- Auto Multi-Person Spatial Isolation (YuNet left-to-right Voronoi partitioning)
"""

from __future__ import annotations

import threading

import cv2
import numpy as np

# Silence harmless OpenCV 4.10+ DNN "setPreferableTarget Targets are not supported" warnings
try:
    if hasattr(cv2, "utils") and hasattr(cv2.utils, "logging"):
        cv2.utils.logging.setLogLevel(cv2.utils.logging.LOG_LEVEL_ERROR)
except Exception:
    pass

from app.core.recipe import EditRecipe
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext, PipelineStage

try:
    cv2.setLogLevel(0)
except Exception:
    pass

# Standard CelebAMask-HQ / BiSeNet 19-class labels
# 1: skin, 2: l_brow, 3: r_brow, 4: l_eye, 5: r_eye, 10: nose, 11: mouth/teeth, 12: u_lip, 13: l_lip, 14: neck, 17: hair


# ---------------------------------------------------------------------------
# Fast O(N) Edge-Aware Guided Filter (He et al. 2013 / Fast Guided Filter 2015)
# ---------------------------------------------------------------------------

def guided_filter_matte(
    guide_rgb: np.ndarray,
    src_matte: np.ndarray,
    radius: int = 10,
    eps: float = 2.5e-4,
) -> np.ndarray:
    """Snap a soft float32 [0..1] AI matte cleanly to real RGB edges using Fast Guided Filter."""
    h, w = src_matte.shape[:2]
    if h < 16 or w < 16 or float(src_matte.max()) < 1e-4:
        return np.clip(src_matte, 0.0, 1.0).astype(np.float32)

    # Grayscale luminance guide (fast, sharp edge response, ~6-8ms at 1024px)
    I_full = (
        0.299 * guide_rgb[..., 0] + 0.587 * guide_rgb[..., 1] + 0.114 * guide_rgb[..., 2]
    ).astype(np.float32)
    p_full = np.clip(src_matte, 0.0, 1.0).astype(np.float32)

    # 2x fast downsample for large images (> 900px) with full-res linear coefficients
    sub = 2 if max(h, w) > 900 else 1
    if sub > 1:
        sw, sh = max(16, w // sub), max(16, h // sub)
        I = cv2.resize(I_full, (sw, sh), interpolation=cv2.INTER_AREA)
        p = cv2.resize(p_full, (sw, sh), interpolation=cv2.INTER_AREA)
        r = max(2, radius // sub)
    else:
        I, p, r = I_full, p_full, max(2, radius)

    ksize = (2 * r + 1, 2 * r + 1)
    mean_I = cv2.boxFilter(I, cv2.CV_32F, ksize)
    mean_p = cv2.boxFilter(p, cv2.CV_32F, ksize)
    corr_I = cv2.boxFilter(I * I, cv2.CV_32F, ksize)
    corr_Ip = cv2.boxFilter(I * p, cv2.CV_32F, ksize)

    var_I = np.maximum(0.0, corr_I - mean_I * mean_I)
    cov_Ip = corr_Ip - mean_I * mean_p

    a = cov_Ip / (var_I + eps)
    b = mean_p - a * mean_I

    mean_a = cv2.boxFilter(a, cv2.CV_32F, ksize)
    mean_b = cv2.boxFilter(b, cv2.CV_32F, ksize)

    if sub > 1:
        mean_a = cv2.resize(mean_a, (w, h), interpolation=cv2.INTER_LINEAR)
        mean_b = cv2.resize(mean_b, (w, h), interpolation=cv2.INTER_LINEAR)

    q = mean_a * I_full + mean_b
    return np.clip(q, 0.0, 1.0).astype(np.float32)


def guided_filter_rgb(
    img_rgb: np.ndarray,
    radius: int = 8,
    eps: float = 2.5e-3,
) -> np.ndarray:
    """Float32 self-guided edge-preserving filter for zero-halo Frequency Separation."""
    h, w = img_rgb.shape[:2]
    if h < 16 or w < 16:
        return img_rgb.astype(np.float32, copy=True)

    I_full = (
        0.299 * img_rgb[..., 0] + 0.587 * img_rgb[..., 1] + 0.114 * img_rgb[..., 2]
    ).astype(np.float32)

    sub = 2 if max(h, w) > 900 else 1
    if sub > 1:
        sw, sh = max(16, w // sub), max(16, h // sub)
        I = cv2.resize(I_full, (sw, sh), interpolation=cv2.INTER_AREA)
        src = cv2.resize(img_rgb.astype(np.float32), (sw, sh), interpolation=cv2.INTER_AREA)
        r = max(2, radius // sub)
    else:
        I = I_full
        src = img_rgb.astype(np.float32)
        r = max(2, radius)

    ksize = (2 * r + 1, 2 * r + 1)
    mean_I = cv2.boxFilter(I, cv2.CV_32F, ksize)
    var_I = np.maximum(0.0, cv2.boxFilter(I * I, cv2.CV_32F, ksize) - mean_I * mean_I)
    denom = var_I + eps

    out = np.empty((h, w, 3), dtype=np.float32)
    for c in range(3):
        pc = src[..., c]
        mean_p = cv2.boxFilter(pc, cv2.CV_32F, ksize)
        cov_Ip = cv2.boxFilter(I * pc, cv2.CV_32F, ksize) - mean_I * mean_p
        a = cov_Ip / denom
        b = mean_p - a * mean_I
        mean_a = cv2.boxFilter(a, cv2.CV_32F, ksize)
        mean_b = cv2.boxFilter(b, cv2.CV_32F, ksize)
        if sub > 1:
            mean_a = cv2.resize(mean_a, (w, h), interpolation=cv2.INTER_LINEAR)
            mean_b = cv2.resize(mean_b, (w, h), interpolation=cv2.INTER_LINEAR)
        out[..., c] = mean_a * I_full + mean_b

    return np.clip(out, 0.0, 1.0).astype(np.float32)


# ---------------------------------------------------------------------------
# Multi-Person Detection & Spatial Isolation
# ---------------------------------------------------------------------------

def _detect_faces_yunet(
    registry: ModelRegistry,
    img_rgb: np.ndarray,
    ctx: PipelineContext | None = None,
) -> list[tuple[int, int, int, int]]:
    """Detect face bounding boxes (x, y, w, h) sorted left-to-right using OpenCV YuNet ONNX."""
    if ctx is not None and "face_boxes" in ctx.metadata:
        return ctx.metadata["face_boxes"]
    if not registry.is_installed("yunet_face_detect"):
        return []
    model_path = str(registry.model_path("yunet_face_detect"))
    h, w = img_rgb.shape[:2]
    scale = min(1.0, 640.0 / max(h, w))
    dw, dh = max(32, int(round(w * scale))), max(32, int(round(h * scale)))
    u8_bgr = cv2.cvtColor(
        cv2.resize(np.clip(img_rgb * 255.0, 0, 255).astype(np.uint8), (dw, dh), interpolation=cv2.INTER_AREA),
        cv2.COLOR_RGB2BGR,
    )
    try:
        detector = cv2.FaceDetectorYN.create(model_path, "", (dw, dh), score_threshold=0.65, nms_threshold=0.3)
        _, faces = detector.detect(u8_bgr)
        boxes: list[tuple[int, int, int, int]] = []
        if faces is not None and len(faces) > 0:
            for f in faces:
                fx, fy, fw, fh = f[:4]
                boxes.append((int(fx / scale), int(fy / scale), int(fw / scale), int(fh / scale)))
        # Sort consistently left-to-right by face center X so Person 1, Person 2... are deterministic
        boxes.sort(key=lambda b: b[0] + b[2] * 0.5)
        if ctx is not None:
            ctx.metadata["face_boxes"] = boxes
        return boxes
    except Exception:
        return []


def detect_people_info(
    registry: ModelRegistry,
    img_rgb: np.ndarray,
    ctx: PipelineContext | None = None,
) -> list[dict[str, float | int]]:
    """Return normalized face boxes sorted left-to-right for the UI Multi-Person Picker."""
    h, w = img_rgb.shape[:2]
    boxes = _detect_faces_yunet(registry, img_rgb, ctx=ctx)
    out: list[dict[str, float | int]] = []
    for idx, (fx, fy, fw, fh) in enumerate(boxes):
        out.append(
            {
                "index": idx,
                "x": round(fx / max(1, w), 4),
                "y": round(fy / max(1, h), 4),
                "w": round(fw / max(1, w), 4),
                "h": round(fh / max(1, h), 4),
                "cx": round((fx + fw * 0.5) / max(1, w), 4),
                "cy": round((fy + fh * 0.5) / max(1, h), 4),
            }
        )
    return out


def build_person_spatial_mask(
    h: int,
    w: int,
    boxes: list[tuple[int, int, int, int]],
    person_index: int,
) -> np.ndarray:
    """Build a smooth [0..1] Voronoi spatial weight isolating `person_index` from other people."""
    if person_index < 0 or person_index >= len(boxes) or len(boxes) <= 1:
        return np.ones((h, w), dtype=np.float32)

    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    # Use horizontal-weighted distance (people stand side-by-side; torso extends downward from face)
    dists: list[np.ndarray] = []
    for fx, fy, fw, fh in boxes:
        cx = fx + fw * 0.5
        cy = fy + fh * 1.15
        dx = (xx - cx) / max(24.0, fw * 1.1)
        dy = (yy - cy) / max(48.0, fh * 3.2)
        dists.append(np.sqrt(dx * dx + dy * dy))

    d_target = dists[person_index]
    d_other = np.minimum.reduce([d for i, d in enumerate(dists) if i != person_index])
    # Smooth transition across midpoint between target person and nearest neighbor
    margin = d_other - d_target
    weight = 1.0 / (1.0 + np.exp(-np.clip(margin * 6.0, -20.0, 20.0)))
    return np.clip(weight, 0.0, 1.0).astype(np.float32)


def _derive_under_eye_mask(eyes_mask: np.ndarray, skin_mask: np.ndarray) -> np.ndarray:
    """Derive a soft crescent mask directly underneath detected eyes, restricted to skin."""
    if float(eyes_mask.max()) < 1e-3:
        return np.zeros_like(eyes_mask)
    ys, xs = np.where(eyes_mask > 0.35)
    if len(ys) == 0:
        return np.zeros_like(eyes_mask)
    eye_h = max(4, int(ys.max() - ys.min()))
    shift_y = max(3, int(round(eye_h * 0.85)))
    h, w = eyes_mask.shape[:2]
    shifted = np.zeros_like(eyes_mask)
    if shift_y < h:
        shifted[shift_y:, :] = eyes_mask[: h - shift_y, :]
    k = max(3, (eye_h // 2) | 1)
    k = min(k, 21)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))
    dilated = cv2.dilate(shifted, kernel)
    under = np.clip(dilated * (1.0 - eyes_mask) * skin_mask, 0.0, 1.0)
    under = cv2.GaussianBlur(under, (0, 0), sigmaX=max(2.0, eye_h * 0.35))
    return np.clip(under, 0.0, 1.0)


def _fallback_skin_masks(img_rgb: np.ndarray) -> dict[str, np.ndarray]:
    """Deterministic skin-tone segmentation fallback when BiSeNet ONNX weights are not downloaded."""
    u8_rgb = np.clip(img_rgb * 255.0, 0, 255).astype(np.uint8)
    ycrcb = cv2.cvtColor(u8_rgb, cv2.COLOR_RGB2YCrCb)
    hsv = cv2.cvtColor(u8_rgb, cv2.COLOR_RGB2HSV)

    mask_ycrcb = cv2.inRange(ycrcb, np.array([0, 133, 77]), np.array([255, 173, 127]))
    mask_hsv = cv2.inRange(hsv, np.array([0, 25, 45]), np.array([25, 220, 255]))
    skin = cv2.bitwise_and(mask_ycrcb, mask_hsv).astype(np.float32) / 255.0
    skin = guided_filter_matte(img_rgb, skin, radius=6, eps=1.5e-3)

    h, w = img_rgb.shape[:2]
    empty = np.zeros((h, w), dtype=np.float32)
    return {
        "skin": skin,
        "face_skin": skin,
        "eyes": empty,
        "under_eye": empty,
        "teeth": empty,
        "hair": empty,
        "lips": empty,
        "brows": empty,
    }


def _run_bisenet_crop(session, crop_rgb: np.ndarray) -> dict[str, np.ndarray]:
    """Softmax probability BiSeNet parsing + Fast Guided Filter + Post-Feather Anti-Bleed Exclusion."""
    ch, cw = crop_rgb.shape[:2]
    inp = cv2.resize(crop_rgb, (512, 512), interpolation=cv2.INTER_LINEAR)
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    norm = (inp - mean) / std
    nchw = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: nchw})
    logits = outputs[0][0].astype(np.float32)  # (19, 512, 512)

    # Stable Softmax preserves soft hair-strand & boundary probabilities (no hard staircase argmax!)
    logits = logits - np.max(logits, axis=0, keepdims=True)
    exp_l = np.exp(np.clip(logits, -30.0, 0.0))
    probs = exp_l / np.maximum(np.sum(exp_l, axis=0, keepdims=True), 1e-6)

    def _prob_mask(class_ids: tuple[int, ...], refine_radius: int = 6, eps: float = 1.2e-3) -> np.ndarray:
        m = np.sum(probs[list(class_ids)], axis=0).astype(np.float32)
        m = cv2.resize(m, (cw, ch), interpolation=cv2.INTER_LINEAR)
        if refine_radius > 0:
            m = guided_filter_matte(crop_rgb, m, radius=refine_radius, eps=eps)
        return np.clip(m, 0.0, 1.0)

    raw_skin = _prob_mask((1, 10, 14), refine_radius=6, eps=1.0e-3)
    raw_face_skin = _prob_mask((1, 10), refine_radius=5, eps=1.0e-3)
    brows = _prob_mask((2, 3), refine_radius=3, eps=1.2e-3)
    eyes = _prob_mask((4, 5), refine_radius=3, eps=1.0e-3)
    teeth = _prob_mask((11,), refine_radius=3, eps=1.0e-3)
    lips = _prob_mask((12, 13), refine_radius=3, eps=1.0e-3)
    hair = _prob_mask((17,), refine_radius=6, eps=1.0e-3)

    # Strict Post-Feather Anti-Bleed Exclusion: prevent skin mask from bleeding into bangs, eyes, brows, lips, teeth
    non_skin = np.clip(hair + eyes + brows + lips + teeth, 0.0, 1.0)
    skin = np.clip(raw_skin * (1.0 - non_skin * 0.96), 0.0, 1.0).astype(np.float32)
    face_skin = np.clip(raw_face_skin * (1.0 - non_skin * 0.96), 0.0, 1.0).astype(np.float32)

    under_eye = _derive_under_eye_mask(eyes, skin)
    return {
        "skin": skin,
        "face_skin": face_skin,
        "brows": brows,
        "eyes": eyes,
        "under_eye": under_eye,
        "teeth": teeth,
        "lips": lips,
        "hair": hair,
    }


def _feathered_crop_window(
    x0: int, y0: int, x1: int, y1: int, full_w: int, full_h: int, margin_frac: float = 0.16
) -> np.ndarray:
    """Smooth [0..1] feather window that fades to 0 at internal crop boundaries so zero box seams ever appear."""
    cw = max(1, x1 - x0)
    ch = max(1, y1 - y0)
    mx = max(4, int(round(cw * margin_frac)))
    my = max(4, int(round(ch * margin_frac)))

    wx = np.ones(cw, dtype=np.float32)
    if x0 > 0:
        ramp = np.linspace(0.0, 1.0, min(mx, cw), dtype=np.float32)
        wx[: len(ramp)] = ramp * ramp * (3.0 - 2.0 * ramp)
    if x1 < full_w:
        ramp = np.linspace(1.0, 0.0, min(mx, cw), dtype=np.float32)
        wx[cw - len(ramp) :] = np.minimum(wx[cw - len(ramp) :], ramp * ramp * (3.0 - 2.0 * ramp))

    wy = np.ones(ch, dtype=np.float32)
    if y0 > 0:
        ramp = np.linspace(0.0, 1.0, min(my, ch), dtype=np.float32)
        wy[: len(ramp)] = ramp * ramp * (3.0 - 2.0 * ramp)
    if y1 < full_h:
        ramp = np.linspace(1.0, 0.0, min(my, ch), dtype=np.float32)
        wy[ch - len(ramp) :] = np.minimum(wy[ch - len(ramp) :], ramp * ramp * (3.0 - 2.0 * ramp))

    return wy[:, None] * wx[None, :]


def _run_bisenet_2stage(
    session,
    registry: ModelRegistry,
    img_rgb: np.ndarray,
    ctx: PipelineContext | None = None,
) -> tuple[dict[str, np.ndarray], int]:
    """
    Seamless 2-Stage BiSeNet Face + Full-Frame Parsing:
    1. Run full-frame BiSeNet so hair, neck, arms & torso have zero crop-box seams.
    2. Refine each YuNet face with high-res 512x512 Softmax BiSeNet blended through a feathered window.
    """
    h, w = img_rgb.shape[:2]
    full_masks = _run_bisenet_crop(session, img_rgb)
    boxes = _detect_faces_yunet(registry, img_rgb, ctx=ctx)
    if not boxes:
        return full_masks, 0

    acc = {k: v.copy() for k, v in full_masks.items()}
    for fx, fy, fw, fh in boxes:
        cx, cy = fx + fw * 0.5, fy + fh * 0.5
        side = max(fw, fh) * 2.1
        x0 = max(0, int(round(cx - side * 0.5)))
        y0 = max(0, int(round(cy - side * 0.55)))
        x1 = min(w, int(round(cx + side * 0.5)))
        y1 = min(h, int(round(cy + side * 0.65)))
        if x1 - x0 < 16 or y1 - y0 < 16:
            continue
        crop_masks = _run_bisenet_crop(session, img_rgb[y0:y1, x0:x1])
        win = _feathered_crop_window(x0, y0, x1, y1, w, h, margin_frac=0.18)
        for k, cm in crop_masks.items():
            base_patch = acc[k][y0:y1, x0:x1]
            acc[k][y0:y1, x0:x1] = base_patch * (1.0 - win) + cm * win
    return acc, len(boxes)


def _run_rmbg14_backdrop(session, img_rgb: np.ndarray) -> np.ndarray:
    """Run BRIA RMBG-1.4 (1024x1024) ONNX and return backdrop mask (1.0 = backdrop, 0.0 = subject)."""
    h, w = img_rgb.shape[:2]
    inp = cv2.resize(img_rgb, (1024, 1024), interpolation=cv2.INTER_LINEAR)
    norm = (inp - 0.5).astype(np.float32)  # RMBG-1.4 expects [0..1] - 0.5 (std=1.0)
    nchw = np.transpose(norm, (2, 0, 1))[None, ...]

    inp_meta = session.get_inputs()[0]
    if "float16" in str(inp_meta.type).lower():
        nchw = nchw.astype(np.float16)
    else:
        nchw = nchw.astype(np.float32)

    outputs = session.run(None, {inp_meta.name: nchw})
    matte = outputs[0].squeeze().astype(np.float32)
    # Normalize logits/range safely if output is outside [0..1]
    lo, hi = float(matte.min()), float(matte.max())
    if hi > 1.05 or lo < -0.05:
        matte = (matte - lo) / max(1e-6, hi - lo)
    matte = cv2.resize(matte, (w, h), interpolation=cv2.INTER_LINEAR)
    matte = guided_filter_matte(img_rgb, np.clip(matte, 0.0, 1.0), radius=6, eps=8e-4)
    return np.clip(1.0 - matte, 0.0, 1.0).astype(np.float32)


def _run_modnet_backdrop(session, img_rgb: np.ndarray) -> np.ndarray:
    """Run MODNet Portrait Matting ONNX + Guided Filter and return backdrop mask (1.0 = backdrop)."""
    h, w = img_rgb.shape[:2]
    inp = cv2.resize(img_rgb, (512, 512), interpolation=cv2.INTER_LINEAR)
    norm = (inp - 0.5) / 0.5
    nchw = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: nchw})
    matte = outputs[0].squeeze().astype(np.float32)
    matte = cv2.resize(matte, (w, h), interpolation=cv2.INTER_LINEAR)
    matte = guided_filter_matte(img_rgb, np.clip(matte, 0.0, 1.0), radius=6, eps=1.0e-3)
    return np.clip(1.0 - matte, 0.0, 1.0).astype(np.float32)


def _fallback_studio_backdrop_mask(img_rgb: np.ndarray) -> np.ndarray:
    """Fast studio backdrop estimator sampling border color similarity when MODNet is not downloaded."""
    h, w = img_rgb.shape[:2]
    border_pixels = np.concatenate(
        [
            img_rgb[: max(4, h // 20), :, :].reshape(-1, 3),
            img_rgb[:, : max(4, w // 20), :].reshape(-1, 3),
            img_rgb[:, -max(4, w // 20) :, :].reshape(-1, 3),
        ],
        axis=0,
    )
    bg_color = np.median(border_pixels, axis=0).astype(np.float32)
    dist = np.linalg.norm(img_rgb - bg_color[None, None, :], axis=-1)
    mask = np.clip(1.0 - (dist - 0.08) / 0.14, 0.0, 1.0).astype(np.float32)
    mask = guided_filter_matte(img_rgb, mask, radius=8, eps=1.5e-3)
    return np.clip(mask, 0.0, 1.0)


def _extend_body_skin_mask(
    img_rgb: np.ndarray,
    face_skin: np.ndarray,
    subject: np.ndarray,
    non_skin_excl: np.ndarray,
) -> np.ndarray:
    """
    Phase 87 Anti-Prop-Bleed Full-Body Skin Extension:
    1. Learns tight subject skin statistics via Median + MAD (Median Absolute Deviation) in CIE Lab.
    2. Enforces a strict Hue-Angle Gate (+/-22 deg from face median skin hue) to reject green/yellow
       foliage and overly pink/magenta props (e.g. bouquet wrapping paper).
    3. Applies Connected-Component Seeding from BiSeNet face+neck: keeps regions physically connected
       to face/neck, and only admits disconnected limb regions (e.g. forearm across a strap) if they
       pass a high-confidence skin score AND smooth-texture check (rejecting crinkly/textured props).
    4. Finishes with Fast Guided Filter snapping to crisp RGB strap/hair/prop edges.
    """
    sample_mask = (face_skin > 0.72) & (subject > 0.55)
    if int(sample_mask.sum()) < 32:
        sample_mask = (face_skin > 0.55) & (subject > 0.45)
    if int(sample_mask.sum()) < 24:
        return face_skin

    h, w = img_rgb.shape[:2]
    lab = cv2.cvtColor(np.clip(img_rgb, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
    face_lab = lab[sample_mask]

    med_L = float(np.median(face_lab[:, 0]))
    med_a = float(np.median(face_lab[:, 1]))
    med_b = float(np.median(face_lab[:, 2]))

    # Robust MAD-based spread (immune to highlights/shadows; much tighter than std*2.0)
    mad_a = float(np.median(np.abs(face_lab[:, 1] - med_a))) * 1.4826
    mad_b = float(np.median(np.abs(face_lab[:, 2] - med_b))) * 1.4826
    mad_L = float(np.median(np.abs(face_lab[:, 0] - med_L))) * 1.4826

    sig_a = float(np.clip(mad_a * 1.85, 3.0, 7.5))
    sig_b = float(np.clip(mad_b * 1.85, 3.5, 8.5))
    sig_L = float(np.clip(mad_L * 2.4, 14.0, 28.0))

    da = (lab[:, :, 1] - med_a) / sig_a
    db = (lab[:, :, 2] - med_b) / sig_b
    dL = (lab[:, :, 0] - med_L) / sig_L
    dist = np.sqrt(da * da + db * db + 0.28 * dL * dL)
    color_sim = np.exp(-0.5 * np.maximum(0.0, dist - 0.72) ** 2).astype(np.float32)

    # Strict Hue-Angle Gate in CIE a*b* plane (+/-22 deg tolerance)
    med_hue = float(np.arctan2(med_b, med_a))
    pix_hue = np.arctan2(lab[:, :, 2], lab[:, :, 1])
    dhue = np.abs(np.arctan2(np.sin(pix_hue - med_hue), np.cos(pix_hue - med_hue)))
    hue_gate = np.clip(1.0 - (dhue - np.deg2rad(16.0)) / np.deg2rad(12.0), 0.0, 1.0).astype(np.float32)

    # Chromaticity guard: strictly exclude neutral white/grey/black straps & cool green/blue objects
    a_gate = np.clip((lab[:, :, 1] - 3.0) / 3.0, 0.0, 1.0)
    b_gate = np.clip((lab[:, :, 2] - 1.5) / 3.0, 0.0, 1.0)
    med_chroma = float(np.hypot(med_a, med_b))
    chroma = np.hypot(lab[:, :, 1], lab[:, :, 2])
    chroma_min = max(5.0, med_chroma * 0.55)
    chroma_max = max(med_chroma * 1.65, med_chroma + 14.0)
    chroma_lo = np.clip((chroma - chroma_min * 0.85) / max(2.5, chroma_min * 0.30), 0.0, 1.0)
    chroma_hi = np.clip((chroma_max - chroma) / 8.0, 0.0, 1.0)

    subject_gate = np.clip((subject - 0.40) / 0.25, 0.0, 1.0)
    excl_gate = np.clip(1.0 - non_skin_excl, 0.0, 1.0)

    raw_body = (
        color_sim * hue_gate * a_gate * b_gate * chroma_lo * chroma_hi * subject_gate * excl_gate
    ).astype(np.float32)

    # Morphological open/close to break thin bridges onto props and clean speckles
    k_sz = max(3, int(round(min(h, w) * 0.007)) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sz, k_sz))
    cand_bin = (raw_body > 0.36).astype(np.uint8)
    cand_bin = cv2.morphologyEx(cand_bin, cv2.MORPH_OPEN, kernel)
    cand_bin = cv2.morphologyEx(cand_bin, cv2.MORPH_CLOSE, kernel)

    # Connected-Component Seeding from BiSeNet face+neck
    seed_bin = (face_skin > 0.45).astype(np.uint8)
    # Slightly dilate seed to bridge narrow necklaces/collars between neck and shoulders
    bridge_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(5, k_sz * 2 + 1), max(5, k_sz * 2 + 1)))
    seed_dilated = cv2.dilate(seed_bin, bridge_k)

    # Compute local luminance gradient energy to distinguish smooth skin from crinkly paper/foliage
    lum = (0.299 * img_rgb[..., 0] + 0.587 * img_rgb[..., 1] + 0.114 * img_rgb[..., 2]).astype(np.float32)
    gx = cv2.Sobel(lum, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(lum, cv2.CV_32F, 0, 1, ksize=3)
    grad_mag = np.sqrt(gx * gx + gy * gy)

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(cand_bin, connectivity=8)
    keep_mask = np.zeros((h, w), dtype=np.float32)
    min_area = max(32, int(h * w * 0.0005))

    for lbl in range(1, num_labels):
        area = int(stats[lbl, cv2.CC_STAT_AREA])
        if area < min_area:
            continue
        comp = labels == lbl
        touches_seed = bool(np.any(seed_dilated[comp]))
        if touches_seed:
            keep_mask[comp] = 1.0
        else:
            # Disconnected region (e.g. arm separated by a sleeve or hand holding an object):
            # Only admit if VERY high skin confidence AND smooth skin texture (not crinkly paper/leaf)
            mean_sim = float(np.mean(raw_body[comp]))
            mean_grad = float(np.mean(grad_mag[comp]))
            if mean_sim >= 0.64 and mean_grad <= 0.11:
                keep_mask[comp] = 1.0

    # Snap final body skin mask to crisp RGB edges (white straps, hair, bouquet edges)
    body_skin = np.clip(raw_body * keep_mask, 0.0, 1.0).astype(np.float32)
    combined = np.clip(np.maximum(face_skin, body_skin), 0.0, 1.0).astype(np.float32)
    refined = guided_filter_matte(img_rgb, combined, radius=8, eps=1.2e-3)
    # Final anti-bleed exclusion so guided filter never pulls back hair/eyes/lips
    refined = np.clip(refined * np.clip(1.0 - non_skin_excl * 0.96, 0.0, 1.0), 0.0, 1.0)
    return refined.astype(np.float32)


class FaceParseStage(PipelineStage):
    id = "face_parse"
    version = "3.0"

    def __init__(self, registry: ModelRegistry) -> None:
        self.registry = registry
        self._mask_cache: dict[str, dict[str, np.ndarray]] = {}
        self._engine_cache: dict[str, dict[str, str]] = {}
        self._cache_lock = threading.Lock()

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        rt = recipe.retouch
        mask_types = {m.type for m in getattr(recipe, "masks", []) if m.enabled}
        need_ai_subject = bool(mask_types & {"ai_subject", "ai_background", "ai_clothing", "ai_skin"})
        need_ai_face = bool(
            mask_types
            & {
                "ai_skin",
                "ai_face_skin",
                "ai_eyes",
                "ai_eyebrows",
                "ai_lips",
                "ai_teeth",
                "ai_hair",
                "ai_clothing",
            }
        )
        need_clothing = rt.clothingDeWrinkle > 1e-4 or ("ai_clothing" in mask_types)
        need_backdrop = (
            rt.backdropClean > 1e-4
            or rt.backdropWhiten > 1e-4
            or rt.strayHairCleanup > 1e-4
            or (getattr(recipe, "bodyReshape", None) is not None and recipe.bodyReshape.enabled)
            or (getattr(recipe, "backdropReplace", None) is not None and recipe.backdropReplace.enabled)
            or (getattr(recipe, "lensBlur", None) is not None and recipe.lensBlur.enabled)
            or (getattr(recipe, "relighting", None) is not None and recipe.relighting.enabled)
            or (getattr(recipe, "skyReplace", None) is not None and recipe.skyReplace.enabled)
            or need_clothing
            or need_ai_subject
            or bool(ctx.metadata.get("show_mask_overlay"))
        )
        need_face = (
            rt.enabled
            or recipe.faceReshape.enabled
            or (getattr(recipe, "makeup", None) is not None and recipe.makeup.enabled)
            or (recipe.colorTransfer.enabled and recipe.colorTransfer.protectSkin)
            or need_backdrop
            or need_ai_face
        )
        if not need_face:
            return img_rgb

        cache_key = f"{ctx.image_hash}:{img_rgb.shape[0]}x{img_rgb.shape[1]}" if ctx.image_hash else None
        cached = None
        cached_engines: dict[str, str] = {}
        if cache_key:
            with self._cache_lock:
                entry = self._mask_cache.get(cache_key)
                if entry is not None:
                    cached = {k: v.copy() for k, v in entry.items()}
                    cached_engines = dict(self._engine_cache.get(cache_key, {}))

        engines: list[str] = []
        if cached and "skin" in cached:
            ctx.masks.update(cached)
            face_tag = cached_engines.get("face") or f"BiSeNet AI ({self.registry.active_accelerator()})"
            engines.append(f"{face_tag} · Instant")
        else:
            bisenet = self.registry.get_session("bisenet_face_parse")
            if bisenet is not None:
                masks, n_faces = _run_bisenet_2stage(bisenet, self.registry, img_rgb, ctx=ctx)
                tag = f"BiSeNet{'+YuNet(' + str(n_faces) + ')' if n_faces > 0 else ''} ({self.registry.active_accelerator()})"
            else:
                masks = _fallback_skin_masks(img_rgb)
                tag = "Heuristic Skin"
            engines.append(tag)
            ctx.masks.update(masks)
            if cache_key:
                with self._cache_lock:
                    if len(self._mask_cache) > 24:
                        evicted = next(iter(self._mask_cache))
                        self._mask_cache.pop(evicted, None)
                        self._engine_cache.pop(evicted, None)
                    self._mask_cache[cache_key] = {k: v.copy() for k, v in masks.items()}
                    self._engine_cache[cache_key] = {"face": tag}

        if need_backdrop:
            if cached and "backdrop" in cached:
                ctx.masks["backdrop"] = cached["backdrop"]
                if cached_engines.get("backdrop"):
                    engines.append(cached_engines["backdrop"])
            else:
                rmbg = self.registry.get_session("rmbg_14_fp16")
                if rmbg is not None:
                    bg_mask = _run_rmbg14_backdrop(rmbg, img_rgb)
                    bg_tag = f"RMBG-1.4 ({self.registry.active_accelerator()})"
                else:
                    modnet = self.registry.get_session("modnet_portrait_matting")
                    if modnet is not None:
                        bg_mask = _run_modnet_backdrop(modnet, img_rgb)
                        bg_tag = f"MODNet ({self.registry.active_accelerator()})"
                    else:
                        bg_mask = _fallback_studio_backdrop_mask(img_rgb)
                        bg_tag = "Border Backdrop"
                engines.append(bg_tag)
                ctx.masks["backdrop"] = bg_mask
                if cache_key:
                    with self._cache_lock:
                        if cache_key in self._mask_cache:
                            self._mask_cache[cache_key]["backdrop"] = bg_mask.copy()
                            self._engine_cache.setdefault(cache_key, {})["backdrop"] = bg_tag

            subject = np.clip(1.0 - ctx.masks["backdrop"], 0.0, 1.0)
            ctx.masks["subject"] = subject
            skin = ctx.masks.get("skin", np.zeros_like(subject))
            hair = ctx.masks.get("hair", np.zeros_like(subject))
            if not (cached and "subject" in cached):
                non_skin_excl = np.clip(
                    hair
                    + ctx.masks.get("eyes", 0.0)
                    + ctx.masks.get("brows", 0.0)
                    + ctx.masks.get("lips", 0.0)
                    + ctx.masks.get("teeth", 0.0),
                    0.0,
                    1.0,
                )
                skin = _extend_body_skin_mask(img_rgb, skin, subject, non_skin_excl)
                ctx.masks["skin"] = skin
            clothing = np.clip(subject * (1.0 - skin) * (1.0 - hair), 0.0, 1.0)
            ctx.masks["clothing"] = guided_filter_matte(img_rgb, clothing, radius=6, eps=1.2e-3)
            if cache_key:
                with self._cache_lock:
                    if cache_key in self._mask_cache:
                        self._mask_cache[cache_key]["skin"] = skin.copy()
                        self._mask_cache[cache_key]["subject"] = subject.copy()
                        self._mask_cache[cache_key]["clothing"] = ctx.masks["clothing"].copy()

        ctx.metadata["face_parse_engine"] = " + ".join(engines)
        return img_rgb
