/**
 * File: frontend/src/pages/Account.jsx
 * Purpose: Account settings: profile, security, privacy, people, uploads,
 *   purchases and theme.
 */

import { NARRA_API } from "../apiBase";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import { useTheme } from "../context/ThemeContext";
import { updateUserProfile, uploadAvatar } from "../requests";
import PayoutNumberNotice from "../components/PayoutNumberNotice";
import AccountSocial from "../components/AccountSocial";
import { Purchases, Uploads } from "../components/AccountContent";
import EmailVerify from "../components/EmailVerify";
import "./Account.css";

const API_BASE = NARRA_API;
const FORM_TABS = ["Profile", "Security", "Privacy"];
const TABS = [...FORM_TABS, "People", "Content", "Purchases", "Theme"];
const LANGUAGES = [["en", "English"], ["es", "Spanish"], ["fr", "French"], ["de", "German"], ["ja", "Japanese"]];
const TOGGLES = {
  privacySettings: [
    ["showEmail", "Show my email on my profile"],
    ["showFollowers", "Let others see my followers"],
    ["showFollowing", "Let others see who I follow"],
    ["allowMessages", "Allow direct messages"],
    ["allowComments", "Allow comments on my videos"],
    ["allowMentions", "Allow mentions"],
  ],
  notificationPreferences: [
    ["emailComments", "Email me about comments"],
    ["emailNewFollowers", "Email me about new followers"],
    ["emailMessages", "Email me about messages"],
    ["emailLiveStreams", "Email me about live streams"],
    ["pushEnabled", "Push notifications"],
    ["pushComments", "Push: comments"],
    ["pushNewFollowers", "Push: new followers"],
    ["pushMessages", "Push: messages"],
  ],
};

const fullUrl = (url) => (!url ? "" : url.startsWith("http") ? url : `${API_BASE}${url.startsWith("/") ? "" : "/"}${url}`);

async function call(path, token, method = "GET", body) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || "Something went wrong");
  return data;
}

function ThemePicker() {
  const { theme, setTheme, setCustomTheme, presets } = useTheme();
  const [bg, setBg] = useState(theme.bg);
  const [accent, setAccent] = useState(theme.accent);
  return (
    <>
      <div className="ac-row">
        {presets.filter((p) => p.id !== "custom").map((p) => (
          <button type="button" key={p.id} className={theme.id === p.id ? "ac-gold" : ""} onClick={() => setTheme(p)}>
            <span className="ac-swatch" style={{ background: p.accent }} /> {p.label}
          </button>
        ))}
      </div>
      <div className="ac-row">
        <label>Background<input type="color" value={bg} onChange={(e) => setBg(e.target.value)} /></label>
        <label>Accent<input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} /></label>
        <button type="button" onClick={() => setCustomTheme(bg, accent)}>Apply custom colours</button>
      </div>
    </>
  );
}

