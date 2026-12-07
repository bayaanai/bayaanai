# BayaanAI — Public GitHub, Card-Free Cloud Hosting & Architecture Guide

## 1. Important Architecture Clarification (GitHub Pages)
- **GitHub Pages** (`https://<username>.github.io/<repo>/`) is **static-only** hosting (HTML, CSS, JS).
- **GitHub Pages CANNOT run Python FastAPI, SQLite/PostgreSQL, FFmpeg, `faster-whisper`, or Ollama.**
- Therefore, public deployment uses a split architecture (all HTTPS):
  1. **Frontend (Static SPA)**: GitHub Pages via [.github/workflows/deploy-pages.yml](../../.github/workflows/deploy-pages.yml) with repository variable `VITE_API_BASE` pointing to your HTTPS backend URL.
  2. **Backend (FastAPI + FFmpeg)**: Containerized via [backend/Dockerfile](../../backend/Dockerfile) on a card-free PaaS (**Render Free Web Service**, **Koyeb Free**, or **Hugging Face Spaces Docker**).
  3. **Database**: Managed **Neon Free PostgreSQL** or **Supabase Free PostgreSQL**.
  4. **Cloud AI (No Local GPU Needed)**: **Groq Free Tier** (`whisper-large-v3-turbo` STT + Llama/LLM summarization) or **Google AI Studio Gemini Free Tier**.

---

## 2. Strictly Card-Free Hosting & AI Stack (\$0/Month, No Payment Card)

| Layer | Recommended Card-Free Option | Verified Limits & Behavior | Honest Caveats |
| :--- | :--- | :--- | :--- |
| **Frontend** | **GitHub Pages** | Free HTTPS static hosting + CI/CD via Actions | Public repo required on free GitHub plan; frontend bundle contains **zero** secrets. |
| **Backend API** | **Render Free Web Service** (or **Koyeb Free** / **HF Spaces Docker**) | **\$0/mo, no credit card** for standard free web service (`512 MB RAM` on Render, `512 MB` Nano on Koyeb, `16 GB RAM` shared CPU on HF Docker Space) | **1. Sleep / Cold Starts:** Render sleeps after 15 min idle (30–50s wake delay).<br>**2. Ephemeral Upload Disk:** Local `uploads/` files reset on sleep/redeploy (metadata & transcripts stay safe in Postgres).<br>**3. RAM Limit (512 MB):** Do NOT load local `faster-whisper` or Ollama inside 512 MB containers—use Groq / Gemini free-tier APIs instead (`STT_PROVIDER=groq_whisper`, `LLM_PROVIDER=groq` or `gemini`). |
| **PostgreSQL** | **Neon Free Tier** (or **Supabase Free**) | **\$0/mo, no card**, ~`0.5 GB` Postgres storage, TLS required | Neon auto-suspends compute after ~5 min idle (~1–2s wake query); Supabase pauses free projects after 7 days zero traffic. Avoid Render Free Postgres because Render expires free Postgres databases after 30 days. |
| **AI Speech-to-Text** | **Groq Free Tier (`whisper-large-v3-turbo`)** | **\$0/mo, no card** (~20 RPM, 2,000 RPD, ~2 hrs audio/hr, 8 hrs/day, **25 MB max file upload**) | Rate limits return `HTTP 429`; files > 25 MB require smaller audio bitrate (`mp3`/`m4a` recommended) or local/VPS Whisper. |
| **AI Summarizer / Translation** | **Groq Free Tier** + **Google AI Studio Gemini Free Tier** | **\$0/mo, no card** | Strict per-minute / per-day RPM & token quotas (`HTTP 429` when exceeded). |

> **Why Oracle Cloud & AWS Free Tier are NOT in the Card-Free Stack:** Both Oracle Cloud Always Free (`A1.Flex` 24 GB ARM) and AWS Free Tier require credit/debit card verification at signup and are excluded whenever card-free-only hosting is required.

---

## 3. Pre-Push Public GitHub Safety Checklist
Before pushing this repository to public GitHub:
1. Confirm `.gitignore` excludes `.env`, `.env.*` (except `.env.example`), `*.db`, `*.sqlite*`, `backend/uploads/`, `backend/backups/`, `backend/.venv/`, `frontend/node_modules/`, `frontend/dist/`, and `*.pem`/`*.key`.
2. Run `git status` and inspect every file to ensure **no real passwords, JWT secrets, API keys, `bayaanai.db`, or uploaded audio/video files** are tracked.
3. Verify `backend/.env.example` holds placeholder text only (`replace_with_...`).
4. Set GitHub Pages Actions variable `VITE_API_BASE` cleanly after deploying the backend HTTPS URL, and set `CORS_ORIGINS` on the backend to include `https://<username>.github.io`.

---

## 4. Database Backup & Recovery Commands
BayaanAI includes [backend/scripts/backup_db.py](../../backend/scripts/backup_db.py):

```bash
# Local SQLite safe online backup (with automatic integrity_check)
cd backend
.\.venv\Scripts\python.exe scripts\backup_db.py --action backup

# Restore SQLite backup
.\.venv\Scripts\python.exe scripts\backup_db.py --action restore --input backups\bayaanai_YYYYMMDDTHHMMSSZ.db

# Managed PostgreSQL logical backup (requires pg_dump)
python scripts/backup_db.py --action backup
```

---

## 5. Local Hardware & Concurrency Reality (Laptop Deployment)
- Tested on Intel Core i5-5300U (2C/4T @ 2.30 GHz), 11.89 GB RAM, CPU-only, Windows:
  - `faster-whisper-large-v3-turbo`: ~0.81 GB RAM delta, ~9.1× slower than real time (~175s for 19s audio).
  - `ollama llama3.2:3b`: RAM peaks ~94–95%, ~2.7 tok/s (~107s–261s per job).
  - **Concurrency limit:** Run STT and LLM sequentially (automatic in BayaanAI via `unload_whisper_model()` + `OLLAMA_KEEP_ALIVE=30s`) with **1 Uvicorn worker** (`--workers 1`) and **1 concurrent AI job** on CPU-only laptops or small instances.
