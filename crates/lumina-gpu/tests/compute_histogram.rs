use lumina_gpu::{ComputeHistogramPipeline, GpuContext};

#[test]
fn test_wgpu_compute_histogram_exact_bins_and_clipping() {
    let ctx = GpuContext::new_headless().expect("wgpu adapter should initialize");
    let hist_pipe = ComputeHistogramPipeline::new(&ctx);

    let w = 64u32;
    let h = 16u32;
    let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("hist-test-tex"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });

    // Left 25% pure black (bin 0), middle 50% mid-grey 0.5 (bin ~128), right 25% pure white (bin 255)
    let mut data = Vec::with_capacity((w as usize) * (h as usize) * 4);
    for _y in 0..h {
        for x in 0..w {
            let v = if x < 16 {
                0.0f32
            } else if x < 48 {
                0.5f32
            } else {
                1.0f32
            };
            let hf = half::f16::from_f32(v);
            data.extend_from_slice(&[hf, hf, hf, half::f16::from_f32(1.0)]);
        }
    }
    ctx.queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        bytemuck::cast_slice(&data),
        wgpu::TexelCopyBufferLayout {
            offset: 0,
            bytes_per_row: Some(w * 8),
            rows_per_image: Some(h),
        },
        wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
    );

    let view = tex.create_view(&Default::default());
    let out = hist_pipe
        .compute(&ctx, &view, w, h)
        .expect("compute histogram should succeed");

    assert_eq!(out.total_pixels, w * h);
    assert_eq!(out.luma[0], 16 * h);
    assert_eq!(out.luma[128], 32 * h);
    assert_eq!(out.luma[255], 16 * h);
    assert!((out.clip_low_pct - 25.0).abs() < 0.01);
    assert!((out.clip_high_pct - 25.0).abs() < 0.01);
}
