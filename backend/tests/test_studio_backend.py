"""End-to-end tests for AMEZI Lumina Studio Backend (Catalog, XMP/LUT, Pipeline, Batch Export)."""

from __future__ import annotations

import time
from pathlib import Path

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from app.core.recipe import EditRecipe
from app.core.xmp_lut import apply_3d_lut, parse_cube_lut, parse_xmp_preset
from app.main import create_app
from app.pipeline.base import PipelineContext
from app.pipeline.skin_retouch import SkinRetouchStage


def _create_sample_portrait(path: Path, size: tuple[int, int] = (256, 256)) -> Path:
    """Generate a synthetic portrait with skin-tone center and dark blue background."""
    h, w = size[1], size[0]
    arr = np.zeros((h, w, 3), dtype=np.uint8)
    # Dark blue studio backdrop
    arr[:, :] = [20, 35, 70]
    # Warm skin-tone oval in center with slight noise/blemish
    yy, xx = np.ogrid[:h, :w]
    cy, cx = h // 2, w // 2
    mask = ((xx - cx) ** 2) / (55**2) + ((yy - cy) ** 2) / (70**2) <= 1.0
    arr[mask] = [215, 165, 138]
    # Add a synthetic blemish dot on the face
    arr[cy - 10 : cy - 5, cx - 5 : cx] = [150, 80, 75]
    Image.fromarray(arr, mode="RGB").save(path, format="JPEG", quality=95)
    return path


def test_xmp_and_cube_lut_parsing(tmp_path: Path) -> None:
    xmp_file = tmp_path / "warm_wedding.xmp"
    xmp_file.write_text(
        """<x:xmpmeta xmlns:x="adobe:ns:meta/">
        <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
          <rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/"
            crs:Exposure2012="+0.65"
            crs:Contrast2012="18"
            crs:Highlights2012="-30"
            crs:Shadows2012="25"
            crs:Vibrance="15"
            crs:HueAdjustmentOrange="-6"
            crs:Sharpness="40" />
        </rdf:RDF>
        </x:xmpmeta>""",
        encoding="utf-8",
    )
    recipe = parse_xmp_preset(xmp_file)
    assert abs(recipe.basic.exposure - 0.65) < 1e-4
    assert recipe.basic.contrast == 18.0
    assert recipe.basic.highlights == -30.0
    assert recipe.hsl.hue.orange == -6.0
    assert recipe.detail.sharpening == 40.0

    # Create a tiny valid 2x2x2 identity .cube LUT
    cube_file = tmp_path / "identity.cube"
    lines = ["TITLE \"Identity\"", "LUT_3D_SIZE 2"]
    for b in (0.0, 1.0):
        for g in (0.0, 1.0):
            for r in (0.0, 1.0):
                lines.append(f"{r:.4f} {g:.4f} {b:.4f}")
    cube_file.write_text("\n".join(lines), encoding="utf-8")

    size, table = parse_cube_lut(cube_file)
    assert size == 2
    assert table.shape == (2, 2, 2, 3)

    sample = np.array([[[0.25, 0.5, 0.75]]], dtype=np.float32)
    mapped = apply_3d_lut(sample, table, intensity=1.0)
    assert np.allclose(sample, mapped, atol=1e-4)


def test_skin_retouch_respects_mask() -> None:
    img = np.full((64, 64, 3), 0.2, dtype=np.float32)
    img[16:48, 16:48] = [0.82, 0.65, 0.55]
    img[30:33, 30:33] = [0.45, 0.25, 0.25]  # blemish inside skin

    mask = np.zeros((64, 64), dtype=np.float32)
    mask[16:48, 16:48] = 1.0

    recipe = EditRecipe()
    recipe.retouch.enabled = True
    recipe.retouch.skinSmooth = 0.8
    recipe.retouch.blemishRemoval = 0.9

    ctx = PipelineContext(masks={"skin": mask})
    out = SkinRetouchStage().run(img, recipe, ctx)

    assert out.shape == img.shape
    assert out.dtype == np.float32
    # Background corner outside skin mask must remain untouched
    assert np.allclose(out[0:8, 0:8], img[0:8, 0:8], atol=1e-5)
    # Blemish inside skin mask should be healed toward surrounding skin tone
    assert out[31, 31, 0] > img[31, 31, 0] + 0.05


def test_catalog_develop_and_batch_export_api(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    # 1. Health check
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ready"

    # 2. Import two portraits
    img1 = _create_sample_portrait(tmp_path / "portrait_01.jpg")
    img2 = _create_sample_portrait(tmp_path / "portrait_02.jpg")
    imp = client.post("/api/catalog/import", json={"paths": [str(img1), str(img2)]})
    assert imp.status_code == 200
    items = imp.json()["items"]
    assert len(items) == 2

    vc1, vc2 = items[0], items[1]

    # 3. Culling + Keywords + Smart Collection
    cull = client.patch(
        f"/api/catalog/items/{vc1['id']}/culling",
        json={"rating": 5, "pickFlag": "pick", "colorLabel": "green"},
    )
    assert cull.status_code == 200
    assert cull.json()["rating"] == 5

    kw = client.post(f"/api/catalog/assets/{vc1['assetId']}/keywords", json={"keyword": "wedding"})
    assert kw.status_code == 200
    assert "wedding" in kw.json()["keywords"]

    smart_col = client.post(
        "/api/catalog/collections",
        json={"name": "5-Star Wedding Picks", "isSmart": True, "rules": {"minRating": 5, "keyword": "wedding"}},
    ).json()

    filtered = client.get(f"/api/catalog/items?collectionId={smart_col['id']}").json()["items"]
    assert len(filtered) == 1
    assert filtered[0]["id"] == vc1["id"]

    # 4. Virtual Copy + Recipe Update + Settings Sync
    vc1_copy = client.post(f"/api/catalog/items/{vc1['id']}/virtual-copy", json={"copyName": "B&W Copy"}).json()
    assert vc1_copy["copyName"] == "B&W Copy"

    recipe = EditRecipe()
    recipe.basic.exposure = 0.4
    recipe.retouch.enabled = True
    recipe.retouch.skinSmooth = 0.6
    upd = client.put(f"/api/catalog/items/{vc1['id']}/recipe", json=recipe.model_dump())
    assert upd.status_code == 200

    synced = client.post(
        "/api/catalog/sync-settings",
        json={"sourceId": vc1["id"], "targetIds": [vc2["id"]]},
    )
    assert synced.json()["synced"] == 1

    # 5. AI Preview render
    preview = client.post(
        f"/api/develop/{vc1['id']}/render-ai",
        json={"recipe": recipe.model_dump(), "includeColor": True, "maxEdge": 256},
    )
    assert preview.status_code == 200
    assert preview.headers["content-type"] == "image/jpeg"
    assert len(preview.content) > 500

    # 6. Pro Batch Export (JPEG + Watermark + Template)
    export_dir = tmp_path / "exports"
    job = client.post(
        "/api/export/batch",
        json={
            "itemIds": [vc1["id"], vc2["id"]],
            "settings": {
                "outputDir": str(export_dir),
                "format": "jpeg",
                "quality": 90,
                "filenameTemplate": "{orig}_{seq}_{date}",
                "resizeLongEdge": 512,
                "outputSharpening": "screen",
                "colorSpace": "sRGB",
                "watermark": {"enabled": True, "mode": "text", "text": "AMEZI", "opacity": 0.6},
            },
        },
    ).json()

    # Poll briefly until background asyncio task finishes
    for _ in range(40):
        status = client.get(f"/api/export/jobs/{job['jobId']}").json()
        if status["status"].startswith("completed"):
            break
        time.sleep(0.1)

    assert status["status"] == "completed"
    assert len(status["outputs"]) == 2
    for out_file in status["outputs"]:
        assert Path(out_file).exists()


def test_async_and_upload_import_with_dedup_and_preset(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    presets = client.get("/api/presets").json()["presets"]
    portrait_preset = presets[0]

    # 1. Multipart upload import with Preset + Keywords
    img_a = _create_sample_portrait(tmp_path / "shoot_01.jpg")
    with img_a.open("rb") as f:
        resp = client.post(
            "/api/catalog/import/upload",
            files=[("files", ("shoot_01.jpg", f, "image/jpeg"))],
            data={
                "skipDuplicates": "true",
                "presetId": portrait_preset["id"],
                "keywords": "prewedding, studio",
            },
        )
    assert resp.status_code == 200
    job = client.get(f"/api/catalog/import/jobs/{resp.json()['jobId']}").json()
    assert job["status"] == "completed"
    assert job["importedCount"] == 1
    assert job["skippedDuplicates"] == 0

    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 1
    assert set(items[0]["keywords"]) == {"prewedding", "studio"}
    assert items[0]["recipe"]["basic"]["exposure"] == portrait_preset["recipe"]["basic"]["exposure"]

    # 2. Re-import identical bytes under a DIFFERENT filename via async path import -> must skip duplicate by SHA256
    img_dup = tmp_path / "shoot_01_copy_renamed.jpg"
    img_dup.write_bytes(img_a.read_bytes())
    resp2 = client.post(
        "/api/catalog/import/async",
        json={"paths": [str(img_dup)], "skipDuplicates": True, "keywords": ["dup"]},
    )
    assert resp2.status_code == 200
    job2 = client.get(f"/api/catalog/import/jobs/{resp2.json()['jobId']}").json()
    assert job2["status"] == "completed"
    assert job2["importedCount"] == 0
    assert job2["skippedDuplicates"] == 1
    assert len(client.get("/api/catalog/items").json()["items"]) == 1


def test_proxy16_rgba16f_and_camera_profiles(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)

    img = _create_sample_portrait(tmp_path / "hdr_test.jpg", size=(160, 120))
    imp = client.post("/api/catalog/import", json={"paths": [str(img)]}).json()
    vc = imp["items"][0]

    # 1. Verify working display proxy is stored as a fast 8-bit JPEG
    assert vc["proxyPath"].endswith("_proxy8.jpg")

    # 2. Verify /proxy16 returns RGBA float16 binary buffer with exact dimensions
    resp = client.get(f"/api/media/{vc['id']}/proxy16?maxEdge=256")
    assert resp.status_code == 200
    w = int(resp.headers["X-Image-Width"])
    h = int(resp.headers["X-Image-Height"])
    assert w == 160 and h == 120
    assert resp.headers["X-Bit-Depth"] == "16"
    # RGBA * 2 bytes per float16
    assert len(resp.content) == w * h * 4 * 2

    # 3. Verify redecode-raw endpoint works with updated RawSettings
    redec = client.post(
        f"/api/develop/{vc['id']}/redecode-raw",
        json={"profile": "portrait", "wbPreset": "daylight", "highlightMode": "rebuild", "chromaticAberration": True, "hotPixelClean": True},
    )
    assert redec.status_code == 200
    assert redec.json()["ok"] is True


def test_hsl_orange_luminance_protects_white_backdrop_and_monotone_spline() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # Left half: near-white studio backdrop with slight warm tint; Right half: warm skin tone
    img = np.zeros((32, 32, 3), dtype=np.float32)
    img[:, :16] = [0.95, 0.94, 0.92]  # low-sat near-white wall
    img[:, 16:] = [0.78, 0.56, 0.44]  # warm orange skin tone

    recipe = EditRecipe()
    recipe.hsl.luminance.orange = 50.0
    recipe.toneCurve.rgb = [[0.0, 0.0], [0.25, 0.20], [0.75, 0.82], [1.0, 1.0]]

    out = ColorToneStage().run(img, recipe, PipelineContext())
    assert out.min() >= 0.0 and out.max() <= 1.0

    # Run HSL-only check (no curve) to verify white backdrop stays untouched
    recipe_hsl_only = EditRecipe()
    recipe_hsl_only.hsl.luminance.orange = 50.0
    out_hsl = ColorToneStage().run(img, recipe_hsl_only, PipelineContext())

    # Near-white backdrop must remain clean (< 0.005 delta)
    assert np.max(np.abs(out_hsl[:, :16] - img[:, :16])) < 0.005
    # Skin tone must visibly brighten
    assert float(out_hsl[:, 16:].mean()) > float(img[:, 16:].mean()) + 0.05


def test_dark_circle_backdrop_cleaner_and_models_api(tmp_path: Path) -> None:
    # 1. Test Dark-Circle Reduction + Studio Backdrop Cleaner directly on masks
    img = np.full((64, 64, 3), 0.72, dtype=np.float32)  # slightly dim studio backdrop
    img[0:10, 0:10] = 0.55  # uneven shadow/stain on backdrop
    img[20:50, 20:50] = [0.78, 0.60, 0.50]  # subject skin
    img[32:36, 28:40] = [0.52, 0.40, 0.38]  # dark under-eye shadow

    skin_mask = np.zeros((64, 64), dtype=np.float32)
    skin_mask[20:50, 20:50] = 1.0
    under_eye = np.zeros((64, 64), dtype=np.float32)
    under_eye[32:36, 28:40] = 1.0
    bg_mask = 1.0 - skin_mask

    recipe = EditRecipe()
    recipe.retouch.enabled = True
    recipe.retouch.skinSmooth = 0.0
    recipe.retouch.blemishRemoval = 0.0
    recipe.retouch.evenSkinTone = 0.0
    recipe.retouch.darkCircleRemoval = 0.8
    recipe.retouch.backdropClean = 0.8
    recipe.retouch.backdropWhiten = 0.6

    ctx = PipelineContext(masks={"skin": skin_mask, "under_eye": under_eye, "backdrop": bg_mask})
    out = SkinRetouchStage().run(img, recipe, ctx)

    # Under-eye dark circle must lift
    assert float(out[33:35, 30:38].mean()) > float(img[33:35, 30:38].mean()) + 0.04
    # Backdrop must whiten cleanly while subject center stays untouched
    assert float(out[2:8, 2:8].mean()) > float(img[2:8, 2:8].mean()) + 0.12
    assert np.allclose(out[42:46, 28:36], img[42:46, 28:36], atol=1e-4)

    # 2. Verify /api/models lists all 3 ONNX specs and /render-ai supports showMaskOverlay
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)
    models = client.get("/api/models").json()["models"]
    model_ids = {m["id"] for m in models}
    assert {"yunet_face_detect", "bisenet_face_parse", "modnet_portrait_matting"}.issubset(model_ids)

    sample = _create_sample_portrait(tmp_path / "ai_mask_test.jpg")
    vc = client.post("/api/catalog/import", json={"paths": [str(sample)]}).json()["items"][0]
    overlay_resp = client.post(
        f"/api/develop/{vc['id']}/render-ai",
        json={"recipe": recipe.model_dump(), "includeColor": False, "showMaskOverlay": True, "maxEdge": 256},
    )
    assert overlay_resp.status_code == 200
    assert "X-AI-Engine" in overlay_resp.headers
    assert len(overlay_resp.content) > 500


def test_face_reshape_color_transfer_and_clothing_dewrinkle(tmp_path: Path) -> None:
    from app.models.registry import ModelRegistry
    from app.pipeline.color_transfer import ColorTransferStage
    from app.pipeline.face_reshape import FaceReshapeStage

    # 1. FaceReshapeStage preserves shape/dtype and leaves outer corners untouched
    img = np.full((96, 96, 3), 0.85, dtype=np.float32)
    img[24:72, 28:68] = [0.80, 0.62, 0.52]  # face block
    img[38:44, 36:44] = [0.15, 0.12, 0.10]  # left eye marker
    skin_mask = np.zeros((96, 96), dtype=np.float32)
    skin_mask[24:72, 28:68] = 1.0

    recipe = EditRecipe()
    recipe.faceReshape.enabled = True
    recipe.faceReshape.faceSlim = 0.7
    recipe.faceReshape.eyeEnlarge = 0.6
    recipe.faceReshape.smile = 0.5

    reg = ModelRegistry(models_dir=tmp_path / "empty_models")
    warped = FaceReshapeStage(reg).run(img, recipe, PipelineContext(masks={"skin": skin_mask}))
    assert warped.shape == img.shape
    assert warped.dtype == np.float32
    assert np.allclose(warped[0:6, 0:6], img[0:6, 0:6], atol=1e-5)

    # 2. ColorTransferStage shifts mood toward teal/cool reference while protectSkin shields skin
    ref_path = tmp_path / "cool_ref.jpg"
    ref_arr = np.full((64, 64, 3), [40, 140, 190], dtype=np.uint8)
    Image.fromarray(ref_arr, mode="RGB").save(ref_path, format="JPEG", quality=95)

    ct_recipe = EditRecipe()
    ct_recipe.colorTransfer.enabled = True
    ct_recipe.colorTransfer.referencePath = str(ref_path)
    ct_recipe.colorTransfer.strength = 0.8
    ct_recipe.colorTransfer.protectSkin = True

    out_ct = ColorTransferStage().run(img, ct_recipe, PipelineContext(masks={"skin": skin_mask}))
    # Background shifts cooler (blue > red), while protected skin keeps red > blue
    assert float(out_ct[4, 4, 2]) > float(out_ct[4, 4, 0])
    assert float(out_ct[50, 50, 0]) > float(out_ct[50, 50, 2])

    # 3. Clothing De-Wrinkle reduces wrinkle variance inside clothing mask
    cloth_img = np.full((64, 64, 3), 0.75, dtype=np.float32)
    # Add horizontal wrinkle waves inside clothing region
    yy = np.arange(64, dtype=np.float32)[:, None]
    wrinkle = 0.08 * np.sin(yy * 0.6)
    cloth_img[16:56, 16:56] = np.clip(0.75 + wrinkle[16:56], 0.0, 1.0)
    cloth_mask = np.zeros((64, 64), dtype=np.float32)
    cloth_mask[16:56, 16:56] = 1.0

    iron_recipe = EditRecipe()
    iron_recipe.retouch.enabled = True
    iron_recipe.retouch.skinSmooth = 0.0
    iron_recipe.retouch.blemishRemoval = 0.0
    iron_recipe.retouch.evenSkinTone = 0.0
    iron_recipe.retouch.clothingDeWrinkle = 0.9

    ironed = SkinRetouchStage().run(cloth_img, iron_recipe, PipelineContext(masks={"clothing": cloth_mask}))
    assert float(ironed[20:52, 20:52].std()) < float(cloth_img[20:52, 20:52].std())

    # 4. Reference upload API & mediapipe_face_mesh listed in /api/models
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)
    model_ids = {m["id"] for m in client.get("/api/models").json()["models"]}
    assert "mediapipe_face_mesh" in model_ids

    with ref_path.open("rb") as rf:
        up = client.post(
            "/api/develop/color-transfer/reference",
            files={"file": ("cool_ref.jpg", rf, "image/jpeg")},
        )
    assert up.status_code == 200
    assert Path(up.json()["path"]).exists()


def test_hybrid_camera_profiles_and_camera_match(tmp_path: Path) -> None:
    from app.core.camera_profiles import (
        apply_camera_profile,
        fit_and_apply_camera_match,
        list_profiles_for_camera,
    )

    # 1. Brand-aware profile listing for Canon EOS 5D Mark II
    res = list_profiles_for_camera("Canon EOS 5D Mark II")
    assert res["detectedBrand"] == "Canon"
    ids = [p["id"] for p in res["profiles"]]
    assert ids[0] == "camera_match"
    assert "adobe_color" in ids
    assert "canon_portrait" in ids
    assert "canon_standard" in ids
    assert "sony_standard" not in ids

    # 2. Brand profile application & synthetic Camera Match color fitting
    src = np.full((64, 64, 3), [0.45, 0.45, 0.45], dtype=np.float32)
    src[10:50, 10:50] = [0.65, 0.50, 0.42]
    portrait_out = apply_camera_profile(src, "canon_portrait")
    assert portrait_out.shape == src.shape
    assert portrait_out.min() >= 0.0 and portrait_out.max() <= 1.0

    # Target embedded preview is slightly warmer & brighter
    ref = np.clip(src * np.array([1.15, 1.08, 0.98], dtype=np.float32) + 0.05, 0.0, 1.0)
    matched = fit_and_apply_camera_match(src, ref)
    assert matched.shape == src.shape
    assert float(matched.mean()) > float(src.mean()) + 0.03

    # 3. /api/develop/{vc_id}/profiles endpoint
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)
    sample = _create_sample_portrait(tmp_path / "canon_profile_test.jpg")
    vc = client.post("/api/catalog/import", json={"paths": [str(sample)]}).json()["items"][0]
    prof_resp = client.get(f"/api/develop/{vc['id']}/profiles")
    assert prof_resp.status_code == 200
    assert any(p["id"] == "camera_match" for p in prof_resp.json()["profiles"])

    # 4. 17^3 3D LUT non-linear hue-twist match + auto-orientation alignment + camera-lcd & refresh-thumbs APIs
    from app.core.camera_profiles import align_embedded_to_raw

    portrait_raw = np.zeros((96, 64, 3), dtype=np.float32)
    portrait_raw[:48, :, :] = [0.70, 0.50, 0.40]  # warm skin top
    portrait_raw[48:, :, :] = [0.20, 0.35, 0.70]  # cool blue bottom
    # Simulate a 90-deg rotated embedded JPEG with a non-linear Canon-like twist (brighter skin, deeper blue)
    ref_twisted = portrait_raw.copy()
    ref_twisted[:48, :, :] = [0.80, 0.60, 0.46]
    ref_twisted[48:, :, :] = [0.16, 0.30, 0.78]
    rotated_ref = np.rot90(ref_twisted, 3)

    aligned = align_embedded_to_raw(portrait_raw, rotated_ref)
    assert aligned.shape == portrait_raw.shape

    matched_3d = fit_and_apply_camera_match(portrait_raw, rotated_ref, amount=1.0)
    mae = float(np.mean(np.abs(matched_3d - ref_twisted)))
    assert mae < 0.08

    lcd_resp = client.get(f"/api/media/{vc['id']}/camera-lcd")
    assert lcd_resp.status_code == 200
    ref_resp = client.post("/api/catalog/refresh-camera-thumbs")
    assert ref_resp.status_code == 200
    assert "updated" in ref_resp.json()


def test_tailscale_optional_pin_and_spa_serving(tmp_path: Path, monkeypatch) -> None:
    # 1. With AMEZI_ACCESS_PIN set, /api/catalog/items requires PIN, while /api/health stays open
    monkeypatch.setenv("AMEZI_ACCESS_PIN", "4321")
    app = create_app(data_dir=tmp_path / "data_pin")
    client = TestClient(app)
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/catalog/items").status_code == 401
    assert client.get("/api/catalog/items", headers={"X-Studio-Pin": "4321"}).status_code == 200

    # 2. Unlock sets cookie so subsequent requests succeed
    un = client.post("/api/auth/unlock?pin=4321")
    assert un.status_code == 200
    assert client.get("/api/catalog/items").status_code == 200


def test_filmic_color_grading_preserves_black_and_white() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # 4 vertical bands: pure black (0.0), dark shadow (0.20), highlight (0.75), pure white (1.0)
    img = np.zeros((32, 32, 3), dtype=np.float32)
    img[:, 0:8] = 0.0
    img[:, 8:16] = 0.20
    img[:, 16:24] = 0.75
    img[:, 24:32] = 1.0

    recipe = EditRecipe()
    recipe.raw.profile = "neutral"
    recipe.raw.profileAmount = 0.0
    recipe.colorGrading.shadows.hue = 198.0  # Teal shadows
    recipe.colorGrading.shadows.sat = 80.0
    recipe.colorGrading.highlights.hue = 38.0  # Warm orange highlights
    recipe.colorGrading.highlights.sat = 70.0
    recipe.colorGrading.blending = 50.0
    recipe.colorGrading.balance = 0.0

    out = ColorToneStage().run(img, recipe, PipelineContext())
    # Pure black & pure white stay protected (< 0.01 drift)
    assert float(np.max(np.abs(out[:, 0:8] - 0.0))) < 0.01
    assert float(np.max(np.abs(out[:, 24:32] - 1.0))) < 0.01
    # Dark shadow shifts cooler (Blue > Red), highlight shifts warmer (Red > Blue)
    assert float(out[16, 12, 2]) > float(out[16, 12, 0]) + 0.04
    assert float(out[16, 20, 0]) > float(out[16, 20, 2]) + 0.03


