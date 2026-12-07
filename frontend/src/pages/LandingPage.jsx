import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowRight,
  AudioWaveform,
  ChevronDown,
  FileText,
  Globe,
  Layers,
  Mic,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Download,
} from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import AnimatedWaveform from "../components/AnimatedWaveform";
import { useAuth } from "../context/AuthContext";

const MULTILINGUAL_PHRASES = [
  {
    lang: "URDU-ENGLISH CODE-SWITCH",
    text: "آج کے lecture میں ہم distributed systems اور latency tradeoffs discuss کریں گے۔",
    rtl: true,
  },
  {
    lang: "ROMAN URDU",
    text: "Aaj ki meeting mein hum Q3 roadmap aur client deliverables finalize kar rahe hain.",
    rtl: false,
  },
  {
    lang: "ENGLISH",
    text: "Action items, key decisions, and speaker timelines organized automatically.",
    rtl: false,
  },
  {
    lang: "HINGLISH",
    text: "Architecture review complete ho gaya hai, ab deployment checklist verify karte hain.",
    rtl: false,
  },
  {
    lang: "HINDI",
    text: "आज की बैठक के मुख्य निष्कर्ष और कार्यसूची यहाँ उपलब्ध हैं।",
    rtl: false,
  },
];

const DEMO_SEGMENTS = [
  {
    ts: "00:04",
    speaker: "Lecturer",
    lang: "ur-en",
    text: "السلام علیکم everyone, today we are covering neural speech recognition for code-switched Urdu lectures.",
  },
  {
    ts: "00:18",
    speaker: "Lecturer",
    lang: "ur-en",
    text: "جب speaker ایک ہی sentence میں Urdu اور English mix کرتا ہے تو context preserve کرنا critical ہوتا ہے۔",
  },
  {
    ts: "00:34",
    speaker: "Student",
    lang: "en",
    text: "Can we export both the timestamped transcript and Roman Urdu lecture notes as PDF or DOCX?",
  },
  {
    ts: "00:47",
    speaker: "Lecturer",
    lang: "roman-ur",
    text: "Bilkul — BayaanAI aapko TXT, PDF, DOCX, SRT aur VTT exports real timestamps ke sath deta hai.",
  },
];

const LANDING_FAQS = [
  {
    q: "How does BayaanAI handle Urdu-English mixed speech?",
    a: "BayaanAI uses Whisper speech models primed for Urdu-English code-switching so English technical vocabulary and Urdu phrases remain intact inside the same sentence.",
  },
  {
    q: "Can I get both Native Urdu script and Roman Urdu?",
    a: "Yes. Whisper outputs Native Urdu script and English directly, and when an AI LLM (Ollama, Gemini, or OpenAI) is configured on the backend, you can convert transcripts to Roman Urdu or generate summaries in either script.",
  },
  {
    q: "Which file formats can I upload and export?",
    a: "Upload MP3, WAV, M4A, MP4, WebM, OGG, FLAC, MPEG, or MOV recordings. Export verified transcripts and summaries as TXT, PDF, DOCX, SRT, or VTT.",
  },
  {
    q: "Are my lectures and meetings private?",
    a: "Yes. Every account is protected by JWT authentication and server-side ownership checks so users can only view, edit, export, or delete their own recordings.",
  },
];

