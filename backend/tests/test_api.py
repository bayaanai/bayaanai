"""End-to-end API tests for BayaanAI backend."""

from __future__ import annotations

import io
import os
import sys
import wave
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

# Use an isolated temporary database & upload folder for tests
TEST_DB = BACKEND_DIR / "test_bayaanai.db"
TEST_UPLOADS = BACKEND_DIR / "test_uploads"
os.environ["DATABASE_URL"] = f"sqlite:///{TEST_DB.as_posix()}"
os.environ["UPLOAD_DIR"] = str(TEST_UPLOADS)
os.environ["JWT_SECRET_KEY"] = "test-secret-key-for-pytest-only-32chars"

from app.database import Base, engine  # noqa: E402
from main import app  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def setup_test_env():
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
    TEST_UPLOADS.mkdir(parents=True, exist_ok=True)
    yield
    engine.dispose()
    if TEST_DB.exists():
        TEST_DB.unlink()
    if TEST_UPLOADS.exists():
        for f in TEST_UPLOADS.iterdir():
            f.unlink(missing_ok=True)
        TEST_UPLOADS.rmdir()


def _make_wav_bytes(seconds: float = 0.5, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * int(seconds * sample_rate))
    return buf.getvalue()


def test_health_and_system_status():
    with TestClient(app) as client:
        r = client.get("/api/health")
        assert r.status_code == 200
        assert r.json()["status"] == "ok"

        langs = client.get("/api/languages")
        assert langs.status_code == 200
        codes = {x["code"] for x in langs.json()["languages"]}
        assert {"auto", "ur", "en", "roman-ur", "hi", "hinglish", "pa", "bn", "ta"}.issubset(codes)

        status = client.get("/api/system/status")
        assert status.status_code == 200
        assert "stt" in status.json()
        assert "llm" in status.json()


def test_support_ticket():
    with TestClient(app) as client:
        r = client.post(
            "/api/support",
            json={
                "name": "Test User",
                "email": "test@example.com",
                "subject": "Audio test",
                "category": "technical",
                "message": "Checking support endpoint persistence.",
            },
        )
        assert r.status_code == 201
        assert "ticket_id" in r.json()


