import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  CheckSquare,
  Copy,
  Download,
  FileText,
  Loader2,
  Plus,
  Sparkles,
  Square,
  Trash2,
} from "lucide-react";
import AppShell from "../components/AppShell";
import StatusBadge from "../components/StatusBadge";
import { apiFetch, downloadProjectExport } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function SummaryStudioPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { notify } = useToast();

  const [projectsList, setProjectsList] = useState([]);
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);

  const [summaryLanguage, setSummaryLanguage] = useState(
    user?.default_summary_language || "English"
  );
  const [detailLevel, setDetailLevel] = useState("Detailed");
  const [presetMode, setPresetMode] = useState("Comprehensive");
  const [generating, setGenerating] = useState(false);

  const [activeLengthTab, setActiveLengthTab] = useState("detailed"); // short | medium | detailed
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskOwner, setNewTaskOwner] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState("medium");

  const loadProject = useCallback(async () => {
    setLoading(true);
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
    } catch (err) {
      notify(err.message || "Failed to load project.", "error");
    } finally {
      setLoading(false);
    }
  }, [id, notify]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  const handleGenerate = async () => {
    if (!project) return;
    setGenerating(true);
    try {
      await apiFetch(`/api/projects/${project.id}/summarize`, {
        method: "POST",
        body: JSON.stringify({
          language: summaryLanguage,
          style: detailLevel,
          preset_mode: presetMode,
        }),
      });
      notify("AI summary generated from transcript.", "success");
      await loadProject();
    } catch (err) {
      notify(err.message || "AI summarization failed.", "error", 7000);
    } finally {
      setGenerating(false);
    }
  };

  const copyText = async (text, label = "Content") => {
    try {
      await navigator.clipboard.writeText(text);
      notify(`${label} copied to clipboard.`, "success");
    } catch {
      notify("Clipboard copy blocked by browser.", "error");
    }
  };

  const toggleActionItem = async (item) => {
    try {
      await apiFetch(`/api/projects/${project.id}/action-items/${item.id}`, {
        method: "PATCH",
        body: JSON.stringify({ completed: !item.completed }),
      });
      await loadProject();
    } catch (err) {
      notify(err.message || "Could not update action item.", "error");
    }
  };

  const addActionItem = async (e) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      await apiFetch(`/api/projects/${project.id}/action-items`, {
        method: "POST",
        body: JSON.stringify({
          title: newTaskTitle.trim(),
          owner: newTaskOwner.trim() || "Unassigned",
          priority: newTaskPriority,
        }),
      });
      setNewTaskTitle("");
      setNewTaskOwner("");
      notify("Action item added.", "success");
      await loadProject();
    } catch (err) {
      notify(err.message || "Could not add action item.", "error");
    }
  };

  const deleteActionItem = async (itemId) => {
    try {
      await apiFetch(`/api/projects/${project.id}/action-items/${itemId}`, {
        method: "DELETE",
      });
      await loadProject();
    } catch (err) {
      notify(err.message || "Could not delete action item.", "error");
    }
  };

  if (loading) {
    return (
      <AppShell title="AI Summary Studio">
        <div className="surface-card" style={{ padding: 42, textAlign: "center", color: "var(--text-secondary)" }}>
          Loading AI Summary Studio...
        </div>
      </AppShell>
    );
  }

  if (!project) {
    return (
      <AppShell title="AI Summary Studio">
        <div className="surface-card" style={{ padding: 42, textAlign: "center" }}>
          <h2 style={{ marginTop: 0 }}>No recording selected</h2>
          <p style={{ color: "var(--text-secondary)" }}>
            Upload and transcribe a recording first to generate AI summaries.
          </p>
          <Link to="/upload" className="btn btn-primary">
            Upload Recording
          </Link>
        </div>
      </AppShell>
    );
  }

  const s = project.summary_detail;
  const activeSummaryText = s
    ? activeLengthTab === "short"
      ? s.short_summary
      : activeLengthTab === "medium"
      ? s.medium_summary
      : s.detailed_summary
    : "";

  return (
    <AppShell
      title="AI Summary Studio"
      subtitle={project.title}
      actions={
        <Link to={`/projects/${project.id}/editor`} className="btn btn-secondary btn-sm">
          <FileText size={14} />
          Transcript Editor
        </Link>
      }
    >
      {/* Controls Bar */}
      <div className="surface-card" style={{ padding: 20, marginBottom: 20 }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "flex-end",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 12, flex: 1 }}>
            <div style={{ minWidth: 200, flex: 1 }}>
              <label className="field-label">Project</label>
              <select
                className="select"
                value={project.id}
                onChange={(e) => navigate(`/projects/${e.target.value}/summary`)}
              >
                {projectsList.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.title}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ minWidth: 160 }}>
              <label className="field-label">Summary Language</label>
              <select
                className="select"
                value={summaryLanguage}
                onChange={(e) => setSummaryLanguage(e.target.value)}
              >
                <option value="English">English</option>
                <option value="Urdu">Urdu (اردو)</option>
                <option value="Roman Urdu">Roman Urdu</option>
                <option value="Bilingual Urdu-English">Bilingual Urdu-English</option>
                <option value="Hindi">Hindi</option>
                <option value="Punjabi">Punjabi</option>
                <option value="Bengali">Bengali</option>
                <option value="Tamil">Tamil</option>
              </select>
            </div>

            <div style={{ minWidth: 150 }}>
              <label className="field-label">Preset Mode</label>
              <select
                className="select"
                value={presetMode}
                onChange={(e) => setPresetMode(e.target.value)}
              >
                <option value="Comprehensive">Comprehensive</option>
                <option value="Lecture Notes">Lecture Notes</option>
                <option value="Meeting Minutes">Meeting Minutes</option>
              </select>
            </div>

            <div style={{ minWidth: 130 }}>
              <label className="field-label">Primary Detail</label>
              <select
                className="select"
                value={detailLevel}
                onChange={(e) => setDetailLevel(e.target.value)}
              >
                <option value="Short">Short</option>
                <option value="Medium">Medium</option>
                <option value="Detailed">Detailed</option>
              </select>
            </div>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={generating || !project.transcript?.trim()}
            onClick={handleGenerate}
          >
            {generating ? <Loader2 size={15} /> : <Sparkles size={15} />}
            {generating ? "Generating..." : s ? "Regenerate AI Summary" : "Generate AI Summary"}
          </button>
        </div>

        {!project.transcript?.trim() && (
          <div style={{ marginTop: 14, fontSize: 13, color: "var(--text-secondary)" }}>
            This project does not have a transcript yet.{" "}
            <Link
              to={`/projects/${project.id}/editor`}
              style={{ color: "#fff", textDecoration: "underline" }}
            >
              Open Transcription Editor
            </Link>{" "}
            to transcribe or paste text first.
          </div>
        )}
      </div>

      {/* Export Bar */}
      <div
        className="surface-panel"
        style={{
          padding: "12px 16px",
          marginBottom: 20,
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <StatusBadge status={project.status} />
          {s && (
            <span className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              Engine: {s.provider_used} ({s.model_used}) · Output: {s.summary_language}
            </span>
          )}
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {s && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => copyText(s.raw_markdown, "Full Summary")}
            >
              <Copy size={13} />
              Copy Markdown
            </button>
          )}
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
      </div>

      {!s ? (
        <div className="surface-card" style={{ padding: 42, textAlign: "center" }}>
          <Sparkles size={28} style={{ marginBottom: 10 }} />
          <h2 style={{ margin: "0 0 8px" }}>No AI Summary Generated Yet</h2>
          <p style={{ color: "var(--text-secondary)", maxWidth: 520, margin: "0 auto 18px" }}>
            Click &ldquo;Generate AI Summary&rdquo; above to synthesize short, medium,
            and detailed summaries, lecture notes, meeting minutes, decisions,
            keywords, and action items using your configured AI engine.
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          {/* Executive Summaries (Short / Medium / Detailed) */}
          <div className="surface-card" style={{ padding: 24 }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                marginBottom: 14,
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {[
                  { key: "short", label: "Short Summary" },
                  { key: "medium", label: "Medium Summary" },
                  { key: "detailed", label: "Detailed Summary" },
                ].map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className={`btn btn-sm ${
                      activeLengthTab === t.key ? "btn-primary" : "btn-secondary"
                    }`}
                    onClick={() => setActiveLengthTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => copyText(activeSummaryText, "Summary")}
              >
                <Copy size={14} />
                Copy
              </button>
            </div>
            <div
              className="bidi-auto"
              style={{
                whiteSpace: "pre-wrap",
                lineHeight: 1.8,
                fontSize: 15,
                color: "#fff",
              }}
            >
              {activeSummaryText || "Not returned for this detail tier."}
            </div>
          </div>

          {/* Main Ideas & Important Points */}
          <div className="grid-2">
            <div className="surface-card" style={{ padding: 22 }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                Main Ideas
              </div>
              {s.main_ideas?.length ? (
                <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                  {s.main_ideas.map((item, i) => (
                    <li key={i} className="bidi-auto" style={{ fontSize: 14 }}>
                      {item}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
                  No separate main ideas extracted.
                </div>
              )}
            </div>

            <div className="surface-card" style={{ padding: 22 }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                Important Points
              </div>
              {s.important_points?.length ? (
                <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                  {s.important_points.map((pt, i) => (
                    <li key={i} className="bidi-auto" style={{ fontSize: 14 }}>
                      {pt}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
                  No separate bullet points extracted.
                </div>
              )}
            </div>
          </div>

          {/* Lecture Notes & Meeting Minutes */}
          <div className="grid-2">
            <div className="surface-card" style={{ padding: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                <span className="eyebrow">Lecture Notes</span>
                {s.lecture_notes && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => copyText(s.lecture_notes, "Lecture Notes")}
                  >
                    <Copy size={13} />
                  </button>
                )}
              </div>
              <div className="bidi-auto" style={{ whiteSpace: "pre-wrap", fontSize: 14, color: "var(--text-secondary)" }}>
                {s.lecture_notes || "No lecture notes generated."}
              </div>
            </div>

            <div className="surface-card" style={{ padding: 22 }}>
              <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 10 }}>
                <span className="eyebrow">Meeting Minutes</span>
                {s.meeting_minutes && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => copyText(s.meeting_minutes, "Meeting Minutes")}
                  >
                    <Copy size={13} />
                  </button>
                )}
              </div>
              <div className="bidi-auto" style={{ whiteSpace: "pre-wrap", fontSize: 14, color: "var(--text-secondary)" }}>
                {s.meeting_minutes || "No meeting minutes generated."}
              </div>
            </div>
          </div>

          {/* Decisions & Keywords */}
          <div className="grid-2">
            <div className="surface-card" style={{ padding: 22 }}>
              <div className="eyebrow" style={{ marginBottom: 10 }}>
                Decisions
              </div>
              {s.decisions?.length ? (
                <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 8 }}>
                  {s.decisions.map((d, i) => (
                    <li key={i} className="bidi-auto" style={{ fontSize: 14 }}>
                      {d}
                    </li>
                  ))}
                </ul>
              ) : (
                <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
                  No explicit decisions were stated in this recording.
                </div>
              )}
            </div>

            <div className="surface-card" style={{ padding: 22 }}>
              <div className="eyebrow" style={{ marginBottom: 12 }}>
                Important Keywords
              </div>
              {s.keywords?.length ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                  {s.keywords.map((kw, i) => (
                    <span key={i} className="badge badge-outline-strong">
                      {kw}
                    </span>
                  ))}
                </div>
              ) : (
                <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
                  No keywords extracted.
                </div>
              )}
            </div>
          </div>

          {/* Interactive Action Items */}
          <div className="surface-card" style={{ padding: 22 }}>
            <div className="eyebrow" style={{ marginBottom: 12 }}>
              Action Items Checklist
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 16 }}>
              {project.action_items?.length ? (
                project.action_items.map((item) => (
                  <div
                    key={item.id}
                    className="surface-panel"
                    style={{
                      padding: "10px 14px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => toggleActionItem(item)}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        background: "transparent",
                        border: 0,
                        textAlign: "left",
                        flex: 1,
                        textDecoration: item.completed ? "line-through" : "none",
                        color: item.completed ? "var(--text-muted)" : "#fff",
                      }}
                    >
                      {item.completed ? <CheckSquare size={17} /> : <Square size={17} />}
                      <span>{item.title}</span>
                    </button>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span className="badge">{item.owner}</span>
                      <span className="badge">{item.priority}</span>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label="Delete action item"
                        onClick={() => deleteActionItem(item.id)}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
                  No action items extracted. Add one below if needed.
                </div>
              )}
            </div>

            <form onSubmit={addActionItem} className="action-form-grid">
              <input
                className="input"
                placeholder="Add new action item..."
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
              />
              <input
                className="input"
                placeholder="Owner"
                value={newTaskOwner}
                onChange={(e) => setNewTaskOwner(e.target.value)}
              />
              <select
                className="select"
                value={newTaskPriority}
                onChange={(e) => setNewTaskPriority(e.target.value)}
              >
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              <button type="submit" className="btn btn-secondary">
                <Plus size={15} />
                Add
              </button>
            </form>
          </div>
        </div>
      )}
    </AppShell>
  );
}
