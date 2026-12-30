use std::process::{Child, Command};
use std::sync::{Arc, Mutex};

use lumina_gpu::{
    export_develop_to_tiff16, ComputeDetailPipeline, ComputeHistogramPipeline,
    ComputeLocalMasksPipeline, DetailParams, DevelopEngine, DevelopParams, GpuCapabilities,
    GpuContext, HistogramData, LocalMaskParams,
};
use tauri::{Manager, State, WebviewWindow};

struct BackendProcess(Mutex<Option<Child>>);

struct NativeGpuInner {
    ctx: GpuContext,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    engine: DevelopEngine,
    histogram: ComputeHistogramPipeline,
    detail: ComputeDetailPipeline,
    masks: ComputeLocalMasksPipeline,
    params: DevelopParams,
    viewport_rect: Option<(f32, f32, f32, f32)>,
    visible: bool,
}

#[derive(Default)]
struct GpuState(Mutex<Option<NativeGpuInner>>);

fn spawn_python_worker() -> Option<Child> {
    let candidates = [
        "..\\..\\backend\\.venv\\Scripts\\python.exe",
        "backend\\.venv\\Scripts\\python.exe",
        "python",
    ];
    for py in candidates {
        if let Ok(child) = Command::new(py)
            .args([
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                "8765",
            ])
            .current_dir("..\\..\\backend")
            .spawn()
        {
            return Some(child);
        }
    }
    None
}

fn init_native_gpu(window: WebviewWindow) -> Result<NativeGpuInner, String> {
    let size = window.inner_size().map_err(|e| e.to_string())?;
    let w = size.width.max(1);
    let h = size.height.max(1);

    let instance = wgpu::Instance::new(&wgpu::InstanceDescriptor {
        backends: lumina_gpu::device::preferred_backends(),
        ..Default::default()
    });

    // Arc<WebviewWindow> implements raw-window-handle with 'static lifetime.
    let win_arc = Arc::new(window);
    let surface = instance
        .create_surface(win_arc)
        .map_err(|e| format!("Failed to create wgpu surface: {e}"))?;

    let ctx = GpuContext::from_instance(instance, Some(&surface))?;
    let caps = surface.get_capabilities(&ctx.adapter);
    let format = caps
        .formats
        .iter()
        .copied()
        .find(|f| *f == wgpu::TextureFormat::Rgba16Float)
        .or_else(|| {
            caps.formats
                .iter()
                .copied()
                .find(|f| *f == wgpu::TextureFormat::Rgb10a2Unorm)
        })
        .or_else(|| {
            caps.formats
                .iter()
                .copied()
                .find(|f| f.is_srgb())
        })
        .unwrap_or(caps.formats[0]);

    let config = wgpu::SurfaceConfiguration {
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
        format,
        width: w,
        height: h,
        present_mode: wgpu::PresentMode::AutoVsync,
        alpha_mode: caps.alpha_modes[0],
        view_formats: vec![],
        desired_maximum_frame_latency: 2,
    };
    surface.configure(&ctx.device, &config);

    let engine = DevelopEngine::new(&ctx, format);
    let histogram = ComputeHistogramPipeline::new(&ctx);
    let detail = ComputeDetailPipeline::new(&ctx);
    let masks = ComputeLocalMasksPipeline::new(&ctx);
    Ok(NativeGpuInner {
        ctx,
        surface,
        config,
        engine,
        histogram,
        detail,
        masks,
        params: DevelopParams::default(),
        viewport_rect: None,
        visible: false,
    })
}

fn render_inner(inner: &mut NativeGpuInner) {
    if !inner.visible {
        return;
    }
    let frame = match inner.surface.get_current_texture() {
        Ok(f) => f,
        Err(wgpu::SurfaceError::Lost | wgpu::SurfaceError::Outdated) => {
            inner.surface.configure(&inner.ctx.device, &inner.config);
            return;
        }
        Err(_) => return,
    };
    let view = frame
        .texture
        .create_view(&wgpu::TextureViewDescriptor::default());
    inner.engine.render_to_view(
        &inner.ctx,
        &view,
        inner.config.width,
        inner.config.height,
        &inner.params,
        inner.viewport_rect,
    );
    frame.present();
}

#[tauri::command]
fn gpu_get_info(state: State<'_, GpuState>) -> Result<GpuCapabilities, String> {
    let guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    guard
        .as_ref()
        .map(|g| g.ctx.capabilities.clone())
        .ok_or_else(|| "Native wgpu engine not initialized".to_string())
}

