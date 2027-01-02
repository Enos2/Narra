/**
 * File: scripts/add-legal.mjs
 * Purpose: Adds /terms and /privacy pages and links them from sign-up. These are
 *   DRAFTS: have a Kenyan lawyer review them. Run from the project root:
 *   node scripts/add-legal.mjs, then node scripts/fix-theme.mjs for Light Mode.
 *   Safe to run more than once. It never overwrites an edited Legal.jsx.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, () => replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved. Send me this message.`);
  pending.set(file, next);
};

const PAGE = "frontend/src/pages/Legal.jsx";
if (!fs.existsSync(PAGE)) {
  pending.set(PAGE, `/**
 * File: frontend/src/pages/Legal.jsx
 * Purpose: Terms of Use and Privacy Policy. DRAFT: fill in the three details
 *   below and have a lawyer review the text before launch.
 */

import { Link } from "react-router-dom";
import "./Legal.css";

const OPERATOR = ""; // the person or company that runs Narra
const CONTACT = ""; // e-mail address for questions and privacy requests
const UPDATED = ""; // date you publish, e.g. "15 January 2027"

const TERMS = [
  ["Who can use Narra", "You must be at least 13. If you are under 18, you need a parent or guardian's permission. Give true details and keep your password private. You are responsible for what happens on your account."],
  ["Your content", "You keep ownership of what you upload or stream. You give Narra permission to store, process and show it so the service can work. Upload only work you own or have permission to use."],
  ["What is not allowed", "No sexual content involving children, ever. No threats, hate, harassment, non-consensual intimate images, fraud, stolen work, or anything illegal. Do not try to break or abuse the service."],
  ["Moderation", "We may review, restrict or remove content and suspend accounts that break these terms. You can report content, and creators can appeal some decisions."],
  ["Money", "Wallet amounts are in Kenya shillings. Top-ups are for purchases and tips. Creators can withdraw eligible earnings after a holding period. Narra keeps a platform fee from sales and tips. Withdrawals may be checked or delayed to prevent fraud. For a wrong charge, contact us."],
  ["Availability", "We try to keep Narra working but cannot promise it will never be interrupted or lose data. Keep your own copy of your work. Nothing here removes rights the law gives you."],
  ["Ending your account", "You can delete your account in Account settings. We may keep records the law requires, such as payment records."],
  ["Law", "These terms are governed by the laws of Kenya."],
];

const PRIVACY = [
  ["What we collect", "Your name, username, e-mail, date of birth and gender; anything you add to your profile, such as a photo or phone number; your uploads, streams, comments and messages; what you watch, like and follow; purchases, tips and M-Pesa phone numbers; reports you send; and technical data such as your IP address."],
  ["Why we use it", "To run your account and the service, take payments, apply age limits, keep people safe, prevent fraud and meet legal duties. Some of this is needed for our agreement with you, some by law, and some for our legitimate interest in keeping Narra secure."],
  ["Who receives it", "Service providers that help us run Narra: hosting and database providers, Cloudinary for media, an e-mail provider, and Safaricom for M-Pesa. Authorities when the law requires it. We do not sell your personal data."],
  ["Outside Kenya", "Some providers store data in other countries."],
  ["On your device", "We store your sign-in session, display choices and some chat history in your browser."],
  ["How long we keep it", "While your account is open, and afterwards only as long as needed for safety, disputes or the law. Videos you move to trash are removed after 30 days."],
  ["Your rights", "You may ask to see, correct or delete your data, object to some uses, or take a copy of it. Contact us. You may also complain to the Office of the Data Protection Commissioner of Kenya."],
  ["Children", "Anyone under 18 needs a parent or guardian's consent. A parent or guardian can contact us to see or delete a child's data."],
];

export default function Legal({ kind }) {
  const privacy = kind === "privacy";
  const missing = !OPERATOR || !CONTACT || !UPDATED;
  return (
    <main className="lg">
      <article>
        <h1>{privacy ? "Privacy Policy" : "Terms of Use"}</h1>
        {missing ? (
          <p className="lg-draft">Draft. The operator's name, contact address and date have not been added yet.</p>
        ) : (
          <p className="lg-meta">{OPERATOR} · {CONTACT} · Updated {UPDATED}</p>
        )}
        {(privacy ? PRIVACY : TERMS).map(([title, text]) => (
          <section key={title}>
            <h2>{title}</h2>
            <p>{text}</p>
          </section>
        ))}
        <p><Link to={privacy ? "/terms" : "/privacy"}>Read the {privacy ? "Terms of Use" : "Privacy Policy"}</Link></p>
      </article>
    </main>
  );
}

// ═══ END OF FILE: frontend/src/pages/Legal.jsx ═══
`);
}
pending.set("frontend/src/pages/Legal.css", `/**
 * File: frontend/src/pages/Legal.css
 * Purpose: Terms and privacy page styles.
 */

.lg { min-height: 100vh; padding: 96px 1.2rem 4rem; background: var(--theme-bg, #111110); color: #f3f0e9; }
.lg article { max-width: 720px; margin: 0 auto; line-height: 1.7; }
.lg h1 { margin: 0 0 0.5rem; font-size: clamp(2rem, 6vw, 3rem); }
.lg h2 { margin: 2rem 0 0.4rem; font-size: 1.15rem; }
.lg p { margin: 0; color: #a5a19a; }
.lg a { color: #ff5a1f; display: inline-block; margin-top: 2rem; }
.lg .lg-draft { padding: 0.7rem 1rem; border: 1px solid #ff5a1f; color: #f3f0e9; }

/* ═══ END OF FILE: frontend/src/pages/Legal.css ═══ */
`);

const APP = "frontend/src/App.jsx";
change(APP, 'const Hub = lazy(() => import("./pages/Hub"));', 'const Hub = lazy(() => import("./pages/Hub"));\nconst Legal = lazy(() => import("./pages/Legal"));', "./pages/Legal");
change(APP, '<Route path="hub" element={<Hub />} />', '<Route path="hub" element={<Hub />} />\n                          <Route path="terms" element={<Legal kind="terms" />} />\n                          <Route path="privacy" element={<Legal kind="privacy" />} />', 'path="privacy"');
change("frontend/src/pages/Register.jsx", "I accept the Terms and Privacy Policy",
  'I accept the <a href="/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a>', 'href="/privacy"');

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log("Terms and Privacy pages added.");

// ═══ END OF FILE: scripts/add-legal.mjs ═══