import React from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  Check,
  Download,
  FileText,
  History,
  Lock,
  Mic,
  Search,
  Sparkles,
} from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

const FEATURE_GROUPS = [
  {
    eyebrow: "01 · SPEECH RECOGNITION",
    title: "Code-Switched Urdu-English Transcription",
    desc: "Built around Whisper acoustic models with bilingual prompt priming so mixed Urdu-English lectures and team standups stay accurate without stripping technical terms.",
    bullets: [
      "Automatic language detection or manual language selection",
      "Word-level and segment-level timestamps when supported by model",
      "Supports MP3, WAV, M4A, MP4, WebM, OGG, FLAC, MPEG, and MOV",
      "Local faster-whisper execution or OpenAI Whisper API option",
    ],
  },
  {
    eyebrow: "02 · TRANSCRIPTION STUDIO",
    title: "Synced Waveform & Segment Editor",
    desc: "Inspect and refine every line while listening to the original recording. Jump directly to any moment on the interactive waveform.",
    bullets: [
      "Active segment highlighting during audio/video playback",
      "Click any timestamp to seek playback immediately",
      "Editable speaker tags, language labels, and raw text mode",
      "One-click Original Transcript preservation & restore",
    ],
  },
  {
    eyebrow: "03 · AI SUMMARIZATION STUDIO",
    title: "Structured Notes, Minutes & Action Items",
    desc: "Connect real AI models (Ollama, Google Gemini, or OpenAI-compatible APIs) with strict grounding rules so insights come strictly from your recording.",
    bullets: [
      "Short, Medium, and Detailed executive summaries",
      "Lecture Notes, Meeting Minutes, Main Ideas & Decisions",
      "Interactive Action Items checklist with owners and priorities",
      "Choose output language (English, Urdu, Roman Urdu, Hindi, etc.)",
    ],
  },
  {
    eyebrow: "04 · EXPORT & PRIVACY",
    title: "Production Exports & Private Workspaces",
    desc: "Download clean, share-ready documents across five verified formats while keeping every upload restricted to your signed-in account.",
    bullets: [
      "Verified exports: TXT, PDF (Unicode Urdu), DOCX, SRT, and VTT",
      "Export history audit log per project",
      "Bcrypt password hashing and JWT bearer authentication",
      "Full file + database record deletion at any time",
    ],
  },
];

export default function FeaturesPage() {
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      <section className="page-section">
        <div className="container">
          <div style={{ maxWidth: 740, marginBottom: 48 }}>
            <div className="eyebrow">Features</div>
            <h1 style={{ fontSize: "clamp(34px, 4.5vw, 52px)", margin: "12px 0 16px" }}>
              Every tool needed to turn spoken words into structured documents.
            </h1>
            <p style={{ color: "var(--text-secondary)", fontSize: 17, margin: 0 }}>
              Explore the complete BayaanAI pipeline — from high-progress media
              uploads to bilingual AI summarization and subtitle exports.
            </p>
          </div>

          <div className="grid-2" style={{ gap: 24 }}>
            {FEATURE_GROUPS.map((group) => (
              <div key={group.title} className="surface-card" style={{ padding: 30 }}>
                <div className="eyebrow">{group.eyebrow}</div>
                <h2 style={{ fontSize: 23, margin: "10px 0 12px" }}>{group.title}</h2>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, marginBottom: 20 }}>
                  {group.desc}
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  {group.bullets.map((b) => (
                    <div
                      key={b}
                      style={{
                        display: "flex",
                        alignItems: "flex-start",
                        gap: 10,
                        fontSize: 14,
                      }}
                    >
                      <Check size={16} style={{ marginTop: 3, flexShrink: 0 }} />
                      <span>{b}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>

          {/* Quick capability strip */}
          <div className="grid-4" style={{ marginTop: 28 }}>
            {[
              { icon: Mic, label: "Audio & Video Upload" },
              { icon: Search, label: "Transcript Search" },
              { icon: Sparkles, label: "Real AI Synthesis" },
              { icon: Download, label: "5 Verified Exports" },
              { icon: FileText, label: "Roman Urdu Converter" },
              { icon: History, label: "Export Audit Log" },
              { icon: Lock, label: "Per-User Isolation" },
              { icon: ArrowRight, label: "Cross-Device Responsive" },
            ].map(({ icon: Icon, label }) => (
              <div
                key={label}
                className="surface-panel"
                style={{
                  padding: "14px 16px",
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                <Icon size={16} />
                <span>{label}</span>
              </div>
            ))}
          </div>

          <div
            className="surface-card"
            style={{
              marginTop: 42,
              padding: 32,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 20,
            }}
          >
            <div>
              <h3 style={{ margin: "0 0 6px", fontSize: 22 }}>
                Ready to process your next lecture or meeting?
              </h3>
              <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 14 }}>
                Create an account in seconds and open the Audio Upload Studio.
              </p>
            </div>
            <div style={{ display: "flex", gap: 12 }}>
              <Link to="/how-it-works" className="btn btn-secondary">
                How It Works
              </Link>
              <Link to="/signup" className="btn btn-primary">
                Get Started
                <ArrowRight size={15} />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
