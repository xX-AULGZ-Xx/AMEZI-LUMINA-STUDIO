"""Phase 105 tests: Unified Post-Import 16-bit RAW Decode & Camera Match Pipeline."""

from __future__ import annotations

import asyncio
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.import_queue import BackgroundPreviewQueue, ImportJobManager
from app.core.recipe import EditRecipe, RawSettings
from app.core.studio_settings import (
    StudioSettings,
    load_studio_settings,
    merge_and_save_studio_settings,
)
from app.db.catalog import CatalogDB
from app.main import create_app


def test_studio_settings_raw_decode_defaults_and_persistence(tmp_path: Path) -> None:
    settings_file = tmp_path / "settings.json"
    st = load_studio_settings(settings_file)
    assert st.autoBuildRaw16AfterImport is True
    assert st.defaultRawHighlightMode == "blend"
    assert st.defaultRawAutoCa is True
    assert st.defaultRawHotPixelClean is False

    updated = merge_and_save_studio_settings(
        settings_file,
        {
            "autoBuildRaw16AfterImport": False,
            "defaultRawHighlightMode": "rebuild",
            "defaultRawAutoCa": False,
            "defaultRawHotPixelClean": True,
        },
    )
    assert updated.autoBuildRaw16AfterImport is False
    assert updated.defaultRawHighlightMode == "rebuild"
    assert updated.defaultRawAutoCa is False
    assert updated.defaultRawHotPixelClean is True

    reloaded = load_studio_settings(settings_file)
    assert reloaded == updated


def test_background_preview_queue_force_redecode_and_camera_match(tmp_path: Path) -> None:
    catalog = CatalogDB(tmp_path / "catalog.db", tmp_path / "cache")
    queue = BackgroundPreviewQueue(catalog, max_edge=2048, max_edge_fn=lambda: 1600)
    fake_raw = tmp_path / "IMG_0001.CR3"
    fake_raw.write_bytes(b"fake-raw-bytes")

    calls: list[dict[str, object]] = []

    def _fake_ensure(
        src_path: Path,
        cache_dir: Path,
        file_hash: str,
        raw_settings: RawSettings | None = None,
        max_edge: int = 2048,
        force_redecode: bool = False,
        precompute_camera_match: bool = True,
    ) -> Path:
        calls.append(
            {
                "src": src_path.name,
                "hash": file_hash,
                "highlight": raw_settings.highlightMode if raw_settings else None,
                "max_edge": max_edge,
                "force": force_redecode,
                "cam_match": precompute_camera_match,
            }
        )
        return cache_dir / f"{file_hash}_linear16_v3.npy"

    async def _run() -> None:
        rs1 = RawSettings(highlightMode="blend", chromaticAberration=True, hotPixelClean=False)
        rs2 = RawSettings(highlightMode="rebuild", chromaticAberration=False, hotPixelClean=True)
        with patch("app.core.import_queue.ensure_develop_preview_16bit", side_effect=_fake_ensure):
            added1 = queue.enqueue([(fake_raw, "hash1", rs1)])
            assert added1 == 1
            # Duplicate without force should be skipped while queued/seen
            added_dup = queue.enqueue([(fake_raw, "hash1", rs1)])
            assert added_dup == 0
            # Force redecode MUST bypass dedupe
            added_force = queue.enqueue([(fake_raw, "hash1", rs2)], force_redecode=True)
            assert added_force == 1
            if queue._task is not None:
                await queue._task

    asyncio.run(_run())
    assert len(calls) == 2
    assert calls[0]["highlight"] == "blend"
    assert calls[0]["max_edge"] == 1600
    assert calls[0]["force"] is False
    assert calls[0]["cam_match"] is True
    assert calls[1]["highlight"] == "rebuild"
    assert calls[1]["force"] is True
    assert calls[1]["cam_match"] is True


