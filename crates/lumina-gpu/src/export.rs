use std::path::Path;

use crate::device::GpuContext;
use crate::pipeline::{DevelopEngine, DevelopParams};

/// Convert linear/display RGBA float32 `[0..1]` pixels into tightly packed 16-bit unsigned RGB.
pub fn pixels_to_rgb16(pixels: &[[f32; 4]]) -> Vec<u16> {
    let mut out = Vec::with_capacity(pixels.len() * 3);
    for px in pixels {
        out.push((px[0].clamp(0.0, 1.0) * 65535.0 + 0.5) as u16);
        out.push((px[1].clamp(0.0, 1.0) * 65535.0 + 0.5) as u16);
        out.push((px[2].clamp(0.0, 1.0) * 65535.0 + 0.5) as u16);
    }
    out
}

/// Encode tightly packed 16-bit RGB pixels into a lossless Little-Endian TIFF 6.0 file.
/// Zero external crate dependencies; opens natively in Photoshop, Lightroom, and Capture One.
pub fn encode_tiff16_rgb_bytes(pixels: &[[f32; 4]], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let expected = (width as usize) * (height as usize);
    if pixels.len() != expected {
        return Err(format!(
            "Pixel count mismatch: expected {expected} ({width}x{height}), got {}",
            pixels.len()
        ));
    }

    let rgb16 = pixels_to_rgb16(pixels);
    let strip_bytes_len = rgb16.len() * 2;

    // Header (8) + IFD (2 + 10*12 + 4 = 126) + BitsPerSample[3] (6) + XRes (8) + YRes (8) = 156
    const IFD_OFFSET: u32 = 8;
    const NUM_ENTRIES: u16 = 10;
    const BPS_OFFSET: u32 = IFD_OFFSET + 2 + (NUM_ENTRIES as u32) * 12 + 4;
    const XRES_OFFSET: u32 = BPS_OFFSET + 6;
    const YRES_OFFSET: u32 = XRES_OFFSET + 8;
    const PIXEL_OFFSET: u32 = YRES_OFFSET + 8;

    let mut buf = Vec::with_capacity((PIXEL_OFFSET as usize) + strip_bytes_len);

    // TIFF Little-Endian Header
    buf.extend_from_slice(b"II");
    buf.extend_from_slice(&42u16.to_le_bytes());
    buf.extend_from_slice(&IFD_OFFSET.to_le_bytes());

    // IFD Entry Count
    buf.extend_from_slice(&NUM_ENTRIES.to_le_bytes());

    let push_entry = |b: &mut Vec<u8>, tag: u16, field_type: u16, count: u32, value: u32| {
        b.extend_from_slice(&tag.to_le_bytes());
        b.extend_from_slice(&field_type.to_le_bytes());
        b.extend_from_slice(&count.to_le_bytes());
        b.extend_from_slice(&value.to_le_bytes());
    };

    // Entries MUST be sorted ascending by tag ID
    push_entry(&mut buf, 256, 4, 1, width); // ImageWidth (LONG)
    push_entry(&mut buf, 257, 4, 1, height); // ImageLength (LONG)
    push_entry(&mut buf, 258, 3, 3, BPS_OFFSET); // BitsPerSample (SHORT x3 = 16,16,16)
    push_entry(&mut buf, 259, 3, 1, 1); // Compression (1 = Uncompressed lossless)
    push_entry(&mut buf, 262, 3, 1, 2); // PhotometricInterpretation (2 = RGB)
    push_entry(&mut buf, 273, 4, 1, PIXEL_OFFSET); // StripOffsets
    push_entry(&mut buf, 277, 3, 1, 3); // SamplesPerPixel (3)
    push_entry(&mut buf, 278, 4, 1, height); // RowsPerStrip
    push_entry(&mut buf, 279, 4, 1, strip_bytes_len as u32); // StripByteCounts
    push_entry(&mut buf, 282, 5, 1, XRES_OFFSET); // XResolution (RATIONAL = 300/1 DPI)

    // Next IFD offset = 0 (single page)
    buf.extend_from_slice(&0u32.to_le_bytes());

    // BitsPerSample values: 16, 16, 16
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());

    // XResolution = 300 / 1 DPI
    buf.extend_from_slice(&300u32.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());

    // YResolution slot (reserved for symmetry / future tag 283)
    buf.extend_from_slice(&300u32.to_le_bytes());
    buf.extend_from_slice(&1u32.to_le_bytes());

    // Pixel data (little-endian u16 RGB)
    for sample in rgb16 {
        buf.extend_from_slice(&sample.to_le_bytes());
    }

    Ok(buf)
}

/// Render the current `DevelopEngine` recipe on the GPU and write a lossless 16-bit RGB TIFF.
pub fn export_develop_to_tiff16(
    ctx: &GpuContext,
    engine: &DevelopEngine,
    params: &DevelopParams,
    out_w: u32,
    out_h: u32,
    output_path: &Path,
) -> Result<usize, String> {
    let pixels = engine.render_headless_rgba32f(ctx, out_w, out_h, params)?;
    let bytes = encode_tiff16_rgb_bytes(&pixels, out_w, out_h)?;
    if let Some(parent) = output_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create export directory: {e}"))?;
    }
    std::fs::write(output_path, &bytes)
        .map_err(|e| format!("Failed to write TIFF16 file: {e}"))?;
    Ok(bytes.len())
}
