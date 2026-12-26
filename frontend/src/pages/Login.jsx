/**
 * File: frontend/src/pages/Login.jsx
 * Purpose: User sign-in.
 */

import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import logo from "../assets/narra-logo.png";
import "./Auth.css";

export default function Login() {
  const { login, isAuthReady, user } = useAppContext();
  const navigate = useNavigate();
  const { state } = useLocation();

  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isAuthReady && user?.role === "user") navigate("/");
  }, [isAuthReady, user, navigate]);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      await login(identifier.trim(), password);
      navigate("/");
    } catch (err) {
      setError(err.message || "Login failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="au">
      <form className="au-card" onSubmit={submit}>
        <img src={logo} alt="Narra Sea" className="au-logo" />
        <h1>Welcome back</h1>
        <p className="au-sub">Sign in to continue your story.</p>
        {state?.message && <p className="au-ok">{state.message}</p>}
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
        <p className="au-foot">New here? <Link to="/register">Create an account</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Login.jsx ═══