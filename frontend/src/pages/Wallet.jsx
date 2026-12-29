/**
 * FILE: frontend/src/pages/Wallet.jsx
 * Purpose: The creator's wallet — balance, how much can be withdrawn, an "Add money"
 *   card (M-Pesa top-up, see components/WalletTopUp.jsx), a two-step "withdraw to
 *   M-Pesa" flow (amount, then review + password), live status of recent
 *   withdrawals, and the latest wallet activity.
 *
 * HOW A WITHDRAWAL WORKS FROM THIS PAGE
 *   1. The creator enters a whole-shilling amount and taps Continue.
 *   2. A review step shows the amount, the fee, what they will receive and the
 *      (masked) number it goes to. They must type their password to confirm.
 *   3. The request is sent with an Idempotency-Key. ONE key is created per
 *      withdrawal intent and reused if the creator taps again or a bad
 *      connection forces a retry, so the same request can never pay out twice.
 *   4. The server answers at once ("waiting for approval" or "being sent").
 *      The page then refreshes every few seconds until the withdrawal reaches
 *      a final state (sent / failed / declined).
 *
 * SECURITY NOTES
 *   - The password is held in component state only while the review step is
 *     open and is cleared after every attempt. It is never logged or stored.
 *   - The payout always goes to the number saved on the profile; this page
 *     cannot choose a different one.
 *   - Only money earned from sales can be withdrawn; the server enforces it,
 *     this page just explains it.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../context/AppContext";
import { useTheme } from "../context/ThemeContext";
import { getWallet, getWithdrawals, requestWithdrawal, newIdempotencyKey } from "../walletRequests";
import WalletTopUp from "../components/WalletTopUp";
import "./Wallet.css";

const POLL_MS = 5000;

const STATUS = {
  pending_review: { label: "Waiting for approval", tone: "warn" },
  processing: { label: "Sending to M-Pesa", tone: "info" },
  completed: { label: "Sent", tone: "ok" },
  failed: { label: "Failed — money returned", tone: "bad" },
  rejected: { label: "Declined — money returned", tone: "bad" },
};
const IN_PROGRESS = new Set(["pending_review", "processing"]);

const TYPE_LABELS = {
  topup: "Top-up",
  purchase: "Purchase",
  earning: "Sale",
  refund: "Refund",
  adjustment: "Adjustment",
  withdrawal: "Withdrawal",
  withdrawal_refund: "Withdrawal returned",
};

/* ------------------------------ helpers ------------------------------ */

