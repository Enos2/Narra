/**
 * File: scripts/fix-verify.mjs
 * Purpose: Adds "Verify your email" to Account → Security. Run from the project
 *   root: node scripts/fix-verify.mjs
 *   Safe to run more than once.
 */

import fs from "node:fs";

fs.writeFileSync("frontend/src/components/EmailVerify.jsx", `/**
 * File: frontend/src/components/EmailVerify.jsx
 * Purpose: Confirm the account's e-mail address with a 6-digit code.
 */

import { useEffect, useState } from "react";

const API_BASE = (import.meta.env.VITE_API_URL || "http://localhost:10000").replace(/\\/api\\/?$/, "");

export default function EmailVerify({ token }) {
  const [state, setState] = useState("loading"); // loading | unverified | sent | verified
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const call = async (path, body) => {
    const res = await fetch(\`\${API_BASE}/api/auth/email/\${path}\`, {
      method: body ? "POST" : "GET",
      headers: { Authorization: \`Bearer \${token}\`, ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Something went wrong");
    return data;
  };

  useEffect(() => {
    let active = true;
    fetch(\`\${API_BASE}/api/auth/email/status\`, { headers: { Authorization: \`Bearer \${token}\` } })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error("unavailable"))))
      .then((data) => active && setState(data.verified ? "verified" : "unverified"))
      .catch(() => active && setState("unverified"));
    return () => {
      active = false;
    };
  }, [token]);

  const run = async (work) => {
    setBusy(true);
    setMessage("");
    try {
      await work();
    } catch (err) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  const send = () =>
    run(async () => {
      const data = await call("send-code", {});
      setState(data.verified ? "verified" : "sent");
      if (!data.verified) setMessage("Code sent. Check your email.");
    });

  const confirm = () =>
    run(async () => {
      await call("verify", { code });
      setState("verified");
    });

  if (state === "loading") return null;
  if (state === "verified") return <p role="status">✓ Your email is verified.</p>;

  return (
    <div className="ac-row">
      <span>Your email is not verified.</span>
      <button type="button" onClick={send} disabled={busy}>{state === "sent" ? "Send again" : "Send code"}</button>
      {state === "sent" && (
        <>
          <input value={code} inputMode="numeric" maxLength={6} placeholder="6-digit code" aria-label="Verification code"
            onChange={(e) => setCode(e.target.value.replace(/\\D/g, ""))}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (code.length === 6) confirm(); } }} />
          <button type="button" className="ac-gold" onClick={confirm} disabled={busy || code.length !== 6}>Verify</button>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}

// ═══ END OF FILE: frontend/src/components/EmailVerify.jsx ═══
`);

const file = "frontend/src/pages/Account.jsx";
const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
if (!text.includes("<EmailVerify")) {
  const button = /( *)<button type="button" onClick=\{signOutEverywhere\}/;
  if (!button.test(text) || !text.includes('import "./Account.css";')) {
    throw new Error("Could not find the Security section in Account.jsx.");
  }
  fs.writeFileSync(file, text
    .replace('import "./Account.css";', 'import EmailVerify from "../components/EmailVerify";\nimport "./Account.css";')
    .replace(button, (match, space) => `${space}<EmailVerify key={saved.email} token={token} />\n${match}`));
}
console.log("Email verification added under Account → Security.");

// ═══ END OF FILE: scripts/fix-verify.mjs ═══