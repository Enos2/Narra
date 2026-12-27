/**
 * File: frontend/src/pages/Login.jsx
 * Purpose: Sign-in for everyone, including admins.
 */

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
const logo = "/narra-mark.svg";
import "./Auth.css";

const API_BASE = import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";

export default function Login() {
  const { login, isAuthReady, user } = useAppContext();
  const navigate = useNavigate();
  const { state } = useLocation();
  // Only paths inside this site are followed.
  const from = typeof state?.from === "string" && /^\/(?!\/)/.test(state.from) ? state.from : "/";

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
      const res = await fetch(`${API_BASE}/api/auth/reactivate`, {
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
