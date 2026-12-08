"""Transcription, transcript editing, AI summarization, action items, and export routes."""

from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response
from sqlalchemy import desc, select
from sqlalchemy.orm import Session, joinedload

from app.auth import get_current_user
from app.config import get_settings
from app.database import SessionLocal, get_db
from app.models import (
    ActionItem,
    ActivityLog,
    ExportHistory,
    Project,
    Summary,
    Transcript,
    TranscriptSegment,
    User,
)
from app.routers.projects_router import get_owned_project
from app.schemas import (
    ActionItemCreateRequest,
    ActionItemUpdateRequest,
    ConvertScriptRequest,
    SummarizeRequest,
    TranscriptSaveRequest,
    TranslateTranscriptRequest,
)
from app.services.exporter import build_docx, build_pdf, build_srt, build_txt, build_vtt
from app.services.summarization import (
    convert_transcript_script,
    generate_structured_summary,
    translate_transcript,
)
from app.services.storage import download_to_temp_file
from app.services.transcription import ensure_stt_ready, transcribe_media_file

router = APIRouter(prefix="/api", tags=["studio"])


async def _execute_transcription(db: Session, project: Project, user_id: str, target_lang: str, settings):
    suffix = Path(project.uploaded_file.stored_filename or ".mp3").suffix or ".mp3"
    file_path, cleanup_temp = await download_to_temp_file(
        project.uploaded_file.storage_path,
        settings.upload_dir,
        suffix,
        settings,
    )
    try:
        output = await transcribe_media_file(file_path, target_lang, settings)
    except HTTPException as exc:
        project.status = "failed"
        project.error_message = str(exc.detail)
        db.add(
            ActivityLog(
                user_id=user_id,
                project_id=project.id,
                action="transcription_failed",
                details=str(exc.detail)[:250],
            )
        )
        db.commit()
        raise
    except Exception as exc:
        project.status = "failed"
        project.error_message = f"Unexpected transcription error: {str(exc)[:180]}"
        db.add(
            ActivityLog(
                user_id=user_id,
                project_id=project.id,
                action="transcription_failed",
                details=str(exc)[:250],
            )
        )
        db.commit()
        raise
    finally:
        if cleanup_temp:
            file_path.unlink(missing_ok=True)

    final_text = output.transcript_text
    script_mode = output.script_mode
    warning_msg = output.warning
    if target_lang == "roman-ur" and final_text.strip():
        try:
            final_text, _, _ = await convert_transcript_script(final_text, "roman_urdu", settings)
            script_mode = "roman"
        except HTTPException:
            warning_msg = (
                "Speech was transcribed in Urdu/English script. Automatic Roman Urdu conversion "
                "requires an active AI LLM configured in backend/.env."
            )

    word_count = len(final_text.split())
    if project.transcript:
        tr = project.transcript
        tr.original_text = final_text
        tr.edited_text = final_text
        tr.language = output.detected_language
        tr.script_mode = script_mode
        tr.word_count = word_count
        tr.engine_used = output.engine_used
    else:
        tr = Transcript(
            project_id=project.id,
            original_text=final_text,
            edited_text=final_text,
            language=output.detected_language,
            script_mode=script_mode,
            word_count=word_count,
            engine_used=output.engine_used,
        )
        db.add(tr)
        db.flush()

    for old_seg in list(project.segments):
        db.delete(old_seg)
    db.flush()

    for seg in output.segments:
        db.add(
            TranscriptSegment(
                transcript_id=tr.id,
                project_id=project.id,
                segment_index=seg["segment_index"],
                start_time=seg["start_time"],
                end_time=seg["end_time"],
                speaker=seg["speaker"],
                language_label=seg["language_label"],
                text=seg["text"],
                words_json=json.dumps(seg.get("words") or [], ensure_ascii=False),
            )
        )

    project.language = target_lang
    project.detected_language = output.detected_language
    if output.duration_seconds and not project.duration_seconds:
        project.duration_seconds = output.duration_seconds
        project.uploaded_file.duration_seconds = output.duration_seconds
    project.status = "transcribed"
    project.error_message = None

    db.add(
        ActivityLog(
            user_id=user_id,
            project_id=project.id,
            action="transcription_completed",
            details=f"Transcribed with {output.engine_used} (detected: {output.detected_language})",
        )
    )
    db.commit()

    return {
        "transcript": final_text,
        "language": output.detected_language,
        "engine_used": output.engine_used,
        "segments_count": len(output.segments),
        "warning": warning_msg,
    }


