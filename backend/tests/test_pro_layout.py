from __future__ import annotations

from pathlib import Path

from PIL import Image

from app.core.layout_renderer import (
    ProLayoutTemplateStore,
    export_pro_layout_document,
    render_pro_layout_page,
)


def _sample_doc(item_id: str | None = None) -> dict:
    return {
        "id": "doc_test",
        "name": "Test Layout",
        "presetId": "ig_4x5",
        "widthPx": 800,
        "heightPx": 1000,
        "dpi": 300,
        "showBleed": False,
        "showCenterFold": False,
        "pages": [
            {
                "id": "pg_1",
                "name": "Cover",
                "bgColor": "#14161b",
                "bgGradient": "#14161b,#2e1065",
                "elements": [
                    {
                        "id": "ph_1",
                        "name": "Hero",
                        "type": "photo",
                        "x": 0.1,
                        "y": 0.1,
                        "w": 0.8,
                        "h": 0.65,
                        "rotationDeg": 4.0,
                        "opacity": 1.0,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 1,
                        "itemId": item_id,
                        "panX": 0.15,
                        "panY": -0.1,
                        "zoom": 1.35,
                        "radiusPx": 16,
                        "borderWidth": 4,
                        "borderColor": "#ffffff",
                        "shadow": True,
                    },
                    {
                        "id": "sh_1",
                        "name": "Accent Bar",
                        "type": "shape",
                        "x": 0.25,
                        "y": 0.78,
                        "w": 0.5,
                        "h": 0.015,
                        "rotationDeg": 0.0,
                        "opacity": 0.9,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 2,
                        "shapeKind": "rect",
                        "fillColor": "#f8fafc",
                        "strokeColor": "transparent",
                        "strokeWidth": 0,
                        "radiusPx": 4,
                    },
                    {
                        "id": "tx_1",
                        "name": "Title",
                        "type": "text",
                        "x": 0.1,
                        "y": 0.81,
                        "w": 0.8,
                        "h": 0.09,
                        "rotationDeg": 0.0,
                        "opacity": 1.0,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 3,
                        "text": "LUMINA MAGAZINE",
                        "fontFamily": "serif",
                        "fontSizePct": 5.0,
                        "fontWeight": "bold",
                        "letterSpacing": 4.0,
                        "color": "#ffffff",
                        "align": "center",
                    },
                    {
                        "id": "ex_1",
                        "name": "EXIF",
                        "type": "exif",
                        "x": 0.1,
                        "y": 0.91,
                        "w": 0.8,
                        "h": 0.05,
                        "rotationDeg": 0.0,
                        "opacity": 0.85,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 4,
                        "sourceItemId": item_id,
                        "color": "#cbd5e1",
                        "fontSizePct": 1.8,
                        "align": "center",
                        "showCamera": True,
                        "showLens": True,
                        "showExposure": True,
                    },
                ],
            },
            {
                "id": "pg_2",
                "name": "Page 2",
                "bgColor": "#ffffff",
                "elements": [],
            },
        ],
    }


