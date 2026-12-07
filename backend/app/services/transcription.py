"""Speech-to-text transcription service supporting faster-whisper and OpenAI Whisper API."""

from __future__ import annotations

import gc
import importlib.util
import json
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import httpx
from fastapi import HTTPException

from app.config import Settings
from app.services.media import ffmpeg_available


LANGUAGE_CATALOG: dict[str, dict[str, Any]] = {
    "auto": {
        "code": "auto",
        "name": "Auto Detect",
        "whisper_code": None,
        "native_support": True,
        "notes": "Automatically detects spoken language per audio file. Recommended for Urdu-English code-switching.",
    },
    "ur": {
        "code": "ur",
        "name": "Urdu (اردو)",
        "whisper_code": "ur",
        "native_support": True,
        "notes": "Outputs Urdu in Arabic/Nastaliq script while preserving English technical terms when primed.",
    },
    "en": {
        "code": "en",
        "name": "English",
        "whisper_code": "en",
        "native_support": True,
        "notes": "High-accuracy English transcription with word-level timestamps.",
    },
    "roman-ur": {
        "code": "roman-ur",
        "name": "Roman Urdu",
        "whisper_code": "ur",
        "native_support": False,
        "notes": "Whisper does not natively output Roman Urdu script. BayaanAI transcribes Urdu/English speech first and converts to Roman Urdu when an AI LLM provider is configured.",
    },
    "hi": {
        "code": "hi",
        "name": "Hindi (हिन्दी)",
        "whisper_code": "hi",
        "native_support": True,
        "notes": "Native Devanagari Hindi transcription via Whisper.",
    },
    "hinglish": {
        "code": "hinglish",
        "name": "Hinglish",
        "whisper_code": "hi",
        "native_support": False,
        "notes": "Uses Hindi/Auto acoustic recognition with code-switched prompt priming; Latin Hinglish conversion requires a configured AI LLM.",
    },
    "pa": {
        "code": "pa",
        "name": "Punjabi (ਪੰਜਾਬੀ / شاہ مکھی)",
        "whisper_code": "pa",
        "native_support": True,
        "notes": "Supported by Whisper models (best accuracy with small/medium/large models; smaller models may fall back to Urdu/Hindi).",
    },
    "bn": {
        "code": "bn",
        "name": "Bengali (বাংলা)",
        "whisper_code": "bn",
        "native_support": True,
        "notes": "Native Bengali script transcription via Whisper.",
    },
    "ta": {
        "code": "ta",
        "name": "Tamil (தமிழ்)",
        "whisper_code": "ta",
        "native_support": True,
        "notes": "Native Tamil script transcription via Whisper.",
    },
}


@dataclass
class TranscriptionOutput:
    transcript_text: str
    detected_language: str
    script_mode: str
    engine_used: str
    segments: list[dict[str, Any]]
    duration_seconds: float | None = None
    warning: str | None = None


_whisper_model_cache: dict[tuple[str, str, str], Any] = {}


def faster_whisper_installed() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def display_whisper_model_name(whisper_model: str) -> str:
    p = Path(whisper_model)
    if p.exists() or ("\\" in whisper_model or "/" in whisper_model):
        for part in reversed(p.parts):
            if part.startswith("models--"):
                return part.replace("models--", "").replace("--", "/")
        if len(p.parts) >= 2 and p.parts[-2] == "snapshots":
            parent = p.parts[-3]
            return parent.replace("models--", "").replace("--", "/")
    return whisper_model


def unload_whisper_model() -> None:
    """Release cached WhisperModel weights from RAM before running Ollama."""
    if _whisper_model_cache:
        _whisper_model_cache.clear()
        gc.collect()


def _unload_ollama_best_effort(settings: Settings) -> None:
    """Ask local Ollama to unload its model from RAM before Whisper loads."""
    try:
        httpx.post(
            settings.ollama_url,
            json={"model": settings.ollama_model, "keep_alive": 0},
            timeout=2.0,
        )
    except Exception:
        pass


