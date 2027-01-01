/**
 * File: scripts/fix-reports.mjs
 * Purpose: Lets users report videos, live streams and profiles, and gives
 *   senior admins a review list under Insights → Reports. Run from the project
 *   root: node scripts/fix-reports.mjs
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

pending.set("backend/models/Report.js", `/**
 * File: backend/models/Report.js
 * Purpose: A user's complaint about a video, live stream or profile.
 */

'use strict';

const mongoose = require('mongoose');

const ReportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['video', 'live', 'user'], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    label: { type: String, default: '' },
    reason: { type: String, required: true },
    details: { type: String, default: '', maxlength: 500 },
    status: { type: String, enum: ['open', 'actioned', 'dismissed'], default: 'open', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One open report per person per item, so one user cannot flood the queue.
ReportSchema.index(
  { reporter: 1, targetType: 1, targetId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } }
);

module.exports = mongoose.model('Report', ReportSchema);

// ═══ END OF FILE: backend/models/Report.js ═══
`);

pending.set("backend/routes/reportRoutes.js", `/**
 * File: backend/routes/reportRoutes.js
 * Purpose: Send and review reports (mounted at /api/reports). Reporter names
 *   are shown to senior admins only, never to the person reported.
 */

'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const Report = require('../models/Report');
const Video = require('../models/Video');
const Live = require('../models/Live');
const User = require('../models/User');
const { protect } = require('../middleware/authMiddleware');

const SENIOR = ['superadmin', 'platformadmin'];
const REASONS = ['sexual', 'violence', 'hate', 'harassment', 'copyright', 'scam', 'minor_safety', 'other'];
const ID_RE = /^[a-f\\d]{24}$/i;
const TARGETS = {
  video: { model: Video, owner: 'creator', name: 'title' },
  live: { model: Live, owner: 'host', name: 'title' },
  user: { model: User, owner: '_id', name: 'username' },
};

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    if (err.code === 11000) return fail(res, 409, 'You have already reported this. We will review it.');
    console.error('[Report]', err.message);
    return fail(res, 500, 'Could not process the report');
  }
};

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => \`u:\${req.user._id}\`,
  handler: (_req, res) => fail(res, 429, 'You have sent many reports. Please try again later.'),
});

router.use(protect);

router.post('/', limiter, handle(async (req, res) => {
  const { targetType, targetId, reason, details } = req.body || {};
  const target = TARGETS[targetType];
  if (!Object.hasOwn(TARGETS, targetType) || typeof targetId !== 'string' || !ID_RE.test(targetId)) return fail(res, 400, 'Nothing to report');
  if (!REASONS.includes(reason)) return fail(res, 400, 'Choose a reason');

  const item = await target.model.findById(targetId).select(\`\${target.owner} \${target.name}\`).lean();
  if (!item) return fail(res, 404, 'Not found');
  if (String(item[target.owner]) === String(req.user._id)) return fail(res, 400, 'You cannot report yourself');

  await Report.create({
    reporter: req.user._id,
    targetType,
    targetId,
    label: String(item[target.name] || '').slice(0, 120),
    reason,
    details: typeof details === 'string' ? details.trim().slice(0, 500) : '',
  });
  return res.status(201).json({ success: true });
}));

const seniorOnly = (req, res, next) => (SENIOR.includes(req.user.role) ? next() : fail(res, 403, 'Senior admin access required'));

router.get('/', seniorOnly, handle(async (_req, res) => {
  const reports = await Report.find({ status: 'open' })
    .populate('reporter', 'username')
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();
  // Child-safety reports always come first.
  reports.sort((a, b) => (b.reason === 'minor_safety') - (a.reason === 'minor_safety'));
  return res.json({ success: true, reports });
}));

router.put('/:id', seniorOnly, handle(async (req, res) => {
  const { status } = req.body || {};
  if (!ID_RE.test(req.params.id) || !['actioned', 'dismissed'].includes(status)) return fail(res, 400, 'Invalid request');
  const report = await Report.findOneAndUpdate(
    { _id: req.params.id, status: 'open' },
    { $set: { status, reviewedBy: req.user._id, reviewedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!report) return fail(res, 409, 'This report was already reviewed');
  return res.json({ success: true });
}));

module.exports = router;

// ═══ END OF FILE: backend/routes/reportRoutes.js ═══
`);
change("backend/server.js", "app.use('/api/uploads', uploadRoutes);",
  "app.use('/api/uploads', uploadRoutes);\napp.use('/api/reports', require('./routes/reportRoutes'));", "routes/reportRoutes");

