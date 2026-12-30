"""16-bit Float32 Lightroom Develop Engine: Profiles, Filmic Basic Tone, Monotone Spline Curve, Gated HSL, 3-Way Grading, 3D LUT, Detail."""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

import cv2
import numpy as np

from app.core.camera_profiles import apply_camera_profile
from app.core.lens_profiles import resolve_lens_correction_params
from app.core.recipe import CalibrationSettings, EditRecipe
from app.core.xmp_lut import apply_3d_lut, parse_cube_lut_full
from app.pipeline.base import PipelineContext, PipelineStage
from app.pipeline.white_balance import apply_bradford_wb

# 8 Lightroom HSL hue centers in degrees [0, 360)
# Phase 118: Exact Partition-of-Unity Asymmetric Neighbor-to-Neighbor HSL Bands
# (name, center_deg, left_span_deg, right_span_deg) — sum of all 8 weights === 1.000 at every hue!
HSL_BAND_SPECS = [
    ("red", 0.0, 30.0, 30.0),
    ("orange", 30.0, 30.0, 30.0),
    ("yellow", 60.0, 30.0, 60.0),
    ("green", 120.0, 60.0, 60.0),
    ("aqua", 180.0, 60.0, 60.0),
    ("blue", 240.0, 60.0, 45.0),
    ("purple", 285.0, 45.0, 45.0),
    ("magenta", 330.0, 45.0, 30.0),
]
HSL_CENTERS = [(name, center) for name, center, _, _ in HSL_BAND_SPECS]


@lru_cache(maxsize=16)
def _load_cached_lut(
    path_str: str,
) -> tuple[np.ndarray, tuple[float, float, float], tuple[float, float, float]]:
    _, table, dmin, dmax = parse_cube_lut_full(Path(path_str))
    return table, dmin, dmax


def _smoothstep(edge0: float, edge1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - edge0) / max(1e-6, edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _compute_edge_aware_base_luma(p_luma: np.ndarray) -> np.ndarray:
    """Fast halo-free edge-preserving base illumination map (~1.2% relative radius, sigmaColor=0.14).

    Matches WebGL2's 8-tap radial bilateral sampler so Highlights/Shadows preserve
    local micro-contrast and texture without flat grey compression or edge halos.
    """
    h, w = p_luma.shape[:2]
    src = np.ascontiguousarray(p_luma, dtype=np.float32)
    max_dim = max(h, w)
    if max_dim > 512:
        scale = 512.0 / float(max_dim)
        sw = max(16, int(round(w * scale)))
        sh = max(16, int(round(h * scale)))
        small = cv2.resize(src, (sw, sh), interpolation=cv2.INTER_AREA)
        sigma_s = max(2.0, 0.012 * max(sw, sh))
        base_small = cv2.bilateralFilter(small, d=9, sigmaColor=0.14, sigmaSpace=sigma_s)
        return cv2.resize(base_small, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32)
    sigma_s = max(1.5, 0.012 * max_dim)
    return cv2.bilateralFilter(src, d=9, sigmaColor=0.14, sigmaSpace=sigma_s).astype(np.float32)


def _pivoted_power_scurve(x: np.ndarray, pivot: float, k: float) -> np.ndarray:
    xc = np.clip(x, 0.0, 1.0)
    lo = pivot * np.power(np.maximum(xc / pivot, 0.0), k)
    hi = 1.0 - (1.0 - pivot) * np.power(np.maximum((1.0 - xc) / (1.0 - pivot), 0.0), k)
    return np.where(xc <= pivot, lo, hi).astype(np.float32)


def _rotate_primary_vec(base: np.ndarray, hue: float, sat: float) -> np.ndarray:
    """Rotate an RGB primary vector around the neutral (1,1,1) axis and scale its chromaticity."""
    angle = np.deg2rad((hue / 100.0) * 32.0)
    c = float(np.cos(angle))
    s = float(np.sin(angle))
    k = np.array([1.0, 1.0, 1.0], dtype=np.float64) / np.sqrt(3.0)
    k_dot_v = float(np.dot(k, base))
    v = base * c + np.cross(k, base) * s + k * k_dot_v * (1.0 - c)
    y = 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]
    sat_scale = 1.0 + (sat / 100.0) * 0.65
    return y + (v - y) * sat_scale


def build_calibration_matrix(cal: CalibrationSettings) -> np.ndarray:
    """
    Build a white-balance-preserving 3x3 linear RGB primary calibration matrix.
    Each row is normalized to sum to 1.0 so neutral greys and studio white never shift.
    """
    r_vec = _rotate_primary_vec(np.array([1.0, 0.0, 0.0], dtype=np.float64), cal.redHue, cal.redSat)
    g_vec = _rotate_primary_vec(np.array([0.0, 1.0, 0.0], dtype=np.float64), cal.greenHue, cal.greenSat)
    b_vec = _rotate_primary_vec(np.array([0.0, 0.0, 1.0], dtype=np.float64), cal.blueHue, cal.blueSat)
    mat = np.column_stack([r_vec, g_vec, b_vec])
    row_sums = mat.sum(axis=1, keepdims=True)
    row_sums = np.where(np.abs(row_sums) > 1e-4, row_sums, 1.0)
    mat = mat / row_sums
    return mat.astype(np.float32)


def _eval_monotone_cubic_spline(x: np.ndarray, points: list[list[float]]) -> np.ndarray:
    """Fritsch-Carlson Monotone Cubic Hermite Spline (smooth, zero overshoot, Lightroom-style)."""
    pts = sorted(points, key=lambda p: p[0])
    n = len(pts)
    if n < 2:
        return x
    if n == 2 and pts[0] == [0.0, 0.0] and pts[1] == [1.0, 1.0]:
        return x

    xs = np.array([p[0] for p in pts], dtype=np.float32)
    ys = np.array([p[1] for p in pts], dtype=np.float32)
    if n == 2:
        return np.clip(np.interp(np.clip(x, 0.0, 1.0), xs, ys), 0.0, 1.0).astype(np.float32)

    dx = np.diff(xs)
    dx = np.where(dx < 1e-6, 1e-6, dx)
    sec = np.diff(ys) / dx

    m = np.zeros(n, dtype=np.float32)
    m[0] = sec[0]
    m[-1] = sec[-1]
    for i in range(1, n - 1):
        if sec[i - 1] * sec[i] <= 0.0:
            m[i] = 0.0
        else:
            m[i] = 0.5 * (sec[i - 1] + sec[i])

    # Fritsch-Carlson monotonicity constraint
    for i in range(n - 1):
        if abs(sec[i]) < 1e-6:
            m[i] = 0.0
            m[i + 1] = 0.0
        else:
            a = m[i] / sec[i]
            b = m[i + 1] / sec[i]
            s = a * a + b * b
            if s > 9.0:
                tau = 3.0 / np.sqrt(s)
                m[i] = tau * a * sec[i]
                m[i + 1] = tau * b * sec[i]

    # Evaluate via fast 256-sample LUT so 20MP images stay instant
    grid_x = np.linspace(0.0, 1.0, 256, dtype=np.float32)
    lut_y = np.empty_like(grid_x)
    for idx, gx in enumerate(grid_x):
        if gx <= xs[0]:
            lut_y[idx] = ys[0]
        elif gx >= xs[-1]:
            lut_y[idx] = ys[-1]
        else:
            seg = int(np.searchsorted(xs, gx, side="right")) - 1
            seg = max(0, min(n - 2, seg))
            h = dx[seg]
            t = (gx - xs[seg]) / h
            t2 = t * t
            t3 = t2 * t
            h00 = 2 * t3 - 3 * t2 + 1
            h10 = t3 - 2 * t2 + t
            h01 = -2 * t3 + 3 * t2
            h11 = t3 - t2
            lut_y[idx] = h00 * ys[seg] + h10 * h * m[seg] + h01 * ys[seg + 1] + h11 * h * m[seg + 1]

    lut_y = np.clip(lut_y, 0.0, 1.0)
    return np.interp(np.clip(x, 0.0, 1.0), grid_x, lut_y).astype(np.float32)


def _hsv_to_rgb_unit(h_deg: float, s: float) -> np.ndarray:
    h = (h_deg % 360.0) / 60.0
    c = s
    x = c * (1.0 - abs((h % 2.0) - 1.0))
    if 0 <= h < 1:
        rgb = (c, x, 0.0)
    elif 1 <= h < 2:
        rgb = (x, c, 0.0)
    elif 2 <= h < 3:
        rgb = (0.0, c, x)
    elif 3 <= h < 4:
        rgb = (0.0, x, c)
    elif 4 <= h < 5:
        rgb = (x, 0.0, c)
    else:
        rgb = (c, 0.0, x)
    return np.array(rgb, dtype=np.float32)