def test_geometry_rotate90_flip_crop_and_linear_headroom() -> None:
    from app.pipeline.geometry import GeometryStage

    # Non-square 40x80 linear RAW image with highlight headroom > 1.0 in top-left quadrant
    img = np.full((40, 80, 3), 0.25, dtype=np.float32)
    img[0:20, 0:40] = [2.8, 2.4, 2.0]

    recipe = EditRecipe()
    recipe.crop.rotate90 = 1  # 90° CW -> (80, 40, 3), top-left moves to top-right
    recipe.crop.flipH = True  # Flip H -> top-right moves back to top-left
    recipe.crop.x = 0.0
    recipe.crop.y = 0.0
    recipe.crop.w = 0.5
    recipe.crop.h = 0.5

    out_lin = GeometryStage().run(img, recipe, PipelineContext(metadata={"is_linear_raw": True}))
    assert out_lin.shape == (40, 20, 3)
    # Highlight headroom > 1.0 MUST survive GeometryStage in Linear RAW mode
    assert float(out_lin.max()) > 2.5

    out_srgb = GeometryStage().run(img, recipe, PipelineContext(metadata={"is_linear_raw": False}))
    assert out_srgb.shape == (40, 20, 3)
    assert float(out_srgb.max()) <= 1.0


def test_local_masks_radial_linear_brush_and_ai_mask_api(tmp_path: Path) -> None:
    from app.core.recipe import LocalMaskLayer, MaskAdjustments, MaskBrushStroke, MaskLinearGeometry, MaskRadialGeometry
    from app.pipeline.local_masks import apply_local_masks

    base = np.full((64, 64, 3), 0.40, dtype=np.float32)

    # 1. Radial mask brightens center without affecting corners
    m_rad = LocalMaskLayer(
        id="m1",
        name="Radial",
        type="radial",
        feather=0.3,
        radial=MaskRadialGeometry(cx=0.5, cy=0.5, rx=0.22, ry=0.22),
        adjustments=MaskAdjustments(exposure=1.0),
    )
    out_rad = apply_local_masks(base, [m_rad])
    assert float(out_rad[32, 32].mean()) > float(base[32, 32].mean()) + 0.12
    assert abs(float(out_rad[2, 2].mean()) - 0.40) < 0.01

    # 2. Linear mask warms top while leaving bottom untouched
    m_lin = LocalMaskLayer(
        id="m2",
        name="Linear",
        type="linear",
        linear=MaskLinearGeometry(x0=0.5, y0=0.1, x1=0.5, y1=0.7),
        adjustments=MaskAdjustments(temperature=60.0),
    )
    out_lin = apply_local_masks(base, [m_lin])
    assert float(out_lin[4, 32, 0]) > float(out_lin[4, 32, 2]) + 0.05
    assert abs(float(out_lin[60, 32, 0]) - float(out_lin[60, 32, 2])) < 0.01

    # 3. Brush stroke + erase stroke
    m_br = LocalMaskLayer(
        id="m3",
        name="Brush",
        type="brush",
        strokes=[
            MaskBrushStroke(points=[[0.25, 0.5], [0.75, 0.5]], radius=0.12, feather=0.2, erase=False),
            MaskBrushStroke(points=[[0.5, 0.5]], radius=0.10, feather=0.1, erase=True),
        ],
        adjustments=MaskAdjustments(exposure=1.2),
    )
    out_br = apply_local_masks(base, [m_br])
    assert float(out_br[32, 16].mean()) > 0.52
    assert float(out_br[32, 32].mean()) < float(out_br[32, 16].mean()) - 0.08

    # 3b. Universal Add/Subtract Brush refinement on top of a Radial mask
    m_rad_ref = LocalMaskLayer(
        id="m3b",
        name="Radial Refined",
        type="radial",
        feather=0.2,
        radial=MaskRadialGeometry(cx=0.5, cy=0.5, rx=0.25, ry=0.25),
        strokes=[
            MaskBrushStroke(points=[[0.1, 0.1]], radius=0.10, feather=0.1, erase=False),
            MaskBrushStroke(points=[[0.5, 0.5]], radius=0.12, feather=0.1, erase=True),
        ],
        adjustments=MaskAdjustments(exposure=1.2),
    )
    out_ref = apply_local_masks(base, [m_rad_ref])
    assert float(out_ref[6, 6].mean()) > 0.52  # Added by +Brush outside radial
    assert float(out_ref[32, 32].mean()) < 0.45  # Subtracted by -Brush inside radial

    # 4. /api/develop/{vc_id}/ai-mask endpoint returns 200 PNG
    photo_path = tmp_path / "portrait.jpg"
    Image.fromarray((base * 255).astype(np.uint8), mode="RGB").save(photo_path, format="JPEG")
    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)
    imp = client.post("/api/catalog/import", json={"paths": [str(photo_path)]})
    assert imp.status_code == 200
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    res = client.get(f"/api/develop/{vc_id}/ai-mask?kind=subject")
    assert res.status_code == 200
    assert res.headers["content-type"] == "image/png"


def test_spot_heal_and_clone_removes_blemish() -> None:
    import cv2

    from app.core.recipe import HealSpot
    from app.pipeline.spot_heal import SpotHealStage

    # Uniform skin-toned patch with a dark blemish at center (32, 32)
    img = np.full((64, 64, 3), [0.78, 0.62, 0.52], dtype=np.float32)
    cv2.circle(img, (32, 32), 3, (0.20, 0.12, 0.10), -1)

    recipe = EditRecipe(
        healSpots=[
            HealSpot(
                id="s1",
                mode="heal",
                points=[[0.5, 0.5]],
                srcOffset=[0.2, 0.0],
                radius=0.08,
                feather=0.4,
                opacity=1.0,
            )
        ]
    )
    out = SpotHealStage().run(img, recipe, PipelineContext())
    # Center blemish should now closely match surrounding skin tone
    assert float(np.abs(out[32, 32] - np.array([0.78, 0.62, 0.52])).max()) < 0.05

    # Clone stroke test: paint bright marker at (16, 16) and clone it onto (48, 48)
    img2 = np.full((64, 64, 3), 0.30, dtype=np.float32)
    img2[10:22, 10:22] = 0.85
    recipe2 = EditRecipe(
        healSpots=[
            HealSpot(
                id="s2",
                mode="clone",
                points=[[0.75, 0.75]],
                srcOffset=[-0.5, -0.5],
                radius=0.08,
                feather=0.1,
                opacity=1.0,
            )
        ]
    )
    out2 = SpotHealStage().run(img2, recipe2, PipelineContext())
    assert float(out2[48, 48].mean()) > 0.75


def test_effects_vignette_and_film_grain() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # Uniform mid-grey image for clean vignette + grain verification
    img = np.full((64, 64, 3), 0.50, dtype=np.float32)
    recipe = EditRecipe()
    recipe.raw.profile = "neutral"
    recipe.raw.profileAmount = 0.0
    recipe.effects.vignetteAmount = -60.0
    recipe.effects.vignetteMidpoint = 50.0
    recipe.effects.vignetteFeather = 50.0

    out_vig = ColorToneStage().run(img, recipe, PipelineContext())
    # Center stays bright (~0.50), corners darken noticeably
    assert abs(float(out_vig[32, 32].mean()) - 0.50) < 0.02
    assert float(out_vig[1, 1].mean()) < float(out_vig[32, 32].mean()) - 0.12

    # Organic film grain adds midtone texture while keeping pure black/white clean
    img_bw = np.zeros((64, 64, 3), dtype=np.float32)
    img_bw[16:48, 16:48] = 0.50
    recipe_g = EditRecipe()
    recipe_g.raw.profile = "neutral"
    recipe_g.raw.profileAmount = 0.0
    recipe_g.effects.grainAmount = 65.0
    recipe_g.effects.grainSize = 30.0
    recipe_g.effects.grainRoughness = 50.0

    out_g = ColorToneStage().run(img_bw, recipe_g, PipelineContext())
    assert float(out_g[20:44, 20:44].std()) > 0.02
    assert float(out_g[0:10, 0:10].std()) < float(out_g[20:44, 20:44].std()) * 0.35


def test_optical_glow_halation_and_lens_flare() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # Bright white square on dark backdrop to test optical Glow & Red-Orange Halation
    img = np.full((64, 64, 3), 0.08, dtype=np.float32)
    img[22:42, 22:42] = 0.98

    # 1. Black Pro-Mist Glow blooms light into surrounding dark border
    r_glow = EditRecipe()
    r_glow.raw.profile = "neutral"
    r_glow.raw.profileAmount = 0.0
    r_glow.effects.glowAmount = 80.0
    r_glow.effects.glowRadius = 50.0
    r_glow.effects.glowThreshold = 60.0
    out_glow = ColorToneStage().run(img, r_glow, PipelineContext())
    assert float(out_glow[18, 32].mean()) > 0.14

    # 2. CineStill Halation creates a red-dominant (R > B) edge halo around the bright square
    r_hal = EditRecipe()
    r_hal.raw.profile = "neutral"
    r_hal.raw.profileAmount = 0.0
    r_hal.effects.halationAmount = 90.0
    r_hal.effects.halationSpread = 55.0
    r_hal.effects.halationThreshold = 70.0
    out_hal = ColorToneStage().run(img, r_hal, PipelineContext())
    assert float(out_hal[18, 32, 0]) > float(out_hal[18, 32, 2]) + 0.08

    # 3. Optical Lens Flare (sunburst, anamorphic, backlight) brightens flare origin cleanly
    dark = np.full((64, 64, 3), 0.10, dtype=np.float32)
    for style in ("sunburst", "anamorphic", "backlight"):
        r_fl = EditRecipe()
        r_fl.raw.profile = "neutral"
        r_fl.raw.profileAmount = 0.0
        r_fl.effects.flareStyle = style
        r_fl.effects.flareAmount = 75.0
        r_fl.effects.flareX = 0.5
        r_fl.effects.flareY = 0.5
        out_fl = ColorToneStage().run(dark, r_fl, PipelineContext())
        assert float(out_fl[32, 32].mean()) > 0.45


def test_catalog_pro_folders_sort_remove_collections_and_multicatalog(tmp_path: Path) -> None:
    dir_a = tmp_path / "ShootA"
    dir_b = tmp_path / "ShootB"
    dir_a.mkdir()
    dir_b.mkdir()
    img = np.full((32, 32, 3), 120, dtype=np.uint8)
    p1 = dir_a / "B_photo.jpg"
    p2 = dir_a / "A_photo.jpg"
    p3 = dir_b / "C_photo.jpg"
    for idx, p in enumerate((p1, p2, p3)):
        arr = img.copy()
        arr[0, 0, 0] = idx * 40
        Image.fromarray(arr, mode="RGB").save(p, format="JPEG")

    app = create_app(data_dir=tmp_path / "data")
    client = TestClient(app)
    assert client.post("/api/catalog/import", json={"paths": [str(p1), str(p2), str(p3)]}).status_code == 200

    # 1. Folders grouping
    folders = client.get("/api/catalog/folders").json()["folders"]
    assert len(folders) == 2
    by_name = {f["name"]: f["count"] for f in folders}
    assert by_name["ShootA"] == 2 and by_name["ShootB"] == 1

    # 2. Folder filter + filename ascending sort
    res_a = client.get("/api/catalog/items", params={"folder": str(dir_a), "sortBy": "filename", "sortDir": "asc"}).json()["items"]
    assert [it["fileName"] for it in res_a] == ["A_photo.jpg", "B_photo.jpg"]

    # 3. Mark one reject + delete rejected (catalog-only preserves disk file!)
    rej_id = res_a[0]["id"]
    client.patch(f"/api/catalog/items/{rej_id}/culling", json={"pickFlag": "reject"})
    del_res = client.post("/api/catalog/items/delete-rejected", json={"deleteFromDisk": False}).json()
    assert del_res["removed"] == 1 and del_res["deletedFromDisk"] == 0
    assert p2.exists()

    # 4. Manual collection add / remove / delete
    col = client.post("/api/catalog/collections", json={"name": "Favorites", "isSmart": False}).json()
    keep_id = res_a[1]["id"]
    assert client.post(f"/api/catalog/collections/{col['id']}/items", json={"itemIds": [keep_id]}).status_code == 200
    assert len(client.get("/api/catalog/items", params={"collectionId": col["id"]}).json()["items"]) == 1
    assert client.post(f"/api/catalog/collections/{col['id']}/remove-items", json={"itemIds": [keep_id]}).status_code == 200
    assert len(client.get("/api/catalog/items", params={"collectionId": col["id"]}).json()["items"]) == 0
    assert client.delete(f"/api/catalog/collections/{col['id']}").status_code == 200

    # 5. Multi-Catalog create & switch back to Default
    cat_new = client.post("/api/catalogs", json={"name": "Wedding_Client"}).json()
    assert cat_new["activeCatalog"] == "Wedding_Client"
    assert len(client.get("/api/catalog/items").json()["items"]) == 0
    cat_def = client.post("/api/catalogs/switch", json={"name": "Default"}).json()
    assert cat_def["activeCatalog"] == "Default"
    assert len(client.get("/api/catalog/items").json()["items"]) == 2


def test_camera_calibration_preserves_white_and_parses_xmp(tmp_path: Path) -> None:
    from app.core.xmp_lut import parse_xmp_preset
    from app.pipeline.color_tone import ColorToneStage

    # 3 vertical bands: neutral grey (0.5), studio white (0.95), saturated blue (0.12, 0.22, 0.85)
    img = np.zeros((24, 36, 3), dtype=np.float32)
    img[:, 0:12] = [0.50, 0.50, 0.50]
    img[:, 12:24] = [0.95, 0.95, 0.95]
    img[:, 24:36] = [0.12, 0.22, 0.85]

    recipe = EditRecipe()
    recipe.raw.profile = "neutral"
    recipe.raw.profileAmount = 0.0
    recipe.calibration.blueHue = -60.0
    recipe.calibration.blueSat = 25.0
    recipe.calibration.redHue = 20.0

    out = ColorToneStage().run(img, recipe, PipelineContext())

    # 1. Neutral grey & studio white must stay completely neutral (white-balance-preserving 3x3 matrix)
    grey_px = out[12, 6]
    white_px = out[12, 18]
    assert float(np.max(grey_px) - np.min(grey_px)) < 0.005
    assert float(np.max(white_px) - np.min(white_px)) < 0.005

    # 2. Saturated blue shifts toward teal (Green channel rises noticeably)
    blue_px = out[12, 30]
    assert float(blue_px[1]) > 0.22 + 0.06

    # 3. Lightroom .xmp preset parser reads Camera Calibration attributes
    xmp_path = tmp_path / "teal_orange.xmp"
    xmp_path.write_text(
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        '<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" '
        'crs:ShadowTint="12" crs:RedHue="18" crs:RedSaturation="10" '
        'crs:GreenHue="-15" crs:GreenSaturation="5" crs:BlueHue="-35" crs:BlueSaturation="20"/>'
        "</rdf:RDF></x:xmpmeta>",
        encoding="utf-8",
    )
    parsed = parse_xmp_preset(xmp_path)
    assert parsed.calibration.shadowsTint == 12.0
    assert parsed.calibration.redHue == 18.0
    assert parsed.calibration.redSat == 10.0
    assert parsed.calibration.greenHue == -15.0
    assert parsed.calibration.greenSat == 5.0
    assert parsed.calibration.blueHue == -35.0
    assert parsed.calibration.blueSat == 20.0


def test_luma_tone_curve_preserves_chroma_and_lifts_black() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # 3 vertical bands: pure black (0.0), warm skin midtone (0.65, 0.45, 0.35), studio white (0.95)
    img = np.zeros((24, 36, 3), dtype=np.float32)
    img[:, 0:12] = [0.0, 0.0, 0.0]
    img[:, 12:24] = [0.65, 0.45, 0.35]
    img[:, 24:36] = [0.95, 0.95, 0.95]

    recipe = EditRecipe()
    recipe.raw.profile = "neutral"
    recipe.raw.profileAmount = 0.0
    # Matte film lift at black + midtone brightness boost
    recipe.toneCurve.luma = [[0.0, 0.10], [0.50, 0.62], [1.0, 1.0]]

    out = ColorToneStage().run(img, recipe, PipelineContext())

    # 1. Pure black lifts smoothly to neutral ~0.10
    blk = out[12, 6]
    assert abs(float(blk.mean()) - 0.10) < 0.015
    assert float(np.max(blk) - np.min(blk)) < 0.005

    # 2. Warm skin midtone brightens while preserving exact R/G and G/B chromaticity ratios
    skin = out[12, 18]
    assert float(skin[0]) > 0.65 + 0.08
    orig_rg = 0.65 / 0.45
    orig_gb = 0.45 / 0.35
    assert abs((float(skin[0]) / float(skin[1])) - orig_rg) < 0.02
    assert abs((float(skin[1]) / float(skin[2])) - orig_gb) < 0.02

    # 3. Studio white remains neutral
    wht = out[12, 30]
    assert float(np.max(wht) - np.min(wht)) < 0.005


def test_builtin_film_simulation_presets_api_and_render(tmp_path: Path) -> None:
    from app.pipeline.color_tone import ColorToneStage

    app = create_app(data_dir=tmp_path / "data_films")
    client = TestClient(app)

    resp = client.get("/api/presets")
    assert resp.status_code == 200
    presets = resp.json()["presets"]
    by_name = {p["name"]: p for p in presets}

    # Verify all 70 curated presets across 12 collections + 3-color swatches
    assert len(presets) >= 70
    categories = {p["category"] for p in presets}
    assert {
        "Retro 70s–80s",
        "90s & Y2K CCD",
        "Wedding & Bridal",
        "Portrait & Skin Glow",
        "Cafe & Travel",
        "Moody & Fashion",
        "Fujifilm",
        "Kodak",
        "Cinema",
        "Street & Classic",
        "Asian Mood",
        "B&W",
    }.issubset(categories)
    assert "70s Sun-Faded Slide" in by_name
    assert "80s VHS Tape" in by_name
    assert "90s Disposable Flash" in by_name
    assert "Y2K Canon IXUS CCD" in by_name
    assert "Airy Ivory" in by_name
    assert "Creamy Milk Skin" in by_name
    assert "Chiang Mai Earthy Green" in by_name
    assert "Cyberpunk Neon Night" in by_name
    assert len(by_name["Airy Ivory"].get("swatch", [])) == 3
    assert "Fuji Classic Chrome" in by_name
    assert "Fuji Pro 400H" in by_name
    assert "Kodak Portra 400" in by_name
    assert "CineStill 800T" in by_name
    assert "Ricoh GR Positive Film" in by_name
    assert "Tokyo Blue (Pastel)" in by_name
    assert "Wong Kar-Wai 90s" in by_name
    assert "Leica Monochrom" in by_name
    assert "Ilford HP5 Plus 400" in by_name

    # CineStill 800T includes authentic 35mm Halation
    cine_recipe = EditRecipe.model_validate(by_name["CineStill 800T"]["recipe"])
    assert cine_recipe.effects.halationAmount > 0

    # Ilford HP5 Plus 400 renders clean neutral B&W on a colorful test patch
    hp5_recipe = EditRecipe.model_validate(by_name["Ilford HP5 Plus 400"]["recipe"])
    hp5_recipe.raw.profile = "neutral"
    hp5_recipe.raw.profileAmount = 0.0
    hp5_recipe.effects.grainAmount = 0.0
    colorful = np.full((24, 24, 3), [0.75, 0.35, 0.20], dtype=np.float32)
    out_bw = ColorToneStage().run(colorful, hp5_recipe, PipelineContext())
    px = out_bw[12, 12]
    assert float(np.max(px) - np.min(px)) < 0.01


def test_pro_lightroom_xmp_lrtemplate_zip_import_delete_and_export(tmp_path: Path) -> None:
    import io
    import zipfile

    app = create_app(data_dir=tmp_path / "data_xmp_pro")
    client = TestClient(app)

    # 1. Full Lightroom .xmp with ToneCurvePV2012, Color Grading, Vignette/Grain, B&W, Name & Group
    rich_xmp = (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        '<rdf:Description xmlns:crs="http://ns.adobe.com/camera-raw-settings/1.0/" '
        'crs:Exposure2012="0.35" crs:Contrast2012="18" crs:ConvertToGrayscale="True" '
        'crs:SplitToningShadowHue="195" crs:SplitToningShadowSaturation="22" '
        'crs:ColorGradeMidtoneHue="40" crs:ColorGradeMidtoneSat="12" crs:ColorGradeBlending="65" '
        'crs:PostCropVignetteAmount="-24" crs:GrainAmount="30" crs:GrainSize="28" crs:GrainFrequency="60">'
        '<crs:Name><rdf:Alt><rdf:li xml:lang="x-default">Leica Street Noir</rdf:li></rdf:Alt></crs:Name>'
        '<crs:Group><rdf:Alt><rdf:li xml:lang="x-default">My LR Pack</rdf:li></rdf:Alt></crs:Group>'
        '<crs:ToneCurvePV2012><rdf:Seq>'
        '<rdf:li>0, 12</rdf:li><rdf:li>64, 48</rdf:li><rdf:li>192, 210</rdf:li><rdf:li>255, 250</rdf:li>'
        '</rdf:Seq></crs:ToneCurvePV2012>'
        '</rdf:Description></rdf:RDF></x:xmpmeta>'
    )
    # 2. Legacy .lrtemplate inside a .zip pack
    legacy_lrt = (
        's = {\n'
        '  title = "Classic Portra Legacy",\n'
        '  value = {\n'
        '    settings = {\n'
        '      Contrast2012 = 10,\n'
        '      IncrementalTemperature = 14,\n'
        '      GrainAmount = 18,\n'
        '      ToneCurvePV2012 = { 0, 8, 128, 134, 255, 255 },\n'
        '    },\n'
        '  },\n'
        '}\n'
    )
    zip_buf = io.BytesIO()
    with zipfile.ZipFile(zip_buf, "w") as zf:
        zf.writestr("VintagePack/noir.xmp", rich_xmp)
        zf.writestr("VintagePack/portra_old.lrtemplate", legacy_lrt)
    zip_buf.seek(0)

    imp = client.post(
        "/api/presets/import-files",
        files=[("files", ("MyPack.zip", zip_buf.getvalue(), "application/zip"))],
    )
    assert imp.status_code == 200
    body = imp.json()
    assert len(body["imported"]) == 2
    by_name = {p["name"]: p for p in body["imported"]}

    noir = by_name["Leica Street Noir"]
    assert noir["category"] == "My LR Pack"
    nr = EditRecipe.model_validate(noir["recipe"])
    assert nr.basic.saturation == -100.0
    assert nr.colorGrading.shadows.hue == 195.0
    assert nr.colorGrading.midtones.sat == 12.0
    assert nr.effects.vignetteAmount == -24.0
    assert nr.effects.grainAmount == 30.0
    assert nr.effects.grainRoughness == 60.0
    assert len(nr.toneCurve.rgb) == 4
    assert nr.toneCurve.rgb[0][1] > 0.03

    legacy = by_name["Classic Portra Legacy"]
    assert legacy["category"] == "VintagePack"
    lr = EditRecipe.model_validate(legacy["recipe"])
    assert lr.basic.temperature == 14.0
    assert lr.effects.grainAmount == 18.0
    assert len(lr.toneCurve.rgb) == 3

    # 3. Export back to .xmp and verify round-trip XML validity
    exp = client.post(
        "/api/presets/export-xmp",
        json={"name": "Exported Noir", "category": "AMEZI", "recipe": nr.model_dump()},
    )
    assert exp.status_code == 200
    assert "crs:ToneCurvePV2012" in exp.text
    assert 'crs:PostCropVignetteAmount="-24"' in exp.text
    assert 'crs:ConvertToGrayscale="True"' in exp.text

    # 4. Delete imported preset succeeds; deleting built-in film preset is blocked
    assert client.delete(f"/api/presets/{noir['id']}").status_code == 200
    assert client.delete("/api/presets/film_kodak_portra_400").status_code == 400


