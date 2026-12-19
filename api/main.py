from dataclasses import asdict
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from fastapi.responses import Response
from .config import get_settings
from .queue_manager import InMemoryPerUserQueue
from .storage import StorageService
from .validation import validate_upload


def create_app(model_caller=None) -> FastAPI:
    settings = get_settings()
    storage = StorageService(settings)
    queue = InMemoryPerUserQueue(settings, storage, model_caller=model_caller)

    app = FastAPI(title="Forma3D Image-to-3D API", version="0.1.0")
    app.state.queue = queue
    app.state.storage = storage

    @app.get("/health")
    def health():
        return {
            "ok": True,
            "primary_model_space": settings.primary_model_space,
            "fallback_model_space": settings.fallback_model_space,
            "storage_mode": storage.mode,
        }

    @app.post("/jobs", status_code=202)
    async def create_job(
        image: UploadFile = File(...),
        x_user_id: str = Header(default="local_studio_user"),
    ):
        data = await image.read()
        inspection, err = validate_upload(
            filename=image.filename or "upload.png",
            content_type=image.content_type or "",
            data=data,
            max_bytes=settings.max_upload_bytes,
        )
        if err is not None or inspection is None:
            raise HTTPException(
                status_code=err.http_status if err else 400,
                detail={
                    "errorCode": err.error_code if err else "INVALID_FILE",
                    "message": err.message if err else "Invalid upload.",
                },
            )
        job = queue.enqueue(
            user_id=x_user_id,
            filename=image.filename or "upload.png",
            image_bytes=data,
            warnings=[asdict(w) for w in inspection.warnings],
        )
        return {"jobId": job.id, "status": job.status.value}

    @app.get("/jobs/{job_id}")
    def get_job(job_id: str):
        job = queue.get(job_id)
        if job is None:
            raise HTTPException(status_code=404, detail="Job not found")
        payload = asdict(job)
        payload["status"] = job.status.value
        return payload

    @app.get("/storage/{job_id}/{filename}")
    def get_stored_file(job_id: str, filename: str):
        try:
            data = storage.read_local(job_id, filename)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid storage path")
        if data is None:
            raise HTTPException(status_code=404, detail="File not found")
        media = "model/gltf-binary" if filename.endswith(".glb") else "image/png"
        return Response(content=data, media_type=media)

    return app


app = create_app()
