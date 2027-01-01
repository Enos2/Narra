/**
 * File: frontend/src/pages/Admin/AdminInsights.jsx
 * Purpose: Admin screen for revenue, risk flags, video appeals and site
 *   announcements. The server enforces who may see each part.
 */

import { NARRA_API } from "../../apiBase";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../../context/AppContext";
import "./AdminInsights.css";

const API_BASE = NARRA_API;
const TABS = ["Reports", "Revenue", "Risk", "Appeals", "Announcements"];
const PATHS = {
  Reports: "/api/reports",
  Revenue: "/api/payments/admin/revenue",
  Risk: "/api/payments/admin/risk",
  Appeals: "/api/notifications/appeals/pending",
  Announcements: "/api/notifications/announcements",
};

export default function AdminInsights() {
  const { token } = useAppContext();
  const [tab, setTab] = useState("Reports");
  const [data, setData] = useState(null); // { tab, body }
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [form, setForm] = useState({ message: "", level: "info", hours: 24 });

  const call = useCallback(async (path, method = "GET", body) => {
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.message || "Request failed. You may not have permission.");
    return json;
  }, [token]);

  useEffect(() => {
    let active = true;
    call(PATHS[tab])
      .then((body) => {
        if (!active) return;
        setData({ tab, body });
        setError("");
      })
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [tab, version, call]);

  const act = async (work) => {
    try {
      await work();
      setError("");
      setVersion((v) => v + 1);
    } catch (err) {
      setError(err.message);
    }
  };

  const review = (id, decision) => {
    const response = window.prompt(`Message to the creator (${decision}):`);
    if (response !== null) act(() => call(`/api/notifications/appeals/${id}`, "PUT", { decision, response }));
  };

  const publish = (e) => {
    e.preventDefault();
    act(async () => {
      await call("/api/notifications/announcements", "POST", { ...form, hours: Number(form.hours) });
      setForm((f) => ({ ...f, message: "" }));
    });
  };

  const body = data?.tab === tab ? data.body : null;

  return (
    <div className="ai">
      <h1>Insights</h1>
      <div className="ai-row">
        {TABS.map((t) => (
          <button type="button" key={t} className={t === tab ? "ai-on" : ""} onClick={() => { setTab(t); setError(""); }}>{t}</button>
        ))}
      </div>
      {error && <p className="ai-error" role="alert">{error}</p>}
      {!body && !error && <p>Loading…</p>}

      {body && tab === "Revenue" && (
        <>
          <div className="ai-row">
            <div className="ai-card"><small>Fees, last {body.days} days</small><strong>{body.currency} {body.feeTotal}</strong></div>
            <div className="ai-card"><small>Owed to users</small><strong>{body.currency} {body.owedToUsers}</strong></div>
          </div>
          <table>
            <thead><tr><th>Date</th><th>Source</th><th>Fees</th></tr></thead>
            <tbody>{body.daily.map((d) => <tr key={`${d.date}-${d.source}`}><td>{d.date}</td><td>{d.source}</td><td>{d.total}</td></tr>)}</tbody>
          </table>
          <h2>Withdrawals</h2>
          <ul>{body.withdrawals.map((w) => <li key={w.status}>{w.status}: {w.count}, {body.currency} {w.total}</li>)}</ul>
        </>
      )}

      {body && tab === "Risk" && (
        <>
          <p>A flag means look closer. It does not prove fraud.</p>
          {body.flagged.length === 0 && <p>Nothing flagged.</p>}
          <ul>
            {body.flagged.map((f) => (
              <li key={f.creator.id}>
                <Link to={`/admin/users/${f.creator.id}`}>{f.creator.username}</Link>: {body.currency} {f.volume}.{" "}
                {f.signals.includes("shared_phone") && <strong>Shares a phone number with a payer. </strong>}
                Top payer gave {f.topPayer.share}%.
              </li>
            ))}
          </ul>
        </>
      )}

      {body && tab === "Appeals" && (
        <>
          {body.appeals.length === 0 && <p>No open appeals.</p>}
          {body.appeals.map((a) => (
            <div className="ai-card" key={a._id}>
              <strong>{a.video?.title || "Removed video"}</strong>
              <small>{a.creator?.username} · {a.videoStatus}</small>
              <p>{a.reason}</p>
              <div className="ai-row">
                {a.video && <Link to={`/admin/video-moderation/${a.video._id}`}>Open video</Link>}
                <button type="button" onClick={() => review(a._id, "accepted")}>Accept</button>
                <button type="button" onClick={() => review(a._id, "rejected")}>Reject</button>
              </div>
            </div>
          ))}
          <p>Accepting does not restore the video. Restore it from moderation.</p>
        </>
      )}

      {body && tab === "Reports" && (
        <>
          {body.reports.length === 0 && <p>No open reports.</p>}
          {body.reports.map((r) => (
            <div className="ai-card" key={r._id}>
              <strong>{r.reason === "minor_safety" ? "URGENT: child safety. " : ""}{r.label || "Untitled"}</strong>
              <small>{r.targetType} · {r.reason} · from {r.reporter?.username || "deleted user"}</small>
              {r.details && <p>{r.details}</p>}
              <div className="ai-row">
                <Link to={r.targetType === "video" ? `/admin/video-moderation/${r.targetId}` : r.targetType === "user" ? `/admin/users/${r.targetId}` : `/live/${r.targetId}`}>Open</Link>
                <button type="button" onClick={() => act(() => call(`/api/reports/${r._id}`, "PUT", { status: "actioned" }))}>Action taken</button>
                <button type="button" onClick={() => act(() => call(`/api/reports/${r._id}`, "PUT", { status: "dismissed" }))}>Dismiss</button>
              </div>
            </div>
          ))}
        </>
      )}

      {body && tab === "Announcements" && (
        <>
          <form className="ai-row" onSubmit={publish}>
            <input value={form.message} maxLength={300} required placeholder="Message to all users" onChange={(e) => setForm({ ...form, message: e.target.value })} />
            <select value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
            </select>
            <input type="number" min="1" max="720" value={form.hours} aria-label="Hours to show" onChange={(e) => setForm({ ...form, hours: e.target.value })} />
            <button type="submit">Publish</button>
          </form>
          <ul>
            {body.announcements.map((a) => (
              <li key={a._id}>
                {a.message} <button type="button" onClick={() => act(() => call(`/api/notifications/announcements/${a._id}`, "DELETE"))}>Remove</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

// ═══ END OF FILE: frontend/src/pages/Admin/AdminInsights.jsx ═══
