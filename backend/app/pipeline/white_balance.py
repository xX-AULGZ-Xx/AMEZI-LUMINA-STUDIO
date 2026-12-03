"""Phase 68: Lightroom / Capture One-grade Bradford LMS Chromatic Adaptation White Balance Engine.

100% bit-identical math shared with apps/desktop/src/engine/whiteBalance.ts:
- CIE Planckian / Daylight Locus xy chromaticity via Mired scale
- Perpendicular Duv Green <-> Magenta tint shift
- Bradford LMS cone adaptation matrix (M_XYZ2SRGB @ M_Bradford^-1 @ D @ M_Bradford @ M_SRGB2XYZ)
- Rec.709 luminance-preserving normalization (zero brightness/exposure drift when adjusting Temp/Tint)
"""

from __future__ import annotations

import numpy as np

# Linear sRGB (D65) <-> CIE XYZ (D65) matrices (IEC 61966-2-1)
_M_SRGB_TO_XYZ = np.array(
    [
        [0.4124564, 0.3575761, 0.1804375],
        [0.2126729, 0.7151522, 0.0721750],
        [0.0193339, 0.1191920, 0.9503041],
    ],
    dtype=np.float64,
)

_M_XYZ_TO_SRGB = np.array(
    [
        [3.2404542, -1.5371385, -0.4985314],
        [-0.9692660, 1.8760108, 0.0415560],
        [0.0556434, -0.2040259, 1.0572252],
    ],
    dtype=np.float64,
)

# CIE Bradford Cone Response Matrix (used by Adobe Lightroom, Camera Raw & Capture One)
_M_BRADFORD = np.array(
    [
        [0.8951000, 0.2664000, -0.1614000],
        [-0.7502000, 1.7135000, 0.0367000],
        [0.0389000, -0.0685000, 1.0296000],
    ],
    dtype=np.float64,
)

_M_BRADFORD_INV = np.array(
    [
        [0.9869929, -0.1470543, 0.1599627],
        [0.4323053, 0.5183603, 0.0492912],
        [-0.0085287, 0.0400428, 0.9684867],
    ],
    dtype=np.float64,
)

_M_SRGB_TO_LMS = _M_BRADFORD @ _M_SRGB_TO_XYZ
_M_LMS_TO_SRGB = _M_XYZ_TO_SRGB @ _M_BRADFORD_INV

_REF_KELVIN = 5500.0
_REF_MIRED = 1_000_000.0 / _REF_KELVIN  # 181.81818...


def _kelvin_to_cie_xy(kelvin: float) -> tuple[float, float]:
    """Kang et al. / CIE Planckian locus approximation accurate across 1667K .. 25000K."""
    t = float(np.clip(kelvin, 1667.0, 25000.0))
    inv_t = 1000.0 / t
    inv_t2 = inv_t * inv_t
    inv_t3 = inv_t2 * inv_t

    if t <= 4000.0:
        x = -0.2661239 * inv_t3 - 0.2343589 * inv_t2 + 0.8776956 * inv_t + 0.179910
    else:
        x = -3.0258469 * inv_t3 + 2.1070379 * inv_t2 + 0.2226347 * inv_t + 0.240390

    x2 = x * x
    x3 = x2 * x
    if t <= 2222.0:
        y = -1.1063814 * x3 - 1.34811020 * x2 + 2.18555832 * x - 0.20219683
    elif t <= 4000.0:
        y = -0.9549476 * x3 - 1.37418593 * x2 + 2.09137015 * x - 0.16748867
    else:
        y = 3.0817580 * x3 - 5.87338670 * x2 + 3.75112997 * x - 0.37001483

    return x, y


def _xy_to_xyz(x: float, y: float) -> np.ndarray:
    y_safe = max(y, 1e-4)
    return np.array([x / y_safe, 1.0, (1.0 - x - y_safe) / y_safe], dtype=np.float64)


_REF_X, _REF_Y = _kelvin_to_cie_xy(_REF_KELVIN)
_REF_LMS = _M_BRADFORD @ _xy_to_xyz(_REF_X, _REF_Y)


