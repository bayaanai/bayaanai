# BayaanAI — Card-Free Public Cloud Deployment Research & Setup Guide

> **Constraint Verified:** Every platform in the **Recommended Stack** below requires **$0/month**, **zero credit/debit card**, and **zero automatic billing**, while allowing public visitors to transcribe, translate, summarize, play audio, and export without supplying their own API keys.

---

## 1. Service Research & Comparison (No-Credit-Card Verification)

### A. Frontend Static Hosting (`$0/mo`, HTTPS)
| Option | Payment Card Required | Key Limits | Verdict for BayaanAI |
| :--- | :--- | :--- | :--- |
| **GitHub Pages** | **No** (public repo) | 1 GB site limit, 100 GB/mo soft bandwidth, HTTPS included | **RECOMMENDED** — Already configured cleanly in [.github/workflows/deploy-pages.yml](../../.github/workflows/deploy-pages.yml). |
| **Cloudflare Pages** | **No** | Unlimited bandwidth for static sites, 500 builds/mo | Alternative fallback if custom root path without `/bayaanai/` is wanted. |

### B. FastAPI Backend + FFmpeg Container Host (`$0/mo`, HTTPS)
| Option | Payment Card Required | Compute / RAM / Bandwidth / Sleep | Verdict for BayaanAI |
| :--- | :--- | :--- | :--- |
| **Render Free Web Service** | **No** | `512 MB RAM`, `0.1` shared vCPU, `750` instance hrs/mo, **`5 GB/mo` outbound bandwidth**, sleeps after **`15 min` idle** (`30–60s` cold start), **ephemeral disk** | **RECOMMENDED** — Card-free, supports our slim [Dockerfile](../../backend/Dockerfile) + FFmpeg (`requirements-cloud.txt`), pauses cleanly at bandwidth limit with zero bill. |
| **Koyeb Free** | **YES** (`$29` pre-auth hold) | `512 MB RAM`, 1 hr sleep | Excluded (requires payment card verification). |
| **Hugging Face Docker Spaces** | **PRO ($9/mo)** | Standard CPU Docker/Gradio Spaces now require PRO plan | Excluded (no longer free for arbitrary FastAPI Docker containers). |
| **Oracle Cloud Always Free / AWS Free Tier** | **YES** | Card verification mandatory at signup | Excluded whenever strict card-free setup is required. |

### C. Managed PostgreSQL Database (`$0/mo`, Persistent Metadata, Users, Transcripts & Summaries)
| Option | Payment Card Required | Storage / Compute / Sleep | Verdict for BayaanAI |
| :--- | :--- | :--- | :--- |
| **Neon Free Tier** | **No** | **`1 GB` storage/project**, **`100 CU-hours/mo`** (~400 hrs @ 0.25 CU), auto-scales to zero after **`5 min` idle** (~100–500 ms wake) | **RECOMMENDED** — Auto-wakes transparently on SQL queries without 7-day permanent pause. |
| **Supabase Postgres Free** | **No** | `500 MB` DB storage, pauses entire project after 7 days of zero activity | Great if unified with Supabase Storage, or keep DB on Neon + media on Supabase. |
| **Render Free Postgres** | **No** | Expires & deletes database after `30 days` | Excluded for persistent production data. |

### D. Persistent Audio / Video Storage (`$0/mo` — Solves Ephemeral Render Disk)
| Option | Payment Card Required | Free Storage & File Size Limits | Verdict for BayaanAI |
| :--- | :--- | :--- | :--- |
| **Supabase Storage Free** | **No** | **`1 GB` object storage**, **`50 MB` max single file upload**, HTTP `Range` (`206`) supported via backend proxy | **RECOMMENDED** — Keeps uploaded audio/video files persistent across Render sleeps/redeploys. *(7-day inactivity pause warning: ping or open dashboard weekly if idle.)* |
| **Appwrite Cloud Free** | **No** | `2 GB` storage, `5 GB` bandwidth | Viable alternative, requires extra SDK. |
| **Cloudinary Free** | **No** | `25 credits/mo` shared across storage/bandwidth/transformations | Video/audio bandwidth consumes credits quickly. |
| **Backblaze B2 Free** | Mixed | `10 GB` free storage, but card required to enable public delivery/abuse verification | Private S3 works, UX less uniform than Supabase REST. |
| **Cloudflare R2** | **YES** | `10 GB` free storage, card required at signup | Excluded (card required). |

