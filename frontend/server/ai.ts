import { HttpError } from "./auth";
import { GROQ_FREE_MAX_BYTES } from "./storage";
import type { CloudflareEnv } from "./types";

export interface LanguageEntry {
  code: string;
  name: string;
  whisper_code: string | null;
  native_support: boolean;
  notes: string;
}

export const LANGUAGE_CATALOG: Record<string, LanguageEntry> = {
  auto: {
    code: "auto",
    name: "Auto Detect",
    whisper_code: null,
    native_support: true,
    notes: "Automatically detects spoken language per audio file. Recommended for Urdu-English code-switching.",
  },
  ur: {
    code: "ur",
    name: "Urdu (اردو)",
    whisper_code: "ur",
    native_support: true,
    notes: "Outputs Urdu in Arabic/Nastaliq script while preserving English technical terms when primed.",
  },
  en: {
    code: "en",
    name: "English",
    whisper_code: "en",
    native_support: true,
    notes: "High-accuracy English transcription with word-level timestamps.",
  },
  "roman-ur": {
    code: "roman-ur",
    name: "Roman Urdu",
    whisper_code: "ur",
    native_support: false,
    notes: "Whisper transcribes Urdu/English speech first and converts to Roman Urdu via Groq/Gemini LLM.",
  },
  hi: {
    code: "hi",
    name: "Hindi (हिन्दी)",
    whisper_code: "hi",
    native_support: true,
    notes: "Native Devanagari Hindi transcription via Whisper.",
  },
  hinglish: {
    code: "hinglish",
    name: "Hinglish",
    whisper_code: "hi",
    native_support: false,
    notes: "Uses Hindi/Auto acoustic recognition with code-switched prompt priming.",
  },
  pa: {
    code: "pa",
    name: "Punjabi (ਪੰਜਾਬੀ / شاہ مکھی)",
    whisper_code: "pa",
    native_support: true,
    notes: "Supported by Whisper models.",
  },
  bn: {
    code: "bn",
    name: "Bengali (বাংলা)",
    whisper_code: "bn",
    native_support: true,
    notes: "Native Bengali script transcription via Whisper.",
  },
  ta: {
    code: "ta",
    name: "Tamil (தமிழ்)",
    whisper_code: "ta",
    native_support: true,
    notes: "Native Tamil script transcription via Whisper.",
  },
};

function codeSwitchPrompt(language: string): string | null {
  if (language === "auto" || language === "ur" || language === "roman-ur") {
    return (
      "This is a code-switched Urdu and English lecture or meeting recording. " +
      "Preserve English technical terms in English and Urdu speech clearly. " +
      "السلام علیکم, today's agenda اور lecture notes discuss کرتے ہیں۔"
    );
  }
  if (language === "hi" || language === "hinglish") {
    return "This is a Hindi and English code-switched lecture or meeting. Preserve English technical vocabulary naturally.";
  }
  return null;
}

function formatTs(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const secStr = secs.toFixed(2).padStart(5, "0");
  return `${String(mins).padStart(2, "0")}:${secStr}`;
}

function inferSegmentLanguage(text: string, fallback: string): string {
  const hasArabic = /[\u0600-\u06FF]/.test(text);
  const hasLatin = /[a-zA-Z]/.test(text);
  const hasDevanagari = /[\u0900-\u097F]/.test(text);
  if (hasArabic && hasLatin) return "ur-en";
  if (hasArabic) return "ur";
  if (hasDevanagari && hasLatin) return "hi-en";
  if (hasDevanagari) return "hi";
  if (hasLatin && (fallback === "ur" || fallback === "roman-ur")) return "en";
  return fallback || "auto";
}

export interface SttSegment {
  segment_index: number;
  start_time: number;
  end_time: number;
  speaker: string;
  language_label: string;
  text: string;
  words: Array<{ word: string; start: number; end: number }>;
}

export interface SttResult {
  transcript_text: string;
  detected_language: string;
  script_mode: string;
  engine_used: string;
  segments: SttSegment[];
  duration_seconds: number | null;
}

