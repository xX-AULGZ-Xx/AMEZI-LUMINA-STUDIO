use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuCapabilities {
    pub adapter_name: String,
    pub backend: String,
    pub device_type: String,
    pub float32_filterable: bool,
    pub rgba16float_storage: bool,
    pub max_texture_dimension_2d: u32,
}

pub struct GpuContext {
    pub instance: wgpu::Instance,
    pub adapter: wgpu::Adapter,
    pub device: wgpu::Device,
    pub queue: wgpu::Queue,
    pub capabilities: GpuCapabilities,
}

impl GpuContext {
    /// Initialize a headless `wgpu` context preferring DirectX 12 on Windows, then Vulkan.
    pub fn new_headless() -> Result<Self, String> {
        let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
            backends: preferred_backends(),
            ..Default::default()
        });
        Self::from_instance(instance, None)
    }

    /// Initialize a `wgpu` context compatible with an existing `Surface`.
    pub fn from_instance(
        instance: wgpu::Instance,
        compatible_surface: Option<&wgpu::Surface<'_>>,
    ) -> Result<Self, String> {
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface,
            force_fallback_adapter: false,
        }))
        .or_else(|| {
            // Fallback to software / any available adapter if no discrete GPU is found.
            pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
                power_preference: wgpu::PowerPreference::LowPower,
                compatible_surface,
                force_fallback_adapter: true,
            }))
        })
        .ok_or_else(|| "No compatible wgpu GPU adapter found (DX12 / Vulkan)".to_string())?;

        let info = adapter.get_info();
        let adapter_features = adapter.features();
        let mut required_features = wgpu::Features::empty();
        if adapter_features.contains(wgpu::Features::FLOAT32_FILTERABLE) {
            required_features |= wgpu::Features::FLOAT32_FILTERABLE;
        }

        let adapter_limits = adapter.limits();
        let max_tex_2d = adapter_limits.max_texture_dimension_2d.min(8192);
        let required_limits = wgpu::Limits {
            max_texture_dimension_2d: max_tex_2d,
            ..wgpu::Limits::default()
        };

        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("lumina-gpu-device"),
                required_features,
                required_limits,
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        ))
        .map_err(|e| format!("Failed to create wgpu device: {e}"))?;

        let capabilities = GpuCapabilities {
            adapter_name: info.name,
            backend: format!("{:?}", info.backend),
            device_type: format!("{:?}", info.device_type),
            float32_filterable: required_features.contains(wgpu::Features::FLOAT32_FILTERABLE),
            rgba16float_storage: adapter_features
                .contains(wgpu::Features::TEXTURE_ADAPTER_SPECIFIC_FORMAT_FEATURES),
            max_texture_dimension_2d: max_tex_2d,
        };

        Ok(Self {
            instance,
            adapter,
            device,
            queue,
            capabilities,
        })
    }
}

pub fn preferred_backends() -> wgpu::Backends {
    #[cfg(target_os = "windows")]
    {
        wgpu::Backends::DX12 | wgpu::Backends::VULKAN
    }
    #[cfg(target_os = "macos")]
    {
        wgpu::Backends::METAL
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        wgpu::Backends::VULKAN | wgpu::Backends::GL
    }
}