### E. Cloud AI Without Visitor API Keys (`$0/mo`, Server-Side Env Vars Only)
| Layer | Provider (Card-Free) | Free-Tier Limits & Quotas | Behavior on Limit / Notes |
| :--- | :--- | :--- | :--- |
| **Speech-to-Text (`STT_PROVIDER=groq_whisper`)** | **Groq Cloud API** (`whisper-large-v3-turbo`) | **No card**, ~`20 RPM`, `2,000 RPD`, ~`2 hrs` audio/hr, ~`8 hrs` audio/day, **`25 MB` max upload per request** | Files between `24 MB` and `50 MB` are automatically downsampled to `48 kbps` mono MP3 via FFmpeg before upload (`extract_compact_mp3_for_stt`); rate limits return an honest `HTTP 429`. |
| **Summarizer, Roman Urdu & Translation (`LLM_PROVIDER=auto`)** | **Groq API** (`llama-3.3-70b-versatile`) + **Google AI Studio Gemini** (`gemini-2.5-flash`) | **No card**, Groq ~`30 RPM` / `1,000–14,400 RPD` (model-dependent); Gemini free-tier RPM/RPD per project | Automatic fallback (`groq` -> `gemini`); returns honest `HTTP 503`/`429` when quotas are exhausted. |

---

## 2. Exact Limits & Concurrency Disclosure (Before Deploying)
1. **Sleep & Cold Start:** Render Free sleeps after `15 min` idle (`30–60s` first request wake). Neon Postgres scales to zero after `5 min` idle (`<1s` wake). Supabase Free pauses if the entire project has **0 activity for 7 consecutive days**.
2. **Upload Ceiling:** Cloud mode enforces `MAX_UPLOAD_MB=50` (Supabase Free single-file cap); files `>24 MB` are automatically audio-compressed via FFmpeg to fit Groq Whisper's `25 MB` API limit.
3. **Bandwidth Ceiling:** Render Free includes **`5 GB/month`** outbound transfer (and automatically suspends until next month rather than charging you if hit).
4. **Concurrency:** Render Free runs `--workers 1` on `512 MB RAM` (`0.1 vCPU`). Because transcription + AI inference call external Groq/Gemini APIs (NOT local Whisper/Ollama), RAM stays low (~`100–150 MB`), supporting several concurrent light web requests and ~`1–3` concurrent FFmpeg/transcription jobs safely without OOM.

---

## 3. Pre-Deployment Setup Checklist (What You Connect Once)

Before giving final approval to trigger live deployment, create **4 free (no-card) accounts** and collect these **6 values** (keep them private — never commit them to GitHub):

1. **Neon PostgreSQL** (https://neon.tech):
   - Create project `bayaanai` -> copy pooled PostgreSQL connection string (`DATABASE_URL`, e.g., `postgresql://...?sslmode=require`).
2. **Supabase** (https://supabase.com):
   - Create project `bayaanai` -> Storage -> create a **Private** bucket named `bayaanai-media`.
   - From **Project Settings → API Keys**, copy **Project URL** (`SUPABASE_URL`) and the new **Secret Key** (`SUPABASE_SECRET_KEY`, starting with `sb_secret_...`; legacy `SUPABASE_SERVICE_ROLE_KEY` JWT keys are also backward-compatible).
3. **Groq Cloud** (https://console.groq.com):
   - Generate an API key (`GROQ_API_KEY`).
4. **Google AI Studio** (https://aistudio.google.com):
   - Generate a fallback free-tier Gemini API key (`GEMINI_API_KEY`).
5. **Render** (https://render.com):
   - Sign in with GitHub -> **New + → Blueprint** (or Web Service) -> select `bayaanai/bayaanai` (uses [render.yaml](../../render.yaml)).
   - Enter the 5 secret env vars (`DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY`) and set `FRONTEND_ORIGIN=https://bayaanai.github.io` -> deploy backend & note live HTTPS URL `https://<service>.onrender.com`.
6. **GitHub Repository Settings (`bayaanai/bayaanai`)**:
   - **Settings → Pages → Build and deployment → Source:** select **`GitHub Actions`**.
   - **Settings → Secrets and variables → Actions → Variables:** add:
     - `VITE_API_BASE` = `https://<service>.onrender.com`
     - `VITE_BASE_PATH` = `/bayaanai/`
   - Go to **Actions → Deploy BayaanAI Frontend to GitHub Pages → Run workflow**.

---

## 4. Database Backup Reminder
Even in managed Postgres, keep periodic logical backups with [backup_db.py](../../backend/scripts/backup_db.py):
```bash
DATABASE_URL="postgresql://..." python backend/scripts/backup_db.py --action backup
```
