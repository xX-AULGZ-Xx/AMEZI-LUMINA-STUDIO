use lumina_gpu::{ComputeDetailPipeline, DetailParams, GpuContext};

fn upload_f16_tex(ctx: &GpuContext, w: u32, h: u32, rgba: &[[f32; 4]]) -> wgpu::Texture {
    let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("detail-src"),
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
    let f16s: Vec<half::f16> = rgba
        .iter()
        .flat_map(|p| p.iter().map(|&v| half::f16::from_f32(v)))
        .collect();
    ctx.queue.write_texture(
        wgpu::TexelCopyTextureInfo {
            texture: &tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        bytemuck::cast_slice(&f16s),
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
    tex
}

fn readback_f16(ctx: &GpuContext, tex: &wgpu::Texture, w: u32, h: u32) -> Vec<[f32; 4]> {
    let unpadded = w * 8;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded = unpadded.div_ceil(align) * align;
    let buf = ctx.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("detail-readback"),
        size: (padded as u64) * (h as u64),
        usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
        mapped_at_creation: false,
    });
    let mut enc = ctx
        .device
        .create_command_encoder(&wgpu::CommandEncoderDescriptor::default());
    enc.copy_texture_to_buffer(
        wgpu::TexelCopyTextureInfo {
            texture: tex,
            mip_level: 0,
            origin: wgpu::Origin3d::ZERO,
            aspect: wgpu::TextureAspect::All,
        },
        wgpu::TexelCopyBufferInfo {
            buffer: &buf,
            layout: wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(padded),
                rows_per_image: Some(h),
            },
        },
        wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
    );
    ctx.queue.submit(Some(enc.finish()));
    let slice = buf.slice(..);
    let (tx, rx) = std::sync::mpsc::channel();
    slice.map_async(wgpu::MapMode::Read, move |r| {
        let _ = tx.send(r);
    });
    ctx.device.poll(wgpu::Maintain::Wait);
    rx.recv().unwrap().unwrap();
    let mapped = slice.get_mapped_range();
    let mut out = Vec::with_capacity((w * h) as usize);
    for y in 0..h {
        let row = &mapped[(y * padded) as usize..(y * padded + unpadded) as usize];
        let hs: &[half::f16] = bytemuck::cast_slice(row);
        for c in hs.chunks_exact(4) {
            out.push([c[0].to_f32(), c[1].to_f32(), c[2].to_f32(), c[3].to_f32()]);
        }
    }
    drop(mapped);
    buf.unmap();
    out
}

fn make_dst_tex(ctx: &GpuContext, w: u32, h: u32) -> wgpu::Texture {
    ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("detail-dst"),
        size: wgpu::Extent3d {
            width: w,
            height: h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::STORAGE_BINDING | wgpu::TextureUsages::COPY_SRC,
        view_formats: &[],
    })
}

#[test]
fn test_wgpu_color_nr_reduces_chroma_noise() {
    let ctx = GpuContext::new_headless().expect("wgpu init");
    let detail = ComputeDetailPipeline::new(&ctx);
    let w = 32u32;
    let h = 32u32;
    let mut pixels = Vec::with_capacity((w * h) as usize);
    for y in 0..h {
        for x in 0..w {
            let checker = (x + y) % 2 == 0;
            // Alternate red/cyan tint with constant luminance (~0.5)
            let p = if checker {
                [0.62, 0.46, 0.48, 1.0]
            } else {
                [0.38, 0.54, 0.52, 1.0]
            };
            pixels.push(p);
        }
    }
    let src = upload_f16_tex(&ctx, w, h, &pixels);
    let dst = make_dst_tex(&ctx, w, h);
    detail.run_denoise(
        &ctx,
        &src.create_view(&Default::default()),
        &dst.create_view(&Default::default()),
        w,
        h,
        &DetailParams {
            luma_nr: 0.0,
            color_nr: 80.0,
            ..Default::default()
        },
    );
    let out = readback_f16(&ctx, &dst, w, h);
    let center = out[(16 * w + 16) as usize];
    let chroma_before = (0.62f32 - 0.48).abs();
    let chroma_after = (center[0] - center[2]).abs();
    assert!(
        chroma_after < chroma_before * 0.4,
        "Expected Color NR to suppress chroma checkerboard: before={chroma_before:.3}, after={chroma_after:.3}"
    );
}

#[test]
fn test_wgpu_capture_sharpen_boosts_edge_contrast() {
    let ctx = GpuContext::new_headless().expect("wgpu init");
    let detail = ComputeDetailPipeline::new(&ctx);
    let w = 32u32;
    let h = 32u32;
    let mut pixels = Vec::with_capacity((w * h) as usize);
    for _y in 0..h {
        for x in 0..w {
            let v = if x < 16 { 0.30 } else { 0.55 };
            pixels.push([v, v, v, 1.0]);
        }
    }
    let src = upload_f16_tex(&ctx, w, h, &pixels);
    let dst = make_dst_tex(&ctx, w, h);
    detail.run_capture_sharpen(
        &ctx,
        &src.create_view(&Default::default()),
        &dst.create_view(&Default::default()),
        w,
        h,
        &DetailParams {
            sharpen_mode: 2, // capture_one
            iso: 200.0,
            ..Default::default()
        },
    );
    let out = readback_f16(&ctx, &dst, w, h);
    let left_edge = out[(16 * w + 15) as usize][0];
    let right_edge = out[(16 * w + 16) as usize][0];
    assert!(left_edge < 0.30, "Expected dark-side micro-contrast bite: {left_edge:.4}");
    assert!(right_edge > 0.55, "Expected bright-side micro-contrast bite: {right_edge:.4}");
}
