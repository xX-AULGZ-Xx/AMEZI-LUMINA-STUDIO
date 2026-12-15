"""On-Demand ONNX Model Registry with NVIDIA CUDA / TensorRT FP16, DirectML & CPU Auto-Fallback."""

from __future__ import annotations

import gc
import hashlib
import os
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx

from app.core.gpu_runtime import (
    GpuConfig,
    build_ort_providers,
    detect_gpu_hardware,
    format_accelerator_label,
    load_gpu_config,
    preload_nvidia_cuda_dlls,
    save_gpu_config,
)

try:
    import onnxruntime as ort
except ImportError:  # pragma: no cover
    ort = None


_DML_EXEC_LOCK = threading.Lock()


class _LockedOrtSession:
    """Thread-safe proxy around onnxruntime.InferenceSession.

    DirectML ExecutionProvider on Windows is NOT safe for concurrent `.run()` calls across
    FastAPI worker threads (causes native C++ access violation / VRAM crash during Batch Export).
    """

    def __init__(self, session: Any, lock: threading.Lock | None = None) -> None:
        self._session = session
        self._run_lock = lock or threading.Lock()

    def run(self, *args: Any, **kwargs: Any) -> Any:
        with self._run_lock:
            return self._session.run(*args, **kwargs)

    def get_inputs(self) -> Any:
        return self._session.get_inputs()

    def get_outputs(self) -> Any:
        return self._session.get_outputs()

    def get_providers(self) -> Any:
        return self._session.get_providers()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._session, name)


@dataclass(frozen=True)
class ModelSpec:
    id: str
    name: str
    filename: str
    url: str
    size_mb: float
    sha256: str | None = None
    description: str = ""


DEFAULT_MODELS: dict[str, ModelSpec] = {
    "yunet_face_detect": ModelSpec(
        id="yunet_face_detect",
        name="YuNet Face Detector",
        filename="face_detection_yunet_2023mar.onnx",
        url="https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx",
        size_mb=0.23,
        description="Fast multi-face detector for 2-stage high-precision portrait face cropping",
    ),
    "bisenet_face_parse": ModelSpec(
        id="bisenet_face_parse",
        name="BiSeNet ResNet34 Face Parsing",
        filename="bisenet_resnet34_face_parsing.onnx",
        url="https://github.com/yakhyo/face-parsing/releases/download/weights/resnet34.onnx",
        size_mb=51.0,
        description="19-class semantic face parsing (skin, eyes, under-eye, lips, teeth, hair)",
    ),
    "modnet_portrait_matting": ModelSpec(
        id="modnet_portrait_matting",
        name="MODNet Portrait Matting",
        filename="modnet_photographic_portrait_matting.onnx",
        url="https://huggingface.co/Xenova/modnet/resolve/main/onnx/model.onnx",
        size_mb=25.0,
        description="Hair-preserving subject/backdrop alpha matting for Studio Backdrop Cleaner",
    ),
    "rmbg_14_fp16": ModelSpec(
        id="rmbg_14_fp16",
        name="BRIA RMBG-1.4 High-Res Matting (1024px)",
        filename="rmbg_14_fp16.onnx",
        url="https://huggingface.co/briaai/RMBG-1.4/resolve/main/onnx/model_fp16.onnx",
        size_mb=44.2,
        description="Optional 1024px high-precision Subject/Background/Hair matting (auto-replaces MODNet when installed)",
    ),
    "mediapipe_face_mesh": ModelSpec(
        id="mediapipe_face_mesh",
        name="MediaPipe 468-Point 3D Face Mesh",
        filename="face_landmark_468.onnx",
        url="https://huggingface.co/hayashiLin/deepfacelivemodels/resolve/main/FaceMesh.onnx",
        size_mb=2.2,
        description="468-point 3D facial landmarks for precision Face Slim, Jawline, Eyes, Nose & Smile reshape",
    ),
    "depth_anything_v2_vits": ModelSpec(
        id="depth_anything_v2_vits",
        name="Depth Anything V2 Small (AI Lens Blur)",
        filename="depth_anything_v2_vits.onnx",
        url="https://huggingface.co/onnx-community/depth-anything-v2-small/resolve/main/onnx/model.onnx",
        size_mb=98.0,
        description="Optional neural monocular depth map for ultra-accurate AI Lens Blur / Creamy Bokeh",
    ),
    "depth_anything_v2_vitb": ModelSpec(
        id="depth_anything_v2_vitb",
        name="Depth Anything V2 Base — Ultra Bokeh",
        filename="depth_anything_v2_vitb_fp16.onnx",
        url="https://huggingface.co/onnx-community/depth-anything-v2-base/resolve/main/onnx/model_fp16.onnx",
        size_mb=195.0,
        description="Optional Ultra-tier neural depth model for razor-sharp hair/edge separation in AI Lens Blur (auto-replaces Small when installed)",
    ),
    "birefnet_lite": ModelSpec(
        id="birefnet_lite",
        name="BiRefNet-Lite 1024px — Ultra Hair Matting",
        filename="birefnet_lite_fp16.onnx",
        url="https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model_fp16.onnx",
        size_mb=88.0,
        description="Optional Ultra-tier 1024px portrait/hair matting model (auto-preferred over RMBG-1.4/MODNet when installed)",
    ),
    "realesrgan_x2plus": ModelSpec(
        id="realesrgan_x2plus",
        name="Real-ESRGAN 2x Super-Resolution",
        filename="realesrgan_x2plus.onnx",
        url="https://huggingface.co/fernandotonon/QtMeshEditor-realesrgan-onnx/resolve/main/RealESRGAN_x2plus.onnx",
        size_mb=64.1,
        description="Optional neural 2x Super-Resolution upscaler for Pro Export Studio",
    ),
    "skyseg_u2net": ModelSpec(
        id="skyseg_u2net",
        name="U-2-Net AI Sky Segmentation",
        filename="skyseg.onnx",
        url="https://huggingface.co/JianyuanWang/skyseg/resolve/main/skyseg.onnx",
        size_mb=168.0,
        description="Neural Sky Segmentation (DirectML GPU) for pixel-accurate tree, roof & hair sky replacement",
    ),
    "lama_inpaint": ModelSpec(
        id="lama_inpaint",
        name="LaMa Neural Object Eraser",
        filename="lama_fp32.onnx",
        url="https://huggingface.co/Carve/LaMa-ONNX/resolve/main/lama_fp32.onnx",
        size_mb=198.4,
        description="LaMa Neural Inpainting (DirectML GPU) for AI Magic Eraser (removes people, wires, signs cleanly)",
    ),
}


