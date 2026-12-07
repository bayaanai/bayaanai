import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Cpu, FileAudio, FileCheck2, Lock, Sparkles, UploadCloud } from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

const STEPS = [
  {
    num: "01",
    icon: UploadCloud,
    title: "Upload Lecture or Meeting Recording",
    desc: "Drag and drop audio or video files (MP3, WAV, M4A, MP4, WebM, OGG, FLAC, MPEG, MOV) up to the server-configured limit. BayaanAI validates file format and size, probes media duration with FFprobe, and stores the file privately under your account.",
  },
  {
    num: "02",
    icon: Cpu,
    title: "Automatic or Guided Speech Transcription",
    desc: "Choose Auto Detect or pick Urdu, English, Roman Urdu, Hindi, Hinglish, Punjabi, Bengali, or Tamil. The backend runs faster-whisper (with word-level timestamps and VAD filtering) or OpenAI Whisper API.",
  },
  {
    num: "03",
    icon: FileAudio,
    title: "Inspect & Edit on the Synced Waveform",
    desc: "Play back the recording with variable speed and scrub across the waveform. Active segments highlight automatically. Edit speaker labels, fix terminology, search text, or restore the preserved original transcript.",
  },
  {
    num: "04",
    icon: Sparkles,
    title: "Generate Grounded AI Summaries",
    desc: "Send your verified transcript to the AI Summary Studio powered by Ollama, Google Gemini, or OpenAI. Choose your summary language and generate Short/Medium/Detailed summaries, Lecture Notes, Meeting Minutes, Decisions, Keywords, and Action Items.",
  },
  {
    num: "05",
    icon: FileCheck2,
    title: "Export & Archive Across Devices",
    desc: "Export formatted TXT, PDF, DOCX, SRT, or VTT files anytime. Every export is logged in your project history, and your library remains accessible from mobile, tablet, or desktop.",
  },
];

export default function HowItWorksPage() {
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      <section className="page-section">
        <div className="container" style={{ maxWidth: 960 }}>
          <div style={{ marginBottom: 44 }}>
            <div className="eyebrow">Architecture &amp; Flow</div>
            <h1 style={{ fontSize: "clamp(34px, 4.5vw, 52px)", margin: "12px 0 16px" }}>
              How BayaanAI processes every recording.
            </h1>
            <p style={{ color: "var(--text-secondary)", fontSize: 16, margin: 0 }}>
              A transparent, end-to-end pipeline designed for accuracy, editing
              control, and privacy.
            </p>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
            {STEPS.map(({ num, icon: Icon, title, desc }) => (
              <div
                key={num}
                className="surface-card"
                style={{
                  padding: 26,
                  display: "grid",
                  gridTemplateColumns: "auto 1fr",
                  gap: 22,
                  alignItems: "start",
                }}
              >
                <div
                  className="surface-panel"
                  style={{
                    width: 54,
                    height: 54,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    gap: 2,
                  }}
                >
                  <Icon size={18} />
                  <span className="mono" style={{ fontSize: 10, color: "var(--text-secondary)" }}>
                    {num}
                  </span>
                </div>
                <div>
                  <h2 style={{ fontSize: 20, margin: "0 0 8px" }}>{title}</h2>
                  <p style={{ color: "var(--text-secondary)", fontSize: 14.5, margin: 0 }}>
                    {desc}
                  </p>
                </div>
              </div>
            ))}
          </div>

          <div className="surface-card" style={{ padding: 26, marginTop: 28 }}>
            <div style={{ display: "flex", gap: 12, alignItems: "flex-start" }}>
              <Lock size={20} style={{ marginTop: 2, flexShrink: 0 }} />
              <div>
                <h3 style={{ margin: "0 0 6px", fontSize: 17 }}>
                  Privacy &amp; Responsible Recording Notice
                </h3>
                <p style={{ margin: 0, color: "var(--text-secondary)", fontSize: 14 }}>
                  Only upload lectures or meetings where you have permission to
                  record and process participants&apos; audio. You can delete any
                  project or your entire account from Account Settings at any time.
                </p>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
            <Link to="/signup" className="btn btn-primary">
              Create Free Account
              <ArrowRight size={15} />
            </Link>
            <Link to="/features" className="btn btn-secondary">
              Explore Features
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
