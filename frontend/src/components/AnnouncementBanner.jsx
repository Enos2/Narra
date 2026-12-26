/**
 * File: frontend/src/components/AnnouncementBanner.jsx
 * Purpose: Show the newest site announcement until the visitor dismisses it.
 *   The message is rendered as plain text.
 */

import { useEffect, useState } from "react";
import "./AnnouncementBanner.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const KEY = "narra_dismissed_announcement";

const readDismissed = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

export default function AnnouncementBanner() {
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    let active = true;
    const load = () =>
      fetch(`${API_BASE}/api/notifications/announcements`)
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const latest = data?.announcements?.[0];
          if (active) setNotice(latest && latest._id !== readDismissed() ? latest : null);
        })
        .catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  if (!notice) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(KEY, notice._id);
    } catch {
      /* storage blocked: it simply shows again next visit */
    }
    setNotice(null);
  };

  return (
    <div className={`an ${notice.level === "warning" ? "an-warning" : ""}`} role="status">
      <span>{notice.message}</span>
      <button type="button" onClick={dismiss} aria-label="Dismiss announcement">✕</button>
    </div>
  );
}

// ═══ END OF FILE: frontend/src/components/AnnouncementBanner.jsx ═══