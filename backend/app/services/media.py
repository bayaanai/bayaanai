"""Media validation, FFprobe stream inspection, and HTTP Range streaming."""

from __future__ import annotations

import json
import mimetypes
import shutil
import subprocess
from pathlib import Path
from typing import Iterator

from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse

ALLOWED_AUDIO_EXTENSIONS = {".mp3", ".wav", ".m4a", ".ogg", ".flac", ".mpga", ".aac"}
ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".webm", ".mpeg", ".mov", ".mkv"}
ALLOWED_EXTENSIONS = ALLOWED_AUDIO_EXTENSIONS | ALLOWED_VIDEO_EXTENSIONS

_DISALLOWED_SIGNATURES = (
    b"MZ",        # Windows PE/EXE
    b"\x7fELF",   # Linux ELF binary
    b"<!doctype", # HTML document
    b"<html",     # HTML document
    b"<?php",     # PHP script
    b"#!",        # Shell/Python shebang
    b"%PDF-",     # PDF document
    b"PK\x03\x04",# ZIP/DOCX archive
)


def ffmpeg_available() -> bool:
    return shutil.which("ffmpeg") is not None


def ffprobe_available() -> bool:
    return shutil.which("ffprobe") is not None


def detect_media_kind(extension: str) -> str:
    return "video" if extension.lower() in ALLOWED_VIDEO_EXTENSIONS else "audio"


def guess_mime_type(filename: str) -> str:
    mime, _ = mimetypes.guess_type(filename)
    return mime or "application/octet-stream"


def validate_media_file(file_path: Path) -> float | None:
    """Verify file is genuine decodable audio/video (rejects disguised non-media files)."""
    with file_path.open("rb") as f:
        head = f.read(64).lstrip()
    head_lower = head.lower()
    for sig in _DISALLOWED_SIGNATURES:
        if head.startswith(sig) or head_lower.startswith(sig.lower()):
            raise HTTPException(
                status_code=400,
                detail="Invalid upload: file contents do not match an audio or video format.",
            )

    if not ffprobe_available():
        return None

    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-show_entries",
                "stream=codec_type",
                "-of",
                "json",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
    except Exception:
        return None

    if proc.returncode != 0:
        raise HTTPException(
            status_code=400,
            detail="Invalid or corrupted media file: could not decode audio/video streams.",
        )

    try:
        info = json.loads(proc.stdout or "{}")
    except json.JSONDecodeError:
        return None

    streams = info.get("streams") or []
    has_av = any(s.get("codec_type") in {"audio", "video"} for s in streams)
    if not has_av:
        raise HTTPException(
            status_code=400,
            detail="Invalid media file: no audio or video stream found.",
        )

    dur_raw = (info.get("format") or {}).get("duration")
    if dur_raw is not None:
        try:
            return round(float(dur_raw), 2)
        except (TypeError, ValueError):
            return None
    return None


def probe_duration_seconds(file_path: Path) -> float | None:
    """Use ffprobe to extract media duration in seconds, or return None if unavailable."""
    if not ffprobe_available():
        return None
    try:
        proc = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(file_path),
            ],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        if proc.returncode == 0 and proc.stdout.strip():
            return round(float(proc.stdout.strip()), 2)
    except Exception:
        return None
    return None


def _file_chunk_iterator(path: Path, start: int, end: int, chunk_size: int = 65536) -> Iterator[bytes]:
    with path.open("rb") as f:
        f.seek(start)
        remaining = end - start + 1
        while remaining > 0:
            data = f.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


def stream_media_response(request: Request, file_path: Path, mime_type: str) -> StreamingResponse:
    """Stream an audio/video file with full HTTP Range support for mobile and desktop browsers."""
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="Media file not found on server.")

    file_size = file_path.stat().st_size
    if file_size == 0:
        raise HTTPException(status_code=404, detail="Media file is empty.")

    range_header = request.headers.get("range")
    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
    }

    if not range_header:
        headers["Content-Length"] = str(file_size)
        return StreamingResponse(
            _file_chunk_iterator(file_path, 0, file_size - 1),
            status_code=200,
            media_type=mime_type,
            headers=headers,
        )

    try:
        units, rng = range_header.strip().split("=", 1)
        if units.lower() != "bytes":
            raise ValueError("Unsupported range unit")
        start_str, end_str = rng.split("-", 1)
        if start_str == "":
            suffix_length = int(end_str)
            start = max(0, file_size - suffix_length)
            end = file_size - 1
        else:
            start = int(start_str)
            end = int(end_str) if end_str else file_size - 1
        end = min(end, file_size - 1)
        if start < 0 or start > end:
            raise ValueError("Invalid byte range")
    except ValueError as exc:
        raise HTTPException(
            status_code=416,
            detail="Requested range not satisfiable.",
            headers={"Content-Range": f"bytes */{file_size}"},
        ) from exc

    content_length = end - start + 1
    headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
    headers["Content-Length"] = str(content_length)

    return StreamingResponse(
        _file_chunk_iterator(file_path, start, end),
        status_code=206,
        media_type=mime_type,
        headers=headers,
    )
