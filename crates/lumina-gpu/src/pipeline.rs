use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use wgpu::util::DeviceExt;

use crate::device::GpuContext;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DevelopParams {
    pub exposure: f32,
    pub contrast: f32,
    pub brightness: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub whites: f32,
    pub blacks: f32,
    pub dehaze: f32,
    pub vibrance: f32,
    pub saturation: f32,
    pub temperature: f32,
    pub tint: f32,
    pub is_linear: bool,
    /// 0 = linear, 1 = film_standard, 2 = film_high_contrast, 3 = film_extra_shadow
    pub base_curve_mode: u32,
    pub profile_amount: f32,
    pub has_profile_lut: bool,
    pub zoom: f32,
    pub pan_x: f32,
    pub pan_y: f32,
    pub output_is_p3: bool,
    pub output_is_10bit: bool,
    /// RAW Engine Process Version: 7 = Capture One Classic (default), 6 = Balanced Film, 5 = Legacy
    pub process_version: u32,
    /// Column-major 3x3 Bradford White Balance matrix.
    pub wb_mat: [f32; 9],
}

impl Default for DevelopParams {
    fn default() -> Self {
        Self {
            exposure: 0.0,
            contrast: 0.0,
            brightness: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            dehaze: 0.0,
            vibrance: 0.0,
            saturation: 0.0,
            temperature: 5500.0,
            tint: 0.0,
            is_linear: true,
            base_curve_mode: 1,
            profile_amount: 1.0,
            has_profile_lut: false,
            zoom: 1.0,
            pan_x: 0.0,
            pan_y: 0.0,
            output_is_p3: false,
            output_is_10bit: false,
            process_version: 7,
            wb_mat: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0],
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
pub struct DevelopUniforms {
    pub tone0: [f32; 4],
    pub tone1: [f32; 4],
    pub color0: [f32; 4],
    pub flags0: [f32; 4],
    pub view0: [f32; 4],
    pub out0: [f32; 4],
    pub wb_col0: [f32; 4],
    pub wb_col1: [f32; 4],
    pub wb_col2: [f32; 4],
}

impl DevelopUniforms {
    pub fn from_params(p: &DevelopParams, src_w: u32, src_h: u32, vp_w: u32, vp_h: u32) -> Self {
        let img_aspect = (src_w.max(1) as f32) / (src_h.max(1) as f32);
        let vp_aspect = (vp_w.max(1) as f32) / (vp_h.max(1) as f32);
        let ratio = img_aspect / vp_aspect;
        Self {
            tone0: [p.exposure, p.contrast, p.brightness, p.highlights],
            tone1: [p.shadows, p.whites, p.blacks, p.dehaze],
            color0: [p.vibrance, p.saturation, p.temperature, p.tint],
            flags0: [
                if p.is_linear { 1.0 } else { 0.0 },
                p.base_curve_mode as f32,
                p.profile_amount,
                if p.has_profile_lut { 1.0 } else { 0.0 },
            ],
            view0: [p.zoom, p.pan_x, p.pan_y, ratio],
            out0: [
                if p.output_is_p3 { 1.0 } else { 0.0 },
                if p.output_is_10bit { 1.0 } else { 0.0 },
                p.process_version as f32,
                src_h as f32,
            ],
            wb_col0: [p.wb_mat[0], p.wb_mat[1], p.wb_mat[2], 0.0],
            wb_col1: [p.wb_mat[3], p.wb_mat[4], p.wb_mat[5], 0.0],
            wb_col2: [p.wb_mat[6], p.wb_mat[7], p.wb_mat[8], 0.0],
        }
    }
}

pub struct DevelopEngine {
    pipeline: wgpu::RenderPipeline,
    target_format: wgpu::TextureFormat,
    bgl: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniform_buf: wgpu::Buffer,
    src_tex: wgpu::Texture,
    src_view: wgpu::TextureView,
    pub src_width: u32,
    pub src_height: u32,
    curve_tex: wgpu::Texture,
    curve_view: wgpu::TextureView,
    profile_tex: wgpu::Texture,
    profile_view: wgpu::TextureView,
    bind_group: wgpu::BindGroup,
}

impl DevelopEngine {
    pub fn new(ctx: &GpuContext, target_format: wgpu::TextureFormat) -> Self {
        let shader = ctx
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("lumina-develop-c1-wgsl"),
                source: wgpu::ShaderSource::Wgsl(include_str!("shaders/develop_c1.wgsl").into()),
            });

        let sampler = ctx.device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("lumina-linear-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            address_mode_w: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            mipmap_filter: wgpu::FilterMode::Nearest,
            ..Default::default()
        });

