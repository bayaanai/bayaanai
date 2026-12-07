import { neon } from "@neondatabase/serverless";
import { HttpError } from "./auth";
import type { CloudflareEnv } from "./types";

export type SqlClient = ReturnType<typeof neon>;

export function normalizePostgresUrl(rawUrl: string): string {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw new HttpError(503, "Database is not configured (DATABASE_URL missing).");
  }
  if (trimmed.startsWith("postgresql+psycopg://")) {
    return "postgresql://" + trimmed.slice("postgresql+psycopg://".length);
  }
  if (trimmed.startsWith("postgres://")) {
    return "postgresql://" + trimmed.slice("postgres://".length);
  }
  return trimmed;
}

export function getSql(env: CloudflareEnv): SqlClient {
  const url = normalizePostgresUrl(env.DATABASE_URL || "");
  return neon(url);
}

export const REQUIRED_NEON_TABLES = [
  "users",
  "projects",
  "uploaded_files",
  "transcripts",
  "transcript_segments",
  "summaries",
  "action_items",
  "export_history",
  "activity_logs",
  "support_messages",
  "rate_limits",
] as const;

const schemaInitPromises = new WeakMap<SqlClient, Promise<void>>();
let schemaInitializedForUrl: string | null = null;

/**
 * Idempotently provisions `pgcrypto` and every BayaanAI PostgreSQL table
 * matching Alembic revisions e7ddcb6757d4 + 9c1b28a0f4d1.
 * Zero manual SQL steps required after DATABASE_URL is attached in Cloudflare.
 */
