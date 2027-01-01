/**
 * File: frontend/src/components/ReportButton.jsx
 * Purpose: "Report" for a video, live stream or profile.
 */

import { useState } from "react";
import { NARRA_API } from "../apiBase";
import "./ReportButton.css";

const REASONS = [
  ["sexual", "Sexual content"], ["violence", "Violence"], ["hate", "Hate speech"], ["harassment", "Harassment"],
  ["copyright", "Stolen or copyrighted work"], ["scam", "Scam or fraud"], ["minor_safety", "A child is at risk"], ["other", "Something else"],
];

export default function ReportButton({ token, type, id, className }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  if (!token) return null;

  const close = () => {
    setOpen(false);
    setMessage("");
    setReason("");
    setDetails("");
  };

  const send = async () => {
    setBusy(true);
    try {
      const res = await fetch(`${NARRA_API}/api/reports`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ targetType: type, targetId: id, reason, details }),
      });
      const data = await res.json().catch(() => ({}));
      setMessage(res.ok ? "Thank you. Our team will review it." : data.message || "Could not send the report.");
    } catch {
      setMessage("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>Report</button>
      {open && (
        <div className="rp" onClick={close}>
          <div role="dialog" aria-modal="true" aria-label="Report" onClick={(e) => e.stopPropagation()}>
            <h2>Report</h2>
            {message ? (
              <p role="status">{message}</p>
            ) : (
              <>
                <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
                  <option value="">Choose a reason</option>
                  {REASONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <textarea rows="3" maxLength={500} value={details} placeholder="Details (optional)" onChange={(e) => setDetails(e.target.value)} />
                <button type="button" className="rp-send" disabled={!reason || busy} onClick={send}>{busy ? "Sending…" : "Send report"}</button>
              </>
            )}
            <button type="button" onClick={close}>Close</button>
          </div>
        </div>
      )}
    </>
  );
}

// ═══ END OF FILE: frontend/src/components/ReportButton.jsx ═══
