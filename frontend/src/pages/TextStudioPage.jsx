import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  Copy,
  Download,
  FileText,
  Languages,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import AppShell from "../components/AppShell";
import StatusBadge from "../components/StatusBadge";
import { apiFetch, downloadProjectExport } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

const MODES = [
  {
    key: "ur-en",
    label: "Urdu -> English Translation",
    shortLabel: "Urdu -> English",
    kind: "translate",
    target: "en",
    hint: "Translates Urdu or mixed Urdu-English text into natural English.",
  },
  {
    key: "en-ur",
    label: "English -> Urdu Translation",
    shortLabel: "English -> Urdu",
    kind: "translate",
    target: "ur",
    hint: "Translates English text into natural Urdu script (اردو).",
  },
  {
    key: "ur-roman",
    label: "Urdu -> Roman Urdu Script",
    shortLabel: "To Roman Urdu",
    kind: "convert",
    target: "roman_urdu",
    hint: "Transliterates Urdu Arabic/Nastaliq script into phonetic Roman Urdu.",
  },
  {
    key: "roman-ur",
    label: "Roman Urdu -> Native Urdu Script",
    shortLabel: "To Native Urdu",
    kind: "convert",
    target: "native_urdu",
    hint: "Converts Roman Urdu Latin text back into Urdu script (اردو).",
  },
];

