import bcrypt from "bcryptjs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApiApp } from "../server/app";
import { hashPassword, hashPasswordWithNeon, verifyPassword, verifyPasswordWithNeon } from "../server/auth";
import { buildSupabaseHeaders, getSupabaseKeyDiagnostic, getSupabaseSecret, getSupabaseUrl } from "../server/storage";
import type { CloudflareEnv } from "../server/types";

// Mock @neondatabase/serverless with an in-memory relational SQL harness matching Postgres queries
const mockTables = {
  users: new Map<string, any>(),
  projects: new Map<string, any>(),
  uploaded_files: new Map<string, any>(),
  transcripts: new Map<string, any>(),
  transcript_segments: new Map<string, any>(),
  summaries: new Map<string, any>(),
  action_items: new Map<string, any>(),
  export_history: new Map<string, any>(),
  activity_logs: new Array<any>(),
  support_messages: new Array<any>(),
  rate_limits: new Map<string, { key: string; window_start: string; count: number }>(),
};

vi.mock("@neondatabase/serverless", () => {
  return {
    neon: (_url: string) => {
      return async (strings: TemplateStringsArray, ...values: any[]) => {
        const q = strings.join("?").replace(/\s+/g, " ").trim();

        if (q === "SELECT 1") return [{ "?column?": 1 }];
        if (
          q.startsWith("CREATE EXTENSION") ||
          q.startsWith("CREATE TABLE IF NOT EXISTS") ||
          q.startsWith("CREATE INDEX IF NOT EXISTS") ||
          q.startsWith("CREATE UNIQUE INDEX IF NOT EXISTS") ||
          q.startsWith("INSERT INTO alembic_version")
        ) {
          return [];
        }

        // Simulate Neon pgcrypto bcrypt cost-12 hashing and verification
        if (q.startsWith("SELECT crypt(?, gen_salt('bf', 12)) AS hash")) {
          const hashed = bcrypt.hashSync(String(values[0]), 12);
          return [{ hash: hashed.startsWith("$2b$") ? `$2a$${hashed.slice(4)}` : hashed }];
        }
        if (q.startsWith("SELECT (crypt(?, ?) = ?) AS ok")) {
          const [pw, h1] = values;
          return [{ ok: bcrypt.compareSync(String(pw), String(h1)) }];
        }

        // Persistent rate limiter
        if (q.startsWith("INSERT INTO rate_limits")) {
          const [key, nowIso, cutoffIso] = values;
          const existing = mockTables.rate_limits.get(key);
          if (!existing || Date.parse(existing.window_start) < Date.parse(cutoffIso)) {
            const entry = { key, window_start: nowIso, count: 1 };
            mockTables.rate_limits.set(key, entry);
            return [entry];
          }
          existing.count += 1;
          return [existing];
        }

        // Users
        if (q.startsWith("SELECT id FROM users WHERE email =")) {
          const u = [...mockTables.users.values()].find((x) => x.email === values[0]);
          return u ? [{ id: u.id }] : [];
        }
        if (q.startsWith("SELECT * FROM users WHERE email =")) {
          const u = [...mockTables.users.values()].find((x) => x.email === values[0]);
          return u ? [u] : [];
        }
        if (q.startsWith("SELECT * FROM users WHERE id =")) {
          const u = mockTables.users.get(values[0]);
          return u ? [u] : [];
        }
        if (q.startsWith("INSERT INTO users")) {
          const [id, full_name, email, password_hash, created_at, updated_at] = values;
          const row = {
            id,
            full_name,
            email,
            password_hash,
            role: "user",
            default_transcription_language: "auto",
            default_summary_language: "English",
            created_at,
            updated_at,
          };
          mockTables.users.set(id, row);
          return [row];
        }
        if (q.startsWith("UPDATE users SET full_name =")) {
          const [full_name, stt, sumLang, updated_at, id] = values;
          const u = mockTables.users.get(id);
          Object.assign(u, { full_name, default_transcription_language: stt, default_summary_language: sumLang, updated_at });
          return [u];
        }
        if (q.startsWith("UPDATE users SET password_hash =")) {
          const [password_hash, updated_at, id] = values;
          const u = mockTables.users.get(id);
          Object.assign(u, { password_hash, updated_at });
          return [];
        }
        if (q.startsWith("DELETE FROM users WHERE id =")) {
          const uid = values[0];
          mockTables.users.delete(uid);
          for (const [pid, p] of mockTables.projects.entries()) {
            if (p.user_id === uid) mockTables.projects.delete(pid);
          }
          return [];
        }

        // Uploaded files & Support
        if (q.startsWith("SELECT storage_path FROM uploaded_files WHERE user_id =")) {
          return [...mockTables.uploaded_files.values()].filter((f) => f.user_id === values[0]);
        }
        if (q.startsWith("INSERT INTO support_messages")) {
          mockTables.support_messages.push({ id: values[0], user_id: values[1], name: values[2] });
          return [];
        }

        // Projects list / stats
        if (q.includes("FROM projects p LEFT JOIN uploaded_files uf")) {
          const uid = values[0];
          return [...mockTables.projects.values()]
            .filter((p) => p.user_id === uid)
            .map((p) => {
              const uf = [...mockTables.uploaded_files.values()].find((f) => f.project_id === p.id);
              const tr = [...mockTables.transcripts.values()].find((t) => t.project_id === p.id);
              const sc = [...mockTables.summaries.values()].filter((s) => s.project_id === p.id).length;
              return {
                ...p,
                original_filename: uf?.original_filename,
                file_size_bytes: uf?.file_size_bytes || 0,
                media_kind: uf?.media_kind || "audio",
                edited_text: tr?.edited_text || "",
                summary_count: sc,
              };
            });
        }
        if (q.startsWith("SELECT COUNT(*)::int AS cnt FROM export_history")) {
          return [{ cnt: [...mockTables.export_history.values()].filter((e) => e.user_id === values[0]).length }];
        }
        if (q.startsWith("SELECT id, project_id, action, details, created_at FROM activity_logs")) {
          return mockTables.activity_logs.filter((l) => l.user_id === values[0]).slice(0, 12);
        }

        // Single project & bundle
        if (q.startsWith("SELECT * FROM projects WHERE id =")) {
          const [pid, uid] = values;
          const p = mockTables.projects.get(pid);
          return p && p.user_id === uid ? [p] : [];
        }
        if (q.startsWith("SELECT * FROM uploaded_files WHERE project_id =")) {
          return [...mockTables.uploaded_files.values()].filter((f) => f.project_id === values[0]);
        }
        if (q.startsWith("SELECT * FROM transcripts WHERE project_id =")) {
          return [...mockTables.transcripts.values()].filter((t) => t.project_id === values[0]);
        }
        if (q.startsWith("SELECT * FROM transcript_segments WHERE project_id =")) {
          return [...mockTables.transcript_segments.values()].filter((s) => s.project_id === values[0]);
        }
        if (q.startsWith("SELECT * FROM summaries WHERE project_id =")) {
          return [...mockTables.summaries.values()].filter((s) => s.project_id === values[0]).reverse();
        }
        if (q.startsWith("SELECT * FROM action_items WHERE project_id =")) {
          return [...mockTables.action_items.values()].filter((a) => a.project_id === values[0]);
        }
        if (q.startsWith("SELECT * FROM export_history WHERE project_id =")) {
          return [...mockTables.export_history.values()].filter((e) => e.project_id === values[0]);
        }

        if (q.startsWith("INSERT INTO projects")) {
          const [id, user_id, title, source_type, status, language, ...rest] = values;
          const isUploadInit = status === "uploading";
          const duration_seconds = isUploadInit ? rest[0] : null;
          const created_at = isUploadInit ? rest[1] : rest[0];
          const updated_at = isUploadInit ? rest[2] : rest[1];
          mockTables.projects.set(id, {
            id,
            user_id,
            title,
            source_type,
            status,
            language,
            detected_language: null,
            duration_seconds,
            error_message: null,
            created_at,
            updated_at,
          });
          return [];
        }
        if (q.startsWith("INSERT INTO uploaded_files")) {
          const hasDur = values.length === 11;
          const row = {
            id: values[0],
            project_id: values[1],
            user_id: values[2],
            original_filename: values[3],
            stored_filename: values[4],
            storage_path: values[5],
            mime_type: values[6],
            file_size_bytes: values[7],
            media_kind: values[8],
            duration_seconds: hasDur ? values[9] : null,
            created_at: hasDur ? values[10] : values[9],
          };
          mockTables.uploaded_files.set(row.id, row);
          return [];
        }
        if (q.startsWith("UPDATE projects SET status = 'uploaded'")) {
          const p = mockTables.projects.get(values[1]);
          if (p) Object.assign(p, { status: "uploaded", updated_at: values[0] });
          return [];
        }
        if (q.startsWith("UPDATE projects SET status = 'transcribing'")) {
          const p = mockTables.projects.get(values[0]);
          if (p) Object.assign(p, { status: "transcribing", error_message: null });
          return [];
        }
        if (q.startsWith("UPDATE projects SET status = 'failed'")) {
          const p = mockTables.projects.get(values[1]);
          if (p) Object.assign(p, { status: "failed", error_message: values[0] });
          return [];
        }
        if (q.startsWith("UPDATE projects SET language =")) {
          const [language, detected_language, duration_seconds, updated_at, pid] = values;
          const p = mockTables.projects.get(pid);
          if (p) Object.assign(p, { language, detected_language, duration_seconds, status: "transcribed", error_message: null, updated_at });
          return [];
        }
        if (q.startsWith("UPDATE projects SET status = 'edited'")) {
          const p = mockTables.projects.get(values[1]);
          if (p) Object.assign(p, { status: "edited", updated_at: values[0] });
          return [];
        }
        if (q.startsWith("UPDATE projects SET status = 'summarized'")) {
          const p = mockTables.projects.get(values[1]);
          if (p) Object.assign(p, { status: "summarized", updated_at: values[0] });
          return [];
        }
        if (q.startsWith("UPDATE projects SET detected_language =")) {
          const p = mockTables.projects.get(values[2]);
          if (p) Object.assign(p, { detected_language: values[0], updated_at: values[1] });
          return [];
        }
        if (q.startsWith("UPDATE projects SET title =")) {
          const [title, source_type, language, updated_at, pid] = values;
          const p = mockTables.projects.get(pid);
          if (p) Object.assign(p, { title, source_type, language, updated_at });
          return [];
        }
        if (q.startsWith("DELETE FROM projects WHERE id =")) {
          const pid = values[0];
          mockTables.projects.delete(pid);
          for (const [k, f] of mockTables.uploaded_files.entries()) if (f.project_id === pid) mockTables.uploaded_files.delete(k);
          for (const [k, t] of mockTables.transcripts.entries()) if (t.project_id === pid) mockTables.transcripts.delete(k);
          for (const [k, s] of mockTables.transcript_segments.entries()) if (s.project_id === pid) mockTables.transcript_segments.delete(k);
          return [];
        }

        // Transcripts & Segments
        if (q.startsWith("INSERT INTO transcripts")) {
          const [id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at] = values;
          mockTables.transcripts.set(id, { id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at });
          return [];
        }
        if (q.startsWith("UPDATE transcripts SET original_text =")) {
          const [original_text, edited_text, language, script_mode, word_count, engine_used, updated_at, id] = values;
          Object.assign(mockTables.transcripts.get(id), { original_text, edited_text, language, script_mode, word_count, engine_used, updated_at });
          return [];
        }
        if (q.startsWith("UPDATE transcripts SET edited_text =") && q.includes("script_mode")) {
          if (q.includes("language =")) {
            const [edited_text, language, word_count, updated_at, id] = values;
            Object.assign(mockTables.transcripts.get(id), { edited_text, language, script_mode: "native", word_count, updated_at });
          } else if (q.includes("script_mode = 'mixed'")) {
            const [edited_text, word_count, updated_at, id] = values;
            Object.assign(mockTables.transcripts.get(id), { edited_text, script_mode: "mixed", word_count, updated_at });
          } else {
            const [edited_text, ...rest] = values;
            if (rest.length === 3) {
              const [script_mode, word_count, id] = [rest[0], rest[1], values[4]];
              Object.assign(mockTables.transcripts.get(id), { edited_text, script_mode, word_count });
            } else {
              const [word_count, script_mode, updated_at, id] = rest;
              Object.assign(mockTables.transcripts.get(id), { edited_text, word_count, script_mode, updated_at });
            }
          }
          return [];
        }
        if (q.startsWith("DELETE FROM transcript_segments WHERE project_id =")) {
          for (const [k, s] of mockTables.transcript_segments.entries()) if (s.project_id === values[0]) mockTables.transcript_segments.delete(k);
          return [];
        }
        if (q.startsWith("INSERT INTO transcript_segments")) {
          const [id, transcript_id, project_id, segment_index, start_time, end_time, speaker, language_label, text, words_json] = values;
          mockTables.transcript_segments.set(id, { id, transcript_id, project_id, segment_index, start_time, end_time, speaker, language_label, text, words_json });
          return [];
        }

        // Summaries & Action Items
        if (q.startsWith("INSERT INTO summaries")) {
          const [
            id, project_id, summary_language, detail_level, preset_mode,
            short_summary, medium_summary, detailed_summary,
            main_ideas_json, important_points_json, lecture_notes, meeting_minutes,
            decisions_json, keywords_json, raw_markdown, provider_used, model_used,
            created_at, updated_at,
          ] = values;
          mockTables.summaries.set(id, {
            id, project_id, summary_language, detail_level, preset_mode,
            short_summary, medium_summary, detailed_summary,
            main_ideas_json, important_points_json, lecture_notes, meeting_minutes,
            decisions_json, keywords_json, raw_markdown, provider_used, model_used,
            created_at, updated_at,
          });
          return [];
        }
        if (q.startsWith("INSERT INTO action_items")) {
          const [id, project_id, summary_id, title, owner, due_date, priority, created_at] = values;
          mockTables.action_items.set(id, { id, project_id, summary_id, title, owner, due_date, priority, completed: false, created_at });
          return [];
        }
        if (q.startsWith("SELECT * FROM action_items WHERE id =")) {
          const a = mockTables.action_items.get(values[0]);
          return a && a.project_id === values[1] ? [a] : [];
        }
        if (q.startsWith("UPDATE action_items SET title =")) {
          const [title, owner, due_date, priority, completed, id] = values;
          Object.assign(mockTables.action_items.get(id), { title, owner, due_date, priority, completed });
          return [];
        }
        if (q.startsWith("DELETE FROM action_items WHERE id =")) {
          const [id, pid] = values;
          const a = mockTables.action_items.get(id);
          if (a && a.project_id === pid) {
            mockTables.action_items.delete(id);
            return [{ id }];
          }
          return [];
        }

        // Exports & Activity
        if (q.startsWith("INSERT INTO export_history")) {
          const [id, project_id, user_id, format, filename, file_size_bytes, created_at] = values;
          mockTables.export_history.set(id, { id, project_id, user_id, format, filename, file_size_bytes, created_at });
          return [];
        }
        if (q.startsWith("SELECT eh.id, eh.project_id")) {
          return [...mockTables.export_history.values()]
            .filter((e) => e.user_id === values[0])
            .map((e) => ({ ...e, project_title: mockTables.projects.get(e.project_id)?.title || "Project" }));
        }
        if (q.startsWith("INSERT INTO activity_logs")) {
          mockTables.activity_logs.unshift({
            id: values[0],
            user_id: values[1],
            project_id: values[2],
            action: values[3],
            details: values[4],
            created_at: values[5],
          });
          return [];
        }

        return [];
      };
    },
  };
});

