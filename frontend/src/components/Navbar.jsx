import React, { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import { AudioWaveform, Menu, X, ArrowRight, LayoutDashboard } from "lucide-react";
import { useAuth } from "../context/AuthContext";

const PUBLIC_LINKS = [
  { to: "/", label: "Home" },
  { to: "/features", label: "Features" },
  { to: "/languages", label: "Languages" },
  { to: "/how-it-works", label: "How It Works" },
  { to: "/faq", label: "FAQ" },
  { to: "/contact", label: "Support" },
];

export default function Navbar() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  return (
    <header className="pub-header">
      <div className="container pub-header-inner">
        <Link to="/" className="brand-mark" aria-label="BayaanAI Home">
          <span className="brand-glyph">
            <AudioWaveform size={16} />
          </span>
          <span>
            BAYAAN<span className="muted">AI</span>
          </span>
        </Link>

        <nav className="pub-nav desktop-only" aria-label="Main navigation">
          {PUBLIC_LINKS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === "/"}
              className={({ isActive }) =>
                `pub-nav-link ${isActive ? "active" : ""}`
              }
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="desktop-only" style={{ gap: 10, alignItems: "center" }}>
          {user ? (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => navigate("/dashboard")}
            >
              <LayoutDashboard size={15} />
              Dashboard
            </button>
          ) : (
            <>
              <Link to="/login" className="btn btn-ghost btn-sm">
                Log in
              </Link>
              <Link to="/signup" className="btn btn-primary btn-sm">
                Get Started
                <ArrowRight size={14} />
              </Link>
            </>
          )}
        </div>

        <button
          type="button"
          className="btn btn-secondary btn-sm mobile-only"
          aria-label="Open menu"
          onClick={() => setOpen(true)}
        >
          <Menu size={18} />
        </button>
      </div>

      {open && (
        <div className="backdrop" onClick={() => setOpen(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 24,
              }}
            >
              <span className="brand-mark">
                BAYAAN<span className="muted">AI</span>
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Close menu"
                onClick={() => setOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              {PUBLIC_LINKS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === "/"}
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `sidebar-link ${isActive ? "active" : ""}`
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </div>
            <div
              style={{
                marginTop: "auto",
                paddingTop: 20,
                borderTop: "1px solid var(--border)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              {user ? (
                <Link
                  to="/dashboard"
                  onClick={() => setOpen(false)}
                  className="btn btn-primary"
                >
                  Open Dashboard
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    onClick={() => setOpen(false)}
                    className="btn btn-secondary"
                  >
                    Log in
                  </Link>
                  <Link
                    to="/signup"
                    onClick={() => setOpen(false)}
                    className="btn btn-primary"
                  >
                    Get Started
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
