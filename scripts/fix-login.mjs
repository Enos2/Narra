/**
 * File: scripts/fix-login.mjs
 * Purpose: Repairs sign-in for users and admins. Run from the project root:
 *   node scripts/fix-login.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

const change = (file, find, replace, done) => {
  const text = read(file);
  if (done && text.includes(done)) return;
  const next = text.replace(find, replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved. Send me this message.`);
  pending.set(file, next);
};

const CONTEXT = "frontend/src/context/AppContext.jsx";
const ADMIN_LIST = '["superadmin", "platformadmin", "supportadmin"]';

/* 1. Server: admins may use the normal login page too. */
change(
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

/* 2. Session: only remove session keys, so signing in no longer resets your theme. */
change(CONTEXT, "const storage = window.localStorage;\n",
  "const storage = window.localStorage;\nconst SESSION_KEY = /^narra_(token_|user_|current_role$)/;\n",
  "const SESSION_KEY");
if (read(CONTEXT).includes('if (key.startsWith("narra_")) storage.removeItem(key);')) {
  pending.set(CONTEXT, read(CONTEXT).replaceAll('if (key.startsWith("narra_")) storage.removeItem(key);', "if (SESSION_KEY.test(key)) storage.removeItem(key);"));
}

/* 3. Signing in ends guest mode. */
change(CONTEXT, '      storage.setItem("narra_current_role", role);\n\n      setUser(normalizedUser);\n      setToken(tokenData);',
  '      storage.setItem("narra_current_role", role);\n      ["guestMode", "guestId", "guestSession"].forEach((key) => storage.removeItem(key));\n\n      setUser(normalizedUser);\n      setToken(tokenData);',
  '["guestMode", "guestId", "guestSession"]');

/* 4. One login for everyone. */
change(CONTEXT, /  const login = async \(email, password\) => \{[\s\S]*?(?=  const adminLogin = async)/,
  `  const login = async (email, password) => {
    const data = await loginUser(email, password);
    const signedIn = { ...data.user, role: data.user.role?.toLowerCase() };
    if (!saveSession(signedIn, data.token)) throw new Error("Could not start your session");
    return signedIn;
  };

`,
  'if (!saveSession(signedIn, data.token))');

/* 5. Tabs stay in step, and the server is asked whether the session is still valid. */
change(CONTEXT, /  \/\/ Cross-tab logout[\s\S]*?(?=  \/\/ Periodic token validation)/,
  `  // Another tab signed in or out: follow it. Never delete the other tab's new session.
  useEffect(() => {
    let timer;
    const follow = () => {
      const role = storage.getItem("narra_current_role");
      const nextToken = role && storage.getItem(\`narra_token_\${role}\`);
      const nextUser = role && storage.getItem(\`narra_user_\${role}\`);
      setToken(nextToken && nextUser ? nextToken : null);
      setUser(nextToken && nextUser ? JSON.parse(nextUser) : null);
    };
    const onStorage = (e) => {
      if (e.key && !SESSION_KEY.test(e.key)) return;
      clearTimeout(timer);
      timer = setTimeout(follow, 50);
    };
    window.addEventListener("storage", onStorage);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Sign out if the server says the session is over (expired, revoked or banned).
  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    const verify = async () => {
      try {
        const base = import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";
        const res = await fetch(\`\${base}/api/auth/me\`, { headers: { Authorization: \`Bearer \${token}\` } });
        // A newer sign-in may have replaced this token while we were waiting.
        const role = storage.getItem("narra_current_role");
        if (!active || storage.getItem(\`narra_token_\${role}\`) !== token) return;
        if (res.status === 401 || res.status === 403) return logout();
        if (!res.ok) return;
        const fresh = await res.json();
        if (fresh.role && fresh.role.toLowerCase() !== role) saveSession(fresh, token);
      } catch {
        /* offline: keep the session and try again later */
      }
    };
    verify();
    const timer = setInterval(verify, 5 * 60 * 1000);
    window.addEventListener("focus", verify);
    window.addEventListener("narra:session-expired", verify);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", verify);
      window.removeEventListener("narra:session-expired", verify);
    };
  }, [token, logout, saveSession]);

`,
  'narra:session-expired');

/* 6. Expired sessions were cleared from the wrong storage. */
change("frontend/src/requests.js",
  /    try \{\n      const currentRole = sessionStorage\.getItem\('narra_current_role'\);[\s\S]*?(?=    throw new Error\('SESSION_EXPIRED'\);)/,
  "    window.dispatchEvent(new Event('narra:session-expired'));\n",
  "new Event('narra:session-expired')");

/* 7. Studio asked signed-in users to sign in again. */
change("frontend/src/components/GuestGuard.jsx", "if (requireAuth && isGuest) {", "if (requireAuth && isGuest && !isAuthenticated) {", "isGuest && !isAuthenticated");

/* 8. Admin pages were open to ANY signed-in user. */
pending.set("frontend/src/components/ProtectedRoute.jsx", `// FILE: frontend/src/components/ProtectedRoute.jsx
import { Navigate, useLocation } from "react-router-dom";
import { useAppContext } from "../context/AppContext";

const ADMINS = ${ADMIN_LIST};

function ProtectedRoute({ children, requiredRole = null, requireAdmin = false }) {
  const { user, isAuthReady, token } = useAppContext();
  const { pathname, search } = useLocation();

  if (!isAuthReady) return <div className="loading-screen">Loading...</div>;

  if (!token || !user) {
    // Remember where the visitor was going, to return there after sign-in.
    return <Navigate to={requireAdmin ? "/admin-login" : "/login"} replace state={{ from: pathname + search }} />;
  }

  if (requireAdmin && !ADMINS.includes(user.role)) return <Navigate to="/" replace />;
  if (requiredRole && user.role !== requiredRole) return <Navigate to="/" replace />;

  return children;
}

export default ProtectedRoute;

// ═══ END OF FILE: frontend/src/components/ProtectedRoute.jsx ═══
`);

/* 9. Login page: return to the page you wanted; offer to reactivate. */
const logoLine = fs.existsSync("frontend/public/narra-mark.svg")
  ? 'const logo = "/narra-mark.svg";'
  : 'import logo from "../assets/narra-logo.png";';
pending.set("frontend/src/pages/Login.jsx", `/**
 * File: frontend/src/pages/Login.jsx
 * Purpose: Sign-in for everyone, including admins.
 */

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
${logoLine}
import "./Auth.css";

const API_BASE = import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";

export default function Login() {
  const { login, isAuthReady, user } = useAppContext();
  const navigate = useNavigate();
  const { state } = useLocation();
  // Only paths inside this site are followed.
  const from = typeof state?.from === "string" && /^\\/(?!\\/)/.test(state.from) ? state.from : "/";

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isAuthReady && user) navigate(from, { replace: true });
  }, [isAuthReady, user, from, navigate]);

  const run = async (work) => {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (err) {
      setError(err.message === "Failed to fetch" ? "Cannot reach the server. Is it running?" : err.message || "Login failed");
    } finally {
      setBusy(false);
    }
  };

  const submit = (e) => {
    e.preventDefault();
    run(() => login(identifier.trim(), password));
  };

  const reactivate = () =>
    run(async () => {
      const res = await fetch(\`\${API_BASE}/api/auth/reactivate\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: identifier.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Could not reactivate");
      await login(identifier.trim(), password);
    });

  return (
    <main className="au">
      <form className="au-card" onSubmit={submit}>
        <img src={logo} alt="Narra" className="au-logo" />
        <h1>Welcome back</h1>
        <p className="au-sub">Sign in to continue your story.</p>
        {state?.message && <p className="au-ok">{state.message}</p>}
        {error && <p className="au-error" role="alert">{error}</p>}
        {error === "Account deactivated" && (
          <button type="button" className="au-submit" onClick={reactivate} disabled={busy}>Reactivate my account</button>
        )}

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
        <p className="au-foot">New here? <Link to="/register">Create an account</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Login.jsx ═══
`);

/* 10. Going live read only superadmin and user tokens. */
change("frontend/src/pages/LiveStream.jsx",
  /const token = localStorage\.getItem\('narra_token_superadmin'\) \|\|[\s\S]*?sessionStorage\.getItem\('narra_token_user'\);/,
  "const token = localStorage.getItem(`narra_token_${localStorage.getItem('narra_current_role')}`);",
  "narra_token_${localStorage.getItem('narra_current_role')}");

/* 11. A link to the admin panel for admins. */
change("frontend/src/components/Navbar.jsx", '{ to: "/account", label: "Account settings" },',
  `...(${ADMIN_LIST}.includes(user?.role) ? [{ to: "/admin/dashboard", label: "Admin panel" }] : []),\n    { to: "/account", label: "Account settings" },`,
  '"Admin panel"');

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log(`Login fixed. ${pending.size} files updated. Restart the backend and the frontend.`);

// ═══ END OF FILE: scripts/fix-login.mjs ═══