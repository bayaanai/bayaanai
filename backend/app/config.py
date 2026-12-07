"""Application configuration loaded from environment variables."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from urllib.parse import urlsplit
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")

DEFAULT_DEV_JWT_SECRET = "bayaanai-local-dev-secret-change-before-production"


def _resolve_database_url() -> str:
    explicit = os.getenv("DATABASE_URL", "").strip()
    if explicit:
        if explicit.startswith("postgres://"):
            return "postgresql+psycopg://" + explicit[len("postgres://") :]
        if explicit.startswith("postgresql://"):
            return "postgresql+psycopg://" + explicit[len("postgresql://") :]
        return explicit
    db_path = os.getenv("DATABASE_PATH", "").strip()
    if db_path:
        path_obj = Path(db_path)
        if not path_obj.is_absolute():
            path_obj = (BASE_DIR / path_obj).resolve()
        return f"sqlite:///{path_obj.as_posix()}"
    default_db = (BASE_DIR / "bayaanai.db").resolve()
    return f"sqlite:///{default_db.as_posix()}"


class Settings:
    """Typed runtime settings for BayaanAI."""

    def __init__(self) -> None:
        self.app_name: str = "BayaanAI"
        self.app_version: str = "2.1.0"
        self.environment: str = os.getenv("ENVIRONMENT", "development").strip().lower()
        self.base_dir: Path = BASE_DIR
        self.database_url: str = _resolve_database_url()

        upload_dir = os.getenv("UPLOAD_DIR", "./uploads").strip()
        upload_path = Path(upload_dir)
        if not upload_path.is_absolute():
            upload_path = (BASE_DIR / upload_path).resolve()
        self.upload_dir: Path = upload_path
        self.upload_dir.mkdir(parents=True, exist_ok=True)

        self.max_upload_mb: int = int((os.getenv("MAX_UPLOAD_MB") or "200").strip())
        self.max_upload_bytes: int = self.max_upload_mb * 1024 * 1024

        # Persistent cloud object storage (optional Supabase Storage; local disk fallback)
        self.storage_provider: str = os.getenv("STORAGE_PROVIDER", "auto").strip().lower()
        self.supabase_url: str = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
        # Support new Supabase Secret Key (sb_secret_...) and legacy SUPABASE_SERVICE_ROLE_KEY
        self.supabase_secret_key: str = (
            os.getenv("SUPABASE_SECRET_KEY")
            or os.getenv("SUPABASE_SERVICE_ROLE_KEY")
            or ""
        ).strip()
        self.supabase_service_role_key: str = self.supabase_secret_key
        self.supabase_storage_bucket: str = (
            os.getenv("SUPABASE_STORAGE_BUCKET") or "bayaanai-media"
        ).strip()

        self.jwt_secret_key: str = (
            os.getenv("JWT_SECRET_KEY") or DEFAULT_DEV_JWT_SECRET
        ).strip()
        self.jwt_algorithm: str = "HS256"
        self.jwt_expire_minutes: int = int(
            (os.getenv("JWT_EXPIRE_MINUTES") or "10080").strip()
        )
        self.media_token_expire_minutes: int = int(
            (os.getenv("MEDIA_TOKEN_EXPIRE_MINUTES") or "120").strip()
        )

        self.trusted_proxy_headers: bool = (
            (os.getenv("TRUSTED_PROXY_HEADERS") or "false").strip().lower() == "true"
        )
        self.rate_limit_auth_per_min: int = int(
            (os.getenv("RATE_LIMIT_AUTH_PER_MIN") or "20").strip()
        )
        self.rate_limit_support_per_min: int = int(
            (os.getenv("RATE_LIMIT_SUPPORT_PER_MIN") or "10").strip()
        )

        origins_raw = os.getenv(
            "FRONTEND_ORIGIN",
            "http://localhost:5173,http://127.0.0.1:5173",
        )
        self.cors_origins: list[str] = []
        for raw_origin in origins_raw.split(","):
            item = raw_origin.strip()
            if not item:
                continue
            if item == "*":
                self.cors_origins.append(item)
                continue
            parts = urlsplit(item)
            normalized = f"{parts.scheme}://{parts.netloc}" if parts.scheme and parts.netloc else item.rstrip("/")
            if normalized not in self.cors_origins:
                self.cors_origins.append(normalized)

        # STT configuration
        self.stt_provider: str = os.getenv("STT_PROVIDER", "auto").strip().lower()
        self.whisper_model: str = (os.getenv("WHISPER_MODEL") or "small").strip()
        self.whisper_device: str = (os.getenv("WHISPER_DEVICE") or "cpu").strip()
        self.whisper_compute_type: str = (
            os.getenv("WHISPER_COMPUTE_TYPE") or "int8"
        ).strip()
        self.whisper_cpu_threads: int = int(
            (os.getenv("WHISPER_CPU_THREADS") or "4").strip()
        )
        self.whisper_unload_after_run: bool = (
            (os.getenv("WHISPER_UNLOAD_AFTER_RUN") or "true").strip().lower() == "true"
        )

        # LLM configuration
        self.llm_provider: str = os.getenv("LLM_PROVIDER", "auto").strip().lower()
        self.ollama_url: str = os.getenv(
            "OLLAMA_URL", "http://127.0.0.1:11434/api/generate"
        ).strip()
        self.ollama_model: str = (os.getenv("OLLAMA_MODEL") or "llama3.2").strip()
        self.ollama_keep_alive: str = (os.getenv("OLLAMA_KEEP_ALIVE") or "30s").strip()
        self.ollama_num_ctx: int = int((os.getenv("OLLAMA_NUM_CTX") or "2048").strip())

        self.groq_api_key: str = (os.getenv("GROQ_API_KEY") or "").strip()
        self.groq_model: str = (
            os.getenv("GROQ_MODEL") or "llama-3.3-70b-versatile"
        ).strip()
        self.groq_whisper_model: str = (
            os.getenv("GROQ_WHISPER_MODEL") or "whisper-large-v3-turbo"
        ).strip()

        self.openai_api_key: str = os.getenv("OPENAI_API_KEY", "").strip()
        self.openai_base_url: str = os.getenv(
            "OPENAI_BASE_URL", "https://api.openai.com/v1"
        ).strip().rstrip("/")
        self.openai_model: str = os.getenv("OPENAI_MODEL", "gpt-4o-mini").strip()
        self.openai_whisper_model: str = os.getenv(
            "OPENAI_WHISPER_MODEL", "whisper-1"
        ).strip()

        self.gemini_api_key: str = os.getenv("GEMINI_API_KEY", "").strip()
        self.gemini_model: str = os.getenv("GEMINI_MODEL", "gemini-3.8-flash").strip()

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def uses_supabase_storage(self) -> bool:
        if self.storage_provider == "local":
            return False
        return bool(self.supabase_url and self.supabase_secret_key)

    @property
    def has_strong_jwt_secret(self) -> bool:
        return (
            bool(self.jwt_secret_key)
            and self.jwt_secret_key != DEFAULT_DEV_JWT_SECRET
            and self.jwt_secret_key != "change-this-to-a-long-random-secret-in-production"
            and len(self.jwt_secret_key) >= 32
        )

    def validate_runtime_security(self) -> None:
        """Refuse insecure default secrets when running in production mode."""
        if self.is_production and not self.has_strong_jwt_secret:
            raise RuntimeError(
                "ENVIRONMENT=production requires a strong random JWT_SECRET_KEY (>= 32 chars). "
                "Generate one with: python -c \"import secrets; print(secrets.token_urlsafe(48))\""
            )


@lru_cache
def get_settings() -> Settings:
    return Settings()