export async function transcribeWithGroqWhisper(
  fileBytes: ArrayBuffer,
  filename: string,
  mimeType: string,
  language: string,
  env: CloudflareEnv
): Promise<SttResult> {
  const apiKey = (env.GROQ_API_KEY || "").trim();
  if (!apiKey) {
    throw new HttpError(503, "Speech-to-Text engine unavailable: GROQ_API_KEY is not configured.");
  }
  if (fileBytes.byteLength > GROQ_FREE_MAX_BYTES) {
    throw new HttpError(
      413,
      "File exceeds Groq Free Whisper 25 MB upload limit (serverless edge cannot run FFmpeg). Compress or trim audio below 25 MB."
    );
  }

  const model = (env.GROQ_WHISPER_MODEL || "whisper-large-v3-turbo").trim();
  const langInfo = LANGUAGE_CATALOG[language] || LANGUAGE_CATALOG.auto;
  const form = new FormData();
  form.append("file", new Blob([fileBytes], { type: mimeType || "application/octet-stream" }), filename);
  form.append("model", model);
  form.append("response_format", "verbose_json");
  if (langInfo.whisper_code) form.append("language", langInfo.whisper_code);
  const hint = codeSwitchPrompt(language);
  if (hint) form.append("prompt", hint);

  let resp: Response;
  try {
    resp = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form,
    });
  } catch (exc) {
    throw new HttpError(503, `Could not reach Groq Whisper API: ${String(exc).slice(0, 160)}`);
  }

  if (resp.status === 429) {
    throw new HttpError(429, "Groq Whisper free-tier rate limit reached (20 RPM / audio cap). Retry shortly.");
  }
  if (resp.status === 413) {
    throw new HttpError(413, "Audio file exceeds Groq Whisper 25 MB free-tier upload limit.");
  }
  if (!resp.ok) {
    const errTxt = (await resp.text()).slice(0, 180);
    throw new HttpError(502, `Groq Whisper API error (${resp.status}): ${errTxt}`);
  }

  const payload = (await resp.json()) as {
    text?: string;
    language?: string;
    duration?: number;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
    words?: Array<{ word?: string; start?: number; end?: number }>;
  };

  const detected = payload.language || langInfo.whisper_code || "auto";
  const rawWords = Array.isArray(payload.words) ? payload.words : [];
  const rawSegs = Array.isArray(payload.segments) ? payload.segments : [];

  const segments: SttSegment[] = [];
  if (rawSegs.length > 0) {
    rawSegs.forEach((seg, idx) => {
      const start = Number(seg.start || 0);
      const end = Number(seg.end ?? start);
      const text = (seg.text || "").trim();
      if (!text) return;
      const segWords = rawWords
        .filter((w) => Number(w.start || 0) >= start - 0.05 && Number(w.end || 0) <= end + 0.05)
        .map((w) => ({ word: String(w.word || "").trim(), start: Number(w.start || 0), end: Number(w.end || 0) }));
      segments.push({
        segment_index: idx,
        start_time: Math.round(start * 100) / 100,
        end_time: Math.round(end * 100) / 100,
        speaker: "Speaker 1",
        language_label: inferSegmentLanguage(text, language),
        text,
        words: segWords,
      });
    });
  } else if ((payload.text || "").trim()) {
    const txt = (payload.text || "").trim();
    segments.push({
      segment_index: 0,
      start_time: 0,
      end_time: Number(payload.duration || 0),
      speaker: "Speaker 1",
      language_label: inferSegmentLanguage(txt, language),
      text: txt,
      words: [],
    });
  }

  const transcriptText = segments.map((s) => `[${formatTs(s.start_time)}] ${s.speaker}: ${s.text}`).join("\n");
  const scriptMode = segments.some((s) => s.language_label === "ur-en")
    ? "mixed"
    : segments.some((s) => s.language_label === "ur")
      ? "native"
      : "mixed";

  return {
    transcript_text: transcriptText,
    detected_language: detected,
    script_mode: scriptMode,
    engine_used: `groq:${model}`,
    segments,
    duration_seconds: payload.duration != null ? Math.round(Number(payload.duration) * 100) / 100 : null,
  };
}

