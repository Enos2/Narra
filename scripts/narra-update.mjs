/**
 * File: scripts/narra-update.mjs
 * Purpose: One-time update. Run from the repo root: node scripts/narra-update.mjs
 *   1. Lets admins sign in on the normal login page too.
 *   2. Replaces the gold look with the Narra orange / charcoal palette.
 *   3. Adds Light Mode. Dark Mode stays the default and is not altered by it.
 *   Safe to run more than once. It stops if a file is not what it expects.
 */

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = process.cwd();
const src = path.join(root, "frontend", "src");
const postcss = createRequire(path.join(root, "frontend", "package.json"))("postcss");

const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const write = (f, s) => fs.writeFileSync(f, s);

/** Replace exact text; skip when already done; fail loudly when not found. */
const edit = (file, find, replace, done) => {
  const full = path.join(root, file);
  const text = read(full);
  if (done && text.includes(done)) return console.log(`already done: ${file}`);
  const next = text.replace(find, replace);
  if (next === text) throw new Error(`Could not update ${file}. Send me this message.`);
  write(full, next);
  console.log(`updated: ${file}`);
};

/* ── 1. One set of credentials for admins on both login pages ── */
edit(
  "backend/controllers/authController.js",
  /    if \(isAdminRole\(user\.role\)\) \{\n      return res\.status\(403\)\.json\(\{ message: 'Admins must use the admin login page' \}\);\n    \}\n/,
  `    // Admins may sign in here too. The same blocks and audit log as admin login apply.
    if (isAdminRole(user.role)) {
      if (user.adminDeactivated) {
        return res.status(403).json({ message: 'Admin access blocked. Contact a Super Admin.' });
      }
      await logAdminAuthAction({
        admin: user,
        actionType: 'ADMIN_LOGIN',
        actionLabel: 'Admin Login (user page)',
        description: \`Admin \${user.email} logged in from the user login page\`,
        ipAddress: req.ip,
        userAgent: req.get('User-Agent'),
        metadata: { loginTime: new Date().toISOString(), role: user.role },
      });
    }
`,
  "Admins may sign in here too"
);
edit(
  "frontend/src/context/AppContext.jsx",
  /      if \(\["supportadmin", "platformadmin", "superadmin"\]\.includes\(data\.user\.role\?\.toLowerCase\(\)\)\) \{\n        throw new Error\("Admins must use the Admin Login page"\);\n      \}\n      saveSession\(data\.user, data\.token\);\n      return data\.user;/,
  `      const signedIn = { ...data.user, role: data.user.role?.toLowerCase() };
      saveSession(signedIn, data.token);
      return signedIn;`,
  "const signedIn = { ...data.user"
);
edit("frontend/src/pages/Login.jsx", 'if (isAuthReady && user?.role === "user") navigate("/");', 'if (isAuthReady && user) navigate("/");', "if (isAuthReady && user) navigate");

/* ── 2 and 3. Colours ── */
const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]
  );
const allCss = walk(src).filter((f) => f.endsWith(".css") && !f.endsWith("light.generated.css")).sort();
// Admin screens are redesigned later; Landing and the video player are handled by hand.
const KEEP = /[\\/]Admin|[\\/]admin|VideoPlayer\.css|Landing\.css/;
const cssFiles = allCss.filter((f) => !KEEP.test(f));

