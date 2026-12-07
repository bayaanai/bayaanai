import type { CloudflareEnv, JwtPayload } from "./types";

const PBKDF2_ITERATIONS = 100_000; // Cloudflare workerd WebCrypto max hardware-backed iteration ceiling
const DEV_FALLBACK_JWT_SECRET = "bayaanai-local-dev-secret-change-before-production";

export class HttpError extends Error {
  status: number;
  headers?: Record<string, string>;

  constructor(status: number, message: string, headers?: Record<string, string>) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

export function getJwtSecret(env: CloudflareEnv): string {
  const raw = (env.JWT_SECRET_KEY || "").trim();
  const isProd = (env.ENVIRONMENT || "production").trim().toLowerCase() === "production";
  if (!raw || raw === DEV_FALLBACK_JWT_SECRET || raw === "change-this-to-a-long-random-secret-in-production" || raw.length < 32) {
    if (isProd && !raw) {
      throw new HttpError(503, "Server authentication misconfigured: JWT_SECRET_KEY is not set.");
    }
    if (isProd && raw.length < 32) {
      throw new HttpError(503, "Server authentication misconfigured: JWT_SECRET_KEY must be at least 32 characters.");
    }
    return DEV_FALLBACK_JWT_SECRET;
  }
  return raw;
}

export function hasStrongJwtSecret(env: CloudflareEnv): boolean {
  const raw = (env.JWT_SECRET_KEY || "").trim();
  return (
    raw.length >= 32 &&
    raw !== DEV_FALLBACK_JWT_SECRET &&
    raw !== "change-this-to-a-long-random-secret-in-production"
  );
}

export async function hashPassword(password: string): Promise<string> {
  const enc = new TextEncoder();
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash) return false;
  if (storedHash.startsWith("$2a$") || storedHash.startsWith("$2b$") || storedHash.startsWith("$2y$")) {
    throw new HttpError(
      409,
      "This account was created on the local Python server using bcrypt, which exceeds Cloudflare Workers Free 10 ms CPU limit. Sign up with a new cloud account or update your password from local FastAPI."
    );
  }
  const parts = storedHash.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2_sha256") return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 10_000 || iterations > PBKDF2_ITERATIONS) {
    return false;
  }
  const salt = fromBase64Url(parts[2]);
  const expected = fromBase64Url(parts[3]);
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "PBKDF2", salt: salt as BufferSource, iterations, hash: "SHA-256" },
      keyMaterial,
      expected.length * 8
    )
  );
  return timingSafeEqual(derived, expected);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

async function signJwt(payload: JwtPayload, env: CloudflareEnv): Promise<string> {
  const headerB64 = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const bodyB64 = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const data = `${headerB64}.${bodyB64}`;
  const key = await importHmacKey(getJwtSecret(env));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)));
  return `${data}.${toBase64Url(sig)}`;
}

export async function verifyJwt(token: string, env: CloudflareEnv): Promise<JwtPayload> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new HttpError(401, "Invalid authentication token.");
  const [headerB64, bodyB64, sigB64] = parts;
  const key = await importHmacKey(getJwtSecret(env));
  const valid = await crypto.subtle.verify(
    "HMAC",
    key,
    fromBase64Url(sigB64) as BufferSource,
    new TextEncoder().encode(`${headerB64}.${bodyB64}`)
  );
  if (!valid) throw new HttpError(401, "Invalid authentication token.");

  let payload: JwtPayload;
  try {
    payload = JSON.parse(new TextDecoder().decode(fromBase64Url(bodyB64)));
  } catch {
    throw new HttpError(401, "Invalid authentication token.");
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.sub || !payload.exp || payload.exp < nowSec) {
    throw new HttpError(401, "Session token has expired. Please sign in again.");
  }
  return payload;
}

export async function createAccessToken(userId: string, email: string, env: CloudflareEnv): Promise<string> {
  const expMinutes = Number(env.JWT_EXPIRE_MINUTES || "10080");
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ sub: userId, email, scope: "session", iat: now, exp: now + expMinutes * 60 }, env);
}

export async function createMediaToken(userId: string, projectId: string, env: CloudflareEnv): Promise<string> {
  const expMinutes = Number(env.MEDIA_TOKEN_EXPIRE_MINUTES || "120");
  const now = Math.floor(Date.now() / 1000);
  return signJwt({ sub: userId, pid: projectId, scope: "media", iat: now, exp: now + expMinutes * 60 }, env);
}
