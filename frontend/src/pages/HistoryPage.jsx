import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Download,
  FileText,
  History as HistoryIcon,
  Languages,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import AppShell from "../components/AppShell";
import StatusBadge from "../components/StatusBadge";
import {
  apiFetch,
  downloadProjectExport,
  formatBytes,
  formatDuration,
} from "../api/client";
import { useToast } from "../context/ToastContext";

export default function HistoryPage() {
  const { notify } = useToast();
  const [projects, setProjects] = useState([]);
  const [exports, setExports] = useState([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState("projects"); // projects | exports
  const [kindFilter, setKindFilter] = useState("all"); // all | media | text | summarized
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const loadData = useCallback(async () => {
    setLoadError("");
    try {
      const [projList, expList] = await Promise.all([
        apiFetch(`/api/projects?q=${encodeURIComponent(query)}`),
        apiFetch("/api/exports/history"),
      ]);
      setProjects(projList || []);
      setExports(expList || []);
    } catch (err) {
      const msg = err.message || "Failed to load history.";
      setLoadError(msg);
      notify(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [query, notify]);

  const filteredProjects = useMemo(() => {
    if (kindFilter === "text") return projects.filter((p) => p.source_type === "text" || !p.file_size_bytes);
    if (kindFilter === "media") return projects.filter((p) => p.source_type !== "text" && p.file_size_bytes > 0);
    if (kindFilter === "summarized") return projects.filter((p) => p.status === "summarized" || p.has_summary);
    return projects;
  }, [projects, kindFilter]);

  useEffect(() => {
    const t = setTimeout(loadData, 160);
    return () => clearTimeout(t);
  }, [loadData]);

  const handleDelete = async (id, title) => {
    if (!window.confirm(`Delete "${title}" permanently?`)) return;
    try {
      await apiFetch(`/api/projects/${id}`, { method: "DELETE" });
      notify("Project removed.", "success");
      loadData();
    } catch (err) {
      notify(err.message || "Delete failed.", "error");
    }
  };

  return (
    <AppShell
      title="Translation & Transcription History"
      subtitle="Chronological archive of recordings, text translations, transcripts, and exports"
    >
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 12,
          marginBottom: 14,
        }}
      >
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          <button
            type="button"
            className={`btn btn-sm ${tab === "projects" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setTab("projects")}
          >
            <HistoryIcon size={14} />
            Projects ({projects.length})
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tab === "exports" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setTab("exports")}
          >
            <Download size={14} />
            Export History ({exports.length})
          </button>
        </div>

        <div style={{ position: "relative", minWidth: 260 }}>
          <Search
            size={15}
            style={{
              position: "absolute",
              left: 11,
              top: "50%",
              transform: "translateY(-50%)",
              color: "var(--text-secondary)",
            }}
          />
          <input
            type="search"
            className="input"
            placeholder="Filter history..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ paddingLeft: 34 }}
          />
        </div>
      </div>

      {tab === "projects" && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          {[
            { key: "all", label: "All Items" },
            { key: "media", label: "Audio & Video" },
            { key: "text", label: "Text & Translation" },
            { key: "summarized", label: "Summarized" },
          ].map((f) => (
            <button
              key={f.key}
              type="button"
              className={`btn btn-sm ${kindFilter === f.key ? "btn-primary" : "btn-ghost"}`}
              onClick={() => setKindFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>
      )}

      {loadError && (
        <div
          role="alert"
          className="surface-panel"
          style={{
            padding: "12px 16px",
            marginBottom: 16,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5 }}>
            <AlertCircle size={16} />
            <span>{loadError}</span>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadData}>
            <RefreshCw size={13} />
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="surface-card" style={{ padding: 36, textAlign: "center", color: "var(--text-secondary)" }}>
          Loading archive...
        </div>
      ) : tab === "projects" ? (
        <div className="surface-card" style={{ padding: 18 }}>
          {filteredProjects.length === 0 ? (
            <div style={{ padding: 30, textAlign: "center", color: "var(--text-secondary)" }}>
              No matching recordings or text projects in history yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {filteredProjects.map((p) => {
                const isTextOnly = p.source_type === "text" || !p.file_size_bytes;
                const formats = isTextOnly ? ["txt", "pdf", "docx"] : ["txt", "pdf", "docx", "srt", "vtt"];
                return (
                  <div
                    key={p.id}
                    className="surface-panel"
                    style={{
                      padding: 16,
                      display: "flex",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                    }}
                  >
                    <div style={{ minWidth: 220, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong style={{ fontSize: 15 }}>{p.title}</strong>
                        <StatusBadge status={p.status} />
                        <span className="badge">{p.source_type}</span>
                        <span className="badge">{p.detected_language || p.language}</span>
                      </div>
                      <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 4 }}>
                        {isTextOnly
                          ? "Text Studio"
                          : `${p.filename} · ${formatBytes(p.file_size_bytes)} · ${formatDuration(p.duration_seconds)}`}{" "}
                        · {new Date(p.created_at).toLocaleString()}
                      </div>
                    </div>

                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <Link to={`/projects/${p.id}/translate`} className="btn btn-secondary btn-sm">
                        <Languages size={14} />
                        Translate
                      </Link>
                      <Link to={`/projects/${p.id}/editor`} className="btn btn-secondary btn-sm">
                        <FileText size={14} />
                        Editor
                      </Link>
                      <Link to={`/projects/${p.id}/summary`} className="btn btn-secondary btn-sm">
                        <Sparkles size={14} />
                        Summary
                      </Link>
                      {formats.map((fmt) => (
                        <button
                          key={fmt}
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={() =>
                            downloadProjectExport(p.id, fmt, `${p.title}.${fmt}`)
                              .then(() => loadData())
                              .catch((e) => notify(e.message, "error"))
                          }
                        >
                          <Download size={13} />
                          {fmt.toUpperCase()}
                        </button>
                      ))}
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        aria-label={`Delete ${p.title}`}
                        onClick={() => handleDelete(p.id, p.title)}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="surface-card" style={{ padding: 18 }}>
          {exports.length === 0 ? (
            <div style={{ padding: 30, textAlign: "center", color: "var(--text-secondary)" }}>
              No documents exported yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {exports.map((ex) => (
                <div
                  key={ex.id}
                  className="surface-panel"
                  style={{
                    padding: 14,
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{ex.filename}</div>
                    <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)", marginTop: 3 }}>
                      Project: {ex.project_title} · {formatBytes(ex.file_size_bytes)} ·{" "}
                      {new Date(ex.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span className="badge badge-solid">{ex.format}</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() =>
                        downloadProjectExport(ex.project_id, ex.format, ex.filename).catch(
                          (e) => notify(e.message, "error")
                        )
                      }
                    >
                      <Download size={14} />
                      Download Again
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}
