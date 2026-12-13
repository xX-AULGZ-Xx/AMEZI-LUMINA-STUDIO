"""Phase 115 tests: Pro Disk & RAM Cache Management (Breakdown, Selective Clear, Smart LRU Prune, Live Relocation)."""

from __future__ import annotations

import os
import time
from pathlib import Path

from fastapi.testclient import TestClient

from app.core.raw_loader import (
    clear_proxy_cache,
    get_proxy_cache_stats,
    prune_disk_cache,
)
from app.main import create_app


def _write_sized(path: Path, size_bytes: int, mtime: float | None = None) -> None:
    path.write_bytes(b"\x00" * size_bytes)
    if mtime is not None:
        os.utime(path, (mtime, mtime))


def test_cache_breakdown_and_selective_clear(tmp_path: Path) -> None:
    cache_dir = tmp_path / ".lumina_cache"
    cache_dir.mkdir()
    active_hash = "abcdef0123456789abcdef01"
    orphan_hash = "999999999999999999999999"

    _write_sized(cache_dir / f"{active_hash}_linear16_v5.npy", 200_000)
    _write_sized(cache_dir / f"{active_hash}_thumb.jpg", 30_000)
    _write_sized(cache_dir / f"{active_hash}_proxy8.jpg", 80_000)
    _write_sized(cache_dir / f"{active_hash}_ai_mask_v3.npy", 50_000)
    _write_sized(cache_dir / f"{active_hash}_linear16_v3.npy", 100_000)  # old version
    _write_sized(cache_dir / f"{orphan_hash}_thumb.jpg", 40_000)  # orphaned deleted photo

    stats = get_proxy_cache_stats(
        cache_dir,
        active_hashes={active_hash},
        default_cache_dir=cache_dir,
        disk_limit_gb=10,
    )
    assert stats["diskFiles"] == 6
    bd = stats["breakdown"]
    assert bd["raw16"]["files"] == 1
    assert bd["proxiesThumbs"]["files"] == 2
    assert bd["aiMasks"]["files"] == 1
    assert bd["staleOrphan"]["files"] == 2

    # 1. Clean stale/orphans only -> leaves raw16, aiMasks, proxiesThumbs intact
    after_stale = clear_proxy_cache(cache_dir, scope="stale", active_hashes={active_hash})
    assert after_stale["clearedDiskFiles"] == 2
    assert after_stale["breakdown"]["staleOrphan"]["files"] == 0
    assert after_stale["breakdown"]["raw16"]["files"] == 1
    assert after_stale["breakdown"]["proxiesThumbs"]["files"] == 2

    # 2. Clear AI masks only
    after_ai = clear_proxy_cache(cache_dir, scope="ai_masks", active_hashes={active_hash})
    assert after_ai["clearedDiskFiles"] == 1
    assert after_ai["breakdown"]["aiMasks"]["files"] == 0
    assert after_ai["breakdown"]["raw16"]["files"] == 1
    assert after_ai["breakdown"]["proxiesThumbs"]["files"] == 2


def test_smart_lru_prune_protects_thumbs_and_proxies(tmp_path: Path) -> None:
    cache_dir = tmp_path / ".lumina_cache"
    cache_dir.mkdir()
    h1 = "111111111111111111111111"
    h2 = "222222222222222222222222"
    now = time.time()

    # 1 MB stale file + 2 MB old raw16 + 2 MB newer raw16 + 0.5 MB protected thumb/proxy
    _write_sized(cache_dir / f"{h1}_linear16_v4.npy", 1_000_000, mtime=now - 300)
    _write_sized(cache_dir / f"{h1}_linear16_v5.npy", 2_000_000, mtime=now - 200)
    _write_sized(cache_dir / f"{h2}_linear16_v5.npy", 2_000_000, mtime=now - 10)
    _write_sized(cache_dir / f"{h1}_thumb.jpg", 250_000, mtime=now - 500)
    _write_sized(cache_dir / f"{h1}_proxy8.jpg", 250_000, mtime=now - 500)

    # Cap at ~3 MB (0.003 GiB = 3,221,225 bytes; 90% target = 2,899,102 bytes)
    res = prune_disk_cache(cache_dir, max_gb=0.003, active_hashes={h1, h2})
    assert res["prunedFiles"] == 2  # stale v4 + oldest raw16 (h1)
    assert not (cache_dir / f"{h1}_linear16_v4.npy").exists()
    assert not (cache_dir / f"{h1}_linear16_v5.npy").exists()
    # Newer raw16 (h2) AND protected thumb/proxy (h1) MUST survive!
    assert (cache_dir / f"{h2}_linear16_v5.npy").exists()
    assert (cache_dir / f"{h1}_thumb.jpg").exists()
    assert (cache_dir / f"{h1}_proxy8.jpg").exists()


def test_live_cache_location_move_and_fresh_endpoints(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path)
    client = TestClient(app)

    default_cache = tmp_path / ".lumina_cache"
    _write_sized(default_cache / "aaaa1111bbbb2222cccc3333_thumb.jpg", 12_345)

    # 1. Move existing cache to custom folder
    custom_dir = tmp_path / "fast_ssd_cache"
    r1 = client.post(
        "/api/system/cache/location",
        json={"path": str(custom_dir), "mode": "move"},
    )
    assert r1.status_code == 200
    body1 = r1.json()
    assert body1["relocation"]["movedFiles"] == 1
    assert (custom_dir / "aaaa1111bbbb2222cccc3333_thumb.jpg").exists()
    assert body1["settings"]["customCacheDir"] == str(custom_dir)
    assert body1["cacheStats"]["isCustomDir"] is True

    # 2. Switch to another folder with mode="fresh" + deleteOld=True
    fresh_dir = tmp_path / "fresh_cache"
    r2 = client.post(
        "/api/system/cache/location",
        json={"path": str(fresh_dir), "mode": "fresh", "deleteOld": True},
    )
    assert r2.status_code == 200
    body2 = r2.json()
    assert body2["relocation"]["deletedOldFiles"] == 1
    assert not (custom_dir / "aaaa1111bbbb2222cccc3333_thumb.jpg").exists()
    assert body2["settings"]["customCacheDir"] == str(fresh_dir)

    # 3. Reset back to default (empty path)
    r3 = client.post("/api/system/cache/location", json={"path": "", "mode": "fresh"})
    assert r3.status_code == 200
    assert r3.json()["settings"]["customCacheDir"] == ""
    assert r3.json()["cacheStats"]["isCustomDir"] is False
