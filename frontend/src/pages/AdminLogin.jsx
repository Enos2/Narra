/**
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