def get_default_models_dir() -> Path:
    custom = os.environ.get("AMEZI_LUMINA_MODELS_DIR")
    if custom:
        return Path(custom)
    appdata = os.environ.get("APPDATA")
    if appdata:
        return Path(appdata) / "AMEZI_Lumina" / "models"
    return Path.home() / ".amezi_lumina" / "models"


def _compute_adaptive_session_cap() -> int:
    """Auto-size ONNX session pool from GPU VRAM so multi-model Portrait AI never thrashes."""
    try:
        hw = detect_gpu_hardware()
        gpus = hw.get("nvidiaGpus") or hw.get("gpus") or []
        max_vram_mb = max((float(g.get("vramTotalMb") or 0.0) for g in gpus), default=0.0)
        if max_vram_mb >= 7500.0:
            return 6
        if max_vram_mb >= 5500.0:
            return 5
        if max_vram_mb >= 3500.0:
            return 4
        if max_vram_mb > 0.0:
            return 3
    except Exception:
        pass
    # Safe modern desktop default (holds YuNet + BiSeNet + FaceMesh + RMBG simultaneously)
    return 4


class ModelRegistry:
    def __init__(
        self,
        models_dir: Path | None = None,
        config_dir: Path | None = None,
        max_loaded_sessions: int | None = None,
        idle_unload_seconds: float = 90.0,
    ) -> None:
        preload_nvidia_cuda_dlls()
        self.models_dir = models_dir or get_default_models_dir()
        self.models_dir.mkdir(parents=True, exist_ok=True)
        self.config_dir = config_dir or self.models_dir.parent
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.gpu_config_path = self.config_dir / "gpu_config.json"
        self.trt_cache_dir = self.config_dir / "trt_cache"
        self.gpu_config: GpuConfig = load_gpu_config(self.gpu_config_path)
        resolved_cap = _compute_adaptive_session_cap() if max_loaded_sessions is None else int(max_loaded_sessions)
        self.max_loaded_sessions = max(1, resolved_cap)
        self.idle_unload_seconds = max(5.0, float(idle_unload_seconds))
        self._sessions: OrderedDict[str, tuple[Any, float]] = OrderedDict()
        self._failed_providers: set[str] = set()
        self._lock = threading.Lock()
        self._idle_timer: threading.Timer | None = None

    def _schedule_idle_unload_locked(self) -> None:
        if self._idle_timer is not None:
            self._idle_timer.cancel()
            self._idle_timer = None
        if not self._sessions:
            return
        timer = threading.Timer(self.idle_unload_seconds, self.unload_idle_sessions)
        timer.daemon = True
        self._idle_timer = timer
        timer.start()

    def unload_idle_sessions(self) -> int:
        """Evict ONNX GPU sessions idle longer than `idle_unload_seconds` and release VRAM."""
        now = time.monotonic()
        removed = 0
        with self._lock:
            stale_keys = [
                k for k, (_, ts) in self._sessions.items()
                if (now - ts) >= self.idle_unload_seconds
            ]
            for k in stale_keys:
                self._sessions.pop(k, None)
                removed += 1
            if self._sessions:
                self._schedule_idle_unload_locked()
            elif self._idle_timer is not None:
                self._idle_timer.cancel()
                self._idle_timer = None
        if removed > 0:
            gc.collect()
        return removed

    def release_all_sessions(self) -> int:
        """Immediately release all cached ONNX GPU sessions and return VRAM to the OS."""
        with self._lock:
            count = len(self._sessions)
            self._sessions.clear()
            if self._idle_timer is not None:
                self._idle_timer.cancel()
                self._idle_timer = None
        if count > 0:
            gc.collect()
        return count

    def raw_available_providers(self) -> list[str]:
        if ort is None:
            return []
        return list(ort.get_available_providers())

    def available_providers(self) -> list[str]:
        chain = self.configured_provider_chain()
        return [p[0] if isinstance(p, tuple) else p for p in chain]

    def configured_provider_chain(self) -> list[str | tuple[str, dict[str, Any]]]:
        raw = [p for p in self.raw_available_providers() if p not in self._failed_providers]
        if not raw:
            raw = self.raw_available_providers()
        if not raw:
            return []
        return build_ort_providers(self.gpu_config, raw, trt_cache_dir=self.trt_cache_dir)

    def active_accelerator(self) -> str:
        chain = self.configured_provider_chain()
        return format_accelerator_label(chain, self.gpu_config)

    def get_gpu_status(self) -> dict[str, Any]:
        raw_providers = self.raw_available_providers()
        gpus = detect_gpu_hardware()
        has_nvidia_hw = any(g.get("vendor") == "NVIDIA" for g in gpus)
        has_cuda_ort = "CUDAExecutionProvider" in raw_providers
        has_trt_ort = "TensorrtExecutionProvider" in raw_providers
        return {
            "accelerator": self.active_accelerator(),
            "config": self.gpu_config.to_dict(),
            "availableProviders": raw_providers,
            "activeChain": self.available_providers(),
            "gpus": gpus,
            "hasNvidiaHardware": has_nvidia_hw,
            "hasCudaRuntime": has_cuda_ort,
            "hasTensorrtRuntime": has_trt_ort,
            "cudaUpgradeRecommended": bool(has_nvidia_hw and not has_cuda_ort),
            "loadedSessions": len(self._sessions),
        }

    def update_gpu_config(self, patch: dict[str, Any]) -> dict[str, Any]:
        merged = self.gpu_config.to_dict()
        merged.update({k: v for k, v in patch.items() if v is not None})
        new_cfg = GpuConfig.from_dict(merged)
        with self._lock:
            self.gpu_config = new_cfg
            save_gpu_config(self.gpu_config_path, new_cfg)
            # Clear cached ONNX sessions & failed-provider cache so next inference retries cleanly
            self._sessions.clear()
            self._failed_providers.clear()
        return self.get_gpu_status()

    def model_path(self, model_id: str) -> Path:
        spec = DEFAULT_MODELS[model_id]
        return self.models_dir / spec.filename

    def is_installed(self, model_id: str) -> bool:
        path = self.model_path(model_id)
        return path.exists() and path.stat().st_size > 1024

    def status(self) -> list[dict[str, Any]]:
        result = []
        for mid, spec in DEFAULT_MODELS.items():
            path = self.model_path(mid)
            result.append(
                {
                    "id": mid,
                    "name": spec.name,
                    "filename": spec.filename,
                    "sizeMb": spec.size_mb,
                    "description": spec.description,
                    "installed": self.is_installed(mid),
                    "path": str(path),
                }
            )
        return result

    def download_model(self, model_id: str) -> Path:
        spec = DEFAULT_MODELS[model_id]
        dest = self.model_path(model_id)
        tmp = dest.with_suffix(".tmp")
        with httpx.stream("GET", spec.url, follow_redirects=True, timeout=180.0) as resp:
            resp.raise_for_status()
            h = hashlib.sha256()
            with tmp.open("wb") as f:
                for chunk in resp.iter_bytes(chunk_size=1024 * 256):
                    f.write(chunk)
                    h.update(chunk)
        if spec.sha256 and h.hexdigest().lower() != spec.sha256.lower():
            tmp.unlink(missing_ok=True)
            raise ValueError(f"SHA256 mismatch for {model_id}")
        tmp.replace(dest)
        # Clear cached session if re-downloaded
        self._sessions.pop(model_id, None)
        return dest

    def get_session(self, model_id: str) -> Any | None:
        if ort is None:
            return None
        with self._lock:
            if model_id in self._sessions:
                sess, _ = self._sessions[model_id]
                self._sessions[model_id] = (sess, time.monotonic())
                self._sessions.move_to_end(model_id)
                self._schedule_idle_unload_locked()
                return sess
        path = self.model_path(model_id)
        if not self.is_installed(model_id):
            return None

        # Pre-evict oldest GPU session(s) BEFORE allocating the new model so peak VRAM stays bounded!
        evicted_before = False
        with self._lock:
            while len(self._sessions) >= self.max_loaded_sessions:
                self._sessions.popitem(last=False)
                evicted_before = True
        if evicted_before:
            gc.collect()

        sess_opts = ort.SessionOptions()
        sess_opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        sess_opts.log_severity_level = 3  # Suppress noisy non-fatal EP warnings
        try:
            sess_opts.add_session_config_entry(
                "session.memory.enable_memory_arena_shrinkage", "cpu:0;gpu:0"
            )
        except Exception:
            pass

        chain = self.configured_provider_chain()
        chain_names = [p[0] if isinstance(p, tuple) else p for p in chain]
        if "DmlExecutionProvider" in chain_names:
            # DirectML requires sequential execution & disabled mem pattern for stability;
            # disable CPU arena to avoid redundant host+GPU buffer retention.
            sess_opts.enable_mem_pattern = False
            sess_opts.enable_cpu_mem_arena = False
            sess_opts.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL

        sess = None
        last_err: Exception | None = None
        # Try configured provider chain first; if a GPU provider fails to init (e.g. headless/RDP
        # DirectML adapter error C0262002, missing cuDNN, or OOM), gracefully step down and remember
        # the failed provider so subsequent models don't repeat the failed GPU init or spam logs.
        for start_idx in range(len(chain)):
            sub_chain = chain[start_idx:]
            requested_top = sub_chain[0][0] if isinstance(sub_chain[0], tuple) else sub_chain[0]
            try:
                sess = ort.InferenceSession(str(path), sess_options=sess_opts, providers=sub_chain)
                actual = set(sess.get_providers())
                if requested_top != "CPUExecutionProvider" and requested_top not in actual:
                    with self._lock:
                        self._failed_providers.add(requested_top)
                break
            except Exception as exc:
                if requested_top != "CPUExecutionProvider":
                    with self._lock:
                        self._failed_providers.add(requested_top)
                last_err = exc
                continue
        if sess is None:
            if last_err is not None:
                raise last_err
            return None

        # DirectML shares a single D3D12 command queue across sessions -> serialize via _DML_EXEC_LOCK
        actual_providers = set(sess.get_providers())
        exec_lock = _DML_EXEC_LOCK if "DmlExecutionProvider" in actual_providers else threading.Lock()
        wrapped_sess = _LockedOrtSession(sess, lock=exec_lock)

        evicted_after = False
        with self._lock:
            self._sessions[model_id] = (wrapped_sess, time.monotonic())
            self._sessions.move_to_end(model_id)
            while len(self._sessions) > self.max_loaded_sessions:
                self._sessions.popitem(last=False)
                evicted_after = True
            self._schedule_idle_unload_locked()
        if evicted_after:
            gc.collect()
        return wrapped_sess
