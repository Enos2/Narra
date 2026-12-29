/**
 * File: frontend/src/pages/LiveStream.jsx
 * Purpose: Create a live stream. Video starts from OBS; the stream page shows
 *   the server address and key.
 */

import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import LiveQualificationStatus from "../components/LiveQualificationStatus";
import { NARRA_API } from "../apiBase";
import "./LiveStream.css";

const GENRES = ["Drama", "Music", "Concert", "Comedy", "Action", "Gaming", "Documentary", "Education"];
const RATINGS = ["G", "PG", "13+", "16+", "18+"];

export default function LiveStream() {
  const { user, token, isAuthReady, canGoLive } = useAppContext();
  const navigate = useNavigate();
  const [form, setForm] = useState({ title: "", description: "", ageRating: "", tags: [], scheduledAt: "" });
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  if (!isAuthReady) return <main className="gl">Loading…</main>;
  if (!user) return <main className="gl"><div className="gl-inner"><h1>Go live</h1><Link to="/login">Sign in to start a stream</Link></div></main>;

  if (!canGoLive && !approved) {
    return (
      <main className="gl">
        <div className="gl-inner">
          <h1>Go live</h1>
          <p className="gl-muted">Live streaming opens after 3 approved videos, 500 views and 30 days, or when an admin approves you.</p>
          <LiveQualificationStatus token={token} onQualified={() => setApproved(true)} />
        </div>
      </main>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (!form.title.trim() || !form.ageRating) return setError("Add a title and an age rating.");
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`${NARRA_API}/api/lives`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ ...form, scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not create the stream.");
      navigate(`/live/${data.live._id}`);
    } catch (err) {
      setError(err.message === "Failed to fetch" ? "Cannot reach the server." : err.message);
      setBusy(false);
    }
  };

  return (
    <main className="gl">
      <form className="gl-inner" onSubmit={submit}>
        <p className="gl-kicker">Live on Narra</p>
        <h1>Go live<span>.</span></h1>
        <p className="gl-muted">Create the stream, then connect OBS from the next page.</p>
        {error && <p className="gl-error" role="alert">{error}</p>}

        <label>Title<input value={form.title} maxLength={200} onChange={(e) => set("title", e.target.value)} /></label>
        <label>Description<textarea rows="4" value={form.description} maxLength={5000} onChange={(e) => set("description", e.target.value)} /></label>

        <div className="gl-chips">
          {GENRES.map((g) => (
            <button type="button" key={g} aria-pressed={form.tags.includes(g)} className={form.tags.includes(g) ? "on" : ""}
              onClick={() => set("tags", form.tags.includes(g) ? form.tags.filter((x) => x !== g) : [...form.tags, g])}>
              {g}
            </button>
          ))}
        </div>

        <label>
          Age rating
          <select value={form.ageRating} onChange={(e) => set("ageRating", e.target.value)}>
            <option value="">Select</option>
            {RATINGS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
        <label>Schedule for later (optional)<input type="datetime-local" value={form.scheduledAt} onChange={(e) => set("scheduledAt", e.target.value)} /></label>

        <button type="submit" className="gl-go" disabled={busy}>{busy ? "Creating…" : "Create stream"}</button>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/LiveStream.jsx ═══