async def _background_transcription_task(pid: str, user_id: str, target_lang: str) -> None:
    settings = get_settings()
    with SessionLocal() as db:
        project = get_owned_project(db, pid, user_id)
        try:
            await _execute_transcription(db, project, user_id, target_lang, settings)
        except Exception:
            pass


@router.post("/projects/{pid}/transcribe")
async def transcribe_project(
    pid: str,
    background_tasks: BackgroundTasks,
    language: str | None = Query(default=None),
    async_job: bool = Query(default=False),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    if not project.uploaded_file:
        raise HTTPException(status_code=404, detail="Uploaded media file not found.")

    target_lang = (language or project.language or "auto").strip()
    try:
        ensure_stt_ready(settings)
    except HTTPException as exc:
        project.status = "failed"
        project.error_message = str(exc.detail)
        db.commit()
        raise

    project.status = "transcribing"
    project.error_message = None
    db.commit()

    if async_job:
        background_tasks.add_task(_background_transcription_task, pid, current_user.id, target_lang)
        return {"status": "transcribing", "project_id": pid, "async_job": True}

    return await _execute_transcription(db, project, current_user.id, target_lang, settings)


@router.patch("/projects/{pid}/transcript")
def save_transcript(
    pid: str,
    body: TranscriptSaveRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    clean_text = body.transcript
    word_count = len(clean_text.split())

    if project.transcript:
        tr = project.transcript
        tr.edited_text = clean_text
        tr.word_count = word_count
        if body.script_mode:
            tr.script_mode = body.script_mode
    else:
        tr = Transcript(
            project_id=project.id,
            original_text=clean_text,
            edited_text=clean_text,
            language=project.detected_language or project.language,
            script_mode=body.script_mode or "mixed",
            word_count=word_count,
            engine_used="manual",
        )
        db.add(tr)
        db.flush()

    if body.segments is not None:
        for old_seg in list(project.segments):
            db.delete(old_seg)
        db.flush()
        for idx, seg in enumerate(body.segments):
            db.add(
                TranscriptSegment(
                    transcript_id=tr.id,
                    project_id=project.id,
                    segment_index=idx,
                    start_time=seg.start_time,
                    end_time=seg.end_time,
                    speaker=seg.speaker.strip() or "Speaker 1",
                    language_label=seg.language_label.strip() or "ur-en",
                    text=seg.text,
                    words_json=json.dumps([w.model_dump() for w in seg.words], ensure_ascii=False),
                )
            )

    if project.status in {"uploaded", "transcribed", "failed"}:
        project.status = "edited"
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="transcript_edited",
            details=f"Saved transcript edits ({word_count} words).",
        )
    )
    db.commit()
    return {"saved": True, "word_count": word_count}


@router.post("/projects/{pid}/transcript/restore")
def restore_original_transcript(
    pid: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    if not project.transcript or not project.transcript.original_text:
        raise HTTPException(status_code=404, detail="No original transcript available to restore.")

    project.transcript.edited_text = project.transcript.original_text
    project.transcript.word_count = len(project.transcript.original_text.split())
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="transcript_restored",
            details="Restored original preserved transcript.",
        )
    )
    db.commit()
    return {"restored": True, "transcript": project.transcript.edited_text}


@router.post("/projects/{pid}/transcript/convert-script")
async def convert_script(
    pid: str,
    body: ConvertScriptRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    source_text = (body.text if body.text is not None else (project.transcript.edited_text if project.transcript else "")).strip()
    if not source_text:
        raise HTTPException(status_code=400, detail="No transcript text available to convert.")

    target = "roman_urdu" if body.target_script == "roman_urdu" else "native_urdu"
    converted, provider_used, model_used = await convert_transcript_script(source_text, target, settings)

    if project.transcript:
        project.transcript.edited_text = converted
        project.transcript.script_mode = "roman" if target == "roman_urdu" else "native"
        project.transcript.word_count = len(converted.split())
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="script_converted",
            details=f"Converted transcript script to {target} via {provider_used}:{model_used}",
        )
    )
    db.commit()
    return {
        "transcript": converted,
        "script_mode": "roman" if target == "roman_urdu" else "native",
        "provider_used": provider_used,
        "model_used": model_used,
    }


