"""Phase 28: NVIDIA CUDA / TensorRT FP16 GPU Detection, DLL Preload, Provider Tuning & Config Persistence."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

try:
    import onnxruntime as ort
except ImportError:  # pragma: no cover
    ort = None


VALID_PREFERENCES = ("auto", "tensorrt", "cuda", "directml", "cpu")


@dataclass
class GpuConfig:
    preference: str = "auto"  # "auto" | "tensorrt" | "cuda" | "directml" | "cpu"
    deviceId: int = 0
    tensorrtFp16: bool = True
    vramLimitGb: float = 0.0  # 0 = auto/unlimited

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> "GpuConfig":
        d = data or {}
        pref = str(d.get("preference", "auto")).lower().strip()
        if pref not in VALID_PREFERENCES:
            pref = "auto"
        try:
            dev_id = max(0, min(15, int(d.get("deviceId", 0))))
        except (TypeError, ValueError):
            dev_id = 0
        trt_fp16 = bool(d.get("tensorrtFp16", True))
        try:
            vram = max(0.0, min(64.0, float(d.get("vramLimitGb", 0.0))))
        except (TypeError, ValueError):
            vram = 0.0
        return cls(preference=pref, deviceId=dev_id, tensorrtFp16=trt_fp16, vramLimitGb=vram)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def load_gpu_config(config_path: Path) -> GpuConfig:
    if not config_path.exists():
        return GpuConfig()
    try:
        raw = json.loads(config_path.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return GpuConfig.from_dict(raw)
    except Exception:
        pass
    return GpuConfig()


def save_gpu_config(config_path: Path, cfg: GpuConfig) -> None:
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(json.dumps(cfg.to_dict(), indent=2), encoding="utf-8")


_DLLS_PRELOADED = False


def preload_nvidia_cuda_dlls() -> None:
    """
    Register bundled pip NVIDIA CUDA 12 / cuDNN / TensorRT DLLs on Windows so
    onnxruntime-gpu discovers them automatically without requiring a system CUDA Toolkit install.
    """
    global _DLLS_PRELOADED
    if _DLLS_PRELOADED:
        return
    _DLLS_PRELOADED = True

    if ort is not None and hasattr(ort, "preload_dlls"):
        try:
            ort.preload_dlls(cuda=True, cudnn=True)
        except Exception:
            pass

    if sys.platform == "win32" and hasattr(os, "add_dll_directory"):
        site_roots = [Path(p) for p in sys.path if p and "site-packages" in p.lower()]
        for root in site_roots:
            nv_root = root / "nvidia"
            if not nv_root.exists():
                continue
            for sub in nv_root.iterdir():
                bin_dir = sub / "bin"
                if bin_dir.is_dir():
                    try:
                        os.add_dll_directory(str(bin_dir))
                    except OSError:
                        pass


def detect_gpu_hardware() -> list[dict[str, Any]]:
    """
    Probe NVIDIA GPUs via nvidia-smi (name, driver, total/used/free VRAM in MB).
    Returns [] cleanly on machines without NVIDIA drivers.
    """
    smi = shutil.which("nvidia-smi")
    if not smi:
        win_smi = Path("C:/Windows/System32/nvidia-smi.exe")
        if win_smi.exists():
            smi = str(win_smi)
    if not smi:
        return []

    try:
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if sys.platform == "win32" else 0
        proc = subprocess.run(
            [
                smi,
                "--query-gpu=index,name,driver_version,memory.total,memory.used,memory.free",
                "--format=csv,noheader,nounits",
            ],
            capture_output=True,
            text=True,
            timeout=2.5,
            creationflags=creation_flags,
        )
        if proc.returncode != 0 or not proc.stdout.strip():
            return []

        gpus: list[dict[str, Any]] = []
        for line in proc.stdout.strip().splitlines():
            parts = [p.strip() for p in line.split(",")]
            if len(parts) < 6:
                continue
            try:
                idx = int(parts[0])
                total_mb = int(float(parts[3]))
                used_mb = int(float(parts[4]))
                free_mb = int(float(parts[5]))
            except ValueError:
                continue
            gpus.append(
                {
                    "index": idx,
                    "vendor": "NVIDIA",
                    "name": parts[1],
                    "driverVersion": parts[2],
                    "vramTotalMb": total_mb,
                    "vramUsedMb": used_mb,
                    "vramFreeMb": free_mb,
                }
            )
        return gpus
    except Exception:
        return []


def build_ort_providers(
    config: GpuConfig,
    available_providers: list[str],
    trt_cache_dir: Path | None = None,
) -> list[str | tuple[str, dict[str, Any]]]:
    """
    Build tuned ONNX Runtime Execution Provider list (with options dicts) based on
    user GpuConfig preference and actually installed ORT providers.
    Always appends CPUExecutionProvider as final safety fallback.
    """
    avail = set(available_providers)
    pref = config.preference if config.preference in VALID_PREFERENCES else "auto"

    if pref == "cpu":
        return ["CPUExecutionProvider"] if "CPUExecutionProvider" in avail else list(available_providers)

    trt_opts: dict[str, Any] = {
        "device_id": int(config.deviceId),
        "trt_fp16_enable": bool(config.tensorrtFp16),
        "trt_engine_cache_enable": True,
    }
    if trt_cache_dir is not None:
        trt_cache_dir.mkdir(parents=True, exist_ok=True)
        trt_opts["trt_engine_cache_path"] = str(trt_cache_dir)

    cuda_opts: dict[str, Any] = {
        "device_id": int(config.deviceId),
        "arena_extend_strategy": "kSameAsRequested",
        "cudnn_conv_algo_search": "HEURISTIC",
        "do_copy_in_default_stream": True,
    }
    if config.vramLimitGb > 0.0:
        cuda_opts["gpu_mem_limit"] = int(config.vramLimitGb * (1024 ** 3))

    dml_opts: dict[str, Any] = {
        "device_id": int(config.deviceId),
    }

    if pref == "tensorrt":
        order = ["TensorrtExecutionProvider", "CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"]
    elif pref == "cuda":
        order = ["CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"]
    elif pref == "directml":
        order = ["DmlExecutionProvider", "CUDAExecutionProvider", "CPUExecutionProvider"]
    else:
        # Auto: prefer native NVIDIA TensorRT -> NVIDIA CUDA -> DirectML -> CPU
        order = ["TensorrtExecutionProvider", "CUDAExecutionProvider", "DmlExecutionProvider", "CPUExecutionProvider"]

    chain: list[str | tuple[str, dict[str, Any]]] = []
    for prov in order:
        if prov not in avail:
            continue
        if prov == "TensorrtExecutionProvider":
            chain.append((prov, trt_opts))
        elif prov == "CUDAExecutionProvider":
            chain.append((prov, cuda_opts))
        elif prov == "DmlExecutionProvider":
            chain.append((prov, dml_opts))
        else:
            chain.append(prov)

    if not chain and available_providers:
        return list(available_providers)
    return chain


def format_accelerator_label(providers: list[str | tuple[str, dict[str, Any]]], config: GpuConfig) -> str:
    """Return human-readable accelerator label for Topbar and ModelsModal."""
    names = [p[0] if isinstance(p, tuple) else p for p in providers]
    if not names:
        return "Unavailable"
    top = names[0]
    if top == "TensorrtExecutionProvider":
        return "NVIDIA TensorRT FP16" if config.tensorrtFp16 else "NVIDIA TensorRT"
    if top == "CUDAExecutionProvider":
        return "NVIDIA CUDA GPU"
    if top == "DmlExecutionProvider":
        return "DirectML GPU"
    if top == "CPUExecutionProvider":
        return "CPU"
    return top
