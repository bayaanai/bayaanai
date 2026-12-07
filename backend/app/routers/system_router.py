"""Health checks, language catalog, AI engine diagnostics, and support tickets."""

from __future__ import annotations

from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.auth import get_optional_user
from app.config import get_settings
from app.database import get_db
from app.models import SupportMessage, User
from app.rate_limit import enforce_rate_limit
from app.schemas import SupportRequest
from app.services.media import ffmpeg_available, ffprobe_available
from app.services.summarization import check_ollama_reachable
from app.services.transcription import (
    LANGUAGE_CATALOG,
    display_whisper_model_name,
    faster_whisper_installed,
)

router = APIRouter(prefix="/api", tags=["system"])
_support_limiter = enforce_rate_limit(
    "support", lambda: get_settings().rate_limit_support_per_min, 60
)


@router.get("/health")
def health():
    settings = get_settings()
    return {
        "status": "ok",
        "app": settings.app_name,
        "version": settings.app_version,
    }


@router.get("/languages")
def list_languages():
    return {"languages": list(LANGUAGE_CATALOG.values())}


@router.get("/system/status")
async def system_status():
    settings = get_settings()
    ollama_ok, ollama_info = await check_ollama_reachable(settings)
    fw_installed = faster_whisper_installed()
    ff_ok = ffmpeg_available()
    ffp_ok = ffprobe_available()

    stt_ready = (fw_installed and ff_ok) or bool(settings.groq_api_key) or bool(settings.openai_api_key)
    llm_ready = (
        bool(settings.groq_api_key)
        or bool(settings.gemini_api_key)
        or bool(settings.openai_api_key)
        or ollama_ok
    )

    return {
        "environment": settings.environment,
        "production_secret_ok": settings.has_strong_jwt_secret,
        "database_engine": "SQLite" if settings.is_sqlite else "PostgreSQL",
        "storage_backend": "Supabase Storage (Persistent)" if settings.uses_supabase_storage else "Local Disk",
        "supabase_storage_configured": settings.uses_supabase_storage,
        "max_upload_mb": min(settings.max_upload_mb, 50) if settings.uses_supabase_storage else settings.max_upload_mb,
        "ffmpeg_available": ff_ok,
        "ffprobe_available": ffp_ok,
        "stt": {
            "ready": stt_ready,
            "provider_mode": settings.stt_provider,
            "faster_whisper_installed": fw_installed,
            "whisper_model": display_whisper_model_name(settings.whisper_model),
            "groq_whisper_configured": bool(settings.groq_api_key),
            "openai_whisper_configured": bool(settings.openai_api_key),
        },
        "llm": {
            "ready": llm_ready,
            "provider_mode": settings.llm_provider,
            "ollama_reachable": ollama_ok,
            "ollama_info": ollama_info,
            "ollama_model": settings.ollama_model,
            "groq_configured": bool(settings.groq_api_key),
            "groq_model": settings.groq_model,
            "gemini_configured": bool(settings.gemini_api_key),
            "gemini_model": settings.gemini_model,
            "openai_configured": bool(settings.openai_api_key),
            "openai_model": settings.openai_model,
        },
    }


@router.post(
    "/support",
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(_support_limiter)],
)
def submit_support(
    body: SupportRequest,
    user: User | None = Depends(get_optional_user),
    db: Session = Depends(get_db),
):
    ticket = SupportMessage(
        user_id=user.id if user else None,
        name=body.name.strip(),
        email=body.email.strip().lower(),
        subject=body.subject.strip(),
        category=body.category.strip(),
        message=body.message.strip(),
    )
    db.add(ticket)
    db.commit()
    db.refresh(ticket)
    return {
        "ticket_id": ticket.id,
        "status": ticket.status,
        "message": "Your message has been logged. Our support team will review it shortly.",
    }
