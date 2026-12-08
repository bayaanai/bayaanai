import React, { useState } from "react";
import { CheckCircle2, Mail, MessageSquare, Send } from "lucide-react";
import Navbar from "../components/Navbar";
import Footer from "../components/Footer";
import { apiFetch } from "../api/client";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function ContactPage() {
  const { user } = useAuth();
  const { notify } = useToast();

  const [name, setName] = useState(user?.full_name || "");
  const [email, setEmail] = useState(user?.email || "");
  const [category, setCategory] = useState("technical");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (message.trim().length < 10) {
      setError("Please describe your request in at least 10 characters.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch("/api/support", {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          category,
          subject: subject.trim(),
          message: message.trim(),
        }),
      });
      setTicket(res);
      setSubject("");
      setMessage("");
      notify("Support message submitted.", "success");
    } catch (err) {
      setError(err.message || "Unable to submit support message.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)" }}>
      <Navbar />

      <section className="page-section">
        <div className="container" style={{ maxWidth: 960 }}>
          <div style={{ marginBottom: 38 }}>
            <div className="eyebrow">Contact &amp; Support</div>
            <h1 style={{ fontSize: "clamp(32px, 4.5vw, 48px)", margin: "10px 0 14px" }}>
              Need help with BayaanAI?
            </h1>
            <p style={{ color: "var(--text-secondary)", margin: 0 }}>
              Send a technical question, report an audio transcription issue, or
              request deployment guidance. Messages are saved directly to your
              backend support queue.
            </p>
          </div>

          <div className="grid-2" style={{ alignItems: "start" }}>
            <div className="surface-card" style={{ padding: 28 }}>
              {ticket ? (
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
                    <CheckCircle2 size={22} />
                    <h2 style={{ margin: 0, fontSize: 20 }}>Ticket Logged</h2>
                  </div>
                  <p style={{ color: "var(--text-secondary)", fontSize: 14 }}>
                    {ticket.message}
                  </p>
                  <div className="surface-panel" style={{ padding: 14, margin: "18px 0" }}>
                    <div className="eyebrow">Ticket Reference</div>
                    <div className="mono" style={{ fontSize: 13, marginTop: 4 }}>
                      {ticket.ticket_id}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => setTicket(null)}
                  >
                    Send Another Message
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 15 }}>
                  {error && (
                    <div className="surface-panel" style={{ padding: "10px 14px", fontSize: 13 }}>
                      {error}
                    </div>
                  )}
                  <div>
                    <label htmlFor="c-name" className="field-label">
                      Your Name
                    </label>
                    <input
                      id="c-name"
                      className="input"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Full name"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="c-email" className="field-label">
                      Email Address
                    </label>
                    <input
                      id="c-email"
                      type="email"
                      className="input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@domain.com"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="c-cat" className="field-label">
                      Category
                    </label>
                    <select
                      id="c-cat"
                      className="select"
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="technical">Transcription / AI Setup</option>
                      <option value="languages">Urdu-English &amp; Languages</option>
                      <option value="exports">Document Exports (PDF / DOCX / SRT)</option>
                      <option value="deployment">Cloudflare Pages &amp; Deployment</option>
                      <option value="general">General Feedback</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="c-subject" className="field-label">
                      Subject
                    </label>
                    <input
                      id="c-subject"
                      className="input"
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      placeholder="Brief summary of your question"
                      required
                    />
                  </div>
                  <div>
                    <label htmlFor="c-msg" className="field-label">
                      Message
                    </label>
                    <textarea
                      id="c-msg"
                      rows={5}
                      className="textarea"
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      placeholder="Include details such as audio format, language selected, or server status..."
                      required
                    />
                  </div>
                  <button type="submit" className="btn btn-primary" disabled={submitting}>
                    <Send size={15} />
                    {submitting ? "Sending..." : "Submit Support Ticket"}
                  </button>
                </form>
              )}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                  <MessageSquare size={18} />
                  <h3 style={{ margin: 0, fontSize: 17 }}>Quick Setup Checks</h3>
                </div>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: "0 0 12px" }}>
                  If transcription or summarization returns an engine error, open{" "}
                  <strong>Account Settings → System &amp; AI Diagnostics</strong>{" "}
                  inside your workspace to verify FFmpeg, faster-whisper, Ollama,
                  Gemini, or OpenAI connectivity live.
                </p>
              </div>

              <div className="surface-card" style={{ padding: 24 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                  <Mail size={18} />
                  <h3 style={{ margin: 0, fontSize: 17 }}>Project Documentation</h3>
                </div>
                <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: 0 }}>
                  Full installation commands, environment variables, Nginx reverse
                  proxy configs, and AWS EC2 deployment steps are included in the
                  project repository documentation.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  );
}