async function callGroqLlm(prompt: string, env: CloudflareEnv, jsonMode: boolean): Promise<{ text: string; model: string }> {
  const apiKey = (env.GROQ_API_KEY || "").trim();
  if (!apiKey) throw new Error("GROQ_API_KEY is not configured.");

  const candidates = Array.from(
    new Set([(env.GROQ_MODEL || "openai/gpt-oss-120b").trim(), "openai/gpt-oss-120b", "llama-3.3-70b-versatile", "openai/gpt-oss-20b"])
  ).filter(Boolean);

  let lastErr = "Groq LLM unavailable.";
  for (const model of candidates) {
    const body: Record<string, unknown> = {
      model,
      messages: [
        { role: "system", content: "You are BayaanAI, an accurate Urdu-English lecture and meeting analyst. Never invent facts." },
        { role: "user", content: prompt },
      ],
      temperature: 0.2,
    };
    if (jsonMode) body.response_format = { type: "json_object" };

    const resp = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });

    if (resp.status === 404 || resp.status === 400) {
      lastErr = `Model ${model} unavailable (${resp.status}).`;
      continue;
    }
    if (resp.status === 429) {
      throw new HttpError(429, "Groq free-tier rate limit reached (HTTP 429). Retry shortly.");
    }
    if (!resp.ok) {
      lastErr = `Groq HTTP ${resp.status}`;
      break;
    }
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = (data.choices?.[0]?.message?.content || "").trim();
    if (!text) throw new Error("Empty response from Groq LLM.");
    return { text, model };
  }
  throw new Error(lastErr);
}

async function callGeminiLlm(prompt: string, env: CloudflareEnv, jsonMode: boolean): Promise<{ text: string; model: string }> {
  const apiKey = (env.GEMINI_API_KEY || "").trim();
  if (!apiKey) throw new Error("GEMINI_API_KEY is not configured.");

  const candidates = Array.from(new Set([(env.GEMINI_MODEL || "gemini-3.8-flash").trim(), "gemini-3.8-flash", "gemini-3.5-flash-lite"])).filter(
    Boolean
  );
  const body = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: jsonMode ? { temperature: 0.2, responseMimeType: "application/json" } : { temperature: 0.2 },
  };
  const headers = {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey,
  };

  let lastErr = "Gemini model unavailable.";
  for (const model of candidates) {
    const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    if (resp.status === 404) {
      lastErr = `Gemini model '${model}' not found (404).`;
      continue;
    }
    if (resp.status === 429) {
      throw new HttpError(429, "Gemini free-tier rate limit reached (HTTP 429). Retry shortly.");
    }
    if (!resp.ok) {
      lastErr = `Gemini HTTP ${resp.status}`;
      break;
    }
    const data = (await resp.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const parts = data.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || "").join("").trim();
    if (!text) throw new Error("Empty response from Gemini API.");
    return { text, model };
  }
  throw new Error(lastErr);
}