def test_render_and_export_pro_layout_jpeg_png_pdf(tmp_path: Path) -> None:
    # Create a real synthetic photo on disk
    src_jpg = tmp_path / "portrait.jpg"
    Image.new("RGB", (600, 800), (190, 140, 120)).save(src_jpg, format="JPEG", quality=92)
    fake_item = {
        "id": "vc_1",
        "filePath": str(src_jpg),
        "fileName": "portrait.jpg",
        "fileHash": "hash_p1",
        "cameraModel": "Canon EOS R5",
        "lensModel": "RF 50mm f/1.2L",
        "focalLength": 50,
        "aperture": 1.4,
        "shutter": "1/500",
        "iso": 100,
        "recipe": {},
    }
    doc = _sample_doc("vc_1")

    page_img = render_pro_layout_page(doc["pages"][0], 800, 1000, {"vc_1": fake_item})
    assert page_img.size == (800, 1000)

    # Export JPEG (2 pages -> 2 files)
    res_jpg = export_pro_layout_document(
        doc, fmt="jpeg", quality=92, output_dir=tmp_path / "out_jpg", prefix="Shoot", items_by_id={"vc_1": fake_item}
    )
    assert res_jpg["pageCount"] == 2
    assert len(res_jpg["outputs"]) == 2
    assert all(Path(p).exists() and Path(p).stat().st_size > 1000 for p in res_jpg["outputs"])

    # Export PNG
    res_png = export_pro_layout_document(
        doc, fmt="png", output_dir=tmp_path / "out_png", prefix="Shoot", items_by_id={"vc_1": fake_item}
    )
    assert len(res_png["outputs"]) == 2
    assert all(p.endswith(".png") and Path(p).exists() for p in res_png["outputs"])

    # Export Multi-Page PDF Book (2 pages -> 1 PDF file)
    res_pdf = export_pro_layout_document(
        doc, fmt="pdf", output_dir=tmp_path / "out_pdf", prefix="Book", items_by_id={"vc_1": fake_item}
    )
    assert len(res_pdf["outputs"]) == 1
    pdf_path = Path(res_pdf["outputs"][0])
    assert pdf_path.suffix == ".pdf" and pdf_path.exists()
    assert pdf_path.read_bytes().startswith(b"%PDF")


def test_pro_layout_template_store_strips_photo_ids_and_persists(tmp_path: Path) -> None:
    store_file = tmp_path / "layout_templates.json"
    store = ProLayoutTemplateStore(store_file)
    assert store.list_templates() == []

    saved = store.save_template("Wedding Cover", _sample_doc("vc_secret_99"))
    assert saved["name"] == "Wedding Cover"
    # Photo & EXIF item IDs must be stripped so template is reusable on any shoot
    els = saved["document"]["pages"][0]["elements"]
    assert els[0]["itemId"] is None
    assert els[3]["sourceItemId"] is None

    # Reload from disk
    store2 = ProLayoutTemplateStore(store_file)
    listed = store2.list_templates()
    assert len(listed) == 1
    assert listed[0]["id"] == saved["id"]

    assert store2.delete_template(saved["id"]) is True
    assert store2.list_templates() == []


