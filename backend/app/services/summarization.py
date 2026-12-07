"""Real AI summarization and Urdu/Roman-Urdu script conversion via Ollama, OpenAI, or Gemini."""

from __future__ import annotations

import json
import re
from typing import Any

import httpx
from fastapi import HTTPException

from app.config import Settings


async def check_ollama_reachable(settings: Settings) -> tuple[bool, str]:
    base = settings.ollama_url.rsplit("/api/", 1)[0]
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            resp = await client.get(f"{base}/api/tags")
            if resp.status_code == 200:
                models = [m.get("name", "") for m in resp.json().get("models", [])]
                return True, ", ".join(models) if models else "running (no models pulled)"
            return False, f"HTTP {resp.status_code}"
    except Exception as exc:
        return False, str(exc)[:100]


async def _call_ollama(prompt: str, settings: Settings, json_mode: bool = False) -> tuple[str, str]:
    payload: dict[str, Any] = {
        "model": settings.ollama_model,
        "prompt": prompt,
        "stream": False,
        "keep_alive": settings.ollama_keep_alive,
        "options": {"num_ctx": settings.ollama_num_ctx},
    }
    if json_mode:
        payload["format"] = "json"
    async with httpx.AsyncClient(timeout=420) as client:
        resp = await client.post(settings.ollama_url, json=payload)
        resp.raise_for_status()
        data = resp.json()
        return data.get("response", "").strip(), settings.ollama_model


