import React from "react";
import { Link } from "react-router-dom";
import { AudioWaveform } from "lucide-react";

export default function Footer() {
  return (
    <footer
      style={{
        borderTop: "1px solid var(--border)",
        background: "var(--bg-secondary)",
        padding: "56px 0 36px",
      }}
    >
      <div className="container">
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))",
            gap: 32,
            marginBottom: 42,
          }}
        >
          <div>
            <div className="brand-mark" style={{ marginBottom: 12 }}>
              <span className="brand-glyph">
                <AudioWaveform size={16} />
              </span>
              <span>
                BAYAAN<span className="muted">AI</span>
              </span>
            </div>
            <p
              style={{
                color: "var(--text-secondary)",
                fontSize: 13,
                margin: "0 0 12px",
                maxWidth: 260,
              }}
            >
              Code-Switched Urdu-English Lecture &amp; Meeting Summarizer. Built
              for students, researchers, and teams.
            </p>
            <div className="eyebrow">Every Word Has Meaning.</div>
          </div>

          <div>
            <div className="eyebrow" style={{ marginBottom: 14 }}>
              Product
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 14 }}>
              <Link to="/features" style={{ color: "var(--text-secondary)" }}>
                Features
              </Link>
              <Link to="/languages" style={{ color: "var(--text-secondary)" }}>
                Supported Languages
              </Link>
              <Link to="/how-it-works" style={{ color: "var(--text-secondary)" }}>
                How It Works
              </Link>
              <Link to="/upload" style={{ color: "var(--text-secondary)" }}>
                Audio Upload Studio
              </Link>
            </div>
          </div>

          <div>
            <div className="eyebrow" style={{ marginBottom: 14 }}>
              Workspace
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 14 }}>
              <Link to="/dashboard" style={{ color: "var(--text-secondary)" }}>
                Dashboard
              </Link>
              <Link to="/editor" style={{ color: "var(--text-secondary)" }}>
                Transcription Editor
              </Link>
              <Link to="/summary" style={{ color: "var(--text-secondary)" }}>
                AI Summary Studio
              </Link>
              <Link to="/history" style={{ color: "var(--text-secondary)" }}>
                Project History
              </Link>
            </div>
          </div>

          <div>
            <div className="eyebrow" style={{ marginBottom: 14 }}>
              Resources
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 9, fontSize: 14 }}>
              <Link to="/faq" style={{ color: "var(--text-secondary)" }}>
                FAQ
              </Link>
              <Link to="/contact" style={{ color: "var(--text-secondary)" }}>
                Contact &amp; Support
              </Link>
              <Link to="/login" style={{ color: "var(--text-secondary)" }}>
                Sign In
              </Link>
              <Link to="/signup" style={{ color: "var(--text-secondary)" }}>
                Create Account
              </Link>
            </div>
          </div>
        </div>

        <div
          style={{
            borderTop: "1px solid var(--border)",
            paddingTop: 22,
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            justifyContent: "space-between",
            alignItems: "center",
            color: "var(--text-muted)",
            fontSize: 12,
          }}
        >
          <span className="mono">© {new Date().getFullYear()} BAYAANAI</span>
          <span className="mono">URDU · ENGLISH · ROMAN URDU · MULTILINGUAL</span>
          <span className="mono">EVERY WORD HAS MEANING</span>
        </div>
      </div>
    </footer>
  );
}
