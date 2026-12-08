"""Persistent media storage service supporting local disk and Supabase Storage."""

from __future__ import annotations

import logging
import subprocess
from pathlib import Path
from typing import AsyncIterator

import httpx
from fastapi import HTTPException, Request
from fastapi.responses import StreamingResponse

from app.config import Settings

logger = logging.getLogger("bayaanai.storage")

SUPABASE_FREE_MAX_FILE_BYTES = 50 * 1024 * 1024


def is_remote_storage_path(storage_path: str | None) -> bool:
    return bool(storage_path and storage_path.startswith("supabase://"))


def parse_supabase_uri(storage_path: str) -> tuple[str, str]:
    if not storage_path.startswith("supabase://"):
        raise ValueError(f"Not a Supabase storage URI: {storage_path}")
    rest = storage_path[len("supabase://") :]
    bucket, _, key = rest.partition("/")
    if not bucket or not key:
        raise ValueError(f"Malformed Supabase storage URI: {storage_path}")
    return bucket, key


def _auth_headers(settings: Settings) -> dict[str, str]:
    """Build backend-only headers supporting both new sb_secret_ keys and legacy JWT service_role keys."""
    key = (settings.supabase_secret_key or "").strip().strip("\"'").strip()
    headers = {
        "apikey": key,
        # Non-browser User-Agent prevents Supabase's browser-key guard from rejecting sb_secret_ proxied streams
        "User-Agent": "BayaanAI-Backend/2.1",
    }
    if key and key.startswith("eyJ"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


async def upload_to_supabase(
    local_path: Path,
    object_key: str,
    mime_type: str,
    settings: Settings,
) -> str:
    """Upload validated media file to private Supabase Storage bucket and return canonical URI."""
    bucket = settings.supabase_storage_bucket
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{object_key}"
    headers = {
        **_auth_headers(settings),
        "Content-Type": mime_type or "application/octet-stream",
        "x-upsert": "true",
    }

    data = local_path.read_bytes()
    if len(data) > SUPABASE_FREE_MAX_FILE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="File exceeds Supabase Free Tier 50 MB single-object upload limit.",
        )

    try:
        async with httpx.AsyncClient(timeout=180) as client:
            resp = await client.post(url, headers=headers, content=data)
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Persistent storage unreachable: {str(exc)[:160]}",
        ) from exc

    if resp.status_code == 413:
        raise HTTPException(
            status_code=413,
            detail="File exceeds cloud storage object size limit (50 MB on Supabase Free).",
        )
    if resp.status_code not in {200, 201}:
        raise HTTPException(
            status_code=502,
            detail=f"Persistent storage upload error ({resp.status_code}): {resp.text[:200]}",
        )

    return f"supabase://{bucket}/{object_key}"


async def download_to_temp_file(
    storage_path: str,
    temp_dir: Path,
    suffix: str,
    settings: Settings,
) -> tuple[Path, bool]:
    """Return a readable local Path and whether caller owns deleting it afterwards."""
    if not is_remote_storage_path(storage_path):
        return Path(storage_path), False

    bucket, key = parse_supabase_uri(storage_path)
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}"
    temp_path = temp_dir / f"tmp_{Path(key).stem}{suffix}"

    try:
        async with httpx.AsyncClient(timeout=180) as client:
            async with client.stream("GET", url, headers=_auth_headers(settings)) as resp:
                if resp.status_code == 404:
                    raise HTTPException(status_code=404, detail="Media object missing from cloud storage.")
                resp.raise_for_status()
                with temp_path.open("wb") as fh:
                    async for chunk in resp.aiter_bytes(chunk_size=1024 * 256):
                        fh.write(chunk)
    except HTTPException:
        temp_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        temp_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=503,
            detail=f"Failed to retrieve media from persistent storage: {str(exc)[:180]}",
        ) from exc

    return temp_path, True


async def proxy_supabase_range_response(
    request: Request,
    storage_path: str,
    fallback_mime: str,
    settings: Settings,
) -> StreamingResponse:
    """Proxy Supabase Storage object with HTTP Range (206) support for WaveformPlayer."""
    bucket, key = parse_supabase_uri(storage_path)
    url = f"{settings.supabase_url}/storage/v1/object/{bucket}/{key}"
    req_headers = _auth_headers(settings)
    range_hdr = request.headers.get("range")
    if range_hdr:
        req_headers["Range"] = range_hdr

    client = httpx.AsyncClient(timeout=120)
    try:
        upstream = await client.send(
            client.build_request("GET", url, headers=req_headers),
            stream=True,
        )
    except Exception as exc:
        await client.aclose()
        raise HTTPException(
            status_code=503,
            detail=f"Cloud media stream unavailable: {str(exc)[:150]}",
        ) from exc

    if upstream.status_code not in {200, 206}:
        status_code = upstream.status_code
        await upstream.aclose()
        await client.aclose()
        if status_code == 404:
            raise HTTPException(status_code=404, detail="Uploaded media object not found.")
        raise HTTPException(status_code=502, detail=f"Cloud media fetch error ({status_code}).")

    resp_headers: dict[str, str] = {"Accept-Ranges": "bytes"}
    for key_hdr in ("content-length", "content-range", "etag", "last-modified"):
        val = upstream.headers.get(key_hdr)
        if val:
            resp_headers[key_hdr.title()] = val

    media_type = upstream.headers.get("content-type") or fallback_mime or "application/octet-stream"

    async def _stream() -> AsyncIterator[bytes]:
        try:
            async for chunk in upstream.aiter_bytes(chunk_size=1024 * 64):
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    return StreamingResponse(
        _stream(),
        status_code=upstream.status_code,
        headers=resp_headers,
        media_type=media_type,
    )


async def delete_stored_media(storage_path: str | None, settings: Settings) -> None:
    if not storage_path:
        return
    if not is_remote_storage_path(storage_path):
        Path(storage_path).unlink(missing_ok=True)
        return

    try:
        bucket, key = parse_supabase_uri(storage_path)
        url = f"{settings.supabase_url}/storage/v1/object/{bucket}"
        async with httpx.AsyncClient(timeout=30) as client:
            await client.request(
                "DELETE",
                url,
                headers={**_auth_headers(settings), "Content-Type": "application/json"},
                json={"prefixes": [key]},
            )
    except Exception as exc:
        logger.warning("Best-effort cloud media deletion failed for %s: %s", storage_path, exc)


def extract_compact_mp3_for_stt(source_path: Path, max_bytes: int = 24 * 1024 * 1024) -> tuple[Path, bool]:
    """Compress >24 MB audio/video to lightweight mono 16kHz MP3 via FFmpeg so it fits Groq's 25 MB limit."""
    if source_path.stat().st_size <= max_bytes:
        return source_path, False

    compact_path = source_path.with_name(f"{source_path.stem}_stt_compact.mp3")
    cmd = [
        "ffmpeg",
        "-y",
        "-i",
        str(source_path),
        "-vn",
        "-ac",
        "1",
        "-ar",
        "16000",
        "-b:a",
        "48k",
        str(compact_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
    if proc.returncode != 0 or not compact_path.exists():
        compact_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=413,
            detail="Media file exceeds 25 MB Whisper API limit and FFmpeg compression could not shrink it.",
        )
    if compact_path.stat().st_size > 25 * 1024 * 1024:
        compact_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=413,
            detail="Compressed audio still exceeds Groq Whisper's 25 MB per-file limit. Split recording into shorter segments.",
        )
    return compact_path, True
