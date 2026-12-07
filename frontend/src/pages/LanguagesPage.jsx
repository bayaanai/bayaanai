import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AlertCircle, CheckCircle2, Globe, ArrowRight } from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import { apiFetch } from "../api/client";

const FALLBACK_LANGUAGES = [
  {
    code: "auto",
    name: "Auto Detect",
    native_support: true,
    notes: "Automatically detects spoken language per audio file. Recommended for Urdu-English code-switching.",
  },
  {
    code: "ur",
    name: "Urdu (اردو)",
    native_support: true,
    notes: "Outputs Urdu in Arabic/Nastaliq script while preserving English technical terms when primed.",
  },
  {
    code: "en",
    name: "English",
    native_support: true,
    notes: "High-accuracy English transcription with word-level timestamps.",
  },
  {
    code: "roman-ur",
    name: "Roman Urdu",
    native_support: false,
    notes: "Whisper does not natively output Roman Urdu script. BayaanAI transcribes Urdu/English speech first and converts to Roman Urdu when an AI LLM provider is configured.",
  },
  {
    code: "hi",
    name: "Hindi (हिन्दी)",
    native_support: true,
    notes: "Native Devanagari Hindi transcription via Whisper.",
  },
  {
    code: "hinglish",
    name: "Hinglish",
    native_support: false,
    notes: "Uses Hindi/Auto acoustic recognition with code-switched prompt priming; Latin Hinglish conversion requires a configured AI LLM.",
  },
  {
    code: "pa",
    name: "Punjabi (ਪੰਜਾਬੀ / شاہ مکھی)",
    native_support: true,
    notes: "Supported by Whisper models (best accuracy with small/medium/large models; smaller models may fall back to Urdu/Hindi).",
  },
  {
    code: "bn",
    name: "Bengali (বাংলা)",
    native_support: true,
    notes: "Native Bengali script transcription via Whisper.",
  },
  {
    code: "ta",
    name: "Tamil (தமிழ்)",
    native_support: true,
    notes: "Native Tamil script transcription via Whisper.",
  },
];

export default function LanguagesPage() {
  const [languages, setLanguages] = useState(FALLBACK_LANGUAGES);

  useEffect(() => {
    apiFetch("/api/languages")
      .then((res) => {
        if (res?.languages?.length) setLanguages(res.languages);
      })
      .catch(() => {
        // Keep documented fallback list if offline
      });
  }, []);

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      <section className="page-section">
        <div className="container">
          <div style={{ maxWidth: 760, marginBottom: 40 }}>
            <div className="eyebrow">Multilingual Architecture</div>
            <h1 style={{ fontSize: "clamp(34px, 4.5vw, 52px)", margin: "12px 0 16px" }}>
              Honest support for South Asian &amp; code-switched speech.
            </h1>
            <p style={{ color: "var(--text-secondary)", fontSize: 16, margin: 0 }}>
              BayaanAI combines Whisper speech recognition with AI LLM script
              conversion and summarization. Below is the exact capability and
              model-limitation breakdown for each supported language option.
            </p>
          </div>

          <div className="grid-3">
            {languages.map((lang) => (
              <div key={lang.code} className="surface-card" style={{ padding: 24 }}>
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    marginBottom: 14,
                  }}
                >
                  <span className="mono badge">{lang.code}</span>
                  <span className={`badge ${lang.native_support ? "badge-outline-strong" : "badge-dashed"}`}>
                    {lang.native_support ? (
                      <>
                        <CheckCircle2 size={12} /> Native Whisper
                      </>
                    ) : (
                      <>
                        <AlertCircle size={12} /> Hybrid / LLM
                      </>
                    )}
                  </span>
                </div>
                <h2 style={{ fontSize: 19, margin: "0 0 10px" }}>{lang.name}</h2>
                <p style={{ color: "var(--text-secondary)", fontSize: 13.5, margin: 0 }}>
                  {lang.notes}
                </p>
              </div>
            ))}
          </div>

          <div className="surface-card" style={{ padding: 28, marginTop: 36 }}>
            <div style={{ display: "flex", gap: 14, alignItems: "flex-start" }}>
              <Globe size={22} style={{ marginTop: 3, flexShrink: 0 }} />
              <div>
                <h3 style={{ margin: "0 0 8px", fontSize: 18 }}>
                  Important Model Limitation Notes
                </h3>
                <ul
                  style={{
                    margin: 0,
                    paddingLeft: 18,
                    color: "var(--text-secondary)",
                    fontSize: 14,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                  }}
                >
                  <li>
                    <strong>Urdu-English Code-Switching:</strong> Whisper small/medium
                    models handle mixed Urdu and English well, especially with
                    BayaanAI&apos;s bilingual prompt priming, though rapid mid-word
                    switching may still require minor manual edits in the Transcription Editor.
                  </li>
                  <li>
                    <strong>Roman Urdu &amp; Hinglish:</strong> Acoustic Whisper models
                    output Arabic/Urdu or Devanagari script natively. Roman Urdu conversion
                    runs through your configured AI LLM (Ollama, Gemini, or OpenAI).
                  </li>
                  <li>
                    <strong>Punjabi, Bengali &amp; Tamil Accuracy:</strong> Accuracy depends
                    on the configured Whisper model size (`small` vs `medium`/`large`) and
                    audio clarity.
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div style={{ marginTop: 32, display: "flex", gap: 12 }}>
            <Link to="/upload" className="btn btn-primary">
              Try Language Upload
              <ArrowRight size={15} />
            </Link>
            <Link to="/faq" className="btn btn-secondary">
              Read Language FAQs
            </Link>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
