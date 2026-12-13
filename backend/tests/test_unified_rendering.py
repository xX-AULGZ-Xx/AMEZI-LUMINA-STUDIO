from __future__ import annotations

from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app.core.print_studio import invalidate_print_graded_cache, render_graded_pil
from app.main import create_app


def _make_sample_jpg(path: Path) -> None:
    arr = np.zeros((240, 360, 3), dtype=np.uint8)
    arr[:, :, 0] = np.linspace(40, 210, 360, dtype=np.uint8)[None, :]
    arr[:, :, 1] = np.linspace(50, 180, 240, dtype=np.uint8)[:, None]
    arr[:, :, 2] = 110
    Image.fromarray(arr, mode="RGB").save(path, format="JPEG", quality=95)


def test_unified_export_preview_and_save_thumb_persistence(tmp_path: Path) -> None:
    invalidate_print_graded_cache()
    app = create_app(tmp_path)
    client = TestClient(app)

    src_dir = tmp_path / "photos"
    src_dir.mkdir(parents=True, exist_ok=True)
    img_path = src_dir / "sample.jpg"
    _make_sample_jpg(img_path)

    imp = client.post("/api/catalog/import", json={"paths": [str(img_path)]})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 1
    vc_id = items[0]["id"]

    # Apply a strong exposure + crop + local linear mask edit
    rec = items[0]["recipe"]
    rec["basic"]["exposure"] = 0.85
    rec["crop"] = {"x": 0.1, "y": 0.1, "w": 0.8, "h": 0.8, "angleDeg": 0.0, "rotate90": 0, "flipH": False, "flipV": False}
    rec["masks"] = [
        {
            "id": "m1",
            "name": "Top Gradient",
            "type": "linear",
            "enabled": True,
            "invert": False,
            "opacity": 1.0,
            "feather": 0.5,
            "linear": {"x0": 0.5, "y0": 0.0, "x1": 0.5, "y1": 0.6},
            "adjustments": {"exposure": -0.6},
        }
    ]
    upd = client.put(f"/api/catalog/items/{vc_id}/recipe", json=rec)
    assert upd.status_code == 200

    # 1. /api/export/preview with saveThumb=1 persists {vc_id}_edited_thumb.jpg
    prev_resp = client.get(f"/api/export/preview/{vc_id}?maxEdge=320&saveThumb=1")
    assert prev_resp.status_code == 200
    assert prev_resp.headers["content-type"] == "image/jpeg"
    assert len(prev_resp.content) > 500

    # 2. Verify /api/media/{vc_id}/thumb now serves the persisted edited thumbnail
    thumb_resp = client.get(f"/api/media/{vc_id}/thumb")
    assert thumb_resp.status_code == 200
    assert len(thumb_resp.content) == len(prev_resp.content)

    # 3. Verify Print & Social preview uses the exact same unified pipeline (returns valid JPEG)
    print_resp = client.post(
        "/api/print/preview",
        json={"mode": "frame", "itemIds": [vc_id], "frameStyle": "camera_exif"},
    )
    assert print_resp.status_code == 200
    assert print_resp.headers["content-type"] == "image/jpeg"
    assert len(print_resp.content) > 1000
