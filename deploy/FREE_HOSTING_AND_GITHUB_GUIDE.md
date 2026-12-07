# BayaanAI — Card-Free Public Cloud Architecture (Cloudflare Pages + Functions + Neon + Supabase + Groq/Gemini)

> **Policy Verified:** Every service in this **Path 1 Architecture** runs at **$0/month**, requires **zero payment card**, avoids automatic billing, and **explicitly permits commercial/public SaaS usage** within published free-tier limits.

---

## 1. Architecture Overview

- **Frontend (Static React + Vite SPA):** **Cloudflare Pages Free** (`root directory: frontend`, `npm run build`, `dist`, `VITE_BASE_PATH=/`, SPA fallback via `frontend/public/_redirects`).
- **Cloud API (Edge Serverless):** **Cloudflare Pages Functions** ([frontend/functions/api/[[path]].ts](../../frontend/functions/api/[[path]].ts) + [frontend/server/app.ts](../../frontend/server/app.ts) using Hono on same-origin `/api/*`).
- **PostgreSQL Database:** **Neon Free Tier (`neondb`)** via `@neondatabase/serverless` HTTPS SQL driver ([frontend/server/db.ts](../../frontend/server/db.ts)), including persistent `rate_limits` table ([9c1b28a0f4d1_add_rate_limits.py](../../backend/alembic/versions/9c1b28a0f4d1_add_rate_limits.py)).
- **Private Persistent Media Storage:** **Supabase Free Storage (`bayaanai-media` private bucket)** via direct browser signed upload (`upload-init` → `PUT` to Supabase → `upload-complete`) and authenticated backend HTTP `Range` (`206`) proxy streaming ([frontend/server/storage.ts](../../frontend/server/storage.ts)).
- **Cloud AI Inference (Zero Visitor API Keys):**
  - **Speech-to-Text:** **Groq Free Tier** (`whisper-large-v3-turbo`, direct `<= 25 MB` audio/video).
  - **Summaries, Roman Urdu & Translation:** **Groq LLM** (`openai/gpt-oss-120b` / `llama-3.3-70b-versatile`) with automatic **Gemini Free Tier** (`gemini-3.8-flash` / `gemini-3.5-flash-lite` via `x-goog-api-key` header) fallback.
- **Document Exports:** `TXT`, `SRT`, `VTT` generated server-side; `PDF` (Canvas HarfBuzz Urdu RTL + English + `jsPDF`) and `DOCX` (`docx` library) generated cleanly inside the user's browser ([frontend/src/utils/clientExporters.js](../../frontend/src/utils/clientExporters.js)) and logged in Neon `export_history`.
- **Local Python FastAPI (`backend/`):** Fully preserved for offline laptop workflows with `faster-whisper` and local Ollama (`llama3.2:3b`).

---

## 2. Verified Free-Tier Quotas & Limitations (Dec 2026)

| Service | Verified Free Quotas | Card Required | Key Limitations / Caveats |
| :--- | :--- | :--- | :--- |
| **Cloudflare Pages & Pages Functions** | Unlimited static bandwidth; `500` builds/mo; `100,000` API req/day; **`10 ms` CPU time/invocation** (`fetch()` wait doesn't count); `128 MB` RAM; `50` subrequests/req | **No** | No OS `ffmpeg`/`ffprobe` binaries; WebCrypto PBKDF2 capped at `100,000` iterations. BayaanAI delegates full cost-12 bcrypt (`$2a$/$2b$/$2y$`) to Neon `pgcrypto` (`< 1 ms` Worker CPU, preserving existing Python user hashes without lockout). |
| **Neon Free Postgres (`neondb`)** | `1 GB` storage/project; `100 CU-hours/mo` | **No** | Auto-suspends compute after `5 min` idle (`~100–500 ms` auto-wake). |
| **Supabase Free Storage (`bayaanai-media`)** | `1 GB` private object storage; `50 MB` max file | **No** | **Pauses entire project after `7 days` of zero activity** (data preserved; manual resume). |
| **Groq Free Tier** | Whisper: `20 RPM`, `2,000 RPD`, `7,200` audio sec/hr (~2 hrs/hr), `28,800` sec/day (~8 hrs/day), **`25 MB` max upload**; `openai/gpt-oss-120b`: `30 RPM`, `1,000 RPD`, `8,000 TPM`, `200,000 TPD` | **No** | Files `> 25 MB` cannot be transcribed on serverless cloud without FFmpeg compression. Returns `HTTP 429` on exhaustion. |
| **Google AI Studio (Gemini)** | Dynamic per-project RPM/TPM/RPD (`gemini-3.8-flash`, `gemini-3.5-flash-lite`) | **No** | Prompts/outputs on free tier may be reviewed/used by Google to improve models. |

---

## 3. Cloudflare Pages Setup Steps (Dashboard)

1. Open **Cloudflare Dashboard** (`https://dash.cloudflare.com`) → **Workers & Pages** → **Create** → **Pages** → **Connect to Git** → select **`bayaanai/bayaanai`** (`main`).
2. **Build Settings:**
   - **Root directory:** `frontend`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. **Environment Variables (Encrypt secrets cleanly as Secrets in Cloudflare Settings → Variables and Secrets):**
   - `DATABASE_URL` — Neon pooled connection string (`neondb`)
   - `SUPABASE_URL` — Supabase Project URL
   - `SUPABASE_SECRET_KEY` — Supabase Secret API Key (`sb_secret_...`)
   - `SUPABASE_STORAGE_BUCKET` = `bayaanai-media`
   - `STORAGE_PROVIDER` = `supabase`
   - `JWT_SECRET_KEY` — Strong random string (`>= 32` characters)
   - `GROQ_API_KEY` — Groq Console API key (`gsk_...`)
   - `GEMINI_API_KEY` — Google AI Studio API key (`AIza...`)
   - `FRONTEND_ORIGIN` — `https://<your-project>.pages.dev`
   - `ENVIRONMENT` = `production`
   - *(Keep `VITE_API_BASE` unset / empty so frontend calls same-origin `/api/*` directly.)*
4. **Automated Neon Migration (Zero Manual SQL Needed):**
   - `npm run build` automatically executes [migrate-neon.mjs](../../frontend/scripts/migrate-neon.mjs) (`--optional`) whenever `DATABASE_URL` is configured in Cloudflare Pages build variables, and Cloudflare Pages Functions also runs idempotent `ensureNeonSchema` (`pgcrypto` + all 11 tables) on cold start.
   - An optional GitHub Actions workflow ([neon-migrate.yml](../../.github/workflows/neon-migrate.yml)) is also provided (`workflow_dispatch` with repository secret `DATABASE_URL`).