def test_pro_layout_v2_assets_fonts_projects_masks_and_crop_marks(tmp_path: Path) -> None:
    import io
    from app.core.layout_assets import BrandAssetStore, ProLayoutProjectStore, SystemFontScanner

    # 1. SystemFontScanner finds Windows fonts safely
    scanner = SystemFontScanner()
    fonts = scanner.list_fonts()
    assert isinstance(fonts, list)
    assert len(fonts) > 0
    first_font = fonts[0]
    assert scanner.resolve_font_path(first_font["id"]) is not None
    assert scanner.resolve_font_path("invalid_id_traversal/../../etc") is None

    # 2. BrandAssetStore upload / resolve / delete
    asset_store = BrandAssetStore(tmp_path)
    buf = io.BytesIO()
    Image.new("RGBA", (120, 60), (255, 200, 40, 220)).save(buf, format="PNG")
    saved_asset = asset_store.save_asset("studio_logo.png", buf.getvalue())
    assert saved_asset["width"] == 120 and saved_asset["height"] == 60
    assert asset_store.get_asset_path(saved_asset["id"]) is not None
    assert len(asset_store.list_assets()) == 1

    # 3. ProLayoutProjectStore preserves itemId (unlike templates)
    proj_store = ProLayoutProjectStore(tmp_path / "projects.json")
    doc = _sample_doc("vc_keep_me")
    saved_proj = proj_store.save_project("Wedding Album 01", doc)
    assert saved_proj["document"]["pages"][0]["elements"][0]["itemId"] == "vc_keep_me"
    assert len(proj_store.list_projects()) == 1
    assert proj_store.delete_project(saved_proj["id"]) is True

    # 4. Render Photo Masks (arch, circle, polaroid), Text Stroke+Shadow, Brand Logo with Tint,
    #    Background Modes (blur_photo, texture) & Print Crop Marks
    src_jpg = tmp_path / "sample.jpg"
    Image.new("RGB", (600, 800), (170, 120, 110)).save(src_jpg, format="JPEG", quality=92)
    fake_item = {"id": "vc_1", "filePath": str(src_jpg), "fileName": "sample.jpg", "fileHash": "h1", "recipe": {}}

    v2_doc = {
        "id": "doc_v2",
        "name": "V2 Test",
        "presetId": "album_spread_2x1",
        "widthPx": 800,
        "heightPx": 400,
        "dpi": 300,
        "showBleed": True,
        "showCenterFold": True,
        "pages": [
            {
                "id": "pg_v2_1",
                "name": "Spread",
                "bgMode": "texture",
                "bgColor": "#f7f3ec",
                "bgTexture": "linen",
                "elements": [
                    {
                        "id": "ph_arch",
                        "name": "Arch",
                        "type": "photo",
                        "x": 0.05,
                        "y": 0.1,
                        "w": 0.25,
                        "h": 0.8,
                        "rotationDeg": 0,
                        "opacity": 1,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 1,
                        "itemId": "vc_1",
                        "panX": 0,
                        "panY": 0,
                        "zoom": 1,
                        "maskShape": "arch",
                        "radiusPx": 0,
                        "borderWidth": 0,
                        "borderColor": "#ffffff",
                        "shadow": True,
                    },
                    {
                        "id": "ph_pol",
                        "name": "Polaroid",
                        "type": "photo",
                        "x": 0.35,
                        "y": 0.1,
                        "w": 0.28,
                        "h": 0.8,
                        "rotationDeg": -3,
                        "opacity": 1,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 2,
                        "itemId": "vc_1",
                        "panX": 0,
                        "panY": 0,
                        "zoom": 1,
                        "maskShape": "polaroid",
                        "radiusPx": 0,
                        "borderWidth": 0,
                        "borderColor": "#ffffff",
                        "shadow": True,
                    },
                    {
                        "id": "tx_styled",
                        "name": "Styled",
                        "type": "text",
                        "x": 0.65,
                        "y": 0.15,
                        "w": 0.3,
                        "h": 0.3,
                        "rotationDeg": 0,
                        "opacity": 1,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 3,
                        "text": "สวัสดี Studio",
                        "fontFamily": "sans",
                        "fontId": first_font["id"],
                        "fontSizePct": 6.0,
                        "fontWeight": "bold",
                        "letterSpacing": 2.0,
                        "lineHeight": 1.3,
                        "color": "#ffffff",
                        "align": "center",
                        "strokeWidth": 3,
                        "strokeColor": "#111111",
                        "shadow": True,
                        "shadowColor": "#000000",
                    },
                    {
                        "id": "img_logo",
                        "name": "Logo",
                        "type": "image",
                        "assetId": saved_asset["id"],
                        "tintColor": "#ffffff",
                        "x": 0.72,
                        "y": 0.65,
                        "w": 0.2,
                        "h": 0.2,
                        "rotationDeg": 0,
                        "opacity": 0.85,
                        "locked": False,
                        "hidden": False,
                        "zIndex": 4,
                    },
                ],
            },
            {
                "id": "pg_v2_2",
                "name": "BlurBg",
                "bgMode": "blur_photo",
                "bgColor": "#0f172a",
                "bgPhotoItemId": "vc_1",
                "bgOverlayOpacity": 0.4,
                "elements": [],
            },
        ],
    }

    out = export_pro_layout_document(
        v2_doc,
        fmt="png",
        output_dir=tmp_path / "v2_crop",
        prefix="ProV2",
        items_by_id={"vc_1": fake_item},
        font_scanner=scanner,
        brand_asset_store=asset_store,
        include_crop_marks=True,
    )
    assert out["pageCount"] == 2
    with Image.open(out["outputs"][0]) as im:
        # Slug (0.25 in @ 300 DPI = 75px each side) expands 800x400 -> 950x550
        assert im.size == (950, 550)

    assert asset_store.delete_asset(saved_asset["id"]) is True