async def _call_groq(prompt: str, settings: Settings, json_mode: bool = False) -> tuple[str, str]:
    headers = {
        "Authorization": f"Bearer {settings.groq_api_key}",
        "Content-Type": "application/json",
    }
    body: dict[str, Any] = {
        "model": settings.groq_model,
        "messages": [
            {
                "role": "system",
                "content": "You are BayaanAI, an accurate Urdu-English lecture and meeting analyst. Never invent facts.",
            },
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.2,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(
            "https://api.groq.com/openai/v1/chat/completions",
            headers=headers,
            json=body,
        )
        if resp.status_code == 429:
            raise ValueError("Groq free-tier rate limit reached (HTTP 429). Retry shortly.")
        resp.raise_for_status()
        data = resp.json()
        text = data["choices"][0]["message"]["content"].strip()
        return text, settings.groq_model


async def _call_openai(prompt: str, settings: Settings, json_mode: bool = False) -> tuple[str, str]:
    headers = {
        "Authorization": f"Bearer {settings.openai_api_key}",
        "Content-Type": "application/json",
    }
    body: dict[str, Any] = {
        "model": settings.openai_model,
        "messages": [
            {
                "role": "system",
                "content": "You are BayaanAI, an accurate Urdu-English lecture and meeting analyst. Never invent facts.",
            },
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.2,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}
    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(
            f"{settings.openai_base_url}/chat/completions",
            headers=headers,
            json=body,
        )
        resp.raise_for_status()
        data = resp.json()
        text = data["choices"][0]["message"]["content"].strip()
        return text, settings.openai_model


async def _call_gemini(prompt: str, settings: Settings, json_mode: bool = False) -> tuple[str, str]:
    gen_config: dict[str, Any] = {"temperature": 0.2}
    if json_mode:
        gen_config["responseMimeType"] = "application/json"

    body = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": gen_config,
    }
    headers = {
        "Content-Type": "application/json",
        # Pass key via header so httpx URL logs never leak GEMINI_API_KEY
        "x-goog-api-key": settings.gemini_api_key,
    }

    candidates_models = list(dict.fromkeys([settings.gemini_model, "gemini-3.8-flash", "gemini-3.5-flash-lite"]))
    last_error: Exception | None = None
    async with httpx.AsyncClient(timeout=120) as client:
        for model_id in candidates_models:
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model_id}:generateContent"
            resp = await client.post(url, headers=headers, json=body)
            if resp.status_code == 404:
                last_error = ValueError(f"Gemini model '{model_id}' not found (HTTP 404).")
                continue
            if resp.status_code == 429:
                raise ValueError("Gemini free-tier rate limit reached (HTTP 429). Retry shortly.")
            resp.raise_for_status()
            data = resp.json()
            candidates = data.get("candidates") or []
            if not candidates:
                raise ValueError("Empty response from Gemini API.")
            parts = candidates[0].get("content", {}).get("parts", [])
            text = "".join(p.get("text", "") for p in parts).strip()
            return text, model_id

    raise last_error or ValueError("Configured Gemini model unavailable.")


async def _invoke_llm(prompt: str, settings: Settings, json_mode: bool = False) -> tuple[str, str, str]:
    """Call configured AI provider and return (response_text, provider_name, model_name)."""
    # Ensure any cached Whisper weights are released before LLM inference
    from app.services.transcription import unload_whisper_model
    unload_whisper_model()

    provider = settings.llm_provider
    errors: list[str] = []

    order: list[str]
    if provider in {"gemini", "openai", "groq", "ollama"}:
        order = [provider]
    else:
        order = []
        if settings.groq_api_key:
            order.append("groq")
        if settings.gemini_api_key:
            order.append("gemini")
        if settings.openai_api_key:
            order.append("openai")
        order.append("ollama")

    for p in order:
        try:
            if p == "groq":
                if not settings.groq_api_key:
                    raise ValueError("GROQ_API_KEY is not configured.")
                text, model = await _call_groq(prompt, settings, json_mode=json_mode)
                return text, "groq", model
            if p == "gemini":
                if not settings.gemini_api_key:
                    raise ValueError("GEMINI_API_KEY is not configured.")
                text, model = await _call_gemini(prompt, settings, json_mode=json_mode)
                return text, "gemini", model
            if p == "openai":
                if not settings.openai_api_key:
                    raise ValueError("OPENAI_API_KEY is not configured.")
                text, model = await _call_openai(prompt, settings, json_mode=json_mode)
                return text, "openai", model
            if p == "ollama":
                text, model = await _call_ollama(prompt, settings, json_mode=json_mode)
                return text, "ollama", model
        except Exception as exc:
            errors.append(f"{p}: {str(exc)[:140]}")

    raise HTTPException(
        status_code=503,
        detail=(
            "AI Summarizer unavailable. Configure GROQ_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY, or run local Ollama "
            f"({settings.ollama_model}). Details: {' | '.join(errors)}"
        ),
    )


def _extract_json_object(raw: str) -> dict[str, Any] | None:
    cleaned = raw.strip()
    fence_match = re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        brace_match = re.search(r"(\{.*\})", cleaned, re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(1)
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _as_str_list(val: Any) -> list[str]:
    if isinstance(val, list):
        return [str(x).strip() for x in val if str(x).strip()]
    if isinstance(val, str) and val.strip():
        return [line.lstrip("-•* ").strip() for line in val.splitlines() if line.strip()]
    return []


def _format_raw_markdown(data: dict[str, Any]) -> str:
    sections = [
        ("Short Summary", data.get("short_summary", "")),
        ("Medium Summary", data.get("medium_summary", "")),
        ("Detailed Summary", data.get("detailed_summary", "")),
        ("Main Ideas", "\n".join(f"- {x}" for x in data.get("main_ideas", []))),
        ("Important Points", "\n".join(f"- {x}" for x in data.get("important_points", []))),
        ("Lecture Notes", data.get("lecture_notes", "")),
        ("Meeting Minutes", data.get("meeting_minutes", "")),
        ("Decisions", "\n".join(f"- {x}" for x in data.get("decisions", []))),
        (
            "Action Items",
            "\n".join(
                f"- [{a.get('priority', 'medium').upper()}] {a.get('title', '')} (Owner: {a.get('owner', 'Unassigned')})"
                for a in data.get("action_items", [])
            ),
        ),
        ("Important Keywords", ", ".join(data.get("keywords", []))),
    ]
    return "\n\n".join(f"## {title}\n{body}" for title, body in sections if body)


async def generate_structured_summary(
    transcript_text: str,
    summary_language: str,
    detail_level: str,
    preset_mode: str,
    settings: Settings,
) -> dict[str, Any]:
    """Generate comprehensive lecture/meeting summary artifacts via a real AI model."""
    prompt = f"""Analyze the following Urdu-English (or multilingual) transcript carefully.
Output language: {summary_language}
Requested primary detail level: {detail_level}
Mode focus: {preset_mode}

STRICT GROUNDING RULES:
1. Only summarize facts explicitly present in the transcript. NEVER invent names, dates, numbers, decisions, or quotes.
2. If no explicit decisions or action items appear in the transcript, return empty arrays [] for them (or clearly state none were mentioned).
3. If the transcript contains Urdu, Roman Urdu, or English code-switching, understand both languages accurately and write the output in {summary_language}.

Return a single valid JSON object with EXACTLY these keys:
{{
  "short_summary": "2-3 concise sentences",
  "medium_summary": "1-2 clear paragraphs",
  "detailed_summary": "comprehensive multi-paragraph synthesis",
  "main_ideas": ["idea 1", "idea 2"],
  "important_points": ["point 1", "point 2"],
  "lecture_notes": "structured markdown study notes with headings and bullets (or note if this is purely a meeting)",
  "meeting_minutes": "structured markdown minutes with agenda/discussion/outcomes (or note if this is purely a lecture)",
  "decisions": ["decision 1"],
  "action_items": [
    {{"title": "task description", "owner": "person or Unassigned", "due_date": "mentioned date or null", "priority": "high|medium|low"}}
  ],
  "keywords": ["keyword1", "keyword2"]
}}

TRANSCRIPT:
{transcript_text[:28000]}"""

    raw_response, provider_used, model_used = await _invoke_llm(prompt, settings, json_mode=True)
    parsed = _extract_json_object(raw_response)

    if not parsed:
        # Honest fallback wrapping raw LLM output without fabricating fields
        parsed = {
            "short_summary": raw_response[:400],
            "medium_summary": raw_response[:1200],
            "detailed_summary": raw_response,
            "main_ideas": [],
            "important_points": [],
            "lecture_notes": raw_response,
            "meeting_minutes": "",
            "decisions": [],
            "action_items": [],
            "keywords": [],
        }

    normalized_actions = []
    for item in parsed.get("action_items") or []:
        if isinstance(item, dict) and str(item.get("title", "")).strip():
            prio = str(item.get("priority", "medium")).lower()
            if prio not in {"high", "medium", "low"}:
                prio = "medium"
            normalized_actions.append(
                {
                    "title": str(item["title"]).strip(),
                    "owner": str(item.get("owner") or "Unassigned").strip(),
                    "due_date": str(item["due_date"]).strip() if item.get("due_date") else None,
                    "priority": prio,
                }
            )
        elif isinstance(item, str) and item.strip():
            normalized_actions.append(
                {
                    "title": item.strip(),
                    "owner": "Unassigned",
                    "due_date": None,
                    "priority": "medium",
                }
            )

    result = {
        "short_summary": str(parsed.get("short_summary") or "").strip(),
        "medium_summary": str(parsed.get("medium_summary") or "").strip(),
        "detailed_summary": str(parsed.get("detailed_summary") or "").strip(),
        "main_ideas": _as_str_list(parsed.get("main_ideas")),
        "important_points": _as_str_list(parsed.get("important_points")),
        "lecture_notes": str(parsed.get("lecture_notes") or "").strip(),
        "meeting_minutes": str(parsed.get("meeting_minutes") or "").strip(),
        "decisions": _as_str_list(parsed.get("decisions")),
        "action_items": normalized_actions,
        "keywords": _as_str_list(parsed.get("keywords")),
        "provider_used": provider_used,
        "model_used": model_used,
    }
    result["raw_markdown"] = _format_raw_markdown(result)
    return result


async def convert_transcript_script(
    text: str,
    target_script: str,
    settings: Settings,
) -> tuple[str, str, str]:
    """Convert transcript between Roman Urdu and Native Urdu script preserving English technical terms."""
    if target_script == "roman_urdu":
        instruction = (
            "TASK: Script transliteration ONLY (Urdu Arabic/Nastaliq script -> Roman Urdu in Latin letters).\n"
            "STRICT RULES:\n"
            "1. Do NOT translate Urdu words into English! Keep the Urdu words in Urdu, written phonetically in Latin letters (Roman Urdu).\n"
            "2. Keep existing English words, timestamps like [00:12.40], and speaker labels unchanged.\n"
            "3. Output ONLY the converted transcript lines. Do NOT add any introduction, explanation, or notes.\n"
            "EXAMPLE:\n"
            "Input:  [00:00.00] Lecturer: السلام علیکم everyone, آج کے lecture میں ہم distributed systems discuss کر رہے ہیں۔\n"
            "Output: [00:00.00] Lecturer: Assalam o alaikum everyone, aaj ke lecture mein hum distributed systems discuss kar rahe hain."
        )
    else:
        instruction = (
            "TASK: Script transliteration ONLY (Roman Urdu -> Urdu Nastaliq/Arabic script).\n"
            "STRICT RULES:\n"
            "1. Transliterate Roman Urdu words into Urdu script; keep English technical terms in English.\n"
            "2. Keep all timestamps like [00:12.40] and speaker labels unchanged.\n"
            "3. Output ONLY the converted transcript lines with no introduction or notes."
        )

    prompt = f"{instruction}\n\nINPUT TRANSCRIPT:\n{text[:24000]}\n\nOUTPUT:"
    converted, provider_used, model_used = await _invoke_llm(prompt, settings, json_mode=False)
    lines = converted.splitlines()
    if lines and lines[0].lower().startswith(("here is", "here's", "output:", "converted transcript")):
        converted = "\n".join(lines[1:]).lstrip()
    return converted, provider_used, model_used


async def translate_transcript(
    text: str,
    target_language: str,
    settings: Settings,
) -> tuple[str, str, str]:
    """Translate transcript between Urdu and English while preserving timestamps and speaker labels."""
    if target_language == "en":
        instruction = (
            "TASK: Accurate translation into natural English.\n"
            "STRICT RULES:\n"
            "1. Translate all Urdu and code-switched Urdu-English lines accurately into clear English.\n"
            "2. Preserve existing timestamps like [00:12.40] and speaker labels unchanged.\n"
            "3. Never invent or omit facts. Output ONLY the translated transcript lines with no preamble."
        )
    else:
        instruction = (
            "TASK: Accurate translation into natural Urdu (Nastaliq/Arabic script).\n"
            "STRICT RULES:\n"
            "1. Translate English sentences into natural Urdu script while keeping essential technical acronyms/terms clear.\n"
            "2. Preserve existing timestamps like [00:12.40] and speaker labels unchanged.\n"
            "3. Never invent or omit facts. Output ONLY the translated transcript lines with no preamble."
        )

    prompt = f"{instruction}\n\nINPUT TRANSCRIPT:\n{text[:24000]}\n\nOUTPUT:"
    translated, provider_used, model_used = await _invoke_llm(prompt, settings, json_mode=False)
    lines = translated.splitlines()
    if lines and lines[0].lower().startswith(("here is", "here's", "output:", "translated transcript")):
        translated = "\n".join(lines[1:]).lstrip()
    return translated, provider_used, model_used
