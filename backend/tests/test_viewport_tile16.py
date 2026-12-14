"""Phase 126: Lightroom-Style Viewport-Tile 1:1 Sharpness backend unit tests."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import numpy as np

from app.core import raw_loader
from app.core.raw_loader import (
    _NATIVE_TILE_CACHE,
    clear_proxy_cache,
    evict_proxy16_ram_cache,
    load_tile16_rgb_float16,
)


def test_tile16_roi_slicing_and_single_decode_cache_reuse(tmp_path: Path) -> None:
    fake_raw = tmp_path / "portrait_45mp.CR3"
    fake_raw.write_bytes(b"FAKE_RAW")
    cache_dir = tmp_path / "cache"
    fhash = "tile_hash_01"

    # Create a 400x600 synthetic native linear image with distinct color quadrants
    native = np.zeros((400, 600, 3), dtype=np.float32)
    native[:200, :300] = [0.8, 0.1, 0.1]  # Top-left: Red
    native[:200, 300:] = [0.1, 0.8, 0.1]  # Top-right: Green
    native[200:, :300] = [0.1, 0.1, 0.8]  # Bottom-left: Blue
    native[200:, 300:] = [0.7, 0.7, 0.1]  # Bottom-right: Yellow

    _NATIVE_TILE_CACHE.clear()
    decode_calls = 0

    def _fake_decode(*args, **kwargs):
        nonlocal decode_calls
        decode_calls += 1
        return native.copy()

    with patch.object(raw_loader, "load_raw_linear_scene", side_effect=_fake_decode):
        # 1st request: top-left red quadrant (x=0.0..0.4, y=0.0..0.4)
        tw, th, rx, ry, rw, rh, fw, fh, raw_bytes, enc = load_tile16_rgb_float16(
            fake_raw, cache_dir, fhash, x=0.0, y=0.0, w=0.4, h=0.4, max_edge=2048
        )
        assert decode_calls == 1
        assert fw == 600 and fh == 400
        assert enc == "linear"
        assert tw == 240 and th == 160
        arr1 = np.frombuffer(raw_bytes, dtype=np.float16).reshape(th, tw, 3).astype(np.float32)
        assert np.allclose(arr1.mean(axis=(0, 1)), [0.8, 0.1, 0.1], atol=1e-2)

        # 2nd request (user pans to bottom-right yellow quadrant): MUST hit _NATIVE_TILE_CACHE (zero re-decode!)
        tw2, th2, rx2, ry2, rw2, rh2, fw2, fh2, raw_bytes2, enc2 = load_tile16_rgb_float16(
            fake_raw, cache_dir, fhash, x=0.6, y=0.6, w=0.4, h=0.4, max_edge=2048
        )
        assert decode_calls == 1, f"Expected 1-slot native cache hit on pan, got {decode_calls} decodes"
        arr2 = np.frombuffer(raw_bytes2, dtype=np.float16).reshape(th2, tw2, 3).astype(np.float32)
        assert np.allclose(arr2.mean(axis=(0, 1)), [0.7, 0.7, 0.1], atol=1e-2)

    assert len(_NATIVE_TILE_CACHE) == 1
    evict_proxy16_ram_cache(fhash)
    assert len(_NATIVE_TILE_CACHE) == 0


def test_tile16_clear_proxy_cache_releases_native_tile_ram(tmp_path: Path) -> None:
    fake_raw = tmp_path / "clear_test.ARW"
    fake_raw.write_bytes(b"FAKE_RAW")
    cache_dir = tmp_path / "cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    fhash = "tile_hash_02"
    native = np.full((300, 400, 3), 0.25, dtype=np.float32)

    with patch.object(raw_loader, "load_raw_linear_scene", return_value=native):
        load_tile16_rgb_float16(fake_raw, cache_dir, fhash, x=0.1, y=0.1, w=0.5, h=0.5, max_edge=2048)
    assert len(_NATIVE_TILE_CACHE) == 1

    clear_proxy_cache(cache_dir, scope="ram")
    assert len(_NATIVE_TILE_CACHE) == 0