def test_import_job_raw_precedence_and_auto_build_toggle(tmp_path: Path) -> None:
    catalog = CatalogDB(tmp_path / "catalog.db", tmp_path / "cache")
    preset = catalog.save_preset(
        "Warm Raw",
        EditRecipe(
            raw=RawSettings(
                profile="camera_match",
                highlightMode="clip",
                chromaticAberration=False,
                hotPixelClean=False,
            )
        ),
        category="User",
    )

    fake_raw = tmp_path / "DSC0001.ARW"
    fake_raw.write_bytes(b"fake-arw")

    captured_recipes: list[EditRecipe | None] = []
    enqueued_batches: list[list[tuple]] = []

    class _DummyQueue:
        def enqueue(self, items: list[tuple], *, force_redecode: bool = False) -> int:
            enqueued_batches.append(list(items))
            return len(items)

    def _fake_import_single(
        file_path: Path,
        *,
        skip_duplicates: bool = True,
        preset_recipe: EditRecipe | None = None,
        keywords: list[str] | None = None,
        build_develop_preview: bool = False,
    ):
        captured_recipes.append(preset_recipe)
        return ({"id": "vc1", "filePath": str(file_path), "fileHash": "abc123"}, False)

    mgr = ImportJobManager(catalog, max_workers=2, preview_queue=_DummyQueue())  # type: ignore[arg-type]

    async def _run() -> None:
        with patch.object(catalog, "import_single_file", side_effect=_fake_import_single):
            # Case 1: Default studio RAW settings applied (no preset, no override)
            job1 = mgr.create_job(1)
            await mgr.run_import_job(
                job1["jobId"],
                [fake_raw],
                default_raw_settings=RawSettings(highlightMode="blend", chromaticAberration=True, hotPixelClean=True),
                auto_build_raw16=True,
            )
            # Case 2: Preset wins over studio defaults when no override
            job2 = mgr.create_job(1)
            await mgr.run_import_job(
                job2["jobId"],
                [fake_raw],
                preset_id=preset["id"],
                default_raw_settings=RawSettings(highlightMode="blend", chromaticAberration=True, hotPixelClean=True),
                auto_build_raw16=False,
            )
            # Case 3: Explicit raw_override wins over Preset!
            job3 = mgr.create_job(1)
            await mgr.run_import_job(
                job3["jobId"],
                [fake_raw],
                preset_id=preset["id"],
                default_raw_settings=RawSettings(highlightMode="clip"),
                raw_override=RawSettings(highlightMode="rebuild", chromaticAberration=True, hotPixelClean=True),
                auto_build_raw16=True,
            )

    asyncio.run(_run())

    assert len(captured_recipes) == 3
    assert captured_recipes[0] is not None and captured_recipes[0].raw.hotPixelClean is True
    assert captured_recipes[1] is not None and captured_recipes[1].raw.highlightMode == "clip"
    assert captured_recipes[2] is not None and captured_recipes[2].raw.highlightMode == "rebuild"
    assert captured_recipes[2].raw.hotPixelClean is True
    # Case 2 had auto_build_raw16=False, so only Case 1 and Case 3 should enqueue
    assert len(enqueued_batches) == 2
    assert enqueued_batches[0][0][2].hotPixelClean is True
    assert enqueued_batches[1][0][2].highlightMode == "rebuild"


def test_batch_redecode_raw_endpoint_queues_raw_items(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path)
    client = TestClient(app)

    fake_raw = tmp_path / "IMG_1001.CR2"
    fake_raw.write_bytes(b"fake-cr2-data")

    mock_exif = {
        "capture_time": "2026:12:11 10:00:00",
        "camera_model": "Canon EOS R5",
        "lens_model": "RF50mm F1.2L",
        "iso": "100",
        "shutter": "1/250s",
        "aperture": "f/2.0",
        "focal_length": "50mm",
    }

    with (
        patch("app.db.catalog.ensure_proxy_and_thumbnail", return_value=(tmp_path / "p.jpg", tmp_path / "t.jpg", 100, 100)),
        patch("app.db.catalog.extract_exif", return_value=mock_exif),
        patch("app.core.import_queue.ensure_develop_preview_16bit", return_value=tmp_path / "out.npy"),
    ):
        imp_res = client.post("/api/catalog/import", json={"paths": [str(fake_raw)]})
        assert imp_res.status_code == 200
        imp_body = imp_res.json()
        assert imp_body["imported"] == 1
        vc_id = imp_body["items"][0]["id"]

        res = client.post(
            "/api/develop/batch-redecode-raw",
            json={
                "itemIds": [vc_id],
                "rawSettings": {
                    "profile": "camera_match",
                    "profileAmount": 1.0,
                    "wbPreset": "as_shot",
                    "highlightMode": "rebuild",
                    "chromaticAberration": False,
                    "hotPixelClean": True,
                },
                "updateRecipe": True,
            },
        )
    assert res.status_code == 200
    body = res.json()
    assert body["queued"] == 1
    assert body["status"]["total"] >= 1

    # Verify recipe.raw was persisted on the item
    items_res = client.get("/api/catalog/items")
    assert items_res.status_code == 200
    items_list = items_res.json()["items"]
    updated = next(it for it in items_list if it["id"] == vc_id)
    assert updated["recipe"]["raw"]["highlightMode"] == "rebuild"
    assert updated["recipe"]["raw"]["hotPixelClean"] is True
