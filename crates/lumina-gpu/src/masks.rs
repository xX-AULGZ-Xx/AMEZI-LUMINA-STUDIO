use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use wgpu::util::DeviceExt;

use crate::device::GpuContext;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct LocalMaskParams {
    /// 0 = linear, 1 = radial
    pub mask_type: u32,
    pub invert: bool,
    pub feather: f32,
    pub opacity: f32,
    /// Linear: (start_x, start_y, end_x, end_y)
    /// Radial: (cx, cy, rx, ry)
    pub coords: [f32; 4],
    pub exposure: f32,
    pub highlights: f32,
    pub shadows: f32,
    pub whites: f32,
    pub blacks: f32,
    pub contrast: f32,
    pub saturation: f32,
    pub luma_range_enabled: bool,
    pub luma_low: f32,
    pub luma_high: f32,
    pub luma_softness: f32,
}

impl Default for LocalMaskParams {
    fn default() -> Self {
        Self {
            mask_type: 0,
            invert: false,
            feather: 0.5,
            opacity: 1.0,
            coords: [0.0, 0.0, 0.0, 1.0],
            exposure: 0.0,
            highlights: 0.0,
            shadows: 0.0,
            whites: 0.0,
            blacks: 0.0,
            contrast: 0.0,
            saturation: 0.0,
            luma_range_enabled: false,
            luma_low: 0.0,
            luma_high: 1.0,
            luma_softness: 0.1,
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
struct LocalMaskUniforms {
    shape0: [f32; 4],
    coords: [f32; 4],
    adj0: [f32; 4],
    adj1: [f32; 4],
    luma_range: [f32; 4],
}

pub struct ComputeLocalMasksPipeline {
    pipeline: wgpu::ComputePipeline,
    bgl: wgpu::BindGroupLayout,
    uniform_buf: wgpu::Buffer,
}

impl ComputeLocalMasksPipeline {
    pub fn new(ctx: &GpuContext) -> Self {
        let shader = ctx
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("lumina-local-masks-wgsl"),
                source: wgpu::ShaderSource::Wgsl(include_str!("shaders/local_masks.wgsl").into()),
            });

        let bgl = ctx
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("lumina-masks-bgl"),
                entries: &[
                    wgpu::BindGroupLayoutEntry {
                        binding: 0,
                        visibility: wgpu::ShaderStages::COMPUTE,
                        ty: wgpu::BindingType::Texture {
                            sample_type: wgpu::TextureSampleType::Float { filterable: false },
                            view_dimension: wgpu::TextureViewDimension::D2,
                            multisampled: false,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 1,
                        visibility: wgpu::ShaderStages::COMPUTE,
                        ty: wgpu::BindingType::StorageTexture {
                            access: wgpu::StorageTextureAccess::WriteOnly,
                            format: wgpu::TextureFormat::Rgba16Float,
                            view_dimension: wgpu::TextureViewDimension::D2,
                        },
                        count: None,
                    },
                    wgpu::BindGroupLayoutEntry {
                        binding: 2,
                        visibility: wgpu::ShaderStages::COMPUTE,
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
                label: Some("lumina-masks-layout"),
                bind_group_layouts: &[&bgl],
                push_constant_ranges: &[],
            });

        let pipeline = ctx
            .device
            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("lumina-local-mask-pipeline"),
                layout: Some(&layout),
                module: &shader,
                entry_point: Some("cs_local_mask"),
                compilation_options: Default::default(),
                cache: None,
            });

        let init = LocalMaskUniforms {
            shape0: [0.0; 4],
            coords: [0.0; 4],
            adj0: [0.0; 4],
            adj1: [0.0; 4],
            luma_range: [0.0; 4],
        };
        let uniform_buf = ctx
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("lumina-masks-uniforms"),
                contents: bytemuck::bytes_of(&init),
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            });

        Self {
            pipeline,
            bgl,
            uniform_buf,
        }
    }

    pub fn apply(
        &self,
        ctx: &GpuContext,
        src_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        params: &LocalMaskParams,
    ) {
        let u = LocalMaskUniforms {
            shape0: [
                params.mask_type as f32,
                if params.invert { 1.0 } else { 0.0 },
                params.feather,
                params.opacity,
            ],
            coords: params.coords,
            adj0: [
                params.exposure,
                params.highlights,
                params.shadows,
                params.whites,
            ],
            adj1: [params.blacks, params.contrast, params.saturation, 0.0],
            luma_range: [
                params.luma_low,
                params.luma_high,
                params.luma_softness,
                if params.luma_range_enabled { 1.0 } else { 0.0 },
            ],
        };
        ctx.queue
            .write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&u));

        let bind_group = ctx.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("lumina-masks-bg"),
            layout: &self.bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(src_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: wgpu::BindingResource::TextureView(dst_view),
                },
                wgpu::BindGroupEntry {
                    binding: 2,
                    resource: self.uniform_buf.as_entire_binding(),
                },
            ],
        });

        let mut encoder = ctx
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("lumina-masks-encoder"),
            });
        {
            let mut cpass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("lumina-masks-pass"),
                timestamp_writes: None,
            });
            cpass.set_pipeline(&self.pipeline);
            cpass.set_bind_group(0, &bind_group, &[]);
            cpass.dispatch_workgroups(width.div_ceil(16), height.div_ceil(16), 1);
        }
        ctx.queue.submit(Some(encoder.finish()));
    }
}
