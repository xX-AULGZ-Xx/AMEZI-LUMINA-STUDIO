<#
.SYNOPSIS
    1-Click NVIDIA CUDA 12 / cuDNN GPU Acceleration Installer for AMEZI Lumina Studio.
.DESCRIPTION
    Replaces onnxruntime-directml with onnxruntime-gpu + bundled NVIDIA CUDA 12 & cuDNN 9
    pip runtime DLLs inside backend/.venv so LaMa, SkySeg, Real-ESRGAN, Depth Anything V2,
    and BiSeNet run natively on NVIDIA RTX Tensor/CUDA Cores (3-5x faster than DirectML).
#>
$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RootDir "backend"
$PyExe = Join-Path $BackendDir ".venv\Scripts\python.exe"

Write-Host "============================================================" -ForegroundColor Cyan
Write-Host "  AMEZI Lumina Studio - NVIDIA CUDA / TensorRT GPU Setup" -ForegroundColor Cyan
Write-Host "============================================================" -ForegroundColor Cyan

# 1. Check NVIDIA GPU presence
$nvidiaSmi = Get-Command "nvidia-smi" -ErrorAction SilentlyContinue
if (-not $nvidiaSmi) {
    Write-Warning "nvidia-smi was not found in PATH. Make sure an NVIDIA GeForce/RTX GPU & Game Ready / Studio Driver are installed."
} else {
    Write-Host "`n[1/4] Detected NVIDIA GPU:" -ForegroundColor Green
    & nvidia-smi --query-gpu=index,name,driver_version,memory.total --format=csv,noheader
}

if (-not (Test-Path $PyExe)) {
    Write-Error "Python virtual environment not found at $PyExe. Please run initial backend setup first."
    exit 1
}

# 2. Swap onnxruntime-directml -> onnxruntime-gpu + CUDA 12 / cuDNN 9 wheels via uv
Write-Host "`n[2/4] Removing onnxruntime-directml (to avoid DLL conflict)..." -ForegroundColor Yellow
uv pip uninstall --python $PyExe onnxruntime-directml onnxruntime 2>$null

Write-Host "`n[3/4] Installing onnxruntime-gpu + NVIDIA CUDA 12 / cuDNN 9 runtime DLLs..." -ForegroundColor Yellow
uv pip install --python $PyExe `
    "onnxruntime-gpu>=1.21.0" `
    "nvidia-cuda-runtime-cu12" `
    "nvidia-cudnn-cu12" `
    "nvidia-cublas-cu12" `
    "nvidia-cufft-cu12"

# 3. Verify CUDAExecutionProvider
Write-Host "`n[4/4] Verifying NVIDIA CUDA Execution Provider..." -ForegroundColor Green
& $PyExe -c @"
from app.core.gpu_runtime import preload_nvidia_cuda_dlls, detect_gpu_hardware
preload_nvidia_cuda_dlls()
import onnxruntime as ort
provs = ort.get_available_providers()
print('ONNX Runtime:', ort.__version__)
print('Available Providers:', provs)
print('Detected NVIDIA GPUs:', detect_gpu_hardware())
assert 'CUDAExecutionProvider' in provs, 'CUDAExecutionProvider not available!'
print('SUCCESS: NVIDIA CUDA GPU Acceleration is ACTIVE!')
"@

Write-Host "`nDone! Restart AMEZI Lumina Studio to enjoy native NVIDIA CUDA / TensorRT FP16 speed." -ForegroundColor Cyan
