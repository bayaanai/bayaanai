const API_BASE = (import.meta.env.VITE_API_BASE || "").replace(/\/$/, "");
const TOKEN_KEY = "bayaanai_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token) {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export function getApiBase() {
  return API_BASE;
}

export async function apiFetch(path, options = {}) {
  const token = getToken();
  const headers = new Headers(options.headers || {});
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers,
  });

  if (res.status === 204) {
    return null;
  }

  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { detail: text || "Unexpected server response." };
  }

  if (!res.ok) {
    const err = new Error(
      (data && (data.detail || data.message)) || `Request failed (${res.status})`
    );
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function uploadViaMultipartFallback({ file, title, sourceType, language, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const form = new FormData();
    form.append("file", file);
    if (title) form.append("title", title);
    if (sourceType) form.append("source_type", sourceType);
    if (language) form.append("language", language);

    xhr.open("POST", `${API_BASE}/api/projects/upload`);
    const token = getToken();
    if (token) {
      xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    }

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === "function") {
        const pct = Math.round((evt.loaded / evt.total) * 100);
        onProgress(pct, evt.loaded, evt.total);
      }
    };

    xhr.onload = () => {
      let data = {};
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : {};
      } catch {
        data = { detail: xhr.responseText || "Upload failed" };
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(data);
      } else {
        const err = new Error(data.detail || `Upload failed (${xhr.status})`);
        err.status = xhr.status;
        reject(err);
      }
    };

    xhr.onerror = () => {
      reject(new Error("Network error during upload. Check your connection and backend server."));
    };

    xhr.onabort = () => {
      const err = new Error("Upload cancelled.");
      err.aborted = true;
      reject(err);
    };

    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }

    xhr.send(form);
  });
}

function putFileToSignedUrl(signedUrl, file, mimeType, onProgress, signal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", signedUrl);
    if (mimeType) {
      xhr.setRequestHeader("Content-Type", mimeType);
    }
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && typeof onProgress === "function") {
        const pct = Math.min(98, Math.round((evt.loaded / evt.total) * 98));
        onProgress(pct, evt.loaded, evt.total);
      }
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Direct cloud storage upload failed (${xhr.status}).`));
      }
    };
    xhr.onerror = () => reject(new Error("Network error while uploading directly to private cloud storage."));
    xhr.onabort = () => {
      const err = new Error("Upload cancelled.");
      err.aborted = true;
      reject(err);
    };
    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        return;
      }
      signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(file);
  });
}

export async function uploadWithProgress({
  file,
  title,
  sourceType,
  language,
  durationSeconds,
  onProgress,
  signal,
}) {
  try {
    const headerBuf = await file.slice(0, 64).arrayBuffer();
    const initRes = await apiFetch("/api/projects/upload-init", {
      method: "POST",
      body: JSON.stringify({
        filename: file.name,
        content_type: file.type || "",
        file_size_bytes: file.size,
        title,
        source_type: sourceType,
        language,
        duration_seconds: durationSeconds ?? null,
        header_b64: arrayBufferToBase64(headerBuf),
      }),
    });

    if (initRes?.signed_url && initRes?.project_id) {
      try {
        await putFileToSignedUrl(initRes.signed_url, file, initRes.mime_type || file.type, onProgress, signal);
        const completed = await apiFetch(`/api/projects/${initRes.project_id}/upload-complete`, {
          method: "POST",
        });
        if (typeof onProgress === "function") onProgress(100, file.size, file.size);
        return completed;
      } catch (uploadErr) {
        await apiFetch(`/api/projects/${initRes.project_id}`, { method: "DELETE" }).catch(() => {});
        throw uploadErr;
      }
    }
  } catch (err) {
    // Local Python FastAPI does not expose upload-init (404/405) — fall back transparently to multipart upload
    if (err?.status !== 404 && err?.status !== 405) {
      throw err;
    }
  }

  return uploadViaMultipartFallback({ file, title, sourceType, language, onProgress, signal });
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadProjectExport(projectId, format, fallbackFilename) {
  const token = getToken();
  const fmt = String(format || "txt").toLowerCase();
  const res = await fetch(`${API_BASE}/api/projects/${projectId}/export.${fmt}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (res.status === 501 && (fmt === "pdf" || fmt === "docx")) {
    const project = await apiFetch(`/api/projects/${projectId}`);
    const { buildClientDocxBlob, buildClientPdfBlob } = await import("../utils/clientExporters");
    const blob = fmt === "pdf" ? await buildClientPdfBlob(project) : await buildClientDocxBlob(project);
    const stem = String(project.title || "bayaanai").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 50) || "bayaanai";
    const filename = fallbackFilename || `${stem}.${fmt}`;
    triggerBlobDownload(blob, filename);
    await apiFetch(`/api/projects/${projectId}/exports/record`, {
      method: "POST",
      body: JSON.stringify({ format: fmt, filename, file_size_bytes: blob.size }),
    }).catch(() => {});
    return;
  }

  if (!res.ok) {
    const errText = await res.text();
    let msg = `Export failed (${res.status})`;
    try {
      const j = JSON.parse(errText);
      if (j.detail) msg = j.detail;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const disp = res.headers.get("Content-Disposition") || "";
  const match = disp.match(/filename="?([^"]+)"?/i);
  const filename = (match && match[1]) || fallbackFilename || `bayaanai.${fmt}`;
  triggerBlobDownload(blob, filename);
}

export function getMediaStreamUrl(projectId, mediaToken) {
  if (!mediaToken) return "";
  return `${API_BASE}/api/projects/${projectId}/media?media_token=${encodeURIComponent(
    mediaToken
  )}`;
}

export function formatDuration(seconds) {
  if (seconds == null || Number.isNaN(Number(seconds))) return "--:--";
  const s = Math.max(0, Math.floor(Number(seconds)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) {
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function formatBytes(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let idx = 0;
  let val = Number(bytes);
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}
