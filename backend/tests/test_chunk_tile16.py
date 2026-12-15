from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
import pytest

from app.core.raw_loader import (
    CHUNK_DISK_DIR_NAME,
    clear_proxy_cache,
    get_adaptive_chunk_size,
    get_proxy_cache_stats,
    load_chunk16_rgb_float16,
    warm_full_proxy16,
)


def test_adaptive_chunk_size_thresholds() -> None:
    assert get_adaptive_chunk_size(5634, 3752) == 512  # 21.1MP Canon 5D2
    assert get_adaptive_chunk_size(6000, 4000) == 512  # 24.0MP Sony A7III / Nikon D750
    assert get_adaptive_chunk_size(7008, 4672) == 768  # 32.7MP Sony A7IV
    assert get_adaptive_chunk_size(8192, 5464) == 768  # 44.8MP Canon R5


def test_chunk16_disk_persistence_edge_clamp_and_clear(tmp_path: Path) -> None:
    # Create a 1300x900 synthetic 16-bit PNG (non-RAW exercises Tier 4 -> Tier 2 DHT -> Tier 1 Disk)
    img = np.zeros((900, 1300, 3), dtype=np.uint8)
    img[:, :, 0] = np.linspace(20, 230, 1300, dtype=np.uint8)[None, :]
    img[:, :, 1] = np.linspace(30, 220, 900, dtype=np.uint8)[:, None]
    img[:, :, 2] = 128
    src = tmp_path / "synthetic.png"
    cv2.imwrite(str(src), cv2.cvtColor(img, cv2.COLOR_RGB2BGR))

    cache_dir = tmp_path / ".lumina_cache"
    fhash = "abcdef1234567890"

    # First call: warms native cache, slices chunk (0, 0) = 512x512, persists to chunks_v6/
    tw, th, cx, cy, sz, rx, ry, rw, rh, fw, fh, data1, enc, src1 = load_chunk16_rgb_float16(
        src, cache_dir, fhash, cx=0, cy=0, chunk_size=512
    )
    assert (tw, th, cx, cy, sz) == (512, 512, 0, 0, 512)
    assert (fw, fh) == (1300, 900)
    assert src1 == "dht"
    assert enc == "srgb"
    assert len(data1) == 512 * 512 * 3 * 2
    assert rx == pytest.approx(0.0)
    assert ry == pytest.approx(0.0)
    assert rw == pytest.approx(512 / 1300)
    assert rh == pytest.approx(512 / 900)

    # Edge chunk (2, 1): x=1024..1300 (276px), y=512..900 (388px)
    ew, eh, ecx, ecy, _, erx, ery, erw, erh, _, _, edata, _, _ = load_chunk16_rgb_float16(
        src, cache_dir, fhash, cx=2, cy=1, chunk_size=512
    )
    assert (ew, eh, ecx, ecy) == (276, 388, 2, 1)
    assert len(edata) == 276 * 388 * 3 * 2
    assert erx == pytest.approx(1024 / 1300)
    assert ery == pytest.approx(512 / 900)

    # Clear RAM only -> second request for (0, 0) MUST hit Persistent Disk Cache ('disk')!
    clear_proxy_cache(cache_dir, scope="ram")
    tw2, th2, _, _, _, _, _, _, _, _, _, data2, enc2, src2 = load_chunk16_rgb_float16(
        src, cache_dir, fhash, cx=0, cy=0, chunk_size=512
    )
    assert src2 == "disk"
    assert (tw2, th2, enc2) == (512, 512, "srgb")
    assert data2 == data1

    # Cache stats must include chunks_v6 files under raw16
    stats = get_proxy_cache_stats(cache_dir, active_hashes={fhash})
    assert stats["breakdown"]["raw16"]["files"] >= 2

    # Selective disk clear (raw16) must remove chunks_v6/*.f16 cleanly
    clear_proxy_cache(cache_dir, scope="raw16")
    chunks_dir = cache_dir / CHUNK_DISK_DIR_NAME
    assert not chunks_dir.exists() or len(list(chunks_dir.glob("*.f16"))) == 0


def test_chunk16_local_bayer_vs_dht_parity_on_real_cr2(tmp_path: Path) -> None:
    sample_cr2 = Path(r"D:\Photos\2026\2026-10-29\_MG_0632.CR2")
    if not sample_cr2.exists():
        pytest.skip("Sample CR2 not present on this machine")

    cache_dir = tmp_path / ".lumina_cache"
    fhash = "1234567890abcdef"
    clear_proxy_cache(cache_dir, scope="ram")

    # Cold start -> Tier 3 Local Bayer Chunk Demosaic (should NOT wait for full LibRaw DHT)
    tw, th, _, _, sz, _, _, _, _, fw, fh, loc_bytes, enc_loc, src_loc = load_chunk16_rgb_float16(
        sample_cr2, cache_dir, fhash, cx=5, cy=3, chunk_size=512
    )
    assert src_loc == "local"
    assert enc_loc == "linear"
    assert (tw, th, sz) == (512, 512, 512)
    assert fw > 5000 and fh > 3000

    # Now warm full LibRaw AAHD -> Tier 2 AAHD chunk for the same coordinates
    warm_full_proxy16(sample_cr2, cache_dir, fhash)
    tw2, th2, _, _, _, _, _, _, _, _, _, dht_bytes, enc_dht, src_dht = load_chunk16_rgb_float16(
        sample_cr2, cache_dir, fhash, cx=5, cy=3, chunk_size=512
    )
    assert src_dht == "aahd"
    assert enc_dht == "linear"
    assert (tw2, th2) == (512, 512)

    loc_arr = np.frombuffer(loc_bytes, dtype=np.float16).astype(np.float32).reshape(512, 512, 3)
    dht_arr = np.frombuffer(dht_bytes, dtype=np.float16).astype(np.float32).reshape(512, 512, 3)
    mae = float(np.mean(np.abs(loc_arr - dht_arr)))
    assert mae < 0.02, f"Local Bayer chunk diverged from LibRaw DHT: MAE={mae:.5f}"
