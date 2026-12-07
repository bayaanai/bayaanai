import React, { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, AudioWaveform, Eye, EyeOff, Loader2 } from "lucide-react";
import Navbar from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function SignupPage() {
  const { signup } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (fullName.trim().length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }
    if (password.length < 8) {
      setError("Password must be at least 8 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      await signup(fullName.trim(), email.trim(), password);
      notify("Workspace created. Welcome to BayaanAI!", "success");
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err.message || "Could not create account.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", display: "flex", flexDirection: "column" }}>
      <Navbar />
      <main
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "40px 16px",
        }}
      >
        <div className="surface-card" style={{ width: "100%", maxWidth: 460, padding: 32 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22 }}>
            <span className="brand-glyph">
              <AudioWaveform size={16} />
            </span>
            <span className="eyebrow">Create Workspace</span>
          </div>

          <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Get started with BayaanAI</h1>
          <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: "0 0 24px" }}>
            Set up your private account to transcribe Urdu-English lectures,
            edit transcripts, and export summaries.
          </p>

          {error && (
            <div
              role="alert"
              className="surface-panel"
              style={{
                padding: "11px 14px",
                marginBottom: 18,
                borderColor: "#777",
                fontSize: 13,
              }}
            >
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 15 }}>
            <div>
              <label htmlFor="signup-name" className="field-label">
                Full Name
              </label>
              <input
                id="signup-name"
                type="text"
                className="input"
                placeholder="e.g. Ayesha Khan"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                autoComplete="name"
                required
              />
            </div>

            <div>
              <label htmlFor="signup-email" className="field-label">
                Email Address
              </label>
              <input
                id="signup-email"
                type="email"
                className="input"
                placeholder="name@university.edu"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="email"
                required
              />
            </div>

            <div>
              <label htmlFor="signup-password" className="field-label">
                Password (min 8 characters)
              </label>
              <div style={{ position: "relative" }}>
                <input
                  id="signup-password"
                  type={showPass ? "text" : "password"}
                  className="input"
                  placeholder="Create a strong password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="new-password"
                  style={{ paddingRight: 42 }}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? "Hide password" : "Show password"}
                  style={{
                    position: "absolute",
                    right: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "transparent",
                    border: 0,
                    color: "var(--text-secondary)",
                    padding: 4,
                  }}
                >
                  {showPass ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label htmlFor="signup-confirm" className="field-label">
                Confirm Password
              </label>
              <input
                id="signup-confirm"
                type={showPass ? "text" : "password"}
                className="input"
                placeholder="Re-enter password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              disabled={submitting}
              style={{ width: "100%", marginTop: 4 }}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} />
                  Creating account...
                </>
              ) : (
                <>
                  Create Account
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>

          <div
            style={{
              marginTop: 22,
              paddingTop: 18,
              borderTop: "1px solid var(--border)",
              fontSize: 13.5,
              color: "var(--text-secondary)",
              textAlign: "center",
            }}
          >
            Already have an account?{" "}
            <Link to="/login" style={{ color: "#ffffff", fontWeight: 600 }}>
              Sign in
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
