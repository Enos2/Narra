/**
 * FILE: frontend/src/components/WalletTopUp.jsx
 * Purpose: The "Add money" card on the Wallet page — adds money to the wallet with
 *   an M-Pesa STK push (the customer gets a PIN prompt on their phone).
 *
 * HOW IT WORKS
 *   1. The user enters an amount and the M-Pesa number to charge (pre-filled with
 *      the number on their profile; it can be a different Safaricom number).
 *   2. We ask the server to start the payment. The server sends the PIN prompt.
 *   3. The card then checks the payment every 3 seconds until it is final:
 *        completed -> the wallet is credited and the parent page refreshes
 *        cancelled -> the user pressed cancel on their phone
 *        failed / expired -> nothing was charged
 *   4. The pending payment id is kept in sessionStorage, so a page refresh while
 *      waiting resumes checking the same payment instead of losing track of it.
 *
 * GOOD TO KNOW
 *   - The server allows only ONE waiting top-up per user. If the user starts a second
 *     one, the server answers with the waiting payment's id and this card simply
 *     resumes checking that one (no double charge is possible).
 *   - Money added this way stays in the wallet for purchases; it cannot be withdrawn
 *     (only money earned from sales can), and the page says so.
 *   - If the user leaves while waiting, a payment they complete on their phone is
 *     still credited automatically by the server.
 */

import { useEffect, useRef, useState } from "react";
import { initiateTopUp, getTopUpStatus } from "../walletRequests";

const POLL_MS = 3000;
const MAX_WAIT_MS = 5.5 * 60 * 1000; // the server expires a prompt after 5 minutes
const RESUME_WINDOW_MS = 6 * 60 * 1000;
const STORAGE_KEY = "narra_topup_pending";
const QUICK_AMOUNTS = [100, 500, 1000, 2000, 5000];
const MAX_POLL_FAILURES = 5;

/* ------------------------------ helpers ------------------------------ */

