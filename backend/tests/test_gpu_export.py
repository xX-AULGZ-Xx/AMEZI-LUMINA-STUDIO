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


def test_gpu_export_http_endpoints_end_to_end(tmp_path: Path) -> None:
    import json
    from fastapi.testclient import TestClient
    from app.main import create_app

    img_p = tmp_path / "e2e.jpg"
    _make_sample_jpg(img_p, 160, 120)
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    imp = client.post("/api/catalog/import", json={"paths": [str(img_p)]})
    assert imp.status_code == 200
    vc_id = imp.json()["items"][0]["id"]
    out_dir = tmp_path / "out_e2e"
    settings_dict = {"outputDir": str(out_dir), "format": "jpeg", "quality": 90}

    # Stage 1: /api/export/gpu-prepare
    prep = client.post(
        "/api/export/gpu-prepare",
        json={"vcId": vc_id, "settings": settings_dict, "maxTextureSize": 8192, "seq": 1},
    )
    assert prep.status_code == 200
    raw = prep.content
    meta_len = int.from_bytes(raw[:4], byteorder="little", signed=False)
    meta = json.loads(raw[4 : 4 + meta_len].decode("utf-8"))
    payload = raw[4 + meta_len :]
    assert meta["fallback"] is False
    assert meta["mode"] == "webgl2_16bit"
    assert len(payload) == 160 * 120 * 3 * 2

    # Stage 3: /api/export/gpu-finalize
    bgr = np.full((120, 160, 3), 160, dtype=np.uint8)
    ok, png_buf = cv2.imencode(".png", bgr)
    assert ok
    fin = client.post(
        "/api/export/gpu-finalize",
        data={"vcId": vc_id, "seq": "1", "settingsJson": json.dumps(settings_dict)},
        files={"image": ("gpu_frame.png", png_buf.tobytes(), "image/png")},
    )
    assert fin.status_code == 200
    outs = fin.json()["outputs"]
    assert len(outs) == 1 and Path(outs[0]).exists()


def test_turbo_direct_jpeg_and_raw_rgba_and_gpu_masks_lut(tmp_path: Path) -> None:
    from app.core.recipe import LocalMaskLayer

    # 3D LUT and Local Masks must stay on the 100% WebGL2 GPU fast path
    rec_gpu = EditRecipe()
    rec_gpu.lut.path = "film.cube"
    rec_gpu.lut.intensity = 1.0
    rec_gpu.masks = [LocalMaskLayer(id="m1", type="ai_skin", enabled=True)]
    assert recipe_needs_backend_ai(rec_gpu) is False

    src_path = tmp_path / "src_turbo.jpg"
    _make_sample_jpg(src_path, 128, 96)
    item = {
        "id": "vc3",
        "filePath": str(src_path),
        "fileHash": "ghi789",
        "fileName": "src_turbo.jpg",
    }
    registry = StageRegistry()

    # 1. Direct GPU JPEG Fast-Path (lossless EXIF splice)
    out_dir_1 = tmp_path / "out_direct"
    s1 = ExportSettings(outputDir=str(out_dir_1), format="jpeg", quality=92)
    res1 = finalize_gpu_export_bytes(
        src_path.read_bytes(),
        item,
        [s1],
        seq=1,
        registry=registry,
        payload_format="direct_jpeg",
        width=128,
        height=96,
    )
    assert len(res1["outputs"]) == 1
    p1 = Path(res1["outputs"][0])
    assert p1.exists() and p1.read_bytes()[:2] == b"\xff\xd8"

    # 2. Zero-PNG Raw RGBA Readback
    out_dir_2 = tmp_path / "out_rgba"
    s2 = ExportSettings(outputDir=str(out_dir_2), format="webp", quality=90)
    rgba = np.full((96, 128, 4), 200, dtype=np.uint8)
    res2 = finalize_gpu_export_bytes(
        rgba.tobytes(),
        item,
        [s2],
        seq=2,
        registry=registry,
        payload_format="raw_rgba",
        width=128,
        height=96,
    )
    assert len(res2["outputs"]) == 1
    assert Path(res2["outputs"][0]).exists()