@router.post("/projects/{pid}/transcript/translate")
async def translate_project_transcript(
    pid: str,
    body: TranslateTranscriptRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    source_text = (
        body.text
        if body.text is not None
        else (project.transcript.edited_text if project.transcript else "")
    ).strip()
    if not source_text:
        raise HTTPException(status_code=400, detail="No transcript text available to translate.")

    translated, provider_used, model_used = await translate_transcript(
        source_text,
        body.target_language,
        settings,
    )

    if project.transcript:
        project.transcript.edited_text = translated
        project.transcript.language = body.target_language
        project.transcript.script_mode = "native"
        project.transcript.word_count = len(translated.split())
    project.detected_language = body.target_language
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="transcript_translated",
            details=f"Translated transcript to {body.target_language} via {provider_used}:{model_used}",
        )
    )
    db.commit()
    return {
        "transcript": translated,
        "target_language": body.target_language,
        "provider_used": provider_used,
        "model_used": model_used,
    }


@router.post("/projects/{pid}/summarize")
async def summarize_project(
    pid: str,
    body: SummarizeRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    project = get_owned_project(db, pid, current_user.id)
    source_text = (
        body.transcript
        if body.transcript and body.transcript.strip()
        else (project.transcript.edited_text if project.transcript else "")
    ).strip()

    if not source_text:
        raise HTTPException(
            status_code=400,
            detail="Generate or enter a transcript before running AI summarization.",
        )

    # If user pasted/edited transcript text directly before summarizing without saving, persist it safely
    if not project.transcript:
        tr = Transcript(
            project_id=project.id,
            original_text=source_text,
            edited_text=source_text,
            language=project.detected_language or project.language,
            script_mode="mixed",
            word_count=len(source_text.split()),
            engine_used="manual",
        )
        db.add(tr)
        db.flush()

    result = await generate_structured_summary(
        transcript_text=source_text,
        summary_language=body.language,
        detail_level=body.style,
        preset_mode=body.preset_mode,
        settings=settings,
    )

    summary = Summary(
        project_id=project.id,
        summary_language=body.language,
        detail_level=body.style,
        preset_mode=body.preset_mode,
        short_summary=result["short_summary"],
        medium_summary=result["medium_summary"],
        detailed_summary=result["detailed_summary"],
        main_ideas_json=json.dumps(result["main_ideas"], ensure_ascii=False),
        important_points_json=json.dumps(result["important_points"], ensure_ascii=False),
        lecture_notes=result["lecture_notes"],
        meeting_minutes=result["meeting_minutes"],
        decisions_json=json.dumps(result["decisions"], ensure_ascii=False),
        keywords_json=json.dumps(result["keywords"], ensure_ascii=False),
        raw_markdown=result["raw_markdown"],
        provider_used=result["provider_used"],
        model_used=result["model_used"],
    )
    db.add(summary)
    db.flush()

    created_actions = []
    for item in result["action_items"]:
        act = ActionItem(
            project_id=project.id,
            summary_id=summary.id,
            title=item["title"],
            owner=item["owner"],
            due_date=item["due_date"],
            priority=item["priority"],
            completed=False,
        )
        db.add(act)
        db.flush()
        created_actions.append(
            {
                "id": act.id,
                "title": act.title,
                "owner": act.owner,
                "due_date": act.due_date,
                "priority": act.priority,
                "completed": act.completed,
            }
        )

    project.status = "summarized"
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="summary_generated",
            details=f"Generated {body.preset_mode} summary in {body.language} via {result['provider_used']}:{result['model_used']}",
        )
    )
    db.commit()

    return {
        "summary": result["raw_markdown"],
        "summary_detail": {
            "id": summary.id,
            "summary_language": summary.summary_language,
            "detail_level": summary.detail_level,
            "preset_mode": summary.preset_mode,
            "short_summary": summary.short_summary,
            "medium_summary": summary.medium_summary,
            "detailed_summary": summary.detailed_summary,
            "main_ideas": result["main_ideas"],
            "important_points": result["important_points"],
            "lecture_notes": summary.lecture_notes,
            "meeting_minutes": summary.meeting_minutes,
            "decisions": result["decisions"],
            "keywords": result["keywords"],
            "raw_markdown": summary.raw_markdown,
            "provider_used": summary.provider_used,
            "model_used": summary.model_used,
            "created_at": summary.created_at.isoformat(),
        },
        "action_items": created_actions,
    }


