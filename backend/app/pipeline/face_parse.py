"""2-Stage Face-Crop BiSeNet Face Parsing + MODNet Portrait Matting (DirectML ONNX + Fast Fallbacks)."""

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

# Silence harmless OpenCV 5.x DNN graph engine 'setPreferableTarget' console warnings
try:
    cv2.setLogLevel(0)
except Exception:
    pass

# Standard CelebAMask-HQ / BiSeNet 19-class labels
# 1: skin, 4: l_eye, 5: r_eye, 10: nose, 11: mouth/teeth, 12: u_lip, 13: l_lip, 14: neck, 17: hair


def _detect_faces_yunet(
    registry: ModelRegistry,
    img_rgb: np.ndarray,
    ctx: PipelineContext | None = None,
) -> list[tuple[int, int, int, int]]:
    """Detect face bounding boxes (x, y, w, h) using OpenCV YuNet ONNX (cached per PipelineContext)."""
    if ctx is not None and "face_boxes" in ctx.metadata:
        return ctx.metadata["face_boxes"]
    if not registry.is_installed("yunet_face_detect"):
        return []
    model_path = str(registry.model_path("yunet_face_detect"))
    h, w = img_rgb.shape[:2]
    # Run detector on downscaled image for speed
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
        if ctx is not None:
            ctx.metadata["face_boxes"] = boxes
        return boxes
    except Exception:
        return []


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
    # Dilate slightly, subtract actual eye pixels, intersect with skin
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
    skin = cv2.GaussianBlur(skin, (0, 0), sigmaX=5.0)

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
    ch, cw = crop_rgb.shape[:2]
    inp = cv2.resize(crop_rgb, (512, 512), interpolation=cv2.INTER_LINEAR)
    mean = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    std = np.array([0.229, 0.224, 0.225], dtype=np.float32)
    norm = (inp - mean) / std
    nchw = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: nchw})
    logits = outputs[0][0]  # (19, 512, 512)
    parsing = np.argmax(logits, axis=0).astype(np.uint8)

    def _class_mask(class_ids: tuple[int, ...], feather: float) -> np.ndarray:
        m = np.isin(parsing, class_ids).astype(np.float32)
        m = cv2.resize(m, (cw, ch), interpolation=cv2.INTER_LINEAR)
        if feather > 0:
            m = cv2.GaussianBlur(m, (0, 0), sigmaX=feather)
        return np.clip(m, 0.0, 1.0)

    skin = _class_mask((1, 10, 14), feather=3.5)
    face_skin = _class_mask((1, 10), feather=2.5)
    brows = _class_mask((2, 3), feather=1.5)
    eyes = _class_mask((4, 5), feather=1.8)
    teeth = _class_mask((11,), feather=1.5)
    lips = _class_mask((12, 13), feather=1.8)
    hair = _class_mask((17,), feather=2.5)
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
    2. Refine each YuNet face with high-res 512x512 BiSeNet blended through a feathered window.
    """
    h, w = img_rgb.shape[:2]
    full_masks = _run_bisenet_crop(session, img_rgb)
    boxes = _detect_faces_yunet(registry, img_rgb, ctx=ctx)
    if not boxes:
        return full_masks, 0

    acc = {k: v.copy() for k, v in full_masks.items()}
    for fx, fy, fw, fh in boxes:
        # Expand face box by 2.1x to cover forehead, ears, hair & neck cleanly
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
            # Smoothly blend high-res face detail inside the feathered window with zero hard rectangle edge
            acc[k][y0:y1, x0:x1] = base_patch * (1.0 - win) + cm * win
    return acc, len(boxes)


def _run_modnet_backdrop(session, img_rgb: np.ndarray) -> np.ndarray:
    """Run MODNet Portrait Matting ONNX and return backdrop mask (1.0 = backdrop, 0.0 = subject)."""
    h, w = img_rgb.shape[:2]
    inp = cv2.resize(img_rgb, (512, 512), interpolation=cv2.INTER_LINEAR)
    norm = (inp - 0.5) / 0.5
    nchw = np.transpose(norm, (2, 0, 1))[None, ...].astype(np.float32)

    input_name = session.get_inputs()[0].name
    outputs = session.run(None, {input_name: nchw})
    matte = outputs[0].squeeze().astype(np.float32)
    matte = cv2.resize(matte, (w, h), interpolation=cv2.INTER_LINEAR)
    matte = np.clip(matte, 0.0, 1.0)
    return np.clip(1.0 - matte, 0.0, 1.0)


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
    # Soft threshold around border median color
    mask = np.clip(1.0 - (dist - 0.08) / 0.14, 0.0, 1.0).astype(np.float32)
    mask = cv2.GaussianBlur(mask, (0, 0), sigmaX=4.0)
    return np.clip(mask, 0.0, 1.0)


def _extend_body_skin_mask(
    img_rgb: np.ndarray,
    face_skin: np.ndarray,
    subject: np.ndarray,
    non_skin_excl: np.ndarray,
) -> np.ndarray:
    """
    Face-Adaptive Full-Body Skin Extension (Studio Portrait Grade).
    BiSeNet (CelebAMask-HQ) only segments face & neck and has no arm/hand/shoulder/leg class.
    This learns the subject's exact skin chromaticity in CIE Lab from the high-confidence
    face mask and extends the skin mask seamlessly across exposed arms, hands, shoulders,
    and neck strictly inside the MODNet subject matte — excluding hair, facial features,
    neutral white/grey/black clothing, and blue/green fabrics.
    """
    sample_mask = (face_skin > 0.65) & (subject > 0.5)
    if int(sample_mask.sum()) < 32:
        return face_skin

    h, w = img_rgb.shape[:2]
    lab = cv2.cvtColor(np.clip(img_rgb, 0.0, 1.0).astype(np.float32), cv2.COLOR_RGB2LAB)
    face_lab = lab[sample_mask]

    med_L = float(np.median(face_lab[:, 0]))
    med_a = float(np.median(face_lab[:, 1]))
    med_b = float(np.median(face_lab[:, 2]))

    # Robust spread (capped so harsh colored lighting cannot absorb neutral clothing)
    sig_a = float(np.clip(np.std(face_lab[:, 1]) * 2.0, 4.0, 10.0))
    sig_b = float(np.clip(np.std(face_lab[:, 2]) * 2.0, 4.5, 11.0))
    sig_L = float(np.clip(np.std(face_lab[:, 0]) * 2.5, 16.0, 32.0))

    da = (lab[:, :, 1] - med_a) / sig_a
    db = (lab[:, :, 2] - med_b) / sig_b
    dL = (lab[:, :, 0] - med_L) / sig_L
    dist = np.sqrt(da * da + db * db + 0.30 * dL * dL)
    color_sim = np.exp(-0.5 * np.maximum(0.0, dist - 0.85) ** 2).astype(np.float32)

    # Chromaticity guard: strictly exclude neutral white/grey/black shirts & cool blue/green fabrics
    a_gate = np.clip((lab[:, :, 1] - 2.5) / 3.0, 0.0, 1.0)
    b_gate = np.clip((lab[:, :, 2] - 1.0) / 3.0, 0.0, 1.0)
    med_chroma = float(np.hypot(med_a, med_b))
    chroma = np.hypot(lab[:, :, 1], lab[:, :, 2])
    chroma_min = max(4.5, med_chroma * 0.48)
    chroma_gate = np.clip((chroma - chroma_min * 0.80) / max(2.5, chroma_min * 0.35), 0.0, 1.0)

    subject_gate = np.clip((subject - 0.35) / 0.30, 0.0, 1.0)
    excl_gate = np.clip(1.0 - non_skin_excl, 0.0, 1.0)

    raw_body = (color_sim * a_gate * b_gate * chroma_gate * subject_gate * excl_gate).astype(np.float32)

    # Morphological open (remove tiny fabric speckles) + close (fill specular highlights on arms/hands)
    k_sz = max(3, int(round(min(h, w) * 0.008)) | 1)
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k_sz, k_sz))
    bin_mask = (raw_body > 0.32).astype(np.uint8)
    bin_mask = cv2.morphologyEx(bin_mask, cv2.MORPH_OPEN, kernel)
    bin_mask = cv2.morphologyEx(bin_mask, cv2.MORPH_CLOSE, kernel)
    clean_gate = cv2.GaussianBlur(bin_mask.astype(np.float32), (0, 0), sigmaX=2.2)

    body_skin = cv2.GaussianBlur(np.clip(raw_body * clean_gate, 0.0, 1.0), (0, 0), sigmaX=1.6)
    return np.clip(np.maximum(face_skin, body_skin), 0.0, 1.0).astype(np.float32)


class FaceParseStage(PipelineStage):
    id = "face_parse"
    version = "2.1"

    def __init__(self, registry: ModelRegistry) -> None:
        self.registry = registry
        self._mask_cache: dict[str, dict[str, np.ndarray]] = {}
        self._cache_lock = threading.Lock()

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        rt = recipe.retouch
        mask_types = {m.type for m in getattr(recipe, "masks", []) if m.enabled}
        need_ai_subject = bool(mask_types & {"ai_subject", "ai_background", "ai_clothing"})
        need_ai_face = bool(mask_types & {"ai_skin", "ai_hair", "ai_clothing"})
        need_clothing = rt.clothingDeWrinkle > 1e-4 or ("ai_clothing" in mask_types)
        need_backdrop = (
            rt.backdropClean > 1e-4
            or rt.backdropWhiten > 1e-4
            or rt.strayHairCleanup > 1e-4
            or getattr(recipe, "bodyReshape", None) is not None and recipe.bodyReshape.enabled
            or getattr(recipe, "backdropReplace", None) is not None and recipe.backdropReplace.enabled
            or getattr(recipe, "lensBlur", None) is not None and recipe.lensBlur.enabled
            or getattr(recipe, "relighting", None) is not None and recipe.relighting.enabled
            or getattr(recipe, "skyReplace", None) is not None and recipe.skyReplace.enabled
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
        if cache_key:
            with self._cache_lock:
                entry = self._mask_cache.get(cache_key)
                if entry is not None:
                    cached = {k: v.copy() for k, v in entry.items()}

        engines: list[str] = []
        if cached and "skin" in cached:
            ctx.masks.update(cached)
            engines.append(ctx.metadata.get("cached_face_engine", "Cached Face Mask"))
        else:
            bisenet = self.registry.get_session("bisenet_face_parse")
            if bisenet is not None:
                masks, n_faces = _run_bisenet_2stage(bisenet, self.registry, img_rgb, ctx=ctx)
                tag = f"BiSeNet{'+YuNet(' + str(n_faces) + ')' if n_faces > 0 else ''} ({self.registry.active_accelerator()})"
            else:
                masks = _fallback_skin_masks(img_rgb)
                tag = "Heuristic Skin Fallback"
            engines.append(tag)
            ctx.masks.update(masks)
            if cache_key:
                with self._cache_lock:
                    if len(self._mask_cache) > 24:
                        self._mask_cache.pop(next(iter(self._mask_cache)))
                    self._mask_cache[cache_key] = {k: v.copy() for k, v in masks.items()}

        if need_backdrop:
            if cached and "backdrop" in cached:
                ctx.masks["backdrop"] = cached["backdrop"]
            else:
                modnet = self.registry.get_session("modnet_portrait_matting")
                if modnet is not None:
                    bg_mask = _run_modnet_backdrop(modnet, img_rgb)
                    engines.append(f"MODNet ({self.registry.active_accelerator()})")
                else:
                    bg_mask = _fallback_studio_backdrop_mask(img_rgb)
                    engines.append("Border Backdrop Fallback")
                ctx.masks["backdrop"] = bg_mask
                if cache_key:
                    with self._cache_lock:
                        if cache_key in self._mask_cache:
                            self._mask_cache[cache_key]["backdrop"] = bg_mask.copy()

            # Store subject matte directly, extend face skin to exposed body skin (arms/hands/neck),
            # and derive clothing mask = Subject * (1 - Skin) * (1 - Hair)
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
            ctx.masks["clothing"] = cv2.GaussianBlur(clothing, (0, 0), sigmaX=2.0)
            if cache_key:
                with self._cache_lock:
                    if cache_key in self._mask_cache:
                        self._mask_cache[cache_key]["skin"] = skin.copy()
                        self._mask_cache[cache_key]["subject"] = subject.copy()
                        self._mask_cache[cache_key]["clothing"] = ctx.masks["clothing"].copy()

        ctx.metadata["face_parse_engine"] = " + ".join(engines)
        return img_rgb
