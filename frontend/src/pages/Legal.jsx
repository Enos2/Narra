/**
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
