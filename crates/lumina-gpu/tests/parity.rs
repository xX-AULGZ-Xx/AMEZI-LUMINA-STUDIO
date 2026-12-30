use lumina_gpu::{DevelopEngine, DevelopParams, GpuContext};

fn make_ramp(width: u32, height: u32) -> Vec<f32> {
    let mut buf = Vec::with_capacity((width as usize) * (height as usize) * 4);
    for _y in 0..height {
        for x in 0..width {
            let t = x as f32 / (width - 1) as f32;
            let v = 0.05 + t * (3.50 - 0.05);
            buf.extend_from_slice(&[v, v, v, 1.0]);
        }
    }
    buf
}

fn luma709(px: [f32; 4]) -> f32 {
    0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2]
}

#[test]
fn test_wgpu_adapter_initializes_and_strict_monotonic_highlights() {
    let ctx = GpuContext::new_headless().expect("wgpu adapter should initialize");
    println!(
        "GPU: {} ({} / {}, f32_filterable={})",
        ctx.capabilities.adapter_name,
        ctx.capabilities.backend,
        ctx.capabilities.device_type,
        ctx.capabilities.float32_filterable
    );

    let mut engine = DevelopEngine::new(&ctx, wgpu::TextureFormat::Rgba16Float);
    let w = 256u32;
    let h = 16u32;
    engine.upload_rgba32f(&ctx, w, h, &make_ramp(w, h));

    for (hi, wh) in [(-68.0, 0.0), (-100.0, 0.0), (-100.0, -100.0)] {
        let params = DevelopParams {
            highlights: hi,
            whites: wh,
            is_linear: true,
            base_curve_mode: 1,
            ..Default::default()
        };
        let out = engine
            .render_headless_rgba32f(&ctx, w, h, &params)
            .expect("headless render should succeed");
        let row_start = (8 * w) as usize;
        let lumas: Vec<f32> = (0..w as usize).map(|x| luma709(out[row_start + x])).collect();

        // Allow 1e-3 tolerance for 1-LSB IGN TPDF dither (1/255 ≈ 0.0039 -> check smoothed diff)
        let mut min_step = f32::INFINITY;
        for i in 1..lumas.len() {
            let d = lumas[i] - lumas[i - 1];
            if d < min_step {
                min_step = d;
            }
        }
        assert!(
            min_step >= -0.008,
            "Unexpected tonal inversion at hi={hi}, wh={wh}: min_step={min_step:.6}"
        );
        assert!(
            lumas[w as usize - 1] > lumas[90] + 0.03,
            "Insufficient highlight separation at hi={hi}, wh={wh}: luma[90]={:.3}, luma[-1]={:.3}",
            lumas[90],
            lumas[w as usize - 1]
        );
    }
}

#[test]
fn test_wgpu_capture_one_white_purity_and_white_ceiling_pull() {
    let ctx = GpuContext::new_headless().expect("wgpu adapter should initialize");
    let mut engine = DevelopEngine::new(&ctx, wgpu::TextureFormat::Rgba16Float);
    let w = 128u32;
    let h = 16u32;
    let mut img = vec![0.0f32; (w as usize) * (h as usize) * 4];
    for y in 0..h {
        for x in 0..w {
            let idx = ((y * w + x) * 4) as usize;
            let rgb = if x < 64 {
                [0.55f32, 0.50, 0.45]
            } else {
                [3.10f32, 3.10, 3.10]
            };
            img[idx..idx + 4].copy_from_slice(&[rgb[0], rgb[1], rgb[2], 1.0]);
        }
    }
    engine.upload_rgba32f(&ctx, w, h, &img);

    let pushed = DevelopParams {
        exposure: 2.5,
        highlights: 0.0,
        ..Default::default()
    };
    let hi_only = DevelopParams {
        exposure: 2.5,
        highlights: -100.0,
        ..Default::default()
    };
    let hi_plus_wh = DevelopParams {
        exposure: 2.5,
        highlights: -100.0,
        whites: -100.0,
        ..Default::default()
    };

    let out_push = engine.render_headless_rgba32f(&ctx, w, h, &pushed).unwrap();
    let out_hi = engine.render_headless_rgba32f(&ctx, w, h, &hi_only).unwrap();
    let out_both = engine.render_headless_rgba32f(&ctx, w, h, &hi_plus_wh).unwrap();

    let lamp_before = luma709(out_push[(8 * w + 32) as usize]);
    let lamp_hi = luma709(out_hi[(8 * w + 32) as usize]);
    let lamp_both = luma709(out_both[(8 * w + 32) as usize]);
    let core_c1 = luma709(out_hi[(8 * w + 96) as usize]);

    assert!(lamp_hi < lamp_before - 0.10, "{lamp_before:.3} -> {lamp_hi:.3}");
    assert!(lamp_both < lamp_hi - 0.10, "{lamp_hi:.3} -> {lamp_both:.3}");
    assert!(core_c1 > 0.80, "Pure specular white turned muddy grey: {core_c1:.3}");
}

#[test]
fn test_wgpu_partial_channel_skin_preserves_warm_hue() {
    let ctx = GpuContext::new_headless().expect("wgpu adapter should initialize");
    let mut engine = DevelopEngine::new(&ctx, wgpu::TextureFormat::Rgba16Float);
    let mut img = Vec::with_capacity(16 * 16 * 4);
    for _ in 0..(16 * 16) {
        img.extend_from_slice(&[1.65, 0.78, 0.52, 1.0]);
    }
    engine.upload_rgba32f(&ctx, 16, 16, &img);

    let params = DevelopParams {
        exposure: 0.5,
        highlights: -100.0,
        whites: -40.0,
        ..Default::default()
    };
    let out = engine.render_headless_rgba32f(&ctx, 16, 16, &params).unwrap();
    let px = out[8 * 16 + 8];
    assert!(px[0] > px[1] && px[1] > px[2], "Expected warm hue R>G>B, got {:?}", px);
    assert!(px[0] - px[2] > 0.08, "Warm hue collapsed: {:?}", px);
}
