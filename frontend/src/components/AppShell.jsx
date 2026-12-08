import React, { useState } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import {
  AudioWaveform,
  LayoutDashboard,
  Upload,
  Languages,
  FileText,
  Sparkles,
  History,
  Settings,
  LogOut,
  Menu,
  X,
  HelpCircle,
  Home,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";

const WORKSPACE_LINKS = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { to: "/upload", label: "Upload Studio", icon: Upload },
  { to: "/translate", label: "Text & Translation", icon: Languages },
  { to: "/editor", label: "Transcript Editor", icon: FileText },
  { to: "/summary", label: "AI Summary Studio", icon: Sparkles },
  { to: "/history", label: "Project History", icon: History },
  { to: "/settings", label: "Account Settings", icon: Settings },
];

export default function AppShell({ title, subtitle, actions, children }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  const renderSidebarContent = (onItemClick) => (
    <>
      <Link
        to="/"
        className="brand-mark"
        onClick={onItemClick}
        style={{ padding: "4px 6px" }}
      >
        <span className="brand-glyph">
          <AudioWaveform size={16} />
        </span>
        <span>
          BAYAAN<span className="muted">AI</span>
        </span>
      </Link>

      <div className="eyebrow" style={{ marginTop: 28, paddingLeft: 8 }}>
        Workspace
      </div>
      <nav className="sidebar-nav" style={{ marginTop: 10 }} aria-label="Workspace navigation">
        {WORKSPACE_LINKS.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onItemClick}
            className={({ isActive }) =>
              `sidebar-link ${isActive ? "active" : ""}`
            }
          >
            <Icon size={17} />
            <span>{label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="eyebrow" style={{ marginTop: 28, paddingLeft: 8 }}>
        Public &amp; Help
      </div>
      <div className="sidebar-nav" style={{ marginTop: 10 }}>
        <Link to="/" onClick={onItemClick} className="sidebar-link">
          <Home size={16} />
          <span>Public Home</span>
        </Link>
        <Link to="/faq" onClick={onItemClick} className="sidebar-link">
          <HelpCircle size={16} />
          <span>FAQ &amp; Support</span>
        </Link>
      </div>

      <div
        style={{
          marginTop: "auto",
          borderTop: "1px solid var(--border)",
          paddingTop: 16,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ padding: "0 6px" }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: "#fff" }}>
            {user?.full_name || "Workspace User"}
          </div>
          <div
            style={{
              fontSize: 12,
              color: "var(--text-secondary)",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {user?.email}
          </div>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={handleLogout}
          style={{ width: "100%", justifyContent: "flex-start" }}
        >
          <LogOut size={15} />
          Sign Out
        </button>
      </div>
    </>
  );

  return (
    <div className="app-shell">
      <aside className="app-sidebar">{renderSidebarContent(undefined)}</aside>

      <div className="app-main">
        <header className="app-topbar">
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm mobile-only"
              aria-label="Open workspace navigation"
              onClick={() => setDrawerOpen(true)}
            >
              <Menu size={17} />
            </button>
            <div style={{ minWidth: 0 }}>
              <div
                style={{
                  fontSize: 15,
                  fontWeight: 600,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {title}
              </div>
              {subtitle && (
                <div
                  style={{
                    fontSize: 12,
                    color: "var(--text-secondary)",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                >
                  {subtitle}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            {actions}
            <Link to="/upload" className="btn btn-primary btn-sm desktop-only">
              <Upload size={14} />
              New Recording
            </Link>
          </div>
        </header>

        <main className="app-content">{children}</main>
      </div>

      {drawerOpen && (
        <div className="backdrop" onClick={() => setDrawerOpen(false)}>
          <div className="drawer" onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 8 }}>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                aria-label="Close workspace navigation"
                onClick={() => setDrawerOpen(false)}
              >
                <X size={18} />
              </button>
            </div>
            {renderSidebarContent(() => setDrawerOpen(false))}
          </div>
        </div>
      )}
    </div>
  );
}