pending.set("frontend/src/components/ReportButton.jsx", `/**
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
      const res = await fetch(\`\${NARRA_API}/api/reports\`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: \`Bearer \${token}\` },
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
`);
pending.set("frontend/src/components/ReportButton.css", `/**
 * File: frontend/src/components/ReportButton.css
 * Purpose: Report window styles.
 */

.rp { position: fixed; inset: 0; z-index: 1300; display: grid; place-items: center; padding: 1rem; background: rgba(0, 0, 0, 0.75); }
.rp > div { display: flex; flex-direction: column; gap: 0.7rem; width: min(100%, 360px); padding: 1.4rem; border-radius: 3px; background: #191918; color: #f3f0e9; }
.rp h2 { margin: 0; font-size: 1.2rem; }
.rp select, .rp textarea, .rp button { box-sizing: border-box; width: 100%; padding: 0.7rem; border: 1px solid rgba(243, 240, 233, 0.18); border-radius: 3px; background: #111110; color: #f3f0e9; font: inherit; }
.rp button { cursor: pointer; }
.rp .rp-send { border-color: #ff5a1f; background: #ff5a1f; color: #111110; font-weight: 700; }
.rp button:disabled { opacity: 0.5; cursor: not-allowed; }

/* ═══ END OF FILE: frontend/src/components/ReportButton.css ═══ */
`);

const addImport = (file) => {
  const text = read(file);
  if (!text.includes("import ReportButton")) pending.set(file, text.replace(/^import /m, 'import ReportButton from "../components/ReportButton";\nimport '));
};
const VIDEO = "frontend/src/pages/VideoDetails.jsx";
const LIVE = "frontend/src/pages/LiveWatch.jsx";
const PROFILE = "frontend/src/pages/Profile.jsx";
const share = '<button type="button" onClick={share}>Share</button>';
change(VIDEO, share, `${share}\n          {creatorId !== userId && <ReportButton token={token} type="video" id={id} />}`, 'type="video"');
const detach = '<button type="button" onClick={() => setMode("detached")}>Detach chat</button>';
change(LIVE, detach, `${detach}\n              {!isHost && <ReportButton token={token} type="live" id={id} />}`, 'type="live"');
change(PROFILE, /\n        <\/header>\n/, `\n          {!isOwn && <ReportButton token={token} type="user" id={id} className="pf-btn" />}\n        </header>\n`, 'type="user"');
[VIDEO, LIVE, PROFILE].forEach(addImport);

const ADMIN = "frontend/src/pages/Admin/AdminInsights.jsx";
change(ADMIN, 'const TABS = ["Revenue",', 'const TABS = ["Reports", "Revenue",', '"Reports", "Revenue"');
change(ADMIN, "const PATHS = {\n", 'const PATHS = {\n  Reports: "/api/reports",\n', 'Reports: "/api/reports"');
change(ADMIN, '      {body && tab === "Announcements" && (',
  `      {body && tab === "Reports" && (
        <>
          {body.reports.length === 0 && <p>No open reports.</p>}
          {body.reports.map((r) => (
            <div className="ai-card" key={r._id}>
              <strong>{r.reason === "minor_safety" ? "URGENT: child safety. " : ""}{r.label || "Untitled"}</strong>
              <small>{r.targetType} · {r.reason} · from {r.reporter?.username || "deleted user"}</small>
              {r.details && <p>{r.details}</p>}
              <div className="ai-row">
                <Link to={r.targetType === "video" ? \`/admin/video-moderation/\${r.targetId}\` : r.targetType === "user" ? \`/admin/users/\${r.targetId}\` : \`/live/\${r.targetId}\`}>Open</Link>
                <button type="button" onClick={() => act(() => call(\`/api/reports/\${r._id}\`, "PUT", { status: "actioned" }))}>Action taken</button>
                <button type="button" onClick={() => act(() => call(\`/api/reports/\${r._id}\`, "PUT", { status: "dismissed" }))}>Dismiss</button>
              </div>
            </div>
          ))}
        </>
      )}

      {body && tab === "Announcements" && (`, 'tab === "Reports"');
change(ADMIN, 'useState("Revenue")', 'useState("Reports")', 'useState("Reports")');

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log("Reporting added. Restart the backend and the frontend.");

// ═══ END OF FILE: scripts/fix-reports.mjs ═══