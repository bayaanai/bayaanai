import { Hono, type Context } from "hono";
import { cors } from "hono/cors";
import {
  convertTranscriptScript,
  generateStructuredSummary,
  LANGUAGE_CATALOG,
  transcribeWithGroqWhisper,
  translateTranscript,
} from "./ai";
import {
  createAccessToken,
  createMediaToken,
  hashPasswordWithNeon,
  hasStrongJwtSecret,
  HttpError,
  verifyJwt,
  verifyPasswordWithNeon,
} from "./auth";
import {
  enforcePersistentRateLimit,
  ensureNeonSchema,
  getSql,
  safeJsonList,
  safeSegmentsJson,
  type SqlClient,
} from "./db";
import { buildSrt, buildTxt, buildVtt } from "./exporters";
import {
  ALLOWED_EXTENSIONS,
  deleteStoredMedia,
  detectMediaKind,
  fetchStoredMediaBytes,
  getExtension,
  getSupabaseKeyDiagnostic,
  GROQ_FREE_MAX_BYTES,
  guessMimeType,
  proxyRangeMediaResponse,
  SUPABASE_FREE_MAX_BYTES,
  uploadBytesToSupabase,
  usesSupabaseStorage,
  validateMagicHeaderBytes,
  verifyStoredAudioObject,
  createSignedUploadUrl,
} from "./storage";
import type { CloudflareEnv, UserRecord } from "./types";

type AppContext = Context<{ Bindings: CloudflareEnv }>;

