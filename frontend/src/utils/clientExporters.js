import { Document, HeadingLevel, Packer, Paragraph, TextRun } from "docx";
import { jsPDF } from "jspdf";

function hasArabicScript(text) {
  return /[\u0600-\u06FF]/.test(text || "");
}

function formatVttShort(seconds) {
  const s = Math.max(0, Number(seconds || 0));
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export async function buildClientDocxBlob(project) {
  const sd = project.summary_detail || null;
  const actionItems = project.action_items || [];
  const segments = project.segments || [];

  const children = [];
  const pushPara = (text, opts = {}) => {
    const val = String(text || "");
    const rtl = hasArabicScript(val);
    children.push(
      new Paragraph({
        bidirectional: rtl,
        heading: opts.heading,
        bullet: opts.bullet ? { level: 0 } : undefined,
        children: [
          new TextRun({
            text: val,
            bold: Boolean(opts.bold),
            size: opts.size || 22,
            color: opts.color || "111111",
          }),
        ],
      })
    );
  };

  pushPara(`BayaanAI — ${project.title || "Recording"}`, { heading: HeadingLevel.TITLE, bold: true, size: 32 });
  pushPara(
    `Every Word Has Meaning | Type: ${project.source_type || "lecture"} | Language: ${
      project.detected_language || project.language || "auto"
    } | Status: ${project.status || "uploaded"}`,
    { size: 18, color: "555555" }
  );

  if (sd) {
    pushPara("Executive Summaries", { heading: HeadingLevel.HEADING_1, bold: true, size: 26 });
    if (sd.short_summary) {
      pushPara("Short Summary", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.short_summary);
    }
    if (sd.medium_summary) {
      pushPara("Medium Summary", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.medium_summary);
    }
    if (sd.detailed_summary) {
      pushPara("Detailed Summary", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.detailed_summary);
    }
    if (Array.isArray(sd.main_ideas) && sd.main_ideas.length) {
      pushPara("Main Ideas", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      sd.main_ideas.forEach((idea) => pushPara(idea, { bullet: true }));
    }
    if (Array.isArray(sd.important_points) && sd.important_points.length) {
      pushPara("Important Points", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      sd.important_points.forEach((pt) => pushPara(pt, { bullet: true }));
    }
    if (sd.lecture_notes) {
      pushPara("Lecture Notes", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.lecture_notes);
    }
    if (sd.meeting_minutes) {
      pushPara("Meeting Minutes", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.meeting_minutes);
    }
    if (Array.isArray(sd.decisions) && sd.decisions.length) {
      pushPara("Decisions", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      sd.decisions.forEach((dec) => pushPara(dec, { bullet: true }));
    }
    if (Array.isArray(sd.keywords) && sd.keywords.length) {
      pushPara("Important Keywords", { heading: HeadingLevel.HEADING_2, bold: true, size: 24 });
      pushPara(sd.keywords.join(", "));
    }
  }

  if (actionItems.length) {
    pushPara("Action Items", { heading: HeadingLevel.HEADING_1, bold: true, size: 26 });
    actionItems.forEach((it) => {
      const state = it.completed ? "DONE" : "OPEN";
      const due = it.due_date ? ` (Due: ${it.due_date})` : "";
      pushPara(`[${state}] [${String(it.priority || "medium").toUpperCase()}] ${it.title} — Owner: ${it.owner}${due}`, {
        bullet: true,
      });
    });
  }

  pushPara("Transcript", { heading: HeadingLevel.HEADING_1, bold: true, size: 26 });
  if (segments.length) {
    segments.forEach((seg) => {
      const line = `[${formatVttShort(seg.start_time)}] ${seg.speaker || "Speaker 1"}: ${seg.text || ""}`;
      pushPara(line);
    });
  } else {
    pushPara(project.transcript || "(No transcript available)");
  }

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBlob(doc);
}

/**
 * Render readable mixed Urdu (Nastaliq/Arabic RTL) + English LTR A4 pages into a real PDF using
 * the browser's native HarfBuzz text shaping engine + jsPDF, avoiding missing TTF glyphs in edge workers.
 */
export async function buildClientPdfBlob(project) {
  if (document?.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const sd = project.summary_detail || null;
  const actionItems = project.action_items || [];
  const segments = project.segments || [];

  const blocks = [];
  blocks.push({ kind: "title", text: `BayaanAI — ${project.title || "Recording"}` });
  blocks.push({
    kind: "meta",
    text: `Every Word Has Meaning | Type: ${project.source_type || "lecture"} | Language: ${
      project.detected_language || project.language || "auto"
    } | Status: ${project.status || "uploaded"}`,
  });

  if (sd) {
    blocks.push({ kind: "heading", text: "AI Summary" });
    if (sd.short_summary) {
      blocks.push({ kind: "subheading", text: "Short Summary" });
      blocks.push({ kind: "body", text: sd.short_summary });
    }
    if (sd.medium_summary) {
      blocks.push({ kind: "subheading", text: "Medium Summary" });
      blocks.push({ kind: "body", text: sd.medium_summary });
    }
    if (sd.detailed_summary) {
      blocks.push({ kind: "subheading", text: "Detailed Summary" });
      blocks.push({ kind: "body", text: sd.detailed_summary });
    }
    if (Array.isArray(sd.main_ideas) && sd.main_ideas.length) {
      blocks.push({ kind: "subheading", text: "Main Ideas" });
      sd.main_ideas.forEach((x) => blocks.push({ kind: "body", text: `• ${x}` }));
    }
    if (Array.isArray(sd.important_points) && sd.important_points.length) {
      blocks.push({ kind: "subheading", text: "Important Points" });
      sd.important_points.forEach((x) => blocks.push({ kind: "body", text: `• ${x}` }));
    }
    if (sd.lecture_notes) {
      blocks.push({ kind: "subheading", text: "Lecture Notes" });
      blocks.push({ kind: "body", text: sd.lecture_notes });
    }
    if (sd.meeting_minutes) {
      blocks.push({ kind: "subheading", text: "Meeting Minutes" });
      blocks.push({ kind: "body", text: sd.meeting_minutes });
    }
    if (Array.isArray(sd.decisions) && sd.decisions.length) {
      blocks.push({ kind: "subheading", text: "Decisions" });
      sd.decisions.forEach((x) => blocks.push({ kind: "body", text: `• ${x}` }));
    }
    if (Array.isArray(sd.keywords) && sd.keywords.length) {
      blocks.push({ kind: "subheading", text: "Keywords" });
      blocks.push({ kind: "body", text: sd.keywords.join(", ") });
    }
  }

  if (actionItems.length) {
    blocks.push({ kind: "heading", text: "Action Items" });
    actionItems.forEach((it) => {
      const state = it.completed ? "DONE" : "OPEN";
      blocks.push({
        kind: "body",
        text: `• [${state}] (${String(it.priority || "medium").toUpperCase()}) ${it.title} — Owner: ${it.owner}`,
      });
    });
  }

  blocks.push({ kind: "heading", text: "Transcript" });
  if (segments.length) {
    segments.forEach((seg) => {
      blocks.push({
        kind: "body",
        text: `[${formatVttShort(seg.start_time)}] ${seg.speaker || "Speaker 1"}: ${seg.text || ""}`,
      });
    });
  } else {
    blocks.push({ kind: "body", text: project.transcript || "(No transcript available)" });
  }

  const pageW = 1190;
  const pageH = 1684;
  const margin = 84;
  const contentW = pageW - margin * 2;
  const pages = [];

  const newPageCanvas = () => {
    const canvas = document.createElement("canvas");
    canvas.width = pageW;
    canvas.height = pageH;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, pageW, pageH);
    return { canvas, ctx };
  };

  let { canvas, ctx } = newPageCanvas();
  let y = margin;

  const fontFor = (kind, text) => {
    const urduSuffix = hasArabicScript(text) ? '"Noto Nastaliq Urdu", Tahoma, Arial, sans-serif' : 'Inter, Arial, sans-serif';
    if (kind === "title") return { font: `700 34px ${urduSuffix}`, lineH: 48, gap: 14, color: "#111111" };
    if (kind === "meta") return { font: `400 18px ${urduSuffix}`, lineH: 26, gap: 18, color: "#555555" };
    if (kind === "heading") return { font: `700 25px ${urduSuffix}`, lineH: 36, gap: 10, color: "#111111" };
    if (kind === "subheading") return { font: `600 21px ${urduSuffix}`, lineH: 32, gap: 8, color: "#222222" };
    const extraLineH = hasArabicScript(text) ? 42 : 30;
    return { font: `400 20px ${urduSuffix}`, lineH: extraLineH, gap: 8, color: "#2d2d2d" };
  };

  const wrapLines = (text, maxWidth, font) => {
    ctx.font = font;
    const wrapped = [];
    for (const para of String(text || "").split(/\r?\n/)) {
      if (!para.trim()) {
        wrapped.push("");
        continue;
      }
      const words = para.split(/\s+/);
      let current = "";
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          if (current) wrapped.push(current);
          current = word;
        }
      }
      if (current) wrapped.push(current);
    }
    return wrapped;
  };

  for (const blk of blocks) {
    const style = fontFor(blk.kind, blk.text);
    const lines = wrapLines(blk.text, contentW, style.font);
    const rtl = hasArabicScript(blk.text);

    for (const line of lines) {
      if (y + style.lineH > pageH - margin) {
        pages.push(canvas);
        const next = newPageCanvas();
        canvas = next.canvas;
        ctx = next.ctx;
        y = margin;
      }
      ctx.font = style.font;
      ctx.fillStyle = style.color;
      ctx.direction = rtl ? "rtl" : "ltr";
      ctx.textAlign = rtl ? "right" : "left";
      const x = rtl ? pageW - margin : margin;
      ctx.fillText(line, x, y + style.lineH * 0.72);
      y += style.lineH;
    }
    y += style.gap;
  }
  pages.push(canvas);

  const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  const a4W = pdf.internal.pageSize.getWidth();
  const a4H = pdf.internal.pageSize.getHeight();
  pages.forEach((pg, idx) => {
    if (idx > 0) pdf.addPage();
    pdf.addImage(pg.toDataURL("image/png"), "PNG", 0, 0, a4W, a4H);
  });

  return pdf.output("blob");
}