export async function ensureNeonSchema(sql: SqlClient, cacheKey?: string): Promise<void> {
  if (cacheKey && schemaInitializedForUrl === cacheKey) return;
  const existing = schemaInitPromises.get(sql);
  if (existing) return existing;

  const task = (async () => {
    try {
      await sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`;
      await sql`
        CREATE TABLE IF NOT EXISTS support_messages (
          id VARCHAR(36) PRIMARY KEY,
          user_id VARCHAR(36),
          name VARCHAR(120) NOT NULL,
          email VARCHAR(255) NOT NULL,
          subject VARCHAR(255) NOT NULL,
          category VARCHAR(64) NOT NULL,
          message TEXT NOT NULL,
          status VARCHAR(32) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS users (
          id VARCHAR(36) PRIMARY KEY,
          full_name VARCHAR(120) NOT NULL,
          email VARCHAR(255) NOT NULL,
          password_hash VARCHAR(255) NOT NULL,
          role VARCHAR(32) NOT NULL,
          default_transcription_language VARCHAR(32) NOT NULL,
          default_summary_language VARCHAR(64) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email)`;
      await sql`
        CREATE TABLE IF NOT EXISTS projects (
          id VARCHAR(36) PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          title VARCHAR(255) NOT NULL,
          source_type VARCHAR(32) NOT NULL,
          status VARCHAR(32) NOT NULL,
          language VARCHAR(32) NOT NULL,
          detected_language VARCHAR(32),
          duration_seconds DOUBLE PRECISION,
          error_message TEXT,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_projects_user_id ON projects (user_id)`;
      await sql`CREATE INDEX IF NOT EXISTS ix_projects_status ON projects (status)`;
      await sql`CREATE INDEX IF NOT EXISTS ix_projects_created_at ON projects (created_at)`;
      await sql`
        CREATE TABLE IF NOT EXISTS activity_logs (
          id VARCHAR(36) PRIMARY KEY,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          project_id VARCHAR(36) REFERENCES projects(id) ON DELETE SET NULL,
          action VARCHAR(64) NOT NULL,
          details TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_activity_logs_user_id ON activity_logs (user_id)`;
      await sql`CREATE INDEX IF NOT EXISTS ix_activity_logs_created_at ON activity_logs (created_at)`;
      await sql`
        CREATE TABLE IF NOT EXISTS export_history (
          id VARCHAR(36) PRIMARY KEY,
          project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          format VARCHAR(16) NOT NULL,
          filename VARCHAR(255) NOT NULL,
          file_size_bytes INTEGER NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_export_history_project_id ON export_history (project_id)`;
      await sql`CREATE INDEX IF NOT EXISTS ix_export_history_user_id ON export_history (user_id)`;
      await sql`
        CREATE TABLE IF NOT EXISTS summaries (
          id VARCHAR(36) PRIMARY KEY,
          project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          summary_language VARCHAR(64) NOT NULL,
          detail_level VARCHAR(32) NOT NULL,
          preset_mode VARCHAR(64) NOT NULL,
          short_summary TEXT NOT NULL,
          medium_summary TEXT NOT NULL,
          detailed_summary TEXT NOT NULL,
          main_ideas_json TEXT NOT NULL,
          important_points_json TEXT NOT NULL,
          lecture_notes TEXT NOT NULL,
          meeting_minutes TEXT NOT NULL,
          decisions_json TEXT NOT NULL,
          keywords_json TEXT NOT NULL,
          raw_markdown TEXT NOT NULL,
          provider_used VARCHAR(64) NOT NULL,
          model_used VARCHAR(120) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_summaries_project_id ON summaries (project_id)`;
      await sql`
        CREATE TABLE IF NOT EXISTS transcripts (
          id VARCHAR(36) PRIMARY KEY,
          project_id VARCHAR(36) NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
          original_text TEXT NOT NULL,
          edited_text TEXT NOT NULL,
          language VARCHAR(32) NOT NULL,
          script_mode VARCHAR(32) NOT NULL,
          word_count INTEGER NOT NULL,
          engine_used VARCHAR(64) NOT NULL,
          created_at TIMESTAMPTZ NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS uploaded_files (
          id VARCHAR(36) PRIMARY KEY,
          project_id VARCHAR(36) NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
          user_id VARCHAR(36) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          original_filename VARCHAR(255) NOT NULL,
          stored_filename VARCHAR(255) NOT NULL,
          storage_path TEXT NOT NULL,
          mime_type VARCHAR(120) NOT NULL,
          file_size_bytes INTEGER NOT NULL,
          media_kind VARCHAR(16) NOT NULL,
          duration_seconds DOUBLE PRECISION,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_uploaded_files_user_id ON uploaded_files (user_id)`;
      await sql`
        CREATE TABLE IF NOT EXISTS action_items (
          id VARCHAR(36) PRIMARY KEY,
          project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          summary_id VARCHAR(36) REFERENCES summaries(id) ON DELETE CASCADE,
          title TEXT NOT NULL,
          owner VARCHAR(120) NOT NULL,
          due_date VARCHAR(64),
          priority VARCHAR(16) NOT NULL,
          completed BOOLEAN NOT NULL,
          created_at TIMESTAMPTZ NOT NULL
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_action_items_project_id ON action_items (project_id)`;
      await sql`
        CREATE TABLE IF NOT EXISTS transcript_segments (
          id VARCHAR(36) PRIMARY KEY,
          transcript_id VARCHAR(36) NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
          project_id VARCHAR(36) NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
          segment_index INTEGER NOT NULL,
          start_time DOUBLE PRECISION NOT NULL,
          end_time DOUBLE PRECISION NOT NULL,
          speaker VARCHAR(64) NOT NULL,
          language_label VARCHAR(32) NOT NULL,
          text TEXT NOT NULL,
          words_json TEXT
        )
      `;
      await sql`CREATE INDEX IF NOT EXISTS ix_transcript_segments_project_id ON transcript_segments (project_id)`;
      await sql`CREATE INDEX IF NOT EXISTS ix_transcript_segments_transcript_id ON transcript_segments (transcript_id)`;
      await sql`
        CREATE TABLE IF NOT EXISTS rate_limits (
          key VARCHAR(160) PRIMARY KEY,
          window_start TIMESTAMPTZ NOT NULL,
          count INTEGER NOT NULL DEFAULT 1
        )
      `;
      await sql`
        CREATE TABLE IF NOT EXISTS alembic_version (
          version_num VARCHAR(32) PRIMARY KEY
        )
      `;
      await sql`
        INSERT INTO alembic_version (version_num)
        SELECT '9c1b28a0f4d1'
        WHERE NOT EXISTS (SELECT 1 FROM alembic_version)
      `;
      if (cacheKey) schemaInitializedForUrl = cacheKey;
    } catch (err) {
      schemaInitPromises.delete(sql);
      throw err;
    }
  })();

  schemaInitPromises.set(sql, task);
  return task;
}

/**
 * Persistent Neon-backed sliding-window rate limiter across Cloudflare edge PoPs.
 * Ensures the `rate_limits` table exists cleanly if Alembic 0002 hasn't run yet.
 */
export async function enforcePersistentRateLimit(
  sql: SqlClient,
  scope: string,
  clientIp: string,
  maxRequests: number,
  windowSeconds = 60
): Promise<void> {
  if (maxRequests <= 0) return;
  const key = `${scope}:${clientIp.slice(0, 80)}`;
  const nowMs = Date.now();
  const windowCutoffIso = new Date(nowMs - windowSeconds * 1000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  const runUpdate = async () => {
    const rows = (await sql`
      INSERT INTO rate_limits (key, window_start, count)
      VALUES (${key}, ${nowIso}::timestamptz, 1)
      ON CONFLICT (key) DO UPDATE SET
        count = CASE
          WHEN rate_limits.window_start < ${windowCutoffIso}::timestamptz THEN 1
          ELSE rate_limits.count + 1
        END,
        window_start = CASE
          WHEN rate_limits.window_start < ${windowCutoffIso}::timestamptz THEN ${nowIso}::timestamptz
          ELSE rate_limits.window_start
        END
      RETURNING count, window_start
    `) as Array<{ count: number; window_start: string }>;
    return rows[0];
  };

  let row: { count: number; window_start: string };
  try {
    row = await runUpdate();
  } catch {
    await sql`
      CREATE TABLE IF NOT EXISTS rate_limits (
        key VARCHAR(160) PRIMARY KEY,
        window_start TIMESTAMPTZ NOT NULL,
        count INTEGER NOT NULL DEFAULT 1
      )
    `;
    row = await runUpdate();
  }

  if (row && Number(row.count) > maxRequests) {
    const startedMs = Date.parse(row.window_start) || nowMs;
    const retryAfter = Math.max(1, Math.ceil((startedMs + windowSeconds * 1000 - nowMs) / 1000));
    throw new HttpError(429, "Too many requests. Please wait before trying again.", {
      "Retry-After": String(retryAfter),
    });
  }
}

export function safeJsonList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x));
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

export function safeSegmentsJson(raw: unknown): unknown[] {
  if (Array.isArray(raw)) return raw;
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
