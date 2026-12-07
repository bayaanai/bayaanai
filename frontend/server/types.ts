export interface CloudflareEnv {
  DATABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SECRET_KEY?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  SUPABASE_STORAGE_BUCKET?: string;
  STORAGE_PROVIDER?: string;
  JWT_SECRET_KEY?: string;
  JWT_EXPIRE_MINUTES?: string;
  MEDIA_TOKEN_EXPIRE_MINUTES?: string;
  ENVIRONMENT?: string;
  FRONTEND_ORIGIN?: string;
  GROQ_API_KEY?: string;
  GROQ_MODEL?: string;
  GROQ_WHISPER_MODEL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  MAX_UPLOAD_MB?: string;
  RATE_LIMIT_AUTH_PER_MIN?: string;
  RATE_LIMIT_SUPPORT_PER_MIN?: string;
}

export interface UserRecord {
  id: string;
  full_name: string;
  email: string;
  password_hash: string;
  role: string;
  default_transcription_language: string;
  default_summary_language: string;
  created_at: string;
  updated_at: string;
}

export interface JwtPayload {
  sub: string;
  email?: string;
  scope: "session" | "media";
  pid?: string;
  iat: number;
  exp: number;
}
