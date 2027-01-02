/**
 * File: frontend/src/pages/Register.jsx
 * Purpose: Create an account. The server is the authority on whether a
 *   username or e-mail is already taken.
 */

import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import logo from "../assets/narra-logo.png";
import "./Auth.css";

const EMPTY = { firstName: "", lastName: "", username: "", email: "", dob: "", gender: "", password: "", confirm: "" };

const ageFrom = (dob) => {
  const born = new Date(dob);
  const now = new Date();
  let age = now.getFullYear() - born.getFullYear();
  const months = now.getMonth() - born.getMonth();
  if (months < 0 || (months === 0 && now.getDate() < born.getDate())) age -= 1;
  return age;
};

const strengthOf = (p) =>
  [p.length >= 8, /[a-z]/.test(p) && /[A-Z]/.test(p), /\d/.test(p), /[^a-zA-Z0-9]/.test(p)].filter(Boolean).length;

const problemWith = (f, accepted) => {
  if (f.firstName.trim().length < 2 || f.lastName.trim().length < 2) return "Enter your first and last name";
  if (!/^[a-z0-9_]{3,30}$/.test(f.username)) return "Username: 3 to 30 letters, numbers or underscores";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) return "Enter a valid email";
  if (!f.dob) return "Enter your date of birth";
  if (ageFrom(f.dob) < 13) return "You must be at least 13 years old";
  if (!f.gender) return "Select your gender";
  if (f.password.length < 8 || strengthOf(f.password) < 2) return "Use 8 or more characters and mix letter cases, numbers or symbols";
  if (f.password !== f.confirm) return "Passwords do not match";
  if (!accepted) return "You must accept the terms";
  return "";
};

export default function Register() {
  const { register, isAuthReady, user } = useAppContext();
  const navigate = useNavigate();
  const [form, setForm] = useState(EMPTY);
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (isAuthReady && user) navigate("/");
  }, [isAuthReady, user, navigate]);

  const set = (key) => (e) => {
    const value = key === "username" ? e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "") : e.target.value;
    setForm((current) => ({ ...current, [key]: value }));
  };

  const field = (key, label, props = {}) => (
    <label>
      {label}
      <input value={form[key]} onChange={set(key)} {...props} />
    </label>
  );

  const submit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const problem = problemWith(form, accepted);
    setError(problem);
    if (problem) return;

    setBusy(true);
    try {
      await register(
        form.firstName.trim(),
        form.lastName.trim(),
        "",
        form.username,
        form.email.trim().toLowerCase(),
        form.password,
        form.dob,
        form.gender
      );
      navigate("/");
    } catch (err) {
      setError(err.message || "Registration failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="au">
      <form className="au-card au-wide" onSubmit={submit} noValidate>
        <img src={logo} alt="Narra Sea" className="au-logo" />
        <h1>Join Narra</h1>
        <p className="au-sub">Watch, create and go live.</p>
        {error && <p className="au-error" role="alert">{error}</p>}

        <div className="au-row">
          {field("firstName", "First name", { autoComplete: "given-name", autoFocus: true })}
          {field("lastName", "Last name", { autoComplete: "family-name" })}
        </div>
        {field("username", "Username", { autoComplete: "username", maxLength: 30 })}
        {field("email", "Email", { type: "email", autoComplete: "email" })}
        <div className="au-row">
          {field("dob", "Date of birth", { type: "date", autoComplete: "bday" })}
          <label>
            Gender
            <select value={form.gender} onChange={set("gender")}>
              <option value="">Select</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
            </select>
          </label>
        </div>
        <div className="au-row">
          {field("password", "Password", { type: "password", autoComplete: "new-password" })}
          {field("confirm", "Confirm password", { type: "password", autoComplete: "new-password" })}
        </div>
        {form.password && (
          <meter className="au-meter" min="0" max="4" low="2" high="3" optimum="4" value={strengthOf(form.password)} />
        )}
        <label className="au-check">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
          I accept the <a href="/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>
        </label>

        <button type="submit" className="au-submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
        <p className="au-foot">Already have an account? <Link to="/login">Sign in</Link></p>
      </form>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Register.jsx ═══