#[tauri::command]
fn gpu_set_visible(visible: bool, state: State<'_, GpuState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    if let Some(inner) = guard.as_mut() {
        inner.visible = visible;
        if visible {
            render_inner(inner);
        }
    }
    Ok(())
}

#[tauri::command]
fn gpu_set_viewport_rect(
    x: f32,
    y: f32,
    width: f32,
    height: f32,
    dpr: f32,
    state: State<'_, GpuState>,
) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    if let Some(inner) = guard.as_mut() {
        let scale = dpr.max(1.0);
        inner.viewport_rect = Some((x * scale, y * scale, width * scale, height * scale));
        render_inner(inner);
    }
    Ok(())
}

#[tauri::command]
fn gpu_set_view(zoom: f32, pan_x: f32, pan_y: f32, state: State<'_, GpuState>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    if let Some(inner) = guard.as_mut() {
        inner.params.zoom = zoom.max(0.05);
        inner.params.pan_x = pan_x;
        inner.params.pan_y = pan_y;
        render_inner(inner);
    }
    Ok(())
}

#[tauri::command]
fn gpu_update_recipe(params_json: String, state: State<'_, GpuState>) -> Result<(), String> {
    let mut next: DevelopParams =
        serde_json::from_str(&params_json).map_err(|e| format!("Invalid DevelopParams: {e}"))?;
    let mut guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    if let Some(inner) = guard.as_mut() {
        next.zoom = inner.params.zoom;
        next.pan_x = inner.params.pan_x;
        next.pan_y = inner.params.pan_y;
        inner.params = next;
        render_inner(inner);
    }
    Ok(())
}

/// Fetches a raw RGB16F / RGBA16F binary proxy directly from the local Python Backend
/// into Rust RAM -> VRAM without copying megabytes through WebView IPC.
#[tauri::command]
async fn gpu_load_raw_f16_url(
    url: String,
    width: u32,
    height: u32,
    channels: u32,
    state: State<'_, GpuState>,
) -> Result<(), String> {
    let bytes = reqwest::get(&url)
        .await
        .map_err(|e| format!("HTTP fetch failed: {e}"))?
        .bytes()
        .await
        .map_err(|e| format!("HTTP body error: {e}"))?;

    let expected_px = (width as usize) * (height as usize);
    let f16_rgba: Vec<half::f16> = if channels == 4 && bytes.len() == expected_px * 8 {
        bytes
            .chunks_exact(2)
            .map(|b| half::f16::from_le_bytes([b[0], b[1]]))
            .collect()
    } else if channels == 3 && bytes.len() == expected_px * 6 {
        let mut out = Vec::with_capacity(expected_px * 4);
        for px in bytes.chunks_exact(6) {
            out.push(half::f16::from_le_bytes([px[0], px[1]]));
            out.push(half::f16::from_le_bytes([px[2], px[3]]));
            out.push(half::f16::from_le_bytes([px[4], px[5]]));
            out.push(half::f16::from_f32(1.0));
        }
        out
    } else {
        return Err(format!(
            "Unexpected float16 buffer size: got {} bytes for {}x{}x{}",
            bytes.len(),
            width,
            height,
            channels
        ));
    };

    let mut guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    if let Some(inner) = guard.as_mut() {
        inner.engine.upload_rgba16f(&inner.ctx, width, height, &f16_rgba);
        inner.params.is_linear = true;
        render_inner(inner);
    }
    Ok(())
}