def test_auth_isolation_upload_edit_exports_and_delete():
    with TestClient(app) as client:
        # 1. Signup User A
        u1 = client.post(
            "/api/auth/signup",
            json={
                "full_name": "Ayesha Khan",
                "email": "ayesha@example.com",
                "password": "Password123!",
            },
        )
        assert u1.status_code == 201
        token_a = u1.json()["access_token"]
        headers_a = {"Authorization": f"Bearer {token_a}"}

        # 2. Signup User B
        u2 = client.post(
            "/api/auth/signup",
            json={
                "full_name": "Bilal Ahmed",
                "email": "bilal@example.com",
                "password": "Password123!",
            },
        )
        assert u2.status_code == 201
        headers_b = {"Authorization": f"Bearer {u2.json()['access_token']}"}

        # 3. Upload valid WAV under User A
        wav_bytes = _make_wav_bytes()
        up = client.post(
            "/api/projects/upload",
            headers=headers_a,
            files={"file": ("lecture_urdu_en.wav", wav_bytes, "audio/wav")},
            data={"title": "Distributed Systems Lecture", "source_type": "lecture", "language": "auto"},
        )
        assert up.status_code == 200
        pid = up.json()["id"]

        # 4. Reject invalid extension
        bad_up = client.post(
            "/api/projects/upload",
            headers=headers_a,
            files={"file": ("malware.exe", b"MZ", "application/octet-stream")},
        )
        assert bad_up.status_code == 400

        # 5. Verify User B cannot access User A's project
        forbidden = client.get(f"/api/projects/{pid}", headers=headers_b)
        assert forbidden.status_code == 404

        # 6. Verify HTTP Range media streaming works
        media_full = client.get(f"/api/projects/{pid}/media", headers=headers_a)
        assert media_full.status_code == 200
        media_range = client.get(
            f"/api/projects/{pid}/media",
            headers={**headers_a, "Range": "bytes=0-99"},
        )
        assert media_range.status_code == 206
        assert len(media_range.content) == 100

        # 7. Save bilingual Urdu-English transcript + segments
        save_res = client.patch(
            f"/api/projects/{pid}/transcript",
            headers=headers_a,
            json={
                "transcript": "[00:00.00] Lecturer: آج کے lecture میں ہم consensus algorithms discuss کریں گے۔",
                "segments": [
                    {
                        "segment_index": 0,
                        "start_time": 0.0,
                        "end_time": 4.2,
                        "speaker": "Lecturer",
                        "language_label": "ur-en",
                        "text": "آج کے lecture میں ہم consensus algorithms discuss کریں گے۔",
                        "words": [],
                    }
                ],
            },
        )
        assert save_res.status_code == 200
        assert save_res.json()["saved"] is True

        # 8. Add & toggle action item
        act = client.post(
            f"/api/projects/{pid}/action-items",
            headers=headers_a,
            json={"title": "Review Raft paper", "owner": "Ayesha", "priority": "high"},
        )
        assert act.status_code == 200
        act_id = act.json()["id"]
        tog = client.patch(
            f"/api/projects/{pid}/action-items/{act_id}",
            headers=headers_a,
            json={"completed": True},
        )
        assert tog.status_code == 200
        assert tog.json()["completed"] is True

        # 9. Verify all 5 export formats (TXT, PDF, DOCX, SRT, VTT)
        for fmt in ("txt", "pdf", "docx", "srt", "vtt"):
            exp = client.get(f"/api/projects/{pid}/export.{fmt}", headers=headers_a)
            assert exp.status_code == 200, f"Export {fmt} failed"
            assert len(exp.content) > 10

        # 10. Dashboard stats reflect real DB rows
        stats = client.get("/api/dashboard/stats", headers=headers_a)
        assert stats.status_code == 200
        assert stats.json()["total_recordings"] == 1
        assert stats.json()["total_exports"] == 5

        # 10b. Restore original transcript preserves initial text
        edit2 = client.patch(
            f"/api/projects/{pid}/transcript",
            headers=headers_a,
            json={"transcript": "Temporary overwrite"},
        )
        assert edit2.status_code == 200
        restored = client.post(f"/api/projects/{pid}/transcript/restore", headers=headers_a)
        assert restored.status_code == 200
        assert "consensus algorithms" in restored.json()["transcript"]

        # 10c. Honest 503 when no LLM provider is configured/running (never fakes AI output)
        orig_gemini = os.environ.get("GEMINI_API_KEY", "")
        orig_openai = os.environ.get("OPENAI_API_KEY", "")
        from app.config import get_settings
        get_settings.cache_clear()
        os.environ["GEMINI_API_KEY"] = ""
        os.environ["OPENAI_API_KEY"] = ""
        os.environ["OLLAMA_URL"] = "http://127.0.0.1:59999/api/generate"
        get_settings.cache_clear()
        sum_fail = client.post(
            f"/api/projects/{pid}/summarize",
            headers=headers_a,
            json={"language": "English", "style": "Short"},
        )
        assert sum_fail.status_code == 503
        os.environ["GEMINI_API_KEY"] = orig_gemini
        os.environ["OPENAI_API_KEY"] = orig_openai
        get_settings.cache_clear()

        # 10d. Profile update & password change
        prof = client.patch(
            "/api/auth/profile",
            headers=headers_a,
            json={
                "full_name": "Ayesha K.",
                "default_transcription_language": "ur",
                "default_summary_language": "Roman Urdu",
            },
        )
        assert prof.status_code == 200
        assert prof.json()["default_summary_language"] == "Roman Urdu"

        pw = client.post(
            "/api/auth/change-password",
            headers=headers_a,
            json={"current_password": "Password123!", "new_password": "NewPassword456!"},
        )
        assert pw.status_code == 200

        # 11. Delete project and verify cleanup
        del_res = client.delete(f"/api/projects/{pid}", headers=headers_a)
        assert del_res.status_code == 200
        assert client.get(f"/api/projects/{pid}", headers=headers_a).status_code == 404


