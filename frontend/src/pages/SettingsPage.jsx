import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Cpu, Key, RefreshCw, Save, Trash2, UserCheck } from "lucide-react";
import AppShell from "../components/AppShell";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function SettingsPage() {
  const { user, refreshUser, logout } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState(user?.full_name || "");
  const [defaultSttLang, setDefaultSttLang] = useState(
    user?.default_transcription_language || "auto"
  );
  const [defaultSumLang, setDefaultSumLang] = useState(
    user?.default_summary_language || "English"
  );
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [savingPass, setSavingPass] = useState(false);

  const [sysStatus, setSysStatus] = useState(null);
  const [loadingSys, setLoadingSys] = useState(true);

  const loadDiagnostics = async () => {
    setLoadingSys(true);
    try {
      const res = await apiFetch("/api/system/status");
      setSysStatus(res);
    } catch (err) {
      notify(err.message || "Unable to fetch diagnostics.", "error");
    } finally {
      setLoadingSys(false);
    }
  };

  useEffect(() => {
    if (user) {
      setFullName(user.full_name || "");
      setDefaultSttLang(user.default_transcription_language || "auto");
      setDefaultSumLang(user.default_summary_language || "English");
    }
  }, [user]);

  useEffect(() => {
    loadDiagnostics();
  }, []);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await apiFetch("/api/auth/profile", {
        method: "PATCH",
        body: JSON.stringify({
          full_name: fullName.trim(),
          default_transcription_language: defaultSttLang,
          default_summary_language: defaultSumLang,
        }),
      });
      await refreshUser();
      notify("Profile preferences updated.", "success");
    } catch (err) {
      notify(err.message || "Update failed.", "error");
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      notify("New password must be at least 8 characters.", "error");
      return;
    }
    setSavingPass(true);
    try {
      await apiFetch("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setCurrentPassword("");
      setNewPassword("");
      notify("Password changed successfully.", "success");
    } catch (err) {
      notify(err.message || "Password change failed.", "error");
    } finally {
      setSavingPass(false);
    }
  };

  const handleDeleteAccount = async () => {
    if (
      !window.confirm(
        "Permanently delete your account, all uploaded audio/video files, transcripts, and summaries? This cannot be undone."
      )
    ) {
      return;
    }
    try {
      await apiFetch("/api/auth/account", { method: "DELETE" });
      logout();
      notify("Account deleted.", "info");
      navigate("/");
    } catch (err) {
      notify(err.message || "Account deletion failed.", "error");
    }
  };

  return (
    <AppShell
      title="Account Settings"
      subtitle="Manage profile defaults, password security, and AI engine diagnostics"
    >
      <div className="grid-2" style={{ alignItems: "start" }}>
        {/* Profile Form */}
        <div className="surface-card" style={{ padding: 24 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
            <UserCheck size={18} />
            <h2 style={{ margin: 0, fontSize: 19 }}>Profile &amp; Language Defaults</h2>
          </div>

          <form onSubmit={handleSaveProfile} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div>
              <label className="field-label">Full Name</label>
              <input
                className="input"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
              />
            </div>

            <div>
              <label className="field-label">Email Address</label>
              <input className="input" value={user?.email || ""} disabled />
            </div>

            <div>
              <label className="field-label">Default Transcription Language</label>
              <select
                className="select"
                value={defaultSttLang}
                onChange={(e) => setDefaultSttLang(e.target.value)}
              >
                <option value="auto">Auto Detect (Urdu-English)</option>
                <option value="ur">Urdu (اردو)</option>
                <option value="en">English</option>
                <option value="roman-ur">Roman Urdu</option>
                <option value="hi">Hindi</option>
                <option value="hinglish">Hinglish</option>
                <option value="pa">Punjabi</option>
                <option value="bn">Bengali</option>
                <option value="ta">Tamil</option>
              </select>
            </div>

            <div>
              <label className="field-label">Default Summary Output Language</label>
              <select
                className="select"
                value={defaultSumLang}
                onChange={(e) => setDefaultSumLang(e.target.value)}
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

            <button type="submit" className="btn btn-primary" disabled={savingProfile}>
              <Save size={15} />
              {savingProfile ? "Saving..." : "Save Profile"}
            </button>
          </form>
        </div>

        {/* Password Form */}
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div className="surface-card" style={{ padding: 24 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
              <Key size={18} />
              <h2 style={{ margin: 0, fontSize: 19 }}>Change Password</h2>
            </div>

            <form onSubmit={handleChangePassword} style={{ display: "flex", flexDirection: "column", gap: 14 }}>
              <div>
                <label className="field-label">Current Password</label>
                <input
                  type="password"
                  className="input"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="field-label">New Password (min 8 characters)</label>
                <input
                  type="password"
                  className="input"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
              <button type="submit" className="btn btn-secondary" disabled={savingPass}>
                {savingPass ? "Updating..." : "Update Password"}
              </button>
            </form>
          </div>

          <div className="surface-card" style={{ padding: 24 }}>
            <h3 style={{ margin: "0 0 8px", fontSize: 17 }}>Account Removal</h3>
            <p style={{ color: "var(--text-secondary)", fontSize: 13.5, margin: "0 0 14px" }}>
              Deletes your profile, uploaded audio/video files from disk, and
              all database records permanently.
            </p>
            <button type="button" className="btn btn-secondary" onClick={handleDeleteAccount}>
              <Trash2 size={15} />
              Delete My Account
            </button>
          </div>
        </div>
      </div>

      {/* Live System & AI Diagnostics */}
      <div className="surface-card" style={{ padding: 24, marginTop: 22 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            marginBottom: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Cpu size={18} />
            <h2 style={{ margin: 0, fontSize: 19 }}>System &amp; AI Engine Diagnostics</h2>
          </div>
          <button type="button" className="btn btn-secondary btn-sm" onClick={loadDiagnostics}>
            <RefreshCw size={14} />
            Refresh
          </button>
        </div>

        {loadingSys || !sysStatus ? (
          <div style={{ color: "var(--text-secondary)", fontSize: 13.5 }}>
            Checking backend services...
          </div>
        ) : (
          <div className="grid-3">
            <div className="surface-panel" style={{ padding: 16 }}>
              <div className="eyebrow">Database &amp; Storage</div>
              <div style={{ fontWeight: 600, marginTop: 6 }}>{sysStatus.database_engine}</div>
              <div className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 6 }}>
                Media Store: {sysStatus.storage_backend || "Local Disk"}
                <br />
                Max Upload: {sysStatus.max_upload_mb} MB
                <br />
                FFmpeg: {sysStatus.ffmpeg_available ? "Available" : sysStatus.cloud_serverless ? "Cloud 25 MB direct" : "Missing"}
                <br />
                FFprobe: {sysStatus.ffprobe_available ? "Available" : sysStatus.cloud_serverless ? "Browser metadata" : "Missing"}
                {sysStatus.storage_warning && (
                  <>
                    <br />
                    <span style={{ color: "#fbbf24" }}>Warning: {sysStatus.storage_warning}</span>
                  </>
                )}
              </div>
            </div>

            <div className="surface-panel" style={{ padding: 16 }}>
              <div className="eyebrow">Speech-to-Text Engine</div>
              <div style={{ fontWeight: 600, marginTop: 6 }}>
                {sysStatus.stt.ready ? "Ready" : "Not Configured"}
              </div>
              <div className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 6 }}>
                faster-whisper: {sysStatus.stt.faster_whisper_installed ? "Installed" : "Not installed"} (
                {sysStatus.stt.whisper_model})
                <br />
                Groq Whisper (Free Tier): {sysStatus.stt.groq_whisper_configured ? "Configured" : "Not set"}
                <br />
                OpenAI Whisper API: {sysStatus.stt.openai_whisper_configured ? "Configured" : "Not set"}
              </div>
            </div>

            <div className="surface-panel" style={{ padding: 16 }}>
              <div className="eyebrow">AI Summarizer &amp; Translator (LLM)</div>
              <div style={{ fontWeight: 600, marginTop: 6 }}>
                {sysStatus.llm.ready
                  ? "Ready"
                  : sysStatus.cloud_serverless
                  ? "Not Configured — Add API Keys in Cloudflare Pages"
                  : "Unavailable — Configure in backend/.env"}
              </div>
              <div className="mono" style={{ fontSize: 12, color: "var(--text-secondary)", marginTop: 6 }}>
                {!sysStatus.cloud_serverless && (
                  <>
                    Ollama: {sysStatus.llm.ollama_reachable ? `Online (${sysStatus.llm.ollama_info})` : "Offline"}
                    <br />
                  </>
                )}
                Groq API (Free Tier): {sysStatus.llm.groq_configured ? `Configured (${sysStatus.llm.groq_model})` : "Not set"}
                <br />
                Gemini API: {sysStatus.llm.gemini_configured ? `Configured (${sysStatus.llm.gemini_model})` : "Not set"}
                {!sysStatus.cloud_serverless && (
                  <>
                    <br />
                    OpenAI API: {sysStatus.llm.openai_configured ? `Configured (${sysStatus.llm.openai_model})` : "Not set"}
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
