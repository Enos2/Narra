/**
 * File: scripts/fix-golive.mjs
 * Purpose: Makes going live work and rebuilds the Go Live page. Run from the
 *   project root: node scripts/fix-golive.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, () => replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved. Send me this message.`);
  pending.set(file, next);
};

const CONTROLLER = "backend/controllers/liveController.js";
const SERVER = "backend/streaming-server.js";
const ADMINS = "['superadmin', 'platformadmin', 'supportadmin']";

/* 1. Admins may go live (the app showed them the form, then refused). */
change(CONTROLLER, "  // Manual admin approval always wins\n",
  `  if (${ADMINS}.includes(user.role)) {
    return { qualified: true, reason: 'admin' };
  }

  // Manual admin approval always wins\n`, "reason: 'admin' }");
change(CONTROLLER, ".select('isBanned isDeactivated canGoLive restrictions')", ".select('role isBanned isDeactivated canGoLive restrictions')", ".select('role isBanned");
change(CONTROLLER, "!host.isDeactivated && host.canGoLive && host.restrictions?.goLive !== true",
  `!host.isDeactivated && (host.canGoLive || ${ADMINS}.includes(host.role)) && host.restrictions?.goLive !== true`,
  "host.canGoLive || [");
change(SERVER, ".select('isBanned isDeactivated canGoLive restrictions')", ".select('role isBanned isDeactivated canGoLive restrictions')", ".select('role isBanned");
change(SERVER, "host.isDeactivated || !host.canGoLive || host.restrictions?.goLive === true",
  `host.isDeactivated || !(host.canGoLive || ${ADMINS}.includes(host.role)) || host.restrictions?.goLive === true`,
  "!(host.canGoLive ||");

/* 2. A stream is "live" only once video arrives, so empty streams stay off the feed. */
change(CONTROLLER, "status: input.scheduledAt ? 'scheduled' : 'live',", "status: 'scheduled', // becomes 'live' when OBS connects", "becomes 'live' when OBS connects");
change(CONTROLLER, /status: \{ \$in: \['live', 'scheduled'\] \},/,
  "status: { $in: ['live', 'scheduled'] },\n      $nor: [{ status: 'scheduled', scheduledAt: null }], // not broadcasting yet",
  "not broadcasting yet");

/* 3. The watch page: no button that marks an empty stream live. */
change("frontend/src/pages/LiveWatch.jsx",
  '<button type="button" className="lw-gold" onClick={() => hostAction("start")}>Go live</button>',
  '<span className="lw-muted">Press “Start Streaming” in OBS to go live.</span>',
  "in OBS to go live");

/* 4. New Go Live page. */
pending.set("frontend/src/pages/LiveStream.jsx", `/**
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
      const res = await fetch(\`\${NARRA_API}/api/lives\`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: \`Bearer \${token}\` },
        body: JSON.stringify({ ...form, scheduledAt: form.scheduledAt ? new Date(form.scheduledAt).toISOString() : null }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not create the stream.");
      navigate(\`/live/\${data.live._id}\`);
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
`);
pending.set("frontend/src/pages/LiveStream.css", `/**
 * File: frontend/src/pages/LiveStream.css
 * Purpose: Go Live page, in the approved Narra style.
 */

.gl { min-height: 100vh; padding: 96px 1.2rem 4rem; background: var(--theme-bg, #111110); color: #f3f0e9; }
.gl-inner { display: flex; flex-direction: column; gap: 1rem; max-width: 640px; margin: 0 auto; }
.gl-kicker { margin: 0; color: #ff5a1f; font-size: 0.72rem; font-weight: 700; letter-spacing: 0.2em; text-transform: uppercase; }
.gl h1 { margin: 0; font-size: clamp(2.6rem, 8vw, 4.5rem); letter-spacing: -0.04em; }
.gl h1 span { color: #ff5a1f; }
.gl-muted { margin: 0; color: #a5a19a; line-height: 1.6; }
.gl a { color: #ff5a1f; }
.gl label { display: flex; flex-direction: column; gap: 0.4rem; color: #a5a19a; font-size: 0.85rem; }
.gl input, .gl textarea, .gl select { box-sizing: border-box; width: 100%; padding: 0.85rem 1rem; border: 1px solid rgba(243, 240, 233, 0.16); background: #191918; color: #f3f0e9; color-scheme: dark; font: inherit; }
.gl-chips { display: flex; flex-wrap: wrap; gap: 0.5rem; }
.gl button { padding: 0.6rem 1.1rem; border: 1px solid rgba(243, 240, 233, 0.16); background: #191918; color: #f3f0e9; font: inherit; cursor: pointer; }
.gl button.on, .gl button.gl-go { border-color: #ff5a1f; background: #ff5a1f; color: #111110; font-weight: 700; }
.gl button.gl-go { padding: 1rem; }
.gl button:disabled { opacity: 0.6; cursor: wait; }
.gl-error { margin: 0; padding: 0.8rem 1rem; background: rgba(214, 31, 44, 0.2); }

/* ═══ END OF FILE: frontend/src/pages/LiveStream.css ═══ */
`);

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log("Go live fixed. Restart the backend and the frontend.");

// ═══ END OF FILE: scripts/fix-golive.mjs ═══