def test_phase_a_security_media_tokens_upload_validation_and_rate_limits():
    from app.config import Settings, get_settings
    from app.rate_limit import reset_rate_limits

    reset_rate_limits()

    # 1. Production secret enforcement
    orig_env = os.environ.get("ENVIRONMENT", "")
    orig_jwt = os.environ.get("JWT_SECRET_KEY", "")
    try:
        os.environ["ENVIRONMENT"] = "production"
        os.environ["JWT_SECRET_KEY"] = "bayaanai-local-dev-secret-change-before-production"
        with pytest.raises(RuntimeError):
            Settings().validate_runtime_security()

        os.environ["JWT_SECRET_KEY"] = "short-secret"
        with pytest.raises(RuntimeError):
            Settings().validate_runtime_security()

        os.environ["JWT_SECRET_KEY"] = "a-very-strong-random-production-secret-key-32plus-chars"
        Settings().validate_runtime_security()
    finally:
        os.environ["ENVIRONMENT"] = orig_env
        os.environ["JWT_SECRET_KEY"] = orig_jwt
        get_settings.cache_clear()

    with TestClient(app) as client:
        u1 = client.post(
            "/api/auth/signup",
            json={
                "full_name": "Sec Tester",
                "email": "sec.tester@example.com",
                "password": "Password123!",
            },
        )
        assert u1.status_code == 201
        session_jwt = u1.json()["access_token"]
        headers = {"Authorization": f"Bearer {session_jwt}"}

        # 2. Reject session JWT passed via ?token= query param on API endpoints
        assert client.get(f"/api/auth/me?token={session_jwt}").status_code == 401
        assert client.get(f"/api/projects?token={session_jwt}").status_code == 401

        # 3. Reject disguised non-media file renamed to .mp3
        disguised_html = client.post(
            "/api/projects/upload",
            headers=headers,
            files={"file": ("fake_audio.mp3", b"<!doctype html><html><body>hi</body></html>", "audio/mpeg")},
        )
        assert disguised_html.status_code == 400

        disguised_exe = client.post(
            "/api/projects/upload",
            headers=headers,
            files={"file": ("fake_audio2.mp3", b"MZ\x90\x00\x03\x00\x00\x00", "audio/mpeg")},
        )
        assert disguised_exe.status_code == 400

        # 4. Upload two valid WAVs and verify project-scoped media_token isolation
        wav_bytes = _make_wav_bytes()
        up1 = client.post(
            "/api/projects/upload",
            headers=headers,
            files={"file": ("one.wav", wav_bytes, "audio/wav")},
        )
        up2 = client.post(
            "/api/projects/upload",
            headers=headers,
            files={"file": ("two.wav", wav_bytes, "audio/wav")},
        )
        assert up1.status_code == 200 and up2.status_code == 200
        pid1 = up1.json()["id"]
        pid2 = up2.json()["id"]

        detail1 = client.get(f"/api/projects/{pid1}", headers=headers).json()
        media_tok1 = detail1["media_token"]
        assert media_tok1

        # Scoped media_token works on its own /media
        assert client.get(f"/api/projects/{pid1}/media?media_token={media_tok1}").status_code == 200
        # Scoped media_token is rejected on another project's /media
        assert client.get(f"/api/projects/{pid2}/media?media_token={media_tok1}").status_code == 401
        # Scoped media_token is rejected as Bearer token on regular API routes
        assert client.get("/api/auth/me", headers={"Authorization": f"Bearer {media_tok1}"}).status_code == 401

        # 5. Async transcription fails fast with honest 503 when STT engine is not configured
        orig_stt = os.environ.get("STT_PROVIDER", "")
        orig_openai = os.environ.get("OPENAI_API_KEY", "")
        try:
            os.environ["STT_PROVIDER"] = "openai_whisper"
            os.environ["OPENAI_API_KEY"] = ""
            get_settings.cache_clear()
            tr_fail = client.post(
                f"/api/projects/{pid1}/transcribe?async_job=true",
                headers=headers,
            )
            assert tr_fail.status_code == 503
        finally:
            os.environ["STT_PROVIDER"] = orig_stt
            os.environ["OPENAI_API_KEY"] = orig_openai
            get_settings.cache_clear()

        # 6. Sliding-window rate limiting on login & support
        reset_rate_limits()
        orig_rl_auth = os.environ.get("RATE_LIMIT_AUTH_PER_MIN", "")
        orig_rl_sup = os.environ.get("RATE_LIMIT_SUPPORT_PER_MIN", "")
        try:
            os.environ["RATE_LIMIT_AUTH_PER_MIN"] = "2"
            os.environ["RATE_LIMIT_SUPPORT_PER_MIN"] = "2"
            get_settings.cache_clear()

            for _ in range(2):
                r = client.post("/api/auth/login", json={"email": "sec.tester@example.com", "password": "wrong"})
                assert r.status_code == 401
            blocked_login = client.post(
                "/api/auth/login",
                json={"email": "sec.tester@example.com", "password": "wrong"},
            )
            assert blocked_login.status_code == 429
            assert "Retry-After" in blocked_login.headers

            for _ in range(2):
                sr = client.post(
                    "/api/support",
                    json={
                        "name": "Rate Test",
                        "email": "rate@example.com",
                        "subject": "Rate limit check",
                        "category": "general",
                        "message": "Testing sliding window rate limit on support.",
                    },
                )
                assert sr.status_code == 201
            blocked_sup = client.post(
                "/api/support",
                json={
                    "name": "Rate Test",
                    "email": "rate@example.com",
                    "subject": "Rate limit check",
                    "category": "general",
                    "message": "Testing sliding window rate limit on support.",
                },
            )
            assert blocked_sup.status_code == 429
        finally:
            os.environ["RATE_LIMIT_AUTH_PER_MIN"] = orig_rl_auth
            os.environ["RATE_LIMIT_SUPPORT_PER_MIN"] = orig_rl_sup
            get_settings.cache_clear()
            reset_rate_limits()

        # Cleanup projects
        client.delete(f"/api/projects/{pid1}", headers=headers)
        client.delete(f"/api/projects/{pid2}", headers=headers)