const PALETTE = [
  [/#e0b35a/gi, "var(--theme-accent, #ff5a1f)"],
  [/rgba\(\s*224\s*,\s*179\s*,\s*90\s*,/gi, "rgba(var(--theme-accent-rgb, 255, 90, 31),"],
  [/#17120a/gi, "#111110"],
  [/#f4f1ea/gi, "#f3f0e9"],
  [/#a7a19a/gi, "#a5a19a"],
  [/#(15120f|12100e|100e0d|171412|1b1815|17130e)\b/gi, "#191918"],
];
for (const file of cssFiles) {
  const text = read(file);
  const next = PALETTE.reduce((s, [from, to]) => s.replace(from, to), text);
  if (next !== text) write(file, next);
}

const COLOR = /#[0-9a-f]{8}\b|#[0-9a-f]{6}\b|#[0-9a-f]{3}\b|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*(?:,\s*[\d.]+\s*)?\)|\bwhite\b(?!-)|\bblack\b(?!-)/gi;
const parse = (c) => {
  if (/^white$/i.test(c)) return [255, 255, 255, 1];
  if (/^black$/i.test(c)) return [0, 0, 0, 1];
  if (c[0] === "#") {
    const h = c.length === 4 ? [...c.slice(1)].map((x) => x + x).join("") : c.slice(1);
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    return [r, g, b, h.length === 8 ? parseInt(h.slice(6), 16) / 255 : 1];
  }
  const n = c.match(/[\d.]+/g).map(Number);
  return [n[0], n[1], n[2], n[3] ?? 1];
};
const info = (c) => {
  const [r, g, b, a] = parse(c);
  return { a, neutral: Math.max(r, g, b) - Math.min(r, g, b) < 30, lum: 0.299 * r + 0.587 * g + 0.114 * b };
};
const rgba = (rgb, a) => `rgba(${rgb}, ${Math.round(a * 100) / 100})`;

// These sit on top of video or photos, so they stay dark in both modes.
const ON_MEDIA = /hero|player|\.vp|thumb|poster|badge|controls|overlay-layer|\.vd-tag|lp-shade|lp-still|lp-frame|artwork|preview/i;
const BACKDROP = /modal|backdrop|scrim|lightbox/i;
const hasThemeBg = /var\(--theme-bg(?:\s*,\s*[^()]+)?\)/g;

const lightValue = (prop, value, ctx) => {
  if (/^background/.test(prop)) {
    // The page colour is swapped last, so the new white is not flipped again.
    let out = value.replace(COLOR, (c) => {
      const { a, neutral, lum } = info(c);
      if (!neutral) return c;
      if (lum < 70) return ctx.backdrop ? c : a === 1 ? "#ffffff" : rgba("255, 255, 255", a);
      if (lum > 200) return a < 0.4 ? rgba("17, 17, 16", a) : "#111110";
      return "#ececea";
    });
    return out.replace(hasThemeBg, "#ffffff");
  }
  if (prop === "color") {
    return value.replace(COLOR, (c) => {
      const { a, neutral, lum } = info(c);
      if (ctx.solidLight) return "#ffffff";
      if (ctx.colouredBg || !neutral) return c;
      if (lum > 200) return a < 0.65 ? "#5f5d59" : "#1c1c1b";
      return lum > 90 ? "#5f5d59" : c;
    });
  }
  if (/^(border|outline)|shadow$/.test(prop)) {
    return value.replace(COLOR, (c) => {
      const { a, neutral, lum } = info(c);
      if (!neutral) return c;
      if (lum > 200) return rgba("17, 17, 16", Math.min(a, 0.18));
      if (prop.endsWith("shadow")) return rgba("17, 17, 16", a * 0.25);
      return "#e3e3e1";
    });
  }
  return value;
};

const light = [];
// Every stylesheet is repeated, so all rules gain the same weight and keep their order.
for (const file of allCss) {
  const keep = KEEP.test(file);
  postcss.parse(read(file)).walkRules((rule) => {
    if (rule.parent.type === "atrule" && /keyframes/i.test(rule.parent.name)) return;
    const onMedia = keep || ON_MEDIA.test(rule.selector);
    const decls = rule.nodes.filter((n) => n.type === "decl");
    const bg = decls.filter((d) => /^background(-color)?$/.test(d.prop)).map((d) => d.value).join(" ");
    const bgColours = bg.match(COLOR) || [];
    const ctx = {
      backdrop: BACKDROP.test(rule.selector) && /position\s*:\s*fixed/.test(rule.toString()),
      // A page with a soft accent glow is not a "coloured button".
      colouredBg: !/--theme-bg|transparent/.test(bg) && (/var\(--theme-accent/.test(bg) || bgColours.some((c) => !info(c).neutral && info(c).a > 0.5)),
      solidLight: bgColours.some((c) => info(c).neutral && info(c).lum > 200 && info(c).a > 0.6),
    };
    const changes = [];
    for (const d of decls) {
      // Colour variables are treated according to their names.
      let prop = d.prop;
      if (/^--.*(line|border)/.test(prop)) prop = "border";
      else if (/^--.*(dim|muted|text|paper)/.test(prop)) prop = "color";
      else if (/^--.*(bg|panel|surface)/.test(prop)) prop = "background";
      let value = onMedia ? d.value : lightValue(prop, d.value, ctx);
      // Orange text is too faint for small links on white, so links turn charcoal.
      if (d.prop === "color" && /(^|\s)a$/.test(rule.selector) && /theme-accent|#ff5a1f/i.test(d.value)) value = "#1c1c1b";
      // Unchanged colours are repeated too, so highlighted states still win.
      if (/^(--|background|color$|border|outline|box-shadow)/.test(d.prop)) changes.push(`  ${d.prop}: ${value}${d.important ? " !important" : ""};`);
    }
    if (!changes.length) return;
    const selector = rule.selectors
      .map((s) => (s.startsWith(":root") ? s.replace(":root", ':root[data-mode="light"]') : `:root[data-mode="light"] ${s}`))
      .join(",\n");
    const block = `${selector} {\n${changes.join("\n")}\n}`;
    const media = rule.parent.type === "atrule" ? `@${rule.parent.name} ${rule.parent.params}` : null;
    light.push(media ? `${media} {\n${block}\n}` : block);
  });
}

const BASE = `/**
 * File: frontend/src/light.generated.css
 * Purpose: Light Mode. Generated by scripts/narra-update.mjs from the dark styles.
 *   Every rule needs data-mode="light", so Dark Mode cannot be affected.
 */
:root[data-mode="light"] { color-scheme: light; }
:root[data-mode="light"] body { background: #ffffff !important; color: #1c1c1b; }
`;
const FIXES = `
/* Landing page: white sections; the photographic hero keeps its dark colours. */
:root[data-mode="light"] .lp {
  --lp-bg: #ffffff;
  --lp-panel: #f6f6f5;
  --lp-paper: #1c1c1b;
  --lp-muted: #5f5d59;
  --lp-line: rgba(17, 17, 16, 0.13);
}
:root[data-mode="light"] .lp-hero,
:root[data-mode="light"] .lp-manifesto {
  color: #f3f0e9;
  --lp-bg: #111110;
  --lp-panel: #191918;
  --lp-paper: #f3f0e9;
  --lp-muted: #a5a19a;
  --lp-line: rgba(243, 240, 233, 0.13);
}

/* A global rule forces inputs black with !important, so light mode must answer it. */
:root[data-mode="light"] body :is(input:not([type="checkbox"]):not([type="radio"]):not([type="range"]), textarea, select) {
  background-color: #ffffff !important;
  color: #1c1c1b !important;
}

/* Text over photos and video stays light; the top bar turns solid white. */
:root[data-mode="light"] .hm-hero-text,
:root[data-mode="light"] .lp-hero,
:root[data-mode="light"] .vp,
:root[data-mode="light"] .lw-player-wrap { color: #f3f0e9; }
:root[data-mode="light"] .nv::before { background: #ffffff; }
:root[data-mode="light"] .nv { border-bottom-color: #e3e3e1; }

/* ═══ END OF FILE: frontend/src/light.generated.css ═══ */
`;
write(path.join(src, "light.generated.css"), `${BASE}\n${light.join("\n")}\n${FIXES}`);

write(path.join(src, "components", "ModeSwitch.jsx"), `/**
 * File: frontend/src/components/ModeSwitch.jsx
 * Purpose: Dark / Light switch. Dark is the default; the choice is remembered.
 */

import { useSyncExternalStore } from "react";

const KEY = "narra_mode";
const EVENT = "narra-mode";

const current = () => document.documentElement.dataset.mode || "dark";
const apply = (mode) => {
  document.documentElement.dataset.mode = mode;
};

try {
  apply(localStorage.getItem(KEY) === "light" ? "light" : "dark");
} catch {
  apply("dark");
}

const subscribe = (notify) => {
  window.addEventListener(EVENT, notify);
  return () => window.removeEventListener(EVENT, notify);
};

export default function ModeSwitch() {
  const mode = useSyncExternalStore(subscribe, current);
  const next = mode === "dark" ? "light" : "dark";

  const toggle = () => {
    apply(next);
    try {
      localStorage.setItem(KEY, next);
    } catch {
      /* storage blocked: the choice lasts for this visit */
    }
    window.dispatchEvent(new Event(EVENT));
  };

  return (
    <button type="button" className="nv-btn" onClick={toggle} aria-label={\`Switch to \${next} mode\`}>
      {mode === "dark" ? "Light" : "Dark"}
    </button>
  );
}

// ═══ END OF FILE: frontend/src/components/ModeSwitch.jsx ═══
`);
console.log(`light mode: ${light.length} rules from ${cssFiles.length} stylesheets`);

/* The approved emblem replaces the old logo on the sign-in pages. */
for (const page of ["Login", "Register", "ForgotPassword", "ResetPassword"]) {
  const file = `frontend/src/pages/${page}.jsx`;
  edit(file, 'import logo from "../assets/narra-logo.png";\n', 'const logo = "/narra-mark.svg";\n', 'const logo = "/narra-mark.svg";');
}

edit("frontend/src/main.jsx", "import App from './App.jsx'\n", "import App from './App.jsx'\nimport './light.generated.css'\n", "light.generated.css");
edit("frontend/src/components/Navbar.jsx", 'import "./Navbar.css";', 'import ModeSwitch from "./ModeSwitch";\nimport "./Navbar.css";', "import ModeSwitch");
edit("frontend/src/components/Navbar.jsx", /( *)<div className="nv-right">\n/, (m, s) => `${m}${s}  <ModeSwitch />\n`, "<ModeSwitch />");
console.log("\nDone. Now restart the backend and the frontend.");

// ═══ END OF FILE: scripts/narra-update.mjs ═══