@router.post("/projects/{pid}/action-items")
def create_action_item(
    pid: str,
    body: ActionItemCreateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    prio = body.priority.lower() if body.priority.lower() in {"high", "medium", "low"} else "medium"
    item = ActionItem(
        project_id=project.id,
        summary_id=project.summaries[0].id if project.summaries else None,
        title=body.title.strip(),
        owner=body.owner.strip() or "Unassigned",
        due_date=body.due_date.strip() if body.due_date else None,
        priority=prio,
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {
        "id": item.id,
        "title": item.title,
        "owner": item.owner,
        "due_date": item.due_date,
        "priority": item.priority,
        "completed": item.completed,
        "created_at": item.created_at.isoformat(),
    }


@router.patch("/projects/{pid}/action-items/{item_id}")
def update_action_item(
    pid: str,
    item_id: str,
    body: ActionItemUpdateRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    item = db.scalar(
        select(ActionItem).where(ActionItem.id == item_id, ActionItem.project_id == project.id)
    )
    if not item:
        raise HTTPException(status_code=404, detail="Action item not found.")
    if body.title is not None:
        item.title = body.title.strip()
    if body.owner is not None:
        item.owner = body.owner.strip() or "Unassigned"
    if body.due_date is not None:
        item.due_date = body.due_date.strip() or None
    if body.priority is not None and body.priority.lower() in {"high", "medium", "low"}:
        item.priority = body.priority.lower()
    if body.completed is not None:
        item.completed = body.completed
    db.commit()
    return {
        "id": item.id,
        "title": item.title,
        "owner": item.owner,
        "due_date": item.due_date,
        "priority": item.priority,
        "completed": item.completed,
    }


@router.delete("/projects/{pid}/action-items/{item_id}")
def delete_action_item(
    pid: str,
    item_id: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    project = get_owned_project(db, pid, current_user.id)
    item = db.scalar(
        select(ActionItem).where(ActionItem.id == item_id, ActionItem.project_id == project.id)
    )
    if not item:
        raise HTTPException(status_code=404, detail="Action item not found.")
    db.delete(item)
    db.commit()
    return {"deleted": True}


@router.get("/projects/{pid}/export.{fmt}")
def export_project(
    pid: str,
    fmt: str,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    fmt = fmt.lower().strip()
    if fmt not in {"txt", "pdf", "docx", "srt", "vtt"}:
        raise HTTPException(status_code=400, detail="Supported export formats: txt, pdf, docx, srt, vtt.")

    project = get_owned_project(db, pid, current_user.id)
    latest_summary = project.summaries[0] if project.summaries else None
    safe_stem = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in project.title)[:50] or "bayaanai"

    if fmt == "txt":
        data = build_txt(project, project.transcript, latest_summary, project.action_items)
        media_type = "text/plain; charset=utf-8"
    elif fmt == "pdf":
        data = build_pdf(project, project.transcript, project.segments, latest_summary, project.action_items)
        media_type = "application/pdf"
    elif fmt == "docx":
        data = build_docx(project, project.transcript, project.segments, latest_summary, project.action_items)
        media_type = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif fmt == "srt":
        data = build_srt(project.segments, project.transcript)
        media_type = "application/x-subrip; charset=utf-8"
    else:
        data = build_vtt(project.segments, project.transcript)
        media_type = "text/vtt; charset=utf-8"

    filename = f"{safe_stem}.{fmt}"
    db.add(
        ExportHistory(
            project_id=project.id,
            user_id=current_user.id,
            format=fmt,
            filename=filename,
            file_size_bytes=len(data),
        )
    )
    db.add(
        ActivityLog(
            user_id=current_user.id,
            project_id=project.id,
            action="document_exported",
            details=f"Exported {filename} ({fmt.upper()})",
        )
    )
    db.commit()

    return Response(
        content=data,
        media_type=media_type,
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/exports/history")
def export_history(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    rows = (
        db.execute(
            select(ExportHistory)
            .options(joinedload(ExportHistory.project))
            .where(ExportHistory.user_id == current_user.id)
            .order_by(desc(ExportHistory.created_at))
            .limit(50)
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": r.id,
            "project_id": r.project_id,
            "project_title": r.project.title if r.project else "Deleted Project",
            "format": r.format,
            "filename": r.filename,
            "file_size_bytes": r.file_size_bytes,
            "created_at": r.created_at.isoformat(),
        }
        for r in rows
    ]
