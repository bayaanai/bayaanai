import React, { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, AudioWaveform, Eye, EyeOff, Loader2 } from "lucide-react";
import Navbar from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export default function LoginPage() {
  const { login } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = location.state?.from || "/dashboard";

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    if (!email.trim() || !password) {
      setError("Please enter your email address and password.");
      return;
    }
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      notify("Welcome back to BayaanAI.", "success");
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setError(err.message || "Sign in failed.");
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
        <div className="surface-card" style={{ width: "100%", maxWidth: 440, padding: 32 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 22 }}>
            <span className="brand-glyph">
              <AudioWaveform size={16} />
            </span>
            <span className="eyebrow">Workspace Sign In</span>
          </div>

          <h1 style={{ fontSize: 28, margin: "0 0 8px" }}>Welcome back</h1>
          <p style={{ color: "var(--text-secondary)", fontSize: 14, margin: "0 0 24px" }}>
            Access your private lectures, meetings, transcripts, and AI summaries
            from any device.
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

          <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <label htmlFor="login-email" className="field-label">
                Email Address
              </label>
              <input
                id="login-email"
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
              <label htmlFor="login-password" className="field-label">
                Password
              </label>
              <div style={{ position: "relative" }}>
                <input
                  id="login-password"
                  type={showPass ? "text" : "password"}
                  className="input"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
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

            <button
              type="submit"
              className="btn btn-primary btn-lg"
              disabled={submitting}
              style={{ width: "100%", marginTop: 4 }}
            >
              {submitting ? (
                <>
                  <Loader2 size={16} className="spin" />
                  Signing in...
                </>
              ) : (
                <>
                  Sign In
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
            New to BayaanAI?{" "}
            <Link to="/signup" style={{ color: "#ffffff", fontWeight: 600 }}>
              Create an account
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
