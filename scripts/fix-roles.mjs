/**
 * File: scripts/fix-roles.mjs
 * Purpose: Run from the project root: node scripts/fix-roles.mjs
 *   1. Restores each admin role's own look (gold / blue / green).
 *   2. Keeps the three roles separate: each page opens only for its roles.
 *   3. Fixes the Platform Admin dashboard crash.
 *   4. Ends live streams that have no video, or whose host signs out.
 *   Safe to run more than once.
 */

import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";

const BEFORE_RESTYLE = "b55e1f9"; // last commit before the orange admin restyle
const postcss = createRequire(path.resolve("frontend/package.json"))("postcss");
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const write = (f, s) => fs.writeFileSync(f, s);
const old = (f) => {
  try {
    return execFileSync("git", ["show", `${BEFORE_RESTYLE}:${f}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n");
  } catch {
    return null;
  }
};
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, () => replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Send me this message.`);
  write(file, next);
};
if (old("frontend/src/App.jsx") === null) throw new Error(`Commit ${BEFORE_RESTYLE} not found. Run "git pull" first.`);

/* ── 1. Role identities ── */
const tracked = execFileSync("git", ["ls-files", "frontend/src"], { encoding: "utf8" }).split("\n").filter(Boolean);
const isAdminFile = (f) => (/\/Admin|\/admin/.test(f) && !f.includes("AdminInsights")) || /LiveApprovalCard|NarraVideoPlayer/.test(f);
const MOBILE = "/* narra: wide admin pages scroll inside the content area */";
const adminSelectors = new Set();

for (const file of tracked.filter((f) => isAdminFile(f) && f.endsWith(".css"))) {
  const original = old(file);
  if (original === null) continue;
  const now = read(file);
  const extra = now.includes(MOBILE) && !original.includes(MOBILE) ? `\n${now.slice(now.indexOf(MOBILE))}` : "";
  write(file, original + extra);
  postcss.parse(original).walkRules((rule) => rule.selectors.forEach((s) => adminSelectors.add(s.trim())));
}

const COLOR = /#[0-9a-f]{6}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*[\d.]+\s*)?\)/gi;
for (const file of tracked.filter((f) => isAdminFile(f) && f.endsWith(".jsx") && !f.endsWith("AdminLogin.jsx"))) {
  const original = old(file);
  if (original === null) continue;
  const colours = original.match(COLOR) || [];
  const now = read(file);
  if ((now.match(COLOR) || []).length !== colours.length) {
    console.log(`skipped colours in ${file} (it has changed since)`);
    continue;
  }
  let i = 0;
  write(file, now.replace(COLOR, () => colours[i++]));
}

/* The original three-role sign-in page. */
for (const file of ["frontend/src/pages/AdminLogin.jsx", "frontend/src/pages/AdminLogin.css"]) {
  const original = old(file);
  if (original !== null) write(file, original);
}

/* Light mode must not paint the orange copy over the restored colours. */
const LIGHT = "frontend/src/light.generated.css";
if (fs.existsSync(LIGHT)) {
  const sheet = postcss.parse(read(LIGHT));
  sheet.walkRules((rule) => {
    const bare = rule.selectors.map((s) => s.replace(/^:root\[data-mode="light"\]\s*/, "").trim());
    if (bare.every((s) => adminSelectors.has(s) && /^\.[a-z]/i.test(s))) rule.remove();
  });
  write(LIGHT, sheet.toString());
}

/* ── 2. Separate roles ── */
change("frontend/src/components/ProtectedRoute.jsx",
  'if (requiredRole && user.role !== requiredRole) return <Navigate to="/" replace />;',
  'if (requiredRole && ![].concat(requiredRole).includes(user.role)) {\n    return <Navigate to={requireAdmin ? "/admin/dashboard" : "/"} replace />;\n  }',
  "[].concat(requiredRole)");

const APP = "frontend/src/App.jsx";
if (!read(APP).includes("const SUPER_ONLY")) {
  const ROLES = {
    SUPER_ONLY: ["super-admin", "admins", "admins/create", "admins/inactive", "admin-details/:id", "audit-logs"],
    PLATFORM_ONLY: ["platform-admin"],
    SUPPORT_ONLY: ["support-admin"],
    SENIOR: ["insights", "video-approvals", "video-approvals/:id", "live-approvals", "withdrawals",
      "campaigns", "campaigns/create", "campaigns/:id/edit", "campaigns/:id/analytics"],
  };
  let app = read(APP);
  for (const [group, routes] of Object.entries(ROLES)) {
    for (const route of routes) {
      const line = new RegExp(`(<Route path="${route}" element=\\{)(<\\w+ />)(\\} />)`);
      if (!line.test(app)) throw new Error(`Could not find the admin route "${route}" in App.jsx.`);
      app = app.replace(line, `$1<ProtectedRoute requireAdmin requiredRole={${group}}>$2</ProtectedRoute>$3`);
    }
  }
  app = app.replace("class ErrorBoundary", `// Which admin roles may open which pages (matches the sidebar).
const SUPER_ONLY = ["superadmin"];
const PLATFORM_ONLY = ["platformadmin"];
const SUPPORT_ONLY = ["supportadmin"];
const SENIOR = ["superadmin", "platformadmin"];

class ErrorBoundary`);
  write(APP, app);
}

/* ── 3. Platform dashboard crash ── */
const PLATFORM = "frontend/src/pages/Admin/PlatformAdminDashboard.jsx";
// A lint comment inside the markup was also being shown on screen.
write(PLATFORM, read(PLATFORM)
  .replace(/^[ \t]*\/\/ eslint-disable-next-line no-undef\n/gm, "")
  .replace("src={PLATFORM_LOGO}", 'src="/narra-mark.svg"'));

/* ── 4. No more "live" streams with nothing in them ── */
change("backend/streaming-server.js", "  nms.run();\n  nmsInstance = nms;\n",
  `  nms.run();
  nmsInstance = nms;
  startIdleSweep();
`, "  startIdleSweep();\n");
change("backend/streaming-server.js", "const startStreamingServer = () => {",
  `/** Marks a stream as ended, stops it and tells viewers and feeds. */
const endStream = async (live, message) => {
  const endedAt = new Date();
  const duration = live.startedAt ? Math.floor((endedAt - live.startedAt) / 1000) : 0;
  live.status = 'ended';
  live.endedAt = endedAt;
  live.duration = duration;
  await live.save({ validateBeforeSave: false });
  if (live.streamKey) forceStop(live.streamKey);
  if (ioInstance) {
    ioInstance.to(\`live:\${live._id}\`).emit('stream:ended', { liveId: live._id, title: live.title, duration, endedAt, message });
    ioInstance.emit('feed:stream:ended', { liveId: live._id });
  }
};

/** Ends every live stream of one host (used when they sign out). */
const endHostStreams = async (hostId) => {
  const Live = require('./models/Live');
  const streams = await Live.find({ host: hostId, status: 'live' }).select('+streamKey');
  for (const live of streams) await endStream(live, 'The streamer has ended this broadcast.');
};

/** Ends streams marked live that have had no video for STREAM_IDLE_MINUTES. */
const startIdleSweep = () => {
  const limit = (Number(process.env.STREAM_IDLE_MINUTES) || 5) * 60 * 1000;
  const idleSince = new Map();
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const Live = require('./models/Live');
      const streams = await Live.find({ status: 'live' }).select('+streamKey');
      for (const live of streams) {
        const id = String(live._id);
        if (validatedPublishers.has(live.streamKey)) {
          idleSince.delete(id);
          continue;
        }
        if (!idleSince.has(id)) idleSince.set(id, Date.now());
        if (Date.now() - idleSince.get(id) >= limit) {
          idleSince.delete(id);
          await endStream(live, 'This stream ended because no video was received.');
          console.log(\`[RTMP] ended idle stream "\${live.title}"\`);
        }
      }
    } catch (err) {
      console.error('[RTMP] idle sweep failed:', err.message);
    } finally {
      running = false;
    }
  }, Math.min(30 * 1000, limit)).unref();
};

const startStreamingServer = () => {`, "const startIdleSweep");
change("backend/streaming-server.js", "module.exports.forceStop = forceStop;\n",
  "module.exports.forceStop = forceStop;\nmodule.exports.endHostStreams = endHostStreams;\n", "module.exports.endHostStreams");

change("backend/controllers/authController.js",
  "await User.updateOne({ _id: user._id }, { $set: { online: false, lastActive: new Date() } });\n\n    if (isAdminRole(user.role) && AdminAuditLog) {",
  `await User.updateOne({ _id: user._id }, { $set: { online: false, lastActive: new Date() } });

    // A signed-out host cannot stay live.
    await require('../streaming-server')
      .endHostStreams(user._id)
      .catch((e) => console.error('LOGOUT: could not end streams:', e.message));

    if (isAdminRole(user.role) && AdminAuditLog) {`, "endHostStreams(user._id)");

/* The browser must tell the server about a sign-out. */
const CONTEXT = "frontend/src/context/AppContext.jsx";
if (!read(CONTEXT).includes("/api/auth/logout`")) {
  change(CONTEXT, /const logout = useCallback\(\(\) => \{\n/,
    `const logout = useCallback(() => {
    const signedInAs = storage.getItem("narra_current_role");
    const oldToken = signedInAs && storage.getItem(\`narra_token_\${signedInAs}\`);
    if (oldToken) {
      const base = (import.meta.env.VITE_API_URL || (import.meta.env.DEV ? "http://localhost:10000" : "https://narra-q4p4.onrender.com")).replace(/\\/api\\/?$/, "");
      fetch(\`\${base}/api/auth/logout\`, { method: "POST", keepalive: true, headers: { Authorization: \`Bearer \${oldToken}\` } }).catch(() => {});
    }
`, "/api/auth/logout`");
}

console.log("Done. Restart the backend and the frontend.");

// ═══ END OF FILE: scripts/fix-roles.mjs ═══