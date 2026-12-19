$ErrorActionPreference = "Stop"

Write-Host "=== Forma3D Local GPU Worker Setup (Windows) ==="

$VenvDir = ".venv-forma3d"
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  Write-Host "Detected NVIDIA GPU:"
  nvidia-smi --query-gpu=name,memory.total --format=csv,noheader
} else {
  Write-Host "No NVIDIA GPU detected (CPU fallback mode)."
}

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
  throw "Python 3.10+ not found. Install Python first."
}

python -m venv $VenvDir
& "$VenvDir\Scripts\Activate.ps1"

python -m pip install --upgrade pip
pip install fastapi uvicorn pillow trimesh numpy huggingface_hub diffusers transformers accelerate

if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
} else {
  pip install torch torchvision
}

Write-Host ""
Write-Host "Setup complete!"
Write-Host "1. Add to .env:"
Write-Host '   GPU_PROVIDER_ORDER="local_gpu,remote_worker,hf_space"'
Write-Host '   LOCAL_GPU_URL="http://127.0.0.1:8000"'
Write-Host "2. Start the worker (see docs/LOCAL_GPU_SETUP.md for model VRAM & disk requirements)."
