"""Phase 122: RAW Re-decode Speed & Peak RAM Optimization unit tests."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import numpy as np

from app.core import raw_loader
from app.core.raw_loader import (
    _FULL16_RAM_CACHE,
    _PROPHOTO_TO_SRGB_MAT,
    _prophoto_to_srgb_gamut_compress,
    ensure_develop_preview_16bit,
    linear16_cache_path,
    load_proxy16_rgba_float16,
)


def _reference_prophoto_to_srgb_gamut_compress(img: np.ndarray) -> np.ndarray:
    srgb = np.einsum("...j,ij->...i", img, _PROPHOTO_TO_SRGB_MAT).astype(np.float32, copy=False)
    ach = np.maximum(np.max(srgb, axis=-1, keepdims=True), 1e-6)
    dist = (ach - srgb) / ach
    t = 0.82
    span = 1.0 - t
    over = np.maximum(dist - t, 0.0)
    compressed_dist = np.where(dist > t, t + span * (over / (over + span)), dist)
    out = ach * (1.0 - compressed_dist)
    return np.maximum(out, 0.0).astype(np.float32, copy=False)


def test_chunked_gamut_compress_matches_reference_exact() -> None:
    rng = np.random.default_rng(42)
    # 600 rows forces multiple 256-row strips + remainder strip, including HDR & out-of-gamut values
    arr = rng.uniform(0.0, 4.5, size=(600, 64, 3)).astype(np.float32)
    # Inject extreme saturated ProPhoto primaries that produce negative sRGB channels
    arr[0, 0] = [3.5, 0.01, 0.01]
    arr[300, 10] = [0.02, 4.0, 0.01]
    arr[599, 63] = [0.01, 0.01, 5.0]

    expected = _reference_prophoto_to_srgb_gamut_compress(arr)
    actual = _prophoto_to_srgb_gamut_compress(arr)
    assert actual.shape == expected.shape
    assert actual.dtype == np.float32
    assert np.allclose(actual, expected, atol=1e-5, rtol=1e-5)


def test_single_pass_redecode_writes_linear_proxy8_and_thumb_in_one_decode(tmp_path: Path) -> None:
    fake_raw = tmp_path / "sample.CR2"
    fake_raw.write_bytes(b"FAKE_RAW")
    cache_dir = tmp_path / "cache"
    fhash = "abc12345"

    fake_lin = np.full((600, 900, 3), 0.35, dtype=np.float32)
    calls = 0

    def _fake_decode(*args, **kwargs):
        nonlocal calls
        calls += 1
        return fake_lin.copy()

    with patch.object(raw_loader, "load_raw_linear_scene", side_effect=_fake_decode):
        out_path = ensure_develop_preview_16bit(
            fake_raw,
            cache_dir,
            fhash,
            max_edge=2048,
            force_redecode=True,
            precompute_camera_match=False,
            also_write_proxy8=True,
        )

    assert calls == 1, f"Expected single-pass decode, got {calls} calls"
    assert out_path == linear16_cache_path(cache_dir, fhash, 2048)
    assert out_path is not None and out_path.exists()
    assert (cache_dir / f"{fhash}_proxy8.jpg").exists()
    assert (cache_dir / f"{fhash}_thumb.jpg").exists()


def test_fit_proxy16_does_not_silently_populate_full16_ram_cache(tmp_path: Path) -> None:
    fake_raw = tmp_path / "fit_test.ARW"
    fake_raw.write_bytes(b"FAKE_RAW")
    cache_dir = tmp_path / "cache"
    fhash = "fit98765"

    _FULL16_RAM_CACHE.clear()
    seen_edges: list[int | None] = []

    def _fake_decode(path, max_edge=None, raw_settings=None, demosaic_quality=None):
        seen_edges.append(max_edge)
        return np.full((1365, 2048, 3), 0.25, dtype=np.float32)

    with patch.object(raw_loader, "load_raw_linear_scene", side_effect=_fake_decode):
        w, h, raw_bytes, cs = load_proxy16_rgba_float16(
            fake_raw,
            cache_dir,
            fhash,
            max_edge=2048,
            force_redecode=True,
        )

    assert seen_edges == [2048], f"Expected direct 2048px decode (not 6144px!), got {seen_edges}"
    assert w == 2048 and h == 1365
    assert cs == "linear"
    assert len(raw_bytes) > 0
    assert len(_FULL16_RAM_CACHE) == 0, "Fit browsing must NOT populate _FULL16_RAM_CACHE"
