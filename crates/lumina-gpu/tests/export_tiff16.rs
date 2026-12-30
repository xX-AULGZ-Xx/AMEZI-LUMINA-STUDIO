use lumina_gpu::{encode_tiff16_rgb_bytes, DevelopEngine, DevelopParams, GpuContext};

#[test]
fn test_wgpu_export_tiff16_end_to_end() {
    let ctx = GpuContext::new_headless().expect("wgpu init");
    let mut engine = DevelopEngine::new(&ctx, wgpu::TextureFormat::Rgba16Float);
    let w = 32u32;
    let h = 16u32;

    let mut src = Vec::with_capacity((w * h * 4) as usize);
    for _y in 0..h {
        for x in 0..w {
            let v = (x as f32) / (w - 1) as f32;
            src.extend_from_slice(&[v, v * 0.8, v * 0.6, 1.0]);
        }
    }
    engine.upload_rgba32f(&ctx, w, h, &src);

    let pixels = engine
        .render_headless_rgba32f(
            &ctx,
            w,
            h,
            &DevelopParams {
                highlights: -50.0,
                ..Default::default()
            },
        )
        .expect("headless render");

    let tiff = encode_tiff16_rgb_bytes(&pixels, w, h).expect("encode tiff16");
    // Verify TIFF Little-Endian magic header "II\x2a\x00"
    assert_eq!(&tiff[0..4], b"II\x2a\x00");
    // Expected size: header+IFD+aux (156 bytes) + width*height*3*2 bytes
    assert_eq!(tiff.len(), 156 + (w as usize) * (h as usize) * 6);
    // Verify BitsPerSample = [16, 16, 16] at offset 134
    let bps_offset = u32::from_le_bytes([tiff[10 + 2 * 12 + 8], tiff[10 + 2 * 12 + 9], tiff[10 + 2 * 12 + 10], tiff[10 + 2 * 12 + 11]]) as usize;
    assert_eq!(u16::from_le_bytes([tiff[bps_offset], tiff[bps_offset + 1]]), 16);
    assert_eq!(u16::from_le_bytes([tiff[bps_offset + 2], tiff[bps_offset + 3]]), 16);
    assert_eq!(u16::from_le_bytes([tiff[bps_offset + 4], tiff[bps_offset + 5]]), 16);
}