def test_pro_layout_v3_photoshop_blend_modes_flip_and_fx_shadow() -> None:
    import numpy as np

    base_page = {
        "id": "pg_blend",
        "name": "BlendTest",
        "bgColor": "#64789a",
        "elements": [
            {
                "id": "sh_1",
                "name": "Rect",
                "type": "shape",
                "x": 0.2,
                "y": 0.2,
                "w": 0.6,
                "h": 0.6,
                "rotationDeg": 0,
                "opacity": 0.85,
                "flipX": True,
                "flipY": True,
                "blendMode": "normal",
                "fxShadow": {
                    "enabled": True,
                    "offsetX": 8,
                    "offsetY": 10,
                    "blur": 12,
                    "color": "#000000",
                    "opacity": 0.6,
                },
                "locked": False,
                "hidden": False,
                "zIndex": 1,
                "shapeKind": "rect",
                "fillColor": "#e06040",
                "strokeColor": "transparent",
                "strokeWidth": 0,
                "radiusPx": 10,
            }
        ],
    }

    normal_img = np.array(render_pro_layout_page(base_page, 320, 320, {}), dtype=np.int16)
    for mode in ("multiply", "screen", "overlay", "soft-light", "darken", "lighten"):
        page_m = {
            **base_page,
            "elements": [{**base_page["elements"][0], "blendMode": mode}],
        }
        blended = np.array(render_pro_layout_page(page_m, 320, 320, {}), dtype=np.int16)
        assert blended.shape == (320, 320, 3)
        # Every non-normal blend mode should visibly differ from normal on mid-gray bg + colored rect
        assert int(np.abs(blended - normal_img).max()) > 5, f"Blend mode {mode} had no effect"


def test_pro_layout_v4_pro_typography_effects_300dpi() -> None:
    import numpy as np

    page = {
        "id": "pg_typo",
        "name": "TypoTest",
        "bgColor": "#0f172a",
        "elements": [
            {
                "id": "tx_grad_glow",
                "name": "Neon Gold",
                "type": "text",
                "x": 0.08,
                "y": 0.05,
                "w": 0.84,
                "h": 0.22,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 1,
                "text": "lumina gold",
                "textCase": "upper",
                "fontFamily": "serif",
                "fontWeight": "bold",
                "fontStyle": "italic",
                "underline": True,
                "fontSizePct": 7.0,
                "letterSpacing": 4,
                "color": "#fde047",
                "textGradient": "#fef08a,#b45309",
                "textGradientAngle": 145,
                "glowColor": "#f59e0b",
                "glowBlur": 14,
                "align": "center",
                "verticalAlign": "middle",
            },
            {
                "id": "tx_3d_double",
                "name": "Retro 3D",
                "type": "text",
                "x": 0.08,
                "y": 0.3,
                "w": 0.84,
                "h": 0.22,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 2,
                "text": "RETRO POP",
                "fontFamily": "sans",
                "fontWeight": "bold",
                "strikethrough": True,
                "fontSizePct": 7.0,
                "letterSpacing": 2,
                "color": "#38bdf8",
                "strokeWidth": 3,
                "strokeColor": "#0f172a",
                "outerStrokeWidth": 6,
                "outerStrokeColor": "#ffffff",
                "extrudeDepth": 10,
                "extrudeColor": "#e11d48",
                "align": "center",
            },
            {
                "id": "tx_curve",
                "name": "Arched",
                "type": "text",
                "x": 0.1,
                "y": 0.56,
                "w": 0.65,
                "h": 0.35,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 3,
                "text": "PORTRAIT CLUB",
                "fontFamily": "serif",
                "fontWeight": "bold",
                "fontSizePct": 4.8,
                "letterSpacing": 4,
                "color": "#fef3c7",
                "curveDeg": 60,
                "align": "center",
            },
            {
                "id": "tx_vert",
                "name": "Vertical Badge",
                "type": "text",
                "x": 0.8,
                "y": 0.3,
                "w": 0.14,
                "h": 0.6,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 4,
                "text": "TOKYO",
                "fontFamily": "sans",
                "fontWeight": "bold",
                "verticalText": True,
                "fontSizePct": 4.0,
                "letterSpacing": 2,
                "color": "#ffffff",
                "bgColor": "#1e293b",
                "bgOpacity": 0.9,
                "bgRadius": 16,
                "bgPadding": 10,
                "align": "center",
            },
        ],
    }

    img = render_pro_layout_page(page, 600, 600, {})
    assert img.size == (600, 600)
    arr = np.array(img, dtype=np.int16)
    # Confirm bright rendered typography pixels exist well above the #0f172a dark slate background
    assert int(arr.max()) > 210