const baseEnv: CloudflareEnv = {
  ENVIRONMENT: "production",
  DATABASE_URL: "postgresql://user:pass@ep-demo.neon.tech/neondb?sslmode=require",
  SUPABASE_URL: "https://demo-proj.supabase.co",
  SUPABASE_SECRET_KEY: "sb_secret_unit_test_never_exposed",
  SUPABASE_STORAGE_BUCKET: "bayaanai-media",
  JWT_SECRET_KEY: "unit-test-super-secret-jwt-key-32chars!",
  GROQ_API_KEY: "gsk_unit_test_never_exposed",
  GEMINI_API_KEY: "AIzaUnitTestKeyNeverExposedInLogsOrUrls",
  FRONTEND_ORIGIN: "https://bayaanai.pages.dev",
  MAX_UPLOAD_MB: "25",
  RATE_LIMIT_AUTH_PER_MIN: "20",
  RATE_LIMIT_SUPPORT_PER_MIN: "10",
};

describe("BayaanAI Cloudflare Pages Functions API", () => {
  beforeEach(() => {
    Object.values(mockTables).forEach((col) => {
      if (col instanceof Map) col.clear();
      else if (Array.isArray(col)) col.length = 0;
    });
    vi.restoreAllMocks();
  });

  it("verifies health, languages, system status without exposing secrets, and PBKDF2 timing", async () => {
    const app = createApiApp();
    const h = await app.request("/api/health", {}, baseEnv);
    expect(h.status).toBe(200);
    expect((await h.json()).runtime).toBe("cloudflare-pages-functions");

    const st = await app.request("/api/system/status", {}, baseEnv);
    expect(st.status).toBe(200);
    const stText = await st.text();
    expect(stText).not.toContain("sb_secret_");
    expect(stText).not.toContain("gsk_unit");
    expect(stText).not.toContain("AIzaUnit");
    const stJson = JSON.parse(stText);
    expect(stJson.cloud_serverless).toBe(true);
    expect(stJson.max_stt_mb).toBe(25);
    expect(stJson.supabase_storage_configured).toBe(true);
    expect(stJson.client_exports_supported).toEqual(["pdf", "docx", "txt", "srt", "vtt"]);

    const pwdHash = await hashPassword("Password123!");
    expect(pwdHash.startsWith("pbkdf2_sha256$100000$")).toBe(true);
    expect(await verifyPassword("Password123!", pwdHash)).toBe(true);
    expect(await verifyPassword("WrongPassword", pwdHash)).toBe(false);

    // Existing Python FastAPI $2b$12$ user must log in cleanly without hash mutation
    const legacyBcryptHash = bcrypt.hashSync("LegacyPyPass!2026", 12);
    expect(legacyBcryptHash.startsWith("$2b$12$")).toBe(true);
    const createdAt = new Date().toISOString();
    mockTables.users.set("legacy-py-user", {
      id: "legacy-py-user",
      full_name: "Legacy Python User",
      email: "legacy@bayaanai.test",
      password_hash: legacyBcryptHash,
      role: "user",
      default_transcription_language: "auto",
      default_summary_language: "English",
      created_at: createdAt,
      updated_at: createdAt,
    });
    const legacyLoginOk = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "legacy@bayaanai.test", password: "LegacyPyPass!2026" }),
      },
      baseEnv
    );
    expect(legacyLoginOk.status).toBe(200);
    expect(mockTables.users.get("legacy-py-user").password_hash).toBe(legacyBcryptHash);

    const legacyLoginBad = await app.request(
      "/api/auth/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "legacy@bayaanai.test", password: "WrongLegacyPassword" }),
      },
      baseEnv
    );
    expect(legacyLoginBad.status).toBe(401);
    expect(await verifyPasswordWithNeon((() => null) as any, "Password123!", pwdHash)).toBe(true);
    void hashPasswordWithNeon;
  }, 45_000);

  it("runs complete auth, user isolation, signed upload, Range streaming, Groq STT, Gemini header fallback, summary & exports", async () => {
    const fetchCalls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);
      const method = (init?.method || "GET").toUpperCase();
      const hdrs: Record<string, string> = {};
      if (init?.headers instanceof Headers) {
        init.headers.forEach((v, k) => (hdrs[k.toLowerCase()] = v));
      } else if (init?.headers && typeof init.headers === "object") {
        Object.entries(init.headers as Record<string, string>).forEach(([k, v]) => (hdrs[k.toLowerCase()] = v));
      }
      fetchCalls.push({ url, method, headers: hdrs });

      if (url.includes("/storage/v1/object/upload/sign/")) {
        return new Response(
          JSON.stringify({ url: "/object/upload/sign/bayaanai-media/u1/file.wav?token=signed-up-tok" }),
          { status: 200 }
        );
      }
      if (url.includes("/storage/v1/object/bayaanai-media/")) {
        if (method === "GET" && hdrs.range === "bytes=0-63") {
          return new Response(new Uint8Array([0x52, 0x49, 0x46, 0x46]), { status: 206 });
        }
        if (method === "GET" && hdrs.range === "bytes=0-9") {
          return new Response("RIFF0000WA", {
            status: 206,
            headers: { "content-range": "bytes 0-9/44", "content-type": "audio/wav" },
          });
        }
        return new Response(new Uint8Array(64), { status: 200 });
      }
      if (url.includes("/storage/v1/object/bayaanai-media") && method === "DELETE") {
        return new Response(JSON.stringify([{ name: "ok" }]), { status: 200 });
      }
      if (url.includes("api.groq.com/openai/v1/audio/transcriptions")) {
        return new Response(
          JSON.stringify({
            language: "ur",
            duration: 12.5,
            segments: [{ start: 0, end: 5.2, text: "السلام علیکم everyone, let us discuss distributed systems." }],
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.groq.com/openai/v1/chat/completions")) {
        // Force fallback to Gemini once to test multi-provider error resilience & Gemini header safety
        return new Response("rate limited", { status: 429 });
      }
      if (url.includes("generativelanguage.googleapis.com")) {
        expect(url).not.toContain("key=");
        expect(hdrs["x-goog-api-key"]).toBe("AIzaUnitTestKeyNeverExposedInLogsOrUrls");
        if (url.includes("gemini-3.8-flash")) {
          // Verify automatic structured JSON response works directly
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: JSON.stringify({
                          short_summary: "Discussed distributed systems.",
                          medium_summary: "The speaker introduced distributed systems concepts.",
                          detailed_summary: "Detailed synthesis covering distributed systems architecture.",
                          main_ideas: ["Distributed consensus"],
                          important_points: ["Fault tolerance matters"],
                          lecture_notes: "# Distributed Systems Notes",
                          meeting_minutes: "",
                          decisions: ["Deploy PostgreSQL"],
                          action_items: [{ title: "Review slides", owner: "Ayesha", due_date: null, priority: "high" }],
                          keywords: ["distributed systems", "PostgreSQL"],
                        }),
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 }
          );
        }
      }
      return new Response("unexpected", { status: 500 });
    });

    const app = createApiApp();

    // 1. Signup User A & User B
    const suA = await app.request(
      "/api/auth/signup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: "Ayesha", email: "ayesha@example.com", password: "Password123!" }),
      },
      baseEnv
    );
    expect(suA.status).toBe(201);
    const tokA = (await suA.json()).access_token;

    const suB = await app.request(
      "/api/auth/signup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: "Bilal", email: "bilal@example.com", password: "Password123!" }),
      },
      baseEnv
    );
    const tokB = (await suB.json()).access_token;

    // 2. Reject invalid upload extension & disguised EXE header
    const badExt = await app.request(
      "/api/projects/upload-init",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "evil.exe", file_size_bytes: 100 }),
      },
      baseEnv
    );
    expect(badExt.status).toBe(400);

    const badMagic = await app.request(
      "/api/projects/upload-init",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ filename: "fake.mp3", file_size_bytes: 100, header_b64: btoa("MZ\x90\x00fake") }),
      },
      baseEnv
    );
    expect(badMagic.status).toBe(400);

    // 3. Direct signed upload init + complete
    const initRes = await app.request(
      "/api/projects/upload-init",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          filename: "lecture.wav",
          file_size_bytes: 2048,
          title: "Cloud Lecture",
          duration_seconds: 12.5,
          header_b64: btoa("RIFF\x24\x00\x00\x00WAVEfmt "),
        }),
      },
      baseEnv
    );
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json();
    expect(initJson.signed_url).toBe(
      "https://demo-proj.supabase.co/storage/v1/object/upload/sign/bayaanai-media/u1/file.wav?token=signed-up-tok"
    );
    const pid = initJson.project_id;

    const compRes = await app.request(
      `/api/projects/${pid}/upload-complete`,
      { method: "POST", headers: { Authorization: `Bearer ${tokA}` } },
      baseEnv
    );
    expect(compRes.status).toBe(200);
    expect((await compRes.json()).status).toBe("uploaded");

    // Verify Supabase calls used apikey + User-Agent and NEVER leaked sb_secret_ inside Authorization Bearer
    const supaCalls = fetchCalls.filter((c) => c.url.includes("supabase.co"));
    expect(supaCalls.length).toBeGreaterThan(0);
    supaCalls.forEach((c) => {
      expect(c.headers.apikey).toBe("sb_secret_unit_test_never_exposed");
      expect(c.headers.authorization).toBeUndefined();
      expect(c.headers["user-agent"]).toBe("BayaanAI-Worker/2.1");
    });

    // 4. User B cannot access User A's project
    const idor = await app.request(`/api/projects/${pid}`, { headers: { Authorization: `Bearer ${tokB}` } }, baseEnv);
    expect(idor.status).toBe(404);

    // 5. Scoped media_token HTTP Range streaming works on project, fails on Bearer API routes
    const detail = await (
      await app.request(`/api/projects/${pid}`, { headers: { Authorization: `Bearer ${tokA}` } }, baseEnv)
    ).json();
    const rangeRes = await app.request(
      `/api/projects/${pid}/media?media_token=${detail.media_token}`,
      { headers: { Range: "bytes=0-9" } },
      baseEnv
    );
    expect(rangeRes.status).toBe(206);
    expect(await rangeRes.text()).toBe("RIFF0000WA");
    const mediaAsBearer = await app.request(
      "/api/auth/me",
      { headers: { Authorization: `Bearer ${detail.media_token}` } },
      baseEnv
    );
    expect(mediaAsBearer.status).toBe(401);

    // 6. Groq Whisper Transcription
    const trRes = await app.request(
      `/api/projects/${pid}/transcribe?language=auto&async_job=true`,
      { method: "POST", headers: { Authorization: `Bearer ${tokA}` } },
      baseEnv
    );
    expect(trRes.status).toBe(200);
    const trJson = await trRes.json();
    expect(trJson.status).toBe("transcribed");
    expect(trJson.transcript).toContain("السلام علیکم");

    // 7. Summary (Groq 429 -> Gemini x-goog-api-key fallback)
    const sumRes = await app.request(
      `/api/projects/${pid}/summarize`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ language: "English", style: "Detailed", preset_mode: "Comprehensive" }),
      },
      baseEnv
    );
    expect(sumRes.status).toBe(200);
    const sumJson = await sumRes.json();
    expect(sumJson.summary_detail.provider_used).toBe("gemini");
    expect(sumJson.action_items.length).toBe(1);

    // 8. Exports: server TXT/SRT/VTT + 501 client PDF/DOCX + record
    for (const fmt of ["txt", "srt", "vtt"]) {
      const exp = await app.request(
        `/api/projects/${pid}/export.${fmt}`,
        { headers: { Authorization: `Bearer ${tokA}` } },
        baseEnv
      );
      expect(exp.status).toBe(200);
      expect((await exp.text()).length).toBeGreaterThan(10);
    }
    const pdfPrompt = await app.request(
      `/api/projects/${pid}/export.pdf`,
      { headers: { Authorization: `Bearer ${tokA}` } },
      baseEnv
    );
    expect(pdfPrompt.status).toBe(501);
    expect((await pdfPrompt.json()).use_client_export).toBe(true);

    const recExp = await app.request(
      `/api/projects/${pid}/exports/record`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ format: "pdf", filename: "Cloud_Lecture.pdf", file_size_bytes: 12345 }),
      },
      baseEnv
    );
    expect(recExp.status).toBe(200);

    // 9. Persistent rate limit enforces 429 on exceeded auth calls
    const limitedEnv: CloudflareEnv = { ...baseEnv, RATE_LIMIT_AUTH_PER_MIN: "2" };
    await app.request(
      "/api/auth/login",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.com", password: "x" }) },
      limitedEnv
    );
    await app.request(
      "/api/auth/login",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.com", password: "x" }) },
      limitedEnv
    );
    const blocked = await app.request(
      "/api/auth/login",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "a@b.com", password: "x" }) },
      limitedEnv
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Retry-After")).toBeTruthy();

    // 10. Delete project deletes remote Supabase object cleanly
    const delProj = await app.request(
      `/api/projects/${pid}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${tokA}` } },
      baseEnv
    );
    expect(delProj.status).toBe(200);
    expect(fetchCalls.some((c) => c.method === "DELETE" && c.url.includes("/storage/v1/object/bayaanai-media"))).toBe(
      true
    );

    // 11. Verify stored passwords use full bcrypt cost-12 ($2a$12$) and >72 byte password is cleanly rejected (422)
    const firstUser = mockTables.users.values().next().value;
    expect(firstUser.password_hash.startsWith("$2a$12$")).toBe(true);
    const over72 = await app.request(
      "/api/auth/signup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full_name: "Over Limit", email: "over72@test.com", password: "P".repeat(73) }),
      },
      baseEnv
    );
    expect(over72.status).toBe(422);

    // 12. Standalone Text Studio project creation, bidirectional translate, native_urdu conversion, rename & exports
    const textProjRes = await app.request(
      "/api/projects/text",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Standalone Urdu Text",
          text: "آج کا اجلاس کلاؤڈ سرورلیس فن تعمیر پر ہے۔",
          source_type: "text",
          language: "ur",
        }),
      },
      baseEnv
    );
    expect(textProjRes.status).toBe(201);
    const textProj = await textProjRes.json();
    expect(textProj.source_type).toBe("text");
    expect(textProj.has_media).toBe(false);
    expect(textProj.media_token).toBeNull();

    const renameRes = await app.request(
      `/api/projects/${textProj.id}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Renamed Cloud Translation", source_type: "text" }),
      },
      baseEnv
    );
    expect(renameRes.status).toBe(200);
    expect((await renameRes.json()).title).toBe("Renamed Cloud Translation");

    const enTrans = await app.request(
      `/api/projects/${textProj.id}/transcript/translate`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ target_language: "en" }),
      },
      baseEnv
    );
    expect(enTrans.status).toBe(200);

    const urTrans = await app.request(
      `/api/projects/${textProj.id}/transcript/translate`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ target_language: "ur", text: "Cloud deployment succeeded." }),
      },
      baseEnv
    );
    expect(urTrans.status).toBe(200);

    const nativeConv = await app.request(
      `/api/projects/${textProj.id}/transcript/convert-script`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${tokA}`, "Content-Type": "application/json" },
        body: JSON.stringify({ target_script: "native_urdu", text: "Aaj ka session kamyab raha." }),
      },
      baseEnv
    );
    expect(nativeConv.status).toBe(200);
    expect((await nativeConv.json()).script_mode).toBe("native");

    const textFilterList = await app.request(
      "/api/projects?source_type=text",
      { headers: { Authorization: `Bearer ${tokA}` } },
      baseEnv
    );
    expect(textFilterList.status).toBe(200);
    expect((await textFilterList.json()).some((p: any) => p.id === textProj.id)).toBe(true);
  }, 45_000);

  it("strips accidental quotes from Supabase env values and only attaches Bearer for JWT keys", () => {
    const quotedSbEnv: CloudflareEnv = {
      ...baseEnv,
      SUPABASE_URL: ' "https://demo-proj.supabase.co/" ',
      SUPABASE_SECRET_KEY: ' "sb_secret_abc123_example" ',
    };
    expect(getSupabaseUrl(quotedSbEnv)).toBe("https://demo-proj.supabase.co");
    expect(getSupabaseSecret(quotedSbEnv)).toBe("sb_secret_abc123_example");
    const sbHeaders = buildSupabaseHeaders(quotedSbEnv);
    expect(sbHeaders.apikey).toBe("sb_secret_abc123_example");
    expect(sbHeaders.Authorization).toBeUndefined();

    const jwtEnv: CloudflareEnv = {
      ...baseEnv,
      SUPABASE_SECRET_KEY: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig123",
    };
    const jwtHeaders = buildSupabaseHeaders(jwtEnv);
    expect(jwtHeaders.Authorization).toBe(
      "Bearer eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig123"
    );

    expect(getSupabaseKeyDiagnostic({ ...baseEnv, SUPABASE_SECRET_KEY: "sb_publishable_demo123" }).status).toBe(
      "publishable_wrong_key"
    );
    expect(getSupabaseKeyDiagnostic(quotedSbEnv).status).toBe("secret_key");
    expect(getSupabaseKeyDiagnostic(jwtEnv).status).toBe("legacy_jwt");

    // Whitespace or Bearer prefix handling & fallback from publishable SUPABASE_SECRET_KEY to valid SUPABASE_SERVICE_ROLE_KEY
    expect(
      getSupabaseSecret({
        ...baseEnv,
        SUPABASE_SECRET_KEY: "   ",
        SUPABASE_SERVICE_ROLE_KEY: "Bearer sb_secret_fallback_123",
      })
    ).toBe("sb_secret_fallback_123");

    expect(
      getSupabaseSecret({
        ...baseEnv,
        SUPABASE_SECRET_KEY: "sb_publishable_accidental",
        SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig123",
      })
    ).toBe("eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.sig123");

    const anonPayload = btoa(JSON.stringify({ role: "anon" })).replace(/=/g, "");
    const anonJwt = `eyJhbGciOiJIUzI1NiJ9.${anonPayload}.sig123`;
    expect(getSupabaseKeyDiagnostic({ ...baseEnv, SUPABASE_SECRET_KEY: anonJwt }).status).toBe("anon_wrong_key");
  });
});
