import asyncio
from dataclasses import dataclass, field
from datetime import datetime, timezone
import uuid
from .config import Settings
from .job_state_machine import JobStatus, assert_valid_transition
from .pipeline import ModelError, classify_error, generate_glb_with_fallback, remove_background
from .storage import StorageService


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class JobRecord:
    id: str
    user_id: str
    filename: str
    status: JobStatus = JobStatus.QUEUED
    progress: int = 5
    stage: str = "queued"
    model_used: str | None = None
    fallback_used: bool = False
    fallback_reason: str | None = None
    bg_removed_url: str | None = None
    result_url: str | None = None
    warnings: list[dict] = field(default_factory=list)
    error_code: str | None = None
    error_message: str | None = None
    created_at: str = field(default_factory=_now_iso)
    updated_at: str = field(default_factory=_now_iso)

    def transition(self, next_status: JobStatus, progress: int | None = None, stage: str | None = None) -> None:
        assert_valid_transition(self.status, next_status)
        self.status = next_status
        if progress is not None:
            self.progress = max(self.progress, min(100, progress))
        if stage is not None:
            self.stage = stage
        self.updated_at = _now_iso()


class InMemoryPerUserQueue:
    def __init__(self, settings: Settings, storage: StorageService, model_caller=None) -> None:
        self.settings = settings
        self.storage = storage
        self.model_caller = model_caller
        self.jobs: dict[str, JobRecord] = {}
        self.pending: list[tuple[str, bytes]] = []
        self.active_users: set[str] = set()

    def enqueue(self, user_id: str, filename: str, image_bytes: bytes, warnings: list[dict]) -> JobRecord:
        job_id = f"job_{uuid.uuid4().hex[:12]}"
        job = JobRecord(id=job_id, user_id=user_id, filename=filename, warnings=warnings)
        self.jobs[job_id] = job
        self.pending.append((job_id, image_bytes))
        asyncio.create_task(self._drain())
        return job

    def get(self, job_id: str) -> JobRecord | None:
        return self.jobs.get(job_id)

    async def _drain(self) -> None:
        for idx, (job_id, image_bytes) in enumerate(list(self.pending)):
            job = self.jobs.get(job_id)
            if not job or job.user_id in self.active_users:
                continue
            self.pending.pop(idx)
            self.active_users.add(job.user_id)
            try:
                await self._run_job(job, image_bytes)
            finally:
                self.active_users.discard(job.user_id)
                if self.pending:
                    asyncio.create_task(self._drain())
            break

    async def _run_job(self, job: JobRecord, image_bytes: bytes) -> None:
        try:
            job.transition(JobStatus.PROCESSING, progress=25, stage="removing_background")
            cutout = await asyncio.to_thread(remove_background, image_bytes)
            job.bg_removed_url = self.storage.save(job.id, "bg_removed.png", cutout, "image/png")
            job.progress = 55
            job.stage = "generating_model"
            job.updated_at = _now_iso()

            def on_fallback(_from: str, _to: str, reason: str) -> None:
                job.fallback_used = True
                job.fallback_reason = reason
                job.stage = "switching_fallback"
                job.progress = 72
                job.updated_at = _now_iso()

            kwargs = {"on_fallback": on_fallback}
            if self.model_caller is not None:
                kwargs["caller"] = self.model_caller

            glb, model_used, fallback_used, fallback_reason = await generate_glb_with_fallback(
                self.settings, cutout, **kwargs
            )
            job.model_used = model_used
            job.fallback_used = fallback_used
            job.fallback_reason = fallback_reason
            job.progress = 90
            job.stage = "storing_result"
            job.result_url = self.storage.save(job.id, "model.glb", glb, "model/gltf-binary")
            job.transition(JobStatus.DONE, progress=100, stage="done")
        except Exception as exc:
            err = classify_error(exc) if not isinstance(exc, ModelError) else exc
            job.error_code = err.code
            job.error_message = err.message
            job.transition(JobStatus.FAILED, stage="failed")