def compute_bradford_wb_matrix(temperature: float, tint: float) -> np.ndarray:
    """Return a luminance-preserving 3x3 float32 Bradford Chromatic Adaptation matrix for Linear sRGB.

    - temperature in [-100, +100]: 0 = As Shot (identity), + = warmer (gold/amber), - = cooler (blue)
    - tint in [-100, +100]: 0 = neutral, + = magenta, - = green
    """
    if abs(temperature) < 1e-4 and abs(tint) < 1e-4:
        return np.eye(3, dtype=np.float32)

    t = float(np.clip(temperature, -100.0, 100.0)) / 100.0
    ti = float(np.clip(tint, -100.0, 100.0)) / 100.0

    # Symmetric Mired shift so +Temp warms naturally and -Temp cools naturally
    src_mired = float(np.clip(_REF_MIRED - t * 125.0, 45.0, 460.0))
    src_kelvin = 1_000_000.0 / src_mired

    sx, sy = _kelvin_to_cie_xy(src_kelvin)

    # Perpendicular Green <-> Magenta shift along CIE xy (positive tint -> +y source -> magenta output)
    # Approximate tangent vector along locus at src_kelvin to offset cleanly perpendicular
    sx2, sy2 = _kelvin_to_cie_xy(min(25000.0, src_kelvin * 1.05))
    tx = sx2 - sx
    ty = sy2 - sy
    t_len = float(np.hypot(tx, ty))
    if t_len > 1e-7:
        # Normal pointing toward Green (+y direction on CIE xy)
        nx = -ty / t_len
        ny = tx / t_len
        if ny < 0.0:
            nx, ny = -nx, -ny
    else:
        nx, ny = 0.0, 1.0

    duv = ti * 0.032
    sx = float(np.clip(sx + nx * duv, 0.14, 0.65))
    sy = float(np.clip(sy + ny * duv, 0.14, 0.65))

    src_lms = _M_BRADFORD @ _xy_to_xyz(sx, sy)
    gain = _REF_LMS / np.maximum(src_lms, 1e-5)

    mat = _M_LMS_TO_SRGB @ np.diag(gain) @ _M_SRGB_TO_LMS

    # Rec.709 Luminance-Preserving Normalization on neutral white [1, 1, 1]
    w_out = mat @ np.ones(3, dtype=np.float64)
    luma = float(0.2126 * w_out[0] + 0.7152 * w_out[1] + 0.0722 * w_out[2])
    if luma > 1e-4:
        mat = mat / luma

    return mat.astype(np.float32)


def apply_bradford_wb(lin: np.ndarray, temperature: float, tint: float) -> np.ndarray:
    """Apply luminance-preserving Bradford LMS White Balance to Linear sRGB float32 image."""
    if abs(temperature) < 1e-4 and abs(tint) < 1e-4:
        return lin
    mat = compute_bradford_wb_matrix(temperature, tint)
    return np.maximum(np.einsum("...j,ij->...i", lin, mat), 0.0).astype(np.float32)


