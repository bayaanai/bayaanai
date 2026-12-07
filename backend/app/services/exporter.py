"""Document and subtitle export generators: TXT, PDF, DOCX, SRT, VTT."""

from __future__ import annotations

import io
import json
import re
from pathlib import Path
from typing import Iterable

from docx import Document
from docx.shared import Pt, RGBColor
from fpdf import FPDF

from app.models import ActionItem, Project, Summary, Transcript, TranscriptSegment


def _format_srt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hrs, rem = divmod(ms_total, 3600000)
    mins, rem = divmod(rem, 60000)
    secs, ms = divmod(rem, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d},{ms:03d}"


def _format_vtt_ts(seconds: float) -> str:
    ms_total = max(0, int(round(seconds * 1000)))
    hrs, rem = divmod(ms_total, 3600000)
    mins, rem = divmod(rem, 60000)
    secs, ms = divmod(rem, 1000)
    return f"{hrs:02d}:{mins:02d}:{secs:02d}.{ms:03d}"


def _segments_or_fallback(
    segments: list[TranscriptSegment],
    transcript: Transcript | None,
) -> list[dict]:
    if segments:
        return [
            {
                "start": s.start_time,
                "end": s.end_time if s.end_time > s.start_time else s.start_time + 3.0,
                "speaker": s.speaker,
                "text": s.text,
            }
            for s in segments
            if s.text.strip()
        ]
    # Parse timestamped lines from edited_text if segments are absent
    raw_text = (transcript.edited_text if transcript else "") or ""
    parsed: list[dict] = []
    for idx, line in enumerate(raw_text.splitlines()):
        line = line.strip()
        if not line:
            continue
        m = re.match(r"^\[(\d+):(\d+(?:\.\d+)?)\]\s*(?:([^:]{1,40}):\s*)?(.*)$", line)
        if m:
            mins = int(m.group(1))
            secs = float(m.group(2))
            start = mins * 60 + secs
            speaker = m.group(3) or "Speaker 1"
            txt = m.group(4).strip()
        else:
            start = idx * 4.0
            speaker = "Speaker 1"
            txt = line
        if txt:
            parsed.append({"start": start, "end": start + 3.5, "speaker": speaker, "text": txt})
    # Fix end times sequentially
    for i in range(len(parsed) - 1):
        if parsed[i + 1]["start"] > parsed[i]["start"]:
            parsed[i]["end"] = parsed[i + 1]["start"]
    return parsed


def build_srt(segments: list[TranscriptSegment], transcript: Transcript | None) -> bytes:
    items = _segments_or_fallback(segments, transcript)
    blocks = []
    for idx, item in enumerate(items, start=1):
        blocks.append(
            f"{idx}\n{_format_srt_ts(item['start'])} --> {_format_srt_ts(item['end'])}\n"
            f"[{item['speaker']}] {item['text']}"
        )
    content = "\n\n".join(blocks) + ("\n" if blocks else "")
    return content.encode("utf-8")


def build_vtt(segments: list[TranscriptSegment], transcript: Transcript | None) -> bytes:
    items = _segments_or_fallback(segments, transcript)
    blocks = ["WEBVTT", ""]
    for idx, item in enumerate(items, start=1):
        blocks.append(
            f"{idx}\n{_format_vtt_ts(item['start'])} --> {_format_vtt_ts(item['end'])}\n"
            f"<v {item['speaker']}>{item['text']}"
        )
    content = "\n\n".join(blocks) + "\n"
    return content.encode("utf-8")


def _json_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        val = json.loads(raw)
        return [str(x) for x in val] if isinstance(val, list) else []
    except Exception:
        return []


