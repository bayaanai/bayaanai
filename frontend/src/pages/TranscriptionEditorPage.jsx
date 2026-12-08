import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  Check,
  Download,
  History,
  Languages,
  Loader2,
  Mic,
  Pencil,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import AppShell from "../components/AppShell";
import StatusBadge from "../components/StatusBadge";
import WaveformPlayer from "../components/WaveformPlayer";
import {
  apiFetch,
  downloadProjectExport,
  formatDuration,
  getMediaStreamUrl,
} from "../api/client";
import { useToast } from "../context/ToastContext";

function formatTs(seconds) {
  const mins = Math.floor((seconds || 0) / 60);
  const secs = ((seconds || 0) % 60).toFixed(2).padStart(5, "0");
  return `${String(mins).padStart(2, "0")}:${secs}`;
}

export default function TranscriptionEditorPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { notify } = useToast();

  const [projectsList, setProjectsList] = useState([]);
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);

  const [segments, setSegments] = useState([]);
  const [rawText, setRawText] = useState("");
  const [viewMode, setViewMode] = useState("segments"); // segments | raw | original
  const [searchQuery, setSearchQuery] = useState("");
  const [language, setLanguage] = useState("auto");

  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState(null);

  const [transcribing, setTranscribing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [converting, setConverting] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [showWordsFor, setShowWordsFor] = useState(null);
  const [inlineError, setInlineError] = useState("");
  const [editingMeta, setEditingMeta] = useState(false);
  const [metaTitle, setMetaTitle] = useState("");
  const [metaType, setMetaType] = useState("lecture");
  const [savingMeta, setSavingMeta] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setInlineError("");
    try {
      const list = await apiFetch("/api/projects");
      setProjectsList(list || []);
      const targetId = id || list?.[0]?.id;
      if (!targetId) {
        setProject(null);
        setLoading(false);
        return;
      }
      const detail = await apiFetch(`/api/projects/${targetId}`);
      setProject(detail);
      setEditingMeta(false);
      setMetaTitle(detail.title || "");
      setMetaType(detail.source_type || "lecture");
      setLanguage(detail.language || "auto");
      setRawText(detail.transcript || "");
      setSegments(detail.segments || []);
      setDirty(false);
    } catch (err) {
      const msg = err.message || "Failed to load project.";
      setInlineError(msg);
      notify(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [id, notify]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Poll automatically while background transcription is running
  useEffect(() => {
    if (!project || project.status !== "transcribing") return;
    setTranscribing(true);
    const id = setInterval(async () => {
      try {
        const detail = await apiFetch(`/api/projects/${project.id}`);
        if (detail.status !== "transcribing") {
          setProject(detail);
          setRawText(detail.transcript || "");
          setSegments(detail.segments || []);
          setTranscribing(false);
          if (detail.status === "transcribed") {
            notify(`Transcription complete (${detail.detected_language || detail.language}).`, "success");
          } else if (detail.status === "failed") {
            notify(detail.error_message || "Transcription failed.", "error", 7000);
          }
        }
      } catch {
        // Keep polling cleanly on transient glitch
      }
    }, 2500);
    return () => clearInterval(id);
  }, [project?.id, project?.status, notify]);

  const rebuildRawFromSegments = (segs) =>
    segs
      .map((s) => `[${formatTs(s.start_time)}] ${s.speaker || "Speaker 1"}: ${s.text}`)
      .join("\n");

  const updateSegment = (idx, patch) => {
    setSegments((prev) => {
      const next = prev.map((s, i) => (i === idx ? { ...s, ...patch } : s));
      setRawText(rebuildRawFromSegments(next));
      return next;
    });
    setDirty(true);
  };

  const handleTranscribe = async () => {
    if (!project) return;
    setInlineError("");
    setTranscribing(true);
    try {
      const res = await apiFetch(
        `/api/projects/${project.id}/transcribe?language=${encodeURIComponent(
          language
        )}&async_job=true`,
        { method: "POST" }
      );
      if (res?.async_job) {
        notify("Transcription started in background...", "info");
        await loadWorkspace();
      } else {
        if (res.warning) notify(res.warning, "info", 7000);
        else notify(`Transcription complete (${res.language}).`, "success");
        await loadWorkspace();
        setTranscribing(false);
      }
    } catch (err) {
      const msg = err.message || "Transcription failed.";
      setInlineError(msg);
      notify(msg, "error", 7000);
      setTranscribing(false);
    }
  };

  const handleSaveMeta = async (e) => {
    e.preventDefault();
    if (!project || !metaTitle.trim()) return;
    setSavingMeta(true);
    setInlineError("");
    try {
      await apiFetch(`/api/projects/${project.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          title: metaTitle.trim(),
          source_type: metaType,
        }),
      });
      setEditingMeta(false);
      notify("Project details updated.", "success");
      await loadWorkspace();
    } catch (err) {
      const msg = err.message || "Failed to update project details.";
      setInlineError(msg);
      notify(msg, "error");
    } finally {
      setSavingMeta(false);
    }
  };

  const handleSave = async () => {
    if (!project) return;
    setSaving(true);
    try {
      await apiFetch(`/api/projects/${project.id}/transcript`, {
        method: "PATCH",
        body: JSON.stringify({
          transcript: rawText,
          segments: viewMode === "segments" && segments.length > 0 ? segments : null,
        }),
      });
      setDirty(false);
      notify("Transcript changes saved.", "success");
      await loadWorkspace();
    } catch (err) {
      notify(err.message || "Could not save changes.", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!project) return;
    if (!window.confirm("Restore the original preserved AI transcript? Your current edits will be overwritten.")) {
      return;
    }
    try {
      const res = await apiFetch(`/api/projects/${project.id}/transcript/restore`, {
        method: "POST",
      });
      setRawText(res.transcript || "");
      setDirty(false);
      notify("Original transcript restored.", "success");
      await loadWorkspace();
    } catch (err) {
      notify(err.message || "Restore failed.", "error");
    }
  };

  const handleConvertScript = async (targetScript) => {
    if (!project) return;
    setInlineError("");
    setConverting(true);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/transcript/convert-script`, {
        method: "POST",
        body: JSON.stringify({ target_script: targetScript, text: rawText }),
      });
      setRawText(res.transcript || "");
      setViewMode("raw");
      setDirty(false);
      notify(
        `Converted to ${targetScript === "roman_urdu" ? "Roman Urdu" : "Native Urdu"} (${res.provider_used}).`,
        "success"
      );
      await loadWorkspace();
    } catch (err) {
      const msg = err.message || "Script conversion failed.";
      setInlineError(msg);
      notify(msg, "error", 7000);
    } finally {
      setConverting(false);
    }
  };

  const handleTranslate = async (targetLanguage) => {
    if (!project) return;
    setInlineError("");
    setTranslating(true);
    try {
      const res = await apiFetch(`/api/projects/${project.id}/transcript/translate`, {
        method: "POST",
        body: JSON.stringify({ target_language: targetLanguage, text: rawText }),
      });
      setRawText(res.transcript || "");
      setViewMode("raw");
      setDirty(false);
      notify(
        `Translated to ${targetLanguage === "en" ? "English" : "Urdu"} (${res.provider_used}).`,
        "success"
      );
      await loadWorkspace();
    } catch (err) {
      const msg = err.message || "Translation failed.";
      setInlineError(msg);
      notify(msg, "error", 7000);
    } finally {
      setTranslating(false);
    }
  };

  const filteredSegments = useMemo(() => {
    if (!searchQuery.trim()) return segments;
    const q = searchQuery.toLowerCase();
    return segments.filter(
      (s) =>
        s.text.toLowerCase().includes(q) ||
        s.speaker.toLowerCase().includes(q) ||
        s.language_label.toLowerCase().includes(q)
    );
  }, [segments, searchQuery]);

  if (loading) {
    return (
      <AppShell title="Transcription Editor">
        <div className="surface-card" style={{ padding: 42, textAlign: "center", color: "var(--text-secondary)" }}>
          Loading Transcription Studio...
        </div>
      </AppShell>
    );
  }

  if (!project) {
    return (
      <AppShell title="Transcription Editor">
        <div className="surface-card" style={{ padding: 42, textAlign: "center" }}>
          <h2 style={{ marginTop: 0 }}>No recording selected</h2>
          <p style={{ color: "var(--text-secondary)" }}>
            Upload a lecture or meeting recording first to open the Transcription Editor.
          </p>
          <Link to="/upload" className="btn btn-primary">
            Upload Recording
          </Link>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Transcription Studio"
      subtitle={project.title}
      actions={
        <div style={{ display: "flex", gap: 8 }}>
          <Link to={`/projects/${project.id}/summary`} className="btn btn-secondary btn-sm">
            <Sparkles size={14} />
            AI Summary Studio
          </Link>
        </div>
      }
    >
      {/* Project Selector & Metadata Bar */}
      <div
        className="surface-card"
        style={{
          padding: 16,
          marginBottom: 18,
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", flex: 1 }}>
            <select
              aria-label="Switch project"
              className="select"
              style={{ maxWidth: 280 }}
              value={project.id}
              onChange={(e) => navigate(`/projects/${e.target.value}/editor`)}
            >
              {projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Rename or edit project details"
              onClick={() => {
                setMetaTitle(project.title || "");
                setMetaType(project.source_type || "lecture");
                setEditingMeta((v) => !v);
              }}
            >
              {editingMeta ? <X size={14} /> : <Pencil size={14} />}
              {editingMeta ? "Cancel" : "Rename"}
            </button>
            <StatusBadge status={project.status} />
            <span className="badge">{project.source_type}</span>
            <span className="badge">
              {project.detected_language || project.language}
            </span>
            {project.transcript_detail?.word_count > 0 && (
              <span className="mono" style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {project.transcript_detail.word_count} words · {project.transcript_detail.engine_used}
              </span>
            )}
          </div>

          {project.uploaded_file ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <select
                aria-label="Transcription language"
                className="select"
                style={{ width: 170 }}
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
              >
                <option value="auto">Auto Detect</option>
                <option value="ur">Urdu (اردو)</option>
                <option value="en">English</option>
                <option value="roman-ur">Roman Urdu</option>
                <option value="hi">Hindi</option>
                <option value="hinglish">Hinglish</option>
                <option value="pa">Punjabi</option>
                <option value="bn">Bengali</option>
                <option value="ta">Tamil</option>
              </select>

              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={transcribing}
                onClick={handleTranscribe}
              >
                {transcribing ? <Loader2 size={14} /> : <Mic size={14} />}
                {transcribing
                  ? "Transcribing..."
                  : project.transcript
                  ? "Re-Transcribe"
                  : "Transcribe Audio"}
              </button>
            </div>
          ) : (
            <Link to={`/projects/${project.id}/translate`} className="btn btn-secondary btn-sm">
              <Languages size={14} />
              Open in Text Studio
            </Link>
          )}
        </div>

        {editingMeta && (
          <form
            onSubmit={handleSaveMeta}
            className="surface-panel"
            style={{
              padding: 12,
              display: "flex",
              flexWrap: "wrap",
              gap: 10,
              alignItems: "center",
            }}
          >
            <input
              aria-label="Project title"
              className="input"
              style={{ flex: 1, minWidth: 200 }}
              value={metaTitle}
              onChange={(e) => setMetaTitle(e.target.value)}
              placeholder="Project title"
              required
            />
            <select
              aria-label="Project category"
              className="select"
              style={{ width: 170 }}
              value={metaType}
              onChange={(e) => setMetaType(e.target.value)}
            >
              <option value="lecture">Lecture</option>
              <option value="meeting">Meeting</option>
              <option value="interview">Interview</option>
              <option value="text">Text &amp; Translation</option>
              <option value="other">Other</option>
            </select>
            <button type="submit" className="btn btn-primary btn-sm" disabled={savingMeta}>
              <Save size={14} />
              {savingMeta ? "Saving..." : "Save Details"}
            </button>
          </form>
        )}
      </div>

      {/* Synced Audio/Video Waveform Player (only when media is attached) */}
      {project.uploaded_file && project.media_token && (
        <div style={{ marginBottom: 18 }}>
          <WaveformPlayer
            src={getMediaStreamUrl(project.id, project.media_token)}
            mediaKind={project.media_kind}
            seekRequest={seekRequest}
            onTimeUpdate={setCurrentTime}
          />
        </div>
      )}

      {(inlineError || project.error_message) && (
        <div
          role="alert"
          className="surface-panel"
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            borderColor: "#777",
            fontSize: 13,
            display: "flex",
            alignItems: "center",
            gap: 10,
          }}
        >
          <AlertCircle size={16} style={{ flexShrink: 0 }} />
          <div>
            <strong>{inlineError ? "Notice:" : "Engine Notice:"}</strong>{" "}
            {inlineError || project.error_message}
          </div>
        </div>
      )}

      {/* Editor Toolbar */}
      <div className="surface-card" style={{ padding: 20 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "segments" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewMode("segments")}
            >
              Timeline Segments ({segments.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "raw" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewMode("raw")}
            >
              Full Transcript
            </button>
            <button
              type="button"
              className={`btn btn-sm ${viewMode === "original" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setViewMode("original")}
            >
              <History size={13} />
              Original Preserved
            </button>
          </div>

          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <div style={{ position: "relative" }}>
              <Search
                size={14}
                style={{
                  position: "absolute",
                  left: 10,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-secondary)",
                }}
              />
              <input
                type="search"
                className="input"
                placeholder="Search transcript..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{ paddingLeft: 30, paddingTop: 7, paddingBottom: 7, width: 200 }}
              />
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={converting || translating || !rawText.trim()}
              onClick={() => handleConvertScript("roman_urdu")}
              title="Convert Urdu script to Roman Urdu using configured AI LLM"
            >
              <Languages size={14} />
              {converting ? "Converting..." : "To Roman Urdu"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={converting || translating || !rawText.trim()}
              onClick={() => handleConvertScript("native_urdu")}
              title="Convert Roman Urdu text into Urdu Nastaliq/Arabic script"
            >
              {converting ? "Converting..." : "To Native Urdu"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={translating || converting || !rawText.trim()}
              onClick={() => handleTranslate("en")}
              title="Translate Urdu or code-switched text into English"
            >
              {translating ? "Translating..." : "Urdu -> English"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={translating || converting || !rawText.trim()}
              onClick={() => handleTranslate("ur")}
              title="Translate English text into Urdu script"
            >
              {translating ? "Translating..." : "English -> Urdu"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={saving}
              onClick={handleSave}
            >
              {dirty ? <Save size={14} /> : <Check size={14} />}
              {saving ? "Saving..." : dirty ? "Save Changes*" : "Saved"}
            </button>
          </div>
        </div>

        {/* Segments View */}
        {viewMode === "segments" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {filteredSegments.length === 0 ? (
              <div className="surface-panel" style={{ padding: 28, textAlign: "center", color: "var(--text-secondary)" }}>
                {segments.length === 0
                  ? 'No timestamped segments yet. Click "Transcribe Audio" above or switch to "Full Transcript" to paste/edit text manually.'
                  : "No segments match your search query."}
              </div>
            ) : (
              filteredSegments.map((seg) => {
                const realIdx = segments.findIndex((x) => x.segment_index === seg.segment_index);
                const isActive =
                  currentTime >= seg.start_time &&
                  currentTime <= (seg.end_time > seg.start_time ? seg.end_time : seg.start_time + 3);
                const hasWords = Array.isArray(seg.words) && seg.words.length > 0;

                return (
                  <div
                    key={`${seg.id || seg.segment_index}`}
                    className="surface-panel"
                    style={{
                      padding: 14,
                      borderColor: isActive ? "#ffffff" : "var(--border)",
                      background: isActive ? "#1e1e1e" : "var(--bg-secondary)",
                      transition: "all 150ms ease",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 8,
                        alignItems: "center",
                        marginBottom: 8,
                      }}
                    >
                      <button
                        type="button"
                        className={`btn btn-sm ${isActive ? "btn-primary" : "btn-secondary"}`}
                        onClick={() =>
                          setSeekRequest({ time: seg.start_time, autoPlay: true, ts: Date.now() })
                        }
                        style={{ padding: "4px 9px", fontSize: 11.5 }}
                        title="Jump audio to this segment"
                      >
                        {formatDuration(seg.start_time)} → {formatDuration(seg.end_time)}
                      </button>

                      <input
                        aria-label="Speaker name"
                        className="input"
                        value={seg.speaker}
                        onChange={(e) => updateSegment(realIdx, { speaker: e.target.value })}
                        style={{ width: 135, padding: "4px 8px", fontSize: 12 }}
                      />

                      <input
                        aria-label="Language label"
                        className="input mono"
                        value={seg.language_label}
                        onChange={(e) => updateSegment(realIdx, { language_label: e.target.value })}
                        style={{ width: 78, padding: "4px 8px", fontSize: 11.5, textAlign: "center" }}
                      />

                      {hasWords && (
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ fontSize: 11.5, marginLeft: "auto" }}
                          onClick={() =>
                            setShowWordsFor(
                              showWordsFor === seg.segment_index ? null : seg.segment_index
                            )
                          }
                        >
                          {showWordsFor === seg.segment_index
                            ? "Hide Word Timestamps"
                            : `Words (${seg.words.length})`}
                        </button>
                      )}
                    </div>

                    <textarea
                      rows={2}
                      className="textarea bidi-auto"
                      value={seg.text}
                      onChange={(e) => updateSegment(realIdx, { text: e.target.value })}
                      style={{ resize: "vertical" }}
                    />

                    {hasWords && showWordsFor === seg.segment_index && (
                      <div
                        style={{
                          marginTop: 8,
                          display: "flex",
                          flexWrap: "wrap",
                          gap: 6,
                        }}
                      >
                        {seg.words.map((w, wi) => (
                          <button
                            key={`${wi}-${w.start}`}
                            type="button"
                            className="badge"
                            style={{ cursor: "pointer", fontSize: 11 }}
                            onClick={() =>
                              setSeekRequest({ time: w.start, autoPlay: true, ts: Date.now() })
                            }
                            title={`Jump to ${w.start}s`}
                          >
                            <span>{w.word}</span>
                            <span style={{ color: "var(--text-muted)" }}>{w.start}s</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}

        {/* Full Raw Editor View */}
        {viewMode === "raw" && (
          <div>
            <textarea
              rows={15}
              className="textarea bidi-auto"
              placeholder="Transcript text will appear here after transcription, or paste/edit your transcript directly..."
              value={rawText}
              onChange={(e) => {
                setRawText(e.target.value);
                setDirty(true);
              }}
              style={{ lineHeight: 1.8 }}
            />
          </div>
        )}

        {/* Preserved Original Transcript View */}
        {viewMode === "original" && (
          <div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 10,
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                Original AI-generated transcript preserved safely alongside your edits.
              </span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={!project.transcript_detail?.original_text}
                onClick={handleRestoreOriginal}
              >
                <RotateCcw size={14} />
                Restore Original to Editor
              </button>
            </div>
            <pre
              className="surface-panel bidi-auto"
              style={{
                padding: 16,
                whiteSpace: "pre-wrap",
                fontFamily: "var(--font-sans)",
                fontSize: 14,
                margin: 0,
                minHeight: 200,
              }}
            >
              {project.transcript_detail?.original_text || "(No original AI transcript recorded yet)"}
            </pre>
          </div>
        )}

        {/* Bottom Actions & Quick Exports */}
        <div
          style={{
            marginTop: 18,
            paddingTop: 16,
            borderTop: "1px solid var(--border)",
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {["txt", "pdf", "docx", "srt", "vtt"].map((fmt) => (
              <button
                key={fmt}
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  downloadProjectExport(project.id, fmt, `${project.title}.${fmt}`).catch(
                    (e) => notify(e.message, "error")
                  )
                }
              >
                <Download size={13} />
                {fmt.toUpperCase()}
              </button>
            ))}
          </div>

          <Link to={`/projects/${project.id}/summary`} className="btn btn-primary">
            <Sparkles size={15} />
            Open AI Summary Studio
          </Link>
        </div>
      </div>
    </AppShell>
  );
}