def apply_detail_denoise_f32(
    img: np.ndarray,
    luma_nr: float = 0.0,
    luma_detail: float = 50.0,
    color_nr: float = 0.0,
) -> np.ndarray:
    """
    Phase 113: 16-bit Float32 BT.709 YCbCr Detail Noise Reduction (1:1 parity with WebGL2).
    - Color NR operates strictly on Cb/Cr chroma channels (zero luminance sharpness loss).
    - Luminance NR operates strictly on Y with edge-preserving float32 bilateral + Luminance Detail
      edge-gated micro-contrast preservation (zero color bleed, zero 8-bit banding).
    """
    l_amt = float(np.clip(luma_nr, 0.0, 100.0))
    c_amt = float(np.clip(color_nr, 0.0, 100.0))
    if l_amt <= 1e-4 and c_amt <= 1e-4:
        return img

    src = np.clip(img.astype(np.float32, copy=False), 0.0, 1.0)
    h, w = src.shape[:2]
    res_scale = float(np.clip(max(h, w) / 2048.0, 0.65, 2.5))

    y = (0.2126 * src[..., 0] + 0.7152 * src[..., 1] + 0.0722 * src[..., 2]).astype(np.float32)
    cr = (src[..., 0] - y).astype(np.float32)
    cb = (src[..., 2] - y).astype(np.float32)

    # 1. Chroma Noise Reduction (Cb/Cr only — preserves 100% of luminance edge sharpness)
    if c_amt > 1e-4:
        c_str = c_amt / 100.0
        sigma_c = float(0.05 + 0.22 * c_str)
        sigma_s = float((2.2 + 2.8 * c_str) * min(res_scale, 1.5))
        if max(h, w) > 2600:
            sw, sh = max(32, w // 2), max(32, h // 2)
            cr_s = cv2.resize(cr, (sw, sh), interpolation=cv2.INTER_AREA)
            cb_s = cv2.resize(cb, (sw, sh), interpolation=cv2.INTER_AREA)
            cr_s = cv2.bilateralFilter(cr_s, d=7, sigmaColor=sigma_c, sigmaSpace=max(1.0, sigma_s * 0.5))
            cb_s = cv2.bilateralFilter(cb_s, d=7, sigmaColor=sigma_c, sigmaSpace=max(1.0, sigma_s * 0.5))
            cr_dn = cv2.resize(cr_s, (w, h), interpolation=cv2.INTER_LINEAR)
            cb_dn = cv2.resize(cb_s, (w, h), interpolation=cv2.INTER_LINEAR)
        else:
            cr_dn = cv2.bilateralFilter(cr, d=7, sigmaColor=sigma_c, sigmaSpace=sigma_s)
            cb_dn = cv2.bilateralFilter(cb, d=7, sigmaColor=sigma_c, sigmaSpace=sigma_s)
        c_blend = float(min(1.0, c_str * 1.15))
        cr = cr * (1.0 - c_blend) + cr_dn * c_blend
        cb = cb * (1.0 - c_blend) + cb_dn * c_blend

    # 2. Luminance Noise Reduction (Y only — edge-preserving + Luminance Detail recovery)
    if l_amt > 1e-4:
        l_str = l_amt / 100.0
        detail = float(np.clip(luma_detail, 0.0, 100.0)) / 100.0
        sigma_y = float((0.025 + 0.135 * l_str) * (1.28 - 0.68 * detail))
        sigma_s = float((1.4 + 2.2 * l_str) * min(res_scale, 1.6))
        y_dn = cv2.bilateralFilter(y, d=7, sigmaColor=sigma_y, sigmaSpace=sigma_s)

        if detail > 1e-4:
            high_freq = y - y_dn
            gx = cv2.Sobel(y_dn, cv2.CV_32F, 1, 0, ksize=3)
            gy = cv2.Sobel(y_dn, cv2.CV_32F, 0, 1, ksize=3)
            grad = np.sqrt(gx * gx + gy * gy)
            edge_gate = np.clip((grad - 0.035) / 0.10, 0.0, 1.0)
            y_dn = np.clip(y_dn + high_freq * edge_gate * (detail * 0.72), 0.0, 1.0)

        l_blend = float(l_str * 0.88)
        y = y * (1.0 - l_blend) + y_dn * l_blend

    r_out = y + cr
    b_out = y + cb
    g_out = (y - 0.2126 * r_out - 0.0722 * b_out) * (1.0 / 0.7152)
    out = np.empty_like(src, dtype=np.float32)
    out[..., 0] = r_out
    out[..., 1] = g_out
    out[..., 2] = b_out
    return np.clip(out, 0.0, 1.0)


def apply_capture_one_sharpen(
    img: np.ndarray,
    amount: float,
    radius: float = 1.0,
    threshold: float = 12.0,
    halo_suppression: float = 35.0,
) -> np.ndarray:
    """
    Phase 34: Capture One Pro 100% Luminance-Only, Edge-Thresholded, Halo-Suppressed Sharpening.
    - Operates exclusively on Rec.709 Luminance (Y) -> zero chromatic ringing / color halos.
    - Scales blur radius proportionally to image resolution (2048px reference) -> WYSIWYG export.
    - Smooth-knee Edge Threshold protects smooth skin, blue skies & shadow ISO noise.
    - Capture One Halo Suppression compresses extreme bright/dark overshoot around high-contrast edges.
    """
    amt = float(np.clip(amount, 0.0, 100.0)) / 100.0
    if amt <= 1e-4:
        return img

    h, w = img.shape[:2]
    res_scale = float(np.clip(max(h, w) / 2048.0, 0.65, 2.5))
    sigma = float(np.clip(radius, 0.5, 3.0)) * res_scale

    luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]).astype(np.float32)
    blur_y = cv2.GaussianBlur(luma, (0, 0), sigmaX=sigma)
    diff = luma - blur_y

    # Edge Threshold soft-knee gating (suppresses flat-area noise & fine skin pores below threshold)
    thr_norm = float(np.clip(threshold, 0.0, 100.0)) / 100.0
    if thr_norm > 1e-4:
        thr = thr_norm * 0.055
        edge_w = _smoothstep(thr * 0.35, thr * 1.45, np.abs(diff))
    else:
        edge_w = 1.0

    # Capture One Halo Suppression: soft-clip extreme bright/dark edge overshoot via tanh knee
    halo_norm = float(np.clip(halo_suppression, 0.0, 100.0)) / 100.0
    raw_delta = diff * (amt * 1.55) * edge_w
    max_delta = 0.28 * (1.0 - halo_norm) + 0.068 * halo_norm
    delta_y = (np.tanh(raw_delta / max_delta) * max_delta).astype(np.float32)

    # Protect pure black & clipped highlights from unnatural banding
    tone_env = _smoothstep(0.008, 0.04, luma) * (1.0 - 0.55 * _smoothstep(0.92, 0.995, luma))
    delta_y *= tone_env

    return np.clip(img + delta_y[..., None], 0.0, 1.0)


def _tap5_blur_pass(src: np.ndarray, dx: float, dy: float) -> np.ndarray:
    """
    Exact 5-tap linear-sampled Gaussian blur pass matching WebGL2 BLUR_FRAG_SRC bit-for-bit:
      0.227027 @ (0, 0), 0.316216 @ ±1.384615*(dx, dy), 0.070270 @ ±3.230769*(dx, dy)
    """
    h, w = src.shape[:2]

    def _shift(sx: float, sy: float) -> np.ndarray:
        M = np.array([[1.0, 0.0, -sx], [0.0, 1.0, -sy]], dtype=np.float32)
        return cv2.warpAffine(
            src,
            M,
            (w, h),
            flags=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

    out = src * 0.227027
    out += (_shift(dx * 1.384615, dy * 1.384615) + _shift(-dx * 1.384615, -dy * 1.384615)) * 0.316216
    out += (_shift(dx * 3.230769, dy * 3.230769) + _shift(-dx * 3.230769, -dy * 3.230769)) * 0.070270
    return out


def apply_raw_dual_radius_deconv_f32(
    img_lin: np.ndarray,
    mode: str = "capture_one",
    iso: int | None = None,
) -> np.ndarray:
    """
    Phase 128: Capture One-Grade Dual-Radius OLPF Deconvolution (1:1 parity with WebGL2 applyRawCaptureSharpen).
    - Operates strictly in perceptual sqrt(luma) space on linear RAW [0..8.0+] -> zero hue/saturation shift!
    - Radius 1 (8-neighbor isotropic 1px kernel): restores DSLR/mirrorless AA-filter micro-detail (eyelashes, hair, pores).
    - Radius 2 (2px micro-contrast): adds Capture One-style 3D bite without halos.
    - ISO-Adaptive Threshold: low threshold at ISO <= 400; smoothly scales up at ISO 800-6400+ to never sharpen grain.
    - Asymmetric Anti-Halo Clamp + Backlit Highlight Guard (protects bright hair edges from white halo fringing).
    """
    m = (mode or "capture_one").strip().lower()
    if m == "off":
        return img_lin
    if m == "natural":
        r1_gain, r2_gain, max_neg, max_pos = 0.45, 0.14, 0.052, 0.038
    elif m == "crisp":
        r1_gain, r2_gain, max_neg, max_pos = 1.12, 0.38, 0.105, 0.076
    else:  # "capture_one" default
        r1_gain, r2_gain, max_neg, max_pos = 0.82, 0.26, 0.080, 0.058

    lin = np.maximum(img_lin.astype(np.float32, copy=False), 0.0)
    luma = 0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2]
    lc = np.sqrt(np.maximum(luma, 0.0))

    # Radius 1: 8-neighbor isotropic 1px ring (4 cardinal * 0.15 + 4 diagonal * 0.10 = 1.0)
    k1 = np.array(
        [
            [0.10, 0.15, 0.10],
            [0.15, 0.00, 0.15],
            [0.10, 0.15, 0.10],
        ],
        dtype=np.float32,
    )
    avg1 = cv2.filter2D(lc, cv2.CV_32F, k1, borderType=cv2.BORDER_REPLICATE)
    d1 = lc - avg1

    # Radius 2: 2px 4-cardinal micro-contrast ring
    k2 = np.zeros((5, 5), dtype=np.float32)
    k2[0, 2] = 0.25
    k2[4, 2] = 0.25
    k2[2, 0] = 0.25
    k2[2, 4] = 0.25
    avg2 = cv2.filter2D(lc, cv2.CV_32F, k2, borderType=cv2.BORDER_REPLICATE)
    d2 = lc - avg2

    # ISO-Adaptive Noise Threshold: 1.0x at ISO <= 200..400, up to 2.8x at ISO 6400+
    iso_val = float(iso) if (iso is not None and iso > 0) else 200.0
    iso_t = float(np.clip(np.log2(max(iso_val, 200.0) / 200.0) / 5.0, 0.0, 1.0))
    iso_mult = 1.0 + 1.8 * iso_t
    thr_lo = 0.0025 * iso_mult
    thr_hi = 0.0115 * iso_mult
    abs_d1 = np.abs(d1)
    t_edge = np.clip((abs_d1 - thr_lo) / max(thr_hi - thr_lo, 1e-6), 0.0, 1.0)
    edge_gate = t_edge * t_edge * (3.0 - 2.0 * t_edge)

    # Backlit highlight guard: smoothly attenuate above 0.84..1.18 sqrt-luma
    peak_l = np.maximum(lc, avg1)
    t_hi = np.clip((peak_l - 0.84) / (1.18 - 0.84), 0.0, 1.0)
    hi_guard = 1.0 - (t_hi * t_hi * (3.0 - 2.0 * t_hi))

    raw_delta = (d1 * r1_gain + d2 * r2_gain) * edge_gate * hi_guard
    delta = np.clip(raw_delta, -max_neg, max_pos)
    l_new = np.maximum(lc + delta, 0.0)
    ratio = np.where(lc > 1e-4, l_new / np.maximum(lc, 1e-4), 1.0)
    gain = (ratio * ratio).astype(np.float32)
    return np.maximum(lin * gain[..., None], 0.0).astype(np.float32, copy=False)


