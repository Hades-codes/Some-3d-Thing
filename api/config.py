from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    primary_model_space: str = "stabilityai/TripoSR"
    fallback_model_space: str = "TencentARC/InstantMesh"
    model_timeout_seconds: float = 60.0
    hf_token: str | None = None

    supabase_url: str | None = None
    supabase_service_role_key: str | None = None
    supabase_storage_bucket: str = "models-glb"

    local_storage_dir: Path = Path("storage/jobs")
    max_upload_bytes: int = 10 * 1024 * 1024
    min_recommended_resolution: int = 512
    blur_variance_threshold: float = 90.0


@lru_cache
def get_settings() -> Settings:
    return Settings()