def _get_whisper_model(settings: Settings):
    from faster_whisper import WhisperModel

    _unload_ollama_best_effort(settings)
    key = (settings.whisper_model, settings.whisper_device, settings.whisper_compute_type)
    if key not in _whisper_model_cache:
        is_local_dir = Path(settings.whisper_model).is_dir()
        _whisper_model_cache[key] = WhisperModel(
            settings.whisper_model,
            device=settings.whisper_device,
            compute_type=settings.whisper_compute_type,
            cpu_threads=settings.whisper_cpu_threads,
            local_files_only=is_local_dir,
        )
    return _whisper_model_cache[key]


def _code_switch_prompt(language: str) -> str | None:
    if language in {"auto", "ur", "roman-ur"}:
        return (
            "This is a code-switched Urdu and English lecture or meeting recording. "
            "Preserve English technical terms in English and Urdu speech clearly. "
            "السلام علیکم, today's agenda اور lecture notes discuss کرتے ہیں۔"
        )
    if language in {"hi", "hinglish"}:
        return (
            "This is a Hindi and English code-switched lecture or meeting. "
            "Preserve English technical vocabulary naturally."
        )
    return None


def _format_ts(seconds: float) -> str:
    mins = int(seconds // 60)
    secs = seconds % 60
    return f"{mins:02d}:{secs:05.2f}"


def _build_transcript_text(segments: list[dict[str, Any]]) -> str:
    lines = []
    for seg in segments:
        lines.append(f"[{_format_ts(seg['start_time'])}] {seg['speaker']}: {seg['text']}")
    return "\n".join(lines)


def _infer_segment_language(text: str, fallback: str) -> str:
    has_arabic = any("\u0600" <= ch <= "\u06FF" for ch in text)
    has_latin = any(("a" <= ch.lower() <= "z") for ch in text)
    has_devanagari = any("\u0900" <= ch <= "\u097F" for ch in text)
    if has_arabic and has_latin:
        return "ur-en"
    if has_arabic:
        return "ur"
    if has_devanagari and has_latin:
        return "hi-en"
    if has_devanagari:
        return "hi"
    if has_latin and fallback in {"ur", "roman-ur"}:
        return "en"
    return fallback or "auto"


async def _transcribe_openai_compatible(
    file_path: Path,
    language: str,
    api_key: str,
    base_url: str,
    model_name: str,
    provider_label: str,
) -> TranscriptionOutput:
    lang_info = LANGUAGE_CATALOG.get(language, LANGUAGE_CATALOG["auto"])
    whisper_lang = lang_info["whisper_code"]
    prompt = _code_switch_prompt(language)

    data: dict[str, Any] = {
        "model": model_name,
        "response_format": "verbose_json",
    }
    if provider_label == "openai":
        data["timestamp_granularities[]"] = ["segment", "word"]
    if whisper_lang:
        data["language"] = whisper_lang
    if prompt:
        data["prompt"] = prompt

    headers = {"Authorization": f"Bearer {api_key}"}
    url = f"{base_url.rstrip('/')}/audio/transcriptions"

    from app.services.storage import extract_compact_mp3_for_stt

    send_path, created_compact = extract_compact_mp3_for_stt(file_path)
    try:
        async with httpx.AsyncClient(timeout=300) as client:
            with send_path.open("rb") as audio_file:
                files = {"file": (send_path.name, audio_file, "application/octet-stream")}
                resp = await client.post(url, headers=headers, data=data, files=files)
        resp.raise_for_status()
        payload = resp.json()
    except httpx.HTTPStatusError as exc:
        if exc.response.status_code == 429:
            raise HTTPException(
                status_code=429,
                detail=f"{provider_label.title()} Whisper free-tier rate limit reached. Please retry shortly.",
            ) from exc
        if exc.response.status_code == 413:
            raise HTTPException(
                status_code=413,
                detail=f"Audio file exceeds {provider_label.title()} upload size limit (25 MB on free tier).",
            ) from exc
        raise HTTPException(
            status_code=502,
            detail=f"{provider_label.title()} Whisper API error ({exc.response.status_code}): {exc.response.text[:200]}",
        ) from exc
    except Exception as exc:
        raise HTTPException(
            status_code=503,
            detail=f"Could not reach {provider_label.title()} Whisper API: {str(exc)[:180]}",
        ) from exc
    finally:
        if created_compact:
            send_path.unlink(missing_ok=True)

    detected = payload.get("language") or whisper_lang or "auto"
    raw_words = payload.get("words") or []
    raw_segments = payload.get("segments") or []

    segments: list[dict[str, Any]] = []
    if raw_segments:
        for idx, seg in enumerate(raw_segments):
            s_start = float(seg.get("start", 0.0))
            s_end = float(seg.get("end", s_start))
            s_text = str(seg.get("text", "")).strip()
            if not s_text:
                continue
            seg_words = [
                {
                    "word": str(w.get("word", "")).strip(),
                    "start": round(float(w.get("start", s_start)), 2),
                    "end": round(float(w.get("end", s_end)), 2),
                    "probability": None,
                }
                for w in raw_words
                if s_start <= float(w.get("start", 0.0)) <= s_end + 0.05
            ]
            segments.append(
                {
                    "segment_index": idx,
                    "start_time": round(s_start, 2),
                    "end_time": round(s_end, 2),
                    "speaker": "Speaker 1",
                    "language_label": _infer_segment_language(s_text, detected),
                    "text": s_text,
                    "words": seg_words,
                }
            )
    elif payload.get("text"):
        text = str(payload["text"]).strip()
        segments.append(
            {
                "segment_index": 0,
                "start_time": 0.0,
                "end_time": float(payload.get("duration") or 0.0),
                "speaker": "Speaker 1",
                "language_label": _infer_segment_language(text, detected),
                "text": text,
                "words": [],
            }
        )

    return TranscriptionOutput(
        transcript_text=_build_transcript_text(segments),
        detected_language=detected,
        script_mode="mixed" if detected in {"ur", "auto"} else "native",
        engine_used=f"{provider_label}:{model_name}",
        segments=segments,
        duration_seconds=float(payload["duration"]) if payload.get("duration") else None,
    )


def _decode_audio_ffmpeg(file_path: Path, sample_rate: int = 16000):
    """Decode any audio/video file to 16kHz mono float32 PCM via FFmpeg (avoids PyAV metadata_errors mismatch)."""
    import numpy as np

    proc = subprocess.run(
        [
            "ffmpeg",
            "-nostdin",
            "-threads",
            "0",
            "-i",
            str(file_path),
            "-f",
            "f32le",
            "-ac",
            "1",
            "-acodec",
            "pcm_f32le",
            "-ar",
            str(sample_rate),
            "pipe:1",
        ],
        capture_output=True,
        check=False,
    )
    if proc.returncode != 0 or not proc.stdout:
        err = proc.stderr.decode("utf-8", errors="replace")[:200]
        raise RuntimeError(f"FFmpeg audio decode failed: {err}")
    return np.frombuffer(proc.stdout, dtype=np.float32).copy()


def _transcribe_faster_whisper(file_path: Path, language: str, settings: Settings) -> TranscriptionOutput:
    if not faster_whisper_installed():
        raise HTTPException(
            status_code=503,
            detail="Speech engine not installed. Install faster-whisper (`pip install faster-whisper`) or configure OPENAI_API_KEY in backend/.env.",
        )
    if not ffmpeg_available():
        raise HTTPException(
            status_code=503,
            detail="FFmpeg is not installed or missing from PATH. Install FFmpeg to decode audio/video recordings.",
        )

    lang_info = LANGUAGE_CATALOG.get(language, LANGUAGE_CATALOG["auto"])
    whisper_lang = lang_info["whisper_code"]
    prompt = _code_switch_prompt(language)

    try:
        audio_data = _decode_audio_ffmpeg(file_path)
        model = _get_whisper_model(settings)
        raw_segs, info = model.transcribe(
            audio_data,
            language=whisper_lang,
            vad_filter=True,
            word_timestamps=True,
            initial_prompt=prompt,
        )
        segments: list[dict[str, Any]] = []
        for idx, seg in enumerate(raw_segs):
            text = (seg.text or "").strip()
            if not text:
                continue
            words = []
            for w in getattr(seg, "words", None) or []:
                words.append(
                    {
                        "word": (w.word or "").strip(),
                        "start": round(float(w.start), 2),
                        "end": round(float(w.end), 2),
                        "probability": round(float(w.probability), 3) if getattr(w, "probability", None) is not None else None,
                    }
                )
            detected_lang = getattr(info, "language", None) or whisper_lang or "auto"
            segments.append(
                {
                    "segment_index": idx,
                    "start_time": round(float(seg.start), 2),
                    "end_time": round(float(seg.end), 2),
                    "speaker": "Speaker 1",
                    "language_label": _infer_segment_language(text, detected_lang),
                    "text": text,
                    "words": words,
                }
            )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=500,
            detail=f"Transcription failed: {str(exc)[:220]}",
        ) from exc
    finally:
        if settings.whisper_unload_after_run:
            unload_whisper_model()

    detected = getattr(info, "language", None) or whisper_lang or "auto"
    duration = round(float(info.duration), 2) if getattr(info, "duration", None) else None

    return TranscriptionOutput(
        transcript_text=_build_transcript_text(segments),
        detected_language=detected,
        script_mode="mixed" if detected in {"ur", "auto"} else "native",
        engine_used=f"faster-whisper:{display_whisper_model_name(settings.whisper_model)}",
        segments=segments,
        duration_seconds=duration,
    )