        let bgl = ctx
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("lumina-develop-bgl"),
                entries: &[
                    tex_entry(0),
                    sampler_entry(1),
                    tex_entry(2),
                    tex_entry(3),
                    wgpu::BindGroupLayoutEntry {
                        binding: 4,
                        visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Uniform,
                            has_dynamic_offset: false,
                            min_binding_size: None,
                        },
                        count: None,
                    },
                ],
            });

        let layout = ctx
            .device
            .create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("lumina-develop-layout"),
                bind_group_layouts: &[&bgl],
                push_constant_ranges: &[],
            });

        let pipeline = ctx
            .device
            .create_render_pipeline(&wgpu::RenderPipelineDescriptor {
                label: Some("lumina-develop-pipeline"),
                layout: Some(&layout),
                vertex: wgpu::VertexState {
                    module: &shader,
                    entry_point: Some("vs_main"),
                    buffers: &[],
                    compilation_options: Default::default(),
                },
                fragment: Some(wgpu::FragmentState {
                    module: &shader,
                    entry_point: Some("fs_main"),
                    targets: &[Some(wgpu::ColorTargetState {
                        format: target_format,
                        blend: None,
                        write_mask: wgpu::ColorWrites::ALL,
                    })],
                    compilation_options: Default::default(),
                }),
                primitive: wgpu::PrimitiveState::default(),
                depth_stencil: None,
                multisample: wgpu::MultisampleState::default(),
                multiview: None,
                cache: None,
            });

        let init_uniforms = DevelopUniforms::from_params(&DevelopParams::default(), 1, 1, 1, 1);
        let uniform_buf = ctx
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("lumina-develop-uniforms"),
                contents: bytemuck::bytes_of(&init_uniforms),
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            });

        let src_tex = create_rgba32f_or_16f_tex(ctx, "lumina-src-tex", 1, 1);
        let src_view = src_tex.create_view(&Default::default());
        let curve_tex = create_identity_lut(ctx, "lumina-curve-lut", 1024);
        let curve_view = curve_tex.create_view(&Default::default());
        let profile_tex = create_identity_lut(ctx, "lumina-profile-lut", 256);
        let profile_view = profile_tex.create_view(&Default::default());

        let bind_group = make_bind_group(
            &ctx.device,
            &bgl,
            &src_view,
            &sampler,
            &curve_view,
            &profile_view,
            &uniform_buf,
        );

        Self {
            pipeline,
            target_format,
            bgl,
            sampler,
            uniform_buf,
            src_tex,
            src_view,
            src_width: 1,
            src_height: 1,
            curve_tex,
            curve_view,
            profile_tex,
            profile_view,
            bind_group,
        }
    }

    pub fn target_format(&self) -> wgpu::TextureFormat {
        self.target_format
    }

    /// Upload a full 32-bit float RGBA image buffer directly into VRAM.
    pub fn upload_rgba32f(&mut self, ctx: &GpuContext, width: u32, height: u32, data: &[f32]) {
        assert_eq!(data.len(), (width as usize) * (height as usize) * 4);
        let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("lumina-src-rgba32f"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: if ctx.capabilities.float32_filterable {
                wgpu::TextureFormat::Rgba32Float
            } else {
                wgpu::TextureFormat::Rgba16Float
            },
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });

        if ctx.capabilities.float32_filterable {
            ctx.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &tex,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                bytemuck::cast_slice(data),
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 16),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
        } else {
            let f16_data: Vec<half::f16> = data.iter().map(|&v| half::f16::from_f32(v)).collect();
            ctx.queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture: &tex,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                bytemuck::cast_slice(&f16_data),
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(width * 8),
                    rows_per_image: Some(height),
                },
                wgpu::Extent3d {
                    width,
                    height,
                    depth_or_array_layers: 1,
                },
            );
        }

        self.src_tex = tex;
        self.src_view = self.src_tex.create_view(&Default::default());
        self.src_width = width;
        self.src_height = height;
        self.rebuild_bind_group(&ctx.device);
    }

    /// Upload an IEEE-754 float16 RGBA buffer (zero-copy friendly for PC Backend AMZ2/proxy16 streams).
    pub fn upload_rgba16f(
        &mut self,
        ctx: &GpuContext,
        width: u32,
        height: u32,
        data: &[half::f16],
    ) {
        assert_eq!(data.len(), (width as usize) * (height as usize) * 4);
        let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("lumina-src-rgba16f"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba16Float,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
            view_formats: &[],
        });
        ctx.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(data),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(width * 8),
                rows_per_image: Some(height),
            },
            wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
        );
        self.src_tex = tex;
        self.src_view = self.src_tex.create_view(&Default::default());
        self.src_width = width;
        self.src_height = height;
        self.rebuild_bind_group(&ctx.device);
    }

    pub fn upload_profile_lut256(&mut self, ctx: &GpuContext, rgb_lut: &[[f32; 3]; 256]) {
        let mut rgba = Vec::with_capacity(256 * 4);
        for px in rgb_lut {
            rgba.push(half::f16::from_f32(px[0]));
            rgba.push(half::f16::from_f32(px[1]));
            rgba.push(half::f16::from_f32(px[2]));
            rgba.push(half::f16::from_f32(1.0));
        }
        ctx.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.profile_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(&rgba),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(256 * 8),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 256,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
    }

    pub fn upload_curve_lut1024(&mut self, ctx: &GpuContext, rgb_lut: &[[f32; 3]; 1024]) {
        let mut rgba = Vec::with_capacity(1024 * 4);
        for px in rgb_lut {
            rgba.push(half::f16::from_f32(px[0]));
            rgba.push(half::f16::from_f32(px[1]));
            rgba.push(half::f16::from_f32(px[2]));
            rgba.push(half::f16::from_f32(1.0));
        }
        ctx.queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &self.curve_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            bytemuck::cast_slice(&rgba),
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(1024 * 8),
                rows_per_image: Some(1),
            },
            wgpu::Extent3d {
                width: 1024,
                height: 1,
                depth_or_array_layers: 1,
            },
        );
    }

    pub fn render_to_view(
        &self,
        ctx: &GpuContext,
        view: &wgpu::TextureView,
        vp_w: u32,
        vp_h: u32,
        params: &DevelopParams,
        viewport_rect: Option<(f32, f32, f32, f32)>,
    ) {
        let uniforms =
            DevelopUniforms::from_params(params, self.src_width, self.src_height, vp_w, vp_h);
        ctx.queue
            .write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&uniforms));

        let mut encoder = ctx
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("lumina-develop-encoder"),
            });
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("lumina-develop-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color {
                            r: 0.04,
                            g: 0.043,
                            b: 0.052,
                            a: 1.0,
                        }),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
            });
            pass.set_pipeline(&self.pipeline);
            pass.set_bind_group(0, &self.bind_group, &[]);
            if let Some((x, y, w, h)) = viewport_rect {
                let cx = x.max(0.0).min(vp_w as f32);
                let cy = y.max(0.0).min(vp_h as f32);
                let cw = w.max(1.0).min((vp_w as f32) - cx);
                let ch = h.max(1.0).min((vp_h as f32) - cy);
                pass.set_viewport(cx, cy, cw, ch, 0.0, 1.0);
                pass.set_scissor_rect(cx as u32, cy as u32, cw as u32, ch as u32);
            }
            pass.draw(0..3, 0..1);
        }
        ctx.queue.submit(Some(encoder.finish()));
    }

    /// Render offscreen into an `Rgba32Float` texture and read back pixels for automated parity tests.
    pub fn render_headless_rgba32f(
        &self,
        ctx: &GpuContext,
        out_w: u32,
        out_h: u32,
        params: &DevelopParams,
    ) -> Result<Vec<[f32; 4]>, String> {
        let out_tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("lumina-headless-out"),
            size: wgpu::Extent3d {
                width: out_w,
                height: out_h,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: self.target_format,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        let out_view = out_tex.create_view(&Default::default());
        self.render_to_view(ctx, &out_view, out_w, out_h, params, None);

        let bytes_per_pixel = match self.target_format {
            wgpu::TextureFormat::Rgba32Float => 16u32,
            wgpu::TextureFormat::Rgba16Float => 8u32,
            _ => return Err(format!("Unsupported headless format: {:?}", self.target_format)),
        };
        let unpadded = out_w * bytes_per_pixel;
        let align = wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let padded = unpadded.div_ceil(align) * align;

        let read_buf = ctx.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("lumina-readback-buf"),
            size: (padded as u64) * (out_h as u64),
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });

        let mut encoder = ctx
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("lumina-copy-out"),
            });
        encoder.copy_texture_to_buffer(
            wgpu::TexelCopyTextureInfo {
                texture: &out_tex,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            wgpu::TexelCopyBufferInfo {
                buffer: &read_buf,
                layout: wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(padded),
                    rows_per_image: Some(out_h),
                },
            },
            wgpu::Extent3d {
                width: out_w,
                height: out_h,
                depth_or_array_layers: 1,
            },
        );
        ctx.queue.submit(Some(encoder.finish()));

        let slice = read_buf.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |res| {
            let _ = tx.send(res);
        });
        ctx.device.poll(wgpu::Maintain::Wait);
        rx.recv()
            .map_err(|e| format!("Readback channel error: {e}"))?
            .map_err(|e| format!("Buffer map error: {e}"))?;

        let mapped = slice.get_mapped_range();
        let mut pixels = Vec::with_capacity((out_w as usize) * (out_h as usize));
        for y in 0..out_h {
            let row_start = (y * padded) as usize;
            let row = &mapped[row_start..row_start + unpadded as usize];
            if self.target_format == wgpu::TextureFormat::Rgba32Float {
                let floats: &[f32] = bytemuck::cast_slice(row);
                for chunk in floats.chunks_exact(4) {
                    pixels.push([chunk[0], chunk[1], chunk[2], chunk[3]]);
                }
            } else {
                let halfs: &[half::f16] = bytemuck::cast_slice(row);
                for chunk in halfs.chunks_exact(4) {
                    pixels.push([
                        chunk[0].to_f32(),
                        chunk[1].to_f32(),
                        chunk[2].to_f32(),
                        chunk[3].to_f32(),
                    ]);
                }
            }
        }
        drop(mapped);
        read_buf.unmap();
        Ok(pixels)
    }

    fn rebuild_bind_group(&mut self, device: &wgpu::Device) {
        self.bind_group = make_bind_group(
            device,
            &self.bgl,
            &self.src_view,
            &self.sampler,
            &self.curve_view,
            &self.profile_view,
            &self.uniform_buf,
        );
    }
}