def test_pro_layout_v5_3d_cinema_typography_300dpi() -> None:
    import numpy as np

    page = {
        "id": "pg_3d",
        "name": "3DCinemaTest",
        "bgColor": "#1e3a8a",
        "elements": [
            {
                "id": "tx_tropical",
                "name": "Tropical Crush 3D",
                "type": "text",
                "x": 0.08,
                "y": 0.08,
                "w": 0.84,
                "h": 0.36,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 1,
                "text": "TROPICAL",
                "fontFamily": "sans",
                "fontWeight": "bold",
                "fontSizePct": 8.0,
                "letterSpacing": 2,
                "color": "#fde047",
                "textGradient": "#fef08a,#f59e0b",
                "textGradientAngle": 180,
                "innerBevel": 6,
                "strokeWidth": 1.5,
                "strokeColor": "#d97706",
                "strokeStyle": "round",
                "extrudeDepth": 9,
                "extrudeColor": "#ea580c",
                "extrudeEndColor": "#9a3412",
                "extrudeAngle": 120,
                "outerStrokeWidth": 10,
                "outerStrokeColor": "#0284c7",
                "backingExtrudeDepth": 10,
                "backingExtrudeColor": "#0c4a6e",
                "dieCutWidth": 5,
                "dieCutColor": "#ffffff",
                "slantDeg": -5,
                "shadow": True,
                "align": "center",
            },
            {
                "id": "tx_bini",
                "name": "BiNi Chrome 3D",
                "type": "text",
                "x": 0.08,
                "y": 0.52,
                "w": 0.84,
                "h": 0.38,
                "rotationDeg": 0,
                "opacity": 1,
                "locked": False,
                "hidden": False,
                "zIndex": 2,
                "text": "BiNi",
                "fontFamily": "sans",
                "fontWeight": "bold",
                "fontSizePct": 9.0,
                "letterSpacing": 2,
                "color": "#fdf2f8",
                "textGradient": "#ffffff,#f472b6",
                "textGradientAngle": 165,
                "innerBevel": 8,
                "strokeWidth": 1.2,
                "strokeColor": "#fbcfe8",
                "strokeStyle": "round",
                "extrudeDepth": 14,
                "extrudeColor": "#d946ef",
                "extrudeEndColor": "#4c1d95",
                "extrudeAngle": 125,
                "glowColor": "#e879f9",
                "glowBlur": 14,
                "slantDeg": -10,
                "align": "center",
            },
        ],
    }

    img = render_pro_layout_page(page, 640, 640, {})
    assert img.size == (640, 640)
    arr = np.array(img, dtype=np.int16)
    assert int(arr.max()) > 235
