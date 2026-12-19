/**
 * FILE: frontend/src/components/PayoutNumberNotice.jsx
 * Purpose: A short, live hint shown under the "Phone Number" field in Account Settings.
 *   The phone number on the profile is also where M-Pesa withdrawals are paid, so the
 *   user should know what changing it means BEFORE they save:
 *
 *     empty                 -> "Add your M-Pesa number to receive withdrawals."
 *     not a Safaricom number-> "Use a Safaricom number (like 0712 345 678) ..." (not blocking:
 *                              people abroad may keep another number for contact purposes)
 *     changed to a valid one-> a warning that the next withdrawal to the new number waits for
 *                              admin approval (the server enforces this; see walletService.js)
 *     unchanged, valid      -> "Your withdrawals are paid to this M-Pesa number."
 *
 *   The same number written differently (0712345678 / +254 712 345 678) counts as
 *   unchanged, so no false warning appears.
 */

import "./PayoutNumberNotice.css";

/** 0712345678 / 0112345678 / +254712345678 / 254712345678 / 712345678 -> 254712345678, or null. */
const normalizePhone = (input) => {
  let p = String(input || "").replace(/[\s\-().]/g, "");
  if (p.startsWith("+")) p = p.slice(1);
  if (/^0[17]\d{8}$/.test(p)) p = `254${p.slice(1)}`;
  else if (/^[17]\d{8}$/.test(p)) p = `254${p}`;
  return /^254[17]\d{8}$/.test(p) ? p : null;
};

export default function PayoutNumberNotice({ value, saved }) {
  const typed = String(value || "").trim();
  const was = String(saved || "").trim();
  const typedNorm = normalizePhone(typed);
  const wasNorm = normalizePhone(was);

  const unchanged = typedNorm && wasNorm ? typedNorm === wasNorm : typed === was;

  let tone = "info";
  let text;

  if (!typed) {
    text = "Add your M-Pesa number to receive withdrawals.";
  } else if (!typedNorm) {
    tone = "warn";
    text = "Use a Safaricom number (like 0712 345 678) to receive M-Pesa withdrawals.";
  } else if (unchanged) {
    text = "Your withdrawals are paid to this M-Pesa number.";
  } else if (wasNorm) {
    tone = "warn";
    text =
      "You are changing the number your withdrawals are paid to. For your security, your next withdrawal to a new number waits for admin approval before it is sent.";
  } else {
    text = "This will be the M-Pesa number your withdrawals are paid to.";
  }

  return (
    <p className={`pnn pnn-${tone}`} role="status" aria-live="polite">
      {text}
    </p>
  );
}

// ═══ END OF FILE: frontend/src/components/PayoutNumberNotice.jsx ═══