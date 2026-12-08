import React, { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  AlertCircle,
  CheckCircle2,
  FileAudio,
  FileVideo,
  RefreshCw,
  UploadCloud,
  X,
} from "lucide-react";
import AppShell from "../components/AppShell";
import {
  apiFetch,
  formatBytes,
  formatDuration,
  uploadWithProgress,
} from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

const ALLOWED_EXTS = [
  ".mp3",
  ".wav",
  ".m4a",
  ".mp4",
  ".webm",
  ".ogg",
  ".flac",
  ".mpeg",
  ".mpga",
  ".mov",
  ".mkv",
  ".aac",
];

export default function UploadStudioPage() {
  const { user } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const fileInputRef = useRef(null);
  const abortRef = useRef(null);

  const [file, setFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [localDuration, setLocalDuration] = useState(null);
  const [dragActive, setDragActive] = useState(false);

  const [title, setTitle] = useState("");
  const [sourceType, setSourceType] = useState("lecture");
  const [language, setLanguage] = useState(
    user?.default_transcription_language || "auto"
  );
  const [autoTranscribe, setAutoTranscribe] = useState(true);

  const [maxMb, setMaxMb] = useState(200);
  const [stage, setStage] = useState("idle"); // idle | uploading | uploaded | transcribing | error
  const [progress, setProgress] = useState(0);
  const [uploadedProject, setUploadedProject] = useState(null);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    apiFetch("/api/system/status")
      .then((res) => {
        if (res?.max_upload_mb) setMaxMb(res.max_upload_mb);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const validateAndPick = (picked) => {
    if (!picked) return;
    setErrorMsg("");
    setStage("idle");
    setUploadedProject(null);

    const lower = picked.name.toLowerCase();
    const validExt = ALLOWED_EXTS.some((ext) => lower.endsWith(ext));
    if (!validExt) {
      setErrorMsg(
        `Unsupported format. Allowed extensions: ${ALLOWED_EXTS.join(", ")}`
      );
      return;
    }
    if (picked.size > maxMb * 1024 * 1024) {
      setErrorMsg(`File exceeds the ${maxMb} MB server upload limit.`);
      return;
    }
    if (picked.size === 0) {
      setErrorMsg("The selected file is empty.");
      return;
    }

    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objUrl = URL.createObjectURL(picked);
    setFile(picked);
    setPreviewUrl(objUrl);
    setLocalDuration(null);
    setTitle(picked.name.replace(/\.[^/.]+$/, ""));
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setDragActive(false);
    const dropped = e.dataTransfer.files?.[0];
    validateAndPick(dropped);
  };

  const handleUpload = async () => {
    if (!file) return;
    setErrorMsg("");
    setProgress(0);
    setStage("uploading");

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const created = await uploadWithProgress({
        file,
        title: title.trim() || file.name,
        sourceType,
        language,
        durationSeconds: localDuration,
        onProgress: (pct) => setProgress(pct),
        signal: controller.signal,
      });
      setUploadedProject(created);
      setStage("uploaded");
      notify("Recording uploaded successfully.", "success");

      if (autoTranscribe) {
        setStage("transcribing");
        try {
          const trRes = await apiFetch(
            `/api/projects/${created.id}/transcribe?language=${encodeURIComponent(
              language
            )}&async_job=true`,
            { method: "POST" }
          );
          if (trRes?.status === "transcribed") {
            notify("Transcription completed! Opening editor...", "success", 5000);
          } else {
            notify("Transcription started in background. Opening editor...", "info", 5000);
          }
          navigate(`/projects/${created.id}/editor`);
          return;
        } catch (trErr) {
          setErrorMsg(
            `Uploaded safely, but transcription could not run: ${trErr.message}`
          );
          setStage("uploaded");
        }
      }
    } catch (err) {
      if (err.aborted) {
        setStage("idle");
        setProgress(0);
        notify("Upload cancelled.", "info");
      } else {
        setErrorMsg(err.message || "Upload failed.");
        setStage("error");
      }
    } finally {
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
  };

  const isVideo =
    file &&
    (file.type.startsWith("video/") ||
      [".mp4", ".webm", ".mov", ".mkv", ".mpeg"].some((e) =>
        file.name.toLowerCase().endsWith(e)
      ));

  return (
    <AppShell
      title="Audio & Video Upload Studio"
      subtitle="Upload lecture or meeting recordings with validation and live progress"
    >
      <div className="grid-2" style={{ alignItems: "start" }}>
        {/* Left: Dropzone & Preview */}
        <div className="surface-card" style={{ padding: 26 }}>
          <div className="eyebrow">Step 01 · Media File</div>
          <h2 style={{ fontSize: 21, margin: "6px 0 14px" }}>
            Select Lecture or Meeting Recording
          </h2>

          <div
            role="button"
            tabIndex={0}
            aria-label="Drop audio or video file here or click to browse"
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
            style={{
              border: `1.5px dashed ${dragActive ? "#ffffff" : "var(--border-strong)"}`,
              borderRadius: 12,
              padding: "38px 20px",
              textAlign: "center",
              background: dragActive ? "var(--panel)" : "var(--bg-secondary)",
              cursor: "pointer",
              transition: "all 180ms ease",
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/*,.mp3,.wav,.m4a,.mp4,.webm,.ogg,.flac,.mpeg,.mpga,.mov,.mkv,.aac"
              style={{ display: "none" }}
              onChange={(e) => validateAndPick(e.target.files?.[0])}
            />
            <UploadCloud size={34} style={{ marginBottom: 12 }} />
            <div style={{ fontWeight: 600, fontSize: 16 }}>
              {file ? file.name : "Drag & drop audio or video here"}
            </div>
            <p style={{ color: "var(--text-secondary)", fontSize: 13, margin: "8px 0 14px" }}>
              or tap to browse files · Max {maxMb} MB
            </p>
            <span className="badge">
              MP3 · WAV · M4A · MP4 · WEBM · OGG · FLAC · MOV · MKV · AAC
            </span>
          </div>

          {file && (
            <div className="surface-panel" style={{ padding: 16, marginTop: 18 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
                {isVideo ? <FileVideo size={18} /> : <FileAudio size={18} />}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 14,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {file.name}
                  </div>
                  <div className="mono" style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {formatBytes(file.size)}
                    {localDuration ? ` · ${formatDuration(localDuration)}` : ""}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  aria-label="Clear selected file"
                  onClick={() => {
                    setFile(null);
                    setPreviewUrl("");
                    setStage("idle");
                    setProgress(0);
                  }}
                >
                  <X size={16} />
                </button>
              </div>

              {isVideo ? (
                <video
                  src={previewUrl}
                  controls
                  playsInline
                  onLoadedMetadata={(e) => setLocalDuration(e.currentTarget.duration)}
                  style={{ width: "100%", maxHeight: 220, borderRadius: 8, background: "#000" }}
                />
              ) : (
                <audio
                  src={previewUrl}
                  controls
                  onLoadedMetadata={(e) => setLocalDuration(e.currentTarget.duration)}
                  style={{ width: "100%" }}
                />
              )}
            </div>
          )}
        </div>

        {/* Right: Metadata, Language & Progress */}
        <div className="surface-card" style={{ padding: 26 }}>
          <div className="eyebrow">Step 02 · Configuration</div>
          <h2 style={{ fontSize: 21, margin: "6px 0 18px" }}>
            Recording Details &amp; Processing
          </h2>

          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <label htmlFor="up-title" className="field-label">
                Project Title
              </label>
              <input
                id="up-title"
                className="input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. CS-402 Distributed Systems Lecture 05"
              />
            </div>

            <div className="grid-2" style={{ gap: 12 }}>
              <div>
                <label htmlFor="up-type" className="field-label">
                  Recording Type
                </label>
                <select
                  id="up-type"
                  className="select"
                  value={sourceType}
                  onChange={(e) => setSourceType(e.target.value)}
                >
                  <option value="lecture">University Lecture</option>
                  <option value="meeting">Team / Client Meeting</option>
                  <option value="interview">Interview / Research</option>
                  <option value="other">Other Recording</option>
                </select>
              </div>

              <div>
                <label htmlFor="up-lang" className="field-label">
                  Spoken Language
                </label>
                <select
                  id="up-lang"
                  className="select"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value)}
                >
                  <option value="auto">Auto Detect (Urdu-English)</option>
                  <option value="ur">Urdu (اردو)</option>
                  <option value="en">English</option>
                  <option value="roman-ur">Roman Urdu (via LLM)</option>
                  <option value="hi">Hindi (हिन्दी)</option>
                  <option value="hinglish">Hinglish</option>
                  <option value="pa">Punjabi</option>
                  <option value="bn">Bengali</option>
                  <option value="ta">Tamil</option>
                </select>
              </div>
            </div>

            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                fontSize: 13.5,
                cursor: "pointer",
                padding: "10px 12px",
                borderRadius: 8,
                background: "var(--bg-secondary)",
                border: "1px solid var(--border)",
              }}
            >
              <input
                type="checkbox"
                checked={autoTranscribe}
                onChange={(e) => setAutoTranscribe(e.target.checked)}
              />
              <span>Automatically start speech transcription after upload finishes</span>
            </label>

            {/* Upload / Processing Progress */}
            {stage !== "idle" && (
              <div className="surface-panel" style={{ padding: 16 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    fontSize: 13,
                    marginBottom: 8,
                  }}
                >
                  <span>
                    {stage === "uploading" && "Uploading recording..."}
                    {stage === "uploaded" && "Upload saved to workspace"}
                    {stage === "transcribing" && "Running speech recognition..."}
                    {stage === "error" && "Upload interrupted"}
                  </span>
                  <span className="mono">{progress}%</span>
                </div>
                <div
                  style={{
                    height: 7,
                    borderRadius: 999,
                    background: "#000",
                    overflow: "hidden",
                    border: "1px solid var(--border)",
                  }}
                >
                  <div
                    style={{
                      width: `${stage === "transcribing" ? 100 : progress}%`,
                      height: "100%",
                      background: "#ffffff",
                      transition: "width 150ms linear",
                    }}
                  />
                </div>
              </div>
            )}

            {errorMsg && (
              <div
                role="alert"
                className="surface-panel"
                style={{
                  padding: "12px 14px",
                  borderColor: "#777",
                  display: "flex",
                  gap: 10,
                  fontSize: 13,
                }}
              >
                <AlertCircle size={17} style={{ flexShrink: 0, marginTop: 2 }} />
                <div>{errorMsg}</div>
              </div>
            )}

            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
              {stage === "uploading" ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={handleCancel}
                >
                  <X size={15} />
                  Cancel Upload
                </button>
              ) : stage === "error" ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleUpload}
                >
                  <RefreshCw size={15} />
                  Retry Upload
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-lg"
                  disabled={!file || stage === "transcribing"}
                  onClick={handleUpload}
                  style={{ flex: 1 }}
                >
                  {stage === "transcribing"
                    ? "Transcribing Audio..."
                    : "Upload Recording"}
                </button>
              )}

              {uploadedProject && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => navigate(`/projects/${uploadedProject.id}/editor`)}
                >
                  <CheckCircle2 size={15} />
                  Open in Editor
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