export default function LandingPage() {
  const { user } = useAuth();
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [demoPlaying, setDemoPlaying] = useState(true);
  const [activeSeg, setActiveSeg] = useState(0);
  const [previewTab, setPreviewTab] = useState("transcript");
  const [openFaq, setOpenFaq] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setPhraseIdx((p) => (p + 1) % MULTILINGUAL_PHRASES.length);
    }, 3400);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!demoPlaying) return;
    const id = setInterval(() => {
      setActiveSeg((s) => (s + 1) % DEMO_SEGMENTS.length);
    }, 2600);
    return () => clearInterval(id);
  }, [demoPlaying]);

  const currentPhrase = MULTILINGUAL_PHRASES[phraseIdx];

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      {/* HERO SECTION */}
      <section className="page-section" style={{ paddingTop: 64, paddingBottom: 56 }}>
        <div className="container">
          <div
            className="surface-card"
            style={{
              padding: "clamp(20px, 4vw, 56px)",
              background:
                "radial-gradient(circle at 82% 28%, #1a1a1a 0%, #080808 55%, #000000 100%)",
            }}
          >
            <div className="hero-grid">
              <div>
                <div className="badge" style={{ marginBottom: 20 }}>
                  <AudioWaveform size={13} />
                  Code-Switched Urdu-English Intelligence
                </div>

                <h1
                  style={{
                    fontSize: "clamp(38px, 5.5vw, 64px)",
                    lineHeight: 1.04,
                    letterSpacing: "-0.035em",
                    fontWeight: 800,
                    margin: "0 0 20px",
                  }}
                >
                  Every Conversation.
                  <br />
                  <span style={{ color: "var(--text-secondary)" }}>
                    Clearly Understood.
                  </span>
                </h1>

                <p
                  style={{
                    color: "var(--text-secondary)",
                    fontSize: 17,
                    lineHeight: 1.7,
                    maxWidth: 540,
                    margin: "0 0 28px",
                  }}
                >
                  Transform your lectures and meetings into meaningful
                  transcripts, intelligent summaries and actionable insights.
                </p>

                <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                  <Link
                    to={user ? "/dashboard" : "/signup"}
                    className="btn btn-primary btn-lg"
                  >
                    Get Started
                    <ArrowRight size={17} />
                  </Link>
                  <Link to="/features" className="btn btn-secondary btn-lg">
                    Explore Features
                  </Link>
                </div>

                {/* Animated Multilingual Ticker */}
                <div
                  className="surface-panel"
                  style={{
                    marginTop: 28,
                    padding: "14px 16px",
                    minHeight: 84,
                    display: "flex",
                    flexDirection: "column",
                    justifyContent: "center",
                  }}
                >
                  <div
                    className="eyebrow"
                    style={{
                      marginBottom: 6,
                      display: "flex",
                      justifyContent: "space-between",
                    }}
                  >
                    <span>{currentPhrase.lang}</span>
                    <span>0{phraseIdx + 1} / 0{MULTILINGUAL_PHRASES.length}</span>
                  </div>
                  <div
                    key={phraseIdx}
                    className={`animate-in ${currentPhrase.rtl ? "urdu-text" : ""}`}
                    style={{ fontSize: 15, color: "#fff" }}
                  >
                    {currentPhrase.text}
                  </div>
                </div>
              </div>

              {/* Right Column: Animated Waveform + Interactive Preview */}
              <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                <div
                  className="surface-panel"
                  style={{ padding: 20, background: "var(--bg-secondary)" }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      justifyContent: "space-between",
                      alignItems: "center",
                      marginBottom: 14,
                    }}
                  >
                    <span className="eyebrow">Live Transcription Preview</span>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDemoPlaying((p) => !p)}
                    >
                      {demoPlaying ? <Pause size={13} /> : <Play size={13} />}
                      {demoPlaying ? "Pause Demo" : "Play Demo"}
                    </button>
                  </div>

                  <AnimatedWaveform bars={38} height={74} active={demoPlaying} />

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, margin: "16px 0 12px" }}>
                    <button
                      type="button"
                      className={`btn btn-sm ${
                        previewTab === "transcript" ? "btn-primary" : "btn-secondary"
                      }`}
                      onClick={() => setPreviewTab("transcript")}
                    >
                      Transcript Stream
                    </button>
                    <button
                      type="button"
                      className={`btn btn-sm ${
                        previewTab === "summary" ? "btn-primary" : "btn-secondary"
                      }`}
                      onClick={() => setPreviewTab("summary")}
                    >
                      AI Summary Output
                    </button>
                  </div>

                  {previewTab === "transcript" ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {DEMO_SEGMENTS.map((seg, i) => {
                        const active = i === activeSeg;
                        return (
                          <button
                            key={seg.ts}
                            type="button"
                            onClick={() => setActiveSeg(i)}
                            style={{
                              textAlign: "left",
                              padding: "10px 12px",
                              borderRadius: 10,
                              border: `1px solid ${active ? "#ffffff" : "var(--border)"}`,
                              background: active ? "var(--panel)" : "var(--card)",
                              transition: "all 180ms ease",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                marginBottom: 4,
                                fontSize: 11,
                              }}
                              className="mono"
                            >
                              <span style={{ color: active ? "#fff" : "var(--text-secondary)" }}>
                                [{seg.ts}] · {seg.speaker}
                              </span>
                              <span className="badge" style={{ padding: "1px 7px", fontSize: 10 }}>
                                {seg.lang}
                              </span>
                            </div>
                            <div
                              className="bidi-auto"
                              style={{
                                fontSize: 13,
                                color: active ? "#ffffff" : "var(--text-secondary)",
                              }}
                            >
                              {seg.text}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div
                      className="surface-card"
                      style={{ padding: 14, fontSize: 13, color: "var(--text-secondary)" }}
                    >
                      <div className="eyebrow" style={{ marginBottom: 8 }}>
                        Sample Structured Output
                      </div>
                      <p style={{ margin: "0 0 10px", color: "#fff" }}>
                        <strong>Executive Summary:</strong> Lecture introduces neural
                        code-switched speech pipelines preserving Urdu and English
                        context with multi-format document export.
                      </p>
                      <div style={{ marginBottom: 8 }}>
                        <strong style={{ color: "#fff" }}>Action Items:</strong>
                        <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                          <li>Review exported DOCX lecture notes before seminar</li>
                          <li>Verify Roman Urdu terminology glossary</li>
                        </ul>
                      </div>
                      <div className="mono" style={{ fontSize: 11, color: "var(--text-muted)" }}>
                        Interactive preview · Real studio connects to your AI backend
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* FEATURE CARDS */}
      <section className="page-section" style={{ borderTop: "1px solid var(--border)" }}>
        <div className="container">
          <div style={{ maxWidth: 640, marginBottom: 40 }}>
            <div className="eyebrow">Platform Capabilities</div>
            <h2 style={{ fontSize: "clamp(28px, 3.6vw, 40px)", margin: "10px 0 12px" }}>
              Built for bilingual classrooms, boardrooms, and research teams.
            </h2>
            <p style={{ color: "var(--text-secondary)", margin: 0 }}>
              Every module in BayaanAI is engineered around real speech pipelines,
              editable timelines, and structured AI synthesis.
            </p>
          </div>

          <div className="grid-3">
            {[
              {
                icon: Mic,
                title: "Code-Switched Speech Engine",
                desc: "Accurately captures natural Urdu-English switching, native Urdu script, Roman Urdu, and regional languages with timestamps.",
              },
              {
                icon: FileText,
                title: "Waveform Transcript Studio",
                desc: "Play audio synced to active segments, edit speakers and words inline, search phrases, and restore original AI output anytime.",
              },
              {
                icon: Sparkles,
                title: "Structured AI Summarizer",
                desc: "Generate short, medium, and detailed summaries alongside lecture notes, meeting minutes, decisions, and trackable action items.",
              },
              {
                icon: Globe,
                title: "Multilingual Output Modes",
                desc: "Transcribe in Urdu, English, Hindi, Punjabi, Bengali, or Tamil and choose your preferred summary output language.",
              },
              {
                icon: Download,
                title: "Five Export Formats",
                desc: "Download clean TXT, formatted PDF (with Unicode Urdu support), Word DOCX, and timestamped SRT & VTT subtitles.",
              },
              {
                icon: ShieldCheck,
                title: "Private Multi-User Workspace",
                desc: "Every recording, transcript, summary, and export is scoped strictly to your authenticated user account.",
              },
            ].map(({ icon: Icon, title, desc }) => (
              <div key={title} className="surface-card interactive" style={{ padding: 26 }}>
                <div
                  className="surface-panel"
                  style={{
                    width: 42,
                    height: 42,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    marginBottom: 18,
                  }}
                >
                  <Icon size={19} />
                </div>
                <h3 style={{ fontSize: 18, margin: "0 0 10px" }}>{title}</h3>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: 0 }}>
                  {desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* HOW IT WORKS */}
      <section
        className="page-section"
        style={{
          borderTop: "1px solid var(--border)",
          background: "var(--bg-secondary)",
        }}
      >
        <div className="container">
          <div style={{ marginBottom: 38 }}>
            <div className="eyebrow">Workflow</div>
            <h2 style={{ fontSize: "clamp(26px, 3.5vw, 38px)", margin: "10px 0 0" }}>
              From raw recording to structured knowledge in three steps.
            </h2>
          </div>

          <div className="grid-3">
            {[
              {
                step: "01",
                title: "Upload Audio or Video",
                desc: "Drag and drop lectures or meetings (MP3, WAV, M4A, MP4, WebM, MOV) with live progress tracking and validation.",
              },
              {
                step: "02",
                title: "Transcribe & Refine",
                desc: "Run speech recognition with auto language detection or manual selection, then polish text on the synced waveform timeline.",
              },
              {
                step: "03",
                title: "Summarize & Export",
                desc: "Generate lecture notes, meeting minutes, decisions, and action items, then export as TXT, PDF, DOCX, SRT, or VTT.",
              },
            ].map((item) => (
              <div key={item.step} className="surface-card" style={{ padding: 28 }}>
                <div className="mono" style={{ fontSize: 28, fontWeight: 700, color: "var(--text-secondary)" }}>
                  {item.step}
                </div>
                <h3 style={{ fontSize: 19, margin: "14px 0 10px" }}>{item.title}</h3>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: 0 }}>
                  {item.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* SUPPORTED LANGUAGES */}
      <section className="page-section" style={{ borderTop: "1px solid var(--border)" }}>
        <div className="container">
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              justifyContent: "space-between",
              alignItems: "flex-end",
              gap: 16,
              marginBottom: 32,
            }}
          >
            <div>
              <div className="eyebrow">Multilingual Matrix</div>
              <h2 style={{ fontSize: "clamp(26px, 3.5vw, 38px)", margin: "10px 0 0" }}>
                Languages supported with transparent expectations.
              </h2>
            </div>
            <Link to="/languages" className="btn btn-secondary">
              View Full Language Matrix
              <ArrowRight size={15} />
            </Link>
          </div>

          <div className="grid-4">
            {[
              { name: "Urdu (اردو)", tag: "Native Script + Code-Switch" },
              { name: "English", tag: "Word Timestamps" },
              { name: "Roman Urdu", tag: "AI Script Conversion" },
              { name: "Hindi (हिन्दी)", tag: "Devanagari Native" },
              { name: "Hinglish", tag: "Mixed Speech Priming" },
              { name: "Punjabi", tag: "Whisper Supported" },
              { name: "Bengali", tag: "Native Script" },
              { name: "Tamil", tag: "Native Script" },
            ].map((lang) => (
              <div key={lang.name} className="surface-card" style={{ padding: 18 }}>
                <div style={{ fontWeight: 600, fontSize: 16, marginBottom: 6 }}>
                  {lang.name}
                </div>
                <div className="mono" style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                  {lang.tag}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* FAQ SECTION */}
      <section
        className="page-section"
        style={{
          borderTop: "1px solid var(--border)",
          background: "var(--bg-secondary)",
        }}
      >
        <div className="container" style={{ maxWidth: 880 }}>
          <div style={{ textAlign: "center", marginBottom: 36 }}>
            <div className="eyebrow">Questions &amp; Answers</div>
            <h2 style={{ fontSize: "clamp(26px, 3.5vw, 38px)", margin: "10px 0 0" }}>
              Frequently Asked Questions
            </h2>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {LANDING_FAQS.map((item, idx) => {
              const isOpen = openFaq === idx;
              return (
                <div key={item.q} className="surface-card" style={{ overflow: "hidden" }}>
                  <button
                    type="button"
                    onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                    style={{
                      width: "100%",
                      background: "transparent",
                      border: 0,
                      padding: "18px 22px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      textAlign: "left",
                      fontWeight: 600,
                      fontSize: 15,
                    }}
                  >
                    <span>{item.q}</span>
                    <ChevronDown
                      size={18}
                      style={{
                        transform: isOpen ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 180ms ease",
                        flexShrink: 0,
                      }}
                    />
                  </button>
                  {isOpen && (
                    <div
                      style={{
                        padding: "0 22px 18px",
                        color: "var(--text-secondary)",
                        fontSize: 14,
                      }}
                    >
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ textAlign: "center", marginTop: 32 }}>
            <Link to="/faq" className="btn btn-secondary">
              <Layers size={15} />
              Browse All FAQs
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
