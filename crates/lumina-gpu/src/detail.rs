use bytemuck::{Pod, Zeroable};
use serde::{Deserialize, Serialize};
use wgpu::util::DeviceExt;

use crate::device::GpuContext;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct DetailParams {
    pub luma_nr: f32,
    pub luma_detail: f32,
    pub color_nr: f32,
    /// 0 = off, 1 = natural, 2 = capture_one, 3 = crisp
    pub sharpen_mode: u32,
    pub iso: f32,
}

impl Default for DetailParams {
    fn default() -> Self {
        Self {
            luma_nr: 0.0,
            luma_detail: 50.0,
            color_nr: 0.0,
            sharpen_mode: 2,
            iso: 400.0,
        }
    }
}

#[repr(C)]
#[derive(Copy, Clone, Debug, Pod, Zeroable)]
struct DetailUniforms {
    denoise: [f32; 4],
    sharpen: [f32; 4],
}

pub struct ComputeDetailPipeline {
    denoise_pipeline: wgpu::ComputePipeline,
    sharpen_pipeline: wgpu::ComputePipeline,
    bgl: wgpu::BindGroupLayout,
    uniform_buf: wgpu::Buffer,
}

impl ComputeDetailPipeline {
    pub fn new(ctx: &GpuContext) -> Self {
        let shader = ctx
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("lumina-compute-detail-wgsl"),
                source: wgpu::ShaderSource::Wgsl(include_str!("shaders/detail.wgsl").into()),
            });

        let bgl = ctx
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("lumina-detail-bgl"),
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
                label: Some("lumina-detail-layout"),
                bind_group_layouts: &[&bgl],
                push_constant_ranges: &[],
            });

        let denoise_pipeline =
            ctx.device
                .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some("lumina-denoise-ycbcr"),
                    layout: Some(&layout),
                    module: &shader,
                    entry_point: Some("cs_denoise_ycbcr"),
                    compilation_options: Default::default(),
                    cache: None,
                });

        let sharpen_pipeline =
            ctx.device
                .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                    label: Some("lumina-capture-sharpen"),
                    layout: Some(&layout),
                    module: &shader,
                    entry_point: Some("cs_capture_sharpen"),
                    compilation_options: Default::default(),
                    cache: None,
                });

        let init = DetailUniforms {
            denoise: [0.0; 4],
            sharpen: [0.0; 4],
        };
        let uniform_buf = ctx
            .device
            .create_buffer_init(&wgpu::util::BufferInitDescriptor {
                label: Some("lumina-detail-uniforms"),
                contents: bytemuck::bytes_of(&init),
                usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            });

        Self {
            denoise_pipeline,
            sharpen_pipeline,
            bgl,
            uniform_buf,
        }
    }

    pub fn run_denoise(
        &self,
        ctx: &GpuContext,
        src_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        params: &DetailParams,
    ) {
        self.dispatch(&self.denoise_pipeline, ctx, src_view, dst_view, width, height, params);
    }

    pub fn run_capture_sharpen(
        &self,
        ctx: &GpuContext,
        src_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        params: &DetailParams,
    ) {
        self.dispatch(&self.sharpen_pipeline, ctx, src_view, dst_view, width, height, params);
    }

    fn dispatch(
        &self,
        pipeline: &wgpu::ComputePipeline,
        ctx: &GpuContext,
        src_view: &wgpu::TextureView,
        dst_view: &wgpu::TextureView,
        width: u32,
        height: u32,
        params: &DetailParams,
    ) {
        let u = DetailUniforms {
            denoise: [params.luma_nr, params.luma_detail, params.color_nr, 0.0],
            sharpen: [params.sharpen_mode as f32, params.iso, width as f32, height as f32],
        };
        ctx.queue
            .write_buffer(&self.uniform_buf, 0, bytemuck::bytes_of(&u));

        let bind_group = ctx.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("lumina-detail-bg"),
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
                label: Some("lumina-detail-encoder"),
            });
        {
            let mut cpass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("lumina-detail-pass"),
                timestamp_writes: None,
            });
            cpass.set_pipeline(pipeline);
            cpass.set_bind_group(0, &bind_group, &[]);
            cpass.dispatch_workgroups(width.div_ceil(16), height.div_ceil(16), 1);
        }
        ctx.queue.submit(Some(encoder.finish()));
    }
}
