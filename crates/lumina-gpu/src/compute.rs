use serde::{Deserialize, Serialize};

use crate::device::GpuContext;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistogramData {
    pub r: Vec<u32>,
    pub g: Vec<u32>,
    pub b: Vec<u32>,
    pub luma: Vec<u32>,
    pub total_pixels: u32,
    pub clip_low_pct: f32,
    pub clip_high_pct: f32,
}

pub struct ComputeHistogramPipeline {
    pipeline: wgpu::ComputePipeline,
    bgl: wgpu::BindGroupLayout,
    hist_buf: wgpu::Buffer,
    read_buf: wgpu::Buffer,
}

impl ComputeHistogramPipeline {
    pub fn new(ctx: &GpuContext) -> Self {
        let shader = ctx
            .device
            .create_shader_module(wgpu::ShaderModuleDescriptor {
                label: Some("lumina-compute-histogram-wgsl"),
                source: wgpu::ShaderSource::Wgsl(include_str!("shaders/histogram.wgsl").into()),
            });

        let bgl = ctx
            .device
            .create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
                label: Some("lumina-hist-bgl"),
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
                        ty: wgpu::BindingType::Buffer {
                            ty: wgpu::BufferBindingType::Storage { read_only: false },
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
                label: Some("lumina-hist-layout"),
                bind_group_layouts: &[&bgl],
                push_constant_ranges: &[],
            });

        let pipeline = ctx
            .device
            .create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
                label: Some("lumina-hist-pipeline"),
                layout: Some(&layout),
                module: &shader,
                entry_point: Some("cs_histogram"),
                compilation_options: Default::default(),
                cache: None,
            });

        let buf_size = (1024 * std::mem::size_of::<u32>()) as u64;
        let hist_buf = ctx.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("lumina-hist-storage"),
            size: buf_size,
            usage: wgpu::BufferUsages::STORAGE
                | wgpu::BufferUsages::COPY_SRC
                | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let read_buf = ctx.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("lumina-hist-readback"),
            size: buf_size,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });

        Self {
            pipeline,
            bgl,
            hist_buf,
            read_buf,
        }
    }

    pub fn compute(
        &self,
        ctx: &GpuContext,
        src_view: &wgpu::TextureView,
        width: u32,
        height: u32,
    ) -> Result<HistogramData, String> {
        let bind_group = ctx.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("lumina-hist-bg"),
            layout: &self.bgl,
            entries: &[
                wgpu::BindGroupEntry {
                    binding: 0,
                    resource: wgpu::BindingResource::TextureView(src_view),
                },
                wgpu::BindGroupEntry {
                    binding: 1,
                    resource: self.hist_buf.as_entire_binding(),
                },
            ],
        });

        let zero = [0u32; 1024];
        ctx.queue
            .write_buffer(&self.hist_buf, 0, bytemuck::cast_slice(&zero));

        let mut encoder = ctx
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("lumina-hist-encoder"),
            });
        {
            let mut cpass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("lumina-hist-pass"),
                timestamp_writes: None,
            });
            cpass.set_pipeline(&self.pipeline);
            cpass.set_bind_group(0, &bind_group, &[]);
            let gx = width.div_ceil(16);
            let gy = height.div_ceil(16);
            cpass.dispatch_workgroups(gx, gy, 1);
        }
        encoder.copy_buffer_to_buffer(
            &self.hist_buf,
            0,
            &self.read_buf,
            0,
            (1024 * std::mem::size_of::<u32>()) as u64,
        );
        ctx.queue.submit(Some(encoder.finish()));

        let slice = self.read_buf.slice(..);
        let (tx, rx) = std::sync::mpsc::channel();
        slice.map_async(wgpu::MapMode::Read, move |res| {
            let _ = tx.send(res);
        });
        ctx.device.poll(wgpu::Maintain::Wait);
        rx.recv()
            .map_err(|e| format!("Histogram channel error: {e}"))?
            .map_err(|e| format!("Histogram map error: {e}"))?;

        let mapped = slice.get_mapped_range();
        let bins: &[u32] = bytemuck::cast_slice(&mapped);
        let r = bins[0..256].to_vec();
        let g = bins[256..512].to_vec();
        let b = bins[512..768].to_vec();
        let luma = bins[768..1024].to_vec();
        drop(mapped);
        self.read_buf.unmap();

        let total_pixels = luma.iter().sum::<u32>().max(1);
        let clip_low_pct = (luma[0] as f32 / total_pixels as f32) * 100.0;
        let clip_high_pct = (luma[255] as f32 / total_pixels as f32) * 100.0;

        Ok(HistogramData {
            r,
            g,
            b,
            luma,
            total_pixels,
            clip_low_pct,
            clip_high_pct,
        })
    }
}
