/**
 * File: frontend/src/pages/Notifications.jsx
 * Purpose: Notification list with filters, mark as read and delete.
 */

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import "./Notifications.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const TABS = ["All", "Unread", "Messages", "Wallet"];

// Only follow links that stay inside the app.
const internalPath = (url) =>
  typeof url === "string" && url.startsWith("/") && !url.startsWith("//") && !url.includes("\\") ? url : null;

const ago = (date) => {
  const minutes = Math.floor((Date.now() - new Date(date)) / 60000);
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h ago`;
  return new Date(date).toLocaleDateString();
};

export default function Notifications() {
  const { token } = useAppContext();
  const [items, setItems] = useState([]);
  const [tab, setTab] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const call = async (path, method = "GET") => {
    const res = await fetch(`${API_BASE}/api/notifications${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error("Something went wrong. Please try again.");
    return res.json();
  };

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    fetch(`${API_BASE}/api/notifications?limit=100`, { headers: { Authorization: `Bearer ${token}` } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("Could not load notifications."))))
      .then((data) => active && setItems(data.notifications || []))
      .catch((err) => active && setError(err.message))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [token]);

  const run = async (request, update) => {
    try {
      await request();
      setItems(update);
      setError("");
    } catch (err) {
      setError(err.message);
    }
  };

  const read = (n) =>
    !n.read &&
    run(
      () => call(`/${n._id}/read`, "PUT"),
      (list) => list.map((i) => (i._id === n._id ? { ...i, read: true } : i))
    );
  const readAll = () =>
    run(
      () => call("/read/all", "PUT"),
      (list) => list.map((i) => ({ ...i, read: true }))
    );
  const remove = (id) =>
    run(
      () => call(`/${id}`, "DELETE"),
      (list) => list.filter((i) => i._id !== id)
    );

  const unread = items.filter((n) => !n.read).length;
  const shown = items.filter(
    (n) =>
      tab === "All" ||
      (tab === "Unread" && !n.read) ||
      (tab === "Messages" && n.type === "message") ||
      (tab === "Wallet" && n.type === "wallet")
  );

  return (
    <main className="nt">
      <div className="nt-inner">
        <header>
          <h1>Notifications</h1>
          {unread > 0 && <button type="button" onClick={readAll}>Mark all as read ({unread})</button>}
        </header>
        <div className="nt-tabs">
          {TABS.map((t) => (
            <button type="button" key={t} className={t === tab ? "on" : ""} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>
        {error && <p className="nt-error" role="alert">{error}</p>}
        {loading && <p className="nt-muted">Loading…</p>}
        {!loading && shown.length === 0 && <p className="nt-muted">You’re all caught up.</p>}
        <ul>
          {shown.map((n) => {
            const link = internalPath(n.link?.url) || (n.type === "message" ? "/messages" : null);
            const sender = n.triggeredBy;
            return (
              <li key={n._id} className={n.read ? "" : "unread"}>
                <div>
                  {n.title && <strong>{n.title}</strong>}
                  <p>{n.message || n.description}</p>
                  <small>
                    {ago(n.createdAt)}
                    {sender && <> · <Link to={`/profile/${sender._id}`}>{sender.username || sender.firstName}</Link></>}
                  </small>
                </div>
                <div className="nt-actions">
                  {link && <Link to={link} onClick={() => read(n)}>{n.link?.text || "Open"}</Link>}
                  {!n.read && <button type="button" onClick={() => read(n)}>Mark read</button>}
                  <button type="button" onClick={() => remove(n._id)} aria-label="Delete notification">✕</button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Notifications.jsx ═══