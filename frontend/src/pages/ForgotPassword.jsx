/**
 * File: frontend/src/pages/ForgotPassword.jsx
 * Purpose: Ask for a password reset link.
 */

import { useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import logo from "../assets/narra-logo.png";
import "./Auth.css";

export default function ForgotPassword() {
  const { forgotPassword } = useAppContext();
  const [identifier, setIdentifier] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    setError("");
    setMessage("");
    setBusy(true);
    try {
      const res = await forgotPassword(identifier.trim());
      setMessage(res.message || "If the account exists, a reset link has been sent.");
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="au">
      <form className="au-card" onSubmit={submit}>
        <img src={logo} alt="Narra Sea" className="au-logo" />
        <h1>Reset password</h1>
        <p className="au-sub">Enter your username or email.</p>
        {message && <p className="au-ok" role="status">{message}</p>}
        {error && <p className="au-error" role="alert">{error}</p>}
        <label>
          Username or email
          <input value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" required autoFocus />
        </label>
        <button type="submit" className="au-submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</button>
        <p className="au-foot"><Link to="/login">Back to sign in</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/ForgotPassword.jsx ═══