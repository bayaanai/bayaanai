# BayaanAI — Code-Switched Urdu-English Lecture & Meeting Summarizer

**Tagline:** *Every Word Has Meaning.*

BayaanAI is a full-stack AI SaaS web application built with **React + Vite** (strict black monochrome UI) and **Python FastAPI + SQLAlchemy** (SQLite local MVP with Alembic PostgreSQL migration readiness).

---

## Folder Structure

```text
BayaanAI_Master_Project/
├── backend/
│   ├── alembic/                  # Alembic migrations for SQLite & PostgreSQL
│   ├── app/
│   │   ├── routers/              # auth, projects, studio (transcribe/summarize/export), system
│   │   ├── services/             # media streaming, faster-whisper/OpenAI STT, LLM summarizer, exporters
│   │   ├── auth.py               # bcrypt + JWT auth dependencies
│   │   ├── config.py             # Environment settings loader
│   │   ├── database.py           # SQLAlchemy engine + session setup
│   │   ├── models.py             # Users, Projects, Files, Transcripts, Segments, Summaries, ActionItems, Exports
│   │   └── schemas.py            # Pydantic request/response schemas
│   ├── tests/                    # Automated pytest API test suite
│   ├── alembic.ini
│   ├── main.py                   # FastAPI entry point
│   ├── requirements.txt
│   └── .env.example
├── frontend/
│   ├── src/
│   │   ├── api/client.js         # API client, XHR upload progress, Blob exports
│   │   ├── components/           # Navbar, AppShell, Footer, WaveformPlayer, AnimatedWaveform, StatusBadge
│   │   ├── context/              # AuthContext, ToastContext
│   │   ├── pages/                # All 14 pages (Landing, Features, Languages, HowItWorks, Auth, Workspace)
│   │   ├── styles/theme.css      # Strict #000000 monochrome design system
│   │   ├── App.jsx
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
└── deploy/
    ├── nginx/bayaanai.conf
    ├── systemd/bayaanai-backend.service
    └── AWS_EC2_DEPLOYMENT.md
```

---

## Local Installation & Run Commands

### Prerequisites
- Python 3.10+
- Node.js 20+ (LTS)
- FFmpeg (`ffmpeg` and `ffprobe` on `PATH`)
- For AI summaries: local **Ollama** (`ollama pull llama3.2`) OR a **Gemini API Key** OR an **OpenAI API Key**

### 1. Backend Setup
```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload --host 0.0.0.0 --port 8000
```

### 2. Frontend Setup
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` directly to `http://127.0.0.1:8000`.

### 3. Production Frontend Build
```bash
cd frontend
npm run build
```

---

## AI Services & Card-Free Cloud Setup
Configure one or more providers in `backend/.env` (see [backend/.env.example](backend/.env.example)):
- **Local Speech-to-Text (`faster-whisper`)**: CPU/GPU local transcription (`ffmpeg` required). Uses `WHISPER_CPU_THREADS=4` by default on CPU laptops.
- **Card-Free Cloud Speech-to-Text (`groq_whisper`)**: Set `GROQ_API_KEY=...` and `STT_PROVIDER=groq_whisper` (free tier, no credit card, 25 MB upload limit per Groq request).
- **Local Summarization & Urdu↔English Translation (`ollama`)**: Run Ollama locally with `OLLAMA_MODEL=llama3.2:3b` and `OLLAMA_NUM_CTX=2048`.
- **Card-Free Cloud Summarization (`groq` / `gemini`)**: Set `GROQ_API_KEY=...` or `GEMINI_API_KEY=...` (free tier, no credit card).
- **OpenAI Whisper / GPT (Optional Paid Key)**: Set `OPENAI_API_KEY=...`.

Check live engine readiness anytime inside the app under **Account Settings → System & AI Engine Diagnostics** or via `GET /api/system/status`.

---

## Database Backups & Deployment Guides
- **Database Backup / Restore**: Run `python backend/scripts/backup_db.py --action backup` (uses online `sqlite3.Connection.backup()` + `PRAGMA integrity_check` or `pg_dump` for PostgreSQL).
- **Cloudflare Pages + Pages Functions (`Path 1` Card-Free Public Architecture)**: See [deploy/FREE_HOSTING_AND_GITHUB_GUIDE.md](deploy/FREE_HOSTING_AND_GITHUB_GUIDE.md), [frontend/functions/api/[[path]].ts](frontend/functions/api/[[path]].ts), and [frontend/wrangler.toml](frontend/wrangler.toml).
- **VPS / EC2 Self-Hosting**: See [deploy/AWS_EC2_DEPLOYMENT.md](deploy/AWS_EC2_DEPLOYMENT.md) for Ubuntu, PostgreSQL, Systemd, Nginx, and Certbot HTTPS setup.
