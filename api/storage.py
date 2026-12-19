from pathlib import Path
import re
from supabase import create_client
from .config import Settings

SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{6,64}$")
ALLOWED_FILES = {"original.png", "bg_removed.png", "model.glb"}


class StorageService:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.base_dir = settings.local_storage_dir.resolve()
        self.client = None
        self.mode = "local"

        if settings.supabase_url and settings.supabase_service_role_key:
            self.client = create_client(
                settings.supabase_url, settings.supabase_service_role_key
            )
            self.mode = "supabase"

    def _safe_path(self, job_id: str, filename: str) -> Path:
        if not SAFE_ID_RE.match(job_id) or filename not in ALLOWED_FILES:
            raise ValueError("Invalid storage target")
        job_dir = (self.base_dir / job_id).resolve()
        if not str(job_dir).startswith(str(self.base_dir) + "/"):
            raise ValueError("Path traversal blocked")
        target = (job_dir / filename).resolve()
        if not str(target).startswith(str(job_dir) + "/"):
            raise ValueError("Path traversal blocked")
        return target

    def save(self, job_id: str, filename: str, data: bytes, content_type: str) -> str:
        if self.client is not None:
            object_path = f"jobs/{job_id}/{filename}"
            self.client.storage.from_(self.settings.supabase_storage_bucket).upload(
                path=object_path,
                file=data,
                file_options={"content-type": content_type, "upsert": "true"},
            )
            return self.client.storage.from_(
                self.settings.supabase_storage_bucket
            ).get_public_url(object_path)

        target = self._safe_path(job_id, filename)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        return f"/storage/{job_id}/{filename}"

    def read_local(self, job_id: str, filename: str) -> bytes | None:
        target = self._safe_path(job_id, filename)
        if not target.exists():
            return None
        return target.read_bytes()
