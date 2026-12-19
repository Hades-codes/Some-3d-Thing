#!/usr/bin/env bash
set -euo pipefail

echo "=== Forma3D Local GPU Worker Setup ==="

VENV_DIR=".venv-forma3d"
WORKER_FILE="local_gpu_worker.py"

if command -v nvidia-smi >/dev/null 2>&1; then
  echo "Detected NVIDIA GPU:"
  nvidia-smi --query-gpu=name,memory.total --format=csv,noheader
else
  echo "No NVIDIA GPU detected (CPU / Apple Silicon fallback mode)."
fi

PYTHON_BIN="${PYTHON_BIN:-python3}"
if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "Error: python3 not found. Install Python 3.10+ first."
  exit 1
fi

echo "Creating virtual environment at ${VENV_DIR}..."
"$PYTHON_BIN" -m venv "$VENV_DIR"
# shellcheck disable=SC1091
source "${VENV_DIR}/bin/activate"

python -m pip install --upgrade pip
pip install fastapi uvicorn pillow trimesh numpy huggingface_hub diffusers transformers accelerate

if command -v nvidia-smi >/dev/null 2>&1; then
  echo "Installing CUDA PyTorch wheels..."
  pip install torch torchvision --index-url https://download.pytorch.org/whl/cu121
else
  echo "Installing CPU/MPS PyTorch wheels..."
  pip install torch torchvision
fi

cat > "$WORKER_FILE" <<'PYEOF'
import base64
import io
import os
from typing import List, Optional
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel
from PIL import Image

API_KEY = os.getenv("LOCAL_GPU_API_KEY", "").strip()
app = FastAPI(title="Forma3D Local GPU Worker")


def check_auth(authorization: Optional[str]):
    if not API_KEY:
        return
    if not authorization or authorization != f"Bearer {API_KEY}":
        raise HTTPException(status_code=401, detail="Invalid worker token.")


class Generate3DRequest(BaseModel):
    imageBase64: str
    model: str = "triposr"
    promptHint: str = ""


class GenerateViewsRequest(BaseModel):
    imageBase64: str
    slots: List[str] = ["back", "left", "right"]
    promptHint: str = ""


@app.get("/health")
def health(authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    return {"ok": True, "worker": "local_gpu"}


@app.post("/generate-3d")
def generate_3d(req: Generate3DRequest, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    _ = Image.open(io.BytesIO(base64.b64decode(req.imageBase64))).convert("RGBA")
    # Hook your downloaded TripoSR / InstantMesh / Hunyuan3D-2mv pipeline here
    # and return {"glbBase64": base64_glb, "modelUsed": req.model}.
    raise HTTPException(
        status_code=503,
        detail="Worker ready — attach TripoSR/InstantMesh weights in local_gpu_worker.py (see docs/LOCAL_GPU_SETUP.md).",
    )


@app.post("/generate-views")
def generate_views(req: GenerateViewsRequest, authorization: Optional[str] = Header(default=None)):
    check_auth(authorization)
    img = Image.open(io.BytesIO(base64.b64decode(req.imageBase64))).convert("RGBA")
    views = {}
    for slot in req.slots:
        buf = io.BytesIO()
        img.transpose(Image.FLIP_LEFT_RIGHT).save(buf, format="PNG")
        views[slot] = base64.b64encode(buf.getvalue()).decode("ascii")
    return {"modelUsed": "local_gpu_starter", "views": views}
PYEOF

echo ""
echo "Setup complete!"
echo "1. Add to .env:"
echo '   GPU_PROVIDER_ORDER="local_gpu,remote_worker,hf_space"'
echo '   LOCAL_GPU_URL="http://127.0.0.1:8000"'
echo "2. Start the worker:"
echo "   source ${VENV_DIR}/bin/activate && uvicorn local_gpu_worker:app --host 127.0.0.1 --port 8000"
echo "3. See docs/LOCAL_GPU_SETUP.md for VRAM & disk requirements per model."
