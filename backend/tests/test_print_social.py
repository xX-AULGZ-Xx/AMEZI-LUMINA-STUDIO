"""Tests for Phase 99 Print & Social Studio v2 (Camera EXIF Frame, Social Collage & Story, Multi-page/Slide preview)."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image

from app.core.print_studio import format_exif_stamp, format_exposure_line, render_framed_photo, render_social_collage
from app.main import create_app


def _make_sample_jpg(path: Path, color: tuple[int, int, int], size: tuple[int, int] = (320, 240)) -> None:
    Image.new("RGB", size, color).save(path, format="JPEG", quality=92)


def test_camera_exif_frame_and_social_collage_templates(tmp_path: Path) -> None:
    photo = Image.new("RGB", (600, 400), (80, 120, 180))
    logo_path = tmp_path / "logo.png"
    Image.new("RGBA", (120, 40), (255, 255, 255, 220)).save(logo_path, format="PNG")

    item = {
        "fileName": "DSC00123.ARW",
        "exif": {
            "cameraModel": "SONY ILCE-7M4",
            "lensModel": "FE 50mm F1.4 GM",
            "focalLength": "50",
            "aperture": "1.4",
            "shutterSpeed": "1/500s",
            "iso": 100,
        },
    }

    framed = render_framed_photo(
        photo,
        item,
        frame_style="camera_exif",
        bg_color="#ffffff",
        border_scale=1.0,
        caption="AMEZI STUDIO",
        show_exif=True,
        aspect_target="4:5",
        drop_shadow=True,
        corner_radius=12,
        font_scale=1.1,
        logo_path=str(logo_path),
        accent_color="#e11d48",
    )
    assert framed.mode == "RGB"
    assert framed.width > 600
    assert abs((framed.width / framed.height) - 0.8) < 0.02

    # All 5 collage templates across 9:16 and 4:5
    imgs = [
        Image.new("RGB", (400, 300), (220, 80, 80)),
        Image.new("RGB", (300, 400), (80, 200, 100)),
        Image.new("RGB", (400, 400), (80, 120, 220)),
        Image.new("RGB", (400, 300), (200, 180, 60)),
    ]
    for tmpl in ("two_up_v", "two_up_h", "four_cut_strip", "editorial_trio", "grid_2x2"):
        out = render_social_collage(
            imgs,
            template=tmpl,
            aspect="9:16" if tmpl == "four_cut_strip" else "4:5",
            bg_color="#141518",
            margin_pct=5.0,
            gutter_pct=2.5,
            corner_radius=12,
            drop_shadow=True,
            caption="AMEZI LUMINA",
            font_scale=1.0,
            logo_path=str(logo_path),
            preview=True,
        )
        assert out.mode == "RGB"
        assert out.width >= 600 and out.height >= 800


def test_print_studio_v2_preview_headers_and_collage_export(tmp_path: Path) -> None:
    data_dir = tmp_path / "data"
    src_dir = tmp_path / "photos"
    out_dir = tmp_path / "exports"
    src_dir.mkdir(parents=True, exist_ok=True)

    paths: list[str] = []
    for i, col in enumerate([(200, 60, 60), (60, 180, 80), (60, 100, 220), (210, 170, 50), (160, 80, 200)]):
        p = src_dir / f"IMG_{i:04d}.jpg"
        _make_sample_jpg(p, col)
        paths.append(str(p))

    app = create_app(data_dir=data_dir)
    client = TestClient(app)

    imp = client.post("/api/catalog/import", json={"paths": paths})
    assert imp.status_code == 200
    items = client.get("/api/catalog/items").json()["items"]
    ids = [it["id"] for it in items]
    assert len(ids) == 5

    # 1. Contact Sheet multi-page preview (2x2 = 4 per page -> 5 photos = 2 pages)
    prev_p2 = client.post(
        "/api/print/preview",
        json={"mode": "contact_sheet", "itemIds": ids, "rows": 2, "cols": 2, "previewPage": 2},
    )
    assert prev_p2.status_code == 200
    assert prev_p2.headers.get("X-Print-Total-Pages") == "2"
    assert len(prev_p2.content) > 500

    # 2. Carousel slide-by-slide preview
    prev_s2 = client.post(
        "/api/print/preview",
        json={"mode": "carousel", "itemIds": ids[:1], "slideCount": 4, "previewSlide": 2},
    )
    assert prev_s2.status_code == 200
    assert prev_s2.headers.get("X-Print-Total-Slides") == "4"

    # 3. Collage preview + export
    prev_col = client.post(
        "/api/print/preview",
        json={
            "mode": "collage",
            "itemIds": ids[:4],
            "collageTemplate": "four_cut_strip",
            "collageAspect": "9:16",
            "cornerRadius": 12,
            "dropShadow": True,
        },
    )
    assert prev_col.status_code == 200
    import json as _json
    layout_hdr = _json.loads(prev_col.headers["X-Print-Collage-Layout"])
    assert layout_hdr["canvasW"] > 0 and layout_hdr["canvasH"] > 0
    assert len(layout_hdr["slots"]) == 4

    exp_col = client.post(
        "/api/print/export",
        json={
            "mode": "collage",
            "itemIds": ids[:4],
            "outputDir": str(out_dir),
            "outputName": "TestStrip",
            "collageTemplate": "four_cut_strip",
            "collageAspect": "9:16",
            "collageFormat": "jpeg",
        },
    )
    assert exp_col.status_code == 200
    body = exp_col.json()
    assert body["ok"] is True
    assert body["count"] == 1
    assert Path(body["files"][0]).exists()


def test_top_level_catalog_exif_formatting_center_layout_and_overrides() -> None:
    # Real catalog item shape: EXIF keys live at top level (not nested under "exif")
    catalog_item = {
        "fileName": "DSC00999.ARW",
        "cameraModel": "ILCE-7M4",
        "lensModel": "FE 50mm F1.4 GM",
        "focalLength": 50.0,
        "aperture": 4.0,
        "shutter": "1/500",
        "iso": 200,
        "captureTime": "2026:12:08 14:15:00",
    }
    assert format_exposure_line(catalog_item) == "50mm  f/4  1/500s  ISO 200"
    stamp = format_exif_stamp(
        catalog_item,
        show_camera=True,
        show_lens=True,
        show_exposure=True,
        show_date=True,
        custom_camera="LEICA Q3",
    )
    assert "LEICA Q3" in stamp
    assert "FE 50mm F1.4 GM" in stamp
    assert "50mm · f/4 · 1/500s · ISO 200" in stamp
    assert "2026.12.08" in stamp

    photo = Image.new("RGB", (600, 400), (90, 110, 140))
    centered = render_framed_photo(
        photo,
        catalog_item,
        frame_style="camera_exif",
        exif_layout="center",
        show_exif=True,
        show_date=True,
        custom_camera="LEICA Q3",
        custom_lens="Summilux 28mm f/1.7",
    )
    assert centered.mode == "RGB"
    assert centered.height > 400


def test_all_12_frame_styles_render_cleanly() -> None:
    photo = Image.new("RGB", (600, 400), (110, 145, 190))
    catalog_item = {
        "fileName": "A7M4_001.ARW",
        "cameraModel": "SONY ILCE-7M4",
        "lensModel": "FE 35mm F1.4 GM",
        "focalLength": 35.0,
        "aperture": 1.4,
        "shutter": "1/1000",
        "iso": 100,
        "captureTime": "2026:12:08 14:30:00",
    }
    styles = [
        "camera_exif",
        "glass_blur",
        "ambient_edge",
        "polaroid",
        "instax_wide",
        "film_35mm",
        "film_120",
        "cinema_239",
        "magazine_cover",
        "gallery_mat",
        "double_hairline",
        "minimal_thin",
    ]
    for style in styles:
        out = render_framed_photo(
            photo,
            catalog_item,
            frame_style=style,
            bg_color="#ffffff",
            caption="AMEZI STUDIO",
            show_exif=True,
            show_date=True,
            aspect_target="4:5",
            drop_shadow=True,
            corner_radius=8,
            font_scale=1.0,
        )
        assert out.mode == "RGB", f"{style} should return RGB"
        assert out.width >= 600 and out.height >= 400, f"{style} dimensions invalid: {out.size}"
        assert abs((out.width / out.height) - 0.8) < 0.02, f"{style} 4:5 pad mismatch: {out.size}"


def test_all_12_collage_templates_bg_modes_and_top_safe_fit() -> None:
    imgs = [
        Image.new("RGB", (400, 600), (200, 90, 90)),
        Image.new("RGB", (600, 400), (80, 180, 110)),
        Image.new("RGB", (400, 400), (80, 120, 210)),
        Image.new("RGB", (500, 400), (210, 170, 60)),
        Image.new("RGB", (400, 500), (160, 90, 190)),
        Image.new("RGB", (450, 450), (90, 190, 200)),
        Image.new("RGB", (400, 600), (180, 120, 80)),
        Image.new("RGB", (600, 400), (120, 150, 90)),
        Image.new("RGB", (400, 400), (140, 100, 160)),
    ]
    templates = [
        "four_cut_strip",
        "three_cut_strip",
        "two_up_v",
        "two_up_h",
        "triptych_h",
        "editorial_trio",
        "hero_top_2",
        "hero_top_3",
        "grid_2x2",
        "grid_2x3",
        "grid_3x3",
        "editorial_overlap",
    ]
    for idx, tmpl in enumerate(templates):
        bg_mode = ("solid", "glass_blur", "ambient")[idx % 3]
        fit_mode = ("cover_top", "cover_center", "contain")[idx % 3]
        aspect = ("9:16", "4:5", "4:6", "6:4", "1:1", "16:9")[idx % 6]
        out = render_social_collage(
            imgs,
            template=tmpl,
            aspect=aspect,
            bg_color="#181a1f",
            bg_mode=bg_mode,
            fit_mode=fit_mode,
            margin_pct=5.0,
            gutter_pct=2.0,
            corner_radius=10,
            drop_shadow=True,
            cell_border_px=3,
            header_title="AMEZI EVENT 2026",
            caption="AMEZI LUMINA STUDIO",
            exif_text="SONY ILCE-7M4 · 35mm · f/1.4 · 1/500s · ISO 100",
            preview=True,
        )
        assert out.mode == "RGB", f"{tmpl} should return RGB"
        assert out.width >= 600 and out.height >= 600, f"{tmpl} invalid size: {out.size}"


def test_collage_per_slot_pan_and_zoom_offsets() -> None:
    from PIL import ImageChops, ImageDraw

    # Create a 4-quadrant high-contrast photo so panning/zooming changes visible pixels
    quad = Image.new("RGB", (600, 400), (20, 20, 20))
    d = ImageDraw.Draw(quad)
    d.rectangle([0, 0, 300, 200], fill=(230, 50, 50))      # top-left red
    d.rectangle([300, 0, 600, 200], fill=(50, 220, 80))    # top-right green
    d.rectangle([0, 200, 300, 400], fill=(50, 90, 230))    # bottom-left blue
    d.rectangle([300, 200, 600, 400], fill=(235, 210, 40)) # bottom-right yellow

    base = render_social_collage(
        [quad, quad],
        template="two_up_v",
        aspect="4:5",
        fit_mode="cover_center",
        preview=True,
    )
    shifted = render_social_collage(
        [quad, quad],
        template="two_up_v",
        aspect="4:5",
        fit_mode="cover_center",
        slot_offsets={"0": {"x": 0.7, "y": -0.6, "zoom": 1.6}},
        preview=True,
    )
    assert shifted.size == base.size
    diff = ImageChops.difference(base, shifted)
    assert diff.getbbox() is not None, "Per-slot pan/zoom should visibly shift Slot #1 pixels"




