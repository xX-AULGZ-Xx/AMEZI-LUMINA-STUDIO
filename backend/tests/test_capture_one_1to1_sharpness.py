from __future__ import annotations

import cv2
import numpy as np
import pytest

from app.core.raw_loader import CHUNK_DISK_DIR_NAME
from app.core.recipe import RawSettings
from app.pipeline.color_tone import apply_raw_dual_radius_deconv_f32


def test_raw_settings_capture_sharpening_defaults_and_modes() -> None:
    rs = RawSettings()
    assert rs.captureSharpening == "capture_one"
    for mode in ("off", "natural", "capture_one", "crisp"):
        assert RawSettings(captureSharpening=mode).captureSharpening == mode
    assert CHUNK_DISK_DIR_NAME == "chunks_v7"


def test_dual_radius_deconv_off_is_exact_identity() -> None:
    img = np.linspace(0.05, 0.85, 64 * 64 * 3, dtype=np.float32).reshape(64, 64, 3)
    out = apply_raw_dual_radius_deconv_f32(img, mode="off", iso=100)
    assert np.allclose(out, img, atol=0.0)


def test_dual_radius_deconv_boosts_micro_edges_and_preserves_flat_neutrals() -> None:
    # Build synthetic image with a soft Gaussian-blurred fine edge (simulating DSLR OLPF/AA filter)
    base = np.full((96, 96, 3), 0.18, dtype=np.float32)
    base[24:72, 48:72, :] = 0.42
    # Add diagonal eyelash-like line
    cv2.line(base, (16, 16), (80, 80), (0.04, 0.04, 0.04), thickness=2)
    blurred = cv2.GaussianBlur(base, (3, 3), sigmaX=0.85)

    def _edge_var(arr: np.ndarray) -> float:
        g = 0.2126 * arr[..., 0] + 0.7152 * arr[..., 1] + 0.0722 * arr[..., 2]
        return float(cv2.Laplacian(g, cv2.CV_32F).var())

    v_orig = _edge_var(blurred)
    out_nat = apply_raw_dual_radius_deconv_f32(blurred, mode="natural", iso=100)
    out_c1 = apply_raw_dual_radius_deconv_f32(blurred, mode="capture_one", iso=100)
    out_crisp = apply_raw_dual_radius_deconv_f32(blurred, mode="crisp", iso=100)

    v_nat, v_c1, v_crisp = _edge_var(out_nat), _edge_var(out_c1), _edge_var(out_crisp)
    assert v_crisp > v_c1 > v_nat > v_orig * 1.15
    # Flat neutral patch top-left must stay completely unchanged & neutral
    assert np.allclose(out_c1[4:12, 60:76], blurred[4:12, 60:76], atol=1e-5)
    assert float(np.min(out_crisp)) >= 0.0


def test_dual_radius_deconv_iso_adaptive_protects_high_iso_noise() -> None:
    rng = np.random.default_rng(42)
    # Subtle shadow sensor grain (amplitude ~0.004 in linear space -> ~0.006 in sqrt-luma)
    noisy_shadow = np.clip(0.06 + rng.normal(0.0, 0.0025, size=(64, 64, 3)), 0.01, 0.2).astype(np.float32)

    out_iso100 = apply_raw_dual_radius_deconv_f32(noisy_shadow, mode="capture_one", iso=100)
    out_iso6400 = apply_raw_dual_radius_deconv_f32(noisy_shadow, mode="capture_one", iso=6400)

    delta_100 = float(np.mean(np.abs(out_iso100 - noisy_shadow)))
    delta_6400 = float(np.mean(np.abs(out_iso6400 - noisy_shadow)))
    # At ISO 6400, raised noise threshold must suppress grain amplification dramatically vs ISO 100
    assert delta_6400 < delta_100 * 0.45