function getClientIp(c: AppContext): string {
  return c.req.header("cf-connecting-ip") || c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

function normalizeOrigins(raw: string | undefined): string[] {
  const src = raw || "http://localhost:5173,http://127.0.0.1:5173";
  const out: string[] = [];
  for (const part of src.split(",")) {
    const item = part.trim();
    if (!item) continue;
    if (item === "*") {
      out.push("*");
      continue;
    }
    try {
      const u = new URL(item);
      const norm = `${u.protocol}//${u.host}`;
      if (!out.includes(norm)) out.push(norm);
    } catch {
      if (!out.includes(item.replace(/\/+$/, ""))) out.push(item.replace(/\/+$/, ""));
    }
  }
  return out;
}

function userOut(u: UserRecord) {
  return {
    id: u.id,
    full_name: u.full_name,
    email: u.email,
    role: u.role,
    default_transcription_language: u.default_transcription_language,
    default_summary_language: u.default_summary_language,
    created_at: new Date(u.created_at).toISOString(),
  };
}

async function requireSessionUser(c: AppContext, sql: SqlClient): Promise<UserRecord> {
  const authHdr = c.req.header("authorization") || "";
  if (!authHdr.startsWith("Bearer ")) {
    throw new HttpError(401, "Missing Bearer authentication token.");
  }
  const token = authHdr.slice("Bearer ".length).trim();
  const payload = await verifyJwt(token, c.env);
  if (payload.scope !== "session") {
    throw new HttpError(401, "Invalid session token scope.");
  }
  const rows = (await sql`SELECT * FROM users WHERE id = ${payload.sub} LIMIT 1`) as UserRecord[];
  if (!rows.length) throw new HttpError(401, "User not found or session revoked.");
  return rows[0];
}

async function requireMediaUser(c: AppContext, sql: SqlClient, projectId: string): Promise<UserRecord> {
  const authHdr = c.req.header("authorization") || "";
  if (authHdr.startsWith("Bearer ")) {
    const payload = await verifyJwt(authHdr.slice("Bearer ".length).trim(), c.env);
    if (payload.scope !== "session") throw new HttpError(401, "Invalid Bearer token scope.");
    const rows = (await sql`SELECT * FROM users WHERE id = ${payload.sub} LIMIT 1`) as UserRecord[];
    if (!rows.length) throw new HttpError(401, "User not found.");
    return rows[0];
  }
  const mediaToken = (c.req.query("media_token") || "").trim();
  if (!mediaToken) throw new HttpError(401, "Missing media authentication token.");
  const payload = await verifyJwt(mediaToken, c.env);
  if (payload.scope !== "media" || payload.pid !== projectId) {
    throw new HttpError(401, "Media token does not match requested project.");
  }
  const rows = (await sql`SELECT * FROM users WHERE id = ${payload.sub} LIMIT 1`) as UserRecord[];
  if (!rows.length) throw new HttpError(401, "User not found.");
  return rows[0];
}

async function optionalUser(c: AppContext, sql: SqlClient): Promise<UserRecord | null> {
  const authHdr = c.req.header("authorization") || "";
  if (!authHdr.startsWith("Bearer ")) return null;
  try {
    const payload = await verifyJwt(authHdr.slice("Bearer ".length).trim(), c.env);
    if (payload.scope !== "session") return null;
    const rows = (await sql`SELECT * FROM users WHERE id = ${payload.sub} LIMIT 1`) as UserRecord[];
    return rows[0] || null;
  } catch {
    return null;
  }
}

async function getOwnedProjectBundle(sql: SqlClient, pid: string, userId: string) {
  const projects = (await sql`SELECT * FROM projects WHERE id = ${pid} AND user_id = ${userId} LIMIT 1`) as Array<
    Record<string, any>
  >;
  if (!projects.length) throw new HttpError(404, "Project not found.");
  const p = projects[0];

  const [files, transcripts, segments, summaries, actionItems, exportsRows] = await Promise.all([
    sql`SELECT * FROM uploaded_files WHERE project_id = ${pid} LIMIT 1` as Promise<Array<Record<string, any>>>,
    sql`SELECT * FROM transcripts WHERE project_id = ${pid} LIMIT 1` as Promise<Array<Record<string, any>>>,
    sql`SELECT * FROM transcript_segments WHERE project_id = ${pid} ORDER BY segment_index ASC` as Promise<
      Array<Record<string, any>>
    >,
    sql`SELECT * FROM summaries WHERE project_id = ${pid} ORDER BY created_at DESC LIMIT 1` as Promise<
      Array<Record<string, any>>
    >,
    sql`SELECT * FROM action_items WHERE project_id = ${pid} ORDER BY created_at ASC` as Promise<
      Array<Record<string, any>>
    >,
    sql`SELECT * FROM export_history WHERE project_id = ${pid} ORDER BY created_at DESC` as Promise<
      Array<Record<string, any>>
    >,
  ]);

  return {
    project: p,
    uploaded_file: files[0] || null,
    transcript: transcripts[0] || null,
    segments,
    latest_summary: summaries[0] || null,
    action_items: actionItems,
    exports: exportsRows,
  };
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function getMaxUploadMb(env: CloudflareEnv): number {
  const configured = Number(env.MAX_UPLOAD_MB || "25");
  if (!Number.isFinite(configured) || configured <= 0) return 25;
  return Math.min(configured, Math.floor(SUPABASE_FREE_MAX_BYTES / (1024 * 1024)));
}

export function createApiApp() {
  const app = new Hono<{ Bindings: CloudflareEnv }>().basePath("/api");

  app.use("*", async (c, next) => {
    const origins = normalizeOrigins(c.env.FRONTEND_ORIGIN);
    const reqOrigin = c.req.header("origin") || "";
    const middleware = cors({
      origin: (origin) => {
        if (!origin) return origin;
        if (origins.includes("*")) return origin;
        if (origins.includes(origin)) return origin;
        // Same-origin Pages Functions requests match their own URL origin cleanly
        try {
          if (new URL(c.req.url).origin === origin) return origin;
        } catch {
          // ignore
        }
        return origins[0] || origin;
      },
      credentials: true,
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowHeaders: ["Content-Type", "Authorization", "Range"],
      exposeHeaders: ["Content-Disposition", "Content-Range", "Accept-Ranges", "Content-Length"],
    });
    void reqOrigin;
    return middleware(c, next);
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) {
      if (err.headers) {
        Object.entries(err.headers).forEach(([k, v]) => c.header(k, v));
      }
      return c.json({ detail: err.message }, err.status as 400);
    }
    console.error("Unhandled Cloudflare Worker error:", err instanceof Error ? err.message : String(err));
    return c.json({ detail: "Internal server error. Please try again later." }, 500);
  });

  // --- System & Diagnostics ---
  app.get("/health", (c) =>
    c.json({
      status: "ok",
      app: "BayaanAI",
      version: "2.1.0",
      runtime: "cloudflare-pages-functions",
    })
  );

  app.get("/languages", (c) => c.json({ languages: Object.values(LANGUAGE_CATALOG) }));

  app.get("/system/status", async (c) => {
    const groqConfigured = Boolean((c.env.GROQ_API_KEY || "").trim());
    const geminiConfigured = Boolean((c.env.GEMINI_API_KEY || "").trim());
    const supaReady = usesSupabaseStorage(c.env);
    const supaDiag = getSupabaseKeyDiagnostic(c.env);
    let dbOk = false;
    let schemaReady = false;
    try {
      const sql = getSql(c.env);
      await sql`SELECT 1`;
      dbOk = true;
      await ensureNeonSchema(sql, c.env.DATABASE_URL);
      schemaReady = true;
    } catch {
      dbOk = false;
    }

    return c.json({
      environment: (c.env.ENVIRONMENT || "production").toLowerCase(),
      runtime: "cloudflare-pages-functions",
      cloud_serverless: true,
      production_secret_ok: hasStrongJwtSecret(c.env),
      database_engine: "PostgreSQL (Neon HTTP)",
      database_reachable: dbOk,
      database_schema_ready: schemaReady,
      auth_hashing: "bcrypt-12 (Neon pgcrypto) + legacy pbkdf2_sha256",
      storage_backend: supaReady ? "Supabase Storage (Persistent)" : "Not Configured",
      supabase_storage_configured: supaReady,
      storage_key_status: supaDiag.status,
      storage_warning: supaDiag.warning,
      direct_upload_supported: supaReady,
      max_upload_mb: getMaxUploadMb(c.env),
      max_stt_mb: Math.floor(GROQ_FREE_MAX_BYTES / (1024 * 1024)),
      ffmpeg_available: false,
      ffprobe_available: false,
      client_exports_supported: ["pdf", "docx", "txt", "srt", "vtt"],
      stt: {
        ready: groqConfigured,
        provider_mode: "groq_whisper",
        faster_whisper_installed: false,
        whisper_model: (c.env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo").trim(),
        groq_whisper_configured: groqConfigured,
        openai_whisper_configured: false,
      },
      llm: {
        ready: groqConfigured || geminiConfigured,
        provider_mode: "auto",
        ollama_reachable: false,
        ollama_info: "Cloudflare Edge (local Ollama disabled)",
        ollama_model: "",
        groq_configured: groqConfigured,
        groq_model: (c.env.GROQ_MODEL || "openai/gpt-oss-120b").trim(),
        gemini_configured: geminiConfigured,
        gemini_model: (c.env.GEMINI_MODEL || "gemini-3.8-flash").trim(),
        openai_configured: false,
        openai_model: "",
      },
    });
  });

  app.post("/support", async (c) => {
    const sql = getSql(c.env);
    await ensureNeonSchema(sql, c.env.DATABASE_URL);
    await enforcePersistentRateLimit(
      sql,
      "support",
      getClientIp(c),
      Number(c.env.RATE_LIMIT_SUPPORT_PER_MIN || "10")
    );
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const name = (body?.name || "").trim();
    const email = (body?.email || "").trim().toLowerCase();
    const subject = (body?.subject || "").trim();
    const category = (body?.category || "general").trim() || "general";
    const message = (body?.message || "").trim();
    if (name.length < 2 || !isValidEmail(email) || subject.length < 3 || message.length < 10) {
      throw new HttpError(422, "Please provide a valid name, email, subject (min 3 chars), and message (min 10 chars).");
    }
    const user = await optionalUser(c, sql);
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    await sql`
      INSERT INTO support_messages (id, user_id, name, email, subject, category, message, status, created_at)
      VALUES (${id}, ${user?.id || null}, ${name.slice(0, 120)}, ${email.slice(0, 255)}, ${subject.slice(0, 255)}, ${category.slice(0, 64)}, ${message.slice(0, 5000)}, 'received', ${now}::timestamptz)
    `;
    return c.json(
      {
        ticket_id: id,
        status: "received",
        message: "Your message has been logged. Our support team will review it shortly.",
      },
      201
    );
  });

  // --- Auth & Account ---
  app.post("/auth/signup", async (c) => {
    const sql = getSql(c.env);
    await ensureNeonSchema(sql, c.env.DATABASE_URL);
    await enforcePersistentRateLimit(sql, "auth", getClientIp(c), Number(c.env.RATE_LIMIT_AUTH_PER_MIN || "20"));
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const fullName = (body?.full_name || "").trim();
    const email = (body?.email || "").trim().toLowerCase();
    const password = body?.password || "";
    if (fullName.length < 2 || !isValidEmail(email) || password.length < 8 || password.length > 128) {
      throw new HttpError(422, "Provide full name (min 2 chars), valid email, and password (8-128 chars).");
    }
    const existing = (await sql`SELECT id FROM users WHERE email = ${email} LIMIT 1`) as Array<{ id: string }>;
    if (existing.length) throw new HttpError(409, "An account with this email already exists.");

    const uid = crypto.randomUUID();
    const pwdHash = await hashPasswordWithNeon(sql, password);
    const now = new Date().toISOString();
    const inserted = (await sql`
      INSERT INTO users (id, full_name, email, password_hash, role, default_transcription_language, default_summary_language, created_at, updated_at)
      VALUES (${uid}, ${fullName.slice(0, 120)}, ${email}, ${pwdHash}, 'user', 'auto', 'English', ${now}::timestamptz, ${now}::timestamptz)
      RETURNING *
    `) as UserRecord[];
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${uid}, ${null}, 'account_created', 'Registered BayaanAI workspace account', ${now}::timestamptz)
    `;
    const token = await createAccessToken(uid, email, c.env);
    return c.json({ access_token: token, token_type: "bearer", user: userOut(inserted[0]) }, 201);
  });

  app.post("/auth/login", async (c) => {
    const sql = getSql(c.env);
    await ensureNeonSchema(sql, c.env.DATABASE_URL);
    await enforcePersistentRateLimit(sql, "auth", getClientIp(c), Number(c.env.RATE_LIMIT_AUTH_PER_MIN || "20"));
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const email = (body?.email || "").trim().toLowerCase();
    const password = body?.password || "";
    if (!email || !password) throw new HttpError(401, "Invalid email or password.");

    const rows = (await sql`SELECT * FROM users WHERE email = ${email} LIMIT 1`) as UserRecord[];
    if (!rows.length || !(await verifyPasswordWithNeon(sql, password, rows[0].password_hash))) {
      throw new HttpError(401, "Invalid email or password.");
    }
    const token = await createAccessToken(rows[0].id, rows[0].email, c.env);
    return c.json({ access_token: token, token_type: "bearer", user: userOut(rows[0]) });
  });

  app.get("/auth/me", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    return c.json(userOut(user));
  });

  app.patch("/auth/profile", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const fullName = (body?.full_name || "").trim();
    if (fullName.length < 2) throw new HttpError(422, "Full name must be at least 2 characters.");
    const sttLang = (body?.default_transcription_language || "auto").trim().slice(0, 32);
    const sumLang = (body?.default_summary_language || "English").trim().slice(0, 64);
    const now = new Date().toISOString();
    const updated = (await sql`
      UPDATE users
      SET full_name = ${fullName.slice(0, 120)},
          default_transcription_language = ${sttLang},
          default_summary_language = ${sumLang},
          updated_at = ${now}::timestamptz
      WHERE id = ${user.id}
      RETURNING *
    `) as UserRecord[];
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${null}, 'profile_updated', 'Updated account profile and language preferences.', ${now}::timestamptz)
    `;
    return c.json(userOut(updated[0]));
  });

  app.post("/auth/change-password", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const currentPassword = body?.current_password || "";
    const newPassword = body?.new_password || "";
    if (newPassword.length < 8 || newPassword.length > 128) {
      throw new HttpError(422, "New password must be 8-128 characters.");
    }
    if (!(await verifyPasswordWithNeon(sql, currentPassword, user.password_hash))) {
      throw new HttpError(400, "Current password is incorrect.");
    }
    const newHash = await hashPasswordWithNeon(sql, newPassword);
    const now = new Date().toISOString();
    await sql`UPDATE users SET password_hash = ${newHash}, updated_at = ${now}::timestamptz WHERE id = ${user.id}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${null}, 'password_changed', 'Account password updated.', ${now}::timestamptz)
    `;
    return c.json({ updated: true, message: "Password changed successfully." });
  });

  app.delete("/auth/account", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const files = (await sql`SELECT storage_path FROM uploaded_files WHERE user_id = ${user.id}`) as Array<{
      storage_path: string;
    }>;
    await deleteStoredMedia(
      files.map((f) => f.storage_path),
      c.env
    );
    await sql`DELETE FROM users WHERE id = ${user.id}`;
    return c.json({ deleted: true });
  });

  // --- Dashboard & Projects ---
  app.get("/dashboard/stats", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);

    const rows = (await sql`
      SELECT p.*, uf.original_filename, uf.file_size_bytes, uf.media_kind,
             t.edited_text,
             (SELECT COUNT(*) FROM summaries s WHERE s.project_id = p.id) AS summary_count
      FROM projects p
      LEFT JOIN uploaded_files uf ON uf.project_id = p.id
      LEFT JOIN transcripts t ON t.project_id = p.id
      WHERE p.user_id = ${user.id}
      ORDER BY p.created_at DESC
    `) as Array<Record<string, any>>;

    const exportsCntRows = (await sql`
      SELECT COUNT(*)::int AS cnt FROM export_history WHERE user_id = ${user.id}
    `) as Array<{ cnt: number }>;

    const logs = (await sql`
      SELECT id, project_id, action, details, created_at
      FROM activity_logs
      WHERE user_id = ${user.id}
      ORDER BY created_at DESC
      LIMIT 12
    `) as Array<Record<string, any>>;

    const completedTranscriptions = rows.filter((r) =>
      ["transcribed", "edited", "summarized"].includes(String(r.status))
    ).length;
    const generatedSummaries = rows.filter((r) => Number(r.summary_count || 0) > 0).length;
    const totalDuration = Math.round(rows.reduce((acc, r) => acc + Number(r.duration_seconds || 0), 0) * 10) / 10;

    return c.json({
      total_recordings: rows.length,
      completed_transcriptions: completedTranscriptions,
      generated_summaries: generatedSummaries,
      total_exports: Number(exportsCntRows[0]?.cnt || 0),
      total_duration_seconds: totalDuration,
      recent_projects: rows.slice(0, 6).map((r) => ({
        id: r.id,
        title: r.title,
        filename: r.original_filename || r.title,
        source_type: r.source_type,
        status: r.status,
        language: r.language,
        detected_language: r.detected_language,
        duration_seconds: r.duration_seconds,
        file_size_bytes: Number(r.file_size_bytes || 0),
        media_kind: r.media_kind || "audio",
        preview: (r.edited_text || "").slice(0, 160),
        has_transcript: Boolean((r.edited_text || "").trim()),
        has_media: Boolean(r.original_filename),
        has_summary: Number(r.summary_count || 0) > 0,
        created_at: new Date(r.created_at).toISOString(),
        updated_at: new Date(r.updated_at).toISOString(),
        created: new Date(r.created_at).toISOString(),
      })),
      activity: logs.map((l) => ({
        id: l.id,
        project_id: l.project_id,
        action: l.action,
        details: l.details,
        created_at: new Date(l.created_at).toISOString(),
      })),
    });
  });

  app.get("/projects", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const q = (c.req.query("q") || "").trim().toLowerCase();
    const statusFilter = (c.req.query("status") || "all").trim();
    const langFilter = (c.req.query("language") || "all").trim();
    const sourceFilter = (c.req.query("source_type") || "all").trim();

    let rows = (await sql`
      SELECT p.*, uf.original_filename, uf.file_size_bytes, uf.media_kind,
             t.edited_text,
             (SELECT COUNT(*) FROM summaries s WHERE s.project_id = p.id) AS summary_count
      FROM projects p
      LEFT JOIN uploaded_files uf ON uf.project_id = p.id
      LEFT JOIN transcripts t ON t.project_id = p.id
      WHERE p.user_id = ${user.id}
      ORDER BY p.created_at DESC
    `) as Array<Record<string, any>>;

    if (statusFilter && statusFilter !== "all") rows = rows.filter((r) => r.status === statusFilter);
    if (langFilter && langFilter !== "all") {
      rows = rows.filter((r) => r.language === langFilter || r.detected_language === langFilter);
    }
    if (sourceFilter && sourceFilter !== "all") rows = rows.filter((r) => r.source_type === sourceFilter);
    if (q) {
      rows = rows.filter(
        (r) =>
          String(r.title || "").toLowerCase().includes(q) ||
          String(r.original_filename || "").toLowerCase().includes(q) ||
          String(r.edited_text || "").toLowerCase().includes(q)
      );
    }

    return c.json(
      rows.map((r) => ({
        id: r.id,
        title: r.title,
        filename: r.original_filename || r.title,
        source_type: r.source_type,
        status: r.status,
        language: r.language,
        detected_language: r.detected_language,
        duration_seconds: r.duration_seconds,
        file_size_bytes: Number(r.file_size_bytes || 0),
        media_kind: r.media_kind || "audio",
        preview: (r.edited_text || "").slice(0, 160),
        has_transcript: Boolean((r.edited_text || "").trim()),
        has_media: Boolean(r.original_filename),
        has_summary: Number(r.summary_count || 0) > 0,
        created_at: new Date(r.created_at).toISOString(),
        updated_at: new Date(r.updated_at).toISOString(),
        created: new Date(r.created_at).toISOString(),
      }))
    );
  });

  // Step 1 of direct browser -> Supabase signed upload
  app.post("/projects/upload-init", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    if (!usesSupabaseStorage(c.env)) {
      throw new HttpError(503, "Persistent Supabase Storage is not configured.");
    }

    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;
    const origName = String(body?.filename || "recording.mp3").split(/[\\/]/).pop() || "recording.mp3";
    const ext = getExtension(origName);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new HttpError(400, `Unsupported audio/video format '${ext}'.`);
    }
    const sizeBytes = Number(body?.file_size_bytes || 0);
    const maxMb = getMaxUploadMb(c.env);
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      throw new HttpError(400, "Uploaded file is empty.");
    }
    if (sizeBytes > maxMb * 1024 * 1024) {
      throw new HttpError(413, `Maximum upload size on cloud free tier is ${maxMb} MB.`);
    }
    if (body?.header_b64) {
      const bin = atob(String(body.header_b64));
      const headBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) headBytes[i] = bin.charCodeAt(i);
      validateMagicHeaderBytes(headBytes);
    }

    const pid = crypto.randomUUID();
    const storedName = `${pid}${ext}`;
    const objectKey = `${user.id}/${storedName}`;
    const { signedUrl, storageUri } = await createSignedUploadUrl(objectKey, c.env);

    const sourceTypeRaw = String(body?.source_type || "lecture").toLowerCase();
    const cleanSourceType = ["lecture", "meeting", "interview", "other"].includes(sourceTypeRaw)
      ? sourceTypeRaw
      : "lecture";
    const stem = origName.replace(/\.[^/.]+$/, "");
    const cleanTitle = (String(body?.title || stem).trim() || origName).slice(0, 255);
    const language = String(body?.language || "auto").trim().slice(0, 32) || "auto";
    const mime = String(body?.content_type || "").trim() || guessMimeType(origName);
    const mediaKind = detectMediaKind(ext);
    const durationSeconds = body?.duration_seconds != null ? Number(body.duration_seconds) : null;
    const now = new Date().toISOString();

    await sql`
      INSERT INTO projects (id, user_id, title, source_type, status, language, duration_seconds, created_at, updated_at)
      VALUES (${pid}, ${user.id}, ${cleanTitle}, ${cleanSourceType}, 'uploading', ${language}, ${durationSeconds}, ${now}::timestamptz, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO uploaded_files (id, project_id, user_id, original_filename, stored_filename, storage_path, mime_type, file_size_bytes, media_kind, duration_seconds, created_at)
      VALUES (${crypto.randomUUID()}, ${pid}, ${user.id}, ${origName.slice(0, 255)}, ${storedName}, ${storageUri}, ${mime.slice(0, 120)}, ${Math.round(sizeBytes)}, ${mediaKind}, ${durationSeconds}, ${now}::timestamptz)
    `;

    return c.json({
      id: pid,
      project_id: pid,
      signed_url: signedUrl,
      storage_uri: storageUri,
      filename: origName,
      mime_type: mime,
      max_upload_mb: maxMb,
    });
  });

  app.post("/projects/:pid/upload-complete", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const bundle = await getOwnedProjectBundle(sql, pid, user.id);
    if (!bundle.uploaded_file) throw new HttpError(404, "Uploaded media record not found.");

    try {
      await verifyStoredAudioObject(bundle.uploaded_file.storage_path, c.env);
    } catch (err) {
      await deleteStoredMedia([bundle.uploaded_file.storage_path], c.env);
      await sql`DELETE FROM projects WHERE id = ${pid} AND user_id = ${user.id}`;
      throw err;
    }

    const now = new Date().toISOString();
    await sql`UPDATE projects SET status = 'uploaded', updated_at = ${now}::timestamptz WHERE id = ${pid}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'recording_uploaded', ${`Uploaded ${bundle.uploaded_file.original_filename} (${(Number(bundle.uploaded_file.file_size_bytes || 0) / (1024 * 1024)).toFixed(2)} MB)`}, ${now}::timestamptz)
    `;

    return c.json({
      id: pid,
      title: bundle.project.title,
      filename: bundle.uploaded_file.original_filename,
      status: "uploaded",
      duration_seconds: bundle.project.duration_seconds,
      file_size_bytes: Number(bundle.uploaded_file.file_size_bytes || 0),
      media_kind: bundle.uploaded_file.media_kind,
    });
  });

  // Fallback multipart upload for <=25 MB files & API clients
  app.post("/projects/upload", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    if (!usesSupabaseStorage(c.env)) {
      throw new HttpError(503, "Persistent Supabase Storage is not configured.");
    }
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw new HttpError(400, "Missing media file in form upload.");

    const origName = (file.name || "recording.mp3").split(/[\\/]/).pop() || "recording.mp3";
    const ext = getExtension(origName);
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      throw new HttpError(400, `Unsupported audio/video format '${ext}'.`);
    }
    const maxMb = getMaxUploadMb(c.env);
    if (file.size === 0) throw new HttpError(400, "Uploaded file is empty.");
    if (file.size > maxMb * 1024 * 1024) {
      throw new HttpError(413, `Maximum upload size is ${maxMb} MB.`);
    }

    const bytes = await file.arrayBuffer();
    validateMagicHeaderBytes(new Uint8Array(bytes.slice(0, 64)));

    const pid = crypto.randomUUID();
    const storedName = `${pid}${ext}`;
    const mime = file.type || guessMimeType(origName);
    const storageUri = await uploadBytesToSupabase(bytes, `${user.id}/${storedName}`, mime, c.env);

    const sourceTypeRaw = String(form.get("source_type") || "lecture").toLowerCase();
    const cleanSourceType = ["lecture", "meeting", "interview", "other"].includes(sourceTypeRaw)
      ? sourceTypeRaw
      : "lecture";
    const cleanTitle = (String(form.get("title") || origName.replace(/\.[^/.]+$/, "")).trim() || origName).slice(0, 255);
    const language = String(form.get("language") || "auto").trim().slice(0, 32) || "auto";
    const mediaKind = detectMediaKind(ext);
    const now = new Date().toISOString();

    await sql`
      INSERT INTO projects (id, user_id, title, source_type, status, language, created_at, updated_at)
      VALUES (${pid}, ${user.id}, ${cleanTitle}, ${cleanSourceType}, 'uploaded', ${language}, ${now}::timestamptz, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO uploaded_files (id, project_id, user_id, original_filename, stored_filename, storage_path, mime_type, file_size_bytes, media_kind, created_at)
      VALUES (${crypto.randomUUID()}, ${pid}, ${user.id}, ${origName.slice(0, 255)}, ${storedName}, ${storageUri}, ${mime.slice(0, 120)}, ${file.size}, ${mediaKind}, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'recording_uploaded', ${`Uploaded ${origName} (${(file.size / (1024 * 1024)).toFixed(2)} MB)`}, ${now}::timestamptz)
    `;

    return c.json({
      id: pid,
      title: cleanTitle,
      filename: origName,
      status: "uploaded",
      duration_seconds: null,
      file_size_bytes: file.size,
      media_kind: mediaKind,
    });
  });

  app.post("/projects/text", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const textClean = (body?.text || "").trim();
    if (!textClean || textClean.length > 50000) {
      throw new HttpError(422, "Provide between 1 and 50,000 characters of text.");
    }
    const cleanTitle = (body?.title || "Text Project").trim().slice(0, 255) || "Text Project";
    const sourceType = ["text", "lecture", "meeting", "interview", "other"].includes(body?.source_type || "")
      ? (body?.source_type as string)
      : "text";
    const language = (body?.language || "auto").trim().slice(0, 32) || "auto";
    const wordCount = textClean.split(/\s+/).filter(Boolean).length;

    const pid = crypto.randomUUID();
    const tid = crypto.randomUUID();
    const now = new Date().toISOString();

    await sql`
      INSERT INTO projects (id, user_id, title, source_type, status, language, created_at, updated_at)
      VALUES (${pid}, ${user.id}, ${cleanTitle}, ${sourceType}, ${"edited"}, ${language}, ${now}::timestamptz, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO transcripts (id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at)
      VALUES (${tid}, ${pid}, ${textClean}, ${textClean}, ${language}, ${"mixed"}, ${wordCount}, ${"text-input"}, ${now}::timestamptz, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'text_project_created', ${`Created text project '${cleanTitle}' (${wordCount} words)`}, ${now}::timestamptz)
    `;

    return c.json(
      {
        id: pid,
        title: cleanTitle,
        filename: cleanTitle,
        source_type: sourceType,
        status: "edited",
        language,
        detected_language: null,
        duration_seconds: null,
        file_size_bytes: 0,
        media_kind: "audio",
        preview: textClean.slice(0, 160),
        has_transcript: true,
        has_media: false,
        has_summary: false,
        created_at: now,
        updated_at: now,
        created: now,
        media_token: null,
        error_message: null,
        uploaded_file: null,
        transcript: textClean,
        transcript_detail: {
          id: tid,
          original_text: textClean,
          edited_text: textClean,
          language,
          script_mode: "mixed",
          word_count: wordCount,
          engine_used: "text-input",
          updated_at: now,
        },
        segments: [],
        summary: "",
        summary_detail: null,
        action_items: [],
        exports: [],
      },
      201
    );
  });

  app.get("/projects/:pid", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const mediaToken = b.uploaded_file ? await createMediaToken(user.id, pid, c.env) : null;
    const p = b.project;
    const s = b.latest_summary;

    return c.json({
      id: p.id,
      title: p.title,
      filename: b.uploaded_file?.original_filename || p.title,
      source_type: p.source_type,
      status: p.status,
      language: p.language,
      detected_language: p.detected_language,
      duration_seconds: p.duration_seconds,
      file_size_bytes: Number(b.uploaded_file?.file_size_bytes || 0),
      media_kind: b.uploaded_file?.media_kind || "audio",
      preview: (b.transcript?.edited_text || "").slice(0, 160),
      has_transcript: Boolean((b.transcript?.edited_text || "").trim()),
      has_media: Boolean(b.uploaded_file),
      has_summary: Boolean(s),
      created_at: new Date(p.created_at).toISOString(),
      updated_at: new Date(p.updated_at).toISOString(),
      created: new Date(p.created_at).toISOString(),
      media_token: mediaToken,
      error_message: p.error_message,
      uploaded_file: b.uploaded_file
        ? {
            id: b.uploaded_file.id,
            original_filename: b.uploaded_file.original_filename,
            mime_type: b.uploaded_file.mime_type,
            file_size_bytes: Number(b.uploaded_file.file_size_bytes || 0),
            media_kind: b.uploaded_file.media_kind,
            duration_seconds: b.uploaded_file.duration_seconds,
          }
        : null,
      transcript: b.transcript?.edited_text || "",
      transcript_detail: b.transcript
        ? {
            id: b.transcript.id,
            original_text: b.transcript.original_text,
            edited_text: b.transcript.edited_text,
            language: b.transcript.language,
            script_mode: b.transcript.script_mode,
            word_count: b.transcript.word_count,
            engine_used: b.transcript.engine_used,
            updated_at: new Date(b.transcript.updated_at).toISOString(),
          }
        : null,
      segments: b.segments.map((seg) => ({
        id: seg.id,
        segment_index: seg.segment_index,
        start_time: seg.start_time,
        end_time: seg.end_time,
        speaker: seg.speaker,
        language_label: seg.language_label,
        text: seg.text,
        words: safeSegmentsJson(seg.words_json),
      })),
      summary: s?.raw_markdown || "",
      summary_detail: s
        ? {
            id: s.id,
            summary_language: s.summary_language,
            detail_level: s.detail_level,
            preset_mode: s.preset_mode,
            short_summary: s.short_summary,
            medium_summary: s.medium_summary,
            detailed_summary: s.detailed_summary,
            main_ideas: safeJsonList(s.main_ideas_json),
            important_points: safeJsonList(s.important_points_json),
            lecture_notes: s.lecture_notes,
            meeting_minutes: s.meeting_minutes,
            decisions: safeJsonList(s.decisions_json),
            keywords: safeJsonList(s.keywords_json),
            raw_markdown: s.raw_markdown,
            provider_used: s.provider_used,
            model_used: s.model_used,
            created_at: new Date(s.created_at).toISOString(),
          }
        : null,
      action_items: b.action_items.map((a) => ({
        id: a.id,
        title: a.title,
        owner: a.owner,
        due_date: a.due_date,
        priority: a.priority,
        completed: Boolean(a.completed),
        created_at: new Date(a.created_at).toISOString(),
      })),
      exports: b.exports.map((e) => ({
        id: e.id,
        format: e.format,
        filename: e.filename,
        file_size_bytes: Number(e.file_size_bytes || 0),
        created_at: new Date(e.created_at).toISOString(),
      })),
    });
  });

  app.patch("/projects/:pid", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, string> | null;
    const title = body?.title !== undefined ? body.title.trim().slice(0, 255) || b.project.title : b.project.title;
    const sourceType =
      body?.source_type && ["text", "lecture", "meeting", "interview", "other"].includes(body.source_type)
        ? body.source_type
        : b.project.source_type;
    const language = body?.language !== undefined ? body.language.trim().slice(0, 32) : b.project.language;
    const now = new Date().toISOString();
    await sql`
      UPDATE projects SET title = ${title}, source_type = ${sourceType}, language = ${language}, updated_at = ${now}::timestamptz
      WHERE id = ${pid} AND user_id = ${user.id}
    `;
    return c.json({ id: pid, title, source_type: sourceType, language });
  });

  app.delete("/projects/:pid", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const filename = b.uploaded_file?.original_filename || b.project.title;
    if (b.uploaded_file?.storage_path) {
      await deleteStoredMedia([b.uploaded_file.storage_path], c.env);
    }
    await sql`DELETE FROM projects WHERE id = ${pid} AND user_id = ${user.id}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${null}, 'project_deleted', ${`Deleted recording and workspace data for '${filename}'`}, ${new Date().toISOString()}::timestamptz)
    `;
    return c.json({ deleted: true, id: pid });
  });

  app.get("/projects/:pid/media", async (c) => {
    const sql = getSql(c.env);
    const pid = c.req.param("pid");
    const user = await requireMediaUser(c, sql, pid);
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    if (!b.uploaded_file) throw new HttpError(404, "No media file attached to this project.");
    return proxyRangeMediaResponse(c.req.raw, b.uploaded_file.storage_path, b.uploaded_file.mime_type, c.env);
  });

  // --- Studio: Transcribe, Edit, Script Conversion, Translate, Summarize, Actions, Exports ---
  app.post("/projects/:pid/transcribe", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    if (!b.uploaded_file) throw new HttpError(404, "Uploaded media file not found.");

    const targetLang = (c.req.query("language") || b.project.language || "auto").trim();
    if (!(c.env.GROQ_API_KEY || "").trim()) {
      const msg = "Speech-to-Text engine unavailable: GROQ_API_KEY is not configured.";
      await sql`UPDATE projects SET status = 'failed', error_message = ${msg} WHERE id = ${pid}`;
      throw new HttpError(503, msg);
    }

    await sql`UPDATE projects SET status = 'transcribing', error_message = NULL WHERE id = ${pid}`;

    let stt;
    try {
      const mediaBytes = await fetchStoredMediaBytes(b.uploaded_file.storage_path, c.env);
      stt = await transcribeWithGroqWhisper(
        mediaBytes,
        b.uploaded_file.original_filename || b.uploaded_file.stored_filename || "audio.mp3",
        b.uploaded_file.mime_type,
        targetLang,
        c.env
      );
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      await sql`UPDATE projects SET status = 'failed', error_message = ${detail.slice(0, 500)} WHERE id = ${pid}`;
      await sql`
        INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
        VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'transcription_failed', ${detail.slice(0, 250)}, ${new Date().toISOString()}::timestamptz)
      `;
      throw err;
    }

    let finalText = stt.transcript_text;
    let scriptMode = stt.script_mode;
    let warning: string | null = null;
    if (targetLang === "roman-ur" && finalText.trim()) {
      try {
        const conv = await convertTranscriptScript(finalText, "roman_urdu", c.env);
        finalText = conv.transcript;
        scriptMode = "roman";
      } catch {
        warning = "Transcribed in Urdu/English script; Roman Urdu LLM conversion temporarily unavailable.";
      }
    }

    const now = new Date().toISOString();
    const wordCount = finalText.trim() ? finalText.trim().split(/\s+/).length : 0;
    let transcriptId: string;
    if (b.transcript) {
      transcriptId = b.transcript.id;
      await sql`
        UPDATE transcripts
        SET original_text = ${finalText}, edited_text = ${finalText}, language = ${stt.detected_language},
            script_mode = ${scriptMode}, word_count = ${wordCount}, engine_used = ${stt.engine_used},
            updated_at = ${now}::timestamptz
        WHERE id = ${transcriptId}
      `;
    } else {
      transcriptId = crypto.randomUUID();
      await sql`
        INSERT INTO transcripts (id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at)
        VALUES (${transcriptId}, ${pid}, ${finalText}, ${finalText}, ${stt.detected_language}, ${scriptMode}, ${wordCount}, ${stt.engine_used}, ${now}::timestamptz, ${now}::timestamptz)
      `;
    }

    await sql`DELETE FROM transcript_segments WHERE project_id = ${pid}`;
    for (const seg of stt.segments) {
      await sql`
        INSERT INTO transcript_segments (id, transcript_id, project_id, segment_index, start_time, end_time, speaker, language_label, text, words_json)
        VALUES (${crypto.randomUUID()}, ${transcriptId}, ${pid}, ${seg.segment_index}, ${seg.start_time}, ${seg.end_time}, ${seg.speaker}, ${seg.language_label}, ${seg.text}, ${JSON.stringify(seg.words)})
      `;
    }

    const dur = stt.duration_seconds ?? b.project.duration_seconds;
    await sql`
      UPDATE projects
      SET language = ${targetLang}, detected_language = ${stt.detected_language},
          duration_seconds = ${dur}, status = 'transcribed', error_message = NULL, updated_at = ${now}::timestamptz
      WHERE id = ${pid}
    `;
    if (stt.duration_seconds && !b.uploaded_file.duration_seconds) {
      await sql`UPDATE uploaded_files SET duration_seconds = ${stt.duration_seconds} WHERE project_id = ${pid}`;
    }
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'transcription_completed', ${`Transcribed with ${stt.engine_used} (detected: ${stt.detected_language})`}, ${now}::timestamptz)
    `;

    return c.json({
      status: "transcribed",
      project_id: pid,
      transcript: finalText,
      language: stt.detected_language,
      engine_used: stt.engine_used,
      segments_count: stt.segments.length,
      warning,
    });
  });

  app.patch("/projects/:pid/transcript", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;
    if (!body || typeof body.transcript !== "string") {
      throw new HttpError(422, "Missing transcript text.");
    }
    const text = body.transcript;
    const wordCount = text.trim() ? text.trim().split(/\s+/).length : 0;
    const now = new Date().toISOString();

    let transcriptId: string;
    if (b.transcript) {
      transcriptId = b.transcript.id;
      const scriptMode = body.script_mode || b.transcript.script_mode;
      await sql`
        UPDATE transcripts SET edited_text = ${text}, word_count = ${wordCount}, script_mode = ${scriptMode}, updated_at = ${now}::timestamptz
        WHERE id = ${transcriptId}
      `;
    } else {
      transcriptId = crypto.randomUUID();
      await sql`
        INSERT INTO transcripts (id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at)
        VALUES (${transcriptId}, ${pid}, ${text}, ${text}, ${b.project.language}, ${body.script_mode || "mixed"}, ${wordCount}, 'manual', ${now}::timestamptz, ${now}::timestamptz)
      `;
    }

    if (Array.isArray(body.segments)) {
      await sql`DELETE FROM transcript_segments WHERE project_id = ${pid}`;
      for (let i = 0; i < body.segments.length; i += 1) {
        const seg = body.segments[i];
        await sql`
          INSERT INTO transcript_segments (id, transcript_id, project_id, segment_index, start_time, end_time, speaker, language_label, text, words_json)
          VALUES (${crypto.randomUUID()}, ${transcriptId}, ${pid}, ${seg.segment_index ?? i}, ${Number(seg.start_time || 0)}, ${Number(seg.end_time || 0)}, ${String(seg.speaker || "Speaker 1").slice(0, 64)}, ${String(seg.language_label || "ur-en").slice(0, 32)}, ${String(seg.text || "")}, ${JSON.stringify(seg.words || [])})
        `;
      }
    }

    await sql`UPDATE projects SET status = 'edited', updated_at = ${now}::timestamptz WHERE id = ${pid}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'transcript_edited', 'Saved edited transcript.', ${now}::timestamptz)
    `;
    return c.json({ saved: true, word_count: wordCount });
  });

  app.post("/projects/:pid/transcript/restore", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    if (!b.transcript || !String(b.transcript.original_text || "").trim()) {
      throw new HttpError(404, "No original generated transcript available to restore.");
    }
    const orig = String(b.transcript.original_text);
    const wordCount = orig.trim().split(/\s+/).length;
    const now = new Date().toISOString();
    await sql`
      UPDATE transcripts SET edited_text = ${orig}, script_mode = 'mixed', word_count = ${wordCount}, updated_at = ${now}::timestamptz
      WHERE id = ${b.transcript.id}
    `;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'transcript_restored', 'Restored original generated transcript.', ${now}::timestamptz)
    `;
    return c.json({ transcript: orig, word_count: wordCount });
  });

  app.post("/projects/:pid/transcript/convert-script", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, string | null> | null;
    const sourceText = ((body?.text !== undefined && body?.text !== null ? body.text : b.transcript?.edited_text) || "").trim();
    if (!sourceText) throw new HttpError(400, "No transcript text available to convert.");

    const target = body?.target_script === "roman_urdu" ? "roman_urdu" : "native_urdu";
    const conv = await convertTranscriptScript(sourceText, target, c.env);
    const scriptMode = target === "roman_urdu" ? "roman" : "native";
    const now = new Date().toISOString();

    if (b.transcript) {
      const wc = conv.transcript.trim() ? conv.transcript.trim().split(/\s+/).length : 0;
      await sql`
        UPDATE transcripts SET edited_text = ${conv.transcript}, script_mode = ${scriptMode}, word_count = ${wc}, updated_at = ${now}::timestamptz
        WHERE id = ${b.transcript.id}
      `;
    }
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'script_converted', ${`Converted transcript script to ${target} via ${conv.provider}:${conv.model}`}, ${now}::timestamptz)
    `;
    return c.json({
      transcript: conv.transcript,
      script_mode: scriptMode,
      provider_used: conv.provider,
      model_used: conv.model,
    });
  });

  app.post("/projects/:pid/transcript/translate", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, string | null> | null;
    const targetLanguage = (body?.target_language || "en").trim();
    const sourceText = ((body?.text !== undefined && body?.text !== null ? body.text : b.transcript?.edited_text) || "").trim();
    if (!sourceText) throw new HttpError(400, "No transcript text available to translate.");

    const tr = await translateTranscript(sourceText, targetLanguage, c.env);
    const now = new Date().toISOString();
    if (b.transcript) {
      const wc = tr.transcript.trim() ? tr.transcript.trim().split(/\s+/).length : 0;
      await sql`
        UPDATE transcripts SET edited_text = ${tr.transcript}, language = ${targetLanguage}, script_mode = 'native', word_count = ${wc}, updated_at = ${now}::timestamptz
        WHERE id = ${b.transcript.id}
      `;
    }
    await sql`UPDATE projects SET detected_language = ${targetLanguage}, updated_at = ${now}::timestamptz WHERE id = ${pid}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'transcript_translated', ${`Translated transcript to ${targetLanguage} via ${tr.provider}:${tr.model}`}, ${now}::timestamptz)
    `;
    return c.json({
      transcript: tr.transcript,
      target_language: targetLanguage,
      provider_used: tr.provider,
      model_used: tr.model,
    });
  });

  app.post("/projects/:pid/summarize", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, string | null> | null;
    const summaryLanguage = (body?.language || "English").trim().slice(0, 64);
    const style = (body?.style || "Detailed").trim().slice(0, 32);
    const presetMode = (body?.preset_mode || "Comprehensive").trim().slice(0, 64);
    const sourceText = ((body?.transcript && body.transcript.trim()) || b.transcript?.edited_text || "").trim();

    if (!sourceText) {
      throw new HttpError(400, "Generate or enter a transcript before running AI summarization.");
    }

    const now = new Date().toISOString();
    if (!b.transcript) {
      const wc = sourceText.split(/\s+/).length;
      await sql`
        INSERT INTO transcripts (id, project_id, original_text, edited_text, language, script_mode, word_count, engine_used, created_at, updated_at)
        VALUES (${crypto.randomUUID()}, ${pid}, ${sourceText}, ${sourceText}, ${b.project.detected_language || b.project.language}, 'mixed', ${wc}, 'manual', ${now}::timestamptz, ${now}::timestamptz)
      `;
    }

    const res = await generateStructuredSummary({
      transcriptText: sourceText,
      summaryLanguage,
      detailLevel: style,
      presetMode,
      env: c.env,
    });

    const summaryId = crypto.randomUUID();
    await sql`
      INSERT INTO summaries (
        id, project_id, summary_language, detail_level, preset_mode,
        short_summary, medium_summary, detailed_summary,
        main_ideas_json, important_points_json, lecture_notes, meeting_minutes,
        decisions_json, keywords_json, raw_markdown, provider_used, model_used,
        created_at, updated_at
      ) VALUES (
        ${summaryId}, ${pid}, ${summaryLanguage}, ${style}, ${presetMode},
        ${res.short_summary}, ${res.medium_summary}, ${res.detailed_summary},
        ${JSON.stringify(res.main_ideas)}, ${JSON.stringify(res.important_points)}, ${res.lecture_notes}, ${res.meeting_minutes},
        ${JSON.stringify(res.decisions)}, ${JSON.stringify(res.keywords)}, ${res.raw_markdown}, ${res.provider_used}, ${res.model_used},
        ${now}::timestamptz, ${now}::timestamptz
      )
    `;

    const createdActions = [];
    for (const item of res.action_items) {
      const aid = crypto.randomUUID();
      await sql`
        INSERT INTO action_items (id, project_id, summary_id, title, owner, due_date, priority, completed, created_at)
        VALUES (${aid}, ${pid}, ${summaryId}, ${item.title}, ${item.owner}, ${item.due_date}, ${item.priority}, false, ${now}::timestamptz)
      `;
      createdActions.push({ id: aid, ...item, completed: false });
    }

    await sql`UPDATE projects SET status = 'summarized', updated_at = ${now}::timestamptz WHERE id = ${pid}`;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'summary_generated', ${`Generated ${presetMode} summary in ${summaryLanguage} via ${res.provider_used}:${res.model_used}`}, ${now}::timestamptz)
    `;

    return c.json({
      summary: res.raw_markdown,
      summary_detail: {
        id: summaryId,
        summary_language: summaryLanguage,
        detail_level: style,
        preset_mode: presetMode,
        short_summary: res.short_summary,
        medium_summary: res.medium_summary,
        detailed_summary: res.detailed_summary,
        main_ideas: res.main_ideas,
        important_points: res.important_points,
        lecture_notes: res.lecture_notes,
        meeting_minutes: res.meeting_minutes,
        decisions: res.decisions,
        keywords: res.keywords,
        raw_markdown: res.raw_markdown,
        provider_used: res.provider_used,
        model_used: res.model_used,
        created_at: now,
      },
      action_items: createdActions,
    });
  });

  app.post("/projects/:pid/action-items", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, string | null> | null;
    const title = (body?.title || "").trim();
    if (!title) throw new HttpError(422, "Action item title is required.");
    const owner = (body?.owner || "Unassigned").trim().slice(0, 120) || "Unassigned";
    const dueDate = body?.due_date ? body.due_date.trim().slice(0, 64) : null;
    const prioRaw = (body?.priority || "medium").toLowerCase();
    const priority = ["high", "medium", "low"].includes(prioRaw) ? prioRaw : "medium";
    const aid = crypto.randomUUID();
    const now = new Date().toISOString();

    await sql`
      INSERT INTO action_items (id, project_id, summary_id, title, owner, due_date, priority, completed, created_at)
      VALUES (${aid}, ${pid}, ${b.latest_summary?.id || null}, ${title.slice(0, 500)}, ${owner}, ${dueDate}, ${priority}, false, ${now}::timestamptz)
    `;
    return c.json({ id: aid, title, owner, due_date: dueDate, priority, completed: false, created_at: now });
  });

  app.patch("/projects/:pid/action-items/:itemId", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const itemId = c.req.param("itemId");
    await getOwnedProjectBundle(sql, pid, user.id);
    const rows = (await sql`SELECT * FROM action_items WHERE id = ${itemId} AND project_id = ${pid} LIMIT 1`) as Array<
      Record<string, any>
    >;
    if (!rows.length) throw new HttpError(404, "Action item not found.");
    const existing = rows[0];
    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;

    const title = body?.title !== undefined ? String(body.title).trim().slice(0, 500) : existing.title;
    const owner = body?.owner !== undefined ? String(body.owner).trim().slice(0, 120) || "Unassigned" : existing.owner;
    const dueDate = body?.due_date !== undefined ? (body.due_date ? String(body.due_date).trim().slice(0, 64) : null) : existing.due_date;
    const prioRaw = body?.priority !== undefined ? String(body.priority).toLowerCase() : existing.priority;
    const priority = ["high", "medium", "low"].includes(prioRaw) ? prioRaw : existing.priority;
    const completed = body?.completed !== undefined ? Boolean(body.completed) : Boolean(existing.completed);

    await sql`
      UPDATE action_items SET title = ${title}, owner = ${owner}, due_date = ${dueDate}, priority = ${priority}, completed = ${completed}
      WHERE id = ${itemId} AND project_id = ${pid}
    `;
    return c.json({ id: itemId, title, owner, due_date: dueDate, priority, completed });
  });

  app.delete("/projects/:pid/action-items/:itemId", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const itemId = c.req.param("itemId");
    await getOwnedProjectBundle(sql, pid, user.id);
    const deleted = (await sql`
      DELETE FROM action_items WHERE id = ${itemId} AND project_id = ${pid} RETURNING id
    `) as Array<{ id: string }>;
    if (!deleted.length) throw new HttpError(404, "Action item not found.");
    return c.json({ deleted: true });
  });

  app.post("/projects/:pid/exports/record", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    await getOwnedProjectBundle(sql, pid, user.id);
    const body = (await c.req.json().catch(() => null)) as Record<string, any> | null;
    const fmt = String(body?.format || "pdf").toLowerCase().slice(0, 16);
    const filename = String(body?.filename || `bayaanai.${fmt}`).slice(0, 255);
    const size = Math.max(0, Number(body?.file_size_bytes || 0));
    const now = new Date().toISOString();

    await sql`
      INSERT INTO export_history (id, project_id, user_id, format, filename, file_size_bytes, created_at)
      VALUES (${crypto.randomUUID()}, ${pid}, ${user.id}, ${fmt}, ${filename}, ${Math.round(size)}, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'document_exported', ${`Exported ${filename} (${fmt.toUpperCase()})`}, ${now}::timestamptz)
    `;
    return c.json({ recorded: true });
  });

  // Note: wildcard match handles /projects/:pid/export.txt, .srt, .vtt, .pdf, .docx cleanly
  app.get("/projects/:pid/:exportFile", async (c, next) => {
    const exportFile = c.req.param("exportFile");
    if (!exportFile.startsWith("export.")) return next();
    const fmt = exportFile.slice("export.".length).toLowerCase().trim();
    if (!["txt", "pdf", "docx", "srt", "vtt"].includes(fmt)) {
      throw new HttpError(400, "Supported export formats: txt, pdf, docx, srt, vtt.");
    }
    if (fmt === "pdf" || fmt === "docx") {
      return c.json(
        {
          use_client_export: true,
          detail: `${fmt.toUpperCase()} document generation runs directly in your browser on serverless cloud deployments.`,
        },
        501
      );
    }

    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const pid = c.req.param("pid");
    const b = await getOwnedProjectBundle(sql, pid, user.id);
    const safeStem = String(b.project.title || "bayaanai").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50) || "bayaanai";

    let content = "";
    let mediaType = "text/plain; charset=utf-8";
    if (fmt === "txt") {
      content = buildTxt({
        project: b.project as any,
        transcriptEditedText: b.transcript?.edited_text || "",
        summary: b.latest_summary,
        actionItems: b.action_items as any,
      });
    } else if (fmt === "srt") {
      content = buildSrt(b.segments as any, b.transcript?.edited_text || "");
      mediaType = "application/x-subrip; charset=utf-8";
    } else {
      content = buildVtt(b.segments as any, b.transcript?.edited_text || "");
      mediaType = "text/vtt; charset=utf-8";
    }

    const bytes = new TextEncoder().encode(content);
    const filename = `${safeStem}.${fmt}`;
    const now = new Date().toISOString();
    await sql`
      INSERT INTO export_history (id, project_id, user_id, format, filename, file_size_bytes, created_at)
      VALUES (${crypto.randomUUID()}, ${pid}, ${user.id}, ${fmt}, ${filename}, ${bytes.byteLength}, ${now}::timestamptz)
    `;
    await sql`
      INSERT INTO activity_logs (id, user_id, project_id, action, details, created_at)
      VALUES (${crypto.randomUUID()}, ${user.id}, ${pid}, 'document_exported', ${`Exported ${filename} (${fmt.toUpperCase()})`}, ${now}::timestamptz)
    `;

    return new Response(bytes, {
      status: 200,
      headers: {
        "Content-Type": mediaType,
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  });

  app.get("/exports/history", async (c) => {
    const sql = getSql(c.env);
    const user = await requireSessionUser(c, sql);
    const rows = (await sql`
      SELECT eh.id, eh.project_id, eh.format, eh.filename, eh.file_size_bytes, eh.created_at, p.title AS project_title
      FROM export_history eh
      LEFT JOIN projects p ON p.id = eh.project_id
      WHERE eh.user_id = ${user.id}
      ORDER BY eh.created_at DESC
    `) as Array<Record<string, any>>;

    return c.json(
      rows.map((r) => ({
        id: r.id,
        project_id: r.project_id,
        project_title: r.project_title || "Project",
        format: r.format,
        filename: r.filename,
        file_size_bytes: Number(r.file_size_bytes || 0),
        created_at: new Date(r.created_at).toISOString(),
      }))
    );
  });

  return app;
}