function Settings({ initial }) {
  const { token, logout, updateUserData } = useAppContext();
  const navigate = useNavigate();
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(() => ({
    ...initial,
    dateOfBirth: initial.dateOfBirth ? String(initial.dateOfBirth).slice(0, 10) : "",
    privacySettings: { ...initial.privacySettings },
    notificationPreferences: { ...initial.notificationPreferences },
  }));
  const [tab, setTab] = useState("Profile");
  const [passwords, setPasswords] = useState({ current: "", next: "", confirm: "", remove: "" });
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ ok: true, text: "" });
  const userId = saved._id || saved.id;

  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const emailChanged = (form.email || "").trim().toLowerCase() !== (saved.email || "").toLowerCase();

  const run = async (work) => {
    if (busy) return;
    setBusy(true);
    setStatus({ ok: true, text: "" });
    try {
      const text = await work();
      setStatus({ ok: true, text: text || "" });
    } catch (err) {
      setStatus({ ok: false, text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      if (passwords.next && passwords.next !== passwords.confirm) throw new Error("New passwords do not match");
      const body = {};
      ["firstName", "lastName", "middleName", "username", "bio", "location", "website", "phoneNumber", "gender"]
        .forEach((key) => { body[key] = form[key] || ""; });
      body.theme = form.theme || "system";
      body.preferredLanguage = form.preferredLanguage || "en";
      body.privacySettings = form.privacySettings;
      body.notificationPreferences = form.notificationPreferences;
      if (!saved.dateOfBirth && form.dateOfBirth) body.dateOfBirth = form.dateOfBirth;
      if (emailChanged) body.email = form.email.trim();
      if (passwords.next) body.newPassword = passwords.next;
      if (emailChanged || passwords.next) body.currentPassword = passwords.current;

      const result = await updateUserProfile(token, body);
      if (!result?.success) throw new Error(result?.message || "Update failed");
      if (result.sessionsRevoked) {
        logout();
        navigate("/login", { state: { message: "Password changed. Please sign in again." } });
        return "";
      }
      setSaved((s) => ({ ...s, ...body, email: form.email }));
      setPasswords((p) => ({ ...p, current: "", next: "", confirm: "" }));
      await updateUserData();
      return "Saved.";
    });
  };

  const changePhoto = (file) =>
    file && run(async () => {
      if (!file.type.startsWith("image/") || file.size > 5 * 1024 * 1024) throw new Error("Choose an image under 5MB");
      const result = await uploadAvatar(token, file);
      setSaved((s) => ({ ...s, avatar: result.avatarUrl }));
      await updateUserData();
      return "Photo updated.";
    });

  const removePhoto = () =>
    run(async () => {
      await call("/api/users/avatar", token, "DELETE");
      setSaved((s) => ({ ...s, avatar: "" }));
      await updateUserData();
      return "Photo removed.";
    });

  const signOutEverywhere = () =>
    window.confirm("Sign out on every device, including this one?") &&
    run(async () => {
      await call("/api/auth/logout-all", token, "POST");
      logout();
      navigate("/login");
    });

  const deleteAccount = () =>
    window.confirm("Delete your account? This cannot be undone from here.") &&
    run(async () => {
      await call("/api/users/me", token, "DELETE", { password: passwords.remove });
      logout();
      navigate("/");
    });

  const field = (key, label, props = {}) => (
    <label>{label}<input value={form[key] || ""} onChange={(e) => set(key, e.target.value)} {...props} /></label>
  );
  const choice = (key, label, options) => (
    <label>
      {label}
      <select value={form[key] || options[0][0]} onChange={(e) => set(key, e.target.value)}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </label>
  );
  const secret = (key, label, autoComplete) => (
    <label>{label}<input type="password" value={passwords[key]} autoComplete={autoComplete} onChange={(e) => setPasswords((p) => ({ ...p, [key]: e.target.value }))} /></label>
  );
  const toggles = (group) =>
    TOGGLES[group].map(([key, label]) => (
      <label className="ac-check" key={key}>
        <input type="checkbox" checked={!!form[group][key]} onChange={(e) => set(group, { ...form[group], [key]: e.target.checked })} />
        {label}
      </label>
    ));

  return (
    <main className="ac">
      <div className="ac-inner">
        <h1>Account</h1>
        <p className="ac-row">
          <Link to={`/profile/${userId}`}>My profile</Link>
          <span>Member since {new Date(saved.createdAt).toLocaleDateString()}</span>
          <span>{saved.followerCount || 0} followers · {saved.followingCount || 0} following · {saved.twinCount || 0} twins</span>
        </p>
        <div className="ac-row">
          {TABS.map((t) => (
            <button type="button" key={t} className={tab === t ? "ac-gold" : ""} onClick={() => setTab(t)}>{t}</button>
          ))}
        </div>
        {status.text && <p className={status.ok ? "ac-ok" : "ac-error"} role="status">{status.text}</p>}

        {tab === "People" && <AccountSocial token={token} userId={userId} />}
        {tab === "Content" && <Uploads token={token} />}
        {tab === "Purchases" && <Purchases token={token} />}
        {tab === "Theme" && <section><ThemePicker /></section>}

        {FORM_TABS.includes(tab) && (
          <form onSubmit={save}>
            {tab === "Profile" && (
              <section>
                <div className="ac-row">
                  <span className="ac-avatar">{saved.avatar && <img src={fullUrl(saved.avatar)} alt="Your photo" />}</span>
                  <label>Change photo<input type="file" accept="image/*" onChange={(e) => changePhoto(e.target.files[0])} disabled={busy} /></label>
                  {saved.avatar && <button type="button" onClick={removePhoto} disabled={busy}>Remove</button>}
                </div>
                {field("firstName", "First name")}
                {field("middleName", "Middle name")}
                {field("lastName", "Last name")}
                {field("username", "Username", { maxLength: 30 })}
                <label>Bio<textarea rows="3" maxLength={500} value={form.bio || ""} onChange={(e) => set("bio", e.target.value)} /></label>
                {field("location", "Location")}
                {field("website", "Website", { type: "url" })}
                {field("phoneNumber", "Phone number", { type: "tel" })}
                <PayoutNumberNotice value={form.phoneNumber || ""} saved={saved.phoneNumber} />
                {field("dateOfBirth", "Date of birth", { type: "date", disabled: !!saved.dateOfBirth })}
                {choice("gender", "Gender", [["", "Prefer not to say"], ["male", "Male"], ["female", "Female"]])}
                {choice("preferredLanguage", "Language", LANGUAGES)}
                {choice("theme", "Light or dark", [["system", "System default"], ["light", "Light"], ["dark", "Dark"]])}
              </section>
            )}

            {tab === "Security" && (
              <section>
                {field("email", "Email", { type: "email" })}
                {secret("next", "New password (leave empty to keep)", "new-password")}
                {secret("confirm", "Confirm new password", "new-password")}
                {(emailChanged || passwords.next) && secret("current", "Current password", "current-password")}
                <EmailVerify key={saved.email} token={token} />
                <button type="button" onClick={signOutEverywhere} disabled={busy}>Sign out on all devices</button>
              </section>
            )}

            {tab === "Privacy" && (
              <section>
                <label>
                  Who can see my profile
                  <select value={form.privacySettings.profileVisibility || "public"} onChange={(e) => set("privacySettings", { ...form.privacySettings, profileVisibility: e.target.value })}>
                    <option value="public">Everyone</option>
                    <option value="followers_only">Followers only</option>
                    <option value="private">Only me</option>
                  </select>
                </label>
                {toggles("privacySettings")}
                {toggles("notificationPreferences")}
              </section>
            )}

            <button type="submit" className="ac-gold" disabled={busy}>{busy ? "Working…" : "Save changes"}</button>
          </form>
        )}

        {tab === "Security" && (
          <section className="ac-danger">
            <h2>Delete account</h2>
            {secret("remove", "Enter your password", "current-password")}
            <button type="button" onClick={deleteAccount} disabled={busy || !passwords.remove}>Delete my account</button>
          </section>
        )}
      </div>
    </main>
  );
}

/** Loads the full profile first, so saving never overwrites fields with blanks. */
export default function Account() {
  const { token } = useAppContext();
  const [profile, setProfile] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!token) return undefined;
    let active = true;
    call("/api/users/me", token)
      .then((res) => active && setProfile(res.data || res.user))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [token]);

  if (!token) return <main className="ac"><Link to="/login">Sign in to manage your account</Link></main>;
  if (!profile) return <main className="ac">{error || "Loading…"}</main>;
  return <Settings initial={profile} />;
}

// ═══ END OF FILE: frontend/src/pages/Account.jsx ═══