def test_cinema_3d_lut_tetrahedral_library_binary_and_export(tmp_path: Path) -> None:
    import io
    import zipfile
    from app.core.xmp_lut import apply_3d_lut, parse_cube_lut_full

    app = create_app(data_dir=tmp_path / "data_luts")
    client = TestClient(app)

    # 1. Export current warm grade as 17^3 .cube LUT
    rec = EditRecipe()
    rec.basic.temperature = 25.0
    rec.basic.contrast = 15.0
    exp = client.post(
        "/api/luts/export-cube?size=17",
        json={"name": "Studio Warm", "category": "LUT", "recipe": rec.model_dump()},
    )
    assert exp.status_code == 200
    cube_text = exp.text
    assert "LUT_3D_SIZE 17" in cube_text

    # 2. Import via .zip pack into managed LUT Library
    zbuf = io.BytesIO()
    with zipfile.ZipFile(zbuf, "w") as zf:
        zf.writestr("CinemaPack/Studio_Warm.cube", cube_text)
    zbuf.seek(0)
    imp = client.post(
        "/api/luts/import-files",
        files=[("files", ("CinemaPack.zip", zbuf.getvalue(), "application/zip"))],
    )
    assert imp.status_code == 200
    assert len(imp.json()["imported"]) == 1
    lut_item = imp.json()["imported"][0]
    assert lut_item["size"] == 17

    # 3. List LUTs & fetch compact RGBA8 binary buffer for WebGL2 sampler3D
    listed = client.get("/api/luts").json()["luts"]
    assert len(listed) == 1
    bin_resp = client.get("/api/luts/data", params={"path": lut_item["path"]})
    assert bin_resp.status_code == 200
    assert bin_resp.headers["X-Lut-Size"] == "17"
    assert len(bin_resp.content) == 17 * 17 * 17 * 4

    # 4. Tetrahedral interpolation preserves neutral warmth & supports DOMAIN_MIN/MAX
    sz, table, dmin, dmax = parse_cube_lut_full(Path(lut_item["path"]))
    assert sz == 17 and dmin == (0.0, 0.0, 0.0) and dmax == (1.0, 1.0, 1.0)
    mid = np.full((8, 8, 3), 0.5, dtype=np.float32)
    out = apply_3d_lut(mid, table, intensity=1.0, domain_min=dmin, domain_max=dmax)
    # Warm temperature shifts Red > Blue
    assert float(out[4, 4, 0]) > float(out[4, 4, 2]) + 0.03

    # 5. Delete LUT from library
    assert client.delete(f"/api/luts/{lut_item['filename']}").status_code == 200
    assert len(client.get("/api/luts").json()["luts"]) == 0


def test_pro_detailed_export_resize_limit_kb_webp_conflict_metadata_and_zip(tmp_path: Path) -> None:
    import io
    import zipfile

    # Create a textured 400x300 test image so JPEG/WebP size limit is meaningful
    rng = np.random.default_rng(42)
    arr = rng.integers(30, 225, size=(300, 400, 3), dtype=np.uint8)
    src = tmp_path / "studio_shot.jpg"
    Image.fromarray(arr, mode="RGB").save(src, format="JPEG", quality=95)

    app = create_app(data_dir=tmp_path / "data_pro_export")
    client = TestClient(app)
    imp = client.post("/api/catalog/import", json={"paths": [str(src)]})
    assert imp.status_code == 200
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    out_dir = tmp_path / "exports"

    # 1. WebP + Fit 200x200 + Limit 35 KB + Subfolder + Copyright metadata
    settings_webp = {
        "outputDir": str(out_dir),
        "subfolder": "Web_{date}",
        "conflictMode": "unique",
        "seqStart": 10,
        "format": "webp",
        "quality": 95,
        "limitFileSizeKb": 35,
        "filenameTemplate": "{orig}_{seq}",
        "resizeMode": "fit",
        "resizeWidth": 200,
        "resizeHeight": 200,
        "dontEnlarge": True,
        "dpi": 72,
        "outputSharpening": "screen",
        "sharpeningAmount": "high",
        "colorSpace": "sRGB",
        "metadataMode": "copyright",
        "copyright": "© 2026 AMEZI Studio",
        "creator": "AMEZI",
    }
    job = client.post("/api/export/batch", json={"itemIds": [vc_id], "settings": settings_webp}).json()
    job_id = job["jobId"]
    state = client.get(f"/api/export/jobs/{job_id}").json()
    assert state["status"] == "completed"
    out_file_1 = Path(state["outputs"][0])
    assert out_file_1.exists() and out_file_1.suffix == ".webp"
    assert out_file_1.stat().st_size <= 35 * 1024
    with Image.open(out_file_1) as im:
        assert im.size == (200, 150)

    # 2. Re-export with conflictMode="unique" creates _1 without overwriting
    job2 = client.post("/api/export/batch", json={"itemIds": [vc_id], "settings": settings_webp}).json()
    state2 = client.get(f"/api/export/jobs/{job2['jobId']}").json()
    out_file_2 = Path(state2["outputs"][0])
    assert out_file_2.exists() and out_file_2 != out_file_1 and "_1" in out_file_2.stem

    # 3. JPEG with Copyright EXIF vs Strip EXIF
    settings_jpg = {
        "outputDir": str(out_dir),
        "conflictMode": "overwrite",
        "format": "jpeg",
        "quality": 90,
        "filenameTemplate": "{orig}_copy",
        "dpi": 300,
        "metadataMode": "copyright",
        "copyright": "© 2026 AMEZI Studio",
        "creator": "AMEZI",
    }
    job3 = client.post("/api/export/batch", json={"itemIds": [vc_id], "settings": settings_jpg}).json()
    jpg_path = Path(client.get(f"/api/export/jobs/{job3['jobId']}").json()["outputs"][0])
    with Image.open(jpg_path) as im:
        ex = im.getexif()
        assert ex.get(0x8298) == "(c) 2026 AMEZI Studio"
        assert ex.get(0x013B) == "AMEZI"

    # 4. Download batch job outputs as .zip
    zresp = client.get(f"/api/export/jobs/{job_id}/zip")
    assert zresp.status_code == 200
    with zipfile.ZipFile(io.BytesIO(zresp.content)) as zf:
        assert out_file_1.name in zf.namelist()


def test_phase20_point_color_lens_transform_and_snapshots(tmp_path: Path) -> None:
    from app.core.recipe import PointColorSwatch
    from app.pipeline.color_tone import ColorToneStage
    from app.pipeline.geometry import GeometryStage

    # 1. Point Color shifts ONLY the sampled red band while leaving blue & white untouched
    img = np.zeros((24, 36, 3), dtype=np.float32)
    img[:, 0:12] = [0.85, 0.18, 0.18]  # Red swatch (~0 deg)
    img[:, 12:24] = [0.18, 0.28, 0.85]  # Blue swatch (~230 deg)
    img[:, 24:36] = [0.95, 0.95, 0.95]  # Studio white

    rec = EditRecipe()
    rec.raw.profile = "neutral"
    rec.raw.profileAmount = 0.0
    rec.pointColor = [
        PointColorSwatch(
            id="pc1",
            srcHue=0.0,
            srcSat=0.78,
            srcLum=0.85,
            hueShift=80.0,
            satShift=-30.0,
            lumShift=10.0,
            range=50.0,
            enabled=True,
        )
    ]
    out = ColorToneStage().run(img, rec, PipelineContext())
    # Red band shifts strongly toward orange/yellow (Green rises)
    assert float(out[12, 6, 1]) > 0.18 + 0.12
    # Blue & studio white remain virtually untouched
    assert float(np.max(np.abs(out[12, 18] - img[12, 18]))) < 0.02
    assert float(np.max(np.abs(out[12, 30] - img[12, 30]))) < 0.01

    # 2. Lens Distortion & Vertical Perspective preserve Linear RAW headroom (> 1.0)
    lin_raw = np.full((40, 40, 3), 2.2, dtype=np.float32)
    rec_lt = EditRecipe()
    rec_lt.lensTransform.distortion = 25.0
    rec_lt.lensTransform.vertical = -20.0
    rec_lt.lensTransform.scale = 110.0
    out_lt = GeometryStage().run(lin_raw, rec_lt, PipelineContext(metadata={"is_linear_raw": True}))
    assert out_lt.shape == (40, 40, 3)
    assert float(out_lt[20, 20, 0]) > 2.0

    # 3. Snapshots CRUD API
    p = tmp_path / "snap_test.jpg"
    Image.fromarray(np.full((32, 32, 3), 120, dtype=np.uint8), mode="RGB").save(p, format="JPEG")
    app = create_app(data_dir=tmp_path / "data_snaps")
    client = TestClient(app)
    client.post("/api/catalog/import", json={"paths": [str(p)]})
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    s1 = client.post(
        f"/api/develop/{vc_id}/snapshots",
        json={"name": "Warm Draft", "category": "Snapshot", "recipe": rec.model_dump()},
    )
    assert s1.status_code == 200
    snap_id = s1.json()["id"]
    listed = client.get(f"/api/develop/{vc_id}/snapshots").json()["snapshots"]
    assert len(listed) == 1 and listed[0]["name"] == "Warm Draft"
    assert client.delete(f"/api/develop/snapshots/{snap_id}").status_code == 200
    assert len(client.get(f"/api/develop/{vc_id}/snapshots").json()["snapshots"]) == 0


def test_hybrid_lens_profiles_exif_automatch_lcp_and_export(tmp_path: Path) -> None:
    from app.core.lens_profiles import match_lens_profile
    from app.pipeline.color_tone import ColorToneStage

    # 1. EXIF fuzzy auto-match works for popular studio lenses
    assert match_lens_profile("RF24-70mm F2.8 L IS USM", "Canon EOS R5") == "builtin_canon_rf_24_70_28"
    assert match_lens_profile("FE 50mm F1.2 GM", "ILCE-7RM5") == "builtin_sony_fe_50_12_gm"

    # 2. Import custom Adobe .lcp XML and resolve optical parameters via API
    p = tmp_path / "lens_test.jpg"
    Image.fromarray(np.full((32, 32, 3), 120, dtype=np.uint8), mode="RGB").save(p, format="JPEG")
    app = create_app(data_dir=tmp_path / "data_lens_prof")
    client = TestClient(app)
    client.post("/api/catalog/import", json={"paths": [str(p)]})
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    lcp_xml = (
        '<x:xmpmeta xmlns:x="adobe:ns:meta/">'
        '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
        '<rdf:Description xmlns:stCamera="http://ns.adobe.com/photoshop/1.0/camera-profile" '
        'stCamera:Make="Canon" stCamera:Lens="RF 50mm F1.2L Custom" stCamera:LensPrettyName="Canon RF 50mm f/1.2L Custom" '
        'stCamera:FocalLength="50.0" stCamera:ApertureValue="1.2">'
        '<stCamera:PerspectiveModel stCamera:RadialDistortParam1="-0.06" stCamera:RadialDistortParam2="0.01"/>'
        '<stCamera:VignetteModel stCamera:VignetteModelParam1="-0.45" stCamera:VignetteModelParam2="0.08"/>'
        '</rdf:Description></rdf:RDF></x:xmpmeta>'
    )
    imp = client.post(
        "/api/lens-profiles/import-lcp",
        files={"file": ("canon_50_custom.lcp", lcp_xml.encode("utf-8"), "application/xml")},
    )
    assert imp.status_code == 200
    lcp_id = imp.json()["id"]
    assert lcp_id == "lcp:canon_50_custom.lcp"

    params = client.get(f"/api/develop/{vc_id}/lens-profile-params", params={"profileId": lcp_id}).json()
    assert abs(params["k1"] - (-0.06)) < 1e-4
    assert abs(params["v1"] - (-0.45)) < 1e-4

    # 3. ColorToneStage lifts darkened corners when profileEnabled=True
    mid = np.full((32, 32, 3), 0.50, dtype=np.float32)
    rec = EditRecipe()
    rec.raw.profile = "neutral"
    rec.raw.profileAmount = 0.0
    rec.lensTransform.profileEnabled = True
    rec.lensTransform.profileId = lcp_id
    rec.lensTransform.profileVignette = 100.0
    out = ColorToneStage().run(mid, rec, PipelineContext())
    # Corner pixel should be noticeably brighter than center pixel after vignette compensation
    assert float(out[0, 0, 0]) > float(out[16, 16, 0]) + 0.05