def build_txt(
    project: Project,
    transcript: Transcript | None,
    summary: Summary | None,
    action_items: Iterable[ActionItem],
) -> bytes:
    lines = [
        "============================================================",
        "BAYAANAI — EVERY WORD HAS MEANING",
        "============================================================",
        f"Project: {project.title}",
        f"Type: {project.source_type.title()}",
        f"Language: {project.detected_language or project.language}",
        f"Status: {project.status}",
        f"Created: {project.created_at.isoformat()}",
        "",
        "--- TRANSCRIPT ---",
        (transcript.edited_text if transcript else "") or "(No transcript available)",
        "",
    ]
    if summary:
        lines.extend(
            [
                "--- AI SUMMARY ---",
                f"Summary Language: {summary.summary_language} | Mode: {summary.preset_mode} | Detail: {summary.detail_level}",
                f"Engine: {summary.provider_used} ({summary.model_used})",
                "",
                "[Short Summary]",
                summary.short_summary or "N/A",
                "",
                "[Medium Summary]",
                summary.medium_summary or "N/A",
                "",
                "[Detailed Summary]",
                summary.detailed_summary or "N/A",
                "",
                "[Main Ideas]",
                *([f"• {x}" for x in _json_list(summary.main_ideas_json)] or ["None listed."]),
                "",
                "[Important Points]",
                *([f"• {x}" for x in _json_list(summary.important_points_json)] or ["None listed."]),
                "",
                "[Lecture Notes]",
                summary.lecture_notes or "N/A",
                "",
                "[Meeting Minutes]",
                summary.meeting_minutes or "N/A",
                "",
                "[Decisions]",
                *([f"• {x}" for x in _json_list(summary.decisions_json)] or ["None listed."]),
                "",
                "[Important Keywords]",
                ", ".join(_json_list(summary.keywords_json)) or "None listed.",
                "",
            ]
        )
    items = list(action_items)
    if items:
        lines.append("--- ACTION ITEMS ---")
        for it in items:
            mark = "x" if it.completed else " "
            due = f" | Due: {it.due_date}" if it.due_date else ""
            lines.append(f"[{mark}] ({it.priority.upper()}) {it.title} — Owner: {it.owner}{due}")
        lines.append("")

    return "\n".join(lines).encode("utf-8")


def build_docx(
    project: Project,
    transcript: Transcript | None,
    segments: list[TranscriptSegment],
    summary: Summary | None,
    action_items: Iterable[ActionItem],
) -> bytes:
    doc = Document()
    title = doc.add_heading(f"BayaanAI — {project.title}", level=0)
    for run in title.runs:
        run.font.color.rgb = RGBColor(16, 16, 16)

    meta = doc.add_paragraph(
        f"Every Word Has Meaning  |  Type: {project.source_type.title()}  |  "
        f"Language: {project.detected_language or project.language}  |  Status: {project.status}"
    )
    meta.runs[0].font.size = Pt(9)
    meta.runs[0].font.color.rgb = RGBColor(100, 100, 100)

    if summary:
        doc.add_heading("Executive Summaries", level=1)
        if summary.short_summary:
            doc.add_heading("Short Summary", level=2)
            doc.add_paragraph(summary.short_summary)
        if summary.medium_summary:
            doc.add_heading("Medium Summary", level=2)
            doc.add_paragraph(summary.medium_summary)
        if summary.detailed_summary:
            doc.add_heading("Detailed Summary", level=2)
            doc.add_paragraph(summary.detailed_summary)

        ideas = _json_list(summary.main_ideas_json)
        if ideas:
            doc.add_heading("Main Ideas", level=2)
            for idea in ideas:
                doc.add_paragraph(idea, style="List Bullet")

        points = _json_list(summary.important_points_json)
        if points:
            doc.add_heading("Important Points", level=2)
            for pt_text in points:
                doc.add_paragraph(pt_text, style="List Bullet")

        if summary.lecture_notes:
            doc.add_heading("Lecture Notes", level=2)
            doc.add_paragraph(summary.lecture_notes)

        if summary.meeting_minutes:
            doc.add_heading("Meeting Minutes", level=2)
            doc.add_paragraph(summary.meeting_minutes)

        decisions = _json_list(summary.decisions_json)
        if decisions:
            doc.add_heading("Decisions", level=2)
            for dec in decisions:
                doc.add_paragraph(dec, style="List Bullet")

        keywords = _json_list(summary.keywords_json)
        if keywords:
            doc.add_heading("Important Keywords", level=2)
            doc.add_paragraph(", ".join(keywords))

    items = list(action_items)
    if items:
        doc.add_heading("Action Items", level=1)
        for it in items:
            state = "DONE" if it.completed else "OPEN"
            due = f" (Due: {it.due_date})" if it.due_date else ""
            doc.add_paragraph(
                f"[{state}] [{it.priority.upper()}] {it.title} — Owner: {it.owner}{due}",
                style="List Bullet",
            )

    doc.add_heading("Transcript", level=1)
    if segments:
        for seg in segments:
            p = doc.add_paragraph()
            ts_run = p.add_run(f"[{_format_vtt_ts(seg.start_time)[:-4]}] {seg.speaker}: ")
            ts_run.bold = True
            p.add_run(seg.text)
    else:
        doc.add_paragraph((transcript.edited_text if transcript else "") or "(No transcript available)")

    buf = io.BytesIO()
    doc.save(buf)
    return buf.getvalue()


