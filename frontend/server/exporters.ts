function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, "0");
}

function pad3(n: number): string {
  return String(Math.floor(n)).padStart(3, "0");
}

export function formatSrtTs(seconds: number): string {
  const msTotal = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(msTotal / 3_600_000);
  const remH = msTotal % 3_600_000;
  const mins = Math.floor(remH / 60_000);
  const remM = remH % 60_000;
  const secs = Math.floor(remM / 1000);
  const ms = remM % 1000;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)},${pad3(ms)}`;
}

export function formatVttTs(seconds: number): string {
  const msTotal = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(msTotal / 3_600_000);
  const remH = msTotal % 3_600_000;
  const mins = Math.floor(remH / 60_000);
  const remM = remH % 60_000;
  const secs = Math.floor(remM / 1000);
  const ms = remM % 1000;
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}.${pad3(ms)}`;
}

export interface ExportSegmentInput {
  start_time: number;
  end_time: number;
  speaker: string;
  text: string;
}

function normalizeSegments(segments: ExportSegmentInput[], editedText: string) {
  const valid = segments
    .filter((s) => (s.text || "").trim())
    .map((s) => ({
      start: Number(s.start_time || 0),
      end: Number(s.end_time) > Number(s.start_time) ? Number(s.end_time) : Number(s.start_time || 0) + 3.0,
      speaker: s.speaker || "Speaker 1",
      text: s.text.trim(),
    }));
  if (valid.length > 0) return valid;

  const parsed: Array<{ start: number; end: number; speaker: string; text: string }> = [];
  const lines = (editedText || "").split(/\r?\n/);
  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) return;
    const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(?:([^:]{1,40}):\s*)?(.*)$/);
    if (m) {
      const start = Number(m[1]) * 60 + Number(m[2]);
      const speaker = (m[3] || "Speaker 1").trim();
      const text = (m[4] || "").trim();
      if (text) parsed.push({ start, end: start + 3.5, speaker, text });
    } else {
      const start = idx * 4.0;
      parsed.push({ start, end: start + 3.5, speaker: "Speaker 1", text: line });
    }
  });
  for (let i = 0; i < parsed.length - 1; i += 1) {
    if (parsed[i + 1].start > parsed[i].start) {
      parsed[i].end = parsed[i + 1].start;
    }
  }
  return parsed;
}

export function buildSrt(segments: ExportSegmentInput[], editedText: string): string {
  const items = normalizeSegments(segments, editedText);
  const blocks = items.map(
    (item, idx) => `${idx + 1}\n${formatSrtTs(item.start)} --> ${formatSrtTs(item.end)}\n[${item.speaker}] ${item.text}`
  );
  return blocks.length > 0 ? `${blocks.join("\n\n")}\n` : "";
}

export function buildVtt(segments: ExportSegmentInput[], editedText: string): string {
  const items = normalizeSegments(segments, editedText);
  const blocks = ["WEBVTT", ""];
  items.forEach((item, idx) => {
    blocks.push(`${idx + 1}\n${formatVttTs(item.start)} --> ${formatVttTs(item.end)}\n<v ${item.speaker}>${item.text}`);
  });
  return `${blocks.join("\n\n")}\n`;
}

function parseJsonList(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map((x) => String(x)) : [];
  } catch {
    return [];
  }
}

export function buildTxt(params: {
  project: {
    title: string;
    source_type: string;
    language: string;
    detected_language?: string | null;
    status: string;
  };
  transcriptEditedText: string;
  summary: Record<string, any> | null;
  actionItems: Array<{ title: string; owner: string; due_date?: string | null; priority: string; completed: boolean }>;
}): string {
  const { project, transcriptEditedText, summary, actionItems } = params;
  const lines: string[] = [
    "============================================================",
    "BAYAANAI — EVERY WORD HAS MEANING",
    "============================================================",
    `Project: ${project.title}`,
    `Type: ${project.source_type} | Language: ${project.detected_language || project.language} | Status: ${project.status}`,
    "",
  ];

  if (summary) {
    lines.push("--- EXECUTIVE SUMMARIES ---");
    if (summary.short_summary) lines.push("Short Summary:", summary.short_summary, "");
    if (summary.medium_summary) lines.push("Medium Summary:", summary.medium_summary, "");
    if (summary.detailed_summary) lines.push("Detailed Summary:", summary.detailed_summary, "");

    const ideas = parseJsonList(summary.main_ideas_json);
    if (ideas.length) {
      lines.push("Main Ideas:");
      ideas.forEach((i) => lines.push(`  - ${i}`));
      lines.push("");
    }
    const pts = parseJsonList(summary.important_points_json);
    if (pts.length) {
      lines.push("Important Points:");
      pts.forEach((p) => lines.push(`  - ${p}`));
      lines.push("");
    }
    if (summary.lecture_notes) lines.push("Lecture Notes:", summary.lecture_notes, "");
    if (summary.meeting_minutes) lines.push("Meeting Minutes:", summary.meeting_minutes, "");

    const decisions = parseJsonList(summary.decisions_json);
    if (decisions.length) {
      lines.push("Decisions:");
      decisions.forEach((d) => lines.push(`  - ${d}`));
      lines.push("");
    }
    const keywords = parseJsonList(summary.keywords_json);
    if (keywords.length) lines.push(`Keywords: ${keywords.join(", ")}`, "");
  }

  if (actionItems.length) {
    lines.push("--- ACTION ITEMS ---");
    actionItems.forEach((it) => {
      const done = it.completed ? "[DONE]" : "[OPEN]";
      const due = it.due_date ? ` | Due: ${it.due_date}` : "";
      lines.push(`  - ${done} (${String(it.priority || "medium").toUpperCase()}) ${it.title} — Owner: ${it.owner}${due}`);
    });
    lines.push("");
  }

  lines.push("--- TRANSCRIPT ---", transcriptEditedText || "(No transcript saved yet)");
  return `${lines.join("\n")}\n`;
}