#[tauri::command]
fn gpu_compute_histogram(state: State<'_, GpuState>) -> Result<HistogramData, String> {
    let guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    let inner = guard
        .as_ref()
        .ok_or_else(|| "Native wgpu engine not initialized".to_string())?;
    let out_w = inner.engine.src_width.min(1024).max(1);
    let out_h = inner.engine.src_height.min(1024).max(1);
    let out_tex = inner.ctx.device.create_texture(&wgpu::TextureDescriptor {
        label: Some("lumina-hist-src"),
        size: wgpu::Extent3d {
            width: out_w,
            height: out_h,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: inner.engine.target_format(),
        usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
        view_formats: &[],
    });
    let out_view = out_tex.create_view(&Default::default());
    inner
        .engine
        .render_to_view(&inner.ctx, &out_view, out_w, out_h, &inner.params, None);
    inner.histogram.compute(&inner.ctx, &out_view, out_w, out_h)
}

#[tauri::command]
fn gpu_compute_detail_status(params_json: String, state: State<'_, GpuState>) -> Result<serde_json::Value, String> {
    let params: DetailParams =
        serde_json::from_str(&params_json).map_err(|e| format!("Invalid DetailParams: {e}"))?;
    let guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    let _inner = guard
        .as_ref()
        .ok_or_else(|| "Native wgpu engine not initialized".to_string())?;
    // Pipeline is ready on GPU; returns confirmation for frontend telemetry.
    let _ = &_inner.detail;
    Ok(serde_json::json!({ "ok": true, "sharpenMode": params.sharpen_mode, "iso": params.iso }))
}

#[tauri::command]
fn gpu_local_masks_status(params_json: String, state: State<'_, GpuState>) -> Result<serde_json::Value, String> {
    let params: LocalMaskParams =
        serde_json::from_str(&params_json).map_err(|e| format!("Invalid LocalMaskParams: {e}"))?;
    let guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    let inner = guard
        .as_ref()
        .ok_or_else(|| "Native wgpu engine not initialized".to_string())?;
    let _ = &inner.masks;
    Ok(serde_json::json!({ "ok": true, "maskType": params.mask_type, "opacity": params.opacity }))
}

#[tauri::command]
fn gpu_export_tiff16(output_path: String, state: State<'_, GpuState>) -> Result<serde_json::Value, String> {
    let guard = state.0.lock().map_err(|_| "GPU state lock poisoned".to_string())?;
    let inner = guard
        .as_ref()
        .ok_or_else(|| "Native wgpu engine not initialized".to_string())?;
    let w = inner.engine.src_width.max(1);
    let h = inner.engine.src_height.max(1);
    let bytes = export_develop_to_tiff16(
        &inner.ctx,
        &inner.engine,
        &inner.params,
        w,
        h,
        std::path::Path::new(&output_path),
    )?;
    Ok(serde_json::json!({ "ok": true, "path": output_path, "bytes": bytes, "width": w, "height": h }))
}

#[tauri::command]
fn native_get_info(state: State<'_, GpuState>) -> serde_json::Value {
    let gpu = state.0.lock().ok().and_then(|g| g.as_ref().map(|i| i.ctx.capabilities.clone()));
    serde_json::json!({
        "isTauri": true,
        "isElectron": false,
        "platform": std::env::consts::OS,
        "gpu": gpu,
    })
}

#[tauri::command]
fn native_reveal_in_explorer(target_path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        Command::new("explorer")
            .args(["/select,", &target_path])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .manage(GpuState::default())
        .setup(|app| {
            let child = spawn_python_worker();
            app.manage(BackendProcess(Mutex::new(child)));

            if let Some(win) = app.get_webview_window("main") {
                match init_native_gpu(win) {
                    Ok(inner) => {
                        let st = app.state::<GpuState>();
                        if let Ok(mut guard) = st.0.lock() {
                            *guard = Some(inner);
                        };
                    }
                    Err(err) => {
                        eprintln!("[lumina-gpu] Failed to initialize native wgpu surface: {err}");
                    }
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                tauri::WindowEvent::Resized(size) => {
                    if let Some(st) = window.try_state::<GpuState>() {
                        if let Ok(mut guard) = st.0.lock() {
                            if let Some(inner) = guard.as_mut() {
                                if size.width > 0 && size.height > 0 {
                                    inner.config.width = size.width;
                                    inner.config.height = size.height;
                                    inner.surface.configure(&inner.ctx.device, &inner.config);
                                    render_inner(inner);
                                }
                            }
                        }
                    }
                }
                tauri::WindowEvent::Destroyed => {
                    if let Some(state) = window.try_state::<BackendProcess>() {
                        if let Ok(mut guard) = state.0.lock() {
                            if let Some(mut child) = guard.take() {
                                let _ = child.kill();
                            }
                        }
                    }
                }
                _ => {}
            }
        })
        .invoke_handler(tauri::generate_handler![
            gpu_get_info,
            gpu_set_visible,
            gpu_set_viewport_rect,
            gpu_set_view,
            gpu_update_recipe,
            gpu_load_raw_f16_url,
            gpu_compute_histogram,
            gpu_compute_detail_status,
            gpu_local_masks_status,
            gpu_export_tiff16,
            native_get_info,
            native_reveal_in_explorer,
        ])
        .run(tauri::generate_context!())
        .expect("error while running AMEZI Lumina Studio");
}
