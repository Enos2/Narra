/**
 * File: frontend/src/components/Navbar.jsx
 * Purpose: Top navigation: main links, guest mode, account menu, mobile drawer
 *   and unread badges.
 */

import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import { useMessages } from "../context/MessageContext";
import { useGuest } from "../context/GuestContext";
import logo from "../assets/narra-logo.png";
import "./Navbar.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

const avatarUrl = (path) => {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${API_BASE}${path.startsWith("/") ? path : `/uploads/${path}`}`;
};

const badge = (count) => (count > 0 ? <span className="nv-badge">{count > 99 ? "99+" : count}</span> : null);

function Avatar({ user, name }) {
  const [failed, setFailed] = useState(null);
  const src = avatarUrl(user.avatar);
  return (
    <span className="nv-avatar">
      {src && failed !== src ? (
        <img src={src} alt="" onError={() => setFailed(src)} />
      ) : (
        name.charAt(0).toUpperCase()
      )}
    </span>
  );
}

export default function Navbar() {
  const { user, logout } = useAppContext();
  const { totalUnread } = useMessages();
  const { isGuest, enableGuestMode, disableGuestMode } = useGuest();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const ref = useRef(null);

  const [open, setOpen] = useState(null); // "drawer" | "account" | null
  const [scrolled, setScrolled] = useState(false);
  const [notifications, setNotifications] = useState(0);

  const close = () => setOpen(null);
  const toggle = (name) => setOpen((current) => (current === name ? null : name));

  useEffect(() => {
    if (!user?.token) return undefined;
    const load = async () => {
      try {
        const res = await fetch(`${API_BASE}/api/notifications/unread-count`, {
          headers: { Authorization: `Bearer ${user.token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        setNotifications(data.count ?? data.unreadCount ?? 0);
      } catch (err) {
        console.error("Error fetching notification count:", err);
      }
    };
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [user, pathname]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 10);
    const onOutside = (e) => ref.current && !ref.current.contains(e.target) && setOpen(null);
    const onKey = (e) => e.key === "Escape" && setOpen(null);
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    document.body.style.overflow = open === "drawer" ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  const name = user?.username || user?.name || "User";
  const messages = user ? totalUnread || 0 : 0;
  const alerts = user ? notifications : 0;

  const mainLinks = [
    { to: "/", label: "Home" },
    ...(!user ? [{ to: "/home", label: "Browse" }] : []),
    { to: "/hub", label: "What’s on" },
    ...(user || isGuest
      ? [
          { to: "/upload", label: "Upload" },
          { to: "/live", label: "Live" },
          { to: "/dashboard", label: "Studio" },
        ]
      : []),
  ];

  const accountLinks = [
    ...(user?._id || user?.id ? [{ to: `/profile/${user._id || user.id}`, label: "My profile" }] : []),
    { to: "/account", label: "Account settings" },
    { to: "/wallet", label: "Wallet" },
    { to: "/messages", label: "Messages", count: messages },
    { to: "/notifications", label: "Notifications", count: alerts },
  ];

  const renderLinks = (links) =>
    links.map((l) => (
      <NavLink key={l.to} to={l.to} end className="nv-link" onClick={close}>
        {l.label}
        {badge(l.count)}
      </NavLink>
    ));

  const signOut = () => {
    logout();
    close();
    navigate("/");
  };

  const guestButton = (
    <button type="button" className="nv-btn" onClick={() => { (isGuest ? disableGuestMode : enableGuestMode)(); close(); }}>
      {isGuest ? "Exit guest" : "Guest mode"}
    </button>
  );

  return (
    <nav ref={ref} className={`nv ${scrolled || pathname !== "/" || open ? "nv-solid" : ""}`}>
      <Link to="/" className="nv-logo" onClick={close}>
        <img src={logo} alt="Narra home" />
      </Link>

      <div className="nv-main">{renderLinks(mainLinks)}</div>

      <div className="nv-right">
        {user ? (
          <div className="nv-account">
            <button type="button" className="nv-user" onClick={() => toggle("account")} aria-expanded={open === "account"}>
              <Avatar user={user} name={name} />
              <span className="nv-name">{name}</span>
              {badge(messages + alerts)}
            </button>
            {open === "account" && (
              <div className="nv-dropdown">
                <p className="nv-email">{user.email || name}</p>
                {renderLinks(accountLinks)}
                <button type="button" className="nv-link" onClick={signOut}>Sign out</button>
              </div>
            )}
          </div>
        ) : (
          <div className="nv-auth">
            {guestButton}
            <Link to="/login" className="nv-btn" onClick={close}>Log in</Link>
            <Link to="/register" className="nv-btn nv-btn-gold" onClick={close}>Join free</Link>
          </div>
        )}

        <button
          type="button"
          className="nv-burger"
          onClick={() => toggle("drawer")}
          aria-label="Toggle menu"
          aria-expanded={open === "drawer"}
        >
          {open === "drawer" ? "✕" : "☰"}
          {badge(messages + alerts)}
        </button>
      </div>

      {open === "drawer" && (
        <div className="nv-drawer">
          {renderLinks(mainLinks)}
          <hr />
          {user ? (
            <>
              {renderLinks(accountLinks)}
              <button type="button" className="nv-link" onClick={signOut}>Sign out</button>
            </>
          ) : (
            <>
              {renderLinks([{ to: "/login", label: "Log in" }, { to: "/register", label: "Join free" }])}
              {guestButton}
            </>
          )}
        </div>
      )}
    </nav>
  );
}

// ═══ END OF FILE: frontend/src/components/Navbar.jsx ═══