export async function invokeCloudLlm(
  prompt: string,
  env: CloudflareEnv,
  jsonMode = false
): Promise<{ text: string; provider: string; model: string }> {
  const errors: string[] = [];
  let sawRateLimit = false;

  if ((env.GROQ_API_KEY || "").trim()) {
    try {
      const res = await callGroqLlm(prompt, env, jsonMode);
      return { text: res.text, provider: "groq", model: res.model };
    } catch (err) {
      if (err instanceof HttpError && err.status === 429) sawRateLimit = true;
      errors.push(`groq: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if ((env.GEMINI_API_KEY || "").trim()) {
    try {
      const res = await callGeminiLlm(prompt, env, jsonMode);
      return { text: res.text, provider: "gemini", model: res.model };
    } catch (err) {
      if (err instanceof HttpError && err.status === 429) sawRateLimit = true;
      errors.push(`gemini: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (errors.length === 0) {
    throw new HttpError(503, "AI engine unavailable: configure GROQ_API_KEY or GEMINI_API_KEY on Cloudflare Pages.");
  }
  if (sawRateLimit) {
    throw new HttpError(429, `Free AI quota/rate limit reached. Details: ${errors.join(" | ")}`);
  }
  throw new HttpError(503, `AI service unavailable. Details: ${errors.join(" | ")}`);
}

export async function convertTranscriptScript(
  text: string,
  targetScript: string,
  env: CloudflareEnv
): Promise<{ transcript: string; provider: string; model: string }> {
  const instruction =
    targetScript === "roman_urdu"
      ? "TASK: Script transliteration ONLY (Urdu Arabic/Nastaliq script -> Roman Urdu in Latin letters).\n" +
        "STRICT RULES:\n" +
        "1. Do NOT translate Urdu words into English! Keep Urdu words in Urdu written phonetically in Latin letters.\n" +
        "2. Keep English words, timestamps like [00:12.40], and speaker labels unchanged.\n" +
        "3. Output ONLY the converted transcript lines."
      : "TASK: Script transliteration ONLY (Roman Urdu -> Urdu Nastaliq/Arabic script).\n" +
        "STRICT RULES:\n" +
        "1. Transliterate Roman Urdu words into Urdu script; keep English technical terms in English.\n" +
        "2. Keep all timestamps like [00:12.40] and speaker labels unchanged.\n" +
        "3. Output ONLY the converted transcript lines.";

  const prompt = `${instruction}\n\nINPUT TRANSCRIPT:\n${text.slice(0, 24000)}\n\nOUTPUT:`;
  const res = await invokeCloudLlm(prompt, env, false);
  const lines = res.text.split(/\r?\n/);
  let cleaned = res.text;
  if (lines.length && /^(here is|here's|output:|converted transcript)/i.test(lines[0])) {
    cleaned = lines.slice(1).join("\n").trimStart();
  }
  return { transcript: cleaned, provider: res.provider, model: res.model };
}

export async function translateTranscript(
  text: string,
  targetLanguage: string,
  env: CloudflareEnv
): Promise<{ transcript: string; provider: string; model: string }> {
  const isEn = targetLanguage.toLowerCase() === "en" || targetLanguage.toLowerCase() === "english";
  const instruction = isEn
    ? "TASK: Accurate translation into natural English.\nSTRICT RULES:\n1. Translate Urdu and code-switched Urdu-English lines into clear English.\n2. Preserve timestamps like [00:12.40] and speaker labels unchanged.\n3. Never invent or omit facts. Output ONLY translated lines."
    : "TASK: Accurate translation into natural Urdu (Nastaliq/Arabic script).\nSTRICT RULES:\n1. Translate English sentences into natural Urdu script keeping technical terms clear.\n2. Preserve timestamps like [00:12.40] and speaker labels unchanged.\n3. Never invent or omit facts. Output ONLY translated lines.";

  const prompt = `${instruction}\n\nINPUT TRANSCRIPT:\n${text.slice(0, 24000)}\n\nOUTPUT:`;
  const res = await invokeCloudLlm(prompt, env, false);
  const lines = res.text.split(/\r?\n/);
  let cleaned = res.text;
  if (lines.length && /^(here is|here's|output:|translated transcript)/i.test(lines[0])) {
    cleaned = lines.slice(1).join("\n").trimStart();
  }
  return { transcript: cleaned, provider: res.provider, model: res.model };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  let cleaned = raw.trim();
  const fence = cleaned.match(/```(?:json)?\s*(\{[\s\S]*\})\s*```/);
  if (fence) cleaned = fence[1];
  else {
    const brace = cleaned.match(/(\{[\s\S]*\})/);
    if (brace) cleaned = brace[1];
  }
  try {
    const parsed = JSON.parse(cleaned);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function asStrList(val: unknown): string[] {
  if (Array.isArray(val)) return val.map((x) => String(x).trim()).filter(Boolean);
  if (typeof val === "string" && val.trim()) {
    return val
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-•*\s]+/, "").trim())
      .filter(Boolean);
  }
  return [];
}

export async function generateStructuredSummary(params: {
  transcriptText: string;
  summaryLanguage: string;
  detailLevel: string;
  presetMode: string;
  env: CloudflareEnv;
}) {
  const { transcriptText, summaryLanguage, detailLevel, presetMode, env } = params;
  const prompt = `Analyze the following Urdu-English (or multilingual) transcript carefully.
Output language: ${summaryLanguage}
Requested primary detail level: ${detailLevel}
Mode focus: ${presetMode}

STRICT GROUNDING RULES:
1. Only summarize facts explicitly present in the transcript. NEVER invent names, dates, numbers, decisions, or quotes.
2. If no explicit decisions or action items appear in the transcript, return empty arrays [].
3. Understand Urdu, Roman Urdu, and English code-switching accurately and write output in ${summaryLanguage}.

Return a single valid JSON object with EXACTLY these keys:
{
  "short_summary": "2-3 concise sentences",
  "medium_summary": "1-2 clear paragraphs",
  "detailed_summary": "comprehensive multi-paragraph synthesis",
  "main_ideas": ["idea 1", "idea 2"],
  "important_points": ["point 1", "point 2"],
  "lecture_notes": "structured markdown study notes",
  "meeting_minutes": "structured markdown minutes",
  "decisions": ["decision 1"],
  "action_items": [
    {"title": "task description", "owner": "person or Unassigned", "due_date": null, "priority": "high|medium|low"}
  ],
  "keywords": ["keyword1", "keyword2"]
}

TRANSCRIPT:
${transcriptText.slice(0, 28000)}`;

  const res = await invokeCloudLlm(prompt, env, true);
  const parsed =
    extractJsonObject(res.text) ||
    ({
      short_summary: res.text.slice(0, 400),
      medium_summary: res.text.slice(0, 1200),
      detailed_summary: res.text,
      main_ideas: [],
      important_points: [],
      lecture_notes: "",
      meeting_minutes: "",
      decisions: [],
      action_items: [],
      keywords: [],
    } as Record<string, unknown>);

  const rawActions = Array.isArray(parsed.action_items) ? parsed.action_items : [];
  const cleanActions = rawActions
    .filter((a) => a && typeof a === "object" && String((a as Record<string, unknown>).title || "").trim())
    .map((a) => {
      const obj = a as Record<string, unknown>;
      const prio = String(obj.priority || "medium").toLowerCase();
      return {
        title: String(obj.title).trim().slice(0, 480),
        owner: String(obj.owner || "Unassigned").trim().slice(0, 120) || "Unassigned",
        due_date: obj.due_date ? String(obj.due_date).slice(0, 64) : null,
        priority: prio === "high" || prio === "medium" || prio === "low" ? prio : "medium",
      };
    });

  const mainIdeas = asStrList(parsed.main_ideas);
  const importantPoints = asStrList(parsed.important_points);
  const decisions = asStrList(parsed.decisions);
  const keywords = asStrList(parsed.keywords);
  const shortSummary = String(parsed.short_summary || "").trim();
  const mediumSummary = String(parsed.medium_summary || "").trim();
  const detailedSummary = String(parsed.detailed_summary || "").trim();
  const lectureNotes = String(parsed.lecture_notes || "").trim();
  const meetingMinutes = String(parsed.meeting_minutes || "").trim();

  const sections: Array<[string, string]> = [
    ["Short Summary", shortSummary],
    ["Medium Summary", mediumSummary],
    ["Detailed Summary", detailedSummary],
    ["Main Ideas", mainIdeas.map((x) => `- ${x}`).join("\n")],
    ["Important Points", importantPoints.map((x) => `- ${x}`).join("\n")],
    ["Lecture Notes", lectureNotes],
    ["Meeting Minutes", meetingMinutes],
    ["Decisions", decisions.map((x) => `- ${x}`).join("\n")],
    ["Action Items", cleanActions.map((a) => `- [${a.priority.toUpperCase()}] ${a.title} (Owner: ${a.owner})`).join("\n")],
    ["Important Keywords", keywords.join(", ")],
  ];
  const rawMarkdown = sections
    .filter(([, body]) => body)
    .map(([title, body]) => `## ${title}\n${body}`)
    .join("\n\n");

  return {
    short_summary: shortSummary,
    medium_summary: mediumSummary,
    detailed_summary: detailedSummary,
    main_ideas: mainIdeas,
    important_points: importantPoints,
    lecture_notes: lectureNotes,
    meeting_minutes: meetingMinutes,
    decisions,
    keywords,
    action_items: cleanActions,
    raw_markdown: rawMarkdown,
    provider_used: res.provider,
    model_used: res.model,
  };
}
