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
