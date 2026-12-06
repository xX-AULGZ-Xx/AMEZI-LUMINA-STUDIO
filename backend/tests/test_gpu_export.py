"""Phase 90 Hybrid GPU-Accelerated Batch Export Unit Tests."""

from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from app.core.job_queue import (
    finalize_gpu_export_bytes,
    prepare_gpu_export_payload,
    recipe_needs_backend_ai,
)
from app.core.recipe import EditRecipe, ExportSettings
from app.pipeline.base import StageRegistry
from app.pipeline.geometry import GeometryStage


def _make_sample_jpg(path: Path, w: int = 160, h: int = 120) -> None:
    arr = np.zeros((h, w, 3), dtype=np.uint8)
    arr[:, : w // 2] = [200, 140, 110]
    arr[:, w // 2 :] = [60, 120, 210]
    Image.fromarray(arr, mode="RGB").save(path, format="JPEG", quality=92)


def test_prepare_gpu_export_payload_webgl2_and_fallback(tmp_path: Path) -> None:
    img_path = tmp_path / "sample.jpg"
    _make_sample_jpg(img_path, 160, 120)

    registry = StageRegistry()
    registry.register(GeometryStage())

    item = {
        "id": "vc1",
        "filePath": str(img_path),
        "fileHash": "abc123",
        "fileName": "sample.jpg",
    }
    recipe = EditRecipe()
    assert recipe_needs_backend_ai(recipe) is False

    settings_jpg = ExportSettings(outputDir=str(tmp_path / "out"), format="jpeg")
    res = prepare_gpu_export_payload(item, recipe, [settings_jpg], registry, cache_dir=tmp_path)
    assert res["fallback"] is False
    assert res["mode"] == "webgl2_16bit"
    assert res["width"] == 160 and res["height"] == 120
    # float16 RGB = w * h * 3 * 2 bytes
    assert len(res["payload"]) == 160 * 120 * 3 * 2

    # TIFF 16-bit must route to automatic CPU 16-bit fallback
    settings_tif16 = ExportSettings(outputDir=str(tmp_path / "out"), format="tiff16")
    fb = prepare_gpu_export_payload(item, recipe, [settings_tif16], registry, cache_dir=tmp_path)
    assert fb["fallback"] is True

    # 2x AI Upscale must also route to fallback
    settings_up = ExportSettings(outputDir=str(tmp_path / "out"), format="jpeg", aiUpscale="2x")
    fb2 = prepare_gpu_export_payload(item, recipe, [settings_up], registry, cache_dir=tmp_path)
    assert fb2["fallback"] is True


def test_finalize_gpu_export_bytes_writes_jpeg(tmp_path: Path) -> None:
    src_path = tmp_path / "src.jpg"
    _make_sample_jpg(src_path, 320, 240)

    out_dir = tmp_path / "exports"
    registry = StageRegistry()
    item = {
        "id": "vc2",
        "filePath": str(src_path),
        "fileHash": "def456",
        "fileName": "src.jpg",
        "cameraModel": "Canon R6",
        "rating": 5,
    }
    bgr = np.full((240, 320, 3), 180, dtype=np.uint8)
    ok, png_buf = cv2.imencode(".png", bgr)
    assert ok

    settings = ExportSettings(
        outputDir=str(out_dir),
        format="jpeg",
        quality=90,
        resizeMode="long_edge",
        resizeLongEdge=256,
    )
    res = finalize_gpu_export_bytes(png_buf.tobytes(), item, [settings], seq=1, registry=registry)
    assert len(res["outputs"]) == 1
    out_file = Path(res["outputs"][0])
    assert out_file.exists()
    with Image.open(out_file) as im:
        assert max(im.size) == 256
