"""Phase 160: Automated tests for ultra-fast thread-safe Import thumbnail engine."""

from __future__ import annotations

import io
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import MagicMock, patch

from PIL import Image

from app.core.fs_browser import get_fast_fs_thumbnail


def test_jpeg_thumbnail_size_and_cache_hit(tmp_path: Path) -> None:
    src = tmp_path / "photo.jpg"
    Image.new("RGB", (1600, 1200), (120, 140, 160)).save(src, format="JPEG")
    cache = tmp_path / "cache"

    out1 = get_fast_fs_thumbnail(str(src), cache, max_edge=260)
    assert out1 is not None and out1.exists()
    with Image.open(out1) as im:
        assert max(im.size) <= 260

    out2 = get_fast_fs_thumbnail(str(src), cache, max_edge=260)
    assert out2 == out1


def test_concurrent_thumbnail_generation_is_thread_safe(tmp_path: Path) -> None:
    src = tmp_path / "concurrent.jpg"
    Image.new("RGB", (1200, 900), (200, 100, 80)).save(src, format="JPEG")
    cache = tmp_path / "cache"

    def _run(_: int) -> Path | None:
        return get_fast_fs_thumbnail(str(src), cache, max_edge=260)

    with ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(_run, range(12)))

    assert all(r is not None and r.exists() for r in results)
    assert len({str(r) for r in results}) == 1


def test_raw_extract_thumb_jpeg_fast_path_skips_float32(tmp_path: Path) -> None:
    fake_raw = tmp_path / "IMG_9999.CR2"
    fake_raw.write_bytes(b"RAW")
    cache = tmp_path / "cache"

    buf = io.BytesIO()
    Image.new("RGB", (800, 600), (90, 180, 120)).save(buf, format="JPEG")
    fake_thumb = MagicMock()
    fake_thumb.data = buf.getvalue()

    fake_raw_ctx = MagicMock()
    fake_raw_ctx.__enter__.return_value.extract_thumb.return_value = fake_thumb

    mock_rawpy = MagicMock()
    mock_rawpy.ThumbFormat.JPEG = 1
    mock_rawpy.ThumbFormat.BITMAP = 2
    fake_thumb.format = mock_rawpy.ThumbFormat.JPEG
    mock_rawpy.imread.return_value = fake_raw_ctx

    with (
        patch.dict("sys.modules", {"rawpy": mock_rawpy}),
        patch("app.core.fs_browser._extract_embedded_raw_preview") as mock_slow,
    ):
        out = get_fast_fs_thumbnail(str(fake_raw), cache, max_edge=260)

    assert out is not None and out.exists()
    mock_slow.assert_not_called()