const formatKes = (n) => `KES ${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

/** 0712345678 / 0112345678 / +254712345678 / 254712345678 / 712345678 -> 254712345678, or null. */
const normalizePhone = (input) => {
  let p = String(input || "").replace(/[\s\-().]/g, "");
  if (p.startsWith("+")) p = p.slice(1);
  if (/^0[17]\d{8}$/.test(p)) p = `254${p.slice(1)}`;
  else if (/^[17]\d{8}$/.test(p)) p = `254${p}`;
  return /^254[17]\d{8}$/.test(p) ? p : null;
};

/** 254712345678 -> 0712***678 (display only). */
const maskPhone = (normalized) => {
  const local = `0${String(normalized || "").slice(3)}`;
  return local.length >= 9 ? `${local.slice(0, 4)}***${local.slice(-3)}` : "";
};

const readPending = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    if (!saved || typeof saved.id !== "string" || Date.now() - Number(saved.at) > RESUME_WINDOW_MS) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return { id: saved.id, amount: Number(saved.amount) || 0, phone: String(saved.phone || "") };
  } catch {
    return null; // storage unavailable (private mode) — resuming is only a convenience
  }
};

const savePending = (id, amount, phone) => {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id, amount, phone, at: Date.now() }));
  } catch {
    /* ignore */
  }
};

const clearPending = () => {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
};

/** Plain-language text for an error from the start-payment call. */
const explainStartError = (err) => {
  switch (err.code) {
    case "NETWORK":
    case "TIMEOUT":
      return "We could not reach the server. Check your connection and try again. If an M-Pesa prompt already arrived on your phone, your balance updates by itself after you pay.";
    case "SESSION_EXPIRED":
      return err.message;
    default:
      if (err.status === 503) return "Adding money is not available right now. Please try again later.";
      return err.message || "Could not start the payment. Please try again.";
  }
};

/* ------------------------------ component ------------------------------ */

export default function WalletTopUp({ token, config, defaultPhone = "", onCompleted }) {
  // Read once: a payment that was waiting before a page refresh.
  const [resume] = useState(readPending);

  const [phase, setPhase] = useState(resume ? "waiting" : "form"); // form | starting | waiting | done
  const [paymentId, setPaymentId] = useState(resume ? resume.id : null);
  const [waitInfo, setWaitInfo] = useState(resume ? { amount: resume.amount, phone: resume.phone } : null);
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(defaultPhone);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [result, setResult] = useState(null); // { tone: "ok" | "bad" | "warn", text }

  const inFlightRef = useRef(false);
  const onCompletedRef = useRef(onCompleted);
  useEffect(() => {
    onCompletedRef.current = onCompleted;
  });

  const min = config?.min ?? 10;
  const max = config?.max ?? 150000;

  /* ------------- check the waiting payment until it is final ------------- */

  useEffect(() => {
    if (phase !== "waiting" || !paymentId) return undefined;

    let stopped = false;
    let busy = false;
    let failures = 0;
    const startedAt = Date.now();
    let timer = null;

    const finish = (tone, text, data) => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      clearPending();
      setResult({ tone, text });
      setPhase("done");
      if (data && onCompletedRef.current) onCompletedRef.current(data);
    };

    const check = async () => {
      if (stopped || busy) return;
      busy = true;
      try {
        const r = await getTopUpStatus(token, paymentId);
        if (stopped) return;
        failures = 0;

        if (r.status === "completed") {
          finish("ok", `${formatKes(r.amount)} was added to your wallet.`, r);
        } else if (r.status === "cancelled") {
          finish("warn", "The payment was cancelled on your phone. You have not been charged.");
        } else if (r.status === "failed" || r.status === "expired") {
          finish("bad", "The payment did not go through. You have not been charged.");
        } else if (Date.now() - startedAt > MAX_WAIT_MS) {
          finish("warn", "We are still waiting for the payment. If you have already paid, your balance will update shortly — use Refresh to check.");
        }
      } catch (err) {
        if (stopped) return;
        if (err.code === "SESSION_EXPIRED") {
          finish("bad", err.message);
        } else if (err.status === 404) {
          finish("bad", "We could not find that payment. Please start again.");
        } else {
          failures += 1;
          if (failures >= MAX_POLL_FAILURES) {
            finish("warn", "We lost connection while checking your payment. If you paid, your balance will update shortly — use Refresh to check.");
          }
        }
      } finally {
        busy = false;
      }
    };

    timer = setInterval(check, POLL_MS);
    check();

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [phase, paymentId, token]);

  /* ------------------------------ start ------------------------------ */

  const amountNum = /^\d{1,9}$/.test(amount) ? Number(amount) : NaN;
  const quick = QUICK_AMOUNTS.filter((a) => a >= min && a <= max);

  const submit = async (e) => {
    e.preventDefault();
    if (inFlightRef.current) return;

    if (!Number.isInteger(amountNum) || amountNum <= 0) return setError("Enter a whole amount in shillings.");
    if (amountNum < min) return setError(`The minimum is ${formatKes(min)}.`);
    if (amountNum > max) return setError(`The maximum is ${formatKes(max)}.`);
    const normalized = normalizePhone(phone);
    if (!normalized) return setError("Enter a valid Safaricom number, e.g. 0712 345 678.");

    inFlightRef.current = true;
    setError(null);
    setNotice(null);
    setPhase("starting");

    try {
      const res = await initiateTopUp(token, { amount: amountNum, phone: normalized });
      savePending(res.paymentId, amountNum, normalized);
      setPaymentId(res.paymentId);
      setWaitInfo({ amount: amountNum, phone: normalized });
      setPhase("waiting");
    } catch (err) {
      if (err.status === 409 && err.data && typeof err.data.paymentId === "string") {
        // The server already has a waiting top-up for this user: keep checking that one.
        savePending(err.data.paymentId, amountNum, normalized);
        setPaymentId(err.data.paymentId);
        setWaitInfo({ amount: amountNum, phone: normalized });
        setNotice("You already have a payment waiting for confirmation — we are checking it now.");
        setPhase("waiting");
      } else {
        setError(explainStartError(err));
        setPhase("form");
      }
    } finally {
      inFlightRef.current = false;
    }
  };

  const stopWaiting = () => {
    clearPending();
    setPaymentId(null);
    setNotice("If you complete the payment on your phone, your balance will update by itself.");
    setPhase("form");
  };

  const reset = () => {
    setResult(null);
    setAmount("");
    setNotice(null);
    setError(null);
    setPaymentId(null);
    setPhase("form");
  };

  /* ------------------------------- views ------------------------------- */

  let body;
  if (!config || !config.enabled) {
    body = <p className="wlt-muted">Adding money is not available right now. Please check back soon.</p>;
  } else if (phase === "waiting") {
    const shownPhone = waitInfo && waitInfo.phone ? maskPhone(waitInfo.phone) : "";
    body = (
      <div className="wlt-waiting" role="status" aria-live="polite">
        <div className="wlt-spinner" aria-hidden="true" />
        <p>
          <strong>Check your phone.</strong> Enter your M-Pesa PIN to pay{" "}
          {waitInfo && waitInfo.amount ? <strong>{formatKes(waitInfo.amount)}</strong> : "the amount"}
          {shownPhone ? ` from ${shownPhone}` : ""}.
        </p>
        {notice && <p className="wlt-small wlt-muted">{notice}</p>}
        <p className="wlt-small wlt-muted">This page updates by itself as soon as the payment is confirmed.</p>
        <button type="button" className="wlt-btn wlt-btn-ghost" onClick={stopWaiting}>
          Stop waiting
        </button>
      </div>
    );
  } else if (phase === "done" && result) {
    body = (
      <div>
        <div className={`wlt-alert wlt-alert-${result.tone}`} role="status" aria-live="polite">
          {result.text}
        </div>
        <button type="button" className="wlt-btn" onClick={reset}>
          {result.tone === "ok" ? "Add more money" : "Try again"}
        </button>
      </div>
    );
  } else {
    body = (
      <form onSubmit={submit} noValidate>
        <label htmlFor="wlt-topup-amount" className="wlt-label">
          Amount to add (KES)
        </label>
        <input
          id="wlt-topup-amount"
          className="wlt-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={`${min} – ${max}`}
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value.replace(/[^\d]/g, "").slice(0, 9));
            setError(null);
          }}
          disabled={phase === "starting"}
        />
        {quick.length > 0 && (
          <div className="wlt-quick" role="group" aria-label="Quick amounts">
            {quick.map((a) => (
              <button
                key={a}
                type="button"
                className="wlt-quick-btn"
                onClick={() => {
                  setAmount(String(a));
                  setError(null);
                }}
                disabled={phase === "starting"}
              >
                {a.toLocaleString("en-US")}
              </button>
            ))}
          </div>
        )}

        <label htmlFor="wlt-topup-phone" className="wlt-label wlt-label-spaced">
          M-Pesa number to charge
        </label>
        <input
          id="wlt-topup-phone"
          className="wlt-input"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0712 345 678"
          value={phone}
          onChange={(e) => {
            setPhone(e.target.value);
            setError(null);
          }}
          disabled={phase === "starting"}
        />
        <p className="wlt-small wlt-muted">
          You will get an M-Pesa prompt on this phone. Minimum {formatKes(min)}, maximum {formatKes(max)}. Money you add can be used to
          buy videos; it cannot be withdrawn.
        </p>

        {notice && <p className="wlt-small wlt-muted">{notice}</p>}
        {error && (
          <div className="wlt-alert wlt-alert-bad" role="alert">
            {error}
          </div>
        )}

        <button type="submit" className="wlt-btn wlt-btn-primary" disabled={phase === "starting"}>
          {phase === "starting" ? "Sending prompt…" : "Send M-Pesa prompt"}
        </button>
      </form>
    );
  }

  return (
    <section className="wlt-card" aria-labelledby="wlt-topup-title">
      <h2 id="wlt-topup-title">Add money</h2>
      {body}
    </section>
  );
}

// ═══ END OF FILE: frontend/src/components/WalletTopUp.jsx ═══