fn tex_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Texture {
            sample_type: wgpu::TextureSampleType::Float { filterable: true },
            view_dimension: wgpu::TextureViewDimension::D2,
            multisampled: false,
        },
        count: None,
    }
}

fn sampler_entry(binding: u32) -> wgpu::BindGroupLayoutEntry {
    wgpu::BindGroupLayoutEntry {
        binding,
        visibility: wgpu::ShaderStages::FRAGMENT,
        ty: wgpu::BindingType::Sampler(wgpu::SamplerBindingType::Filtering),
        count: None,
    }
}

fn make_bind_group(
    device: &wgpu::Device,
    bgl: &wgpu::BindGroupLayout,
    src_view: &wgpu::TextureView,
    sampler: &wgpu::Sampler,
    curve_view: &wgpu::TextureView,
    profile_view: &wgpu::TextureView,
    uniform_buf: &wgpu::Buffer,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some("lumina-develop-bg"),
        layout: bgl,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(src_view),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: wgpu::BindingResource::Sampler(sampler),
            },
            wgpu::BindGroupEntry {
                binding: 2,
                resource: wgpu::BindingResource::TextureView(curve_view),
            },
            wgpu::BindGroupEntry {
                binding: 3,
                resource: wgpu::BindingResource::TextureView(profile_view),
            },
            wgpu::BindGroupEntry {
                binding: 4,
                resource: uniform_buf.as_entire_binding(),
            },
        ],
    })
}

fn create_rgba32f_or_16f_tex(
    ctx: &GpuContext,
    label: &str,
    width: u32,
    height: u32,
) -> wgpu::Texture {
    ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    })
}

fn create_identity_lut(ctx: &GpuContext, label: &str, size: u32) -> wgpu::Texture {
    let tex = ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some(label),
        size: wgpu::Extent3d {
            width: size,
            height: 1,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba16Float,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let mut data = Vec::with_capacity((size as usize) * 4);
    for i in 0..size {
        let v = half::f16::from_f32(i as f32 / (size.saturating_sub(1).max(1) as f32));
        data.push(v);
        data.push(v);
        data.push(v);
        data.push(half::f16::from_f32(1.0));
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
            bytes_per_row: Some(size * 8),
            rows_per_image: Some(1),
        },
        wgpu::Extent3d {
            width: size,
            height: 1,
            depth_or_array_layers: 1,
        },
    );
    tex
}
