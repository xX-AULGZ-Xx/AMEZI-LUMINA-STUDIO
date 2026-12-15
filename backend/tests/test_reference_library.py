from __future__ import annotations

from pathlib import Path
import re

import cv2
import numpy as np

from app.services.reference_library import (
    ColorReferenceLibrary,
    extract_dominant_palette,
)


def _make_jpeg_bytes(bgr: tuple[int, int, int]) -> bytes:
    img = np.full((64, 64, 3), bgr, dtype=np.uint8)
    # Add a contrasting accent band so k-means has multiple tones
    img[:20, :] = (220, 180, 120)
    ok, enc = cv2.imencode(".jpg", img)
    assert ok
    return enc.tobytes()


def test_dominant_palette_extracts_five_valid_hex_colors() -> None:
    img = np.zeros((64, 64, 3), dtype=np.uint8)
    img[:, :16] = (20, 40, 210)
    img[:, 16:32] = (60, 180, 90)
    img[:, 32:48] = (220, 120, 40)
    img[:, 48:] = (240, 220, 200)
    pal = extract_dominant_palette(img, k=5)
    assert len(pal) == 5
    for hex_c in pal:
        assert re.match(r"^#[0-9a-f]{6}$", hex_c), f"Invalid hex color: {hex_c}"


def test_reference_library_autodiscovery_crud_and_security(tmp_path: Path) -> None:
    refs_dir = tmp_path / "references"
    refs_dir.mkdir()
    # Pre-existing legacy reference file on disk
    legacy_file = refs_dir / "deadbeef_legacy_film.jpg"
    legacy_file.write_bytes(_make_jpeg_bytes((40, 80, 160)))

    lib = ColorReferenceLibrary(refs_dir)
    listed = lib.list_items()
    assert len(listed) == 1
    assert listed[0]["filename"] == "deadbeef_legacy_film.jpg"
    assert listed[0]["name"] == "legacy_film"
    assert len(listed[0]["palette"]) == 5

    # Add a new reference in "film" category
    added = lib.add_bytes(_make_jpeg_bytes((100, 140, 200)), "kodak_portra.jpg", category="film", name="Portra 400")
    assert added["name"] == "Portra 400"
    assert added["category"] == "film"
    assert len(added["palette"]) == 5

    # Star legacy item as favorite -> must sort first!
    updated = lib.update_item("deadbeef_legacy_film.jpg", name="Warm Sunset", category="wedding", favorite=True)
    assert updated is not None
    assert updated["name"] == "Warm Sunset"
    assert updated["category"] == "wedding"
    assert updated["favorite"] is True

    ordered = lib.list_items()
    assert ordered[0]["filename"] == "deadbeef_legacy_film.jpg"

    # Path traversal protection
    assert lib.resolve_image_path("../secret.jpg") is None
    assert lib.resolve_image_path("..\\secret.jpg") is None
    assert lib.delete_item("../secret.jpg") is False

    # Delete added item
    assert lib.delete_item(added["filename"]) is True
    assert len(lib.list_items()) == 1