def test_translation_groq_diagnostics_and_backup(monkeypatch, tmp_path):
    from app.config import get_settings
    from scripts.backup_db import backup_sqlite, restore_sqlite

    with TestClient(app) as client:
        # 1. System diagnostics includes Groq & production flags
        st = client.get("/api/system/status")
        assert st.status_code == 200
        body = st.json()
        assert "groq_whisper_configured" in body["stt"]
        assert "groq_configured" in body["llm"]

        # Signup test user & create project
        u = client.post(
            "/api/auth/signup",
            json={
                "full_name": "Translator Tester",
                "email": "translator.tester@example.com",
                "password": "Password123!",
            },
        )
        assert u.status_code == 201
        headers = {"Authorization": f"Bearer {u.json()['access_token']}"}
        up = client.post(
            "/api/projects/upload",
            headers=headers,
            files={"file": ("translate_sample.wav", _make_wav_bytes(), "audio/wav")},
            data={"title": "Translation Sample", "source_type": "lecture", "language": "auto"},
        )
        assert up.status_code == 200
        pid = up.json()["id"]

        # 2. Empty transcript returns honest 400
        empty_tr = client.post(
            f"/api/projects/{pid}/transcript/translate",
            headers=headers,
            json={"target_language": "en"},
        )
        assert empty_tr.status_code == 400

        # Save initial mixed Urdu-English multi-segment transcript for PDF regression check
        save_res = client.patch(
            f"/api/projects/{pid}/transcript",
            headers=headers,
            json={
                "transcript": "[00:00.00] Speaker 1: السلام علیکم, everyone.\n[00:08.00] Speaker 1: Decision: deploy HTTPS.",
                "segments": [
                    {
                        "segment_index": 0,
                        "start_time": 0.0,
                        "end_time": 8.0,
                        "speaker": "Speaker 1",
                        "language_label": "ur-en",
                        "text": "السلام علیکم, everyone. آج کا lecture distributed systems پر ہے۔",
                        "words": [],
                    },
                    {
                        "segment_index": 1,
                        "start_time": 8.0,
                        "end_time": 12.0,
                        "speaker": "Speaker 1",
                        "language_label": "en",
                        "text": "Decision: deploy PostgreSQL with Nginx HTTPS.",
                        "words": [],
                    },
                ],
            },
        )
        assert save_res.status_code == 200

        # Multi-segment mixed Urdu-English PDF export must never fail with FPDFException
        pdf_resp = client.get(f"/api/projects/{pid}/export.pdf", headers=headers)
        assert pdf_resp.status_code == 200
        assert pdf_resp.content.startswith(b"%PDF")

        # 3. Groq STT without GROQ_API_KEY fails honestly with 503
        orig_stt = os.environ.get("STT_PROVIDER", "")
        orig_groq = os.environ.get("GROQ_API_KEY", "")
        orig_llm = os.environ.get("LLM_PROVIDER", "")
        try:
            os.environ["STT_PROVIDER"] = "groq_whisper"
            os.environ["GROQ_API_KEY"] = ""
            os.environ["LLM_PROVIDER"] = "groq"
            get_settings.cache_clear()

            stt_fail = client.post(f"/api/projects/{pid}/transcribe?async_job=true", headers=headers)
            assert stt_fail.status_code == 503

            llm_fail = client.post(
                f"/api/projects/{pid}/transcript/translate",
                headers=headers,
                json={"target_language": "en"},
            )
            assert llm_fail.status_code == 503
            assert "GROQ_API_KEY" in llm_fail.json()["detail"]
        finally:
            os.environ["STT_PROVIDER"] = orig_stt
            os.environ["GROQ_API_KEY"] = orig_groq
            os.environ["LLM_PROVIDER"] = orig_llm
            get_settings.cache_clear()

        # 4. Translation endpoint preserves original_text and updates edited_text
        async def _fake_translate(text: str, target_language: str, _settings):
            return "[00:00.00] Speaker: Today's lecture is on distributed systems.", "groq", "llama-3.3-70b-versatile"

        monkeypatch.setattr("app.routers.studio_router.translate_transcript", _fake_translate)
        tr_ok = client.post(
            f"/api/projects/{pid}/transcript/translate",
            headers=headers,
            json={"target_language": "en"},
        )
        assert tr_ok.status_code == 200
        assert tr_ok.json()["target_language"] == "en"
        assert tr_ok.json()["provider_used"] == "groq"

        detail = client.get(f"/api/projects/{pid}", headers=headers)
        assert detail.status_code == 200
        assert "Today's lecture" in detail.json()["transcript"]

        restored = client.post(f"/api/projects/{pid}/transcript/restore", headers=headers)
        assert restored.status_code == 200
        assert "السلام علیکم, everyone." in restored.json()["transcript"]

        # 5. Online SQLite backup & restore roundtrip verification
        backup_file = tmp_path / "bayaanai_backup.db"
        created = backup_sqlite(TEST_DB, backup_file)
        assert created.exists() and created.stat().st_size > 0
        restored_copy = tmp_path / "restored.db"
        restore_sqlite(created, restored_copy)
        assert restored_copy.exists() and restored_copy.stat().st_size > 0

        client.delete(f"/api/projects/{pid}", headers=headers)


