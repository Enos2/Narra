/**
 * File: scripts/fix-admin.mjs
 * Purpose: Repairs and restyles the admin area. Run from the project root:
 *   node scripts/fix-admin.mjs
 *   1. Fixes the dashboard crash (a logo that was never defined).
 *   2. Points every screen at your API address instead of localhost:5000.
 *   3. Applies the Narra orange / charcoal palette to admin screens.
 *   4. Rebuilds the admin sign-in page and adds an Insights link.
 *   Safe to run more than once.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const src = path.resolve("frontend/src");
const postcss = createRequire(path.resolve("frontend/package.json"))("postcss");
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const write = (f, s) => fs.writeFileSync(f, s);
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  );
const files = walk(src);
let changed = 0;
const save = (file, before, after) => {
  if (before === after) return;
  write(file, after);
  changed += 1;
};

/* ── 1. Missing logos ── */
for (const file of files.filter((f) => f.endsWith("Dashboard.jsx"))) {
  const text = read(file);
  save(file, text, text.replace(/src=\{(ADMIN|SUPPORT)_LOGO\}/g, 'src="/narra-mark.svg"'));
}

/* ── 2. One API address for the whole frontend ── */
write(path.join(src, "apiBase.js"), `// File: frontend/src/apiBase.js
// The one place that decides which server the app talks to (no trailing /api).
export const NARRA_API = (
  import.meta.env.VITE_API_URL ||
  (import.meta.env.DEV ? "http://localhost:10000" : "https://narra-q4p4.onrender.com")
).replace(/\\/api\\/?$/, "");
`);
const ENV = "import\\.meta\\.env\\.VITE_API_URL";
const RULES = [
  [new RegExp(`${ENV}\\s*\\?\\s*${ENV}\\.replace\\([^)]*\\)\\s*:\\s*['"]http://localhost:5000['"]`, "g"), "NARRA_API"],
  [new RegExp(`${ENV}\\s*\\|\\|\\s*(['"])http://localhost:5000/api\\1`, "g"), "`${NARRA_API}/api`"],
  [new RegExp(`${ENV}\\s*\\|\\|\\s*(['"])http://localhost:5000\\1`, "g"), "NARRA_API"],
  [/(['"])http:\/\/localhost:5000\1/g, "NARRA_API"],
  [/`http:\/\/localhost:5000(?=\$\{)/g, "`${NARRA_API}"],
];
for (const file of files.filter((f) => /\.jsx?$/.test(f) && !f.endsWith("apiBase.js"))) {
  const before = read(file);
  let text = RULES.reduce((s, [find, replace]) => s.replace(find, () => replace), before);
  if (text !== before && !/import \{ NARRA_API \}/.test(text)) {
    let rel = path.relative(path.dirname(file), path.join(src, "apiBase")).replace(/\\/g, "/");
    if (!rel.startsWith(".")) rel = `./${rel}`;
    text = text.replace(/^import /m, `import { NARRA_API } from "${rel}";\nimport `);
  }
  save(file, before, text);
}

/* ── 3. Palette. Green, amber and bright red keep their meaning as status colours. ── */
const COLOR = /#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*[\d.]+\s*)?\)|\bgold\b(?!-)/gi;
const recolour = (c) => {
  let r, g, b, a = null;
  if (/^gold$/i.test(c)) [r, g, b] = [255, 215, 0];
  else if (c[0] === "#") {
    const h = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1);
    [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  } else {
    const n = c.match(/[\d.]+/g).map(Number);
    [r, g, b] = n;
    a = n[3] ?? 1;
  }
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  const light = (max + min) / 510;
  let hue = 0;
  if (d) hue = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  hue = (hue * 60 + 360) % 360;
  const solid = a === null || a === 1;
  const out = (hex, rgb) => (a === null ? hex : `rgba(${rgb}, ${a})`);

  if (d < 30) {
    // Neutrals: pure black becomes Narra charcoal. See-through overlays stay.
    if (!solid || (r === 17 && g === 17 && b === 16)) return c;
    if (max <= 12) return out("#111110", "17, 17, 16");
    if (max <= 30) return out("#191918", "25, 25, 24");
    return c;
  }
  const gold = hue >= 44 && hue <= 66;
  const coolOrViolet = hue >= 170 && hue <= 345;
  const deepRed = (hue < 10 || hue > 350) && light < 0.45 && min < 20;
  if (!gold && !coolOrViolet && !deepRed) return c;
  if (light < 0.12 && solid) return out("#191918", "25, 25, 24");
  return light > 0.68 ? out("#ff8a5e", "255, 138, 94") : out("#ff5a1f", "255, 90, 31");
};
const paint = (value) => value.replace(COLOR, recolour);

const adminCss = files.filter((f) => f.endsWith(".css") && /[\\/]Admin|[\\/]admin/.test(f));
const selectors = new Set();
for (const file of adminCss) {
  const before = read(file);
  const sheet = postcss.parse(before);
  sheet.walkRules((rule) => rule.selectors.forEach((s) => selectors.add(s.trim())));
  sheet.walkDecls((decl) => {
    const next = paint(decl.value);
    if (next !== decl.value) decl.value = next;
  });
  save(file, before, sheet.toString());
}

/* Light mode keeps a copy of these rules, so it needs the same colours. */
const lightFile = path.join(src, "light.generated.css");
if (fs.existsSync(lightFile)) {
  const before = read(lightFile);
  const sheet = postcss.parse(before);
  sheet.walkRules((rule) => {
    const mine = rule.selectors.every((s) => selectors.has(s.replace(/^:root\[data-mode="light"\]\s*/, "").trim()));
    if (mine) rule.walkDecls((decl) => {
      const next = paint(decl.value);
      if (next !== decl.value) decl.value = next;
    });
  });
  save(lightFile, before, sheet.toString());
}

/* Colours written inside admin page code (hex and rgb values only, never class names). */
const CODE_COLOR = /#[0-9a-f]{6}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*[\d.]+\s*)?\)/gi;
for (const file of files.filter((f) => f.endsWith(".jsx") && /[\\/]Admin|[\\/]admin|LiveApprovalCard|NarraVideoPlayer/.test(f))) {
  const before = read(file);
  save(file, before, before.replace(CODE_COLOR, recolour));
}

/* Any gold left from the earlier design, including the sign-in pages. */
const GOLD = [
  [/#e0b35a/gi, "#ff5a1f"],
  [/rgba\(\s*224\s*,\s*179\s*,\s*90\s*,/gi, "rgba(255, 90, 31,"],
  [/#17120a/gi, "#111110"],
];
for (const file of walk(src).filter((f) => f.endsWith(".css"))) {
  const before = read(file);
  save(file, before, GOLD.reduce((s, [find, replace]) => s.replace(find, replace), before));
}

/* ── 4. Admin sign-in and sidebar ── */
write(path.join(src, "pages", "AdminLogin.jsx"), `/**
 * File: frontend/src/pages/AdminLogin.jsx
 * Purpose: Sign-in for administrators.
 */

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import "./Auth.css";

const ADMINS = ["superadmin", "platformadmin", "supportadmin"];

export default function AdminLogin() {
  const { adminLogin, isAuthReady, user } = useAppContext();
  const navigate = useNavigate();
  const { state } = useLocation();
  const from = typeof state?.from === "string" && state.from.startsWith("/admin/") ? state.from : "/admin/dashboard";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isAuthReady && ADMINS.includes(user?.role)) navigate(from, { replace: true });
  }, [isAuthReady, user, from, navigate]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await adminLogin(identifier.trim(), password);
    } catch (err) {
      setError(err.message === "Failed to fetch" ? "Cannot reach the server. Is it running?" : err.message || "Login failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="au">
      <form className="au-card" onSubmit={submit}>
        <img src="/narra-mark.svg" alt="Narra" className="au-logo" />
        <h1>Admin sign in</h1>
        <p className="au-sub">For Narra administrators only.</p>
        {error && <p className="au-error" role="alert">{error}</p>}
        <label>
          Username or email
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required autoFocus />
        </label>
        <label>
          Password
          <span className="au-password">
            <input type={show ? "text" : "password"} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
            <button type="button" onClick={() => setShow((s) => !s)}>{show ? "Hide" : "Show"}</button>
          </span>
        </label>
        <Link to="/forgot-password" className="au-right">Forgot password?</Link>
        <button type="submit" className="au-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="au-foot"><Link to="/">Back to Narra</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/AdminLogin.jsx ═══
`);

const layout = path.join(src, "components", "AdminLayout.jsx");
const nav = read(layout);
if (!nav.includes('"/admin/insights"')) {
  const next = nav.replace(/(\{ path: "\/admin\/dashboard".*\n)/,
    '$1    { path: "/admin/insights", label: "Insights", show: isPlatformAdmin || isSuperAdmin },\n');
  if (next === nav) throw new Error("Could not add the Insights link to AdminLayout.jsx.");
  save(layout, nav, next);
}

console.log(`Admin area updated (${changed} files changed). Restart the frontend.`);

// ═══ END OF FILE: scripts/fix-admin.mjs ═══