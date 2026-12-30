use lumina_gpu::{ComputeLocalMasksPipeline, GpuContext, LocalMaskParams};

fn upload_uniform_f16(ctx: &GpuContext, w: u32, h: u32, val: f32) -> wgpu::Texture {
    let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("mask-src"),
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
    let hf = half::f16::from_f32(val);
    let data: Vec<half::f16> = (0..(w * h))
        .flat_map(|_| [hf, hf, hf, half::f16::from_f32(1.0)])
        .collect();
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
    tex
}

fn readback_f16(ctx: &GpuContext, tex: &wgpu::Texture, w: u32, h: u32) -> Vec<[f32; 4]> {
    let unpadded = w * 8;
    let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
    let padded = unpadded.div_ceil(align) * align;
    let buf = ctx.device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("mask-readback"),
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
        label: Some("mask-dst"),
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
fn test_wgpu_linear_sky_mask_highlight_and_white_recovery() {
    let ctx = GpuContext::new_headless().expect("wgpu init");
    let masks = ComputeLocalMasksPipeline::new(&ctx);
    let w = 48u32;
    let h = 48u32;
    let src = upload_uniform_f16(&ctx, w, h, 0.94);
    let dst = make_dst_tex(&ctx, w, h);

    masks.apply(
        &ctx,
        &src.create_view(&Default::default()),
        &dst.create_view(&Default::default()),
        w,
        h,
        &LocalMaskParams {
            mask_type: 0, // linear
            coords: [0.0, 0.0, 0.0, 1.0],
            highlights: -100.0,
            whites: -80.0,
            ..Default::default()
        },
    );
    let out = readback_f16(&ctx, &dst, w, h);
    let top = out[(1 * w + 24) as usize][0];
    let bottom = out[(46 * w + 24) as usize][0];
    assert!(top < 0.72, "Expected strong top sky recovery, got {top:.3}");
    assert!(bottom > 0.92, "Expected bottom untouched, got {bottom:.3}");
}

#[test]
fn test_wgpu_radial_inverted_vignette() {
    let ctx = GpuContext::new_headless().expect("wgpu init");
    let masks = ComputeLocalMasksPipeline::new(&ctx);
    let w = 48u32;
    let h = 48u32;
    let src = upload_uniform_f16(&ctx, w, h, 0.50);
    let dst = make_dst_tex(&ctx, w, h);

    masks.apply(
        &ctx,
        &src.create_view(&Default::default()),
        &dst.create_view(&Default::default()),
        w,
        h,
        &LocalMaskParams {
            mask_type: 1, // radial
            invert: true,
            feather: 0.4,
            coords: [0.5, 0.5, 0.35, 0.35],
            exposure: -1.5,
            ..Default::default()
        },
    );
    let out = readback_f16(&ctx, &dst, w, h);
    let center = out[(24 * w + 24) as usize][0];
    let corner = out[0][0];
    assert!((center - 0.50).abs() < 0.02, "Center should stay protected: {center:.3}");
    assert!(corner < 0.36, "Corner should darken with inverted radial vignette: {corner:.3}");
}
