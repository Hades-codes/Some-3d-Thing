# Local GPU & Remote Worker Setup Guide

Forma3D routes 3D mesh reconstruction (`generate3D`) and multi-view synthesis (`generateViews`) through an interchangeable **GPU Provider Abstraction** (`server/gpuProviders.ts`) with automatic failover:

1. **`local_gpu` (`LocalGpuProvider`)** — Default for the owner/developer (`LOCAL_GPU_URL=http://127.0.0.1:8000`).
2. **`remote_worker` (`RemoteWorkerProvider`)** — HTTP worker hosted on Kaggle, Google Colab, Modal, or RunPod (`REMOTE_WORKER_URL`).
3. **`hf_space` (`HuggingFaceSpaceProvider`)** — Public Hugging Face Spaces fallback (`PRIMARY_MODEL_SPACE` / `FALLBACK_MODEL_SPACE`).

Configure the exact failover order in `.env`:

```env
GPU_PROVIDER_ORDER="local_gpu,remote_worker,hf_space"
LOCAL_GPU_URL="http://127.0.0.1:8000"
LOCAL_GPU_API_KEY=""
REMOTE_WORKER_KIND="modal"
REMOTE_WORKER_URL=""
REMOTE_WORKER_TOKEN=""
OWNER_EMAILS="you@example.com"
OWNER_API_KEY=""
```

---

## VRAM, RAM & Disk Requirements by Model

| Model | Purpose | Minimum VRAM | Recommended VRAM | System RAM | Disk Space | Typical Time (RTX 4090 / A10G) |
| --- | --- | --- | --- | --- | --- | --- |
| **Local Relief Engine** | Built-in watertight cutout-to-GLB fallback | 0 GB (CPU) | 0 GB (CPU) | 4 GB | < 50 MB | ~0.5 – 2 s |
| **`stabilityai/TripoSR`** | Fast single-image → 3D mesh | **6 GB** | **8 GB+** | 16 GB | **~3.5 GB** | ~1 – 4 s |
| **`TencentARC/InstantMesh`** | High-quality multi-view → 3D mesh | **12 GB** | **16–24 GB** | 24 GB | **~9.5 GB** | ~10 – 25 s |
| **`sudo-ai/zero123plus-v1.2`** | Single image → 6 consistent views | **8 GB** | **12 GB+** | 16 GB | **~6.5 GB** | ~6 – 14 s |
| **`huanngzh/MV-Adapter`** | Consistent multi-view diffusion | **12 GB** | **16 GB+** | 24 GB | **~11 GB** | ~12 – 25 s |
| **`pengHTYX/Era3D`** | High-resolution normal + color views | **12 GB** | **20–24 GB** | 24 GB | **~12 GB** | ~15 – 30 s |
| **`tencent/Hunyuan3D-2mv`** | Multi-view → textured 3D mesh | **16 GB** | **24 GB+** | 32 GB | **~18 GB** | ~20 – 45 s |
| **`Hunyuan3D-Paint`** (optional) | High-res PBR texture re-painting | **16 GB** | **24 GB+** | 32 GB | **~14 GB** | ~25 – 60 s |
| **`qwen2.5-coder:7b` (Ollama)** | Local Phase 4 Code-to-3D LLM | **6 GB** | **8–12 GB** | 16 GB | **~4.7 GB** | ~2 – 6 s |

> Tip: Reserve an extra **10–15 GB** of SSD space for the Python virtual environment, PyTorch CUDA wheels, and Hugging Face cache (`~/.cache/huggingface`).

---

## One-Command Local Setup

### Linux / macOS / WSL2
```bash
chmod +x scripts/setup-local-gpu.sh
./scripts/setup-local-gpu.sh
```

### Windows (PowerShell)
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\setup-local-gpu.ps1
```

Both scripts create `.venv-forma3d`, detect your GPU/VRAM, install FastAPI + Uvicorn + PyTorch + Diffusers + Trimesh + Pillow, and generate `local_gpu_worker.py` exposing:
- `GET /health`
- `POST /generate-3d`
- `POST /generate-views`

Start your worker:
```bash
.venv-forma3d/bin/uvicorn local_gpu_worker:app --host 127.0.0.1 --port 8000
```

---

## Remote Worker Options (Free/Low-Cost GPU)

Deploy the same `local_gpu_worker.py` FastAPI app behind HTTPS:
- **Modal** (free monthly credits, fast cold starts): wrap `app` with `@modal.asgi_app()` and copy the `https://*.modal.run` URL into `REMOTE_WORKER_URL`.
- **Kaggle Notebooks / Google Colab**: run `uvicorn` on port `8000` and expose via Cloudflare Tunnel (`cloudflared tunnel --url http://127.0.0.1:8000`). Set `REMOTE_WORKER_KIND="kaggle"` or `"colab"`.
- **RunPod Serverless / Pod**: deploy container with port `8000` exposed over HTTPS and set `REMOTE_WORKER_TOKEN` to match your bearer secret.

> Security note: External `REMOTE_WORKER_URL` endpoints must use **HTTPS** (plain HTTP is only permitted on `localhost` / `127.0.0.1`).

---

## Owner Role

Set `OWNER_EMAILS` (comma-separated) in `.env` so your verified account automatically receives `role: "owner"`:
- Bypasses per-user daily limits (`imageTo3D`, `codeTo3D`, `briefs`, `publishes`).
- Bypasses rate-limit throttles and abuse cooldowns.
- Public users (`role: "user"`) continue to receive strict daily quotas and rate limits.
- Optional server-to-server scripts can authenticate with `x-owner-key` matching `OWNER_API_KEY`.
