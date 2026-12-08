import { HttpError } from "./auth";
import type { CloudflareEnv } from "./types";

export const ALLOWED_AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".m4a", ".ogg", ".flac", ".mpga", ".aac"]);
export const ALLOWED_VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mpeg", ".mov", ".mkv"]);
export const ALLOWED_EXTENSIONS = new Set([...ALLOWED_AUDIO_EXTENSIONS, ...ALLOWED_VIDEO_EXTENSIONS]);
export const GROQ_FREE_MAX_BYTES = 25 * 1024 * 1024;
export const SUPABASE_FREE_MAX_BYTES = 50 * 1024 * 1024;

const DISALLOWED_SIGNATURES: Uint8Array[] = [
  new TextEncoder().encode("MZ"),
  new Uint8Array([0x7f, 0x45, 0x4c, 0x46]), // ELF
  new TextEncoder().encode("<!doctype"),
  new TextEncoder().encode("<html"),
  new TextEncoder().encode("<?php"),
  new TextEncoder().encode("#!"),
  new TextEncoder().encode("%PDF-"),
  new Uint8Array([0x50, 0x4b, 0x03, 0x04]), // ZIP/DOCX
];

function cleanEnvVal(raw?: string): string {
  let val = (raw || "").trim();
  val = val.replace(/^(['"])([\s\S]*)\1$/, "$2").trim();
  if (/^bearer\s+/i.test(val)) {
    val = val.replace(/^bearer\s+/i, "").trim();
  }
  return val;
}

function tryReadJwtRole(token: string): string | null {
  if (!token.startsWith("eyJ")) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const parsed = JSON.parse(atob(padded)) as { role?: unknown };
    return typeof parsed.role === "string" ? parsed.role.toLowerCase() : null;
  } catch {
    return null;
  }
}

function isUsableServiceKey(key: string): boolean {
  if (key.startsWith("sb_secret_")) return true;
  if (key.startsWith("eyJ") && key.split(".").length === 3) {
    return tryReadJwtRole(key) !== "anon";
  }
  return false;
}

export function getSupabaseSecret(env: CloudflareEnv): string {
  const candidates = [cleanEnvVal(env.SUPABASE_SECRET_KEY), cleanEnvVal(env.SUPABASE_SERVICE_ROLE_KEY)].filter(Boolean);
  return candidates.find(isUsableServiceKey) || candidates[0] || "";
}

export function getSupabaseUrl(env: CloudflareEnv): string {
  return cleanEnvVal(env.SUPABASE_URL).replace(/\/+$/, "");
}

export function getSupabaseBucket(env: CloudflareEnv): string {
  return cleanEnvVal(env.SUPABASE_STORAGE_BUCKET) || "bayaanai-media";
}

export type SupabaseKeyStatus =
  | "missing"
  | "secret_key"
  | "legacy_jwt"
  | "publishable_wrong_key"
  | "anon_wrong_key"
  | "unknown_format";

export function getSupabaseKeyDiagnostic(env: CloudflareEnv): {
  status: SupabaseKeyStatus;
  warning: string | null;
} {
  const key = getSupabaseSecret(env);
  if (!key) {
    return {
      status: "missing",
      warning: "SUPABASE_SECRET_KEY is not configured in Cloudflare Pages Secrets.",
    };
  }
  if (key.startsWith("sb_publishable_")) {
    return {
      status: "publishable_wrong_key",
      warning:
        "SUPABASE_SECRET_KEY holds a publishable key (sb_publishable_...). Replace it in Cloudflare Pages Secrets with the project's Secret key (sb_secret_...) or service_role JWT.",
    };
  }
  if (key.startsWith("sb_secret_")) {
    return { status: "secret_key", warning: null };
  }
  if (key.startsWith("eyJ") && key.split(".").length === 3) {
    if (tryReadJwtRole(key) === "anon") {
      return {
        status: "anon_wrong_key",
        warning:
          "SUPABASE_SECRET_KEY holds a legacy anon JWT instead of service_role. Replace it in Cloudflare Pages Secrets with the project's Secret key (sb_secret_...) or service_role JWT.",
      };
    }
    return { status: "legacy_jwt", warning: null };
  }
  return {
    status: "unknown_format",
    warning:
      "SUPABASE_SECRET_KEY format is unrecognized. Verify Cloudflare Pages Secrets uses a Supabase Secret key (sb_secret_...) or service_role JWT (eyJ...).",
  };
}

export function usesSupabaseStorage(env: CloudflareEnv): boolean {
  if ((env.STORAGE_PROVIDER || "auto").trim().toLowerCase() === "local") return false;
  return Boolean(getSupabaseUrl(env) && getSupabaseSecret(env));
}

export function detectMediaKind(ext: string): "audio" | "video" {
  return ALLOWED_VIDEO_EXTENSIONS.has(ext.toLowerCase()) ? "video" : "audio";
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  return idx >= 0 ? filename.slice(idx).toLowerCase() : "";
}

export function guessMimeType(filename: string): string {
  const ext = getExtension(filename);
  const map: Record<string, string> = {
    ".mp3": "audio/mpeg",
    ".mpga": "audio/mpeg",
    ".mpeg": "video/mpeg",
    ".wav": "audio/wav",
    ".m4a": "audio/mp4",
    ".aac": "audio/aac",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".mkv": "video/x-matroska",
  };
  return map[ext] || "application/octet-stream";
}

export function validateMagicHeaderBytes(head: Uint8Array): void {
  // Trim leading ASCII whitespace cleanly
  let start = 0;
  while (start < head.length && (head[start] === 0x20 || head[start] === 0x09 || head[start] === 0x0a || head[start] === 0x0d)) {
    start += 1;
  }
  const trimmed = head.subarray(start);
  const lowerText = new TextDecoder().decode(trimmed.subarray(0, 16)).toLowerCase();
  for (const sig of DISALLOWED_SIGNATURES) {
    if (trimmed.length >= sig.length) {
      let match = true;
      for (let i = 0; i < sig.length; i += 1) {
        if (trimmed[i] !== sig[i]) {
          match = false;
          break;
        }
      }
      if (match) {
        throw new HttpError(400, "Invalid upload: file contents do not match an audio or video format.");
      }
    }
    const sigStr = new TextDecoder().decode(sig).toLowerCase();
    if (/^[a-z<!?#%]/.test(sigStr) && lowerText.startsWith(sigStr)) {
      throw new HttpError(400, "Invalid upload: file contents do not match an audio or video format.");
    }
  }
}

export function buildSupabaseHeaders(env: CloudflareEnv): Record<string, string> {
  const key = getSupabaseSecret(env);
  const headers: Record<string, string> = {
    apikey: key,
    "User-Agent": "BayaanAI-Worker/2.1",
  };
  if (key && key.startsWith("eyJ")) {
    headers.Authorization = `Bearer ${key}`;
  }
  return headers;
}

export function parseSupabaseUri(storagePath: string): { bucket: string; key: string } {
  if (!storagePath.startsWith("supabase://")) {
    throw new HttpError(400, "Unsupported cloud storage reference.");
  }
  const rest = storagePath.slice("supabase://".length);
  const slash = rest.indexOf("/");
  if (slash <= 0 || slash === rest.length - 1) {
    throw new HttpError(500, "Malformed cloud storage reference.");
  }
  return { bucket: rest.slice(0, slash), key: rest.slice(slash + 1) };
}

export async function createSignedUploadUrl(
  objectKey: string,
  env: CloudflareEnv
): Promise<{ signedUrl: string; storageUri: string }> {
  const baseUrl = getSupabaseUrl(env);
  const bucket = getSupabaseBucket(env);
  if (!baseUrl || !getSupabaseSecret(env)) {
    throw new HttpError(503, "Persistent Supabase Storage is not configured on this deployment.");
  }
  const url = `${baseUrl}/storage/v1/object/upload/sign/${bucket}/${objectKey}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      ...buildSupabaseHeaders(env),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ upsert: "true" }),
  });

  if (!resp.ok) {
    const msg = (await resp.text()).slice(0, 180);
    const diag = getSupabaseKeyDiagnostic(env);
    const hint = diag.warning ? ` ${diag.warning}` : "";
    throw new HttpError(502, `Could not prepare cloud upload URL (${resp.status}): ${msg}${hint}`);
  }
  const data = (await resp.json()) as { url?: string; signedUrl?: string };
  let signedUrl = data.signedUrl || data.url || "";
  if (signedUrl.startsWith("/object/")) {
    signedUrl = `${baseUrl}/storage/v1${signedUrl}`;
  } else if (signedUrl.startsWith("/storage/")) {
    signedUrl = `${baseUrl}${signedUrl}`;
  } else if (signedUrl.startsWith("/")) {
    signedUrl = `${baseUrl}/storage/v1${signedUrl}`;
  } else if (signedUrl && !signedUrl.startsWith("http")) {
    signedUrl = `${baseUrl}/storage/v1/${signedUrl.replace(/^\/+/, "")}`;
  }
  if (!signedUrl) {
    throw new HttpError(502, "Supabase did not return a signed upload URL.");
  }
  return {
    signedUrl,
    storageUri: `supabase://${bucket}/${objectKey}`,
  };
}

export async function uploadBytesToSupabase(
  bytes: ArrayBuffer,
  objectKey: string,
  mimeType: string,
  env: CloudflareEnv
): Promise<string> {
  const baseUrl = getSupabaseUrl(env);
  const bucket = getSupabaseBucket(env);
  if (!baseUrl || !getSupabaseSecret(env)) {
    throw new HttpError(503, "Persistent Supabase Storage is not configured on this deployment.");
  }
  if (bytes.byteLength > SUPABASE_FREE_MAX_BYTES) {
    throw new HttpError(413, "File exceeds Supabase Free Tier 50 MB single-object upload limit.");
  }
  const url = `${baseUrl}/storage/v1/object/${bucket}/${objectKey}`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      ...buildSupabaseHeaders(env),
      "Content-Type": mimeType || "application/octet-stream",
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (resp.status === 413) {
    throw new HttpError(413, "File exceeds cloud storage object size limit (50 MB on Supabase Free).");
  }
  if (!resp.ok) {
    const msg = (await resp.text()).slice(0, 180);
    const diag = getSupabaseKeyDiagnostic(env);
    const hint = diag.warning ? ` ${diag.warning}` : "";
    throw new HttpError(502, `Persistent storage upload error (${resp.status}): ${msg}${hint}`);
  }
  return `supabase://${bucket}/${objectKey}`;
}

export async function verifyStoredAudioObject(storageUri: string, env: CloudflareEnv): Promise<void> {
  const { bucket, key } = parseSupabaseUri(storageUri);
  const baseUrl = getSupabaseUrl(env);
  const url = `${baseUrl}/storage/v1/object/${bucket}/${key}`;
  const resp = await fetch(url, {
    method: "GET",
    headers: {
      ...buildSupabaseHeaders(env),
      Range: "bytes=0-63",
    },
  });
  if (resp.status === 404) {
    throw new HttpError(400, "Uploaded media was not found in private storage. Retry upload.");
  }
  if (!resp.ok && resp.status !== 206) {
    throw new HttpError(502, `Could not verify uploaded media object (${resp.status}).`);
  }
  const bytes = new Uint8Array(await resp.arrayBuffer());
  if (bytes.length === 0) {
    throw new HttpError(400, "Uploaded media file is empty.");
  }
  validateMagicHeaderBytes(bytes);
}

export async function fetchStoredMediaBytes(storageUri: string, env: CloudflareEnv): Promise<ArrayBuffer> {
  const { bucket, key } = parseSupabaseUri(storageUri);
  const url = `${getSupabaseUrl(env)}/storage/v1/object/${bucket}/${key}`;
  const resp = await fetch(url, { headers: buildSupabaseHeaders(env) });
  if (resp.status === 404) {
    throw new HttpError(404, "Uploaded media file not found in cloud storage.");
  }
  if (!resp.ok) {
    throw new HttpError(502, `Failed to read media from storage (${resp.status}).`);
  }
  return resp.arrayBuffer();
}

export async function proxyRangeMediaResponse(
  request: Request,
  storageUri: string,
  fallbackMime: string,
  env: CloudflareEnv
): Promise<Response> {
  const { bucket, key } = parseSupabaseUri(storageUri);
  const url = `${getSupabaseUrl(env)}/storage/v1/object/${bucket}/${key}`;
  const headers = buildSupabaseHeaders(env);
  const rangeHdr = request.headers.get("range");
  if (rangeHdr) headers.Range = rangeHdr;

  const upstream = await fetch(url, { headers });
  if (upstream.status !== 200 && upstream.status !== 206) {
    if (upstream.status === 404) {
      throw new HttpError(404, "Uploaded media object not found.");
    }
    throw new HttpError(502, `Cloud media fetch error (${upstream.status}).`);
  }

  const outHeaders = new Headers();
  outHeaders.set("Accept-Ranges", "bytes");
  outHeaders.set("Content-Type", upstream.headers.get("content-type") || fallbackMime || "application/octet-stream");
  for (const h of ["content-length", "content-range", "etag", "last-modified"]) {
    const val = upstream.headers.get(h);
    if (val) outHeaders.set(h, val);
  }

  return new Response(upstream.body, {
    status: upstream.status,
    headers: outHeaders,
  });
}

export async function deleteStoredMedia(storageUris: string[], env: CloudflareEnv): Promise<void> {
  const remoteKeys: string[] = [];
  for (const uri of storageUris) {
    if (uri && uri.startsWith("supabase://")) {
      try {
        remoteKeys.push(parseSupabaseUri(uri).key);
      } catch {
        // Ignore malformed legacy strings
      }
    }
  }
  if (remoteKeys.length === 0 || !usesSupabaseStorage(env)) return;
  try {
    const url = `${getSupabaseUrl(env)}/storage/v1/object/${getSupabaseBucket(env)}`;
    await fetch(url, {
      method: "DELETE",
      headers: {
        ...buildSupabaseHeaders(env),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ prefixes: remoteKeys }),
    });
  } catch {
    // Best-effort deletion
  }
}
