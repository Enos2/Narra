/**
 * File: frontend/src/components/Navbar.jsx
 * Project: Narra
 * STATUS: Brand refresh — navigation and emblem
 * PURPOSE: Provide a compact, responsive navigation with Narra's new
 * storytelling-inspired emblem and wordmark.
 * DETAILED EXPLANATION:
 * Existing route links, guest mode, account menu, notification counts,
 * message counts and authentication actions are retained.
 */

import { NARRA_API } from "../apiBase";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import { useMessages } from "../context/MessageContext";
import { useGuest } from "../context/GuestContext";
import ModeSwitch from "./ModeSwitch";
import "./Navbar.css";

const API_BASE = NARRA_API;

const avatarUrl = (path) => {
  if (!path) return null;
  if (path.startsWith("http")) return path;
  return `${API_BASE}${path.startsWith("/") ? path : `/uploads/${path}`}`;
};

const badge = (count) => (count > 0 ? <span className="nv-badge">{count > 99 ? "99+" : count}</span> : null);

function BrandMark() {
  return (
    <svg className="nv-emblem" viewBox="0 0 44 44" role="img" aria-label="Narra">
      <path d="M22 4.5C12.34 4.5 4.5 12.34 4.5 22S12.34 39.5 22 39.5" />
      <path d="M22 4.5c9.66 0 17.5 7.84 17.5 17.5S31.66 39.5 22 39.5" />
      <path d="M17 14.5v15l13-7.5-13-7.5Z" />
      <path d="M9 12.5 13 9M35 31.5 31 35" />
    </svg>
  );
}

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

  const [open, setOpen] = useState(null);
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
    { to: "/hub", label: "What's on" },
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
    ...(["superadmin", "platformadmin", "supportadmin"].includes(user?.role) ? [{ to: "/admin/dashboard", label: "Admin panel" }] : []),
    { to: "/account", label: "Account settings" },
    { to: "/wallet", label: "Wallet" },
    { to: "/messages", label: "Messages", count: messages },
    { to: "/notifications", label: "Notifications", count: alerts },
  ];

  const renderLinks = (links) =>
    links.map((item) => (
      <NavLink key={item.to} to={item.to} end className="nv-link" onClick={close}>
        {item.label}
        {badge(item.count)}
      </NavLink>
    ));

  const signOut = () => {
    logout();
    close();
    navigate("/");
  };

  const guestButton = (
    <button
      type="button"
      className="nv-btn"
      onClick={() => {
        (isGuest ? disableGuestMode : enableGuestMode)();
        close();
      }}
    >
      {isGuest ? "Exit guest" : "Guest mode"}
    </button>
  );

  return (
    <nav ref={ref} className={`nv ${scrolled || pathname !== "/" || open ? "nv-solid" : ""}`}>
      <Link to="/" className="nv-logo" onClick={close} aria-label="Narra home">
        <BrandMark />
        <span className="nv-wordmark">narra<span>.</span></span>
      </Link>

      <div className="nv-main">{renderLinks(mainLinks)}</div>

      <div className="nv-right">
        <ModeSwitch />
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
            <Link to="/register" className="nv-btn nv-btn-orange" onClick={close}>Join free <span>↗</span></Link>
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

// End of file
