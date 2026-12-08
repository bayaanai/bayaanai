"""Project CRUD, upload, dashboard stats, and HTTP Range media streaming routes."""

from __future__ import annotations

import json
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, UploadFile
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, joinedload

from app.auth import create_media_token, get_current_user, get_media_user
from app.config import get_settings
from app.database import get_db
from app.models import (
    ActivityLog,
    ExportHistory,
    Project,
    Transcript,
    UploadedFile,
    User,
)
from app.schemas import ProjectUpdateRequest, TextProjectCreateRequest
from app.services.media import (
    ALLOWED_EXTENSIONS,
    detect_media_kind,
    guess_mime_type,
    probe_duration_seconds,
    stream_media_response,
    validate_media_file,
)
from app.services.storage import (
    SUPABASE_FREE_MAX_FILE_BYTES,
    delete_stored_media,
    is_remote_storage_path,
    proxy_supabase_range_response,
    upload_to_supabase,
)

router = APIRouter(prefix="/api", tags=["projects"])


def _safe_json_list(raw: str | None) -> list:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return val if isinstance(val, list) else []
    except Exception:
        return []


def serialize_project_summary(p: Project) -> dict:
    preview = ""
    if p.transcript and p.transcript.edited_text:
        preview = p.transcript.edited_text[:160]
    return {
        "id": p.id,
        "title": p.title,
        "filename": p.uploaded_file.original_filename if p.uploaded_file else p.title,
        "source_type": p.source_type,
        "status": p.status,
        "language": p.language,
        "detected_language": p.detected_language,
        "duration_seconds": p.duration_seconds,
        "file_size_bytes": p.uploaded_file.file_size_bytes if p.uploaded_file else 0,
        "media_kind": p.uploaded_file.media_kind if p.uploaded_file else "audio",
        "preview": preview,
        "has_transcript": bool(p.transcript and p.transcript.edited_text.strip()),
        "has_media": bool(p.uploaded_file),
        "has_summary": len(p.summaries) > 0,
        "created_at": p.created_at.isoformat(),
        "updated_at": p.updated_at.isoformat(),
        "created": p.created_at.isoformat(),
    }


def serialize_project_detail(p: Project) -> dict:
    latest_summary = p.summaries[0] if p.summaries else None
    return {
        **serialize_project_summary(p),
        "media_token": create_media_token(p.user_id, p.id) if p.uploaded_file else None,
        "error_message": p.error_message,
        "uploaded_file": (
            {
                "id": p.uploaded_file.id,
                "original_filename": p.uploaded_file.original_filename,
                "mime_type": p.uploaded_file.mime_type,
                "file_size_bytes": p.uploaded_file.file_size_bytes,
                "media_kind": p.uploaded_file.media_kind,
                "duration_seconds": p.uploaded_file.duration_seconds,
            }
            if p.uploaded_file
            else None
        ),
        "transcript": p.transcript.edited_text if p.transcript else "",
        "transcript_detail": (
            {
                "id": p.transcript.id,
                "original_text": p.transcript.original_text,
                "edited_text": p.transcript.edited_text,
                "language": p.transcript.language,
                "script_mode": p.transcript.script_mode,
                "word_count": p.transcript.word_count,
                "engine_used": p.transcript.engine_used,
                "updated_at": p.transcript.updated_at.isoformat(),
            }
            if p.transcript
            else None
        ),
        "segments": [
            {
                "id": s.id,
                "segment_index": s.segment_index,
                "start_time": s.start_time,
                "end_time": s.end_time,
                "speaker": s.speaker,
                "language_label": s.language_label,
                "text": s.text,
                "words": _safe_json_list(s.words_json),
            }
            for s in p.segments
        ],
        "summary": latest_summary.raw_markdown if latest_summary else "",
        "summary_detail": (
            {
                "id": latest_summary.id,
                "summary_language": latest_summary.summary_language,
                "detail_level": latest_summary.detail_level,
                "preset_mode": latest_summary.preset_mode,
                "short_summary": latest_summary.short_summary,
                "medium_summary": latest_summary.medium_summary,
                "detailed_summary": latest_summary.detailed_summary,
                "main_ideas": _safe_json_list(latest_summary.main_ideas_json),
                "important_points": _safe_json_list(latest_summary.important_points_json),
                "lecture_notes": latest_summary.lecture_notes,
                "meeting_minutes": latest_summary.meeting_minutes,
                "decisions": _safe_json_list(latest_summary.decisions_json),
                "keywords": _safe_json_list(latest_summary.keywords_json),
                "raw_markdown": latest_summary.raw_markdown,
                "provider_used": latest_summary.provider_used,
                "model_used": latest_summary.model_used,
                "created_at": latest_summary.created_at.isoformat(),
            }
            if latest_summary
            else None
        ),
        "action_items": [
            {
                "id": a.id,
                "title": a.title,
                "owner": a.owner,
                "due_date": a.due_date,
                "priority": a.priority,
                "completed": a.completed,
                "created_at": a.created_at.isoformat(),
            }
            for a in p.action_items
        ],
        "exports": [
            {
                "id": e.id,
                "format": e.format,
                "filename": e.filename,
                "file_size_bytes": e.file_size_bytes,
                "created_at": e.created_at.isoformat(),
            }
            for e in p.exports
        ],
    }


