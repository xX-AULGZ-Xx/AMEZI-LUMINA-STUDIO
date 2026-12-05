from __future__ import annotations

import asyncio
import io
import json
from pathlib import Path

from PIL import Image

from app.core.mobile_sync import MobileSyncManager
from app.core.recipe import EditRecipe
from app.db.catalog import CatalogDB


def _make_jpeg_bytes(color=(180, 120, 90)) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (120, 80), color).save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def test_mobile_sync_receive_upload_applies_recipe_flag_rating_collection_and_dedupes(tmp_path: Path) -> None:
    catalog = CatalogDB(tmp_path / "catalog.db", tmp_path / "cache")
    mgr = MobileSyncManager(catalog)
    inbox = tmp_path / "inbox"
    mgr.update_config(
        dest_folder=str(inbox),
        organize_by_date=True,
        auto_collection=True,
        skip_duplicates=True,
        session_name="EventA",
    )

    rec = EditRecipe()
    rec.basic.exposure = 0.85
    rec.basic.contrast = 20
    jpg = _make_jpeg_bytes()

    res = asyncio.run(
        mgr.receive_upload(
            file_bytes=jpg,
            file_name="DSC_5001.JPG",
            recipe_json=json.dumps(rec.model_dump()),
            pick_flag="pick",
            rating=5,
            device_name="Pixel 9 Pro",
            is_baked=False,
        )
    )
    assert res["ok"] is True
    assert res["duplicate"] is False
    assert res["itemId"] is not None

    item = catalog.get_virtual_copy(res["itemId"])
    assert item["pickFlag"] == "pick"
    assert item["rating"] == 5
    assert abs(item["recipe"]["basic"]["exposure"] - 0.85) < 1e-4

    cols = catalog.list_collections()
    assert any(c["name"] == "Mobile Sync · EventA" for c in cols)

    # Second upload with identical filename & bytes should be detected as duplicate
    dup = asyncio.run(
        mgr.receive_upload(
            file_bytes=jpg,
            file_name="DSC_5001.JPG",
            recipe_json="",
            pick_flag="none",
            rating=0,
        )
    )
    assert dup["ok"] is True
    assert dup["duplicate"] is True


def test_mobile_sync_http_status_and_config_endpoints(tmp_path: Path) -> None:
    from fastapi.testclient import TestClient
    from app.main import create_app

    app = create_app(data_dir=tmp_path)
    client = TestClient(app)
    res = client.get("/api/mobile/sync/status")
    assert res.status_code == 200
    body = res.json()
    assert "destFolder" in body
    assert "primaryUrl" in body
    assert "lanIps" in body

    upd = client.post("/api/mobile/sync/config", json={"sessionName": "StudioTest", "organizeByDate": False})
    assert upd.status_code == 200
    assert upd.json()["sessionName"] == "StudioTest"
    assert upd.json()["organizeByDate"] is False
