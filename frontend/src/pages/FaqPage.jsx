import React, { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronDown, Search } from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";

const FAQS = [
  {
    cat: "Speech & Languages",
    q: "How well does BayaanAI transcribe code-switched Urdu and English?",
    a: "BayaanAI uses Whisper speech models (faster-whisper locally or OpenAI Whisper API) primed with Urdu-English context prompts. It keeps English technical terms intact alongside Urdu speech. For optimal accuracy on heavy Urdu-English mixing, configure WHISPER_MODEL=small or medium in backend/.env.",
  },
  {
    cat: "Speech & Languages",
    q: "Does Whisper output Roman Urdu directly?",
    a: "No — Whisper natively outputs Arabic/Urdu script or English script, not Roman Urdu. When you select Roman Urdu or use the 'Convert to Roman Urdu' tool in the Transcription Editor, BayaanAI sends the transcript to your configured AI LLM (Ollama, Gemini, or OpenAI) to transliterate accurately.",
  },
  {
    cat: "Speech & Languages",
    q: "What are the limitations for Punjabi, Hinglish, Bengali, and Tamil?",
    a: "Bengali and Tamil are natively supported by Whisper. Punjabi is supported best on small/medium/large models, while smaller models can occasionally default toward Urdu or Hindi. Hinglish combines Hindi/Auto speech recognition with LLM Latin transliteration.",
  },
  {
    cat: "AI Summarization",
    q: "Which AI providers work with the Summary Studio?",
    a: "BayaanAI supports local Ollama (e.g., llama3.2), Google Gemini (GEMINI_API_KEY), and OpenAI-compatible APIs (OPENAI_API_KEY, Groq, OpenRouter). BayaanAI never fakes AI outputs: if no provider is active, the UI tells you clearly and shows diagnostics in Account Settings.",
  },
  {
    cat: "Files & Exports",
    q: "Which audio, video, and export formats are supported?",
    a: "Uploads support MP3, WAV, M4A, MP4, WebM, OGG, FLAC, MPEG, MPGA, and MOV (FFmpeg required for local audio decoding). Exports support TXT, PDF (with Unicode Urdu font shaping), Word DOCX, SRT subtitles, and VTT subtitles.",
  },
  {
    cat: "Security & Hosting",
    q: "Will my projects remain accessible when my laptop is turned off?",
    a: "When deployed to AWS EC2 Ubuntu behind Nginx with Systemd (following the included deployment guide), your BayaanAI site, FastAPI backend, and SQLite/PostgreSQL database stay online 24/7 across phones, tablets, laptops, and desktops.",
  },
];

export default function FaqPage() {
  const [query, setQuery] = useState("");
  const [openIdx, setOpenIdx] = useState(0);

  const filtered = FAQS.filter(
    (item) =>
      !query.trim() ||
      item.q.toLowerCase().includes(query.toLowerCase()) ||
      item.a.toLowerCase().includes(query.toLowerCase()) ||
      item.cat.toLowerCase().includes(query.toLowerCase())
  );

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      <section className="page-section">
        <div className="container" style={{ maxWidth: 880 }}>
          <div style={{ marginBottom: 32 }}>
            <div className="eyebrow">Help Center</div>
            <h1 style={{ fontSize: "clamp(32px, 4.5vw, 48px)", margin: "10px 0 14px" }}>
              Frequently Asked Questions
            </h1>
            <p style={{ color: "var(--text-secondary)", margin: "0 0 22px" }}>
              Answers on Urdu-English code-switching, AI setup, exports, privacy,
              and cloud deployment.
            </p>
            <div style={{ position: "relative" }}>
              <Search
                size={16}
                style={{
                  position: "absolute",
                  left: 14,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-secondary)",
                }}
              />
              <input
                type="search"
                className="input"
                placeholder="Search questions (e.g. Roman Urdu, Ollama, PDF, EC2)..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                style={{ paddingLeft: 40 }}
              />
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {filtered.map((item, idx) => {
              const open = openIdx === idx;
              return (
                <div key={item.q} className="surface-card">
                  <button
                    type="button"
                    onClick={() => setOpenIdx(open ? -1 : idx)}
                    style={{
                      width: "100%",
                      background: "transparent",
                      border: 0,
                      padding: "18px 22px",
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: 12,
                      textAlign: "left",
                    }}
                  >
                    <div>
                      <div className="eyebrow" style={{ marginBottom: 4 }}>
                        {item.cat}
                      </div>
                      <div style={{ fontWeight: 600, fontSize: 15.5 }}>{item.q}</div>
                    </div>
                    <ChevronDown
                      size={18}
                      style={{
                        transform: open ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 180ms ease",
                        flexShrink: 0,
                      }}
                    />
                  </button>
                  {open && (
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
            {filtered.length === 0 && (
              <div className="surface-card" style={{ padding: 28, textAlign: "center", color: "var(--text-secondary)" }}>
                No matching FAQ items found. Need direct help?{" "}
                <Link to="/contact" style={{ color: "#fff", textDecoration: "underline" }}>
                  Contact support
                </Link>
                .
              </div>
            )}
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
