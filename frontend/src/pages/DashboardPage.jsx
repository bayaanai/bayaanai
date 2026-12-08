import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import {
  Activity,
  AlertCircle,
  Clock,
  FileText,
  FolderPlus,
  Languages,
  Mic,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import AppShell from "../components/AppShell";
import StatusBadge from "../components/StatusBadge";
import { apiFetch, formatBytes, formatDuration } from "../api/client";
import { useToast } from "../context/ToastContext";

export default function DashboardPage() {
  const { notify } = useToast();
  const navigate = useNavigate();

  const [stats, setStats] = useState(null);
  const [projects, setProjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [langFilter, setLangFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [deletingId, setDeletingId] = useState("");
  const [loadError, setLoadError] = useState("");

  const loadDashboard = useCallback(async () => {
    setLoadError("");
    try {
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (statusFilter !== "all") params.set("status", statusFilter);
      if (langFilter !== "all") params.set("language", langFilter);
      if (sourceFilter !== "all") params.set("source_type", sourceFilter);

      const [st, list] = await Promise.all([
        apiFetch("/api/dashboard/stats"),
        apiFetch(`/api/projects?${params.toString()}`),
      ]);
      setStats(st);
      setProjects(list || []);
    } catch (err) {
      const msg = err.message || "Failed to load dashboard.";
      setLoadError(msg);
      notify(msg, "error");
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, langFilter, sourceFilter, notify]);

  useEffect(() => {
    const t = setTimeout(loadDashboard, 180);
    return () => clearTimeout(t);
  }, [loadDashboard]);

  const handleDelete = async (project) => {
    if (!window.confirm(`Delete "${project.title}" and its audio/transcript data permanently?`)) {
      return;
    }
    setDeletingId(project.id);
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" });
      notify("Project deleted.", "success");
      loadDashboard();
    } catch (err) {
      notify(err.message || "Failed to delete project.", "error");
    } finally {
      setDeletingId("");
    }
  };

  return (
    <AppShell
      title="Dashboard"
      subtitle="Overview of your recordings, transcriptions, and AI summaries"
      actions={
        <Link to="/upload" className="btn btn-primary btn-sm mobile-only">
          <FolderPlus size={14} />
          New
        </Link>
      }
    >
      {/* Top Stat Cards (Real DB counts) */}
      <div className="grid-4" style={{ marginBottom: 24 }}>
        {[
          {
            label: "TOTAL RECORDINGS",
            val: stats ? String(stats.total_recordings).padStart(2, "0") : "--",
            sub: `${formatDuration(stats?.total_duration_seconds || 0)} total media`,
            icon: Mic,
          },
          {
            label: "TRANSCRIPTIONS",
            val: stats ? String(stats.completed_transcriptions).padStart(2, "0") : "--",
            sub: "Completed transcripts",
            icon: FileText,
          },
          {
            label: "AI SUMMARIES",
            val: stats ? String(stats.generated_summaries).padStart(2, "0") : "--",
            sub: "Structured insights",
            icon: Sparkles,
          },
          {
            label: "EXPORTS",
            val: stats ? String(stats.total_exports).padStart(2, "0") : "--",
            sub: "TXT · PDF · DOCX · SRT · VTT",
            icon: Clock,
          },
        ].map(({ label, val, sub, icon: Icon }) => (
          <div key={label} className="surface-card" style={{ padding: 20 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="eyebrow">{label}</span>
              <Icon size={16} style={{ color: "var(--text-secondary)" }} />
            </div>
            <div style={{ fontSize: 32, fontWeight: 700, margin: "10px 0 4px" }}>{val}</div>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>{sub}</div>
          </div>
        ))}
      </div>

      {/* Main Split: Projects Library + Processing Activity */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.6fr) minmax(260px, 0.9fr)",
          gap: 20,
          alignItems: "start",
        }}
        className="dash-split"
      >
        <div className="surface-card" style={{ padding: 22 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              marginBottom: 16,
            }}
          >
            <div>
              <div className="eyebrow">Library</div>
              <h2 style={{ fontSize: 20, margin: "4px 0 0" }}>Your Projects</h2>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <Link to="/translate" className="btn btn-secondary btn-sm">
                <Languages size={15} />
                Text &amp; Translate
              </Link>
              <Link to="/upload" className="btn btn-primary btn-sm">
                <FolderPlus size={15} />
                Upload Audio / Video
              </Link>
            </div>
          </div>

          {loadError && (
            <div
              role="alert"
              className="surface-panel"
              style={{
                padding: "10px 14px",
                marginBottom: 14,
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
                <AlertCircle size={15} />
                <span>{loadError}</span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={loadDashboard}>
                <RefreshCw size={13} />
                Retry
              </button>
            </div>
          )}

          {/* Search & Filters */}
          <div className="filter-grid" style={{ marginBottom: 16 }}>
            <div style={{ position: "relative" }}>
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
                placeholder="Search title, file, or transcript..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ paddingLeft: 34 }}
              />
            </div>

            <select
              aria-label="Filter by status"
              className="select"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              <option value="uploaded">Uploaded</option>
              <option value="transcribed">Transcribed</option>
              <option value="edited">Edited</option>
              <option value="summarized">Summarized</option>
              <option value="failed">Failed</option>
            </select>

            <select
              aria-label="Filter by language"
              className="select"
              value={langFilter}
              onChange={(e) => setLangFilter(e.target.value)}
            >
              <option value="all">All Languages</option>
              <option value="auto">Auto</option>
              <option value="ur">Urdu</option>
              <option value="en">English</option>
              <option value="roman-ur">Roman Urdu</option>
              <option value="hi">Hindi</option>
              <option value="hinglish">Hinglish</option>
              <option value="pa">Punjabi</option>
              <option value="bn">Bengali</option>
              <option value="ta">Tamil</option>
            </select>

            <select
              aria-label="Filter by source type"
              className="select"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
            >
              <option value="all">All Types</option>
              <option value="text">Text &amp; Translation</option>
              <option value="lecture">Lecture</option>
              <option value="meeting">Meeting</option>
              <option value="interview">Interview</option>
              <option value="other">Other</option>
            </select>
          </div>

          {loading ? (
            <div style={{ padding: 36, textAlign: "center", color: "var(--text-secondary)" }}>
              Loading workspace projects...
            </div>
          ) : projects.length === 0 ? (
            <div
              className="surface-panel"
              style={{ padding: 36, textAlign: "center" }}
            >
              <div style={{ fontWeight: 600, marginBottom: 6 }}>No projects found</div>
              <p style={{ color: "var(--text-secondary)", fontSize: 13.5, margin: "0 0 16px" }}>
                Upload a lecture or meeting recording to start transcribing and summarizing.
              </p>
              <Link to="/upload" className="btn btn-primary btn-sm">
                Upload First Recording
              </Link>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {projects.map((p) => (
                <div
                  key={p.id}
                  className="surface-panel"
                  style={{
                    padding: 14,
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 200, flex: 1 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        onClick={() => navigate(`/projects/${p.id}/editor`)}
                        style={{
                          background: "transparent",
                          border: 0,
                          padding: 0,
                          fontWeight: 600,
                          fontSize: 15,
                          textAlign: "left",
                        }}
                      >
                        {p.title}
                      </button>
                      <StatusBadge status={p.status} />
                      <span className="badge">{p.detected_language || p.language}</span>
                    </div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 11.5,
                        color: "var(--text-secondary)",
                        marginTop: 5,
                      }}
                    >
                      {p.source_type === "text" || !p.file_size_bytes
                        ? `TEXT STUDIO · ${new Date(p.created_at).toLocaleDateString()}`
                        : `${p.source_type.toUpperCase()} · ${formatBytes(p.file_size_bytes)} · ${formatDuration(
                            p.duration_seconds
                          )} · ${new Date(p.created_at).toLocaleDateString()}`}
                    </div>
                    {p.preview && (
                      <div
                        style={{
                          fontSize: 12.5,
                          color: "var(--text-muted)",
                          marginTop: 6,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                          maxWidth: 540,
                        }}
                      >
                        {p.preview}
                      </div>
                    )}
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <Link
                      to={`/projects/${p.id}/translate`}
                      className="btn btn-secondary btn-sm"
                    >
                      Translate
                    </Link>
                    <Link
                      to={`/projects/${p.id}/editor`}
                      className="btn btn-secondary btn-sm"
                    >
                      Editor
                    </Link>
                    <Link
                      to={`/projects/${p.id}/summary`}
                      className="btn btn-secondary btn-sm"
                    >
                      Summary
                    </Link>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      aria-label={`Delete ${p.title}`}
                      disabled={deletingId === p.id}
                      onClick={() => handleDelete(p)}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Processing Activity Panel */}
        <div className="surface-card" style={{ padding: 22 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 14 }}>
            <Activity size={17} />
            <div>
              <div className="eyebrow">Audit Stream</div>
              <h2 style={{ fontSize: 18, margin: "2px 0 0" }}>Processing Activity</h2>
            </div>
          </div>

          {!stats?.activity?.length ? (
            <div style={{ color: "var(--text-secondary)", fontSize: 13 }}>
              No activity events recorded yet.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {stats.activity.map((ev) => (
                <div
                  key={ev.id}
                  style={{
                    borderBottom: "1px solid var(--border)",
                    paddingBottom: 10,
                    fontSize: 13,
                  }}
                >
                  <div
                    className="mono"
                    style={{
                      fontSize: 10.5,
                      color: "var(--text-secondary)",
                      textTransform: "uppercase",
                    }}
                  >
                    {ev.action.replace(/_/g, " ")}
                  </div>
                  <div style={{ marginTop: 3 }}>{ev.details}</div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>
                    {new Date(ev.created_at).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <style>{`
        @media (max-width: 960px) {
          .dash-split {
            grid-template-columns: 1fr !important;
          }
        }
      `}</style>
    </AppShell>
  );
}
