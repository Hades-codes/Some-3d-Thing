import asyncio
from pathlib import Path
import tempfile
from gradio_client import Client, handle_file
from rembg import remove
from .config import Settings


class ModelError(RuntimeError):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def classify_error(exc: Exception) -> ModelError:
    if isinstance(exc, ModelError):
        return exc
    msg = str(exc).lower()
    if any(k in msg for k in ("quota", "zerogpu", "rate limit", "429", "exceeded")):
        return ModelError("QUOTA_EXCEEDED", "Space quota exceeded — please try again later.")
    if any(k in msg for k in ("timeout", "timed out", "deadline")):
        return ModelError("MODEL_TIMEOUT", "Model Space timed out while generating 3D mesh.")
    return ModelError("MODEL_FAILED", f"Model Space unavailable: {str(exc)[:140]}")


def remove_background(image_bytes: bytes) -> bytes:
    return remove(image_bytes)


def _call_gradio_sync(space_name: str, cutout_png: bytes, hf_token: str | None) -> bytes:
    client = Client(space_name, hf_token=hf_token)
    with tempfile.NamedTemporaryFile(suffix=".png", delete=True) as tmp:
        tmp.write(cutout_png)
        tmp.flush()
        result = client.predict(handle_file(tmp.name), api_name="/generate")
    glb_path = result[0] if isinstance(result, (list, tuple)) else result
    if isinstance(glb_path, dict):
        glb_path = glb_path.get("value") or glb_path.get("path")
    if not glb_path or not Path(glb_path).exists():
        raise ModelError("MODEL_FAILED", "Model Space did not return a GLB file.")
    return Path(glb_path).read_bytes()


async def generate_glb_with_fallback(
    settings: Settings,
    cutout_png: bytes,
    on_fallback=None,
    caller=_call_gradio_sync,
) -> tuple[bytes, str, bool, str | None]:
    primary = settings.primary_model_space
    fallback = settings.fallback_model_space

    try:
        glb = await asyncio.wait_for(
            asyncio.to_thread(caller, primary, cutout_png, settings.hf_token),
            timeout=settings.model_timeout_seconds,
        )
        return glb, primary, False, None
    except asyncio.TimeoutError:
        first_err = ModelError("MODEL_TIMEOUT", f"{primary} timed out.")
    except Exception as exc:
        first_err = classify_error(exc)

    if on_fallback:
        on_fallback(primary, fallback, first_err.message)

    try:
        glb = await asyncio.wait_for(
            asyncio.to_thread(caller, fallback, cutout_png, settings.hf_token),
            timeout=settings.model_timeout_seconds,
        )
        return glb, fallback, True, first_err.message
    except asyncio.TimeoutError:
        raise ModelError(
            "MODEL_TIMEOUT",
            "Both primary and fallback model Spaces timed out. Please try again later.",
        )
    except Exception as exc:
        second_err = classify_error(exc)
        if first_err.code == "QUOTA_EXCEEDED" or second_err.code == "QUOTA_EXCEEDED":
            raise ModelError("QUOTA_EXCEEDED", "Space quota exceeded — please try again later.")
        raise second_err