export default function TextStudioPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { notify } = useToast();

  const [projectsList, setProjectsList] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(id || "");
  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(Boolean(id));

  const [title, setTitle] = useState("");
  const [sourceText, setSourceText] = useState("");
  const [outputText, setOutputText] = useState("");
  const [modeKey, setModeKey] = useState("ur-en");
  const [summaryLang, setSummaryLang] = useState(user?.default_summary_language || "English");

  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [dirtyOutput, setDirtyOutput] = useState(false);
  const [inlineError, setInlineError] = useState("");
  const [providerInfo, setProviderInfo] = useState("");

  const loadProjects = useCallback(async () => {
    try {
      const list = await apiFetch("/api/projects");
      setProjectsList(list || []);
    } catch {
      // Non-blocking project switcher refresh
    }
  }, []);

  const loadProjectDetail = useCallback(
    async (pid) => {
      if (!pid) {
        setProject(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setInlineError("");
      try {
        const detail = await apiFetch(`/api/projects/${pid}`);
        setProject(detail);
        setSelectedProjectId(detail.id);
        setTitle(detail.title || "");
        const orig = detail.transcript_detail?.original_text || detail.transcript || "";
        const edited = detail.transcript || "";
        setSourceText(orig);
        setOutputText(edited !== orig ? edited : "");
        setDirtyOutput(false);
      } catch (err) {
        setInlineError(err.message || "Failed to load selected project.");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (user?.default_summary_language) {
      setSummaryLang(user.default_summary_language);
    }
  }, [user?.default_summary_language]);

  useEffect(() => {
    loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    if (id) {
      loadProjectDetail(id);
    } else {
      setProject(null);
      setSelectedProjectId("");
      setLoading(false);
    }
  }, [id, loadProjectDetail]);

  const startNewDraft = () => {
    setProject(null);
    setSelectedProjectId("");
    setTitle("");
    setSourceText("");
    setOutputText("");
    setDirtyOutput(false);
    setInlineError("");
    setProviderInfo("");
    if (id) navigate("/translate");
  };

  const ensureTextProject = async () => {
    const cleanText = sourceText.trim();
    if (!cleanText) {
      throw new Error("Enter or paste Urdu, Roman Urdu, or English text first.");
    }
    if (project?.id) {
      const nextTitle = title.trim();
      if (nextTitle && nextTitle !== project.title) {
        await apiFetch(`/api/projects/${project.id}`, {
          method: "PATCH",
          body: JSON.stringify({ title: nextTitle }),
        });
        setProject((prev) => (prev ? { ...prev, title: nextTitle } : prev));
        return { ...project, title: nextTitle };
      }
      return project;
    }

    const autoTitle =
      title.trim() ||
      cleanText.split(/\r?\n/)[0].slice(0, 60) ||
      `Text Translation (${new Date().toLocaleDateString()})`;

    const created = await apiFetch("/api/projects/text", {
      method: "POST",
      body: JSON.stringify({
        title: autoTitle,
        text: cleanText,
        source_type: "text",
        language: "auto",
      }),
    });
    setProject(created);
    setSelectedProjectId(created.id);
    setTitle(created.title);
    await loadProjects();
    return created;
  };

  const handleRunTransform = async (overrideModeKey) => {
    const chosenKey = overrideModeKey || modeKey;
    const mode = MODES.find((m) => m.key === chosenKey) || MODES[0];
    setModeKey(mode.key);
    setInlineError("");
    if (!sourceText.trim()) {
      setInlineError("Enter or paste source text before translating or converting.");
      return;
    }

    setProcessing(true);
    try {
      const activeProj = await ensureTextProject();
      const inputPayloadText = sourceText.trim();
      let res;
      if (mode.kind === "translate") {
        res = await apiFetch(`/api/projects/${activeProj.id}/transcript/translate`, {
          method: "POST",
          body: JSON.stringify({ target_language: mode.target, text: inputPayloadText }),
        });
      } else {
        res = await apiFetch(`/api/projects/${activeProj.id}/transcript/convert-script`, {
          method: "POST",
          body: JSON.stringify({ target_script: mode.target, text: inputPayloadText }),
        });
      }
      setOutputText(res.transcript || "");
      setDirtyOutput(false);
      setProviderInfo(
        res.provider_used ? `${res.provider_used}${res.model_used ? ` (${res.model_used})` : ""}` : ""
      );
      notify(`${mode.shortLabel} completed and saved to history.`, "success");
      const refreshed = await apiFetch(`/api/projects/${activeProj.id}`);
      setProject(refreshed);
      await loadProjects();
    } catch (err) {
      const msg = err.message || "Text translation failed.";
      setInlineError(msg);
      notify(msg, "error", 7000);
    } finally {
      setProcessing(false);
    }
  };

  const handleSaveOutput = async () => {
    setInlineError("");
    const textToSave = (outputText || sourceText).trim();
    if (!textToSave) {
      setInlineError("Nothing to save yet.");
      return;
    }
    setSaving(true);
    try {
      const activeProj = await ensureTextProject();
      await apiFetch(`/api/projects/${activeProj.id}/transcript`, {
        method: "PATCH",
        body: JSON.stringify({ transcript: textToSave }),
      });
      setDirtyOutput(false);
      notify("Saved to workspace history.", "success");
      const refreshed = await apiFetch(`/api/projects/${activeProj.id}`);
      setProject(refreshed);
      await loadProjects();
    } catch (err) {
      const msg = err.message || "Could not save text.";
      setInlineError(msg);
      notify(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleSummarize = async () => {
    setInlineError("");
    const textToSummarize = (outputText || sourceText).trim();
    if (!textToSummarize) {
      setInlineError("Enter or translate text before generating a summary.");
      return;
    }
    setSummarizing(true);
    try {
      const activeProj = await ensureTextProject();
      await apiFetch(`/api/projects/${activeProj.id}/summarize`, {
        method: "POST",
        body: JSON.stringify({
          transcript: textToSummarize,
          language: summaryLang,
          style: "Detailed",
          preset_mode: "Comprehensive",
        }),
      });
      notify("AI summary generated! Opening Summary Studio...", "success");
      navigate(`/projects/${activeProj.id}/summary`);
    } catch (err) {
      const msg = err.message || "Text summarization failed.";
      setInlineError(msg);
      notify(msg, "error", 7000);
    } finally {
      setSummarizing(false);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!project) return;
    setInlineError("");
    try {
      const res = await apiFetch(`/api/projects/${project.id}/transcript/restore`, {
        method: "POST",
      });
      setSourceText(res.transcript || "");
      setOutputText("");
      setDirtyOutput(false);
      notify("Original source text restored.", "success");
      await loadProjectDetail(project.id);
    } catch (err) {
      setInlineError(err.message || "Could not restore original text.");
    }
  };

  const copyText = async (txt, label) => {
    if (!txt) return;
    try {
      await navigator.clipboard.writeText(txt);
      notify(`${label} copied.`, "success");
    } catch {
      notify("Clipboard copy blocked by browser.", "error");
    }
  };

  const handleExport = async (fmt) => {
    setInlineError("");
    try {
      const activeProj = await ensureTextProject();
      if (dirtyOutput && outputText.trim()) {
        await apiFetch(`/api/projects/${activeProj.id}/transcript`, {
          method: "PATCH",
          body: JSON.stringify({ transcript: outputText.trim() }),
        });
        setDirtyOutput(false);
      }
      await downloadProjectExport(activeProj.id, fmt, `${activeProj.title}.${fmt}`);
    } catch (err) {
      const msg = err.message || "Export failed.";
      setInlineError(msg);
      notify(msg, "error");
    }
  };

  const activeMode = MODES.find((m) => m.key === modeKey) || MODES[0];
  const sourceWords = sourceText.trim() ? sourceText.trim().split(/\s+/).length : 0;
  const outputWords = outputText.trim() ? outputText.trim().split(/\s+/).length : 0;

  return (
    <AppShell
      title="Text & Translation Studio"
      subtitle="Translate Urdu <-> English, transliterate Roman Urdu, summarize text, and export PDF/DOCX/TXT"
      actions={
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={startNewDraft}>
            <Plus size={14} />
            New Text Draft
          </button>
          {project && (
            <Link to={`/projects/${project.id}/summary`} className="btn btn-secondary btn-sm">
              <Sparkles size={14} />
              Summary Studio
            </Link>
          )}
        </div>
      }
    >
      {/* Top Toolbar: Project Picker + Direction Mode */}
      <div className="surface-card" style={{ padding: 18, marginBottom: 18 }}>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
            gap: 12,
            alignItems: "end",
          }}
        >
          <div>
            <label htmlFor="ts-project" className="field-label">
              Load Existing Project or Start New
            </label>
            <select
              id="ts-project"
              className="select"
              value={selectedProjectId}
              onChange={(e) => {
                const val = e.target.value;
                if (!val) startNewDraft();
                else navigate(`/projects/${val}/translate`);
              }}
            >
              <option value="">+ New Standalone Text Project</option>
              {projectsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title} ({p.source_type})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ts-title" className="field-label">
              Document Title
            </label>
            <input
              id="ts-title"
              className="input"
              placeholder="e.g. Lecture Notes / Client Email Translation"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>

          <div>
            <label htmlFor="ts-mode" className="field-label">
              Translation / Script Mode
            </label>
            <select
              id="ts-mode"
              className="select"
              value={modeKey}
              onChange={(e) => setModeKey(e.target.value)}
            >
              {MODES.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn btn-primary"
            disabled={processing || loading || !sourceText.trim()}
            onClick={() => handleRunTransform()}
          >
            {processing ? <Loader2 size={15} /> : <Languages size={15} />}
            {processing ? "Translating..." : activeMode.shortLabel}
          </button>
        </div>

        <div
          style={{
            marginTop: 12,
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            justifyContent: "space-between",
          }}
        >
          <span style={{ fontSize: 12.5, color: "var(--text-secondary)" }}>
            {activeMode.hint}
            {providerInfo ? ` · Last engine: ${providerInfo}` : ""}
          </span>
          {project && (
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <StatusBadge status={project.status} />
              <span className="badge">{project.detected_language || project.language}</span>
            </div>
          )}
        </div>
      </div>

      {inlineError && (
        <div
          role="alert"
          className="surface-panel"
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            borderColor: "#888",
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 13.5,
          }}
        >
          <AlertCircle size={17} style={{ flexShrink: 0 }} />
          <span>{inlineError}</span>
        </div>
      )}

      {loading ? (
        <div className="surface-card" style={{ padding: 40, textAlign: "center", color: "var(--text-secondary)" }}>
          Loading text project...
        </div>
      ) : (
        <>
          {/* Quick Direction Pills */}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
            {MODES.map((m) => (
              <button
                key={m.key}
                type="button"
                className={`btn btn-sm ${modeKey === m.key ? "btn-primary" : "btn-secondary"}`}
                disabled={processing || !sourceText.trim()}
                onClick={() => handleRunTransform(m.key)}
              >
                {m.shortLabel}
              </button>
            ))}
          </div>

          {/* Side-by-side Source + Output Workspace */}
          <div className="grid-2" style={{ alignItems: "stretch", marginBottom: 18 }}>
            <div className="surface-card" style={{ padding: 18, display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 10,
                  gap: 8,
                }}
              >
                <div>
                  <div className="eyebrow">Source Text</div>
                  <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {sourceWords} words · {sourceText.length}/50,000 chars
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  {project?.transcript_detail?.original_text && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={handleRestoreOriginal}
                      title="Restore original preserved text"
                    >
                      <RotateCcw size={13} />
                      Restore
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!sourceText}
                    onClick={() => copyText(sourceText, "Source text")}
                  >
                    <Copy size={13} />
                    Copy
                  </button>
                </div>
              </div>

              <textarea
                aria-label="Source text"
                rows={13}
                className="textarea bidi-auto"
                placeholder="Paste or type Urdu (اردو), Roman Urdu, or English text here..."
                value={sourceText}
                onChange={(e) => setSourceText(e.target.value)}
                style={{ flex: 1, lineHeight: 1.75 }}
              />
            </div>

            <div className="surface-card" style={{ padding: 18, display: "flex", flexDirection: "column" }}>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 10,
                  gap: 8,
                }}
              >
                <div>
                  <div className="eyebrow">Translated / Converted Result</div>
                  <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {outputWords} words{dirtyOutput ? " · Unsaved edit" : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!outputText}
                    onClick={() => {
                      setSourceText(outputText);
                      setOutputText("");
                      setDirtyOutput(false);
                    }}
                    title="Move result into Source input for reverse translation"
                  >
                    Swap Input
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={!outputText}
                    onClick={() => copyText(outputText, "Translated result")}
                  >
                    <Copy size={13} />
                    Copy
                  </button>
                </div>
              </div>

              <textarea
                aria-label="Translated output"
                rows={13}
                className="textarea bidi-auto"
                placeholder="Translated or transliterated text will appear here. You can also edit it directly before saving or exporting..."
                value={outputText}
                onChange={(e) => {
                  setOutputText(e.target.value);
                  setDirtyOutput(true);
                }}
                style={{ flex: 1, lineHeight: 1.75 }}
              />
            </div>
          </div>

          {/* Bottom Bar: Save, Summarize & Export Results */}
          <div
            className="surface-card"
            style={{
              padding: 18,
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={saving || (!sourceText.trim() && !outputText.trim())}
                onClick={handleSaveOutput}
              >
                <Save size={14} />
                {saving ? "Saving..." : dirtyOutput ? "Save Changes*" : "Save to Workspace"}
              </button>

              {["txt", "pdf", "docx"].map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={!sourceText.trim() && !outputText.trim()}
                  onClick={() => handleExport(fmt)}
                >
                  <Download size={13} />
                  {fmt.toUpperCase()}
                </button>
              ))}

              {project && (
                <Link to={`/projects/${project.id}/editor`} className="btn btn-ghost btn-sm">
                  <FileText size={14} />
                  Full Editor
                </Link>
              )}
            </div>

            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <select
                aria-label="Summary output language"
                className="select"
                style={{ width: 175 }}
                value={summaryLang}
                onChange={(e) => setSummaryLang(e.target.value)}
              >
                <option value="English">Summarize in English</option>
                <option value="Urdu">Summarize in Urdu</option>
                <option value="Roman Urdu">Summarize in Roman Urdu</option>
                <option value="Bilingual Urdu-English">Bilingual Urdu-English</option>
                <option value="Hindi">Summarize in Hindi</option>
                <option value="Punjabi">Summarize in Punjabi</option>
                <option value="Bengali">Summarize in Bengali</option>
                <option value="Tamil">Summarize in Tamil</option>
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={summarizing || (!sourceText.trim() && !outputText.trim())}
                onClick={handleSummarize}
              >
                {summarizing ? <Loader2 size={14} /> : <Sparkles size={14} />}
                {summarizing ? "Summarizing..." : "Summarize Text"}
              </button>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