def ensure_stt_ready(settings: Settings) -> str:
    """Validate that an STT engine is configured/installed before queuing work; return provider name."""
    provider = settings.stt_provider
    if provider == "groq_whisper":
        if not settings.groq_api_key:
            raise HTTPException(
                status_code=503,
                detail="STT_PROVIDER=groq_whisper selected, but GROQ_API_KEY is empty in backend/.env.",
            )
        return "groq_whisper"
    if provider == "openai_whisper":
        if not settings.openai_api_key:
            raise HTTPException(
                status_code=503,
                detail="STT_PROVIDER=openai_whisper selected, but OPENAI_API_KEY is empty in backend/.env.",
            )
        return "openai_whisper"
    if provider == "faster_whisper":
        if not faster_whisper_installed():
            raise HTTPException(
                status_code=503,
                detail="Speech engine not installed. Install faster-whisper (`pip install faster-whisper`).",
            )
        if not ffmpeg_available():
            raise HTTPException(
                status_code=503,
                detail="FFmpeg is not installed or missing from PATH.",
            )
        return "faster_whisper"
    if faster_whisper_installed() and ffmpeg_available():
        return "faster_whisper"
    if settings.groq_api_key:
        return "groq_whisper"
    if settings.openai_api_key:
        return "openai_whisper"
    raise HTTPException(
        status_code=503,
        detail=(
            "No speech transcription engine is currently ready. Install faster-whisper + FFmpeg "
            "for local transcription, or configure GROQ_API_KEY / OPENAI_API_KEY in backend/.env."
        ),
    )


async def transcribe_media_file(
    file_path: Path,
    language: str,
    settings: Settings,
) -> TranscriptionOutput:
    """Run real speech-to-text using configured provider (faster-whisper, Groq Whisper, or OpenAI Whisper)."""
    if language not in LANGUAGE_CATALOG:
        language = "auto"

    selected = ensure_stt_ready(settings)
    if selected == "groq_whisper":
        return await _transcribe_openai_compatible(
            file_path,
            language,
            settings.groq_api_key,
            "https://api.groq.com/openai/v1",
            settings.groq_whisper_model,
            "groq",
        )
    if selected == "openai_whisper":
        return await _transcribe_openai_compatible(
            file_path,
            language,
            settings.openai_api_key,
            settings.openai_base_url,
            settings.openai_whisper_model,
            "openai",
        )
    return _transcribe_faster_whisper(file_path, language, settings)
