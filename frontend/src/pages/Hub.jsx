/**
 * File: frontend/src/pages/Hub.jsx
 * Purpose: "What's on": live streams, upcoming streams with reminders and the
 *   video library.
 */

import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import "./Hub.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";
const FILTERS = [["all", "All"], ["movie", "Movies"], ["series", "Series"]];

const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);

const when = (date) =>
  date
    ? new Date(date).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "Soon";

function Poster({ item, live }) {
  return (
    <span className="hub-thumb">
      {item.thumbnailUrl && <img src={fullUrl(item.thumbnailUrl)} alt="" loading="lazy" />}
      {live && <em>Live · {item.viewerCount || 0}</em>}
    </span>
  );
}

export default function Hub() {
  const { isAuthReady, token } = useAppContext();
  const navigate = useNavigate();
  const [videos, setVideos] = useState([]);
  const [lives, setLives] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState("all");
  const [reminders, setReminders] = useState({});

  const headers = useMemo(() => (token ? { Authorization: `Bearer ${token}` } : {}), [token]);

  useEffect(() => {
    if (!isAuthReady) return undefined;
    const controller = new AbortController();
    const get = async (path) => {
      const res = await fetch(`${API_BASE}${path}`, { headers, signal: controller.signal });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      return res.json();
    };
    const load = async () => {
      setLoading(true);
      const [v, l] = await Promise.allSettled([get("/api/videos?limit=40"), get("/api/lives")]);
      if (controller.signal.aborted) return;
      setVideos(v.status === "fulfilled" ? v.value.videos || [] : []);
      setLives(l.status === "fulfilled" ? l.value.lives || [] : []);
      setError([v, l].some((r) => r.status === "rejected") ? "Some content could not be loaded." : "");
      setLoading(false);
    };
    load();
    return () => controller.abort();
  }, [isAuthReady, headers, reload]);

  const toggleReminder = async (id) => {
    if (!token) return navigate("/login");
    const on = reminders[id] === true;
    try {
      const res = await fetch(`${API_BASE}/api/lives/${id}/remind`, { method: on ? "DELETE" : "POST", headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Reminders are not available yet.");
      setReminders((r) => ({ ...r, [id]: !on }));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  };

  const liveNow = lives.filter((l) => l.status === "live");
  const upcoming = lives
    .filter((l) => l.status === "scheduled")
    .sort((a, b) => new Date(a.scheduledAt) - new Date(b.scheduledAt));
  const shown = videos.filter((v) => filter === "all" || v.type === filter);

  return (
    <main className="hub">
      <h1>What’s on</h1>
      {error && (
        <p className="hub-error" role="alert">
          {error} <button type="button" onClick={() => setReload((n) => n + 1)}>Reload</button>
        </p>
      )}
      {loading && <p className="hub-muted">Loading…</p>}

      {liveNow.length > 0 && (
        <section>
          <h2>Live now</h2>
          <div className="hub-grid">
            {liveNow.map((l) => (
              <Link key={l._id} to={`/live/${l._id}`} className="hub-card">
                <Poster item={l} live />
                <strong>{l.title}</strong>
                <small>{l.host?.username || "Streamer"}</small>
              </Link>
            ))}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        <section>
          <h2>Coming up</h2>
          <ul className="hub-schedule">
            {upcoming.map((l) => (
              <li key={l._id}>
                <time dateTime={l.scheduledAt}>{when(l.scheduledAt)}</time>
                <div>
                  <strong>{l.title}</strong>
                  <small>{l.host?.username || "Streamer"}</small>
                </div>
                <button type="button" className={reminders[l._id] ? "on" : ""} onClick={() => toggleReminder(l._id)}>
                  {reminders[l._id] ? "Reminder set" : "Remind me"}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!loading && (
        <section>
          <h2>Library</h2>
          <div className="hub-filters">
            {FILTERS.map(([key, label]) => (
              <button type="button" key={key} className={filter === key ? "on" : ""} onClick={() => setFilter(key)}>
                {label}
              </button>
            ))}
          </div>
          {shown.length === 0 && <p className="hub-muted">Nothing here yet.</p>}
          <div className="hub-grid">
            {shown.map((v) => (
              <Link key={v._id} to={`/video/${v._id}`} className="hub-card">
                <Poster item={v} />
                <strong>{v.title}</strong>
                <small>{(v.views || 0).toLocaleString()} views</small>
              </Link>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Hub.jsx ═══