const formatKes = (n) => `KES ${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const formatDate = (value) => {
  if (!value) return "";
  return new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** 0712345678 -> 0712***678 (display only). */
const maskPhone = (value) => {
  const s = String(value || "").replace(/\s+/g, "");
  return s.length >= 9 ? `${s.slice(0, 4)}***${s.slice(-3)}` : "";
};

/** Black text on light accents (white, lime, cyan), white text on dark ones. */
const readableOn = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "#fff";
  const n = parseInt(m[1], 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#000" : "#fff";
};

const toRgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "139, 0, 0";
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

/** Turns an API error into plain-language help for the creator. */
const explainError = (err) => {
  const d = err.data || {};
  switch (err.code) {
    case "PASSWORD_INCORRECT":
      return { text: "That password is not correct.", clearPassword: true };
    case "PASSWORD_REQUIRED":
      return { text: "Enter your password to confirm." };
    case "NOT_WITHDRAWABLE":
      return {
        text: `You can only withdraw money you have earned from sales. You can withdraw up to ${formatKes(d.withdrawable)} right now.`,
        backToForm: true,
      };
    case "INSUFFICIENT_BALANCE":
      return { text: "Your balance is too low for this withdrawal.", backToForm: true };
    case "INVALID_AMOUNT":
      return { text: err.message, backToForm: true };
    case "PHONE_REQUIRED":
      return { text: err.message, needsPhone: true };
    case "DAILY_AMOUNT_LIMIT":
      return {
        text: d.remainingToday > 0 ? `${err.message} You can still withdraw up to ${formatKes(d.remainingToday)} today.` : err.message,
        backToForm: true,
      };
    case "NETWORK":
    case "TIMEOUT":
      return {
        text: "We could not confirm whether your request went through. Check Recent withdrawals below. If it is not there, tap Confirm again — the same request can never be paid twice.",
        recheck: true,
      };
    case "SESSION_EXPIRED":
      return { text: err.message, signIn: true };
    default:
      return { text: err.message || "Something went wrong. Please try again." };
  }
};

/* ---------------------------- small pieces ---------------------------- */

function StatusChip({ status }) {
  const s = STATUS[status] || { label: status, tone: "info" };
  return <span className={`wlt-chip wlt-chip-${s.tone}`}>{s.label}</span>;
}

/* -------------------------------- page -------------------------------- */

export default function Wallet() {
  const { user, token } = useAppContext();
  const { theme } = useTheme();

  const accent = theme?.accent || "#8b0000";
  const cssVars = {
    "--wlt-accent": accent,
    "--wlt-accent-rgb": toRgb(accent),
    "--wlt-on-accent": readableOn(accent),
  };

  const [wallet, setWallet] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [step, setStep] = useState("form"); // "form" | "confirm"
  const [amount, setAmount] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null); // { text, needsPhone?, signIn? }
  const [lastWithdrawal, setLastWithdrawal] = useState(null); // what the server answered for the withdrawal just started here
  const [lastMessage, setLastMessage] = useState("");

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false); // blocks a double tap before React re-renders
  const keyRef = useRef(null); // { key, amount } — one idempotency key per withdrawal intent
  const passwordRef = useRef(null);

  const wd = wallet?.withdrawal || null;
  const phoneNumber = user?.phoneNumber || "";
  const maskedPhone = maskPhone(phoneNumber);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(
    async ({ quiet = false } = {}) => {
      if (!token) return;
      if (!quiet) setLoading(true);
      try {
        const [w, h] = await Promise.all([getWallet(token), getWithdrawals(token, { page: 1, limit: 10 })]);
        if (!mountedRef.current) return;
        setWallet(w);
        setHistory(Array.isArray(h.items) ? h.items : []);
        setLoadError(null);
      } catch (err) {
        if (mountedRef.current && !quiet) setLoadError(err.message || "Could not load your wallet.");
      } finally {
        if (mountedRef.current && !quiet) setLoading(false);
      }
    },
    [token]
  );

  // First load. State is only set after the data arrives (never synchronously inside the effect).
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    Promise.all([getWallet(token), getWithdrawals(token, { page: 1, limit: 10 })])
      .then(([w, h]) => {
        if (cancelled) return;
        setWallet(w);
        setHistory(Array.isArray(h.items) ? h.items : []);
        setLoadError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err.message || "Could not load your wallet.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

  // While anything is waiting or being sent, check again every few seconds.
  const hasInProgress = history.some((w) => IN_PROGRESS.has(w.status));
  useEffect(() => {
    if (!hasInProgress) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") refresh({ quiet: true });
    }, POLL_MS);
    return () => clearInterval(id);
  }, [hasInProgress, refresh]);

  // Move focus to the password box when the review step opens.
  useEffect(() => {
    if (step === "confirm" && passwordRef.current) passwordRef.current.focus();
  }, [step]);

  /* ------------------------- amount + validation ------------------------- */

  const amountNum = /^\d{1,9}$/.test(amount) ? Number(amount) : NaN;
  const fee = wd ? wd.fee : 0;
  const net = Number.isFinite(amountNum) ? Math.max(0, amountNum - fee) : 0;

  const validateAmount = () => {
    if (!wd) return "Wallet is still loading.";
    if (!Number.isInteger(amountNum) || amountNum <= 0) return "Enter a whole amount in shillings.";
    if (amountNum < wd.min) return `The minimum withdrawal is ${formatKes(wd.min)}.`;
    if (amountNum > wd.max) return `The maximum for one withdrawal is ${formatKes(wd.max)}.`;
    if (amountNum > wd.withdrawable) {
      return `You can withdraw up to ${formatKes(wd.withdrawable)}. Only money earned from sales can be withdrawn.`;
    }
    return null;
  };

  const onAmountChange = (e) => {
    setAmount(e.target.value.replace(/[^\d]/g, "").slice(0, 9));
    setFormError(null);
  };

  const withdrawAll = () => {
    if (!wd) return;
    setAmount(String(Math.min(wd.withdrawable, wd.max)));
    setFormError(null);
  };

  const goToReview = (e) => {
    e.preventDefault();
    const problem = validateAmount();
    if (problem) {
      setFormError({ text: problem });
      return;
    }
    if (!phoneNumber) {
      setFormError({ text: "Add your M-Pesa phone number to your profile before withdrawing.", needsPhone: true });
      return;
    }
    setLastWithdrawal(null);
    setFormError(null);
    setStep("confirm");
  };

  const backToForm = () => {
    setPassword("");
    setFormError(null);
    setStep("form");
  };

  /* ------------------------------- submit ------------------------------- */

  const confirm = async (e) => {
    e.preventDefault();
    if (inFlightRef.current) return;
    if (!password) {
      setFormError({ text: "Enter your password to confirm." });
      return;
    }

    // One key per intent: same amount -> same key (a retry can never double pay);
    // a different amount is a different intent -> new key.
    if (!keyRef.current || keyRef.current.amount !== amountNum) {
      keyRef.current = { key: newIdempotencyKey(), amount: amountNum };
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setFormError(null);

    try {
      const res = await requestWithdrawal(token, {
        amount: amountNum,
        password,
        idempotencyKey: keyRef.current.key,
      });
      keyRef.current = null; // finished: the next withdrawal gets a fresh key
      if (!mountedRef.current) return;

      setPassword("");
      setAmount("");
      setStep("form");
      setLastWithdrawal(res.withdrawal);
      setLastMessage(res.message || "");
      setWallet((w) => (w ? { ...w, balance: res.balance } : w));
      setHistory((h) => [res.withdrawal, ...h.filter((x) => x.id !== res.withdrawal.id)].slice(0, 10));
      refresh({ quiet: true });
    } catch (err) {
      if (!mountedRef.current) return;
      const info = explainError(err);
      setFormError(info);
      setPassword("");
      if (info.backToForm) setStep("form");
      if (info.recheck) refresh({ quiet: true });
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setSubmitting(false);
    }
  };

  /* -------------------------------- views -------------------------------- */

  // Prefer the fresher copy from the refreshed list, but never lose the server's own answer.
  const latest = lastWithdrawal ? history.find((w) => w.id === lastWithdrawal.id) || lastWithdrawal : null;

  const formErrorBox = formError && (
    <div className="wlt-alert wlt-alert-bad" role="alert">
      {formError.text}
      {formError.needsPhone && (
        <>
          {" "}
          <Link to="/account">Open Account Settings</Link>
        </>
      )}
      {formError.signIn && (
        <>
          {" "}
          <Link to="/login">Sign in</Link>
        </>
      )}
    </div>
  );

  return (
    <div className="wlt-page" style={cssVars}>
      <div className="wlt-stroke wlt-stroke-top" />
      <div className="wlt-content">
        <header className="wlt-header">
          <h1>Wallet</h1>
          <button type="button" className="wlt-btn wlt-btn-ghost" onClick={() => refresh()} disabled={loading}>
            Refresh
          </button>
        </header>

        {loading && !wallet ? (
          <div className="wlt-card wlt-center" aria-busy="true">
            <div className="wlt-spinner" />
            <p>Loading your wallet…</p>
          </div>
        ) : loadError && !wallet ? (
          <div className="wlt-card wlt-center">
            <p className="wlt-error-text">{loadError}</p>
            <button type="button" className="wlt-btn" onClick={() => refresh()}>
              Try again
            </button>
          </div>
        ) : (
          <>
            {/* ---------- balances ---------- */}
            <section className="wlt-stats" aria-label="Balances">
              <div className="wlt-stat">
                <span className="wlt-stat-label">Wallet balance</span>
                <strong className="wlt-stat-value">{formatKes(wallet.balance)}</strong>
              </div>
              <div className="wlt-stat wlt-stat-primary">
                <span className="wlt-stat-label">Available to withdraw</span>
                <strong className="wlt-stat-value">{formatKes(wd ? wd.withdrawable : 0)}</strong>
              </div>
              <div className="wlt-stat">
                <span className="wlt-stat-label">Lifetime earnings</span>
                <strong className="wlt-stat-value">{formatKes(wallet.lifetimeEarnings)}</strong>
              </div>
            </section>
            <p className="wlt-hint">
              Only money you have earned from sales can be withdrawn. Money you added to your wallet stays there for purchases.
            </p>

            {wd?.clearing > 0 && (
              <div className="wlt-alert wlt-alert-info" role="status">
                <strong>{formatKes(wd.clearing)} is still on hold.</strong>
                <p>
                  Earnings can be withdrawn {wd.holdDays} days after each sale or tip.
                  {wd.clearsAt && ` The next amount clears on ${new Date(wd.clearsAt).toLocaleDateString("en-KE", { day: "numeric", month: "long" })}.`}
                </p>
              </div>
            )}

            {/* ---------- result of the withdrawal just started ---------- */}
            {latest && (
              <div className={`wlt-alert wlt-alert-${STATUS[latest.status]?.tone || "info"}`} role="status" aria-live="polite">
                <div className="wlt-result-top">
                  <strong>{formatKes(latest.amount)} withdrawal</strong>
                  <StatusChip status={latest.status} />
                </div>
                <p>{latest.status === "completed" ? "Your withdrawal was sent to your M-Pesa." : lastMessage || STATUS[latest.status]?.label}</p>
                {latest.status === "pending_review" && (
                  <p className="wlt-small">
                    We review a first withdrawal, large amounts and a new payout number to keep your money safe. You will get a
                    notification as soon as it is decided.
                  </p>
                )}
                {latest.mpesaReceipt && <p className="wlt-small">M-Pesa receipt: {latest.mpesaReceipt}</p>}
                <button type="button" className="wlt-link-btn" onClick={() => setLastWithdrawal(null)}>
                  Dismiss
                </button>
              </div>
            )}

            {/* ---------- add money (M-Pesa top-up) ---------- */}
            <WalletTopUp
              token={token}
              config={wallet.topUp}
              defaultPhone={phoneNumber}
              onCompleted={() => refresh({ quiet: true })}
            />

            {/* ---------- withdraw ---------- */}
            <section className="wlt-card" aria-labelledby="wlt-withdraw-title">
              <h2 id="wlt-withdraw-title">Withdraw to M-Pesa</h2>

              {!wd || !wd.enabled ? (
                <p className="wlt-muted">Withdrawals are not available right now. Please check back soon.</p>
              ) : step === "form" ? (
                <form onSubmit={goToReview} noValidate>
                  <label htmlFor="wlt-amount" className="wlt-label">
                    Amount to withdraw (KES)
                  </label>
                  <div className="wlt-amount-row">
                    <input
                      id="wlt-amount"
                      className="wlt-input"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder={`${wd.min} – ${Math.min(wd.max, Math.max(wd.withdrawable, wd.min))}`}
                      value={amount}
                      onChange={onAmountChange}
                      aria-describedby="wlt-amount-help"
                    />
                    <button type="button" className="wlt-btn wlt-btn-ghost" onClick={withdrawAll} disabled={wd.withdrawable < wd.min}>
                      Withdraw all
                    </button>
                  </div>
                  <p id="wlt-amount-help" className="wlt-small wlt-muted">
                    Minimum {formatKes(wd.min)}, maximum {formatKes(wd.max)} per withdrawal, up to {wd.dailyCount} per day.
                    {wd.fee > 0 ? ` A fee of ${formatKes(wd.fee)} applies.` : ""}
                  </p>

                  {Number.isFinite(amountNum) && amountNum > 0 && (
                    <p className="wlt-receive">
                      You will receive <strong>{formatKes(net)}</strong>
                    </p>
                  )}

                  <p className="wlt-small wlt-muted">
                    {phoneNumber ? (
                      <>
                        Sent to the M-Pesa number on your profile: <strong>{maskedPhone || phoneNumber}</strong>.{" "}
                        <Link to="/account">Change number</Link>. If you recently changed it, your next withdrawal will wait for approval.
                      </>
                    ) : (
                      <>
                        You have no phone number on your profile. <Link to="/account">Add your M-Pesa number</Link> to withdraw.
                      </>
                    )}
                  </p>

                  {formErrorBox}

                  <button type="submit" className="wlt-btn wlt-btn-primary" disabled={wd.withdrawable < wd.min}>
                    Continue
                  </button>
                  {wd.withdrawable < wd.min && (
                    <p className="wlt-small wlt-muted">
                      You can withdraw once you have earned at least {formatKes(wd.min)} from sales.
                    </p>
                  )}
                </form>
              ) : (
                <form onSubmit={confirm} noValidate>
                  <h3 className="wlt-review-title">Review your withdrawal</h3>
                  <dl className="wlt-review">
                    <div>
                      <dt>Amount</dt>
                      <dd>{formatKes(amountNum)}</dd>
                    </div>
                    <div>
                      <dt>Fee</dt>
                      <dd>{formatKes(fee)}</dd>
                    </div>
                    <div className="wlt-review-total">
                      <dt>You receive</dt>
                      <dd>{formatKes(net)}</dd>
                    </div>
                    <div>
                      <dt>Sent to</dt>
                      <dd>M-Pesa {maskedPhone || phoneNumber}</dd>
                    </div>
                  </dl>

                  <label htmlFor="wlt-password" className="wlt-label">
                    Enter your password to confirm
                  </label>
                  <input
                    id="wlt-password"
                    ref={passwordRef}
                    className="wlt-input"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setFormError(null);
                    }}
                    disabled={submitting}
                  />

                  {formErrorBox}

                  <div className="wlt-actions">
                    <button type="button" className="wlt-btn wlt-btn-ghost" onClick={backToForm} disabled={submitting}>
                      Back
                    </button>
                    <button type="submit" className="wlt-btn wlt-btn-primary" disabled={submitting}>
                      {submitting ? "Sending…" : "Confirm withdrawal"}
                    </button>
                  </div>
                </form>
              )}
            </section>

            {/* ---------- recent withdrawals ---------- */}
            <section className="wlt-card" aria-labelledby="wlt-history-title">
              <h2 id="wlt-history-title">Recent withdrawals</h2>
              {history.length === 0 ? (
                <p className="wlt-muted">No withdrawals yet.</p>
              ) : (
                <ul className="wlt-list">
                  {history.map((w) => (
                    <li key={w.id} className="wlt-row">
                      <div className="wlt-row-main">
                        <strong>{formatKes(w.amount)}</strong>
                        <span className="wlt-small wlt-muted">
                          {formatDate(w.createdAt)} · M-Pesa {w.phone}
                        </span>
                        {w.mpesaReceipt && <span className="wlt-small wlt-muted">Receipt {w.mpesaReceipt}</span>}
                      </div>
                      <StatusChip status={w.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {/* ---------- activity ---------- */}
            <section className="wlt-card" aria-labelledby="wlt-activity-title">
              <h2 id="wlt-activity-title">Recent activity</h2>
              {!wallet.transactions || wallet.transactions.length === 0 ? (
                <p className="wlt-muted">Nothing here yet.</p>
              ) : (
                <ul className="wlt-list">
                  {wallet.transactions.map((t) => (
                    <li key={t.id} className="wlt-row">
                      <div className="wlt-row-main">
                        <strong>{TYPE_LABELS[t.type] || "Activity"}</strong>
                        <span className="wlt-small wlt-muted">
                          {t.description} · {formatDate(t.createdAt)}
                        </span>
                      </div>
                      <span className={t.amount < 0 ? "wlt-amount-out" : "wlt-amount-in"}>
                        {t.amount < 0 ? "−" : "+"}
                        {formatKes(Math.abs(t.amount))}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}

// ═══ END OF FILE: frontend/src/pages/Wallet.jsx ═══