def _find_unicode_font() -> str | None:
    candidates = [
        # Windows system fonts with Arabic/Urdu + Latin coverage
        r"C:\Windows\Fonts\tahoma.ttf",
        r"C:\Windows\Fonts\arial.ttf",
        r"C:\Windows\Fonts\seguisym.ttf",
        # Ubuntu / Debian Linux system fonts
        "/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf",
        "/usr/share/fonts/truetype/noto/NotoSans-Regular.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf",
    ]
    for path in candidates:
        if Path(path).exists():
            return path
    return None


def _shape_text_for_pdf(text: str, unicode_enabled: bool) -> str:
    if not text:
        return ""
    if not unicode_enabled:
        return text.encode("latin-1", "replace").decode("latin-1")
    has_rtl = any("\u0600" <= ch <= "\u06FF" for ch in text)
    if has_rtl:
        try:
            import arabic_reshaper
            from bidi.algorithm import get_display

            reshaped_lines = []
            for line in text.splitlines():
                if any("\u0600" <= ch <= "\u06FF" for ch in line):
                    reshaped_lines.append(get_display(arabic_reshaper.reshape(line)))
                else:
                    reshaped_lines.append(line)
            return "\n".join(reshaped_lines)
        except Exception:
            return text
    return text


def build_pdf(
    project: Project,
    transcript: Transcript | None,
    segments: list[TranscriptSegment],
    summary: Summary | None,
    action_items: Iterable[ActionItem],
) -> bytes:
    pdf = FPDF()
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_page()

    font_path = _find_unicode_font()
    unicode_enabled = False
    font_family = "Helvetica"
    if font_path:
        try:
            pdf.add_font("BayaanUnicode", "", font_path)
            font_family = "BayaanUnicode"
            unicode_enabled = True
        except Exception:
            font_family = "Helvetica"
            unicode_enabled = False

    def write_heading(text: str, size: int = 13):
        pdf.ln(3)
        pdf.set_x(pdf.l_margin)
        pdf.set_font(font_family, size=size)
        pdf.set_text_color(20, 20, 20)
        pdf.multi_cell(pdf.epw, 7, _shape_text_for_pdf(text, unicode_enabled), new_x="LMARGIN", new_y="NEXT")
        pdf.ln(1)

    def write_body(text: str, size: int = 10):
        pdf.set_x(pdf.l_margin)
        pdf.set_font(font_family, size=size)
        pdf.set_text_color(45, 45, 45)
        pdf.multi_cell(pdf.epw, 5.5, _shape_text_for_pdf(text, unicode_enabled), new_x="LMARGIN", new_y="NEXT")

    write_heading(f"BayaanAI — {project.title}", size=16)
    write_body(
        f"Every Word Has Meaning | Type: {project.source_type.title()} | "
        f"Language: {project.detected_language or project.language} | Status: {project.status}",
        size=9,
    )

    if summary:
        write_heading("AI Summary", size=13)
        if summary.short_summary:
            write_heading("Short Summary", size=11)
            write_body(summary.short_summary)
        if summary.medium_summary:
            write_heading("Medium Summary", size=11)
            write_body(summary.medium_summary)
        if summary.detailed_summary:
            write_heading("Detailed Summary", size=11)
            write_body(summary.detailed_summary)

        ideas = _json_list(summary.main_ideas_json)
        if ideas:
            write_heading("Main Ideas", size=11)
            write_body("\n".join(f"- {x}" for x in ideas))

        points = _json_list(summary.important_points_json)
        if points:
            write_heading("Important Points", size=11)
            write_body("\n".join(f"- {x}" for x in points))

        if summary.lecture_notes:
            write_heading("Lecture Notes", size=11)
            write_body(summary.lecture_notes)

        if summary.meeting_minutes:
            write_heading("Meeting Minutes", size=11)
            write_body(summary.meeting_minutes)

        decisions = _json_list(summary.decisions_json)
        if decisions:
            write_heading("Decisions", size=11)
            write_body("\n".join(f"- {x}" for x in decisions))

        keywords = _json_list(summary.keywords_json)
        if keywords:
            write_heading("Keywords", size=11)
            write_body(", ".join(keywords))

    items = list(action_items)
    if items:
        write_heading("Action Items", size=13)
        for it in items:
            state = "DONE" if it.completed else "OPEN"
            write_body(f"- [{state}] ({it.priority.upper()}) {it.title} — Owner: {it.owner}")

    write_heading("Transcript", size=13)
    if segments:
        for seg in segments:
            write_body(f"[{_format_vtt_ts(seg.start_time)[:-4]}] {seg.speaker}: {seg.text}")
    else:
        write_body((transcript.edited_text if transcript else "") or "(No transcript available)")

    return bytes(pdf.output())