def test_phase22_body_reshape_backdrop_replace_and_glare_cleanup() -> None:
    from app.pipeline.backdrop_replace import BackdropReplaceStage
    from app.pipeline.body_reshape import BodyReshapeStage
    from app.pipeline.skin_retouch import SkinRetouchStage

    # Synthetic 128x128 portrait: vertical stripes in background, warm subject in center
    img = np.full((128, 128, 3), [0.20, 0.25, 0.30], dtype=np.float32)
    img[:, 8:12] = [0.80, 0.80, 0.80]  # Background vertical line (door frame)
    subj = np.zeros((128, 128), dtype=np.float32)
    subj[20:115, 44:84] = 1.0
    img[20:115, 44:84] = [0.72, 0.54, 0.44]

    # 1. BodyReshapeStage with protectBackground keeps background door frame pixel unchanged
    rec = EditRecipe()
    rec.bodyReshape.enabled = True
    rec.bodyReshape.slimWaist = 0.85
    rec.bodyReshape.heightStretch = 0.5
    rec.bodyReshape.protectBackground = True
    ctx = PipelineContext(masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out_br = BodyReshapeStage().run(img, rec, ctx)
    assert float(np.max(np.abs(out_br[64, 10] - img[64, 10]))) < 0.01

    # 2. BackdropReplaceStage swaps background to pure studio blue while preserving subject center
    rec_bg = EditRecipe()
    rec_bg.backdropReplace.enabled = True
    rec_bg.backdropReplace.mode = "solid"
    rec_bg.backdropReplace.colorPrimary = "#1e3a8a"
    rec_bg.backdropReplace.edgeFeather = 0.0
    ctx_bg = PipelineContext(masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out_bg = BackdropReplaceStage().run(img, rec_bg, ctx_bg)
    # Background pixel turns navy blue (B > R)
    assert float(out_bg[10, 10, 2]) > float(out_bg[10, 10, 0]) + 0.30
    # Subject center stays warm skin tone
    assert float(np.max(np.abs(out_bg[64, 64] - img[64, 64]))) < 0.01

    # 3. Eyeglass Glare Removal suppresses bright white glare spot inside eye mask
    eye_img = np.full((64, 64, 3), [0.35, 0.28, 0.24], dtype=np.float32)
    eye_img[28:34, 28:34] = [0.98, 0.98, 0.98]  # Specular glare spot
    eyes_m = np.zeros((64, 64), dtype=np.float32)
    eyes_m[24:40, 24:40] = 1.0
    rec_gl = EditRecipe()
    rec_gl.retouch.enabled = True
    rec_gl.retouch.skinSmooth = 0.0
    rec_gl.retouch.blemishRemoval = 0.0
    rec_gl.retouch.evenSkinTone = 0.0
    rec_gl.retouch.darkCircleRemoval = 0.0
    rec_gl.retouch.eyeBrighten = 0.0
    rec_gl.retouch.teethWhiten = 0.0
    rec_gl.retouch.eyeglassGlare = 1.0
    ctx_gl = PipelineContext(masks={"skin": np.zeros((64, 64), dtype=np.float32), "eyes": eyes_m})
    out_gl = SkinRetouchStage().run(eye_img, rec_gl, ctx_gl)
    assert float(out_gl[31, 31].mean()) < 0.70


def test_phase21_ai_cull_denoise_lens_blur_and_2x_upscale(tmp_path: Path) -> None:
    import cv2
    from app.pipeline.ai_denoise import AiDenoiseStage
    from app.pipeline.ai_upscale import upscale_2x
    from app.pipeline.lens_blur import LensBlurStage

    # 1. AI Smart Culling API: sharp checkerboard vs blurred version + near-duplicate burst + auto-flag
    app = create_app(data_dir=tmp_path / "app_data")
    client = TestClient(app)

    yy, xx = np.mgrid[0:128, 0:128]
    checker = (((xx // 4) + (yy // 4)) % 2).astype(np.uint8) * 200 + 25
    sharp_rgb = np.stack([checker, checker, checker], axis=-1)
    sharp_path_1 = tmp_path / "sharp_1.png"
    sharp_path_2 = tmp_path / "sharp_2.png"
    soft_path = tmp_path / "soft_1.png"
    Image.fromarray(sharp_rgb).save(sharp_path_1)
    # Near-duplicate burst frame (slightly dimmer)
    Image.fromarray(np.clip(sharp_rgb.astype(np.int32) - 4, 0, 255).astype(np.uint8)).save(sharp_path_2)
    # Heavily blurred frame
    soft_rgb = cv2.GaussianBlur(sharp_rgb, (21, 21), 8.0)
    Image.fromarray(soft_rgb).save(soft_path)

    imp = client.post(
        "/api/catalog/import",
        json={"paths": [str(sharp_path_1), str(sharp_path_2), str(soft_path)]},
    )
    assert imp.status_code == 200

    cull_res = client.post("/api/catalog/ai-cull", json={})
    assert cull_res.status_code == 200
    cdata = cull_res.json()
    assert cdata["analyzed"] == 3
    assert cdata["sharp"] >= 2
    assert cdata["soft"] >= 1
    assert cdata["burstGroups"] >= 1

    flag_res = client.post("/api/catalog/ai-cull/auto-flag", json={})
    assert flag_res.status_code == 200
    assert flag_res.json()["picked"] >= 1
    assert flag_res.json()["rejected"] >= 1

    items_after = client.get("/api/catalog/items").json()["items"]
    by_name = {it["fileName"]: it for it in items_after}
    assert by_name["sharp_1.png"]["cullInfo"]["sharpness"] > by_name["soft_1.png"]["cullInfo"]["sharpness"] + 25.0
    assert by_name["soft_1.png"]["pickFlag"] == "reject"

    # 2. AiDenoiseStage reduces Gaussian noise variance while keeping values in [0, 1]
    rng = np.random.default_rng(42)
    clean_patch = np.full((96, 96, 3), 0.45, dtype=np.float32)
    noisy = np.clip(clean_patch + rng.normal(0.0, 0.08, size=clean_patch.shape).astype(np.float32), 0.0, 1.0)
    rec_dn = EditRecipe()
    rec_dn.aiDenoise.enabled = True
    rec_dn.aiDenoise.luminance = 0.85
    rec_dn.aiDenoise.color = 0.85
    rec_dn.aiDenoise.detailRecovery = 0.3
    out_dn = AiDenoiseStage().run(noisy, rec_dn, PipelineContext())
    assert float(np.std(out_dn)) < float(np.std(noisy)) * 0.65

    # 3. LensBlurStage keeps in-focus subject sharp while blurring background + supports Visualize Depth
    scene = np.zeros((128, 128, 3), dtype=np.float32)
    # High-frequency background pattern
    scene[:, :] = ((((xx // 2) + (yy // 2)) % 2)[..., None]).astype(np.float32) * 0.8 + 0.1
    subj = np.zeros((128, 128), dtype=np.float32)
    subj[32:96, 40:88] = 1.0
    rec_lb = EditRecipe()
    rec_lb.lensBlur.enabled = True
    rec_lb.lensBlur.blurAmount = 0.9
    rec_lb.lensBlur.focusX = 0.5
    rec_lb.lensBlur.focusY = 0.5
    rec_lb.lensBlur.focalRange = 0.2
    ctx_lb = PipelineContext(masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out_lb = LensBlurStage().run(scene, rec_lb, ctx_lb)
    # Background variance should drop sharply vs subject center
    bg_std_before = float(np.std(scene[4:24, 4:24]))
    bg_std_after = float(np.std(out_lb[4:24, 4:24]))
    fg_std_after = float(np.std(out_lb[48:80, 52:76]))
    assert bg_std_after < bg_std_before * 0.55
    assert fg_std_after > bg_std_after * 1.4

    rec_lb.lensBlur.visualizeDepth = True
    out_vis = LensBlurStage().run(scene, rec_lb, ctx_lb)
    assert out_vis.shape == scene.shape and float(out_vis.max()) <= 1.0

    # 4. AI 2x Super-Resolution Upscale doubles resolution cleanly
    small = np.full((64, 80, 3), 0.5, dtype=np.float32)
    up = upscale_2x(small)
    assert up.shape == (128, 160, 3)
    assert np.isfinite(up).all() and float(up.min()) >= 0.0 and float(up.max()) <= 1.0


def test_phase22b_virtual_makeup_and_3d_relighting() -> None:
    from app.pipeline.makeup import MakeupStage
    from app.pipeline.relighting import RelightingStage

    # 1. MakeupStage tints lips red and boosts lip gloss without touching background
    img = np.full((128, 128, 3), [0.65, 0.52, 0.45], dtype=np.float32)
    img[0:20, 0:20] = [0.25, 0.30, 0.35]  # background corner
    skin = np.zeros((128, 128), dtype=np.float32)
    skin[24:108, 32:96] = 1.0
    lips = np.zeros((128, 128), dtype=np.float32)
    lips[76:88, 52:76] = 1.0
    eyes = np.zeros((128, 128), dtype=np.float32)
    eyes[48:56, 44:56] = 1.0
    eyes[48:56, 72:84] = 1.0

    rec_mk = EditRecipe()
    rec_mk.makeup.enabled = True
    rec_mk.makeup.lipAmount = 0.9
    rec_mk.makeup.lipColor = "#d61f3c"
    rec_mk.makeup.lipGloss = 0.6
    rec_mk.makeup.blushAmount = 0.65
    rec_mk.makeup.blushColor = "#ee6a7b"
    ctx_mk = PipelineContext(masks={"skin": skin, "lips": lips, "eyes": eyes})
    out_mk = MakeupStage().run(img, rec_mk, ctx_mk)

    # Lips should become markedly redder (R - G increases)
    lip_rg_before = float(img[82, 64, 0] - img[82, 64, 1])
    lip_rg_after = float(out_mk[82, 64, 0] - out_mk[82, 64, 1])
    assert lip_rg_after > lip_rg_before + 0.15
    # Background corner remains completely untouched
    assert float(np.max(np.abs(out_mk[10, 10] - img[10, 10]))) < 1e-5

    # 2. RelightingStage with Key Light on the left brightens left side of subject more than right side
    subj = np.zeros((128, 128), dtype=np.float32)
    subj[20:112, 30:98] = 1.0
    studio_img = np.full((128, 128, 3), 0.48, dtype=np.float32)
    rec_rl = EditRecipe()
    rec_rl.relighting.enabled = True
    rec_rl.relighting.lightX = 0.08
    rec_rl.relighting.lightY = 0.45
    rec_rl.relighting.keyIntensity = 0.9
    rec_rl.relighting.softness = 0.35
    rec_rl.relighting.rimIntensity = 0.75
    rec_rl.relighting.rimColor = "#ffe0a0"
    ctx_rl = PipelineContext(masks={"subject": subj})
    out_rl = RelightingStage().run(studio_img, rec_rl, ctx_rl)

    left_lum = float(out_rl[64, 34:46].mean())
    right_lum = float(out_rl[64, 82:94].mean())
    assert left_lum > right_lum + 0.05
    # Rim edge pixel on left silhouette gets warm rim highlight
    assert float(out_rl[64, 31].mean()) > float(studio_img[64, 31].mean()) + 0.05


def test_phase22c_ai_sky_replacement_and_relight(tmp_path: Path) -> None:
    from app.pipeline.sky_replace import SkyReplaceStage

    # Synthetic outdoor portrait: overcast gray-white sky in top 45%, dark green landscape in bottom 55%, centered portrait subject
    img = np.zeros((128, 128, 3), dtype=np.float32)
    img[:58, :] = [0.85, 0.87, 0.89]  # overcast sky
    img[58:, :] = [0.16, 0.30, 0.14]  # forest / ground
    subj = np.zeros((128, 128), dtype=np.float32)
    subj[30:120, 46:82] = 1.0
    img[30:120, 46:82] = [0.68, 0.54, 0.46]

    rec = EditRecipe()
    rec.skyReplace.enabled = True
    rec.skyReplace.preset = "golden_hour"
    rec.skyReplace.foregroundRelight = 0.6
    rec.skyReplace.edgeFeather = 0.1
    ctx = PipelineContext(masks={"subject": subj})
    out = SkyReplaceStage().run(img, rec, ctx)

    # Top-left sky region should become distinctly warm golden (R > B)
    assert float(out[40, 12, 0]) > float(out[40, 12, 2]) + 0.15
    # Subject center stays protected (not replaced by bright yellow sky)
    assert float(np.abs(out[75, 64, 0] - img[75, 64, 0])) < 0.20

    # Test custom sky upload endpoint + custom preset render
    app = create_app(data_dir=tmp_path / "app_data")
    client = TestClient(app)
    sky_file = tmp_path / "purple_sky.png"
    purple_img = np.full((64, 64, 3), [140, 60, 200], dtype=np.uint8)
    Image.fromarray(purple_img).save(sky_file)
    with sky_file.open("rb") as f:
        up = client.post("/api/develop/sky/upload", files={"file": ("purple_sky.png", f, "image/png")})
    assert up.status_code == 200
    sky_path = up.json()["path"]

    rec_c = EditRecipe()
    rec_c.skyReplace.enabled = True
    rec_c.skyReplace.preset = "custom"
    rec_c.skyReplace.imagePath = sky_path
    rec_c.skyReplace.skyDefocus = 0.0
    rec_c.skyReplace.horizonBlend = 0.0
    out_c = SkyReplaceStage().run(img, rec_c, PipelineContext(masks={"subject": subj}))
    # Sky pixel becomes purple (B > G + 0.35)
    assert float(out_c[20, 12, 2]) > float(out_c[20, 12, 1]) + 0.35

    # V2 features: opacity=0 returns original unchanged, visualizeMask outputs cyan overlay,
    # Managed Sky Library list/get/delete, and skyseg_u2net registered in /api/models
    rec_zero = EditRecipe()
    rec_zero.skyReplace.enabled = True
    rec_zero.skyReplace.opacity = 0.0
    out_zero = SkyReplaceStage().run(img, rec_zero, PipelineContext(masks={"subject": subj}))
    assert float(np.max(np.abs(out_zero - img))) < 1e-5

    rec_vis = EditRecipe()
    rec_vis.skyReplace.enabled = True
    rec_vis.skyReplace.visualizeMask = True
    out_vis = SkyReplaceStage().run(img, rec_vis, PipelineContext(masks={"subject": subj}))
    assert float(out_vis[10, 10, 2]) > float(out_vis[10, 10, 0]) + 0.25

    skies_list = client.get("/api/develop/skies").json()["skies"]
    assert len(skies_list) == 1
    sky_fn = skies_list[0]["filename"]
    assert client.get(f"/api/develop/skies/{sky_fn}").status_code == 200
    assert client.delete(f"/api/develop/skies/{sky_fn}").status_code == 200
    assert len(client.get("/api/develop/skies").json()["skies"]) == 0

    models_ids = {m["id"] for m in client.get("/api/models").json()["models"]}
    assert "skyseg_u2net" in models_ids


def test_phase22d_magic_eraser_and_lama_registry(tmp_path: Path) -> None:
    from app.core.recipe import HealSpot
    from app.pipeline.spot_heal import SpotHealStage

    # Clean blue-gray studio wall with a bright red distracting sign in the middle
    img = np.full((128, 128, 3), [0.28, 0.34, 0.42], dtype=np.float32)
    img[52:76, 52:76] = [0.95, 0.12, 0.12]

    rec = EditRecipe()
    rec.healSpots = [
        HealSpot(
            id="erase_1",
            mode="erase",
            points=[[0.45, 0.50], [0.55, 0.50]],
            radius=0.14,
            feather=0.2,
            opacity=1.0,
        )
    ]
    out = SpotHealStage().run(img, rec, PipelineContext())
    # Bright red sign center should be erased to match surrounding blue-gray wall
    assert float(out[64, 64, 0]) < 0.45
    assert float(out[64, 64, 2]) > float(out[64, 64, 0])

    # Verify lama_inpaint is registered in /api/models
    app = create_app(data_dir=tmp_path / "app_data_lama")
    client = TestClient(app)
    model_ids = {m["id"] for m in client.get("/api/models").json()["models"]}
    assert "lama_inpaint" in model_ids


def test_phase23_24_tether_client_gallery_and_parallel_export(tmp_path: Path) -> None:
    import time as _time

    app = create_app(data_dir=tmp_path / "app_data_p23")
    client = TestClient(app)

    # Import 3 sample portraits
    paths = []
    for i in range(3):
        p = _create_sample_portrait(tmp_path / f"p23_{i}.jpg")
        paths.append(str(p))
    imp = client.post("/api/catalog/import", json={"paths": paths})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 3
    vc_ids = [it["id"] for it in items]

    # 1. Client Proofing Web Gallery (PIN + HTML + Items + Feedback Sync)
    gal_res = client.post(
        "/api/galleries",
        json={
            "title": "Wedding Proofing",
            "itemIds": vc_ids[:2],
            "pin": "4321",
            "watermarkText": "PROOF",
        },
    )
    assert gal_res.status_code == 200
    gal = gal_res.json()
    token = gal["token"]

    html_res = client.get(f"/gallery/{token}")
    assert html_res.status_code == 200 and "Wedding Proofing" in html_res.text

    # Wrong PIN rejected with 403
    assert client.get(f"/api/galleries/{token}/items?pin=0000").status_code == 403
    # Correct PIN returns items + image
    ok_items = client.get(f"/api/galleries/{token}/items?pin=4321")
    assert ok_items.status_code == 200 and len(ok_items.json()["items"]) == 2
    assert client.get(f"/api/galleries/{token}/image/{vc_ids[0]}?pin=4321").status_code == 200

    # Client feedback syncs pickFlag, rating & clientNote directly into SQLite catalog
    fb = client.post(
        f"/api/galleries/{token}/feedback?pin=4321",
        json={"itemId": vc_ids[0], "pickFlag": "pick", "rating": 5, "clientNote": "Smooth dress please"},
    )
    assert fb.status_code == 200
    refreshed = {it["id"]: it for it in client.get("/api/catalog/items").json()["items"]}
    assert refreshed[vc_ids[0]]["pickFlag"] == "pick"
    assert refreshed[vc_ids[0]]["rating"] == 5
    assert refreshed[vc_ids[0]]["clientNote"] == "Smooth dress please"

    # 2. Live Tether Watched Folder Auto-Import
    tether_dir = tmp_path / "tether_drop"
    tether_dir.mkdir()
    st = client.post(
        "/api/tether/start",
        json={"folder": str(tether_dir), "presetId": "tone_wedding_airy_ivory", "autoJump": True},
    )
    assert st.status_code == 200 and st.json()["active"] is True
    _create_sample_portrait(tether_dir / "tether_shot_001.jpg")
    # Wait briefly for watcher loop (0.6s poll + 0.2s settle)
    for _ in range(12):
        _time.sleep(0.25)
        if client.get("/api/tether/status").json()["importedCount"] >= 1:
            break
    assert client.get("/api/tether/status").json()["importedCount"] >= 1
    assert client.post("/api/tether/stop").json()["active"] is False

    # 3. Phase 24: Parallel Multi-Core Batch Export (concurrency=3)
    out_dir = tmp_path / "parallel_out"
    exp = client.post(
        "/api/export/batch",
        json={
            "itemIds": vc_ids,
            "settings": {
                "outputDir": str(out_dir),
                "format": "jpeg",
                "quality": 85,
                "concurrency": 3,
                "filenameTemplate": "par_{seq}",
            },
        },
    )
    assert exp.status_code == 200
    job_id = exp.json()["jobId"]
    for _ in range(40):
        js = client.get(f"/api/export/jobs/{job_id}").json()
        if js["status"].startswith("completed"):
            break
        _time.sleep(0.1)
    assert js["status"] == "completed"
    assert len(js["outputs"]) == 3
    assert all(Path(p).exists() for p in js["outputs"])

    # 4. Regression: BackdropReplaceStage in sRGB (is_linear_raw=False) preserves bright studio white (> 0.90)
    from app.pipeline.backdrop_replace import BackdropReplaceStage

    s_img = np.full((64, 64, 3), 0.4, dtype=np.float32)
    s_subj = np.zeros((64, 64), dtype=np.float32)
    s_subj[16:48, 16:48] = 1.0
    s_rec = EditRecipe()
    s_rec.backdropReplace.enabled = True
    s_rec.backdropReplace.mode = "solid"
    s_rec.backdropReplace.colorPrimary = "#ffffff"
    s_rec.backdropReplace.edgeFeather = 0.0
    s_out = BackdropReplaceStage().run(
        s_img,
        s_rec,
        PipelineContext(masks={"subject": s_subj}, metadata={"is_linear_raw": False}),
    )
    assert float(s_out[4, 4].mean()) > 0.95


def test_phase25_ai_batch_exposure_wb_and_skin_match(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "app_data_p25")
    client = TestClient(app)

    # Create 1 well-exposed warm Anchor portrait (neutral warm backdrop + natural skin patch)
    anchor_arr = np.full((192, 192, 3), [145, 138, 128], dtype=np.uint8)
    anchor_arr[40:152, 52:140] = [212, 166, 138]  # warm natural skin
    anchor_path = tmp_path / "anchor_hero.jpg"
    Image.fromarray(anchor_arr).save(anchor_path, quality=95)

    # Create 1 dark & cool Target portrait (~-1.5 EV darker and blue-shifted)
    target_arr = np.full((192, 192, 3), [68, 76, 98], dtype=np.uint8)
    target_arr[40:152, 52:140] = [115, 92, 82]  # darker cooler skin
    target_path = tmp_path / "target_dark_cool.jpg"
    Image.fromarray(target_arr).save(target_path, quality=95)

    imp = client.post("/api/catalog/import", json={"paths": [str(anchor_path), str(target_path)]})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 2

    by_name = {it["fileName"]: it for it in items}
    anchor_id = by_name["anchor_hero.jpg"]["id"]
    target_id = by_name["target_dark_cool.jpg"]["id"]

    # Give Anchor a subtle creative contrast look to verify copyCreativeLook works
    anchor_rec = EditRecipe()
    anchor_rec.basic.contrast = 14.0
    anchor_rec.basic.vibrance = 12.0
    assert client.put(f"/api/catalog/items/{anchor_id}/recipe", json=anchor_rec.model_dump()).status_code == 200

    res = client.post(
        "/api/catalog/ai-batch-match",
        json={
            "anchorId": anchor_id,
            "targetIds": [target_id],
            "copyCreativeLook": True,
            "matchExposure": True,
            "matchWhiteBalance": True,
            "matchSkinTone": True,
            "strength": 1.0,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["matched"] == 1
    assert len(body["summary"]) == 1
    row = body["summary"][0]
    assert row["id"] == target_id
    assert row["deltaExposure"] > 0.4
    assert row["deltaTemp"] > 5.0
    assert row["skinMatched"] is True

    # Verify saved non-destructive EditRecipe in SQLite catalog
    updated_items = {it["id"]: it for it in client.get("/api/catalog/items").json()["items"]}
    t_rec = updated_items[target_id]["recipe"]
    assert t_rec["basic"]["exposure"] > 0.4
    assert t_rec["basic"]["temperature"] > 5.0
    assert t_rec["basic"]["contrast"] == 14.0
    assert t_rec["basic"]["vibrance"] == 12.0


def test_phase26_print_contact_sheet_frames_and_ig_carousel(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "app_data_p26")
    client = TestClient(app)

    # Create 4 distinct synthetic photos (including a wide panoramic photo for IG carousel)
    colors = [
        [210, 140, 110],
        [110, 165, 210],
        [140, 195, 130],
        [195, 150, 200],
    ]
    paths = []
    for idx, col in enumerate(colors):
        arr = np.full((240, 420, 3), col, dtype=np.uint8)
        arr[40:200, 120:300] = [min(255, col[0] + 25), max(0, col[1] - 20), col[2]]
        p = tmp_path / f"shoot_{idx + 1:02d}.jpg"
        Image.fromarray(arr).save(p, quality=92)
        paths.append(str(p))

    assert client.post("/api/catalog/import", json={"paths": paths}).status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 4
    item_ids = [it["id"] for it in items]

    # 1. Verify live preview endpoint for all 3 modes returns valid JPEG bytes
    for mode_name in ("contact_sheet", "frame", "carousel"):
        pv = client.post("/api/print/preview", json={"mode": mode_name, "itemIds": item_ids})
        assert pv.status_code == 200
        assert pv.headers["content-type"].startswith("image/jpeg")
        assert pv.content[:2] == b"\xff\xd8"

    # 2. Export Multi-Page Contact Sheet PDF (2x2 grid)
    out_cs = tmp_path / "out_contact_sheet"
    res_cs = client.post(
        "/api/print/export",
        json={
            "mode": "contact_sheet",
            "itemIds": item_ids,
            "outputDir": str(out_cs),
            "outputName": "Wedding_Sheet",
            "rows": 2,
            "cols": 2,
            "dpi": 150,
            "contactFormat": "pdf",
        },
    )
    assert res_cs.status_code == 200
    cs_body = res_cs.json()
    assert cs_body["count"] == 1
    pdf_file = Path(cs_body["files"][0])
    assert pdf_file.exists() and pdf_file.suffix.lower() == ".pdf"
    assert pdf_file.read_bytes().startswith(b"%PDF")

    # 3. Export Batch 35mm Film Strip Frames (4 photos)
    out_fr = tmp_path / "out_frames"
    res_fr = client.post(
        "/api/print/export",
        json={
            "mode": "frame",
            "itemIds": item_ids,
            "outputDir": str(out_fr),
            "frameStyle": "film_35mm",
            "caption": "AMEZI STUDIO",
            "frameFormat": "jpeg",
        },
    )
    assert res_fr.status_code == 200
    fr_body = res_fr.json()
    assert fr_body["count"] == 4
    first_framed = Image.open(fr_body["files"][0])
    assert first_framed.width > 420 and first_framed.height > 240

    # 4. Export Instagram Seamless Carousel (3 slides at exact 4:5 -> 1080x1350)
    out_ig = tmp_path / "out_ig_carousel"
    res_ig = client.post(
        "/api/print/export",
        json={
            "mode": "carousel",
            "itemIds": item_ids,
            "outputDir": str(out_ig),
            "outputName": "IG_Drop",
            "slideCount": 3,
            "slideAspect": "4:5",
            "carouselLayout": "panoramic_split",
            "carouselFormat": "jpeg",
        },
    )
    assert res_ig.status_code == 200
    ig_body = res_ig.json()
    assert ig_body["count"] == 3
    for slide_path in ig_body["files"]:
        im = Image.open(slide_path)
        assert im.size == (1080, 1350)


def test_phase27_performance_cache_batch_keywords_and_parallel_ai(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "app_data_p27")
    client = TestClient(app)

    # Clear global RAM LRU cache first for deterministic assertions
    client.post("/api/system/cache/clear", json={"clearDisk": False})

    # Import 4 distinct photos
    paths = []
    for idx in range(4):
        arr = np.full((160, 160, 3), [70 + idx * 35, 95 + idx * 25, 135 - idx * 15], dtype=np.uint8)
        arr[40:120, 40:120] = [190, 145, 120]
        p = tmp_path / f"perf_{idx + 1:02d}.jpg"
        Image.fromarray(arr).save(p, quality=92)
        paths.append(str(p))

    assert client.post("/api/catalog/import", json={"paths": paths}).status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 4

    # 1. Verify batched keyword query returns accurate per-asset keywords
    for idx, it in enumerate(items):
        assert client.post(f"/api/catalog/assets/{it['assetId']}/keywords", json={"keyword": f"tag_{idx}"}).status_code == 200
    refreshed = {it["assetId"]: it for it in client.get("/api/catalog/items").json()["items"]}
    for idx, it in enumerate(items):
        assert f"tag_{idx}" in refreshed[it["assetId"]]["keywords"]

    # 2. Verify HTTP Cache-Control headers & RAM LRU cache hit on repeated /proxy16
    vc0 = items[0]["id"]
    th = client.get(f"/api/media/{vc0}/thumb")
    assert th.status_code == 200
    assert "max-age=3600" in th.headers.get("cache-control", "")

    p1 = client.get(f"/api/media/{vc0}/proxy16?maxEdge=512")
    assert p1.status_code == 200
    assert "max-age=3600" in p1.headers.get("cache-control", "")

    p2 = client.get(f"/api/media/{vc0}/proxy16?maxEdge=512")
    assert p2.status_code == 200
    assert p2.content == p1.content

    stats = client.get("/api/system/cache").json()
    assert stats["ramItems"] >= 1
    assert stats["ramHits"] >= 1
    assert stats["hitRatePct"] > 0.0

    cleared = client.post("/api/system/cache/clear", json={"clearDisk": False}).json()
    assert cleared["ramItems"] == 0
    assert cleared["clearedRamItems"] >= 1

    # 3. Verify parallel AI Smart Cull & AI Batch Match across 4 photos
    cull_res = client.post("/api/catalog/ai-cull", json={})
    assert cull_res.status_code == 200
    assert cull_res.json()["analyzed"] == 4

    match_res = client.post(
        "/api/catalog/ai-batch-match",
        json={
            "anchorId": items[0]["id"],
            "targetIds": [it["id"] for it in items[1:]],
            "copyCreativeLook": True,
            "matchExposure": True,
            "matchWhiteBalance": True,
            "matchSkinTone": True,
            "strength": 0.9,
        },
    )
    assert match_res.status_code == 200
    assert match_res.json()["matched"] == 3


def test_phase28_nvidia_gpu_config_provider_priority_and_api(tmp_path: Path) -> None:
    from app.core.gpu_runtime import GpuConfig, build_ort_providers, format_accelerator_label

    all_provs = [
        "TensorrtExecutionProvider",
        "CUDAExecutionProvider",
        "DmlExecutionProvider",
        "CPUExecutionProvider",
    ]
    trt_cache = tmp_path / "trt_cache"

    # 1. Auto prefers TensorRT FP16 -> CUDA -> DirectML -> CPU with engine cache & VRAM cap
    cfg_auto = GpuConfig(preference="auto", deviceId=1, tensorrtFp16=True, vramLimitGb=8.0)
    chain_auto = build_ort_providers(cfg_auto, all_provs, trt_cache_dir=trt_cache)
    names_auto = [p[0] if isinstance(p, tuple) else p for p in chain_auto]
    assert names_auto == all_provs
    assert chain_auto[0][1]["trt_fp16_enable"] is True
    assert chain_auto[0][1]["trt_engine_cache_enable"] is True
    assert chain_auto[0][1]["device_id"] == 1
    assert chain_auto[1][1]["gpu_mem_limit"] == int(8.0 * (1024 ** 3))
    assert format_accelerator_label(chain_auto, cfg_auto) == "NVIDIA TensorRT FP16"

    # 2. Explicit CUDA mode skips TensorRT and puts CUDA first
    cfg_cuda = GpuConfig(preference="cuda", deviceId=0, vramLimitGb=6.0)
    chain_cuda = build_ort_providers(cfg_cuda, all_provs)
    names_cuda = [p[0] if isinstance(p, tuple) else p for p in chain_cuda]
    assert names_cuda[0] == "CUDAExecutionProvider"
    assert "TensorrtExecutionProvider" not in names_cuda
    assert format_accelerator_label(chain_cuda, cfg_cuda) == "NVIDIA CUDA GPU"

    # 3. CPU Safe Mode forces CPUExecutionProvider only
    cfg_cpu = GpuConfig(preference="cpu")
    chain_cpu = build_ort_providers(cfg_cpu, all_provs)
    assert chain_cpu == ["CPUExecutionProvider"]
    assert format_accelerator_label(chain_cpu, cfg_cpu) == "CPU"

    # 4. API endpoints GET /api/system/gpu & POST /api/system/gpu/config persist across reload
    data_dir = tmp_path / "app_data_p28"
    app = create_app(data_dir=data_dir)
    client = TestClient(app)

    g0 = client.get("/api/system/gpu")
    assert g0.status_code == 200
    assert g0.json()["config"]["preference"] == "auto"

    g1 = client.post(
        "/api/system/gpu/config",
        json={"preference": "cpu", "vramLimitGb": 8, "tensorrtFp16": False},
    )
    assert g1.status_code == 200
    body1 = g1.json()
    assert body1["config"]["preference"] == "cpu"
    assert body1["config"]["vramLimitGb"] == 8.0
    assert body1["config"]["tensorrtFp16"] is False
    assert body1["accelerator"] == "CPU"

    # Verify config persisted on disk across new app instance
    app2 = create_app(data_dir=data_dir)
    client2 = TestClient(app2)
    g2 = client2.get("/api/system/gpu").json()
    assert g2["config"]["preference"] == "cpu"
    assert g2["accelerator"] == "CPU"


def test_phase29_local_fs_browser_copy_date_import_and_folder_sync(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "app_data_p29")
    client = TestClient(app)

    # 1. Verify /api/fs/roots returns real local drives & quick access
    roots = client.get("/api/fs/roots")
    assert roots.status_code == 200
    assert len(roots.json()["drives"]) >= 1

    # Create a mock SD Card / source folder with 2 photos + a nested subfolder
    src_root = tmp_path / "SD_CARD_DCIM"
    sub_dir = src_root / "100CANON"
    sub_dir.mkdir(parents=True)
    p1 = src_root / "IMG_0001.jpg"
    p2 = sub_dir / "IMG_0002.jpg"
    Image.fromarray(np.full((120, 160, 3), [180, 120, 90], dtype=np.uint8)).save(p1, quality=90)
    Image.fromarray(np.full((120, 160, 3), [90, 140, 190], dtype=np.uint8)).save(p2, quality=90)

    # 2. Verify /api/fs/dirs & /api/fs/scan (recursive vs non-recursive) & /api/fs/thumb
    dirs_res = client.get("/api/fs/dirs", params={"path": str(src_root)})
    assert dirs_res.status_code == 200
    assert any(d["name"] == "100CANON" and d["photoCount"] == 1 for d in dirs_res.json()["dirs"])

    scan_flat = client.get("/api/fs/scan", params={"path": str(src_root), "includeSubfolders": "false"}).json()
    assert scan_flat["total"] == 1
    assert scan_flat["files"][0]["alreadyImported"] is False

    scan_rec = client.get("/api/fs/scan", params={"path": str(src_root), "includeSubfolders": "true"}).json()
    assert scan_rec["total"] == 2

    th = client.get("/api/fs/thumb", params={"path": str(p1)})
    assert th.status_code == 200
    assert th.content[:2] == b"\xff\xd8"

    # 3. Import in COPY mode with By-Date (YYYY/YYYY-MM-DD) subfolder + Custom Rename ({custom}_{seq})
    dest_root = tmp_path / "Studio_Library"
    imp = client.post(
        "/api/catalog/import/async",
        json={
            "paths": [str(p1), str(p2)],
            "skipDuplicates": True,
            "importMode": "copy",
            "destinationDir": str(dest_root),
            "organizeBy": "date_ymd",
            "renameMode": "custom",
            "renameTemplate": "{custom}_{seq}",
            "customName": "Wedding",
        },
    )
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 2
    file_names = sorted(it["fileName"] for it in items)
    assert file_names == ["Wedding_001.jpg", "Wedding_002.jpg"]
    # Verify files were organized into YYYY/YYYY-MM-DD inside dest_root
    copied_path = Path(items[0]["filePath"])
    assert copied_path.exists()
    assert str(dest_root).lower() in str(copied_path).lower()

    # 4. Drop a new photo into the copied folder and run Lightroom-style Synchronize Folder
    copied_folder = copied_path.parent
    p3 = copied_folder / "Wedding_003_extra.jpg"
    Image.fromarray(np.full((120, 160, 3), [130, 180, 110], dtype=np.uint8)).save(p3, quality=90)

    sync_res = client.post(
        "/api/catalog/folders/sync",
        json={"folderPath": str(copied_folder), "includeSubfolders": False, "removeMissing": False},
    )
    assert sync_res.status_code == 200
    assert sync_res.json()["added"] == 1
    assert len(client.get("/api/catalog/items").json()["items"]) == 3


def test_phase30_lightroom_2027_creative_glow_styles() -> None:
    from app.pipeline.color_tone import ColorToneStage

    # Synthetic night scene with a bright pinpoint light in the exact center
    img = np.full((128, 128, 3), 0.08, dtype=np.float32)
    img[58:70, 58:70] = 1.0
    stage = ColorToneStage()

    # 1. All 5 styles run cleanly and brighten halo around the center light
    for style in ("bloom", "diffusion", "gentle_aura", "cinematic_glow", "directional"):
        rec = EditRecipe()
        rec.effects.glowStyle = style
        rec.effects.glowAmount = 80.0
        rec.effects.glowRadius = 70.0
        rec.effects.glowThreshold = 55.0
        out = stage.run(img, rec, PipelineContext(metadata={"is_linear_raw": False}))
        assert out.shape == img.shape
        # Pixel just outside the bright square becomes noticeably brighter
        assert float(out[64, 76].mean()) > float(img[64, 76].mean()) + 0.02

    # 2. Warm gold tint (glowHue=30, glowSat=85) makes halo distinctly warmer (R > B)
    rec_warm = EditRecipe()
    rec_warm.effects.glowStyle = "bloom"
    rec_warm.effects.glowAmount = 85.0
    rec_warm.effects.glowRadius = 65.0
    rec_warm.effects.glowThreshold = 55.0
    rec_warm.effects.glowHue = 30.0
    rec_warm.effects.glowSat = 85.0
    out_warm = stage.run(img, rec_warm, PipelineContext(metadata={"is_linear_raw": False}))
    assert float(out_warm[64, 76, 0]) > float(out_warm[64, 76, 2]) + 0.04

    # 3. Directional Streak at 0 degrees spreads light farther horizontally than vertically
    rec_dir = EditRecipe()
    rec_dir.effects.glowStyle = "directional"
    rec_dir.effects.glowAmount = 90.0
    rec_dir.effects.glowRadius = 85.0
    rec_dir.effects.glowThreshold = 60.0
    rec_dir.effects.glowDirection = 0.0
    out_dir = stage.run(img, rec_dir, PipelineContext(metadata={"is_linear_raw": False}))
    horiz_glow = float(out_dir[64, 82].mean())
    vert_glow = float(out_dir[82, 64].mean())
    assert horiz_glow > vert_glow + 0.02


def test_phase31_fast_jpeg_proxy_and_instant_image_loading(tmp_path: Path) -> None:
    app = create_app(data_dir=tmp_path / "app_data_p31")
    client = TestClient(app)

    # Create a large synthetic 1600x1200 image
    arr = np.zeros((1200, 1600, 3), dtype=np.uint8)
    arr[:, :, 0] = 140
    arr[:, :, 1] = 110
    arr[:, :, 2] = 95
    arr[200:1000, 400:1200] = [210, 170, 145]
    src = tmp_path / "fast_load_sample.jpg"
    Image.fromarray(arr).save(src, quality=95)

    imp = client.post("/api/catalog/import", json={"paths": [str(src)]})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 1
    it = items[0]

    # 1. Verify compact _proxy8.jpg (< 500 KB) was generated instead of bloated 16-bit PNG
    proxy_path = Path(it["proxyPath"])
    assert proxy_path.exists()
    assert proxy_path.suffix.lower() == ".jpg"
    assert proxy_path.stat().st_size < 500 * 1024

    # 2. Verify /api/media/{vc_id}/proxy serves fast JPEG with Cache-Control
    pr = client.get(f"/api/media/{it['id']}/proxy")
    assert pr.status_code == 200
    assert pr.headers["content-type"].startswith("image/jpeg")
    assert "max-age=3600" in pr.headers.get("cache-control", "")
    assert pr.content[:2] == b"\xff\xd8"

    # 3. Verify /api/media/{vc_id}/proxy16 still serves 16-bit float16 RGBA cleanly
    p16 = client.get(f"/api/media/{it['id']}/proxy16?maxEdge=512")
    assert p16.status_code == 200
    assert int(p16.headers["X-Image-Width"]) == 512
    assert p16.headers["X-Bit-Depth"] == "16"


def test_phase32_system_settings_backup_and_diagnostics(tmp_path: Path) -> None:
    data_dir = tmp_path / "app_data_p32"
    app = create_app(data_dir=data_dir)
    client = TestClient(app)

    # 1. GET default settings & paths
    res0 = client.get("/api/system/settings")
    assert res0.status_code == 200
    body0 = res0.json()
    assert body0["settings"]["language"] == "th"
    assert body0["settings"]["rawPreviewMaxEdge"] == 2048
    assert body0["settings"]["autoRawCaptureSharpening"] is True
    assert "catalogPath" in body0["paths"]

    # 2. PUT updated settings and verify persistence across a fresh app instance
    res1 = client.put(
        "/api/system/settings",
        json={
            "studioName": "BKK Editorial Studio",
            "accentColor": "#10b981",
            "rawPreviewMaxEdge": 2048,
            "defaultExportQuality": 96,
        },
    )
    assert res1.status_code == 200
    assert res1.json()["settings"]["studioName"] == "BKK Editorial Studio"

    app2 = create_app(data_dir=data_dir)
    client2 = TestClient(app2)
    persisted = client2.get("/api/system/settings").json()["settings"]
    assert persisted["studioName"] == "BKK Editorial Studio"
    assert persisted["accentColor"] == "#10b981"
    assert persisted["rawPreviewMaxEdge"] == 2048
    assert persisted["defaultExportQuality"] == 96

    # 3. 1-Click WAL-Safe SQLite Catalog Backup
    bk = client2.post("/api/system/catalog/backup")
    assert bk.status_code == 200
    bk_path = Path(bk.json()["backupPath"])
    assert bk_path.exists()
    assert bk_path.stat().st_size > 1024

    # 4. System Diagnostics & Reset
    dg = client2.get("/api/system/diagnostics")
    assert dg.status_code == 200
    assert dg.json()["cpuCores"] >= 1
    assert "pythonVersion" in dg.json()

    rst = client2.post("/api/system/settings/reset")
    assert rst.status_code == 200
    assert rst.json()["settings"]["studioName"] == "AMEZI Lumina Studio"
    assert rst.json()["settings"]["rawPreviewMaxEdge"] == 2048


def test_phase33_capture_one_brightness_and_4zone_hdr() -> None:
    from app.pipeline.color_tone import ColorToneStage

    stage = ColorToneStage()
    # 5-patch synthetic tonal step wedge: pure black (0.0), shadow (0.12), midtone (0.40), highlight (0.85), pure white (1.0)
    img = np.zeros((32, 160, 3), dtype=np.float32)
    img[:, 0:32] = 0.0
    img[:, 32:64] = 0.12
    img[:, 64:96] = 0.40
    img[:, 96:128] = 0.85
    img[:, 128:160] = 1.0

    # 1. Capture One Brightness +60 lifts midtone strongly while strictly pinning pure black (0.0) & pure white (1.0)
    rec_bri = EditRecipe()
    rec_bri.basic.brightness = 60.0
    out_bri = stage.run(img, rec_bri, PipelineContext(metadata={"is_linear_raw": False}))
    assert float(out_bri[16, 16].mean()) < 1e-4  # pure black stays 0.0
    assert float(out_bri[16, 144].mean()) > 0.999  # pure white stays 1.0
    assert float(out_bri[16, 80].mean()) > 0.50  # midtone 0.40 lifts cleanly

    # 2. Capture One Shadows +80 opens shadow (0.12) while keeping pure black (0.0) anchored (no milky wash-out)
    rec_sh = EditRecipe()
    rec_sh.basic.shadows = 80.0
    out_sh = stage.run(img, rec_sh, PipelineContext(metadata={"is_linear_raw": False}))
    assert float(out_sh[16, 16].mean()) < 1e-4
    assert float(out_sh[16, 48].mean()) > 0.16

    # 3. Capture One Whites +60 boosts upper highlights (0.85) markedly more than midtones (0.40)
    rec_wh = EditRecipe()
    rec_wh.basic.whites = 60.0
    out_wh = stage.run(img, rec_wh, PipelineContext(metadata={"is_linear_raw": False}))
    delta_hi = float(out_wh[16, 112].mean()) - 0.85
    delta_mid = float(out_wh[16, 80].mean()) - 0.40
    assert delta_hi > delta_mid + 0.02


def test_face_adaptive_body_skin_extension() -> None:
    from app.pipeline.face_parse import _extend_body_skin_mask

    h, w = 128, 128
    # Cyan/grey studio backdrop
    img = np.full((h, w, 3), [0.35, 0.55, 0.65], dtype=np.float32)
    subject = np.zeros((h, w), dtype=np.float32)
    face_skin = np.zeros((h, w), dtype=np.float32)
    non_skin_excl = np.zeros((h, w), dtype=np.float32)

    skin_rgb = np.array([0.82, 0.63, 0.54], dtype=np.float32)
    shirt_rgb = np.array([0.94, 0.94, 0.95], dtype=np.float32)
    jeans_rgb = np.array([0.22, 0.30, 0.56], dtype=np.float32)

    # Subject silhouette
    subject[16:116, 24:104] = 1.0
    # Face region (known by BiSeNet)
    img[18:46, 48:80] = skin_rgb
    face_skin[18:46, 48:80] = 1.0
    # White shirt torso
    img[48:90, 44:84] = shirt_rgb
    # Exposed left & right arms (NOT labeled by BiSeNet face_skin)
    img[50:86, 26:42] = skin_rgb * 0.96
    img[50:86, 86:102] = skin_rgb * 0.96
    # Blue jeans at bottom
    img[90:114, 42:86] = jeans_rgb

    merged = _extend_body_skin_mask(img, face_skin, subject, non_skin_excl)
    # Face stays 1.0
    assert float(merged[32, 64]) > 0.95
    # Exposed arms are seamlessly extended into skin mask
    assert float(merged[68, 34]) > 0.70
    assert float(merged[68, 94]) > 0.70
    # White shirt, blue jeans & backdrop remain excluded
    assert float(merged[68, 64]) < 0.05
    assert float(merged[102, 64]) < 0.05
    assert float(merged[8, 8]) < 0.05


def test_phase34_capture_one_sharpening_structure_and_halo_suppression() -> None:
    from app.pipeline.color_tone import ColorToneStage, apply_capture_one_sharpen

    # High-contrast vertical edge (dark warm skin -> bright studio edge) + flat noisy patch
    h, w = 96, 96
    img = np.full((h, w, 3), [0.22, 0.20, 0.18], dtype=np.float32)
    img[:, 48:] = [0.82, 0.78, 0.72]

    # 1. Halo suppression=90 clamps peak overshoot significantly vs halo_suppression=0
    sharp_no_halo = apply_capture_one_sharpen(img, amount=95.0, radius=1.2, threshold=0.0, halo_suppression=0.0)
    sharp_halo_sup = apply_capture_one_sharpen(img, amount=95.0, radius=1.2, threshold=0.0, halo_suppression=90.0)
    peak_no_halo = float(sharp_no_halo[48, 48].mean()) - 0.7733
    peak_sup = float(sharp_halo_sup[48, 48].mean()) - 0.7733
    assert peak_no_halo > peak_sup + 0.03
    # Still genuinely sharpened
    assert peak_sup > 0.02

    # 2. Threshold=70 suppresses tiny 1% flat-area noise while sharpening real edge
    rng = np.random.default_rng(42)
    noisy = np.full((64, 64, 3), 0.50, dtype=np.float32) + rng.normal(0.0, 0.008, (64, 64, 3)).astype(np.float32)
    noisy = np.clip(noisy, 0.0, 1.0)
    out_t0 = apply_capture_one_sharpen(noisy, amount=80.0, radius=1.0, threshold=0.0, halo_suppression=35.0)
    out_t70 = apply_capture_one_sharpen(noisy, amount=80.0, radius=1.0, threshold=70.0, halo_suppression=35.0)
    assert float(out_t70.std()) < float(out_t0.std()) * 0.85

    # 3. Structure boosts micro-contrast in ColorToneStage
    stage = ColorToneStage()
    rec_s = EditRecipe()
    rec_s.raw.profile = "neutral"
    rec_s.raw.profileAmount = 0.0
    rec_s.basic.structure = 65.0
    out_struct = stage.run(img, rec_s, PipelineContext(metadata={"is_linear_raw": False}))
    assert float(out_struct[48, 49].mean()) > float(img[48, 49].mean()) + 0.015

    # 4. Auto RAW Capture Sharpening applies subtle crispness when is_linear_raw=True & sharpening=0
    rec_zero = EditRecipe()
    rec_zero.raw.profile = "neutral"
    rec_zero.raw.profileAmount = 0.0
    out_auto_on = stage.run(
        img, rec_zero, PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": True})
    )
    out_auto_off = stage.run(
        img, rec_zero, PipelineContext(metadata={"is_linear_raw": True, "auto_raw_capture_sharpening": False})
    )
    assert float(out_auto_on[48, 48].mean()) > float(out_auto_off[48, 48].mean()) + 0.004


def test_phase36_export_same_folder_multi_recipe_mkdir_and_cancel(tmp_path: Path) -> None:
    src_dir = tmp_path / "shoot_orig"
    src_dir.mkdir()
    img_path = src_dir / "IMG_001.jpg"
    arr = np.full((64, 96, 3), 140, dtype=np.uint8)
    Image.fromarray(arr, mode="RGB").save(img_path, format="JPEG")

    app = create_app(data_dir=tmp_path / "data_p36")
    client = TestClient(app)

    # 1. POST /api/fs/mkdir creates a new folder cleanly
    mk = client.post("/api/fs/mkdir", json={"parent": str(tmp_path), "name": "Client Delivery 2026"})
    assert mk.status_code == 200
    created_dir = Path(mk.json()["path"])
    assert created_dir.exists() and created_dir.is_dir()

    # 2. Import photo and run Same Folder as Original export
    imp = client.post("/api/catalog/import", json={"paths": [str(img_path)]})
    assert imp.status_code == 200
    vc_id = imp.json()["items"][0]["id"]

    res_same = client.post(
        "/api/export/batch",
        json={
            "itemIds": [vc_id],
            "settings": {
                "outputDir": str(created_dir),
                "sameFolderAsOriginal": True,
                "subfolder": "SameDirExport",
                "format": "jpeg",
                "quality": 90,
                "filenameTemplate": "{orig}_same",
            },
        },
    )
    assert res_same.status_code == 200
    job_same = client.get(f"/api/export/jobs/{res_same.json()['jobId']}").json()
    assert job_same["status"] == "completed"
    assert len(job_same["outputs"]) == 1
    assert Path(job_same["outputs"][0]).parent == src_dir / "SameDirExport"

    # 3. Capture One Multi-Recipe export (2 recipes -> 2 files in separate recipe subfolders)
    res_multi = client.post(
        "/api/export/batch",
        json={
            "itemIds": [vc_id],
            "settings": {"outputDir": str(created_dir), "format": "jpeg", "quality": 92},
            "recipes": [
                {
                    "outputDir": str(created_dir),
                    "recipeLabel": "Client FullRes",
                    "format": "jpeg",
                    "quality": 95,
                    "filenameTemplate": "{orig}_full",
                },
                {
                    "outputDir": str(created_dir),
                    "recipeLabel": "Social Web",
                    "format": "webp",
                    "quality": 85,
                    "resizeMode": "long_edge",
                    "resizeLongEdge": 512,
                    "filenameTemplate": "{orig}_web",
                },
            ],
        },
    )
    assert res_multi.status_code == 200
    job_multi = client.get(f"/api/export/jobs/{res_multi.json()['jobId']}").json()
    assert job_multi["status"] == "completed"
    assert len(job_multi["outputs"]) == 2
    assert (created_dir / "Client FullRes" / "IMG_001_full.jpg").exists()
    assert (created_dir / "Social Web" / "IMG_001_web.webp").exists()

    # 4. Cancel endpoint returns 200 on existing job id & 404 on unknown
    assert client.post(f"/api/export/jobs/{res_multi.json()['jobId']}/cancel").status_code == 200
    assert client.post("/api/export/jobs/nonexistent-id/cancel").status_code == 404

    # 5. Edited WYSIWYG Export Preview endpoint renders JPEG matching saved recipe
    prev_res = client.get(f"/api/export/preview/{vc_id}?maxEdge=640")
    assert prev_res.status_code == 200
    assert prev_res.headers["content-type"] == "image/jpeg"
    assert len(prev_res.content) > 500


def test_phase37_film_grain_styles_and_color_chroma() -> None:
    from app.pipeline.color_tone import ColorToneStage

    stage = ColorToneStage()
    # Neutral mid-grey image to isolate grain variance & RGB dye-cloud chroma cleanly
    img = np.full((96, 96, 3), 0.45, dtype=np.float32)

    stds: dict[str, float] = {}
    for style in ("fine", "silver_rich", "soft", "cubic", "harsh", "color_negative"):
        rec = EditRecipe()
        rec.raw.profile = "neutral"
        rec.raw.profileAmount = 0.0
        rec.effects.grainStyle = style
        rec.effects.grainAmount = 70.0
        rec.effects.grainSize = 35.0
        rec.effects.grainRoughness = 50.0
        rec.effects.grainColor = 65.0 if style == "color_negative" else 0.0
        out = stage.run(img, rec, PipelineContext(metadata={"is_linear_raw": False}))
        assert float(out.min()) >= 0.0 and float(out.max()) <= 1.0
        stds[style] = float(out.std())
        if style == "color_negative":
            # Color Negative with grainColor=65 produces genuine RGB dye-cloud chroma variance
            assert float((out[..., 0] - out[..., 2]).std()) > 0.015
        else:
            # Monochrome styles with grainColor=0 stay strictly neutral across R/G/B
            assert float((out[..., 0] - out[..., 2]).std()) < 1e-5

    # Harsh Pushed grain is distinctly punchier than Soft editorial grain
    assert stds["harsh"] > stds["soft"] * 1.25


def test_body_reshape_zero_ghost_and_straight_background() -> None:
    from app.pipeline.body_reshape import BodyReshapeStage

    h, w = 160, 160
    # Dark grey background with a crisp straight vertical white railing at x=125..128
    img = np.full((h, w, 3), 0.20, dtype=np.float32)
    img[:, 125:129] = 0.85
    # Bright white subject shirt in center x=48..112
    subj = np.zeros((h, w), dtype=np.float32)
    subj[20:150, 48:112] = 1.0
    img[20:150, 48:112] = 0.96

    rec = EditRecipe()
    rec.bodyReshape.enabled = True
    rec.bodyReshape.slimWaist = 0.45
    rec.bodyReshape.slimArms = 0.30
    rec.bodyReshape.protectBackground = True

    ctx = PipelineContext(masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out = BodyReshapeStage().run(img, rec, ctx)

    # 1. Straight vertical railing at x=125..128 stays 100% untouched & straight
    assert float(np.abs(out[:, 125:129] - 0.85).max()) < 0.02
    # 2. Newly revealed strip just inside old edge (x=110, y=90) is filled with dark background (~0.20),
    #    NOT a white shirt ghost/fold artifact!
    assert float(out[90, 110].mean()) < 0.35


def test_phase38_ai_sharpness_zero_soften_and_hd_proxy16(tmp_path: Path) -> None:
    from app.pipeline.face_reshape import FaceReshapeStage

    # 1. Proxy16 accepts 3200px HD zoom & render-ai accepts 2048px without 422
    src = tmp_path / "crisp_portrait.jpg"
    arr = np.full((120, 160, 3), 130, dtype=np.uint8)
    arr[30:90, 50:110] = [210, 175, 155]
    Image.fromarray(arr, mode="RGB").save(src, format="JPEG", quality=95)

    app = create_app(data_dir=tmp_path / "data_p38")
    client = TestClient(app)
    imp = client.post("/api/catalog/import", json={"paths": [str(src)]})
    assert imp.status_code == 200
    vc_id = imp.json()["items"][0]["id"]

    res_hd = client.get(f"/api/media/{vc_id}/proxy16?maxEdge=3200")
    assert res_hd.status_code == 200

    rec = EditRecipe()
    rec.retouch.enabled = True
    res_ai = client.post(
        f"/api/develop/{vc_id}/render-ai",
        json={"recipe": rec.model_dump(), "includeColor": False, "maxEdge": 2048, "outputFormat": "jpeg"},
    )
    assert res_ai.status_code == 200
    assert res_ai.headers["content-type"] == "image/jpeg"

    # 2. Zero-Soften Warp: FaceReshapeStage preserves untouched corner texture bit-exact (0.000 error)
    rng = np.random.default_rng(7)
    tex_img = rng.uniform(0.2, 0.8, size=(128, 128, 3)).astype(np.float32)
    skin = np.zeros((128, 128), dtype=np.float32)
    skin[44:84, 48:80] = 1.0
    rec_fr = EditRecipe()
    rec_fr.faceReshape.enabled = True
    rec_fr.faceReshape.faceSlim = 0.35
    from app.models.registry import ModelRegistry

    out_fr = FaceReshapeStage(ModelRegistry(models_dir=tmp_path / "models_p38")).run(
        tex_img, rec_fr, PipelineContext(masks={"skin": skin})
    )
    # Far corner (0:16, 0:16) has zero displacement -> must be 100% bit-exact untouched!
    assert float(np.abs(out_fr[0:16, 0:16] - tex_img[0:16, 0:16]).max()) < 1e-6


def test_phase39_body_reshape_raw_excess_zero_halo_and_guided_alpha() -> None:
    from app.pipeline.body_reshape import BodyReshapeStage, apply_body_reshape_to_excess

    h, w = 160, 160
    # Dark background (0.20) + bright sunlit railing far right (x=132..140, excess=0.9)
    srgb_in = np.full((h, w, 3), 0.20, dtype=np.float32)
    excess_in = np.zeros((h, w, 3), dtype=np.float32)
    srgb_in[:, 132:140] = 1.0
    excess_in[:, 132:140] = 0.90

    # Sunlit white shirt subject in center x=48..112 with strong RAW highlight excess=1.5!
    subj = np.zeros((h, w), dtype=np.float32)
    subj[20:150, 48:112] = 1.0
    srgb_in[20:150, 48:112] = 1.0
    excess_in[20:150, 48:112] = 1.50

    rec = EditRecipe()
    rec.bodyReshape.enabled = True
    rec.bodyReshape.slimWaist = 0.45
    rec.bodyReshape.slimArms = 0.30
    rec.bodyReshape.protectBackground = True

    ctx = PipelineContext(masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    _ = BodyReshapeStage().run(srgb_in, rec, ctx)
    excess_out = apply_body_reshape_to_excess(excess_in, ctx, protect_background=True)

    # 1. Newly revealed strip just inside old sunlit sleeve (x=110, y=90) must have ZERO glowing excess halo!
    assert float(excess_out[90, 110].mean()) < 0.05
    # 2. Sunlit background highlight at x=136 stays 100% intact!
    assert float(excess_out[90, 136].mean()) > 0.85
    # 3. Subject center keeps its sunlit RAW headroom!
    assert float(excess_out[90, 80].mean()) > 1.35


def test_phase40_body_reshape_autogen_telea_and_cache() -> None:
    from app.pipeline.body_reshape import BodyReshapeStage

    h, w = 160, 160
    # Textured red studio backdrop with crisp vertical stripe at x=128..134
    img = np.full((h, w, 3), [0.72, 0.14, 0.12], dtype=np.float32)
    img[:, 128:134] = [0.90, 0.78, 0.25]
    subj = np.zeros((h, w), dtype=np.float32)
    subj[18:150, 48:112] = 1.0
    img[18:150, 48:112] = [0.85, 0.70, 0.60]

    rec = EditRecipe()
    rec.bodyReshape.enabled = True
    rec.bodyReshape.slimWaist = 0.35
    rec.bodyReshape.slimArms = 0.25
    rec.bodyReshape.protectBackground = True

    stage = BodyReshapeStage(registry=None)
    ctx1 = PipelineContext(image_hash="hash_p40_demo", masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out1 = stage.run(img, rec, ctx1)
    assert ctx1.metadata.get("body_bg_engine") == "Telea Structural Fill"
    # Vertical yellow stripe stays untouched & straight
    assert float(np.abs(out1[:, 128:134] - np.array([0.90, 0.78, 0.25])).max()) < 0.03
    # Revealed strip at x=110 is filled with clean red backdrop (R >> G, B), zero skin ghosting!
    assert float(out1[90, 110, 0]) > 0.55 and float(out1[90, 110, 2]) < 0.25
    # Background plate is cached for instant subsequent slider drags
    assert len(stage._bg_plate_cache) == 1

    rec.bodyReshape.slimWaist = 0.45
    ctx2 = PipelineContext(image_hash="hash_p40_demo", masks={"subject": subj.copy(), "backdrop": 1.0 - subj.copy()})
    out2 = stage.run(img, rec, ctx2)
    assert ctx2.metadata.get("body_bg_engine") == "Telea Structural Fill"
    assert len(stage._bg_plate_cache) == 1
    assert out2.shape == img.shape


def test_icc_wide_gamut_srgb_conversion_and_export_preview_import(tmp_path: Path) -> None:
    from PIL import ImageCms
    from app.core.raw_loader import convert_icc_to_srgb_float32, load_image_float32
    import app.main as main_mod

    # 1. load_raw_linear_scene must be imported in app.main so /api/export/preview never 500s on uncached RAWs
    assert hasattr(main_mod, "load_raw_linear_scene")

    # 2. sRGB profile is a fast pass-through (zero color shift)
    srgb_bytes = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
    sample = np.full((32, 32, 3), [0.55, 0.48, 0.38], dtype=np.float32)
    out_srgb = convert_icc_to_srgb_float32(sample, srgb_bytes)
    assert float(np.abs(out_srgb - sample).max()) < 1e-6

    # 3. Synthesize a valid ProPhoto RGB ICC header (or reuse a real ICC if present) and test 16-bit analytical transform
    # Build a minimal valid ICC profile with "ProPhoto RGB" description by patching sRGB profile's desc tag
    # Better: verify exact analytical conversion via a mocked ProPhoto description + ImageCms profile
    from unittest.mock import patch

    with patch("app.core.raw_loader.ImageCms.getProfileDescription", return_value="ProPhoto RGB"), patch(
        "app.core.raw_loader.ImageCms.getProfileName", return_value="ROMM RGB"
    ):
        out_pp = convert_icc_to_srgb_float32(sample, srgb_bytes)
        # ProPhoto RGB (gamma 1.8, wide gamut) converted to sRGB increases perceptual R/B ratio and warmth
        assert float(out_pp[..., 0].mean()) > float(sample[..., 0].mean()) + 0.08
        assert float(out_pp[..., 0].mean() / out_pp[..., 2].mean()) > float(sample[..., 0].mean() / sample[..., 2].mean()) + 0.05

        # Also verify load_image_float32 applies ICC conversion to a saved TIFF file
        tif_path = tmp_path / "prophoto_test.tif"
        u8 = np.clip(sample * 255.0, 0, 255).astype(np.uint8)
        Image.fromarray(u8, mode="RGB").save(tif_path, format="TIFF", icc_profile=srgb_bytes)
        loaded = load_image_float32(tif_path)
        assert float(np.abs(loaded - out_pp).max()) < 0.015

    # 4. Verify POST /api/fs/reveal validation (400 on empty path, 404 on missing file)
    app = create_app(data_dir=tmp_path / "data_reveal")
    client = TestClient(app)
    assert client.post("/api/fs/reveal", json={"path": ""}).status_code == 400
    assert client.post("/api/fs/reveal", json={"path": str(tmp_path / "does_not_exist.jpg")}).status_code == 404


def test_phase44_pro_tether_studio_and_camera_bridge(tmp_path: Path) -> None:
    import time

    watch_dir = tmp_path / "tether_shoot"
    watch_dir.mkdir()
    app = create_app(data_dir=tmp_path / "data_p44")
    client = TestClient(app)

    # 1. Camera discovery endpoint returns structured cameras list & digiCamControl status
    cam_res = client.get("/api/tether/cameras")
    assert cam_res.status_code == 200
    cam_data = cam_res.json()
    assert isinstance(cam_data["cameras"], list)
    assert "installed" in cam_data["digicamcontrol"]

    # 2. Client Live Monitor HTML endpoint returns 200 HTML
    mon_res = client.get("/tether-monitor")
    assert mon_res.status_code == 200
    assert "AMEZI LIVE TETHER MONITOR" in mon_res.text

    # 3. Start Pro Tether with sessionName -> auto-collection & copyMode="last_shot"
    st_res = client.post(
        "/api/tether/start",
        json={
            "folder": str(watch_dir),
            "sourceMode": "folder",
            "sessionName": "LookA",
            "autoCollection": True,
            "copyMode": "last_shot",
            "fileFilter": "jpeg_only",
            "autoJump": True,
        },
    )
    assert st_res.status_code == 200
    st = st_res.json()
    assert st["active"] is True
    assert st["sessionName"] == "LookA"
    assert st["collectionId"] is not None
    col_id = st["collectionId"]

    try:
        # Drop shot #1 (JPEG)
        shot1 = watch_dir / "IMG_0001.jpg"
        Image.fromarray(np.full((64, 96, 3), 120, dtype=np.uint8), mode="RGB").save(shot1, format="JPEG")
        for _ in range(25):
            cur = client.get("/api/tether/status").json()
            if cur["importedCount"] >= 1:
                break
            time.sleep(0.15)
        cur = client.get("/api/tether/status").json()
        assert cur["importedCount"] == 1
        assert cur["lastShot"]["fileName"] == "IMG_0001.jpg"

        # Grade shot #1 (+1.25 EV exposure), then drop shot #2 -> shot #2 inherits +1.25 EV via copyMode="last_shot"!
        shot1_id = cur["lastShot"]["id"]
        rec = EditRecipe()
        rec.basic.exposure = 1.25
        upd = client.put(f"/api/catalog/items/{shot1_id}/recipe", json=rec.model_dump())
        assert upd.status_code == 200

        # Test live pause -> drop shot #2 while paused -> count stays 1, then resume -> imports shot #2!
        p_res = client.post("/api/tether/config", json={"paused": True})
        assert p_res.status_code == 200 and p_res.json()["paused"] is True

        shot2 = watch_dir / "IMG_0002.jpg"
        Image.fromarray(np.full((64, 96, 3), 140, dtype=np.uint8), mode="RGB").save(shot2, format="JPEG")
        time.sleep(0.5)
        assert client.get("/api/tether/status").json()["importedCount"] == 1

        r_res = client.post("/api/tether/config", json={"paused": False})
        assert r_res.status_code == 200 and r_res.json()["paused"] is False

        for _ in range(25):
            cur2 = client.get("/api/tether/status").json()
            if cur2["importedCount"] >= 2:
                break
            time.sleep(0.15)
        cur2 = client.get("/api/tether/status").json()
        assert cur2["importedCount"] == 2
        shot2_id = cur2["lastShot"]["id"]

        # Verify shot #2 inherited shot #1's +1.25 EV exposure & joined the auto-created collection!
        items_in_col = client.get(f"/api/catalog/items?collectionId={col_id}").json()["items"]
        assert len(items_in_col) == 2
        shot2_item = next(it for it in items_in_col if it["id"] == shot2_id)
        assert abs(float(shot2_item["recipe"]["basic"]["exposure"]) - 1.25) < 1e-4
    finally:
        client.post("/api/tether/stop")


def test_phase45_wifi_ftp_and_upload_tether(tmp_path: Path) -> None:
    import ftplib
    import io
    import time

    watch_dir = tmp_path / "wifi_shoot"
    watch_dir.mkdir()
    app = create_app(data_dir=tmp_path / "data_p45")
    client = TestClient(app)

    # 1. WiFi info & mobile uploader HTML page
    info_res = client.get("/api/tether/wifi-info")
    assert info_res.status_code == 200
    assert len(info_res.json()["lanIps"]) >= 1
    up_page = client.get("/tether-upload")
    assert up_page.status_code == 200
    assert "AMEZI WiFi Tether Upload" in up_page.text

    # 2. Start Built-in Studio FTP Server on ephemeral port (ftpPort=0)
    st_res = client.post(
        "/api/tether/start",
        json={
            "folder": str(watch_dir),
            "sourceMode": "wifi_ftp",
            "ftpPort": 0,
            "ftpUser": "cam",
            "ftpPass": "1234",
            "sessionName": "WiFiLook",
            "autoCollection": True,
        },
    )
    assert st_res.status_code == 200
    st = st_res.json()
    assert st["active"] is True
    assert st["wifiInfo"]["ftpActive"] is True
    ftp_port = int(st["wifiInfo"]["ftpPort"])
    assert ftp_port > 0

    try:
        # 3. Upload a real JPEG via stdlib FTP passive STOR (just like Sony/Canon/Nikon/Fuji cameras!)
        buf = io.BytesIO()
        Image.fromarray(np.full((64, 96, 3), 135, dtype=np.uint8), mode="RGB").save(buf, format="JPEG")
        buf.seek(0)
        ftp = ftplib.FTP()
        ftp.connect("127.0.0.1", ftp_port, timeout=5)
        ftp.login("cam", "1234")
        ftp.set_pasv(True)
        ftp.storbinary("STOR WIFI_0001.jpg", buf)
        ftp.quit()

        for _ in range(25):
            cur = client.get("/api/tether/status").json()
            if cur["importedCount"] >= 1:
                break
            time.sleep(0.15)
        cur = client.get("/api/tether/status").json()
        assert cur["importedCount"] == 1
        assert cur["lastShot"]["fileName"] == "WIFI_0001.jpg"
        assert cur["wifiInfo"]["ftpFilesReceived"] == 1

        # 4. Also test WiFi Mobile HTTP Upload (/api/tether/upload) -> live auto-import!
        buf2 = io.BytesIO()
        Image.fromarray(np.full((64, 96, 3), 160, dtype=np.uint8), mode="RGB").save(buf2, format="JPEG")
        buf2.seek(0)
        up_res = client.post(
            "/api/tether/upload",
            files={"file": ("PHONE_0002.jpg", buf2, "image/jpeg")},
        )
        assert up_res.status_code == 200
        for _ in range(25):
            cur2 = client.get("/api/tether/status").json()
            if cur2["importedCount"] >= 2:
                break
            time.sleep(0.15)
        assert client.get("/api/tether/status").json()["importedCount"] == 2
    finally:
        client.post("/api/tether/stop")

    # 5. WiFi camera auto-discovery endpoint returns structured cameras + lanIps
    disc = client.get("/api/tether/wifi/discover")
    assert disc.status_code == 200
    assert isinstance(disc.json()["cameras"], list)
    assert len(disc.json()["lanIps"]) >= 1


def test_phase47_sony_sdio_persistent_ptpip_handshake_and_ram_download(tmp_path: Path) -> None:
    import io
    import socket
    import struct
    import threading
    from app.core.wifi_tether import SonyPTPIPClient, _read_ptpip_packet

    # Prepare a real JPEG payload simulating Sony ZV-E10 RAM buffer (0xFFFFC001)
    jpeg_buf = io.BytesIO()
    Image.fromarray(np.full((48, 64, 3), 180, dtype=np.uint8), mode="RGB").save(jpeg_buf, format="JPEG")
    jpeg_bytes = jpeg_buf.getvalue()

    seen_opcodes: list[tuple[int, list[int]]] = []
    ram_ready = {"flag": False}

    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.bind(("127.0.0.1", 0))
    srv.listen(4)
    port = srv.getsockname()[1]

    def _send_ptp_data_and_ok(conn: socket.socket, tx: int, data: bytes) -> None:
        if data:
            conn.sendall(struct.pack("<IIIQ", 20, 9, tx, len(data)))
            conn.sendall(struct.pack("<III", 12 + len(data), 12, tx) + data)
        conn.sendall(struct.pack("<IIHI", 14, 7, 0x2001, tx))

    def _mock_sony_camera() -> None:
        try:
            cmd_c, _ = srv.accept()
            evt_c: socket.socket | None = None
            pkt_t, _ = _read_ptpip_packet(cmd_c)
            assert pkt_t == 1
            # InitCommandAck: conn_num=1, 16-byte GUID, UTF-16LE "ZV-E10"
            ack_payload = struct.pack("<I", 1) + b"\x00" * 16 + "ZV-E10\x00".encode("utf-16-le")
            cmd_c.sendall(struct.pack("<II", 8 + len(ack_payload), 2) + ack_payload)

            evt_c, _ = srv.accept()
            epkt_t, _ = _read_ptpip_packet(evt_c)
            assert epkt_t == 3
            evt_c.sendall(struct.pack("<II", 8, 4))

            while True:
                pt, pl = _read_ptpip_packet(cmd_c)
                if pt != 6:
                    continue
                data_phase, opcode, tx = struct.unpack("<IHI", pl[:10])
                params = list(struct.unpack(f"<{ (len(pl) - 10) // 4 }I", pl[10:])) if len(pl) > 10 else []
                if data_phase == 2:
                    # Consume StartDataPacket + EndDataPacket
                    _read_ptpip_packet(cmd_c)
                    _read_ptpip_packet(cmd_c)
                seen_opcodes.append((opcode, params))
                if opcode == 0x1003:  # CloseSession
                    _send_ptp_data_and_ok(cmd_c, tx, b"")
                    break
                elif opcode == 0x9209:  # Sony SDIO_GetAllExtDevicePropInfo -> includes 0xD215 uint16
                    val = 0x8001 if ram_ready["flag"] else 0x0000
                    prop_blob = struct.pack("<HHBBHH", 0xD215, 0x0004, 0, 1, 0, val)
                    _send_ptp_data_and_ok(cmd_c, tx, prop_blob)
                elif opcode == 0x1015 and params == [0xD215]:  # Fallback ObjectInMemory
                    val = 0x8001 if ram_ready["flag"] else 0x0000
                    _send_ptp_data_and_ok(cmd_c, tx, struct.pack("<H", val))
                elif opcode == 0x1008 and params == [0xFFFFC001]:  # GetObjectInfo
                    fn_u16 = "DSC00999.JPG\x00".encode("utf-16-le")
                    info_data = b"\x00" * 52 + bytes([len("DSC00999.JPG") + 1]) + fn_u16
                    _send_ptp_data_and_ok(cmd_c, tx, info_data)
                elif opcode == 0x1009 and params == [0xFFFFC001]:  # GetObject
                    ram_ready["flag"] = False
                    _send_ptp_data_and_ok(cmd_c, tx, jpeg_bytes)
                elif opcode == 0x9207 and params == [0xD2C2]:  # Shutter press
                    ram_ready["flag"] = True
                    _send_ptp_data_and_ok(cmd_c, tx, b"")
                else:
                    _send_ptp_data_and_ok(cmd_c, tx, b"")
            cmd_c.close()
            if evt_c:
                evt_c.close()
        except Exception:
            pass
        finally:
            srv.close()

    t = threading.Thread(target=_mock_sony_camera, daemon=True)
    t.start()

    cli = SonyPTPIPClient("127.0.0.1", port=port, timeout=3.0)
    info = cli.connect(run_sdio_handshake=True)
    try:
        assert info["connected"] is True
        assert info["sdioReady"] is True
        assert info["model"] == "ZV-E10"
        # Verify 3-phase SDIO_Connect (0x9201 phases 1,2,3) + SDIO_GetExtDeviceInfo (0x9202) ran!
        assert (0x9201, [1, 0, 0]) in seen_opcodes
        assert (0x9201, [2, 0, 0]) in seen_opcodes
        assert (0x9202, [0x0000012C]) in seen_opcodes
        assert (0x9201, [3, 0, 0]) in seen_opcodes

        # Trigger Sony WiFi shutter -> mock camera sets ObjectInMemory = 0x8001
        cap = cli.trigger_sony_shutter()
        assert cap["ok"] is True
        assert cli.poll_ram_object_ready() is True

        # Download directly from Sony RAM handle 0xFFFFC001!
        saved = cli.download_ram_shot(tmp_path / "sony_shots")
        assert saved is not None and saved.exists() and saved.name == "DSC00999.JPG"
        assert saved.read_bytes() == jpeg_bytes
    finally:
        cli.close()
        t.join(timeout=2.0)


def test_phase48_canon_anti_busy_guard_and_tools_detection(tmp_path: Path) -> None:
    watch_dir = tmp_path / "canon_5d2_shoot"
    watch_dir.mkdir()
    app = create_app(data_dir=tmp_path / "data_p48")
    client = TestClient(app)

    # 1. /api/tether/cameras returns canonTools structure safely
    cam_res = client.get("/api/tether/cameras")
    assert cam_res.status_code == 200
    ct = cam_res.json()["canonTools"]
    assert "edsdkFound" in ct and "eosUtilityFound" in ct

    # 2. Canon EOS 5D Mark II in usb_wpd mode automatically disables WPD auto-poll (Anti-BUSY!)
    st_canon = client.post(
        "/api/tether/start",
        json={
            "folder": str(watch_dir),
            "sourceMode": "usb_wpd",
            "cameraName": "Canon EOS 5D Mark II",
        },
    )
    assert st_canon.status_code == 200
    assert st_canon.json()["wpdAutoPoll"] is False

    # 3. Manual USB Pull endpoint responds cleanly without crashing
    pull_res = client.post("/api/tether/usb/pull")
    assert pull_res.status_code == 200
    assert pull_res.json()["ok"] is True

    # 4. Non-Canon USB camera keeps wpdAutoPoll=True
    st_sony = client.post(
        "/api/tether/start",
        json={
            "folder": str(watch_dir),
            "sourceMode": "usb_wpd",
            "cameraName": "Sony ZV-E10",
        },
    )
    assert st_sony.status_code == 200
    assert st_sony.json()["wpdAutoPoll"] is True
    client.post("/api/tether/stop")


def test_directional_glow_streak_wysiwyg_resolution_parity() -> None:
    from app.pipeline.color_tone import ColorToneStage

    stage = ColorToneStage()
    rec = EditRecipe()
    rec.raw.profile = "neutral"
    rec.raw.profileAmount = 0.0
    rec.effects.glowStyle = "directional"
    rec.effects.glowAmount = 60.0
    rec.effects.glowRadius = 20.0
    rec.effects.glowThreshold = 60.0
    rec.effects.glowDirection = 0.0  # horizontal streak

    # Render same synthetic bright spot at 2 different resolutions (600px preview vs 1200px export)
    outs = []
    for sz in (300, 600):
        img = np.zeros((sz, sz, 3), dtype=np.float32)
        c = sz // 2
        r = max(4, sz // 30)
        img[c - r : c + r, c - r : c + r] = 1.0
        out = stage.run(img, rec, PipelineContext(metadata={"is_linear_raw": False}))
        # Streak reaches far horizontally (20% away from center) with noticeable intensity
        far_x = c + int(sz * 0.20)
        assert float(out[c, far_x].mean()) > 0.04
        # While staying tight vertically (20% below center is still near zero)
        assert float(out[c + int(sz * 0.20), c].mean()) < 0.01
        outs.append(float(out[c, far_x].mean()))

    # Resolution-independent parity: 300px and 600px streak intensities match closely!
    assert abs(outs[0] - outs[1]) < 0.05


def test_phase49_smart_ram_export_concurrency_and_early_resize() -> None:
    from app.core.job_queue import _compute_decode_max_edge, _compute_safe_concurrency
    from app.core.raw_loader import get_available_ram_gb
    from app.core.recipe import EditRecipe, ExportSettings

    assert get_available_ram_gb() > 0.1

    rec_base = EditRecipe()
    web_2048 = ExportSettings(outputDir=".", resizeMode="long_edge", resizeLongEdge=2048, concurrency=3)
    full_res = ExportSettings(outputDir=".", resizeMode="none", concurrency=3)
    upscale_2x = ExportSettings(outputDir=".", resizeMode="long_edge", resizeLongEdge=2048, aiUpscale="2x", concurrency=3)

    # 1. Early Smart Resize (crop-aware)
    assert _compute_decode_max_edge(rec_base, [web_2048]) == 2560
    assert _compute_decode_max_edge(rec_base, [full_res]) is None
    assert _compute_decode_max_edge(rec_base, [web_2048, full_res]) is None
    assert _compute_decode_max_edge(rec_base, [upscale_2x]) is None

    rec_crop_half = EditRecipe.model_validate({"crop": {"x": 0.25, "y": 0.25, "w": 0.5, "h": 0.5}})
    assert _compute_decode_max_edge(rec_crop_half, [web_2048]) == 5120

    # 2. RAM-Aware & AI-Aware Concurrency
    assert _compute_safe_concurrency([web_2048], avail_ram_gb=3.0) == 1
    assert _compute_safe_concurrency([web_2048], avail_ram_gb=6.5) == 2
    assert _compute_safe_concurrency([web_2048], avail_ram_gb=16.0) == 3
    assert _compute_safe_concurrency([upscale_2x], avail_ram_gb=32.0) == 1

    ai_item = {"recipe": EditRecipe.model_validate({"retouch": {"enabled": True, "skinSmooth": 0.4}}).model_dump()}
    assert _compute_safe_concurrency([web_2048], items=[ai_item], avail_ram_gb=32.0) == 1


def test_phase49_single_pass_multi_recipe_export(tmp_path: Path, monkeypatch) -> None:
    import asyncio
    from app.core import job_queue as jq
    from app.core.recipe import ExportSettings

    app = create_app(data_dir=tmp_path / "app_data_p49_export")
    client = TestClient(app)

    arr = np.full((800, 1200, 3), [135, 160, 190], dtype=np.uint8)
    arr[200:600, 300:900] = [210, 145, 115]
    src = tmp_path / "studio_sample.jpg"
    Image.fromarray(arr).save(src, quality=95)

    res = client.post("/api/catalog/import", json={"paths": [str(src)]})
    assert res.status_code == 200
    vc_id = res.json()["items"][0]["id"]

    render_calls = {"count": 0}
    orig_render = jq._render_developed_image

    def _spy_render(*args, **kwargs):
        render_calls["count"] += 1
        return orig_render(*args, **kwargs)

    monkeypatch.setattr(jq, "_render_developed_image", _spy_render)

    out_dir = tmp_path / "multi_out"
    rec1 = ExportSettings(
        outputDir=str(out_dir),
        recipeLabel="Web600",
        format="jpeg",
        resizeMode="long_edge",
        resizeLongEdge=600,
    )
    rec2 = ExportSettings(
        outputDir=str(out_dir),
        recipeLabel="Thumb400",
        format="webp",
        resizeMode="long_edge",
        resizeLongEdge=400,
    )

    jm = app.state.job_manager
    state = jm.create_job([vc_id], total_override=2)
    asyncio.run(jm.run_multi_recipe_job(state["jobId"], [vc_id], [rec1, rec2]))

    assert state["status"] == "completed"
    assert len(state["outputs"]) == 2
    assert render_calls["count"] == 1  # Decoded & developed ONCE for both recipes!

    sizes = sorted(Image.open(p).size for p in state["outputs"])
    assert sizes == [(400, 267), (600, 400)]


def test_phase49_import_16bit_preview_generation_and_ram_workers(tmp_path: Path, monkeypatch) -> None:
    import asyncio
    from app.core import raw_loader as rl
    from app.core.import_queue import ImportJobManager, _compute_import_workers

    # 1. RAM-aware import workers
    assert _compute_import_workers(4, avail_ram_gb=3.0) == 1
    assert _compute_import_workers(4, avail_ram_gb=6.0) == 2
    assert _compute_import_workers(4, avail_ram_gb=16.0) == 3

    # 2. ensure_develop_preview_16bit generates float16 disk cache without bloating RAM LRU
    fake_raw = tmp_path / "IMG_0001.CR2"
    fake_raw.write_bytes(b"FAKE_RAW_HEADER")
    cache_dir = tmp_path / "cache"

    decode_calls = {"count": 0}

    def _fake_linear_decode(path, max_edge=None, raw_settings=None):
        decode_calls["count"] += 1
        return np.full((1365, 2048, 3), 0.5, dtype=np.float32)

    monkeypatch.setattr(rl, "load_raw_linear_scene", _fake_linear_decode)
    rl.trim_proxy_ram_cache(keep_items=0)

    out_npy = rl.ensure_develop_preview_16bit(fake_raw, cache_dir, "hash_p49_raw", max_edge=2048)
    assert out_npy is not None and out_npy.exists()
    assert decode_calls["count"] == 1
    assert rl.get_proxy_cache_stats(cache_dir)["ramItems"] == 0  # RAM LRU stays clean during bulk import!

    # Second call reuses existing disk cache with zero re-decode
    out_npy2 = rl.ensure_develop_preview_16bit(fake_raw, cache_dir, "hash_p49_raw", max_edge=2048)
    assert out_npy2 == out_npy
    assert decode_calls["count"] == 1

    # 3. Async ImportJobManager runs cleanly with build_develop_preview=True
    app = create_app(data_dir=tmp_path / "app_data_p49_imp")
    img_path = tmp_path / "imp_test.jpg"
    Image.fromarray(np.full((320, 480, 3), 140, dtype=np.uint8)).save(img_path, quality=90)
    imgr = ImportJobManager(app.state.catalog, max_workers=3)
    st = imgr.create_job(1)
    asyncio.run(imgr.run_import_job(st["jobId"], [img_path]))
    assert st["status"] == "completed"
    assert st["importedCount"] == 1


def test_phase50_instant_add_import_and_background_preview_queue(tmp_path: Path, monkeypatch) -> None:
    import asyncio
    from app.core import raw_loader as rl
    from app.core.import_queue import BackgroundPreviewQueue

    app = create_app(data_dir=tmp_path / "app_data_p50")
    client = TestClient(app)

    # 1. REST endpoints for background preview queue
    st0 = client.get("/api/system/previews/status")
    assert st0.status_code == 200
    assert st0.json()["status"] == "idle"

    assert client.post("/api/system/previews/pause").status_code == 200
    assert client.post("/api/system/previews/cancel").status_code == 200

    # 2. BackgroundPreviewQueue builds 16-bit preview caches and respects export auto-pause
    built: list[str] = []

    def _fake_linear(path, max_edge=None, raw_settings=None):
        built.append(path.name)
        return np.full((1365, 2048, 3), 0.4, dtype=np.float32)

    monkeypatch.setattr(rl, "load_raw_linear_scene", _fake_linear)

    export_busy = {"active": True}
    pq = BackgroundPreviewQueue(app.state.catalog, export_active_fn=lambda: export_busy["active"], max_edge=2048)

    r1 = tmp_path / "DSC_0001.CR2"
    r2 = tmp_path / "DSC_0002.ARW"
    r1.write_bytes(b"RAW1")
    r2.write_bytes(b"RAW2")

    async def _run_bg_test() -> None:
        added = pq.enqueue([(r1, "h_p50_1", None), (r2, "h_p50_2", None)])
        assert added == 2
        # While export is active, queue must auto-pause with reason == "export"
        await asyncio.sleep(0.15)
        st_paused = pq.get_status()
        assert st_paused["status"] == "paused"
        assert st_paused["reason"] == "export"
        assert len(built) == 0

        # Release export -> background preview builder resumes & finishes both RAWs
        export_busy["active"] = False
        if pq._task is not None:
            await asyncio.wait_for(pq._task, timeout=10.0)
        st_done = pq.get_status()
        assert st_done["status"] == "idle"
        assert st_done["completed"] == 2
        assert sorted(built) == ["DSC_0001.CR2", "DSC_0002.ARW"]
        from app.core.raw_loader import linear16_cache_path
        assert linear16_cache_path(app.state.catalog.cache_dir, "h_p50_1", 2048).exists()
        assert linear16_cache_path(app.state.catalog.cache_dir, "h_p50_2", 2048).exists()

    asyncio.run(_run_bg_test())


def test_phase51_backdrop_mode_overlays_print_hotfolder_reprint_and_immich(tmp_path: Path, monkeypatch) -> None:
    import io
    from app.core import backdrop_studio as bs

    app = create_app(data_dir=tmp_path / "app_data_p51")
    client = TestClient(app)

    # 1. Import a landscape photo (600x400) and a portrait photo (400x600)
    land_path = tmp_path / "bride_land.jpg"
    port_path = tmp_path / "bride_port.jpg"
    Image.fromarray(np.full((400, 600, 3), [120, 140, 160], dtype=np.uint8)).save(land_path, quality=92)
    Image.fromarray(np.full((600, 400, 3), [160, 130, 110], dtype=np.uint8)).save(port_path, quality=92)

    imp = client.post("/api/catalog/import", json={"paths": [str(land_path), str(port_path)]})
    assert imp.status_code == 200
    items = imp.json()["items"]
    land_id = next(it["id"] for it in items if it["fileName"] == "bride_land.jpg")
    port_id = next(it["id"] for it in items if it["fileName"] == "bride_port.jpg")

    # 2. Upload separate Landscape (red border) & Portrait (green border) PNG overlays
    ov_land = Image.new("RGBA", (600, 400), (0, 0, 0, 0))
    for x in range(600):
        for y in range(20):
            ov_land.putpixel((x, y), (255, 0, 0, 255))
    buf_l = io.BytesIO()
    ov_land.save(buf_l, format="PNG")
    r_ul = client.post(
        "/api/backdrop/overlays/upload",
        files={"file": ("wedding_land.png", buf_l.getvalue(), "image/png")},
    )
    assert r_ul.status_code == 200
    assert r_ul.json()["overlay"]["orientation"] == "landscape"

    ov_port = Image.new("RGBA", (400, 600), (0, 0, 0, 0))
    for x in range(400):
        for y in range(20):
            ov_port.putpixel((x, y), (0, 255, 0, 255))
    buf_p = io.BytesIO()
    ov_port.save(buf_p, format="PNG")
    r_up = client.post(
        "/api/backdrop/overlays/upload",
        files={"file": ("wedding_port.png", buf_p.getvalue(), "image/png")},
    )
    assert r_up.status_code == 200
    assert r_up.json()["overlay"]["orientation"] == "portrait"

    # 3. Save Backdrop config with Auto Landscape/Portrait Overlay + Hot Folder + Mock Immich
    hot_dir = tmp_path / "dnp_hot_folder"
    exp_dir = tmp_path / "event_exports"
    cfg_res = client.get("/api/backdrop/config").json()["config"]
    cfg_res["paperSize"] = "4x6"
    cfg_res["dpi"] = 300
    cfg_res["landscapeOverlay"] = "wedding_land.png"
    cfg_res["portraitOverlay"] = "wedding_port.png"
    cfg_res["printMode"] = "both"
    cfg_res["printerName"] = "DNP DS-RX1"
    cfg_res["copies"] = 2
    cfg_res["hotFolderDir"] = str(hot_dir)
    cfg_res["exportDir"] = str(exp_dir)
    cfg_res["immich"] = {
        "enabled": True,
        "serverUrl": "https://immich.example.com",
        "apiKey": "secret_key",
        "albumId": "alb_123",
        "albumName": "Wedding Night",
        "shareUrl": "https://immich.example.com/share/abc",
    }
    put_res = client.put("/api/backdrop/config", json=cfg_res)
    assert put_res.status_code == 200
    assert client.get("/api/backdrop/config").json()["config"]["landscapeOverlay"] == "wedding_land.png"

    # 4. Preview endpoint returns auto-oriented 4x6 composited JPEGs with matching overlay color!
    pv_l = client.post("/api/backdrop/preview", json={"vcId": land_id, "maxEdge": 600})
    assert pv_l.status_code == 200
    im_l = Image.open(io.BytesIO(pv_l.content))
    assert im_l.size == (600, 400)
    r0, g0, b0 = im_l.getpixel((300, 5))
    assert r0 > 200 and g0 < 60  # Red landscape overlay applied!

    pv_p = client.post("/api/backdrop/preview", json={"vcId": port_id, "maxEdge": 600})
    assert pv_p.status_code == 200
    im_p = Image.open(io.BytesIO(pv_p.content))
    assert im_p.size == (400, 600)
    r1, g1, b1 = im_p.getpixel((200, 5))
    assert g1 > 200 and r1 < 60  # Green portrait overlay applied!

    # 5. Process photo (Direct Print mocked + Hot Folder x2 + Export + Immich Upload mocked)
    printed_calls: list[tuple[str, int]] = []
    immich_calls: list[str] = []

    monkeypatch.setattr(
        bs,
        "print_image_windows",
        lambda path, pname, psz, copies=1: (printed_calls.append((pname, copies)) or True, "OK:Mock"),
    )
    monkeypatch.setattr(
        bs,
        "upload_photo_to_immich_album",
        lambda url, key, alb, path: (immich_calls.append(f"{alb}:{path.name}") or {"ok": True, "assetId": "a1"}),
    )

    proc = client.post(
        "/api/backdrop/process",
        json={"vcId": land_id, "doExport": True, "doPrint": True, "doImmich": True, "copies": 2},
    )
    assert proc.status_code == 200
    job = proc.json()["job"]
    assert job["printed"] is True
    assert job["copies"] == 2
    assert job["immichUploaded"] is True
    assert len(job["errors"]) == 0
    assert printed_calls == [("DNP DS-RX1", 2)]
    assert len(immich_calls) == 1
    assert len(list(hot_dir.glob("*.jpg"))) == 2
    assert len(list(exp_dir.glob("*.jpg"))) == 1
    # Verify rendered 4x6 @ 300 DPI exact dimensions (1800x1200)
    assert Image.open(job["renderedPath"]).size == (1800, 1200)

    # 6. History & Reprint
    hist = client.get("/api/backdrop/history").json()["history"]
    assert len(hist) == 1
    rep = client.post(f"/api/backdrop/reprint/{job['id']}", json={"copies": 1})
    assert rep.status_code == 200
    assert rep.json()["job"]["printed"] is True
    assert printed_calls[-1] == ("DNP DS-RX1", 1)

    # 7. Delete overlay works cleanly
    assert client.delete("/api/backdrop/overlays/wedding_port.png").status_code == 200


def test_phase52_sikram_events_photolab_fastsync_beauty_and_display(tmp_path: Path) -> None:
    import time

    app = create_app(data_dir=tmp_path / "app_data_p52")
    client = TestClient(app)

    # 1. Multi-Event Profiles (Create, Switch, Persist, Delete)
    ev0 = client.get("/api/backdrop/events").json()
    assert len(ev0["events"]) == 1
    default_id = ev0["activeEventId"]

    cr = client.post("/api/backdrop/events", json={"eventName": "Wedding A & B", "eventDate": "2026-11-30"})
    assert cr.status_code == 200
    wedding_id = cr.json()["config"]["eventId"]
    assert cr.json()["activeEventId"] == wedding_id

    # Configure Wedding event with Manual Photo Lab + Beauty AI + Immich Share URL
    w_cfg = cr.json()["config"]
    w_cfg["moderationMode"] = "manual"
    w_cfg["beautyEnabled"] = True
    w_cfg["beautySkinSmooth"] = 0.45
    w_cfg["beautyBrighten"] = 0.2
    w_cfg["immich"]["shareUrl"] = "https://immich.example.com/share/wedding_ab"
    assert client.put("/api/backdrop/config", json=w_cfg).status_code == 200

    # Switch back to default and confirm configs are isolated
    assert client.post(f"/api/backdrop/events/{default_id}/activate").status_code == 200
    assert client.get("/api/backdrop/config").json()["config"]["moderationMode"] == "auto"
    assert client.post(f"/api/backdrop/events/{wedding_id}/activate").status_code == 200
    assert client.get("/api/backdrop/config").json()["config"]["moderationMode"] == "manual"

    # 2. Fast Sync Watched Folder -> auto-ingests into Photo Lab Pending Queue
    watch_dir = tmp_path / "fast_sync_in"
    watch_dir.mkdir()
    st_start = client.post("/api/backdrop/fast-sync/start", json={"folderPath": str(watch_dir)})
    assert st_start.status_code == 200
    assert st_start.json()["active"] is True

    # Drop 2 new photos into watched folder
    for name, col in (("guest_01.jpg", [180, 145, 130]), ("guest_02.jpg", [150, 165, 190])):
        Image.fromarray(np.full((400, 600, 3), col, dtype=np.uint8)).save(watch_dir / name, quality=92)

    # Wait up to 4s for Fast Sync daemon to pick up both photos into Pending Queue
    pending: list[dict] = []
    for _ in range(20):
        pending = client.get("/api/backdrop/queue?status=pending").json()["queue"]
        if len(pending) >= 2:
            break
        time.sleep(0.2)
    assert client.post("/api/backdrop/fast-sync/stop").status_code == 200
    assert len(pending) == 2

    # 3. Photo Lab Moderation: Reject 1, Approve 1 (renders with Beauty AI + pushes to Live Slideshow!)
    q_reject, q_approve = pending[0], pending[1]
    assert client.post(f"/api/backdrop/queue/{q_reject['id']}/reject").status_code == 200
    ap = client.post(
        f"/api/backdrop/queue/{q_approve['id']}/approve",
        json={"doExport": False, "doPrint": False, "doImmich": False},
    )
    assert ap.status_code == 200
    assert len(client.get("/api/backdrop/queue?status=pending").json()["queue"]) == 0

    # 4. Live Slideshow Feed + Render Image + /backdrop-display HTML
    feed = client.get("/api/backdrop/slideshow/feed").json()
    assert feed["eventName"] == "Wedding A & B"
    assert feed["shareUrl"] == "https://immich.example.com/share/wedding_ab"
    assert feed["total"] == 1
    img_resp = client.get(feed["photos"][0]["imageUrl"])
    assert img_resp.status_code == 200
    assert img_resp.headers["content-type"].startswith("image/jpeg")

    disp = client.get("/backdrop-display")
    assert disp.status_code == 200
    assert "text/html" in disp.headers.get("content-type", "")

    # 5. Delete event works cleanly
    assert client.delete(f"/api/backdrop/events/{wedding_id}").status_code == 200


def test_phase53_pro_brush_flow_density_automask_range_and_local_sliders() -> None:
    from app.core.recipe import LocalMaskLayer, MaskAdjustments, MaskBrushStroke, MaskRangeSettings
    from app.pipeline.local_masks import apply_local_masks, rasterize_mask_layer

    h, w = 200, 300

    # 1. Flow & Density Dodge & Burn buildup
    s_single = LocalMaskLayer(
        id="m1",
        type="brush",
        strokes=[MaskBrushStroke(points=[[0.5, 0.5]], radius=0.15, feather=0.0, flow=0.3, density=0.65)],
    )
    s_triple = LocalMaskLayer(
        id="m2",
        type="brush",
        strokes=[
            MaskBrushStroke(points=[[0.5, 0.5]], radius=0.15, feather=0.0, flow=0.3, density=0.65),
            MaskBrushStroke(points=[[0.5, 0.5]], radius=0.15, feather=0.0, flow=0.3, density=0.65),
            MaskBrushStroke(points=[[0.5, 0.5]], radius=0.15, feather=0.0, flow=0.3, density=0.65),
        ],
    )
    m1 = rasterize_mask_layer(s_single, h, w)
    m3 = rasterize_mask_layer(s_triple, h, w)
    assert 0.25 < float(m1[100, 150]) < 0.35
    assert float(m3[100, 150]) > float(m1[100, 150]) + 0.15
    assert float(m3[100, 150]) <= 0.66  # Respects Density cap!

    # 2. Edge-Aware Auto-Mask stops at high-contrast boundary (left half white, right half black)
    split_img = np.zeros((h, w, 3), dtype=np.float32)
    split_img[:, :150] = 0.92
    split_img[:, 150:] = 0.08
    auto_layer = LocalMaskLayer(
        id="m_auto",
        type="brush",
        strokes=[
            MaskBrushStroke(
                points=[[0.42, 0.5], [0.58, 0.5]],
                radius=0.15,
                feather=0.1,
                flow=1.0,
                density=1.0,
                autoMask=True,
            )
        ],
    )
    m_auto = rasterize_mask_layer(auto_layer, h, w, guide_rgb=split_img)
    assert float(m_auto[100, 130]) > 0.85  # White side fully painted
    assert float(m_auto[100, 170]) < 0.05  # Black side cleanly protected!

    # 3. Intersect Luminance Range Mask (only affects highlights > 0.7)
    luma_layer = LocalMaskLayer(
        id="m_luma",
        type="radial",
        radial={"cx": 0.5, "cy": 0.5, "rx": 1.0, "ry": 1.0, "angleDeg": 0.0},
        rangeMask=MaskRangeSettings(mode="luminance", lumaMin=0.7, lumaMax=1.0, lumaSmooth=0.08),
        adjustments=MaskAdjustments(exposure=-1.5),
    )
    out_luma = apply_local_masks(split_img, [luma_layer])
    assert float(out_luma[100, 50].mean()) < 0.72  # Bright left side darkened
    assert abs(float(out_luma[100, 250].mean()) - 0.08) < 0.01  # Dark right side untouched

    # 4. Intersect Color Range Mask (red vs blue) + new Whites/Blacks/Clarity/Texture/Sharpness sliders
    color_img = np.zeros((h, w, 3), dtype=np.float32)
    color_img[:, :150] = [0.85, 0.12, 0.12]  # Red left
    color_img[:, 150:] = [0.12, 0.25, 0.85]  # Blue right
    color_layer = LocalMaskLayer(
        id="m_col",
        type="radial",
        radial={"cx": 0.5, "cy": 0.5, "rx": 1.0, "ry": 1.0, "angleDeg": 0.0},
        rangeMask=MaskRangeSettings(mode="color", colorHue=0.0, colorSat=0.85, colorTolerance=0.35, colorSmooth=0.15),
        adjustments=MaskAdjustments(saturation=-80.0, whites=20.0, blacks=-10.0, clarity=25.0, texture=20.0, sharpness=30.0),
    )
    out_col = apply_local_masks(color_img, [color_layer])
    # Red left half should be strongly desaturated while Blue right half remains vivid blue!
    red_chroma = float(out_col[100, 50, 0] - out_col[100, 50, 1])
    blue_chroma = float(out_col[100, 250, 2] - out_col[100, 250, 0])
    assert red_chroma < 0.25
    assert blue_chroma > 0.65


def test_phase54_lowlight_raw_exposure_gain_iso_chroma_nr_and_shadow_recovery() -> None:
    from app.core.camera_profiles import fit_camera_match_curve256
    from app.core.raw_loader import _apply_iso_chroma_nr, _compute_lowlight_safe_exposure_gain
    from app.core.recipe import EditRecipe
    from app.pipeline.base import PipelineContext
    from app.pipeline.color_tone import ColorToneStage

    # 1. Low-light night portrait (75% pitch-black background + 25% illuminated subject 2x brighter in JPEG)
    h, w = 200, 200
    small_raw = np.full((h, w, 3), 0.002, dtype=np.float32)  # noisy dark background
    ref_lin = np.full((h, w, 3), 0.0005, dtype=np.float32)  # crushed black JPEG background
    small_raw[60:160, 60:160] = 0.12  # illuminated subject
    ref_lin[60:160, 60:160] = 0.24  # camera JPEG is 2x brighter on subject!
    gain = _compute_lowlight_safe_exposure_gain(small_raw, ref_lin)
    assert 1.85 < gain < 2.15  # Matches subject 2x gain instead of failing on black background!

    # 2. Lightroom-Style Natural Auto ISO Chroma NR (ISO 6400 suppresses shadow chroma blotches, keeps Y & HDR)
    rng = np.random.default_rng(42)
    noisy = np.full((128, 128, 3), 0.04, dtype=np.float32)
    noisy[20:40, 20:40] = 2.2  # HDR highlight headroom > 1.0
    # Inject magenta/green chroma noise in dark area while keeping luminance nearly flat
    ch_noise = rng.normal(0.0, 0.015, size=(128, 128)).astype(np.float32)
    noisy[..., 0] = np.clip(noisy[..., 0] + ch_noise, 0.0, 4.0)
    noisy[..., 2] = np.clip(noisy[..., 2] - ch_noise, 0.0, 4.0)

    # ISO 200 must be a no-op
    out_200 = _apply_iso_chroma_nr(noisy, 200)
    assert np.allclose(out_200, noisy)

    out_6400 = _apply_iso_chroma_nr(noisy, 6400)
    before_rb_std = float((noisy[60:, 60:, 0] - noisy[60:, 60:, 2]).std())
    after_rb_std = float((out_6400[60:, 60:, 0] - out_6400[60:, 60:, 2]).std())
    assert after_rb_std < before_rb_std * 0.45  # Strong shadow chroma noise suppression!
    assert float(out_6400[30, 30].mean()) > 2.0  # Unclipped HDR highlight headroom preserved!

    # 3. Low-light Camera Match Curve keeps deep shadow toe color-neutral (no green/purple cast)
    src_night = np.full((128, 128, 3), [0.02, 0.025, 0.015], dtype=np.float32)
    ref_night = np.full((128, 128, 3), [0.01, 0.03, 0.025], dtype=np.float32)
    src_night[40:90, 40:90] = [0.30, 0.28, 0.26]
    ref_night[40:90, 40:90] = [0.46, 0.43, 0.40]
    lut = fit_camera_match_curve256(src_night, ref_night)
    assert lut.shape == (256, 3)
    # Deep toe (index 5 = ~0.02) stays neutral across R/G/B
    assert float(np.max(lut[5]) - np.min(lut[5])) < 0.025

    # 4. Filmic Low-Light Shadow Recovery anchors pitch-black background while lifting real shadows
    stage = ColorToneStage()
    scene = np.zeros((64, 64, 3), dtype=np.float32)
    scene[:, :32] = 0.0004  # pitch-black night background
    scene[:, 32:] = 0.035   # dark subject shadow
    rec = EditRecipe.model_validate({"basic": {"shadows": 80.0}})
    out_sh = stage.run(scene, rec, PipelineContext(image_hash="p54", metadata={"is_linear_raw": True}))
    assert float(out_sh[32, 10].mean()) < 0.04  # Pitch-black background stays velvety black!
    assert float(out_sh[32, 48].mean()) > 0.30  # Subject shadow lifts cleanly!












































def test_phase60_capture_one_4zone_hdr_separation_local_contrast_and_black_pivot() -> None:
    """Verify Capture One Pro 4-Zone HDR: clean Whites/Midtones separation, highlight detail recovery,
    black-toe anchored Shadows, and true linear Black-Point toe pivot."""
    from app.core.recipe import BasicSettings, EditRecipe
    from app.pipeline.base import PipelineContext
    from app.pipeline.color_tone import ColorToneStage

    stage = ColorToneStage()
    # Build a synthetic linear 16-bit HDR test chart (128x128) with 4 distinct luminance bands:
    # Band 0 (rows 0..31): Pure/near-zero black (0.0005)
    # Band 1 (rows 32..63): Deep shadow (0.04)
    # Band 2 (rows 64..95): Portrait skin midtone (0.28)
    # Band 3 (rows 96..127): Overexposed highlight with subtle cloud texture (1.6 +/- 0.35)
    lin = np.zeros((128, 128, 3), dtype=np.float32)
    lin[0:32, :, :] = 0.0005
    lin[32:64, :, :] = 0.04
    lin[64:96, :, :] = 0.28
    xx = np.linspace(0, 8 * np.pi, 128, dtype=np.float32)
    tex = 1.6 + 0.35 * np.sin(xx)[None, :]
    lin[96:128, :, :] = tex[:, :, None]

    base_out = stage.run(lin.copy(), EditRecipe(), PipelineContext(metadata={"is_linear_raw": True}))

    # 1. Whites (+80) shifts extreme highlights strongly while leaving skin midtones (< 2% shift)
    wh_out = stage.run(
        lin.copy(),
        EditRecipe(basic=BasicSettings(whites=80.0)),
        PipelineContext(metadata={"is_linear_raw": True}),
    )
    mid_delta = abs(float(wh_out[72:88, 64, 0].mean() - base_out[72:88, 64, 0].mean()))
    assert mid_delta < 0.02, f"Whites +80 bled into skin midtones: delta={mid_delta:.4f}"

    # 2. Highlights (-100) recovers overexposed band while preserving local texture contrast
    hi_out = stage.run(
        lin.copy(),
        EditRecipe(basic=BasicSettings(highlights=-100.0)),
        PipelineContext(metadata={"is_linear_raw": True}),
    )
    assert float(hi_out[104:120, :, 0].mean()) < float(base_out[104:120, :, 0].mean()) - 0.08
    # Texture std in recovered highlight band must remain crisp (not flattened to zero)
    assert float(hi_out[104:120, :, 0].std()) > 0.025

    # 3. Shadows (+100) lifts Band 1 strongly while anchoring Band 0 (near-zero black) tightly
    sh_out = stage.run(
        lin.copy(),
        EditRecipe(basic=BasicSettings(shadows=100.0)),
        PipelineContext(metadata={"is_linear_raw": True}),
    )
    band1_lift = float(sh_out[40:56, 64, 0].mean() - base_out[40:56, 64, 0].mean())
    band0_lift = float(sh_out[8:24, 64, 0].mean() - base_out[8:24, 64, 0].mean())
    assert band1_lift > 0.10, f"Expected strong shadow lift, got {band1_lift:.4f}"
    assert band0_lift < 0.03, f"Black toe lifted too much (milky haze): {band0_lift:.4f}"

    # 4. Blacks (+80 / -80) genuinely lifts pure black and crushes deep blacks via linear toe pivot
    bl_up = stage.run(
        lin.copy(),
        EditRecipe(basic=BasicSettings(blacks=80.0)),
        PipelineContext(metadata={"is_linear_raw": True}),
    )
    bl_dn = stage.run(
        lin.copy(),
        EditRecipe(basic=BasicSettings(blacks=-80.0)),
        PipelineContext(metadata={"is_linear_raw": True}),
    )
    assert float(bl_up[8:24, 64, 0].mean()) > float(base_out[8:24, 64, 0].mean()) + 0.06
    assert float(bl_dn[40:56, 64, 0].mean()) < float(base_out[40:56, 64, 0].mean()) - 0.05


def test_phase64_1to1_full_preview_and_highres_proxy16(tmp_path: Path) -> None:
    """Verify /api/media/{id}/full-preview and /api/media/{id}/proxy16?maxEdge=6144 return full 1:1 resolution."""
    from PIL import Image

    src_img = tmp_path / "hi_res_sample.jpg"
    arr = np.full((2400, 3600, 3), 140, dtype=np.uint8)
    arr[600:1800, 900:2700, 0] = 220
    Image.fromarray(arr).save(src_img, quality=92)

    app = create_app(data_dir=tmp_path / "data_p64")
    client = TestClient(app)
    imp = client.post("/api/catalog/import", json={"paths": [str(src_img)]})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    assert len(items) == 1
    vc_id = items[0]["id"]

    # 1. Full 1:1 JPEG preview for Library Loupe returns native 3600x2400
    full_res = client.get(f"/api/media/{vc_id}/full-preview?maxEdge=6144")
    assert full_res.status_code == 200
    assert full_res.headers["content-type"] == "image/jpeg"
    assert int(full_res.headers["x-image-width"]) == 3600
    assert int(full_res.headers["x-image-height"]) == 2400

    # 2. High-res 16-bit proxy16 (>3200px) returns native 3600x2400 via RAM-safe 1:1 cache
    p16_res = client.get(f"/api/media/{vc_id}/proxy16?maxEdge=6144")
    assert p16_res.status_code == 200
    assert int(p16_res.headers["x-image-width"]) == 3600
    assert int(p16_res.headers["x-image-height"]) == 2400
    assert len(p16_res.content) == 3600 * 2400 * 4 * 2


def test_phase65_fit_2048_and_1to1_6144_color_parity(tmp_path: Path) -> None:
    """Verify Fit (2048px) and 1:1 HD (6144px) proxy16 buffers match in mean RGB color & exposure (<0.5% diff)."""
    from PIL import Image
    from app.core.raw_loader import load_proxy16_rgba_float16

    src_img = tmp_path / "parity_test.jpg"
    rng = np.random.default_rng(42)
    arr = np.zeros((2400, 3600, 3), dtype=np.uint8)
    arr[:, :, 0] = 185
    arr[:, :, 1] = 132
    arr[:, :, 2] = 98
    arr[400:1800, 600:2800] = np.clip(
        arr[400:1800, 600:2800].astype(np.int32) + rng.integers(-15, 16, size=(1400, 2200, 3)),
        0,
        255,
    ).astype(np.uint8)
    Image.fromarray(arr).save(src_img, quality=94)

    cache_dir = tmp_path / "cache_p65"
    w1, h1, b1, enc1 = load_proxy16_rgba_float16(src_img, cache_dir, "hash_p65", max_edge=2048)
    w2, h2, b2, enc2 = load_proxy16_rgba_float16(src_img, cache_dir, "hash_p65", max_edge=6144)

    assert enc1 == enc2 == "srgb"
    assert max(w1, h1) == 2048 and max(w2, h2) == 3600
    rgb1 = np.frombuffer(b1, dtype=np.float16).reshape(h1, w1, 4)[..., :3].astype(np.float32)
    rgb2 = np.frombuffer(b2, dtype=np.float16).reshape(h2, w2, 4)[..., :3].astype(np.float32)
    diff = np.abs(rgb1.mean(axis=(0, 1), dtype=np.float64) - rgb2.mean(axis=(0, 1), dtype=np.float64))
    assert float(diff.max()) < 0.005, f"Fit vs 1:1 mean RGB mismatch: {diff}"


def test_phase67_rgb16_transfer_and_warm_1to1_endpoint(tmp_path: Path) -> None:
    """Verify format=rgb16 returns 25% smaller 3-channel RGB16F buffer and warm-1to1 pre-populates RAM cache."""
    from PIL import Image

    src_img = tmp_path / "warm_test.jpg"
    arr = np.full((2400, 3600, 3), 120, dtype=np.uint8)
    arr[400:1800, 600:2800, 1] = 200
    Image.fromarray(arr).save(src_img, quality=92)

    app = create_app(data_dir=tmp_path / "data_p67")
    client = TestClient(app)
    imp = client.post("/api/catalog/import", json={"paths": [str(src_img)]})
    assert imp.status_code == 200
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    # 1. Pre-warm 1:1 into backend RAM without transferring pixels
    warm_res = client.post(f"/api/media/{vc_id}/warm-1to1?maxEdge=6144")
    assert warm_res.status_code == 200
    body = warm_res.json()
    assert body["ok"] is True
    assert body["width"] == 3600 and body["height"] == 2400

    # 2. Fetch format=rgb16 hits 3-channel RGB16F (25% smaller than RGBA16F)
    rgb_res = client.get(f"/api/media/{vc_id}/proxy16?maxEdge=6144&format=rgb16")
    assert rgb_res.status_code == 200
    assert rgb_res.headers["x-channels"] == "3"
    assert int(rgb_res.headers["x-image-width"]) == 3600
    assert int(rgb_res.headers["x-image-height"]) == 2400
    assert len(rgb_res.content) == 3600 * 2400 * 3 * 2


def test_phase68_bradford_wb_luminance_preservation_and_direction() -> None:
    """Verify Phase 68 Bradford LMS WB preserves Rec.709 luminance, shifts color in correct direction, and works end-to-end."""
    from app.pipeline.white_balance import apply_bradford_wb, compute_bradford_wb_matrix

    # 1. Identity at (0, 0)
    ident = compute_bradford_wb_matrix(0.0, 0.0)
    assert np.allclose(ident, np.eye(3, dtype=np.float32), atol=1e-6)

    # 2. Exact Rec.709 luminance preservation on neutral mid-grey across extreme Temp/Tint
    grey = np.full((8, 8, 3), 0.5, dtype=np.float32)
    luma_w = np.array([0.2126, 0.7152, 0.0722], dtype=np.float32)
    for temp, tint in [(60.0, 0.0), (-60.0, 0.0), (0.0, 50.0), (0.0, -50.0), (45.0, -35.0)]:
        out = apply_bradford_wb(grey, temp, tint)
        out_luma = float(np.dot(out[0, 0], luma_w))
        assert abs(out_luma - 0.5) < 1e-4, f"Luminance drifted for ({temp}, {tint}): {out_luma}"

    # 3. Directional correctness
    warm = apply_bradford_wb(grey, 40.0, 0.0)[0, 0]
    cool = apply_bradford_wb(grey, -40.0, 0.0)[0, 0]
    magenta = apply_bradford_wb(grey, 0.0, 40.0)[0, 0]
    green = apply_bradford_wb(grey, 0.0, -40.0)[0, 0]
    assert warm[0] > warm[2], f"Warm (+temp) should increase R over B: {warm}"
    assert cool[2] > cool[0], f"Cool (-temp) should increase B over R: {cool}"
    assert magenta[0] > magenta[1] and magenta[2] > magenta[1], f"Magenta (+tint) should lift R,B over G: {magenta}"
    assert green[1] > green[0] and green[1] > green[2], f"Green (-tint) should lift G over R,B: {green}"

    # 4. RawSettings supports shade & flash presets cleanly
    rec = EditRecipe()
    rec.raw.wbPreset = "shade"
    assert rec.raw.wbPreset == "shade"
    rec.raw.wbPreset = "flash"
    assert rec.raw.wbPreset == "flash"


def test_phase69_camera_as_shot_wb_extraction_and_headers(tmp_path: Path) -> None:
    """Verify Phase 69 in-camera As-Shot Kelvin/Tint estimation and proxy16 header behavior."""
    from PIL import Image
    from app.core.raw_loader import extract_camera_as_shot_wb
    from app.pipeline.white_balance import estimate_kelvin_tint_from_camera_wb

    daylight = [2.10, 1.0, 1.55, 1.0]

    # 1. Camera WB == Daylight WB -> D65 (~6500K, Tint 0)
    k_day, t_day = estimate_kelvin_tint_from_camera_wb(daylight, daylight) or (0, 999)
    assert 6350 <= k_day <= 6650, f"Expected D65 ~6500K, got {k_day}K"
    assert abs(t_day) <= 3, f"Expected neutral tint ~0, got {t_day}"

    # 2. Tungsten indoor light (low R multiplier, high B multiplier) -> < 3800K
    tungsten_wb = [1.15, 1.0, 2.95, 1.0]
    k_tung, _ = estimate_kelvin_tint_from_camera_wb(tungsten_wb, daylight) or (0, 0)
    assert k_tung < 3800, f"Expected Tungsten < 3800K, got {k_tung}K"

    # 3. Shade / cool light (high R multiplier, low B multiplier) -> > 7000K
    shade_wb = [2.35, 1.0, 1.32, 1.0]
    k_shade, _ = estimate_kelvin_tint_from_camera_wb(shade_wb, daylight) or (0, 0)
    assert k_shade > 7000, f"Expected Shade > 7000K, got {k_shade}K"

    # 4. Green Fluorescent light (camera boosts R & B over G -> positive Magenta tint)
    fluor_wb = [2.35, 1.0, 1.75, 1.0]
    _, t_fluor = estimate_kelvin_tint_from_camera_wb(fluor_wb, daylight) or (0, 0)
    assert t_fluor > 5, f"Expected positive Magenta tint for green fluorescent, got {t_fluor}"

    # 5. Non-RAW JPEG returns None and omits X-Camera-Wb-Kelvin header on /proxy16
    jpg_path = tmp_path / "non_raw_wb.jpg"
    Image.fromarray(np.full((128, 128, 3), 140, dtype=np.uint8)).save(jpg_path, quality=90)
    assert extract_camera_as_shot_wb(jpg_path) is None

    app = create_app(data_dir=tmp_path / "data_p69")
    client = TestClient(app)
    assert client.post("/api/catalog/import", json={"paths": [str(jpg_path)]}).status_code == 200
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]
    res = client.get(f"/api/media/{vc_id}/proxy16?maxEdge=512&format=rgb16")
    assert res.status_code == 200
    assert "x-camera-wb-kelvin" not in res.headers


def test_phase71_pro_masking_types_sky_portrait_depth_range_and_object(tmp_path: Path) -> None:
    """Verify Phase 71 18-type Lightroom Masking Suite (Sky, Portrait People, Depth, Range, GrabCut Object)."""
    import io
    from PIL import Image
    from app.core.recipe import LocalMaskLayer, MaskObjectBox, MaskRangeSettings
    from app.pipeline.local_masks import apply_local_masks, rasterize_mask_layer

    # Create a clear synthetic scene: blue sky top, dark background, bright orange center object
    arr = np.zeros((256, 256, 3), dtype=np.uint8)
    arr[:80, :, :] = [110, 175, 245]  # sky
    arr[80:, :, :] = [28, 32, 38]  # dark studio ground
    arr[110:210, 88:168, :] = [235, 130, 60]  # distinct center object
    img_path = tmp_path / "phase71_mask_scene.jpg"
    Image.fromarray(arr).save(img_path, quality=94)

    app = create_app(data_dir=tmp_path / "data_p71")
    client = TestClient(app)
    assert client.post("/api/catalog/import", json={"paths": [str(img_path)]}).status_code == 200
    vc_id = client.get("/api/catalog/items").json()["items"][0]["id"]

    # 1. Verify all new /ai-mask kinds return 200 PNG
    for kind in ("sky", "depth", "face_skin", "eyes", "eyebrows", "lips", "teeth"):
        r = client.get(f"/api/develop/{vc_id}/ai-mask?kind={kind}")
        assert r.status_code == 200, f"ai-mask kind={kind} failed: {r.status_code}"
        assert r.headers["content-type"].startswith("image/png")

    # 2. Verify POST /object-mask GrabCut segments the bright center object cleanly
    obj_res = client.post(
        f"/api/develop/{vc_id}/object-mask",
        json={"x": 0.30, "y": 0.39, "w": 0.40, "h": 0.47},
    )
    assert obj_res.status_code == 200
    assert obj_res.headers["content-type"].startswith("image/png")
    obj_img = np.asarray(Image.open(io.BytesIO(obj_res.content)).convert("L"), dtype=np.float32) / 255.0
    center_cov = float(obj_img[130:190, 108:148].mean())
    corner_bleed = float(obj_img[10:40, 10:40].mean())
    assert center_cov > 0.65, f"Expected GrabCut foreground > 0.65, got {center_cov}"
    assert corner_bleed < 0.15, f"Expected GrabCut background bleed < 0.15, got {corner_bleed}"

    # 3. Verify standalone color_range, luminance_range, ai_depth & ai_object in Python 16-bit pipeline
    img_f = arr.astype(np.float32) / 255.0
    depth_map = np.linspace(0.0, 1.0, 256, dtype=np.float32)[:, None] * np.ones((1, 256), dtype=np.float32)
    m_depth = LocalMaskLayer(
        id="m_depth",
        type="ai_depth",
        rangeMask=MaskRangeSettings(mode="off", lumaMin=0.6, lumaMax=1.0, lumaSmooth=0.1),
    )
    m_depth.adjustments.exposure = 1.0
    dm = rasterize_mask_layer(m_depth, 256, 256, ctx_masks={"depth": depth_map}, guide_rgb=img_f)
    assert float(dm[220:, :].mean()) > 0.8 and float(dm[:50, :].mean()) < 0.1

    m_luma = LocalMaskLayer(
        id="m_luma",
        type="luminance_range",
        rangeMask=MaskRangeSettings(mode="luminance", lumaMin=0.5, lumaMax=1.0, lumaSmooth=0.1),
    )
    m_luma.adjustments.exposure = -0.8
    out_luma = apply_local_masks(img_f, [m_luma])
    assert float(out_luma[:50, :].mean()) < float(img_f[:50, :].mean()) - 0.05

    m_obj = LocalMaskLayer(
        id="m_obj",
        type="ai_object",
        objectBox=MaskObjectBox(x=0.30, y=0.39, w=0.40, h=0.47),
    )
    om = rasterize_mask_layer(m_obj, 256, 256, guide_rgb=img_f)
    assert float(om[130:190, 108:148].mean()) > 0.65


def test_jpeg_camera_match_export_never_calls_rawpy(tmp_path: Path) -> None:
    """Regression: Exporting a camera JPEG with profile='camera_match' must never invoke rawpy/LibRaw."""
    from PIL import Image
    from app.core.camera_profiles import _extract_embedded_raw_preview, get_camera_profile_params

    jpg_path = tmp_path / "_DSC8121.JPG"
    Image.fromarray(np.full((128, 128, 3), 150, dtype=np.uint8)).save(jpg_path, quality=92)

    assert _extract_embedded_raw_preview(jpg_path) is None
    params = get_camera_profile_params("camera_match", src_path=jpg_path)
    assert params["lut256"] is None


def test_phase75_onnx_lru_vram_eviction_and_release(tmp_path: Path) -> None:
    """Verify Phase 75 Balanced GPU VRAM: max-2 LRU eviction, idle auto-unload, release_all & CUDA arena strategy."""
    import time
    from app.core.gpu_runtime import GpuConfig, build_ort_providers
    from app.models.registry import ModelRegistry

    # 1. CUDA provider enforces kSameAsRequested + HEURISTIC to prevent power-of-2 VRAM bloat
    chain = build_ort_providers(
        GpuConfig(preference="cuda"),
        ["CUDAExecutionProvider", "CPUExecutionProvider"],
    )
    cuda_entry = [p for p in chain if isinstance(p, tuple) and p[0] == "CUDAExecutionProvider"][0]
    assert cuda_entry[1]["arena_extend_strategy"] == "kSameAsRequested"
    assert cuda_entry[1]["cudnn_conv_algo_search"] == "HEURISTIC"

    # 2. LRU max_loaded_sessions=2 + idle unload + release_all_sessions
    reg = ModelRegistry(
        models_dir=tmp_path / "models_p75",
        config_dir=tmp_path / "cfg_p75",
        max_loaded_sessions=2,
        idle_unload_seconds=5.0,
    )
    now = time.monotonic()
    reg._sessions["m1"] = ("sess1", now - 10.0)  # stale (>5s)
    reg._sessions["m2"] = ("sess2", now)         # fresh
    evicted = reg.unload_idle_sessions()
    assert evicted == 1
    assert "m1" not in reg._sessions and "m2" in reg._sessions

    released = reg.release_all_sessions()
    assert released == 1
    assert len(reg._sessions) == 0


def test_phase76_pro_copy_move_safe_verify_xmp_backup_and_source_folder(tmp_path: Path, monkeypatch) -> None:
    """Verify Phase 76: EXIF capture_time fix, Preserve Source Folder, Safe Verified Move + XMP, Backup, and Conflict Modes."""
    from datetime import datetime
    from app.core.import_queue import _resolve_capture_date, prepare_destination_file

    # 1. _resolve_capture_date reads capture_time (snake_case) from extract_exif cleanly
    dummy = tmp_path / "dummy.jpg"
    dummy.write_bytes(b"abc")
    monkeypatch.setattr(
        "app.core.import_queue.extract_exif",
        lambda _p: {"capture_time": "2025:08:19 14:30:00"},
    )
    dt = _resolve_capture_date(dummy)
    assert (dt.year, dt.month, dt.day) == (2025, 8, 19)

    # 2. Safe Verified Move + Preserve Source Folder + Custom Rename + Sidecar .xmp + Second Copy Backup
    src_folder = tmp_path / "CamA_Card1"
    src_folder.mkdir()
    src_photo = src_folder / "DSC_1001.jpg"
    src_xmp = src_folder / "DSC_1001.xmp"
    src_photo.write_bytes(b"RAW_PHOTO_PAYLOAD_1234567890")
    src_xmp.write_text("<x:xmpmeta>star=5</x:xmpmeta>", encoding="utf-8")

    dest_root = tmp_path / "StudioDest"
    backup_root = tmp_path / "BackupDrive"

    dest_path = prepare_destination_file(
        src_path=src_photo,
        import_mode="move",
        destination_dir=str(dest_root),
        organize_by="source_folder",
        rename_mode="custom",
        rename_template="{custom}_{seq}",
        custom_name="Wedding",
        seq_num=1,
        conflict_mode="unique",
        backup_dir=str(backup_root),
    )

    assert dest_path == dest_root / "CamA_Card1" / "Wedding_001.jpg"
    assert dest_path.exists()
    assert dest_path.read_bytes() == b"RAW_PHOTO_PAYLOAD_1234567890"
    assert not src_photo.exists()

    # Sidecar .xmp moved and renamed to match destination photo
    dest_xmp = dest_root / "CamA_Card1" / "Wedding_001.xmp"
    assert dest_xmp.exists()
    assert "star=5" in dest_xmp.read_text(encoding="utf-8")
    assert not src_xmp.exists()

    # Second Copy Backup saved under BackupRoot/Imported_YYYY-MM-DD/<original> BEFORE move deleted source
    today_folder = backup_root / f"Imported_{datetime.now().strftime('%Y-%m-%d')}"
    assert (today_folder / "DSC_1001.jpg").read_bytes() == b"RAW_PHOTO_PAYLOAD_1234567890"
    assert "star=5" in (today_folder / "DSC_1001.xmp").read_text(encoding="utf-8")

    # 3. Conflict Modes: unique, skip, overwrite
    c_src = tmp_path / "conflict_src"
    c_src.mkdir()
    c_dest = tmp_path / "conflict_dest"
    c_dest.mkdir()

    existing = c_dest / "same.jpg"
    existing.write_bytes(b"ORIGINAL_DEST")

    new_file = c_src / "same.jpg"
    new_file.write_bytes(b"NEW_PAYLOAD")

    # unique -> same_1.jpg
    p_unique = prepare_destination_file(
        src_path=new_file,
        import_mode="copy",
        destination_dir=str(c_dest),
        organize_by="flat",
        conflict_mode="unique",
    )
    assert p_unique.name == "same_1.jpg"
    assert p_unique.read_bytes() == b"NEW_PAYLOAD"
    assert existing.read_bytes() == b"ORIGINAL_DEST"

    # skip -> keeps ORIGINAL_DEST untouched
    p_skip = prepare_destination_file(
        src_path=new_file,
        import_mode="copy",
        destination_dir=str(c_dest),
        organize_by="flat",
        conflict_mode="skip",
    )
    assert p_skip == existing
    assert existing.read_bytes() == b"ORIGINAL_DEST"

    # overwrite -> replaces ORIGINAL_DEST with NEW_PAYLOAD
    p_over = prepare_destination_file(
        src_path=new_file,
        import_mode="copy",
        destination_dir=str(c_dest),
        organize_by="flat",
        conflict_mode="overwrite",
    )
    assert p_over == existing
    assert existing.read_bytes() == b"NEW_PAYLOAD"


def test_phase77_mobile_ai_offload_endpoint(tmp_path: Path) -> None:
    """Verify Phase 77 Hybrid Mobile AI Offload endpoint processes JPEG and returns valid JPEG."""
    from PIL import Image
    import io as _io

    app = create_app(data_dir=tmp_path / "app_data_p77")
    client = TestClient(app)

    src_buf = _io.BytesIO()
    Image.fromarray(np.full((96, 96, 3), 120, dtype=np.uint8)).save(src_buf, format="JPEG", quality=90)
    src_bytes = src_buf.getvalue()

    for mode in ("portrait_retouch", "ai_denoise", "relight"):
        res = client.post(
            "/api/mobile/offload-ai",
            files={"file": ("mobile_shot.jpg", src_bytes, "image/jpeg")},
            data={"mode": mode, "strength": "0.55"},
        )
        assert res.status_code == 200
        assert res.headers["content-type"].startswith("image/jpeg")
        out_img = Image.open(_io.BytesIO(res.content))
        assert out_img.size == (96, 96)