def test_cors_origin_normalization_and_startup_migrations():
    from app.config import get_settings
    from scripts.migrate_db import run_startup_migrations

    orig_fo = os.environ.get("FRONTEND_ORIGIN", "")
    try:
        os.environ["FRONTEND_ORIGIN"] = "https://bayaanai.github.io/bayaanai/, http://localhost:5173/"
        get_settings.cache_clear()
        s = get_settings()
        assert s.cors_origins == ["https://bayaanai.github.io", "http://localhost:5173"]
    finally:
        os.environ["FRONTEND_ORIGIN"] = orig_fo
        get_settings.cache_clear()

    # Running startup migrations on isolated SQLite test DB must succeed idempotently
    res = run_startup_migrations()
    assert res in {"stamped_head", "upgraded_head"}

    # Cloudflare PBKDF2-SHA256 hashes must verify cleanly in local Python backend too
    import base64, hashlib
    from app.auth import verify_password
    salt = b"1234567890abcdef"
    dk = hashlib.pbkdf2_hmac("sha256", b"CloudPass123!", salt, 100_000, dklen=32)
    cf_hash = (
        "pbkdf2_sha256$100000$"
        + base64.urlsafe_b64encode(salt).decode().rstrip("=")
        + "$"
        + base64.urlsafe_b64encode(dk).decode().rstrip("=")
    )
    assert verify_password("CloudPass123!", cf_hash) is True
    assert verify_password("WrongPass", cf_hash) is False