class ColorToneStage(PipelineStage):
    id = "color_tone"
    version = "1.1"

    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        img = img_rgb.astype(np.float32, copy=True)
        is_linear = bool(ctx.metadata.get("is_linear_raw", False))
        b = recipe.basic
        raw_cfg = getattr(recipe, "raw", None)
        capture_sharp_mode = str(getattr(raw_cfg, "captureSharpening", "capture_one") or "capture_one").lower()
        auto_raw_sharp_enabled = bool(ctx.metadata.get("auto_raw_capture_sharpening", True))

        # Phase 128: Capture One-Grade Dual-Radius OLPF Deconvolution on Linear RAW (1:1 parity with WebGL2)
        if is_linear and auto_raw_sharp_enabled and capture_sharp_mode != "off":
            img = apply_raw_dual_radius_deconv_f32(
                img,
                mode=capture_sharp_mode,
                iso=ctx.metadata.get("iso"),
            )

        # 1-4. TRUE SCENE-REFERRED LINEAR BASIC CONTROLS (BEFORE display clipping or camera profile!)
        # When is_linear=True, img contains unclipped linear RAW [0.0 .. 4.0+] so pulling
        # Exposure/Highlights recovers real highlight detail instead of turning white into grey!
        raw_clip_w: np.ndarray | float = 0.0
        if is_linear or any(
            abs(v) > 1e-4
            for v in (b.temperature, b.tint, b.exposure, b.highlights, b.shadows, b.whites, b.blacks)
        ):
            lin = np.maximum(img, 0.0) if is_linear else np.power(np.clip(img, 0.0, 1.0), 2.2)

            if abs(b.temperature) > 1e-4 or abs(b.tint) > 1e-4:
                lin = apply_bradford_wb(lin, b.temperature, b.tint)

            # Phase 146 + 147: Capture Pre-Exposure sensor values + Stage 1A Partial-Channel Highlight Reconstruction
            raw_luma = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
            raw_min_ch = np.min(lin, axis=-1)
            raw_max_ch = np.max(lin, axis=-1)
            raw_mid_ch = lin[..., 0] + lin[..., 1] + lin[..., 2] - raw_min_ch - raw_max_ch
            raw_achrom = 1.0 - _smoothstep(0.04, 0.22, (raw_max_ch - raw_min_ch) / np.maximum(raw_luma, 1e-4))
            raw_clip_w = (
                _smoothstep(1.45, 2.80, raw_min_ch) if is_linear else _smoothstep(0.92, 0.995, raw_min_ch)
            ) * raw_achrom

            # Stage 1A: Partial-Channel Skin / Warm Lamp / Sky Reconstruction (prevents single-channel flat blobs)
            if is_linear and (b.highlights < -1.0 or b.whites < -1.0):
                part_gate = _smoothstep(0.85, 1.45, raw_max_ch) * (1.0 - _smoothstep(0.95, 1.45, raw_min_ch))
                rec_amt = float(np.clip(max(-b.highlights, -b.whites) / 100.0, 0.0, 1.0)) * part_gate
                soft_cap = (raw_mid_ch * 1.45 + 0.25)[..., None]
                recon = np.minimum(lin, np.maximum(lin * 0.82, soft_cap))
                w_rec = (0.45 * rec_amt)[..., None]
                lin = (lin * (1.0 - w_rec) + recon * w_rec).astype(np.float32, copy=False)

            if abs(b.exposure) > 1e-4:
                # Phase 123 + Phase 146: Smooth Hybrid Filmic Exposure (exact 1:1 parity with WebGL2 & Mobile)
                ev_val = float(b.exposure)
                y0 = raw_luma
                if ev_val > 0.0:
                    toe_keep = _smoothstep(0.0002, 0.024, y0)
                    anchor_amt = 0.44 * min(ev_val / 2.0, 1.0)
                    hi_taper = _smoothstep(0.26, 1.20, y0) * 0.24 * min(ev_val / 2.5, 1.0)
                    eff_ev = ev_val * ((1.0 - anchor_amt) + anchor_amt * toe_keep) * (1.0 - hi_taper)
                    lin = lin * np.power(2.0, eff_ev, dtype=np.float32)[..., None]
                    y1 = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                    mid_w = _smoothstep(0.03, 0.18, y1) * (1.0 - _smoothstep(0.65, 1.25, y1))
                    sat_gain = (1.0 + 0.07 * min(ev_val / 2.0, 1.0) * mid_w)[..., None]
                    lin = np.maximum(y1[..., None] + (lin - y1[..., None]) * sat_gain, 0.0)
                else:
                    sh_cushion = 1.0 - 0.30 * min(-ev_val / 2.5, 1.0) * (1.0 - _smoothstep(0.002, 0.030, y0))
                    lin = lin * np.power(2.0, ev_val * sh_cushion, dtype=np.float32)[..., None]
                    y1 = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                    sh_desat = (0.06 * min(-ev_val / 2.5, 1.0) * (1.0 - _smoothstep(0.002, 0.025, y1)))[..., None]
                    lin = np.maximum(lin * (1.0 - sh_desat) + y1[..., None] * sh_desat, 0.0)

            pv_str = str(getattr(recipe.raw, "processVersion", "v7") or "v7")
            if is_linear and pv_str == "v7":
                # Phase 156/157: Process v7 Capture One Natural -0.75 EV Linear Baseline + Shadow-Toe Protection
                y_base = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                base_sh_cushion = 1.0 - 0.28 * (1.0 - _smoothstep(0.002, 0.035, y_base))
                lin = lin * np.power(2.0, -0.75 * base_sh_cushion, dtype=np.float32)[..., None]

            if any(abs(v) > 1e-4 for v in (b.highlights, b.shadows, b.whites, b.blacks)) or (is_linear and b.exposure > 0.6):
                # Phase 60: Capture One Pro 4-Zone High Dynamic Range Engine
                # Edge-aware illumination-guided Highlights/Shadows + clean 4-zone separation
                # + Peak Specular Guard + True Linear Black-Point Toe Pivot.
                lin_luma = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                p_luma = lin_luma / (lin_luma + 0.5)
                if abs(b.highlights) > 1e-4 or abs(b.shadows) > 1e-4:
                    p_base = _compute_edge_aware_base_luma(p_luma)
                    p_guide = p_luma * 0.28 + p_base * 0.72
                    detail = p_luma - p_base
                else:
                    p_guide = p_luma
                    detail = None

                ev = np.zeros_like(p_luma)

                # Zone 1: Capture One Classic Highlight (-100..+100) — Strictly Monotonic C1 Rational Shoulder
                # g'(x) = 1 / (1 + a*x)^2 > 0 EVERYWHERE: ZERO inversion, ZERO grey spike, ZERO edge halo, clean whites!
                if b.highlights < -1e-4 or b.whites < -1e-4:
                    y0 = np.maximum(lin_luma, 1e-6)
                    y_cur = y0.copy()
                    if b.highlights < -1e-4:
                        h_amt = float(np.clip(-b.highlights / 100.0, 0.0, 1.0))
                        ev_bonus = (
                            min(0.55, (float(b.exposure) - 0.25) * 0.25)
                            if (is_linear and b.exposure > 0.25)
                            else 0.0
                        )
                        xh = np.maximum(0.0, y_cur - 0.20)
                        ah = ((1.10 + ev_bonus) if is_linear else 0.90) * h_amt
                        y_cur = np.minimum(y_cur, 0.20) + xh / (1.0 + ah * xh)
                    if b.whites < -1e-4:
                        # Zone 2: Stronger Smooth Monotonic White Ceiling Pull
                        w_amt = float(np.clip(-b.whites / 100.0, 0.0, 1.0))
                        xw = np.maximum(0.0, y_cur - 0.12)
                        y_cur = np.minimum(y_cur, 0.12) + xw * (1.0 - 0.44 * w_amt) / (1.0 + 0.42 * w_amt * xw)
                    lin *= (y_cur / y0)[..., None]
                    lin_luma = y_cur
                    p_luma = lin_luma / (lin_luma + 0.5)
                if b.highlights > 1e-4:
                    ev += (b.highlights / 100.0) * 1.35 * _smoothstep(0.30, 0.82, p_luma)
                if b.whites > 1e-4:
                    ev += (b.whites / 100.0) * 1.40 * _smoothstep(0.38, 0.82, p_luma)

                # Zone 3: Shadows (-100..+100) — Filmic Black-Toe Anchored Shadow Lift + Local Contrast
                if abs(b.shadows) > 1e-4:
                    if b.shadows > 0.0:
                        black_anchor = 0.03 + 0.97 * _smoothstep(0.002, 0.025, p_luma)
                    else:
                        black_anchor = 0.14 + 0.86 * _smoothstep(0.0005, 0.008, p_luma)
                    sh_w = (1.0 - _smoothstep(0.05, 0.38, p_guide)) * black_anchor
                    sh_gain = (2.25 if is_linear else 1.95) if b.shadows > 0.0 else 1.45
                    ev += (b.shadows / 100.0) * sh_gain * sh_w
                    if b.shadows > 0.0 and detail is not None:
                        ev += (b.shadows / 100.0) * 0.35 * sh_w * np.clip(detail, -0.20, 0.20)

                # Zone 4: Blacks (-100..+100) — Deepest Toe Compression/Lift + True Linear Black-Point Pivot
                if abs(b.blacks) > 1e-4:
                    bl_w = 1.0 - _smoothstep(0.0, 0.14, p_luma)
                    ev += (b.blacks / 100.0) * 1.35 * bl_w

                lin *= np.power(2.0, ev)[..., None]

                if abs(b.blacks) > 1e-4:
                    if b.blacks < 0.0:
                        toe_cut = (-b.blacks / 100.0) * 0.018 * (1.0 - _smoothstep(0.0, 0.24, p_luma))
                        lin = np.maximum(lin - toe_cut[..., None], 0.0)
                    else:
                        toe_lift = (b.blacks / 100.0) * 0.014 * (1.0 - _smoothstep(0.0, 0.22, p_luma))
                        lin = lin + toe_lift[..., None]

                # Phase 148: Delicate Chroma-Gated Highlight Saturation (Capture One cerulean skies, pure white dresses)
                if b.highlights < -5.0 or b.whites < -15.0:
                    rec_str = float(np.clip(max(-b.highlights - 5.0, (-b.whites - 15.0) * 0.7) / 95.0, 0.0, 1.0))
                    hi_ch_w = _smoothstep(0.36, 0.78, p_luma) * (1.0 - 0.65 * _smoothstep(0.84, 0.96, p_luma))
                    lin_y2 = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)
                    chroma_span = (np.max(lin, axis=-1) - np.min(lin, axis=-1)) / np.maximum(lin_y2, 1e-4)
                    chroma_gate = _smoothstep(0.06, 0.28, chroma_span)
                    sat_boost = (1.0 + 0.16 * rec_str * hi_ch_w * chroma_gate)[..., None]
                    lin = np.maximum(lin_y2[..., None] + (lin - lin_y2[..., None]) * sat_boost, 0.0)

                # Phase 146: Deep-shadow chroma stabilization when lifting strong +Shadows OR pushing +Exposure in dark scenes
                sh_noise_str = max(
                    min(1.0, (b.shadows - 10.0) / 90.0) if b.shadows > 10.0 else 0.0,
                    min(0.75, (float(b.exposure) - 0.6) / 2.4) if (is_linear and b.exposure > 0.6) else 0.0,
                )
                if sh_noise_str > 1e-3:
                    sh_ch_w = (1.0 - _smoothstep(0.002, 0.055, p_luma))[..., None]
                    lin_ys = np.maximum(0.2126 * lin[..., 0] + 0.7152 * lin[..., 1] + 0.0722 * lin[..., 2], 0.0)[..., None]
                    lin = lin * (1.0 - 0.26 * sh_noise_str * sh_ch_w) + lin_ys * (0.26 * sh_noise_str * sh_ch_w)

            # Phase 157: Process Version Filmic Shoulder (v7=0.66, v6=0.74, v5=0.80)
            if pv_str == "v5":
                knee, s0, s1 = 0.80, 1.60, 4.00
            elif pv_str == "v6":
                knee, s0, s1 = 0.74, 1.40, 3.80
            else:
                knee, s0, s1 = 0.66, 1.15, 3.20
            span = 1.0 - knee
            lin_pos = np.maximum(lin, 0.0)
            over_c = np.maximum(lin_pos - knee, 0.0)
            rgb_chan = np.where(lin_pos > knee, knee + span * (over_c / (over_c + span)), lin_pos)
            max_ch = np.maximum(np.max(lin_pos, axis=-1, keepdims=True), 1e-6)
            over_m = np.maximum(max_ch - knee, 0.0)
            m_mapped = np.where(max_ch > knee, knee + span * (over_m / (over_m + span)), max_ch)
            rgb_hue_exact = lin_pos * (m_mapped / max_ch)
            w_spec = np.clip(_smoothstep(s0, s1, max_ch), 0.0, 1.0)
            lin = rgb_hue_exact * (1.0 - w_spec) + rgb_chan * w_spec
            img = np.power(np.clip(lin, 0.0, 1.0), 1.0 / 2.2)

        # 4a. Phase 125 + 147: Capture One Base Curve (auto-relaxes upward highlight boost on -Hi / -Wh)
        hi_relax = float(np.clip(max(-b.highlights, -b.whites) / 100.0, 0.0, 1.0))
        src_path = Path(ctx.metadata["src_path"]) if ctx.metadata.get("src_path") else None
        cache_dir = Path(ctx.metadata["cache_dir"]) if ctx.metadata.get("cache_dir") else None
        camera_model = ctx.metadata.get("camera_model")
        eff_profile = recipe.raw.profile
        base_curve = getattr(recipe.raw, "baseCurve", "film_standard") or "film_standard"
        if is_linear and eff_profile != "camera_match" and recipe.raw.profileAmount > 1e-4 and base_curve != "linear":
            c0 = np.clip(img, 0.0, 1.0)
            if base_curve == "film_high_contrast":
                bc = np.power(c0, 0.90)
                bc = np.clip(bc + 0.115 * np.sin(np.pi * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0)
            elif base_curve == "film_extra_shadow":
                bc = np.power(c0, 0.84)
                sh_w = _smoothstep(0.01, 0.12, bc) * (1.0 - _smoothstep(0.18, 0.52, bc))
                bc = np.clip(bc + 0.075 * sh_w, 0.0, 1.0)
                bc = np.clip(bc + 0.030 * np.sin(np.pi * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0)
            else:
                bc = np.power(c0, 0.88)
                bc = np.clip(bc + 0.055 * np.sin(np.pi * (2.0 * bc - 1.0)) * (bc * (1.0 - bc) * 4.0), 0.0, 1.0)
            if hi_relax > 1e-3:
                bc_up = np.maximum(bc - c0, 0.0)
                bc = bc - bc_up * (0.60 * hi_relax * _smoothstep(0.52, 0.88, c0))
            img = bc.astype(np.float32, copy=False)

        # 4b. Apply Camera Profile AFTER linear highlight/shadow recovery & Base Curve (with Highlight Auto-Relaxation)
        pre_prof = img.copy() if hi_relax > 1e-3 else None
        img = apply_camera_profile(
            img,
            eff_profile,
            src_path=src_path,
            amount=recipe.raw.profileAmount,
            cache_dir=cache_dir,
            file_hash=ctx.image_hash or None,
            camera_model=camera_model,
        )
        if pre_prof is not None:
            prof_up = np.maximum(img - pre_prof, 0.0)
            img = np.clip(img - prof_up * (0.60 * hi_relax * _smoothstep(0.52, 0.88, pre_prof)), 0.0, 1.0).astype(
                np.float32, copy=False
            )
            del pre_prof

        # 4c. Camera Calibration (3x3 white-balance-preserving linear RGB primary matrix + Shadows Tint)
        cal = recipe.calibration
        has_cal_primaries = any(
            abs(v) > 1e-4
            for v in (cal.redHue, cal.redSat, cal.greenHue, cal.greenSat, cal.blueHue, cal.blueSat)
        )
        if has_cal_primaries or abs(cal.shadowsTint) > 1e-4:
            if has_cal_primaries:
                cal_mat = build_calibration_matrix(cal)
                lin = np.power(np.clip(img, 0.0, 1.0), 2.2)
                lin = np.clip(lin @ cal_mat.T, 0.0, 1.0)
                img = np.power(lin, 1.0 / 2.2)
            if abs(cal.shadowsTint) > 1e-4:
                t = float(np.clip(cal.shadowsTint / 100.0, -1.0, 1.0))
                luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
                sh_w = ((1.0 - _smoothstep(0.05, 0.45, luma)) * _smoothstep(0.005, 0.06, luma))[..., None]
                tint_shift = np.array([0.14 * t, -0.18 * t, 0.14 * t], dtype=np.float32)
                img = np.clip(img + tint_shift * sh_w, 0.0, 1.0)

        # 2b. Phase 33: Capture One Pro Brightness (smooth midtone power curve pinned strictly at 0.0 & 1.0!)
        bri_val = float(getattr(b, "brightness", 0.0) or 0.0)
        if abs(bri_val) > 1e-4:
            bn = float(np.clip(bri_val / 100.0, -1.0, 1.0))
            gamma = float(2.0 ** (-bn * 0.72))
            y = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
            y_new = np.power(np.clip(y, 0.0, 1.0), gamma)
            rgb_new = np.power(np.clip(img, 0.0, 1.0), gamma)
            lum_scale = (y_new / np.maximum(y, 1e-4))[..., None]
            lum_col = np.clip(img * lum_scale, 0.0, 1.0)
            # 85% luminance-preserving + 15% natural RGB curve keeps skin warmth healthy with zero highlight clip
            l_w = (0.85 * _smoothstep(0.004, 0.03, y))[..., None]
            img = np.clip(rgb_new * (1.0 - l_w) + lum_col * l_w, 0.0, 1.0)

        # 3. Capture One Film-Standard 18% Middle-Grey (0.46) Power S-Curve Contrast
        # 90% Luminance-Preserving (keeps skin hues natural) + Studio White / Deep Black protection
        if abs(b.contrast) > 1e-4:
            c = float(np.clip(b.contrast / 100.0, -1.0, 1.0))
            pivot = 0.46
            k = float(2.0 ** (c * 0.90))
            y = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
            y_new = _pivoted_power_scurve(y, pivot, k)
            rgb_col = _pivoted_power_scurve(img, pivot, k)
            lum_scale = (y_new / np.maximum(y, 1e-4))[..., None]
            lum_col = np.clip(img * lum_scale, 0.0, 1.0)
            lum_weight = (0.90 * _smoothstep(0.004, 0.025, y))[..., None]
            contrast_col = rgb_col * (1.0 - lum_weight) + lum_col * lum_weight
            protect = (_smoothstep(0.012, 0.07, y) * (1.0 - _smoothstep(0.92, 0.99, y)))[..., None]
            blend = 0.28 + 0.72 * protect
            img = np.clip(img * (1.0 - blend) + contrast_col * blend, 0.0, 1.0)

        # 5. Phase 34: Capture One Pro Clarity, Structure & Texture (100% Luminance-only, zero color halos)
        struct_val = float(getattr(b, "structure", 0.0) or 0.0)
        if abs(b.clarity) > 1e-4 or abs(b.texture) > 1e-4 or abs(struct_val) > 1e-4:
            h_img, w_img = img.shape[:2]
            res_scale = float(np.clip(max(h_img, w_img) / 2048.0, 0.5, 2.5))
            luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]).astype(np.float32)
            delta_y = np.zeros_like(luma)
            mid_env = 0.20 + 0.80 * np.clip(4.0 * luma * (1.0 - luma), 0.0, 1.0)
            if abs(b.clarity) > 1e-4:
                blur_c = cv2.GaussianBlur(luma, (0, 0), sigmaX=max(3.0, 11.0 * res_scale))
                delta_y += (luma - blur_c) * (b.clarity / 100.0) * 0.52 * mid_env
            if abs(struct_val) > 1e-4:
                # Capture One Structure: crisp micro-contrast with soft halo compression
                blur_s = cv2.GaussianBlur(luma, (0, 0), sigmaX=max(1.2, 3.6 * res_scale))
                diff_s = luma - blur_s
                diff_s = np.tanh(diff_s / 0.14) * 0.14
                delta_y += diff_s * (struct_val / 100.0) * 0.62 * (0.35 + 0.65 * mid_env)
            if abs(b.texture) > 1e-4:
                blur_t = cv2.GaussianBlur(luma, (0, 0), sigmaX=max(0.8, 1.8 * res_scale))
                delta_y += (luma - blur_t) * (b.texture / 100.0) * 0.45 * (0.30 + 0.70 * mid_env)
            img = np.clip(img + delta_y[..., None], 0.0, 1.0)

        # 6. Dehaze
        if abs(b.dehaze) > 1e-4:
            dh = b.dehaze / 100.0
            img = np.clip((img - dh * 0.08) * (1.0 + dh * 0.22), 0.0, 1.0)

        # 7. Vibrance & Saturation
        if abs(b.vibrance) > 1e-4 or abs(b.saturation) > 1e-4:
            luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2])[..., None]
            if abs(b.vibrance) > 1e-4:
                max_c = np.max(img, axis=-1, keepdims=True)
                min_c = np.min(img, axis=-1, keepdims=True)
                cur_sat = max_c - min_c
                vib_amount = (b.vibrance / 100.0) * (1.0 - cur_sat)
                img = np.clip(luma + (img - luma) * (1.0 + vib_amount), 0.0, 1.0)
            if abs(b.saturation) > 1e-4:
                sat_scale = 1.0 + (b.saturation / 100.0)
                img = np.clip(luma + (img - luma) * sat_scale, 0.0, 1.0)

        # 8. Monotone Cubic Spline Tone Curve (Chroma-Preserving Luma + RGB master + R/G/B)
        tc = recipe.toneCurve
        if tc.luma and (len(tc.luma) != 2 or tc.luma[0] != [0.0, 0.0] or tc.luma[1] != [1.0, 1.0]):
            y = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
            y_new = _eval_monotone_cubic_spline(y, tc.luma)
            ratio = y_new / np.maximum(y, 1e-4)
            scaled = img * ratio[..., None]
            max_s = np.max(scaled, axis=-1, keepdims=True)
            over = np.maximum(max_s - 1.0, 0.0)
            hi_blend = over / (over + 0.35)
            y_new_3 = y_new[..., None]
            col_ratio = np.clip(scaled * (1.0 - hi_blend) + y_new_3 * hi_blend, 0.0, 1.0)
            col_add = np.clip(img + (y_new - y)[..., None], 0.0, 1.0)
            w_black = _smoothstep(0.005, 0.04, y)[..., None]
            img = np.clip(col_add * (1.0 - w_black) + col_ratio * w_black, 0.0, 1.0)
        for c_idx in range(3):
            img[..., c_idx] = _eval_monotone_cubic_spline(img[..., c_idx], tc.rgb)
        img[..., 0] = _eval_monotone_cubic_spline(img[..., 0], tc.r)
        img[..., 1] = _eval_monotone_cubic_spline(img[..., 1], tc.g)
        img[..., 2] = _eval_monotone_cubic_spline(img[..., 2], tc.b)

        # 9. Phase 118: Partition-of-Unity Asymmetric Neighbor-to-Neighbor 8-Band HSL / Color Mixer
        # Guarantees sum(weights) === 1.0 at every hue (zero Red/Yellow bleed across Orange skin, zero sky/green dip),
        # true -100% selective desaturation, soft +100% saturation roll-off, and BT.709 perceptual luminance!
        hsl = recipe.hsl
        has_hsl = any(
            abs(getattr(getattr(hsl, prop), cname)) > 1e-4
            for prop in ("hue", "saturation", "luminance")
            for cname, _, _, _ in HSL_BAND_SPECS
        )
        if has_hsl:
            orig_y_hsl = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]).astype(np.float32)
            hsv = cv2.cvtColor(np.clip(img, 0.0, 1.0), cv2.COLOR_RGB2HSV)
            h_deg = hsv[..., 0]
            s_ch = hsv[..., 1]
            v_ch = hsv[..., 2]

            sat_gate = _smoothstep(0.035, 0.16, s_ch)
            hi_gate = 1.0 - _smoothstep(0.92, 0.996, v_ch)
            hsl_gate = sat_gate * hi_gate

            dh = np.zeros_like(h_deg)
            ds_norm = np.zeros_like(s_ch)
            dl_norm = np.zeros_like(v_ch)
            for cname, center, left_span, right_span in HSL_BAND_SPECS:
                h_val = getattr(hsl.hue, cname)
                s_val = getattr(hsl.saturation, cname)
                l_val = getattr(hsl.luminance, cname)
                if abs(h_val) < 1e-4 and abs(s_val) < 1e-4 and abs(l_val) < 1e-4:
                    continue
                d_signed = ((h_deg - center + 180.0) % 360.0) - 180.0
                span = np.where(d_signed < 0.0, left_span, right_span)
                u_norm = np.clip(np.abs(d_signed) / span, 0.0, 1.0)
                weight = (0.5 * (1.0 + np.cos(np.pi * u_norm))).astype(np.float32) * hsl_gate
                h_shift_span = min(38.0, (left_span if h_val < 0.0 else right_span) * 0.72)
                dh += weight * (h_val / 100.0) * h_shift_span
                ds_norm += weight * (s_val / 100.0)
                dl_norm += weight * (l_val / 100.0)

            hsv[..., 0] = (h_deg + dh) % 360.0
            # True -100% selective desaturation + soft vibrance-protected +100% saturation roll-off
            s_neg = s_ch * np.clip(1.0 + ds_norm, 0.0, 1.0)
            s_pos = s_ch + (1.0 - s_ch) * np.clip(ds_norm, 0.0, 1.0) * 0.75 * _smoothstep(0.0, 0.22, s_ch)
            hsv[..., 1] = np.clip(np.where(ds_norm < 0.0, s_neg, s_pos), 0.0, 1.0)
            rgb_hsl = np.clip(cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB), 0.0, 1.0)

            # Perceptual BT.709 Luminance scaling + Hue/Sat luminance stabilization
            new_y_hsl = (0.2126 * rgb_hsl[..., 0] + 0.7152 * rgb_hsl[..., 1] + 0.0722 * rgb_hsl[..., 2]).astype(np.float32)
            lum_mult = np.where(dl_norm < 0.0, np.power(2.0, dl_norm * 1.15), 1.0 + dl_norm * 0.58)
            target_y = np.clip(orig_y_hsl * lum_mult, 0.0, 1.0)
            luma_ratio = np.clip(target_y / np.maximum(new_y_hsl, 1e-4), 0.35, 1.85)[..., None]
            lock_w = (0.55 + 0.35 * np.clip(np.abs(dl_norm) * 2.0, 0.0, 1.0))[..., None]
            img = np.clip(rgb_hsl * ((1.0 - lock_w) + lock_w * luma_ratio), 0.0, 1.0)

        # 9b. Point Color (Lightroom 2024+ Targeted 3D Hue/Sat/Lum Swatches, up to 4)
        pc_list = [
            s
            for s in (getattr(recipe, "pointColor", None) or [])[:4]
            if s.enabled and (abs(s.hueShift) > 1e-4 or abs(s.satShift) > 1e-4 or abs(s.lumShift) > 1e-4)
        ]
        if pc_list:
            hsv_pc = cv2.cvtColor(np.clip(img, 0.0, 1.0), cv2.COLOR_RGB2HSV)
            h_pc = hsv_pc[..., 0]
            s_pc = hsv_pc[..., 1]
            v_pc = hsv_pc[..., 2]
            dh_pc = np.zeros_like(h_pc)
            ds_pc = np.zeros_like(s_pc)
            dl_pc = np.zeros_like(v_pc)
            for sw in pc_list:
                r_scale = 0.4 + (float(sw.range) / 100.0) * 1.2
                dist_h = np.abs(((h_pc - float(sw.srcHue) + 180.0) % 360.0) - 180.0) / (28.0 * r_scale)
                dist_s = np.abs(s_pc - float(sw.srcSat)) / (0.35 * r_scale)
                dist_l = np.abs(v_pc - float(sw.srcLum)) / (0.38 * r_scale)
                d3 = np.sqrt(dist_h * dist_h + dist_s * dist_s + dist_l * dist_l)
                w = 1.0 - _smoothstep(0.35, 1.25, d3)
                if sw.srcSat > 0.08:
                    w = w * _smoothstep(0.03, 0.14, s_pc)
                dh_pc += w * (float(sw.hueShift) / 100.0) * 45.0
                ds_pc += w * (float(sw.satShift) / 100.0) * 0.75
                dl_pc += w * (float(sw.lumShift) / 100.0) * 0.45
            hsv_pc[..., 0] = (h_pc + dh_pc) % 360.0
            hsv_pc[..., 1] = np.clip(s_pc * (1.0 + ds_pc), 0.0, 1.0)
            hsv_pc[..., 2] = np.clip(v_pc * (1.0 + dl_pc), 0.0, 1.0)
            img = np.clip(cv2.cvtColor(hsv_pc, cv2.COLOR_HSV2RGB), 0.0, 1.0)

        # 9c. Lens Profile Vignette Compensation + Manual Lens Vignette Fix
        lt = getattr(recipe, "lensTransform", None)
        prof_v1 = 0.0
        prof_v2 = 0.0
        if lt is not None and getattr(lt, "profileEnabled", False):
            vig_mult = float(getattr(lt, "profileVignette", 100.0)) / 100.0
            if vig_mult > 1e-4:
                lp = resolve_lens_correction_params(
                    getattr(lt, "profileId", "auto"),
                    lens_model=ctx.metadata.get("lens_model"),
                    camera_model=ctx.metadata.get("camera_model"),
                    focal_length=ctx.metadata.get("focal_length"),
                    aperture=ctx.metadata.get("aperture"),
                )
                prof_v1 = float(lp["v1"]) * vig_mult
                prof_v2 = float(lp["v2"]) * vig_mult

        if lt is not None and (abs(prof_v1) > 1e-5 or abs(prof_v2) > 1e-5 or abs(lt.vignetteFix) > 1e-4):
            lh, lw = img.shape[:2]
            yy, xx = np.mgrid[0:lh, 0:lw].astype(np.float32)
            lpx = (xx / max(1.0, float(lw - 1)) - 0.5) * 2.0
            lpy = (yy / max(1.0, float(lh - 1)) - 0.5) * 2.0
            r2 = np.clip((lpx * lpx + lpy * lpy) * 0.5, 0.0, 1.0)[..., None]
            lin_v = np.power(np.clip(img, 0.0, 1.0), 2.2)
            if abs(prof_v1) > 1e-5 or abs(prof_v2) > 1e-5:
                falloff = np.maximum(0.25, 1.0 + prof_v1 * r2 + prof_v2 * (r2 * r2))
                lin_v = lin_v / falloff
            if abs(lt.vignetteFix) > 1e-4:
                ev = (float(lt.vignetteFix) / 100.0) * 1.15 * r2
                lin_v = lin_v * np.power(2.0, ev)
            img = np.power(np.clip(lin_v, 0.0, 1.0), 1.0 / 2.2)

        # 10. Phase 117: DaVinci / Capture One Linear-Space Lift-Gamma-Gain 3-Way + Global Color Grading
        cg = recipe.colorGrading
        wheels = (cg.shadows, cg.midtones, cg.highlights, cg.globalWheel)
        if any(w.sat > 1e-4 or abs(w.lum) > 1e-4 for w in wheels):
            luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
            pivot = 0.5 - (cg.balance / 100.0) * 0.25
            width = 0.15 + (cg.blending / 100.0) * 0.45

            sh_w = (1.0 - _smoothstep(max(0.0, pivot - width), min(1.0, pivot + width * 0.4), luma))[..., None]
            hi_w = _smoothstep(max(0.0, pivot - width * 0.4), min(1.0, pivot + width), luma)[..., None]
            mid_w = np.clip(1.0 - sh_w - hi_w + (cg.blending / 100.0) * 0.35 * (4.0 * luma * (1.0 - luma))[..., None], 0.0, 1.0)
            chroma_env = (_smoothstep(0.012, 0.10, luma) * (1.0 - _smoothstep(0.92, 0.996, luma)))[..., None]

            lin_cg = np.power(np.clip(img, 0.0, 1.0), 2.2).astype(np.float32)

            def _wheel_tint(wh: Any) -> np.ndarray:
                if wh.sat <= 1e-4:
                    return np.zeros(3, dtype=np.float32)
                pure = _hsv_to_rgb_unit(wh.hue, 1.0)
                pure_luma = float(0.2126 * pure[0] + 0.7152 * pure[1] + 0.0722 * pure[2])
                return ((pure - pure_luma) * (wh.sat / 100.0)).astype(np.float32)

            # Shadows (Lift — pivoted at white 1.0)
            if cg.shadows.sat > 1e-4 or abs(cg.shadows.lum) > 1e-4:
                lift_c = _wheel_tint(cg.shadows) * 0.26 + (cg.shadows.lum / 100.0) * 0.14
                lin_cg = np.maximum(lin_cg + sh_w * chroma_env * lift_c * (1.0 - lin_cg), 0.0)

            # Midtones (Gamma — power curve preserving pure black 0 and pure white 1)
            if cg.midtones.sat > 1e-4 or abs(cg.midtones.lum) > 1e-4:
                gamma_c = _wheel_tint(cg.midtones) * 0.42 + (cg.midtones.lum / 100.0) * 0.24
                exp_v = 1.0 / np.maximum(0.35, 1.0 + mid_w * chroma_env * gamma_c)
                lin_cg = np.where(lin_cg > 1e-6, np.power(np.maximum(lin_cg, 1e-6), exp_v), 0.0)

            # Highlights (Gain — multiplicative pivoted at black 0.0)
            if cg.highlights.sat > 1e-4 or abs(cg.highlights.lum) > 1e-4:
                gain_c = _wheel_tint(cg.highlights) * 0.34 + (cg.highlights.lum / 100.0) * 0.22
                lin_cg = np.maximum(lin_cg * (1.0 + hi_w * chroma_env * gain_c), 0.0)

            # Global (Balanced Gain)
            if cg.globalWheel.sat > 1e-4 or abs(cg.globalWheel.lum) > 1e-4:
                glb_c = _wheel_tint(cg.globalWheel) * 0.24 + (cg.globalWheel.lum / 100.0) * 0.16
                lin_cg = np.maximum(lin_cg * (1.0 + chroma_env * glb_c), 0.0)

            img = np.power(np.clip(lin_cg, 0.0, 1.0), 1.0 / 2.2).astype(np.float32)

        # 11. 3D .cube LUT (Tetrahedral Interpolation + DOMAIN_MIN/MAX)
        if recipe.lut.path and recipe.lut.intensity > 1e-4:
            lut_path = Path(recipe.lut.path)
            if lut_path.exists():
                lut_table, dmin, dmax = _load_cached_lut(str(lut_path.resolve()))
                img = apply_3d_lut(img, lut_table, recipe.lut.intensity, domain_min=dmin, domain_max=dmax)

        # 12. Phase 113 + Phase 34: Detail (16-bit Float32 YCbCr Denoise + Capture One Halo-Free Sharpening)
        det = recipe.detail
        if det.noiseReduction > 1e-4 or det.colorNoiseReduction > 1e-4:
            img = apply_detail_denoise_f32(
                img,
                luma_nr=float(det.noiseReduction),
                luma_detail=float(getattr(det, "noiseReductionDetail", 50.0)),
                color_nr=float(det.colorNoiseReduction),
            )

        sharp_amt = float(det.sharpening)
        sharp_rad = float(getattr(det, "sharpeningRadius", 1.0) or 1.0)
        sharp_thr = float(getattr(det, "sharpeningThreshold", 12.0) or 0.0)
        halo_sup = float(getattr(det, "haloSuppression", 35.0) or 0.0)

        # Phase 128: Dual-Radius RAW Capture Sharpening already applied on linear RAW above when captureSharpening != 'off';
        # only run user Detail Sharpening here when user explicitly raises the Sharpening slider.
        if sharp_amt > 1e-4:
            img = apply_capture_one_sharpen(
                img,
                amount=sharp_amt,
                radius=sharp_rad,
                threshold=sharp_thr,
                halo_suppression=halo_sup,
            )

        # 13. Effects: Highlight-Priority Post-Crop Vignette + Midtone-Weighted Organic Film Grain
        fx = getattr(recipe, "effects", None)
        if fx is not None:
            h, w = img.shape[:2]
            if abs(fx.vignetteAmount) > 1e-4:
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                px = (xx / max(1.0, float(w - 1)) - 0.5) * 2.0
                py = (yy / max(1.0, float(h - 1)) - 0.5) * 2.0
                # Superellipse exponent driven by roundness (-100 = square/rect, 0 = ellipse, +100 = circular)
                r_norm = float(np.clip(fx.vignetteRoundness / 100.0, -1.0, 1.0))
                aspect = float(w) / max(1.0, float(h))
                if r_norm > 0.0:
                    # Blend toward true circle
                    px_c = px * (1.0 + r_norm * (aspect - 1.0)) if aspect > 1.0 else px
                    py_c = py * (1.0 + r_norm * (1.0 / aspect - 1.0)) if aspect < 1.0 else py
                    dist = np.sqrt(px_c * px_c + py_c * py_c)
                else:
                    p_exp = 2.0 + (-r_norm) * 3.0
                    dist = np.power(np.power(np.abs(px), p_exp) + np.power(np.abs(py), p_exp), 1.0 / p_exp)

                mid = 0.25 + (float(fx.vignetteMidpoint) / 100.0) * 0.95
                feath = max(0.06, (float(fx.vignetteFeather) / 100.0) * 0.85)
                vig = _smoothstep(mid - feath * 0.5, mid + feath * 0.65, dist)[..., None]

                amt = float(fx.vignetteAmount) / 100.0
                if amt < 0.0:
                    # Highlight-Priority darkening: protects bright studio highlights from turning muddy grey
                    luma = (0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2])[..., None]
                    hi_protect = _smoothstep(0.76, 0.98, luma)
                    lin = np.power(np.clip(img, 0.0, 1.0), 2.2)
                    ev = amt * 3.6 * vig * (1.0 - 0.50 * hi_protect)
                    img = np.power(np.clip(lin * np.power(2.0, ev), 0.0, 1.0), 1.0 / 2.2)
                else:
                    img = np.clip(img + (1.0 - img) * (amt * 0.95 * vig), 0.0, 1.0)

            if fx.glowAmount > 1e-4:
                luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
                style = getattr(fx, "glowStyle", "bloom") or "bloom"
                thr = float(fx.glowThreshold) / 100.0
                if style == "gentle_aura":
                    eff_thr = max(0.08, thr - 0.22)
                    soft = 0.22
                elif style == "diffusion":
                    eff_thr = max(0.10, thr - 0.14)
                    soft = 0.18
                else:
                    eff_thr = thr
                    soft = 0.14

                hi_mask = _smoothstep(max(0.0, eff_thr - soft), min(1.0, eff_thr + soft), luma)[..., None]
                hi_src = img * hi_mask

                # Tint color from glowHue (0..360) & glowSat (0..100)
                g_sat = float(np.clip(getattr(fx, "glowSat", 0.0) / 100.0, 0.0, 1.0))
                if g_sat > 1e-4:
                    g_hue = float(getattr(fx, "glowHue", 38.0)) % 360.0
                    tint_pure = _hsv_to_rgb_unit(g_hue, 1.0)
                    tint = (1.0 - g_sat) * np.ones(3, dtype=np.float32) + g_sat * tint_pure
                else:
                    tint = np.ones(3, dtype=np.float32)

                rad_norm = float(fx.glowRadius) / 100.0

                if style == "directional":
                    # Resolution-independent 512px optical FBO + exact 4-pass x 2-subpass directional streak
                    # matching WebGL2 runDirectionalBlur() 100% WYSIWYG across Preview, Develop & Full-Res Export!
                    opt_scale = min(1.0, 512.0 / float(max(w, h)))
                    bw = max(8, int(round(w * opt_scale)))
                    bh = max(8, int(round(h * opt_scale)))
                    small = cv2.resize(hi_src, (bw, bh), interpolation=cv2.INTER_AREA)
                    res_scale = float(max(bw, bh)) / 512.0
                    ang = np.deg2rad(float(getattr(fx, "glowDirection", 0.0)))
                    ca, sa = float(np.cos(ang)), float(np.sin(ang))
                    bloom_s = small
                    for p in range(4):
                        spread = (2.0 + rad_norm * 8.2) * (1.0 + p * 0.95) * res_scale
                        bloom_s = _tap5_blur_pass(bloom_s, ca * spread, sa * spread)
                        bloom_s = _tap5_blur_pass(bloom_s, ca * spread * 1.15, sa * spread * 1.15)
                else:
                    bw, bh = max(8, w // 4), max(8, h // 4)
                    small = cv2.resize(hi_src, (bw, bh), interpolation=cv2.INTER_AREA)
                    sigma = max(1.5, rad_norm * max(bw, bh) * (0.12 if style == "diffusion" else 0.095))
                    bloom_s = cv2.GaussianBlur(small, (0, 0), sigmaX=sigma)
                    if style == "cinematic_glow":
                        core_s = cv2.GaussianBlur(small, (0, 0), sigmaX=max(0.8, sigma * 0.35))
                        bloom_s = bloom_s * 0.72 + core_s * 0.65

                bloom = cv2.resize(bloom_s, (w, h), interpolation=cv2.INTER_LINEAR)
                g_amt = (float(fx.glowAmount) / 100.0) * (2.85 if style == "directional" else 2.25)
                # Soft HDR-safe roll-off so boosted Cinema/Editorial glow is bold without hard clipping
                glow_raw = np.maximum(bloom * g_amt * tint[None, None, :], 0.0)
                glow_layer = np.clip(1.0 - np.exp(-glow_raw), 0.0, 1.0)

                if style == "diffusion":
                    # Black Pro-Mist: lush screen bloom + rich shadow veil protecting pure black
                    img = np.clip(1.0 - (1.0 - img) * (1.0 - glow_layer), 0.0, 1.0)
                    veil = (float(fx.glowAmount) / 100.0) * 0.11 * _smoothstep(0.01, 0.16, luma)[..., None]
                    img = np.clip(img + veil * tint[None, None, :], 0.0, 1.0)
                elif style == "gentle_aura":
                    # Orton dreamy aura: luminous halo preserving crisp micro-contrast
                    screened = 1.0 - (1.0 - img) * (1.0 - glow_layer * 0.94)
                    img = np.clip(img * 0.12 + screened * 0.88, 0.0, 1.0)
                elif style == "cinematic_glow":
                    screened = 1.0 - (1.0 - img) * (1.0 - glow_layer)
                    # Cinema contrast reinforcement so glow stays rich and punchy
                    c_mix = (float(fx.glowAmount) / 100.0) * 0.22
                    punch = _pivoted_power_scurve(screened, 0.45, 1.0 + c_mix * 0.68)
                    img = np.clip(screened * (1.0 - c_mix) + punch * c_mix, 0.0, 1.0)
                else:
                    # Bloom & Directional Streak: clean Screen composite
                    img = np.clip(1.0 - (1.0 - img) * (1.0 - glow_layer), 0.0, 1.0)

            if fx.halationAmount > 1e-4:
                luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
                thr = float(fx.halationThreshold) / 100.0
                hi_mask = _smoothstep(max(0.0, thr - 0.10), min(1.0, thr + 0.10), luma)
                bw, bh = max(8, w // 4), max(8, h // 4)
                small = cv2.resize(hi_mask, (bw, bh), interpolation=cv2.INTER_AREA)
                sigma = max(1.2, (float(fx.halationSpread) / 100.0) * max(bw, bh) * 0.065)
                hal_s = cv2.GaussianBlur(small, (0, 0), sigmaX=sigma)
                hal = cv2.resize(hal_s, (w, h), interpolation=cv2.INTER_LINEAR)
                # Edge-weighted halo: softly attenuate inside pure-white cores so red-orange hugs bright edges
                core_att = 1.0 - 0.65 * _smoothstep(0.92, 0.995, luma)
                hue_shift = float(fx.halationHue) / 30.0
                tint = np.array(
                    [
                        1.0,
                        float(np.clip(0.24 + hue_shift * 0.18, 0.04, 0.58)),
                        float(np.clip(0.05 - hue_shift * 0.03, 0.01, 0.18)),
                    ],
                    dtype=np.float32,
                )
                h_amt = (float(fx.halationAmount) / 100.0) * 2.25
                hal_raw = np.maximum((hal * core_att * h_amt)[..., None] * tint[None, None, :], 0.0)
                hal_layer = np.clip(1.0 - np.exp(-hal_raw), 0.0, 1.0)
                img = np.clip(1.0 - (1.0 - img) * (1.0 - hal_layer), 0.0, 1.0)

            if fx.flareAmount > 1e-4:
                yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
                nx = xx / max(1.0, float(w - 1))
                ny = yy / max(1.0, float(h - 1))
                aspect = float(w) / max(1.0, float(h))
                dx = (nx - float(fx.flareX)) * aspect
                dy = ny - float(fx.flareY)
                dist = np.sqrt(dx * dx + dy * dy)
                ang = np.arctan2(dy, dx)
                f_size = 0.25 + (float(fx.flareSize) / 100.0) * 0.95
                f_amt = (float(fx.flareAmount) / 100.0) * 1.45
                warm = float(fx.flareWarmth) / 100.0
                base_tint = np.array(
                    [
                        float(np.clip(1.0 + warm * 0.15, 0.72, 1.15)),
                        float(np.clip(0.86 + warm * 0.02, 0.70, 0.98)),
                        float(np.clip(0.68 - warm * 0.35, 0.28, 1.05)),
                    ],
                    dtype=np.float32,
                )
                flare_rgb = np.zeros((h, w, 3), dtype=np.float32)
                rot_rad = np.deg2rad(float(fx.flareAngle))

                if fx.flareStyle == "anamorphic":
                    ca, sa = float(np.cos(rot_rad)), float(np.sin(rot_rad))
                    rx = dx * ca + dy * sa
                    ry = -dx * sa + dy * ca
                    core = np.exp(-dist * (5.2 / f_size))
                    streak = np.exp(-np.abs(ry) * (34.0 / f_size)) * np.exp(-np.abs(rx) * (1.6 / f_size))
                    anam_tint = np.array(
                        [
                            float(np.clip(0.75 + warm * 0.35, 0.35, 1.1)),
                            float(np.clip(0.88 + warm * 0.05, 0.65, 1.0)),
                            float(np.clip(1.0 - warm * 0.35, 0.45, 1.15)),
                        ],
                        dtype=np.float32,
                    )
                    flare_rgb += core[..., None] * base_tint + (streak * 0.85)[..., None] * anam_tint
                elif fx.flareStyle == "backlight":
                    wash = np.exp(-dist * (1.65 / f_size))
                    core = np.exp(-dist * (4.0 / f_size)) * 0.55
                    flare_rgb += (wash * 0.68 + core)[..., None] * base_tint
                else:
                    # Warm Sunburst: soft core + radial sun-rays + 3 optical-axis chromatic lens ghosts
                    core = np.exp(-dist * (4.5 / f_size))
                    halo = np.exp(-dist * (1.8 / f_size)) * 0.42
                    rays = (
                        np.power(np.maximum(0.0, np.cos((ang - rot_rad) * 6.0)), 6.0) * 0.55
                        + np.power(np.maximum(0.0, np.cos((ang - rot_rad) * 10.0 + 0.6)), 8.0) * 0.35
                    ) * np.exp(-dist * (2.6 / f_size))
                    flare_rgb += (core + halo + rays)[..., None] * base_tint

                    # 3 subtle lens ghosts along optical axis through (0.5, 0.5)
                    for g_pos, g_rad, g_col in (
                        (-0.35, 0.07 * f_size, np.array([1.0, 0.72, 0.42], dtype=np.float32)),
                        (-0.75, 0.11 * f_size, np.array([0.65, 0.92, 0.82], dtype=np.float32)),
                        (-1.15, 0.05 * f_size, np.array([0.85, 0.62, 1.0], dtype=np.float32)),
                    ):
                        gx = 0.5 + (float(fx.flareX) - 0.5) * g_pos
                        gy = 0.5 + (float(fx.flareY) - 0.5) * g_pos
                        gd = np.sqrt(((nx - gx) * aspect) ** 2 + (ny - gy) ** 2)
                        ring = np.exp(-((gd - g_rad * 0.65) ** 2) / max(1e-5, (g_rad * 0.38) ** 2)) * 0.38
                        flare_rgb += ring[..., None] * g_col

                flare_layer = np.clip(1.0 - np.exp(-np.maximum(flare_rgb * f_amt, 0.0)), 0.0, 1.0)
                img = np.clip(1.0 - (1.0 - img) * (1.0 - flare_layer), 0.0, 1.0)

            if fx.grainAmount > 1e-4:
                rng = np.random.default_rng(42)
                g_style = getattr(fx, "grainStyle", "cubic") or "cubic"
                g_color = float(np.clip(getattr(fx, "grainColor", 0.0) or 0.0, 0.0, 100.0)) / 100.0
                res_scale = float(np.clip(max(h, w) / 2048.0, 0.75, 2.5))
                base_px = max(1.0, (1.0 + (float(fx.grainSize) / 100.0) * 3.5) * res_scale)

                style_scale_map = {
                    "fine": 0.65,
                    "silver_rich": 1.12,
                    "soft": 1.25,
                    "cubic": 1.0,
                    "harsh": 1.45,
                    "color_negative": 1.05,
                }
                size_px = max(1.0, base_px * style_scale_map.get(g_style, 1.0))
                gw = max(4, int(round(w / size_px)))
                gh = max(4, int(round(h / size_px)))
                coarse = rng.normal(0.0, 1.0, size=(gh, gw)).astype(np.float32)
                coarse_up = cv2.resize(coarse, (w, h), interpolation=cv2.INTER_LINEAR)
                fine = rng.normal(0.0, 1.0, size=(h, w)).astype(np.float32)
                rough = float(fx.grainRoughness) / 100.0

                luma = 0.2126 * img[..., 0] + 0.7152 * img[..., 1] + 0.0722 * img[..., 2]
                mid_bell = np.clip(4.0 * luma * (1.0 - luma), 0.0, 1.0)

                if g_style == "fine":
                    noise = coarse_up * (0.45 - rough * 0.25) + fine * (0.55 + rough * 0.25)
                    env = 0.10 + 0.90 * mid_bell
                    style_mult = 0.82
                elif g_style == "silver_rich":
                    raw_n = coarse_up * (1.0 - rough * 0.45) + fine * (rough * 0.45)
                    # Silver-halide organic clumping with subtle dark-crystal bite
                    noise = np.sign(raw_n) * np.power(np.abs(raw_n), 0.78) - 0.08 * np.maximum(-raw_n, 0.0)
                    sh_boost = (1.0 - _smoothstep(0.45, 0.92, luma)) * _smoothstep(0.02, 0.14, luma)
                    env = 0.16 + 0.68 * mid_bell + 0.26 * sh_boost
                    style_mult = 1.18
                elif g_style == "soft":
                    raw_n = coarse_up * (0.86 - rough * 0.20) + fine * (0.14 + rough * 0.20)
                    noise = np.tanh(raw_n * 0.75) / 0.75
                    env = 0.08 + 0.92 * np.power(mid_bell, 1.15)
                    style_mult = 0.78
                elif g_style == "harsh":
                    mw = max(4, int(round(w / max(1.0, size_px * 0.55))))
                    mh = max(4, int(round(h / max(1.0, size_px * 0.55))))
                    mid_n = cv2.resize(rng.normal(0.0, 1.0, size=(mh, mw)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
                    raw_n = coarse_up * 0.52 + mid_n * 0.30 + fine * (0.18 + rough * 0.42)
                    noise = np.sign(raw_n) * np.power(np.abs(raw_n), 0.82)
                    hi_fade = 1.0 - _smoothstep(0.84, 0.99, luma)
                    env = (0.34 + 0.66 * np.power(np.clip(1.0 - luma, 0.0, 1.0), 0.80)) * hi_fade * _smoothstep(0.005, 0.04, luma)
                    style_mult = 1.45
                else:
                    # cubic (35mm classic) & color_negative base luma structure
                    mw = max(4, int(round(w / max(1.0, size_px * 0.52))))
                    mh = max(4, int(round(h / max(1.0, size_px * 0.52))))
                    mid_n = cv2.resize(rng.normal(0.0, 1.0, size=(mh, mw)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR)
                    noise = coarse_up * (0.55 - rough * 0.25) + mid_n * 0.28 + fine * (0.17 + rough * 0.35)
                    env = 0.14 + 0.86 * mid_bell
                    style_mult = 1.0

                strength = (float(fx.grainAmount) / 100.0) * 0.22 * style_mult
                if g_color > 1e-4:
                    # Independent C-41 RGB dye-cloud grain (slightly coarser than luma grain)
                    cw = max(4, int(round(w / max(1.0, size_px * 1.15))))
                    ch = max(4, int(round(h / max(1.0, size_px * 1.15))))
                    rgb_cloud = np.stack(
                        [
                            cv2.resize(rng.normal(0.0, 1.0, size=(ch, cw)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR),
                            cv2.resize(rng.normal(0.0, 1.0, size=(ch, cw)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR),
                            cv2.resize(rng.normal(0.0, 1.0, size=(ch, cw)).astype(np.float32), (w, h), interpolation=cv2.INTER_LINEAR),
                        ],
                        axis=-1,
                    )
                    grain_rgb = noise[..., None] * (1.0 - g_color * 0.55) + rgb_cloud * (g_color * 0.78)
                    img = np.clip(img + grain_rgb * (env * strength)[..., None], 0.0, 1.0)
                else:
                    img = np.clip(img + (noise * env * strength)[..., None], 0.0, 1.0)

        return np.clip(img, 0.0, 1.0)
