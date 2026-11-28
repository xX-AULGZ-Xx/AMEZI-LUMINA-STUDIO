"""Phase 25: AI Batch Exposure, White Balance & Skin Tone Match (ImagenAI / Aftershoot Edit style)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import cv2
import numpy as np

from PIL import Image

from app.core.raw_loader import convert_icc_to_srgb_float32
from app.core.recipe import EditRecipe
from app.models.registry import ModelRegistry
from app.pipeline.base import PipelineContext
from app.pipeline.color_tone import ColorToneStage


def load_analysis_rgb(img_path: Path, max_edge: int = 512) -> np.ndarray | None:
    """Load an image/proxy as ICC-managed sRGB float32 [0..1], downscaled to max_edge for rapid batch analysis."""
    if not img_path.exists():
        return None
    icc_bytes: bytes | None = None
    try:
        with Image.open(img_path) as hdr:
            icc_bytes = hdr.info.get("icc_profile")
    except Exception:
        icc_bytes = None

    bgr = cv2.imread(str(img_path), cv2.IMREAD_COLOR)
    if bgr is None or bgr.size == 0:
        return None
    h, w = bgr.shape[:2]
    longest = max(h, w)
    if longest > max_edge:
        sc = max_edge / float(longest)
        bgr = cv2.resize(
            bgr,
            (max(16, int(round(w * sc))), max(16, int(round(h * sc)))),
            interpolation=cv2.INTER_AREA,
        )
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    if icc_bytes:
        rgb = convert_icc_to_srgb_float32(rgb, icc_bytes)
    return np.clip(rgb, 0.0, 1.0)


def _detect_primary_face_roi(
    bgr_u8: np.ndarray,
    registry: ModelRegistry | None,
) -> tuple[int, int, int, int] | None:
    """Detect the largest face bounding box via YuNet ONNX if installed."""
    if registry is None or not registry.is_installed("yunet_face_detect"):
        return None
    h, w = bgr_u8.shape[:2]
    try:
        det = cv2.FaceDetectorYN.create(
            str(registry.model_path("yunet_face_detect")),
            "",
            (w, h),
            score_threshold=0.58,
            nms_threshold=0.3,
            top_k=8,
        )
        _, faces = det.detect(bgr_u8)
        if faces is None or len(faces) == 0:
            return None
        boxes: list[tuple[int, int, int, int]] = []
        for row in faces:
            fx, fy, fw, fh = int(row[0]), int(row[1]), int(row[2]), int(row[3])
            if fw > 16 and fh > 16:
                boxes.append((max(0, fx), max(0, fy), min(w, fx + fw), min(h, fy + fh)))
        if not boxes:
            return None
        boxes.sort(key=lambda b: (b[2] - b[0]) * (b[3] - b[1]), reverse=True)
        return boxes[0]
    except Exception:
        return None


def _compute_skin_mask(
    rgb_u8: np.ndarray,
    face_roi: tuple[int, int, int, int] | None,
) -> tuple[np.ndarray, bool]:
    """
    Build a robust skin pixel mask combining YCrCb and HSV skin loci,
    prioritizing detected face ROI when present.
    """
    h, w = rgb_u8.shape[:2]
    ycrcb = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2YCrCb)
    cr = ycrcb[..., 1]
    cb = ycrcb[..., 2]
    ycrcb_skin = (cr >= 131) & (cr <= 176) & (cb >= 74) & (cb <= 130)

    hsv = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2HSV)
    hue = hsv[..., 0]
    sat = hsv[..., 1]
    val = hsv[..., 2]
    hsv_skin = ((hue <= 28) | (hue >= 168)) & (sat >= 18) & (sat <= 210) & (val >= 28)

    skin_all = ycrcb_skin & hsv_skin
    min_pixels = max(48, int(0.004 * h * w))

    if face_roi is not None:
        x1, y1, x2, y2 = face_roi
        pad_x = int((x2 - x1) * 0.12)
        pad_y = int((y2 - y1) * 0.12)
        rx1 = max(0, x1 - pad_x)
        ry1 = max(0, y1 - pad_y)
        rx2 = min(w, x2 + pad_x)
        ry2 = min(h, y2 + pad_y)
        roi_mask = np.zeros((h, w), dtype=bool)
        roi_mask[ry1:ry2, rx1:rx2] = True
        face_skin = skin_all & roi_mask
        if int(face_skin.sum()) >= 40:
            return face_skin, True
        # Even if skin is heavily color-cast (e.g. cold blue light), use inner face ellipse
        inner_mask = np.zeros((h, w), dtype=bool)
        cx = (x1 + x2) // 2
        cy = (y1 + y2) // 2
        ax = max(4, int((x2 - x1) * 0.34))
        ay = max(4, int((y2 - y1) * 0.38))
        yy, xx = np.ogrid[:h, :w]
        ell = (((xx - cx) / float(ax)) ** 2 + ((yy - cy) / float(ay)) ** 2) <= 1.0
        inner_mask = ell & (val >= 20)
        if int(inner_mask.sum()) >= 40:
            return inner_mask, True

    if int(skin_all.sum()) >= min_pixels:
        return skin_all, True

    return np.zeros((h, w), dtype=bool), False


def extract_photo_metrics(
    img_rgb_f32: np.ndarray,
    registry: ModelRegistry | None = None,
) -> dict[str, Any]:
    """
    Extract perceptual exposure, scene white-balance, and face/skin tone metrics
    from an RGB float32 [0..1] image.
    """
    img = np.clip(img_rgb_f32, 0.0, 1.0).astype(np.float32)
    rgb_u8 = np.clip(np.round(img * 255.0), 0, 255).astype(np.uint8)
    bgr_u8 = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2BGR)

    face_roi = _detect_primary_face_roi(bgr_u8, registry)
    skin_mask, has_skin = _compute_skin_mask(rgb_u8, face_roi)

    # Linear luminance for physically accurate EV deltas
    lin = np.power(img, 2.2)
    lin_y = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
    srgb_y = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]

    global_lin_luma = float(np.clip(np.median(lin_y), 0.004, 0.95))
    if has_skin:
        face_lin_luma = float(np.clip(np.median(lin_y[skin_mask]), 0.004, 0.95))
        weighted_lin_luma = 0.65 * face_lin_luma + 0.35 * global_lin_luma
    else:
        face_lin_luma = global_lin_luma
        weighted_lin_luma = global_lin_luma

    # CIE Lab for neutral white-balance & skin metrics
    lab = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2LAB).astype(np.float32)
    l_lab = lab[..., 0]  # [0..255]
    a_lab = lab[..., 1] - 128.0  # [-128..127] (+magenta / -green)
    b_lab = lab[..., 2] - 128.0  # [-128..127] (+yellow / -blue)

    chroma = np.sqrt(a_lab * a_lab + b_lab * b_lab)
    neutral_mask = (srgb_y > 0.15) & (srgb_y < 0.85) & (chroma < 26.0)
    if int(neutral_mask.sum()) < 80:
        neutral_mask = (srgb_y > 0.12) & (srgb_y < 0.88)
    if int(neutral_mask.sum()) < 40:
        neutral_mask = np.ones_like(srgb_y, dtype=bool)

    wb_a = float(np.median(a_lab[neutral_mask]))
    wb_b = float(np.median(b_lab[neutral_mask]))

    skin_l = 0.0
    skin_a = 0.0
    skin_b = 0.0
    skin_hue_deg = 22.0
    skin_sat = 0.35
    if has_skin:
        skin_l = float(np.median(l_lab[skin_mask]))
        skin_a = float(np.median(a_lab[skin_mask]))
        skin_b = float(np.median(b_lab[skin_mask]))
        hsv = cv2.cvtColor(rgb_u8, cv2.COLOR_RGB2HSV).astype(np.float32)
        h_rad = np.deg2rad(hsv[..., 0][skin_mask] * 2.0)
        mean_angle = float(np.rad2deg(np.arctan2(np.mean(np.sin(h_rad)), np.mean(np.cos(h_rad)))))
        if mean_angle < 0.0:
            mean_angle += 360.0
        skin_hue_deg = mean_angle
        skin_sat = float(np.median(hsv[..., 1][skin_mask]) / 255.0)

    return {
        "weighted_lin_luma": weighted_lin_luma,
        "global_lin_luma": global_lin_luma,
        "face_lin_luma": face_lin_luma,
        "wb_a": wb_a,
        "wb_b": wb_b,
        "has_skin": has_skin,
        "face_detected": face_roi is not None,
        "skin_l": skin_l,
        "skin_a": skin_a,
        "skin_b": skin_b,
        "skin_hue_deg": skin_hue_deg,
        "skin_sat": skin_sat,
    }


def _render_with_color_tone(
    img_rgb_f32: np.ndarray,
    recipe: EditRecipe,
    color_stage: ColorToneStage,
) -> np.ndarray:
    ctx = PipelineContext(metadata={"is_linear_raw": False})
    out = color_stage.run(img_rgb_f32, recipe, ctx)
    return np.clip(out, 0.0, 1.0)


def _circular_hue_diff_deg(target_deg: float, current_deg: float) -> float:
    """Signed shortest angle (target - current) in [-180, +180]."""
    diff = (target_deg - current_deg + 180.0) % 360.0 - 180.0
    return float(diff)


def compute_batch_match_recipe(
    anchor_metrics: dict[str, Any],
    target_img: np.ndarray,
    anchor_recipe: EditRecipe,
    target_recipe: EditRecipe,
    *,
    copy_creative_look: bool = True,
    match_exposure: bool = True,
    match_wb: bool = True,
    match_skin: bool = True,
    strength: float = 0.85,
    registry: ModelRegistry | None = None,
    color_stage: ColorToneStage | None = None,
) -> tuple[EditRecipe, dict[str, Any]]:
    """
    Compute a tailored non-destructive EditRecipe for a target photo so its exposure,
    white balance, and skin tones match the graded Anchor photo.
    """
    s = float(np.clip(strength, 0.0, 1.0))
    stage = color_stage or ColorToneStage()
    out = target_recipe.model_copy(deep=True)

    if copy_creative_look:
        # Copy Anchor's creative look while preserving target's crop, masks, healSpots, raw & AI stages
        out.toneCurve = anchor_recipe.toneCurve.model_copy(deep=True)
        out.colorGrading = anchor_recipe.colorGrading.model_copy(deep=True)
        out.calibration = anchor_recipe.calibration.model_copy(deep=True)
        out.lut = anchor_recipe.lut.model_copy(deep=True)
        out.effects = anchor_recipe.effects.model_copy(deep=True)
        out.hsl = anchor_recipe.hsl.model_copy(deep=True)
        out.pointColor = [p.model_copy(deep=True) for p in anchor_recipe.pointColor]
        out.detail = anchor_recipe.detail.model_copy(deep=True)
        # Creative presence & tone sliders from Anchor
        out.basic.contrast = anchor_recipe.basic.contrast
        out.basic.highlights = anchor_recipe.basic.highlights
        out.basic.shadows = anchor_recipe.basic.shadows
        out.basic.whites = anchor_recipe.basic.whites
        out.basic.blacks = anchor_recipe.basic.blacks
        out.basic.texture = anchor_recipe.basic.texture
        out.basic.clarity = anchor_recipe.basic.clarity
        out.basic.dehaze = anchor_recipe.basic.dehaze
        out.basic.vibrance = anchor_recipe.basic.vibrance
        out.basic.saturation = anchor_recipe.basic.saturation
        # Start exposure/WB at neutral so deltas are measured directly against target's base lighting
        if match_exposure:
            out.basic.exposure = 0.0
        else:
            out.basic.exposure = anchor_recipe.basic.exposure
        if match_wb:
            out.basic.temperature = 0.0
            out.basic.tint = 0.0
        else:
            out.basic.temperature = anchor_recipe.basic.temperature
            out.basic.tint = anchor_recipe.basic.tint

    # Measure target after its current/copied creative look so deltas hit Anchor's rendered look accurately
    rendered_target = _render_with_color_tone(target_img, out, stage)
    target_metrics = extract_photo_metrics(rendered_target, registry=registry)

    delta_ev = 0.0
    delta_temp = 0.0
    delta_tint = 0.0
    skin_matched = False

    if match_exposure and s > 1e-4:
        a_lum = max(0.004, float(anchor_metrics["weighted_lin_luma"]))
        t_lum = max(0.004, float(target_metrics["weighted_lin_luma"]))
        raw_ev = float(np.log2(a_lum / t_lum)) * s
        delta_ev = float(np.clip(round(raw_ev, 2), -2.5, 2.5))
        out.basic.exposure = float(np.clip(round(out.basic.exposure + delta_ev, 2), -5.0, 5.0))

    if match_wb and s > 1e-4:
        diff_b = float(anchor_metrics["wb_b"]) - float(target_metrics["wb_b"])
        diff_a = float(anchor_metrics["wb_a"]) - float(target_metrics["wb_a"])
        delta_temp = float(np.clip(round(diff_b * 1.45 * s, 1), -45.0, 45.0))
        delta_tint = float(np.clip(round(diff_a * 1.35 * s, 1), -45.0, 45.0))
        out.basic.temperature = float(np.clip(round(out.basic.temperature + delta_temp, 1), -100.0, 100.0))
        out.basic.tint = float(np.clip(round(out.basic.tint + delta_tint, 1), -100.0, 100.0))

    if match_skin and s > 1e-4 and anchor_metrics.get("has_skin") and target_metrics.get("has_skin"):
        # Re-measure target skin after exposure & WB correction if either changed significantly,
        # so HSL Orange only applies clean residual skin-tone harmonization.
        if abs(delta_ev) > 0.05 or abs(delta_temp) > 1.5 or abs(delta_tint) > 1.5:
            post_wb_img = _render_with_color_tone(target_img, out, stage)
            skin_ref = extract_photo_metrics(post_wb_img, registry=registry)
        else:
            skin_ref = target_metrics

        if skin_ref.get("has_skin"):
            lum_diff = (float(anchor_metrics["skin_l"]) - float(skin_ref["skin_l"])) / 2.55
            hue_diff = _circular_hue_diff_deg(
                float(anchor_metrics["skin_hue_deg"]),
                float(skin_ref["skin_hue_deg"]),
            )
            sat_diff = float(anchor_metrics["skin_sat"]) - float(skin_ref["skin_sat"])

            d_orange_lum = float(np.clip(round(lum_diff * 0.55 * s, 1), -22.0, 22.0))
            d_orange_hue = float(np.clip(round(hue_diff * 1.25 * s, 1), -22.0, 22.0))
            d_orange_sat = float(np.clip(round(sat_diff * 75.0 * s, 1), -22.0, 22.0))

            out.hsl.luminance.orange = float(np.clip(round(out.hsl.luminance.orange + d_orange_lum, 1), -100.0, 100.0))
            out.hsl.hue.orange = float(np.clip(round(out.hsl.hue.orange + d_orange_hue, 1), -100.0, 100.0))
            out.hsl.saturation.orange = float(np.clip(round(out.hsl.saturation.orange + d_orange_sat, 1), -100.0, 100.0))
            skin_matched = True

    info = {
        "deltaExposure": delta_ev,
        "deltaTemp": delta_temp,
        "deltaTint": delta_tint,
        "skinMatched": skin_matched,
    }
    return out, info