def test_gemini_uses_header_key_and_handles_retired_model_fallback(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from app.services import summarization as sum_svc

    seen_requests = []

    class _FakeGeminiResp:
        def __init__(self, status_code, payload=None):
            self.status_code = status_code
            self._payload = payload or {}

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

        def json(self):
            return self._payload

    class _FakeGeminiClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def post(self, url, headers=None, json=None):
            seen_requests.append((url, dict(headers or {})))
            if "gemini-2.5-flash" in url:
                return _FakeGeminiResp(404)
            return _FakeGeminiResp(
                200,
                {"candidates": [{"content": {"parts": [{"text": "Summarized safely."}]}}]},
            )

    monkeypatch.setattr(sum_svc.httpx, "AsyncClient", _FakeGeminiClient)
    cfg = SimpleNamespace(gemini_api_key="dummy-gemini-key", gemini_model="gemini-2.5-flash")
    txt, used_model = asyncio.run(sum_svc._call_gemini("Test prompt", cfg))
    assert txt == "Summarized safely."
    assert used_model == "gemini-3.8-flash"
    for url, hdrs in seen_requests:
        assert "key=" not in url
        assert hdrs["x-goog-api-key"] == "dummy-gemini-key"


def test_supabase_persistent_storage_flow_and_url_normalization(monkeypatch, tmp_path):
    from app.config import _resolve_database_url, get_settings
    from app.services import storage as storage_svc
    import asyncio
    from types import SimpleNamespace

    # 1. Neon / Heroku postgres:// URLs normalize to postgresql+psycopg:// cleanly
    orig_db_url = os.environ.get("DATABASE_URL", "")
    try:
        os.environ["DATABASE_URL"] = "postgres://user:pass@ep-demo.neon.tech/neondb?sslmode=require"
        assert _resolve_database_url().startswith("postgresql+psycopg://user:pass@ep-demo.neon.tech")
        os.environ["DATABASE_URL"] = "postgresql://user:pass@ep-demo.neon.tech/neondb"
        assert _resolve_database_url().startswith("postgresql+psycopg://user:pass@ep-demo.neon.tech")
    finally:
        os.environ["DATABASE_URL"] = orig_db_url

    # 1b. Auth header compatibility: sb_secret_ avoids Authorization Bearer JWT errors; legacy eyJ keeps Bearer
    sb_settings = SimpleNamespace(supabase_secret_key="sb_secret_dummy_test_value_123")
    sb_hdrs = storage_svc._auth_headers(sb_settings)
    assert sb_hdrs["apikey"] == "sb_secret_dummy_test_value_123"
    assert "Authorization" not in sb_hdrs
    assert sb_hdrs["User-Agent"].startswith("BayaanAI-Backend")

    legacy_settings = SimpleNamespace(supabase_secret_key="eyJ_legacy_jwt_test_value")
    leg_hdrs = storage_svc._auth_headers(legacy_settings)
    assert leg_hdrs["apikey"] == "eyJ_legacy_jwt_test_value"
    assert leg_hdrs["Authorization"] == "Bearer eyJ_legacy_jwt_test_value"

    # 1c. Verify direct storage.py upload/download/Range-proxy/delete private REST calls (mocked httpx)
    recorded_calls = []

    class _FakeResp:
        def __init__(self, status_code=200, content=b"RIFF_AUDIO_BYTES", headers=None):
            self.status_code = status_code
            self._content = content
            self.headers = headers or {"content-type": "audio/wav", "content-length": str(len(content))}
            self.text = "ok"

        def raise_for_status(self):
            if self.status_code >= 400:
                raise RuntimeError(f"HTTP {self.status_code}")

        async def aiter_bytes(self, chunk_size=65536):
            yield self._content

        async def aclose(self):
            pass

    class _FakeStreamCtx:
        def __init__(self, resp):
            self.resp = resp

        async def __aenter__(self):
            return self.resp

        async def __aexit__(self, *_):
            return False

    class _FakeAsyncClient:
        def __init__(self, timeout=None):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return False

        async def aclose(self):
            pass

        async def post(self, url, headers=None, content=None):
            recorded_calls.append(("POST", url, dict(headers or {}), len(content or b"")))
            return _FakeResp(200)

        def stream(self, method, url, headers=None):
            recorded_calls.append((method, url, dict(headers or {}), None))
            return _FakeStreamCtx(_FakeResp(200, b"DOWNLOADED_WAV_DATA"))

        def build_request(self, method, url, headers=None):
            return (method, url, dict(headers or {}))

        async def send(self, req, stream=False):
            method, url, hdrs = req
            recorded_calls.append((f"SEND_{method}", url, hdrs, None))
            return _FakeResp(
                206,
                b"RANGE",
                {"content-type": "audio/wav", "content-length": "5", "content-range": "bytes 0-4/16"},
            )

        async def request(self, method, url, headers=None, json=None):
            recorded_calls.append((method, url, dict(headers or {}), json))
            return _FakeResp(200)

    monkeypatch.setattr(storage_svc.httpx, "AsyncClient", _FakeAsyncClient)
    mock_cfg = SimpleNamespace(
        supabase_url="https://demo-proj.supabase.co",
        supabase_secret_key="sb_secret_mock_unit_only",
        supabase_storage_bucket="bayaanai-media",
    )
    sample_wav = tmp_path / "unit.wav"
    sample_wav.write_bytes(_make_wav_bytes())

    async def _run_storage_ops():
        uri = await storage_svc.upload_to_supabase(sample_wav, "u1/test.wav", "audio/wav", mock_cfg)
        assert uri == "supabase://bayaanai-media/u1/test.wav"
        dl_path, should_del = await storage_svc.download_to_temp_file(uri, tmp_path, ".wav", mock_cfg)
        assert should_del is True and dl_path.read_bytes() == b"DOWNLOADED_WAV_DATA"
        fake_req = SimpleNamespace(headers={"range": "bytes=0-4"})
        stream_resp = await storage_svc.proxy_supabase_range_response(fake_req, uri, "audio/wav", mock_cfg)
        assert stream_resp.status_code == 206
        assert stream_resp.headers["Content-Range"] == "bytes 0-4/16"
        chunks = [c async for c in stream_resp.body_iterator]
        assert b"".join(chunks) == b"RANGE"
        await storage_svc.delete_stored_media(uri, mock_cfg)

    asyncio.run(_run_storage_ops())
    assert recorded_calls[0][1] == "https://demo-proj.supabase.co/storage/v1/object/bayaanai-media/u1/test.wav"
    assert recorded_calls[1][1] == "https://demo-proj.supabase.co/storage/v1/object/bayaanai-media/u1/test.wav"
    assert recorded_calls[2][1] == "https://demo-proj.supabase.co/storage/v1/object/bayaanai-media/u1/test.wav"
    assert recorded_calls[2][2]["Range"] == "bytes=0-4"
    assert recorded_calls[3][0] == "DELETE"
    assert recorded_calls[3][3] == {"prefixes": ["u1/test.wav"]}
    for _, _, hdrs, _ in recorded_calls:
        assert "Authorization" not in hdrs
        assert hdrs["apikey"] == "sb_secret_mock_unit_only"

    # 2. Persistent Supabase Storage API route flow using SUPABASE_SECRET_KEY (sb_secret_...)
    async def _fake_upload(local_path, object_key, mime_type, settings):
        assert local_path.exists()
        assert object_key.endswith(".wav")
        return f"supabase://{settings.supabase_storage_bucket}/{object_key}"

    deleted_refs = []

    async def _fake_delete(storage_path, settings):
        deleted_refs.append(storage_path)

    from fastapi.responses import Response

    async def _fake_proxy(request, storage_path, fallback_mime, settings):
        assert storage_path.startswith("supabase://")
        return Response(content=b"RIFF_RANGE_DATA", status_code=206, media_type="audio/wav")

    monkeypatch.setattr("app.routers.projects_router.upload_to_supabase", _fake_upload)
    monkeypatch.setattr("app.routers.projects_router.delete_stored_media", _fake_delete)
    monkeypatch.setattr("app.routers.projects_router.proxy_supabase_range_response", _fake_proxy)
    monkeypatch.setattr("app.routers.auth_router.delete_stored_media", _fake_delete)

    orig_supa_url = os.environ.get("SUPABASE_URL", "")
    orig_supa_secret = os.environ.get("SUPABASE_SECRET_KEY", "")
    orig_supa_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    orig_sp = os.environ.get("STORAGE_PROVIDER", "")
    try:
        os.environ["SUPABASE_URL"] = "https://demo-proj.supabase.co"
        os.environ["SUPABASE_SECRET_KEY"] = "sb_secret_test_only_never_exposed"
        os.environ["SUPABASE_SERVICE_ROLE_KEY"] = ""
        os.environ["STORAGE_PROVIDER"] = "supabase"
        get_settings.cache_clear()

        with TestClient(app) as client:
            st = client.get("/api/system/status")
            assert st.status_code == 200
            assert st.json()["supabase_storage_configured"] is True
            assert st.json()["max_upload_mb"] <= 50
            assert "sb_secret_" not in st.text

            u = client.post(
                "/api/auth/signup",
                json={
                    "full_name": "Cloud Storage Tester",
                    "email": "cloud.storage@example.com",
                    "password": "Password123!",
                },
            )
            assert u.status_code == 201
            headers = {"Authorization": f"Bearer {u.json()['access_token']}"}

            up = client.post(
                "/api/projects/upload",
                headers=headers,
                files={"file": ("cloud_lecture.wav", _make_wav_bytes(), "audio/wav")},
                data={"title": "Persistent Storage Lecture"},
            )
            assert up.status_code == 200
            pid = up.json()["id"]

            # Local disk copy must be removed after uploading to Supabase Storage
            stored_local = [f for f in TEST_UPLOADS.iterdir() if pid in f.name]
            assert stored_local == []

            detail = client.get(f"/api/projects/{pid}", headers=headers).json()
            assert "sb_secret_" not in str(detail)
            media_tok = detail["media_token"]
            stream = client.get(f"/api/projects/{pid}/media?media_token={media_tok}")
            assert stream.status_code == 206
            assert stream.content == b"RIFF_RANGE_DATA"

            del_res = client.delete(f"/api/projects/{pid}", headers=headers)
            assert del_res.status_code == 200
            assert any(pid in x and x.startswith("supabase://") for x in deleted_refs)
    finally:
        os.environ["SUPABASE_URL"] = orig_supa_url
        os.environ["SUPABASE_SECRET_KEY"] = orig_supa_secret
        os.environ["SUPABASE_SERVICE_ROLE_KEY"] = orig_supa_key
        os.environ["STORAGE_PROVIDER"] = orig_sp
        get_settings.cache_clear()


def test_text_project_translation_native_urdu_and_metadata_patch(monkeypatch):
    async def _fake_translate(source_text, target_language, settings):
        if target_language == "en":
            return ("Today's session covers distributed architecture.", "groq", "openai/gpt-oss-120b")
        return ("آج کا اجلاس ڈسٹری بیوٹڈ فن تعمیر پر ہے۔", "groq", "openai/gpt-oss-120b")

    async def _fake_convert(source_text, target_script, settings):
        if target_script == "native_urdu":
            return ("آج کا اجلاس کامیاب رہا۔", "groq", "openai/gpt-oss-120b")
        return ("Aaj ka ijlas kamyab raha.", "groq", "openai/gpt-oss-120b")

    monkeypatch.setattr("app.routers.studio_router.translate_transcript", _fake_translate)
    monkeypatch.setattr("app.routers.studio_router.convert_transcript_script", _fake_convert)

    with TestClient(app) as client:
        u = client.post(
            "/api/auth/signup",
            json={
                "full_name": "Text Studio User",
                "email": "textstudio@example.com",
                "password": "Password123!",
            },
        )
        assert u.status_code == 201
        headers = {"Authorization": f"Bearer {u.json()['access_token']}"}

        created = client.post(
            "/api/projects/text",
            headers=headers,
            json={
                "title": "Quick Urdu Draft",
                "text": "آج کا اجلاس ڈسٹری بیوٹڈ فن تعمیر پر ہے۔",
                "source_type": "text",
                "language": "ur",
            },
        )
        assert created.status_code == 201
        proj = created.json()
        pid = proj["id"]
        assert proj["source_type"] == "text"
        assert proj["has_media"] is False
        assert proj["media_token"] is None

        renamed = client.patch(
            f"/api/projects/{pid}",
            headers=headers,
            json={"title": "Architecture Translation Notes", "source_type": "text"},
        )
        assert renamed.status_code == 200
        assert renamed.json()["title"] == "Architecture Translation Notes"

        tr_en = client.post(
            f"/api/projects/{pid}/transcript/translate",
            headers=headers,
            json={"target_language": "en"},
        )
        assert tr_en.status_code == 200
        assert "distributed architecture" in tr_en.json()["transcript"]

        detail = client.get(f"/api/projects/{pid}", headers=headers).json()
        assert detail["detected_language"] == "en"
        assert detail["transcript_detail"]["language"] == "en"

        conv_ur = client.post(
            f"/api/projects/{pid}/transcript/convert-script",
            headers=headers,
            json={"target_script": "native_urdu", "text": "Aaj ka ijlas kamyab raha."},
        )
        assert conv_ur.status_code == 200
        assert conv_ur.json()["script_mode"] == "native"

        listed = client.get("/api/projects?source_type=text", headers=headers).json()
        assert any(item["id"] == pid for item in listed)
