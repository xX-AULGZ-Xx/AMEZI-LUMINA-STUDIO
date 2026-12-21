"""Phase 144: Pure-Python Studio 16-bit Encoders (TIFF16 Deflate+Predictor2+ICC+EXIF & PNG16+iCCP+pHYs+eXIf).
Zero external dependencies beyond NumPy + stdlib struct/zlib — 100% PyInstaller safe.
"""

from __future__ import annotations

import struct
import zlib
from typing import Any

import numpy as np


def _png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(chunk_type + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", crc)


def encode_png16_bytes(
    rgb_u16: np.ndarray,
    *,
    dpi: int = 300,
    icc_profile: bytes | None = None,
    icc_name: str = "ICC Profile",
    exif_bytes: bytes | None = None,
    compress_level: int = 6,
) -> bytes:
    """Encode an HxWx3 uint16 RGB array as a standards-compliant 16-bit PNG with iCCP, pHYs & eXIf."""
    if rgb_u16.ndim != 3 or rgb_u16.shape[2] != 3 or rgb_u16.dtype != np.uint16:
        raise ValueError(f"Expected HxWx3 uint16 RGB array, got {rgb_u16.shape} {rgb_u16.dtype}")
    h, w, _ = rgb_u16.shape

    # PNG 16-bit requires big-endian uint16 bytes per row + filter byte per row
    # Use Sub filter (type 1, byte-offset=6 for 16-bit RGB) for strong fast lossless compression
    be_bytes = np.ascontiguousarray(rgb_u16, dtype=">u2").view(np.uint8).reshape(h, w * 6)
    filtered = np.empty((h, 1 + w * 6), dtype=np.uint8)
    filtered[:, 0] = 1  # PNG Sub filter
    filtered[:, 1:7] = be_bytes[:, :6]
    if w > 1:
        # Vectorized uint8 modular difference: raw[x] - raw[x - 6] (mod 256)
        filtered[:, 7:] = (be_bytes[:, 6:].astype(np.int16) - be_bytes[:, :-6].astype(np.int16)) & 0xFF

    idat_payload = zlib.compress(filtered.tobytes(), level=int(max(1, min(9, compress_level))))

    out = bytearray(b"\x89PNG\r\n\x1a\n")
    # IHDR: width, height, bit_depth=16, color_type=2 (Truecolor RGB), compression=0, filter=0, interlace=0
    ihdr = struct.pack(">IIBBBBB", w, h, 16, 2, 0, 0, 0)
    out.extend(_png_chunk(b"IHDR", ihdr))

    # iCCP: embedded ICC profile
    if icc_profile:
        clean_name = (icc_name or "ICC Profile").encode("latin-1", errors="ignore")[:78]
        iccp_data = clean_name + b"\x00\x00" + zlib.compress(icc_profile, level=6)
        out.extend(_png_chunk(b"iCCP", iccp_data))

    # pHYs: physical pixel dimensions (pixels per meter)
    ppm = max(1, int(round(float(dpi or 300) / 0.0254)))
    out.extend(_png_chunk(b"pHYs", struct.pack(">IIB", ppm, ppm, 1)))

    # eXIf: raw TIFF header (strip leading "Exif\x00\x00" if present)
    if exif_bytes:
        raw_exif = exif_bytes[6:] if exif_bytes.startswith(b"Exif\x00\x00") else exif_bytes
        if len(raw_exif) >= 8:
            out.extend(_png_chunk(b"eXIf", raw_exif))

    # IDAT
    out.extend(_png_chunk(b"IDAT", idat_payload))
    # IEND
    out.extend(_png_chunk(b"IEND", b""))
    return bytes(out)


def encode_tiff16_bytes(
    rgb_u16: np.ndarray,
    *,
    dpi: int = 300,
    icc_profile: bytes | None = None,
    software: str = "AMEZI Lumina Studio",
    copyright_text: str | None = None,
    compress: bool = True,
    compress_level: int = 6,
) -> bytes:
    """Encode an HxWx3 uint16 RGB array as a standards-compliant 16-bit TIFF with:
    - Lossless Deflate (Compression=8) + Horizontal Differencing Predictor (Predictor=2)
    - Embedded ICC Profile (Tag 34675)
    - Exact DPI (XResolution/YResolution/ResolutionUnit=2)
    - Software & Copyright tags
    """
    if rgb_u16.ndim != 3 or rgb_u16.shape[2] != 3 or rgb_u16.dtype != np.uint16:
        raise ValueError(f"Expected HxWx3 uint16 RGB array, got {rgb_u16.shape} {rgb_u16.dtype}")
    h, w, _ = rgb_u16.shape

    # Little-endian 16-bit RGB strips (~64 rows per strip for optimal Deflate compression & streaming)
    rows_per_strip = min(h, 64)
    strips: list[bytes] = []
    u16_le = np.ascontiguousarray(rgb_u16, dtype="<u2")

    for y0 in range(0, h, rows_per_strip):
        y1 = min(h, y0 + rows_per_strip)
        chunk = u16_le[y0:y1]
        if compress:
            # TIFF Predictor=2 (Horizontal Differencing) on 16-bit components (modulo 65536)
            pred = np.empty_like(chunk)
            pred[:, 0, :] = chunk[:, 0, :]
            if w > 1:
                pred[:, 1:, :] = (chunk[:, 1:, :].astype(np.int32) - chunk[:, :-1, :].astype(np.int32)) & 0xFFFF
            strips.append(zlib.compress(pred.tobytes(), level=int(max(1, min(9, compress_level)))))
        else:
            strips.append(chunk.tobytes())

    # Build TIFF IFD entries (must be sorted strictly by ascending tag ID!)
    # Tag types: 2=ASCII, 3=SHORT, 4=LONG, 5=RATIONAL, 7=UNDEFINED
    entries: list[tuple[int, int, int, bytes]] = []
    extra_blobs: list[bytes] = []

    # Reserve header (8 bytes): "II" + 42 + IFD offset (8)
    # Layout: [8B Header] [IFD] [Extra Tag Data] [Strip Data]
    # First collect all tags with placeholder offsets, then place blobs & strips cleanly.
    sw_bytes = (software or "AMEZI Lumina Studio").encode("ascii", errors="ignore") + b"\x00"
    cprt_bytes = (copyright_text.encode("ascii", errors="ignore") + b"\x00") if copyright_text else None
    dpi_val = max(1, int(round(float(dpi or 300))))

    raw_tags: list[tuple[int, int, int, Any]] = [
        (256, 4, 1, struct.pack("<I", w)),  # ImageWidth
        (257, 4, 1, struct.pack("<I", h)),  # ImageLength
        (258, 3, 3, struct.pack("<HHH", 16, 16, 16)),  # BitsPerSample
        (259, 3, 1, struct.pack("<HH", 8 if compress else 1, 0)),  # Compression (8=Adobe Deflate, 1=None)
        (262, 3, 1, struct.pack("<HH", 2, 0)),  # PhotometricInterpretation (2=RGB)
        (273, 4, len(strips), None),  # StripOffsets (patched below)
        (277, 3, 1, struct.pack("<HH", 3, 0)),  # SamplesPerPixel (3=RGB)
        (278, 4, 1, struct.pack("<I", rows_per_strip)),  # RowsPerStrip
        (279, 4, len(strips), struct.pack(f"<{len(strips)}I", *(len(s) for s in strips))),  # StripByteCounts
        (282, 5, 1, struct.pack("<II", dpi_val, 1)),  # XResolution
        (283, 5, 1, struct.pack("<II", dpi_val, 1)),  # YResolution
        (284, 3, 1, struct.pack("<HH", 1, 0)),  # PlanarConfiguration (1=Chunky)
        (296, 3, 1, struct.pack("<HH", 2, 0)),  # ResolutionUnit (2=Inch)
        (305, 2, len(sw_bytes), sw_bytes),  # Software
    ]
    if compress:
        raw_tags.append((317, 3, 1, struct.pack("<HH", 2, 0)))  # Predictor (2=Horizontal Differencing)
    if cprt_bytes:
        raw_tags.append((33432, 2, len(cprt_bytes), cprt_bytes))  # Copyright
    if icc_profile:
        raw_tags.append((34675, 7, len(icc_profile), icc_profile))  # InterColorProfile (ICC)

    raw_tags.sort(key=lambda t: t[0])

    ifd_offset = 8
    ifd_size = 2 + 12 * len(raw_tags) + 4  # num_entries + entries + next_ifd(0)
    data_cursor = ifd_offset + ifd_size
    if data_cursor % 2:
        data_cursor += 1

    # Place all >4-byte tag payloads (except StripOffsets which we patch after knowing strip positions)
    strip_offsets_blob_idx = -1
    strip_offsets_data_pos = -1

    for tag_id, typ, count, payload in raw_tags:
        if tag_id == 273:
            if len(strips) == 1:
                entries.append((tag_id, typ, count, b"\x00\x00\x00\x00"))  # patched inline
            else:
                strip_offsets_data_pos = data_cursor
                placeholder = b"\x00" * (4 * len(strips))
                strip_offsets_blob_idx = len(extra_blobs)
                extra_blobs.append(placeholder)
                entries.append((tag_id, typ, count, struct.pack("<I", data_cursor)))
                data_cursor += len(placeholder)
            continue

        assert isinstance(payload, bytes)
        if len(payload) <= 4:
            entries.append((tag_id, typ, count, payload.ljust(4, b"\x00")))
        else:
            entries.append((tag_id, typ, count, struct.pack("<I", data_cursor)))
            pad = len(payload) % 2
            extra_blobs.append(payload + (b"\x00" * pad))
            data_cursor += len(payload) + pad

    # Compute exact strip offsets
    strip_offsets: list[int] = []
    for s in strips:
        strip_offsets.append(data_cursor)
        data_cursor += len(s)

    # Patch StripOffsets
    if len(strips) == 1:
        entries = [
            (tid, typ, cnt, struct.pack("<I", strip_offsets[0]) if tid == 273 else val)
            for (tid, typ, cnt, val) in entries
        ]
    else:
        assert strip_offsets_blob_idx >= 0 and strip_offsets_data_pos >= 0
        extra_blobs[strip_offsets_blob_idx] = struct.pack(f"<{len(strips)}I", *strip_offsets)

    out = bytearray()
    out.extend(b"II")
    out.extend(struct.pack("<HI", 42, ifd_offset))
    out.extend(struct.pack("<H", len(entries)))
    for tid, typ, cnt, val4 in entries:
        out.extend(struct.pack("<HHI", tid, typ, cnt))
        out.extend(val4)
    out.extend(struct.pack("<I", 0))  # Next IFD = 0
    if len(out) % 2:
        out.append(0)
    for blob in extra_blobs:
        out.extend(blob)
    for s in strips:
        out.extend(s)
    return bytes(out)
