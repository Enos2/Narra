/**
 * File: frontend/src/pages/ResetPassword.jsx
 * Purpose: Set a new password from the e-mailed link.
 */

import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import logo from "../assets/narra-logo.png";
import "./Auth.css";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

export default function ResetPassword() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    if (password.length < 8) return setError("Use at least 8 characters");
    if (password !== confirm) return setError("Passwords do not match");
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`${API_BASE}/api/auth/reset-password/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || "Password reset failed");
      navigate("/login", { state: { message: "Password changed. Please sign in." } });
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <main className="au">
      <form className="au-card" onSubmit={submit}>
        <img src={logo} alt="Narra Sea" className="au-logo" />
        <h1>New password</h1>
        {error && <p className="au-error" role="alert">{error}</p>}
        <label>
          New password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" required />
        </label>
        <label>
          Confirm password
          <input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" required />
        </label>
        <button type="submit" className="au-submit" disabled={busy}>{busy ? "Saving…" : "Change password"}</button>
        <p className="au-foot"><Link to="/login">Back to sign in</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/ResetPassword.jsx ═══