def get_owned_project(db: Session, project_id: str, user_id: str) -> Project:
    stmt = (
        select(Project)
        .options(
            joinedload(Project.uploaded_file),
            joinedload(Project.transcript),
            joinedload(Project.segments),
            joinedload(Project.summaries),
            joinedload(Project.action_items),
            joinedload(Project.exports),
        )
        .where(Project.id == project_id, Project.user_id == user_id)
    )
    project = db.execute(stmt).unique().scalar_one_or_none()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found.")
    return project


@router.get("/dashboard/stats")
def dashboard_stats(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    projects = (
        db.execute(
            select(Project)
            .options(
                joinedload(Project.uploaded_file),
                joinedload(Project.transcript),
                joinedload(Project.summaries),
            )
            .where(Project.user_id == current_user.id)
            .order_by(desc(Project.created_at))
        )
        .unique()
        .scalars()
        .all()
    )
    exports_count = (
        db.query(ExportHistory).filter(ExportHistory.user_id == current_user.id).count()
    )
    logs = db.scalars(
        select(ActivityLog)
        .where(ActivityLog.user_id == current_user.id)
        .order_by(desc(ActivityLog.created_at))
        .limit(12)
    ).all()

    total_recordings = len(projects)
    completed_transcriptions = sum(
        1 for p in projects if p.status in {"transcribed", "edited", "summarized"}
    )
    generated_summaries = sum(1 for p in projects if len(p.summaries) > 0)
    total_duration_seconds = round(
        sum(p.duration_seconds or 0.0 for p in projects), 1
    )

    return {
        "total_recordings": total_recordings,
        "completed_transcriptions": completed_transcriptions,
        "generated_summaries": generated_summaries,
        "total_exports": exports_count,
        "total_duration_seconds": total_duration_seconds,
        "recent_projects": [serialize_project_summary(p) for p in projects[:6]],
        "activity": [
            {
                "id": log.id,
                "project_id": log.project_id,
                "action": log.action,
                "details": log.details,
                "created_at": log.created_at.isoformat(),
            }
            for log in logs
        ],
    }


@router.get("/projects")
def list_projects(
    q: str = Query(default=""),
    status: str = Query(default="all"),
    language: str = Query(default="all"),
    source_type: str = Query(default="all"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    stmt = (
        select(Project)
        .options(
            joinedload(Project.uploaded_file),
            joinedload(Project.transcript),
            joinedload(Project.summaries),
        )
        .where(Project.user_id == current_user.id)
        .order_by(desc(Project.created_at))
    )
    if status and status != "all":
        stmt = stmt.where(Project.status == status)
    if language and language != "all":
        stmt = stmt.where(
            (Project.language == language) | (Project.detected_language == language)
        )
    if source_type and source_type != "all":
        stmt = stmt.where(Project.source_type == source_type)

    projects = db.execute(stmt).unique().scalars().all()
    if q.strip():
        needle = q.strip().lower()
        projects = [
            p
            for p in projects
            if needle in p.title.lower()
            or (p.uploaded_file and needle in p.uploaded_file.original_filename.lower())
            or (p.transcript and needle in p.transcript.edited_text.lower())
        ]

    return [serialize_project_summary(p) for p in projects]


@router.post("/projects/upload")
async def upload_project(
    file: UploadFile = File(...),
    title: str | None = Form(default=None),
    source_type: str = Form(default="lecture"),
    language: str = Form(default="auto"),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    orig_name = Path(file.filename or "recording.mp3").name
    ext = Path(orig_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported audio/video format '{ext}'. Supported: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    pid = str(uuid.uuid4())
    stored_name = f"{pid}{ext}"
    target = settings.upload_dir / stored_name
    size = 0

    max_allowed_bytes = (
        min(settings.max_upload_bytes, SUPABASE_FREE_MAX_FILE_BYTES)
        if settings.uses_supabase_storage
        else settings.max_upload_bytes
    )
    max_allowed_mb = max(1, max_allowed_bytes // (1024 * 1024))

    try:
        with target.open("wb") as out:
            while chunk := await file.read(1024 * 1024):
                size += len(chunk)
                if size > max_allowed_bytes:
                    out.close()
                    target.unlink(missing_ok=True)
                    raise HTTPException(
                        status_code=413,
                        detail=f"Maximum upload size is {max_allowed_mb} MB.",
                    )
                out.write(chunk)
    except HTTPException:
        raise
    except Exception as exc:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Failed to store upload: {str(exc)[:150]}") from exc

    if size == 0:
        target.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Uploaded file is empty.")

    try:
        validated_duration = validate_media_file(target)
    except HTTPException:
        target.unlink(missing_ok=True)
        raise

    clean_source_type = source_type.lower() if source_type.lower() in {"lecture", "meeting", "interview", "other"} else "lecture"
    clean_title = (title or Path(orig_name).stem).strip()[:255] or orig_name
    duration = validated_duration if validated_duration is not None else probe_duration_seconds(target)
    mime = file.content_type or guess_mime_type(orig_name)
    media_kind = detect_media_kind(ext)

    final_storage_path = str(target)
    if settings.uses_supabase_storage:
        try:
            final_storage_path = await upload_to_supabase(
                target,
                f"{current_user.id}/{stored_name}",
                mime,
                settings,
            )
        finally:
            target.unlink(missing_ok=True)

    project = Project(
        id=pid,
        user_id=current_user.id,
        title=clean_title,
        source_type=clean_source_type,
        status="uploaded",
        language=language.strip() or "auto",
        duration_seconds=duration,
    )
    uploaded = UploadedFile(
        project_id=pid,
        user_id=current_user.id,
        original_filename=orig_name,
        stored_filename=stored_name,
        storage_path=final_storage_path,
        mime_type=mime,
        file_size_bytes=size,
        media_kind=media_kind,
        duration_seconds=duration,
    )
    db.add(project)
    db.flush()
    db.add(uploaded)
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=pid,
            action="recording_uploaded",
            details=f"Uploaded {orig_name} ({round(size / (1024 * 1024), 2)} MB)",
        )
    )
    db.commit()

    return {
        "id": pid,
        "title": clean_title,
        "filename": orig_name,
        "status": "uploaded",
        "duration_seconds": duration,
        "file_size_bytes": size,
        "media_kind": media_kind,
    }


@router.post("/projects/text", status_code=201)
def create_text_project(
    body: TextProjectCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    text_clean = body.text.strip()
    if not text_clean:
        raise HTTPException(status_code=422, detail="Text content cannot be empty.")
    clean_title = body.title.strip()[:255] or "Text Project"
    source_type = body.source_type if body.source_type in {"text", "lecture", "meeting", "interview", "other"} else "text"
    lang = (body.language or "auto").strip()[:32] or "auto"
    word_count = len(text_clean.split())

    pid = str(uuid.uuid4())
    project = Project(
        id=pid,
        user_id=current_user.id,
        title=clean_title,
        source_type=source_type,
        status="edited",
        language=lang,
    )
    db.add(project)
    db.flush()

    db.add(
        Transcript(
            project_id=pid,
            original_text=text_clean,
            edited_text=text_clean,
            language=lang,
            script_mode="mixed",
            word_count=word_count,
            engine_used="text-input",
        )
    )
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=pid,
            action="text_project_created",
            details=f"Created text project '{clean_title}' ({word_count} words)",
        )
    )
    db.commit()
    db.refresh(project)
    return serialize_project_detail(project)


@router.get("/projects/{pid}")
def get_project_detail(
    pid: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    return serialize_project_detail(project)


@router.patch("/projects/{pid}")
def update_project_meta(
    pid: str,
    body: ProjectUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    if body.title is not None:
        project.title = body.title.strip()
    if body.source_type is not None and body.source_type in {"text", "lecture", "meeting", "interview", "other"}:
        project.source_type = body.source_type
    if body.language is not None:
        project.language = body.language.strip()
    db.commit()
    return serialize_project_summary(project)


@router.delete("/projects/{pid}")
async def delete_project(
    pid: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    filename = project.uploaded_file.original_filename if project.uploaded_file else project.title
    if project.uploaded_file:
        await delete_stored_media(project.uploaded_file.storage_path, settings)
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=None,
            action="project_deleted",
            details=f"Deleted recording and workspace data for '{filename}'",
        )
    )
    db.delete(project)
    db.commit()
    return {"deleted": True, "id": pid}


@router.get("/projects/{pid}/media")
async def stream_project_media(
    pid: str,
    request: Request,
    current_user: User = Depends(get_media_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    if not project.uploaded_file:
        raise HTTPException(status_code=404, detail="No media file attached to this project.")
    raw_path = project.uploaded_file.storage_path
    if is_remote_storage_path(raw_path):
        return await proxy_supabase_range_response(
            request,
            raw_path,
            project.uploaded_file.mime_type,
            settings,
        )
    file_path = Path(raw_path)
    return stream_media_response(request, file_path, project.uploaded_file.mime_type)