def estimate_kelvin_tint_from_camera_wb(
    cam_wb: tuple[float, ...] | list[float],
    daylight_wb: tuple[float, ...] | list[float] | None = None,
) -> tuple[int, int] | None:
    """Estimate in-camera As-Shot (Kelvin, Tint) from LibRaw camera_whitebalance & daylight_whitebalance.

    Returns (kelvin, tint) where kelvin is in [2000, 25000] (rounded to 50K) and tint in [-100, +100].
    """
    if len(cam_wb) < 3:
        return None
    cr = float(cam_wb[0])
    cg1 = float(cam_wb[1])
    cb = float(cam_wb[2])
    cg2 = float(cam_wb[3]) if len(cam_wb) >= 4 else 0.0
    cg = 0.5 * (cg1 + cg2) if cg2 > 1e-4 else cg1
    if cr <= 1e-4 or cg <= 1e-4 or cb <= 1e-4:
        return None
    cr_n, cb_n = cr / cg, cb / cg

    if daylight_wb is not None and len(daylight_wb) >= 3:
        dr = float(daylight_wb[0])
        dg1 = float(daylight_wb[1])
        db = float(daylight_wb[2])
        dg2 = float(daylight_wb[3]) if len(daylight_wb) >= 4 else 0.0
        dg = 0.5 * (dg1 + dg2) if dg2 > 1e-4 else dg1
        if dr > 1e-4 and dg > 1e-4 and db > 1e-4:
            dr_n, db_n = dr / dg, db / dg
        else:
            dr_n, db_n = 2.0, 1.5
    else:
        dr_n, db_n = 2.0, 1.5

    # Captured illuminant chromaticity relative to D65 daylight in linear sRGB
    illum_rgb = np.array([dr_n / cr_n, 1.0, db_n / cb_n], dtype=np.float64)
    xyz = _M_SRGB_TO_XYZ @ illum_rgb
    s = float(xyz[0] + xyz[1] + xyz[2])
    if s <= 1e-6:
        return None
    x = float(xyz[0] / s)
    y = float(xyz[1] / s)

    # Golden-section search over Mired [40..500] (2000K..25000K) for closest point on Planckian/Daylight locus
    lo, hi = 40.0, 500.0
    phi = 0.6180339887498949

    def _dist2(mired: float) -> float:
        lx, ly = _kelvin_to_cie_xy(1_000_000.0 / mired)
        dx = x - lx
        dy = y - ly
        return dx * dx + dy * dy

    m1 = hi - phi * (hi - lo)
    m2 = lo + phi * (hi - lo)
    f1, f2 = _dist2(m1), _dist2(m2)
    for _ in range(36):
        if f1 < f2:
            hi, m2, f2 = m2, m1, f1
            m1 = hi - phi * (hi - lo)
            f1 = _dist2(m1)
        else:
            lo, m1, f1 = m1, m2, f2
            m2 = lo + phi * (hi - lo)
            f2 = _dist2(m2)

    best_mired = 0.5 * (lo + hi)
    kelvin = float(np.clip(1_000_000.0 / best_mired, 2000.0, 25000.0))

    # Project residual (x - lx, y - ly) onto perpendicular Green (+y) normal to get Duv -> Tint
    lx, ly = _kelvin_to_cie_xy(kelvin)
    lx2, ly2 = _kelvin_to_cie_xy(min(25000.0, kelvin * 1.05))
    tx, ty = lx2 - lx, ly2 - ly
    t_len = float(np.hypot(tx, ty))
    if t_len > 1e-7:
        nx, ny = -ty / t_len, tx / t_len
        if ny < 0.0:
            nx, ny = -nx, -ny
    else:
        nx, ny = 0.0, 1.0

    duv = (x - lx) * nx + (y - ly) * ny
    # CIE Daylight D-series sits slightly above the Planckian blackbody locus (~+0.0032 Duv at D65).
    # Subtract the D65 daylight locus offset smoothly above 4000K so pure D65 Daylight reads Tint = 0.
    d65_xyz = _M_SRGB_TO_XYZ @ np.ones(3, dtype=np.float64)
    d65_s = float(d65_xyz[0] + d65_xyz[1] + d65_xyz[2])
    d65_x, d65_y = float(d65_xyz[0] / d65_s), float(d65_xyz[1] / d65_s)
    p65_x, p65_y = _kelvin_to_cie_xy(6504.0)
    d65_duv_offset = (d65_x - p65_x) * nx + (d65_y - p65_y) * ny
    daylight_blend = float(np.clip((kelvin - 4000.0) / 1500.0, 0.0, 1.0))
    duv_neutral = duv - d65_duv_offset * daylight_blend

    tint_val = float(np.clip((duv_neutral / 0.032) * 100.0, -100.0, 100.0))

    kelvin_rounded = int(np.clip(round(kelvin / 50.0) * 50, 2000, 25000))
    tint_rounded = int(round(tint_val))
    return kelvin_rounded, tint_rounded
