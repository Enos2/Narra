/**
 * FILE: frontend/src/pages/Admin/AdminWithdrawals.jsx
 * Purpose: Admin review queue for creator withdrawals (M-Pesa cash-outs).
 *
 *   WHO SEES WHAT
 *     platform admin + super admin : the queue; approve / decline requests
 *     super admin only             : settle a flagged payout ("sent" / "not sent")
 *     support admin                : no access (the server answers 403, the page says so)
 *
 *   WHAT EACH ACTION DOES (all enforced by the server, this page only guides)
 *     Approve  - the payout is sent to the creator's M-Pesa number.
 *     Decline  - the money is returned to the creator's wallet. A note is required;
 *                it is kept in the audit log and is NOT shown to the creator.
 *     Settle   - for a payout whose outcome is unknown (timeout / no result).
 *                After checking the M-Pesa portal, the super admin records either
 *                "NOT sent" (the creator is refunded) or "sent" + the M-Pesa receipt.
 *
 *   SAFETY
 *     - One action at a time; buttons are disabled while a request is running.
 *     - Every decision needs an explicit confirm step that repeats the amount and
 *       the number the money goes to.
 *     - The list refreshes by itself every 20 seconds, so two admins do not work
 *       on stale data; if someone else already decided, the server's answer is
 *       shown and the list reloads.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useAppContext } from "../../context/AppContext";
import {
  adminListWithdrawals,
  adminApproveWithdrawal,
  adminRejectWithdrawal,
  adminResolveWithdrawal,
} from "../../walletRequests";
import "./AdminWithdrawals.css";

const PAGE_SIZE = 20;
const REFRESH_MS = 20000;
const NOTE_MIN = 5;
const RECEIPT_RE = /^[A-Z0-9]{8,20}$/;

const TABS = [
  { id: "review", label: "Needs approval", query: { status: "pending_review" } },
  { id: "flagged", label: "Flagged", query: { flagged: true } },
  { id: "processing", label: "Sending", query: { status: "processing" } },
  { id: "completed", label: "Sent", query: { status: "completed" } },
  { id: "failed", label: "Failed", query: { status: "failed" } },
  { id: "rejected", label: "Declined", query: { status: "rejected" } },
  { id: "all", label: "All", query: {} },
];

const EMPTY_TEXT = {
  review: "Nothing is waiting for approval.",
  flagged: "No withdrawals need a check.",
  processing: "No withdrawals are being sent right now.",
  completed: "No completed withdrawals yet.",
  failed: "No failed withdrawals.",
  rejected: "No declined withdrawals.",
  all: "No withdrawals yet.",
};

const STATUS = {
  pending_review: { label: "Waiting for approval", tone: "warn" },
  processing: { label: "Sending", tone: "info" },
  completed: { label: "Sent", tone: "ok" },
  failed: { label: "Failed", tone: "bad" },
  rejected: { label: "Declined", tone: "bad" },
};

const REASON_LABELS = {
  large_amount: "Large amount",
  first_withdrawal: "First withdrawal",
  new_phone_number: "New payout number",
  payout_timeout: "Safaricom timed out",
  payout_outcome_unknown: "Payout outcome unknown",
  no_result_received: "No result from Safaricom",
  amount_mismatch: "Paid amount differs",
  phone_mismatch: "Paid number differs",
  duplicate_receipt: "Receipt already used",
  success_after_refund: "Paid AFTER refund",
};

/* ------------------------------ helpers ------------------------------ */

const formatKes = (n) => `KES ${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    : "—";

const timeAgo = (value) => {
  const mins = Math.floor((Date.now() - new Date(value).getTime()) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
};

const reasonList = (value) =>
  String(value || "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
    .map((r) => ({ key: r, label: REASON_LABELS[r] || "Needs a check" }));

const toRgb = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return "255, 215, 0";
  const n = parseInt(m[1], 16);
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
};

const ROLE_ACCENT = { superadmin: "#FFD700", platformadmin: "#3B82F6" };

/** Plain-language help for an API error. `refresh` = the list is probably out of date. */
const explainError = (err) => {
  switch (err.code) {
    case "SUPERADMIN_REQUIRED":
      return { text: "A withdrawal this size needs a super admin to approve it." };
    case "SELF_APPROVAL":
      return { text: "You cannot approve your own withdrawal." };
    case "NOT_PENDING":
      return { text: "Someone has already decided this withdrawal. The list was refreshed.", refresh: true };
    case "NOT_FLAGGED":
      return { text: "This withdrawal was already settled. The list was refreshed.", refresh: true };
    case "NOTE_REQUIRED":
    case "RECEIPT_REQUIRED":
    case "DUPLICATE_RECEIPT":
    case "INVALID_OUTCOME":
      return { text: err.message };
    case "SESSION_EXPIRED":
      return { text: "Your session has expired. Please sign in again." };
    case "NETWORK":
    case "TIMEOUT":
      return { text: "Could not confirm whether it went through. The list was refreshed — check it before trying again.", refresh: true };
    default:
      return err.status === 403
        ? { text: "You do not have permission to do this." }
        : { text: err.message || "Something went wrong. Please try again." };
  }
};

/* ---------------------------- one withdrawal ---------------------------- */

function WithdrawalCard({ item, role, busy, onAct }) {
  const [mode, setMode] = useState(null); // null | "approve" | "reject" | "resolve"
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState("failed"); // resolve: "failed" (not sent) | "completed" (sent)
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");

  const status = STATUS[item.status] || { label: item.status, tone: "info" };
  const reasons = reasonList(item.reviewReason);
  const waiting = item.status === "pending_review";
  const flagged = item.reviewRequired && !waiting;
  const canResolve = item.status === "processing" && item.reviewRequired;
  const isSuper = role === "superadmin";
  const newNumber = Boolean(item.lastPaidPhone) && item.lastPaidPhone !== item.phone;
  const paidAfterRefund = /success_after_refund/.test(item.reviewReason || "");

  const open = (m) => {
    setMode(m);
    setError("");
    setNote("");
    setReceipt("");
    setOutcome("failed");
  };
  const close = () => {
    setMode(null);
    setError("");
  };

  const submit = async (e) => {
    e.preventDefault();
    const text = note.trim();
    const code = receipt.trim().toUpperCase();

    if (mode === "reject" && text.length < NOTE_MIN) return setError(`Write a short note (at least ${NOTE_MIN} characters) explaining why.`);
    if (mode === "resolve") {
      if (text.length < NOTE_MIN) return setError(`Write a short note (at least ${NOTE_MIN} characters) explaining how you checked.`);
      if (outcome === "completed" && !RECEIPT_RE.test(code)) return setError("Enter the M-Pesa receipt number (8–20 letters and digits).");
    }

    setError("");
    const result = await onAct(mode, item, { note: text, outcome, receipt: code });
    if (result.ok) close();
    else setError(result.error);
  };

  const copy = (value) => {
    if (navigator.clipboard && value) navigator.clipboard.writeText(value).catch(() => {});
  };

  return (
    <li className={`awq-card${flagged ? " awq-card-flagged" : ""}`}>
      <div className="awq-card-top">
        <div>
          <strong className="awq-amount">{formatKes(item.amount)}</strong>
          <span className="awq-sub">
            creator receives {formatKes(item.netAmount)} (fee {formatKes(item.fee)})
          </span>
        </div>
        <div className="awq-card-meta">
          <span className={`awq-chip awq-chip-${status.tone}`}>{status.label}</span>
          <span className="awq-time" title={formatDate(item.createdAt)}>
            {timeAgo(item.createdAt)}
          </span>
        </div>
      </div>

      {reasons.length > 0 && (
        <div className="awq-reasons">
          {reasons.map((r) => (
            <span key={r.key} className={`awq-reason${flagged ? " awq-reason-flag" : ""}`}>
              {r.label}
            </span>
          ))}
        </div>
      )}

      <dl className="awq-grid">
        <div>
          <dt>Creator</dt>
          <dd>
            <Link to={`/admin/users/${item.user}`}>View profile</Link>
          </dd>
        </div>
        <div>
          <dt>Pay to</dt>
          <dd className={newNumber ? "awq-warn-text" : ""}>{item.phone}</dd>
        </div>
        {newNumber && (
          <div>
            <dt>Last paid to</dt>
            <dd>{item.lastPaidPhone}</dd>
          </div>
        )}
        <div>
          <dt>Requested</dt>
          <dd>{formatDate(item.createdAt)}</dd>
        </div>
        {item.requestIp && (
          <div>
            <dt>Request IP</dt>
            <dd>{item.requestIp}</dd>
          </div>
        )}
        {item.mpesaReceipt && (
          <div>
            <dt>M-Pesa receipt</dt>
            <dd>{item.mpesaReceipt}</dd>
          </div>
        )}
        {item.originatorConversationId && (
          <div className="awq-wide">
            <dt>Reference (search this in the M-Pesa portal)</dt>
            <dd className="awq-mono">
              {item.originatorConversationId}{" "}
              <button type="button" className="awq-link-btn" onClick={() => copy(item.originatorConversationId)}>
                Copy
              </button>
            </dd>
          </div>
        )}
        {item.reviewNote && (
          <div className="awq-wide">
            <dt>Reviewer note</dt>
            <dd>{item.reviewNote}</dd>
          </div>
        )}
        {(item.failureReason || item.resultDesc) && (
          <div className="awq-wide">
            <dt>Result</dt>
            <dd>{[item.failureReason, item.resultDesc].filter(Boolean).join(" — ")}</dd>
          </div>
        )}
      </dl>

      {paidAfterRefund && (
        <div className="awq-alert awq-alert-bad" role="alert">
          Safaricom reports this payout as PAID, but the creator was already refunded. Do not refund again — reconcile it
          with the M-Pesa statement.
        </div>
      )}
      {item.status === "completed" && item.reviewRequired && (
        <div className="awq-alert awq-alert-warn">
          This payout was sent, but something did not match (see the labels above). Check it against the M-Pesa statement.
        </div>
      )}
      {canResolve && (
        <div className="awq-alert awq-alert-warn">
          The outcome of this payout is unknown. Search the reference above in the M-Pesa portal: if the money left the
          account, settle it as <strong>sent</strong> with the receipt; if it did not, settle it as <strong>not sent</strong> to
          refund the creator.
        </div>
      )}

      {/* ---------- actions ---------- */}
      {mode === null && (
        <div className="awq-actions">
          {waiting && (
            <>
              <button type="button" className="awq-btn awq-btn-primary" onClick={() => open("approve")} disabled={busy}>
                Approve…
              </button>
              <button type="button" className="awq-btn awq-btn-danger" onClick={() => open("reject")} disabled={busy}>
                Decline…
              </button>
            </>
          )}
          {canResolve && isSuper && (
            <button type="button" className="awq-btn awq-btn-primary" onClick={() => open("resolve")} disabled={busy}>
              Settle…
            </button>
          )}
          {canResolve && !isSuper && <span className="awq-muted">Only a super admin can settle this.</span>}
        </div>
      )}

      {mode !== null && (
        <form className="awq-panel" onSubmit={submit} noValidate>
          {mode === "approve" && (
            <p className="awq-confirm">
              Send <strong>{formatKes(item.netAmount)}</strong> to M-Pesa <strong>{item.phone}</strong>?
              {newNumber && <span className="awq-warn-text"> This is a new number (last paid to {item.lastPaidPhone}).</span>}
            </p>
          )}
          {mode === "reject" && (
            <p className="awq-confirm">
              Decline this withdrawal and return <strong>{formatKes(item.amount)}</strong> to the creator&apos;s wallet?
            </p>
          )}
          {mode === "resolve" && (
            <fieldset className="awq-outcome">
              <legend>What did you find in the M-Pesa portal?</legend>
              <label>
                <input type="radio" name={`outcome-${item.id}`} checked={outcome === "failed"} onChange={() => setOutcome("failed")} />
                The money was <strong>NOT sent</strong> — refund {formatKes(item.amount)} to the creator
              </label>
              <label>
                <input type="radio" name={`outcome-${item.id}`} checked={outcome === "completed"} onChange={() => setOutcome("completed")} />
                The money <strong>WAS sent</strong> — I have the receipt
              </label>
            </fieldset>
          )}

          {mode === "resolve" && outcome === "completed" && (
            <>
              <label htmlFor={`receipt-${item.id}`} className="awq-label">
                M-Pesa receipt number
              </label>
              <input
                id={`receipt-${item.id}`}
                className="awq-input awq-mono"
                value={receipt}
                onChange={(e) => setReceipt(e.target.value.toUpperCase())}
                maxLength={20}
                autoComplete="off"
              />
            </>
          )}

          <label htmlFor={`note-${item.id}`} className="awq-label">
            {mode === "approve" ? "Note (optional)" : mode === "reject" ? "Reason (kept in the audit log, not shown to the creator)" : "How did you check? (kept in the audit log)"}
          </label>
          <textarea
            id={`note-${item.id}`}
            className="awq-input"
            rows={2}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />

          {error && (
            <div className="awq-alert awq-alert-bad" role="alert">
              {error}
            </div>
          )}

          <div className="awq-actions">
            <button type="button" className="awq-btn" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className={`awq-btn ${mode === "reject" ? "awq-btn-danger" : "awq-btn-primary"}`} disabled={busy}>
              {busy
                ? "Working…"
                : mode === "approve"
                  ? "Approve and send"
                  : mode === "reject"
                    ? "Decline and return money"
                    : outcome === "completed"
                      ? "Mark as sent"
                      : "Mark as not sent and refund"}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

/* -------------------------------- page -------------------------------- */

export default function AdminWithdrawals() {
  const { user, token } = useAppContext();
  const role = user?.role || "platformadmin";
  const accent = ROLE_ACCENT[role] || ROLE_ACCENT.platformadmin;

  const [tab, setTab] = useState("review");
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ items: [], total: 0, pages: 1 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [busyId, setBusyId] = useState(null);
  const [banner, setBanner] = useState(null); // { tone, text }

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false); // one decision at a time, even on a double click

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Load the list. State is only set after the answer arrives.
  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    const query = { ...(TABS.find((t) => t.id === tab)?.query || {}), page, limit: PAGE_SIZE };
    adminListWithdrawals(token, query)
      .then((res) => {
        if (cancelled) return;
        setData({ items: res.items || [], total: res.total || 0, pages: res.pages || 1 });
        setLoadError(null);
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, tab, page, reloadKey]);

  // Keep the queue fresh while the tab is visible.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.visibilityState === "visible") setReloadKey((k) => k + 1);
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, []);

  // Switching list or page: drop the old rows so the previous list never shows under the new heading.
  const startLoading = () => {
    setData({ items: [], total: 0, pages: 1 });
    setLoading(true);
  };

  const changeTab = (id) => {
    if (id === tab) return;
    setTab(id);
    setPage(1);
    startLoading();
    setBanner(null);
  };

  const goToPage = (next) => {
    setPage(next);
    startLoading();
  };

  const refreshNow = () => {
    setLoading(true);
    setReloadKey((k) => k + 1);
  };

  const act = useCallback(
    async (kind, item, { note, outcome, receipt }) => {
      if (inFlightRef.current) return { ok: false, error: "Another action is still running. Please wait." };
      inFlightRef.current = true;
      setBusyId(item.id);
      try {
        let res;
        if (kind === "approve") res = await adminApproveWithdrawal(token, item.id, note);
        else if (kind === "reject") res = await adminRejectWithdrawal(token, item.id, note);
        else res = await adminResolveWithdrawal(token, item.id, { outcome, receipt, note });

        if (mountedRef.current) {
          setBanner({ tone: "ok", text: res.message || "Done." });
          setReloadKey((k) => k + 1);
        }
        return { ok: true };
      } catch (err) {
        const info = explainError(err);
        if (mountedRef.current && info.refresh) setReloadKey((k) => k + 1);
        return { ok: false, error: info.text };
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) setBusyId(null);
      }
    },
    [token]
  );

  const noAccess = loadError && loadError.status === 403;

  return (
    <div className="awq-page" style={{ "--awq-accent": accent, "--awq-accent-rgb": toRgb(accent) }}>
      <header className="awq-header">
        <div>
          <h1>Withdrawals</h1>
          <p className="awq-muted">Review creator cash-outs before the money leaves the platform.</p>
        </div>
        <button type="button" className="awq-btn" onClick={refreshNow} disabled={loading}>
          Refresh
        </button>
      </header>

      {noAccess ? (
        <div className="awq-alert awq-alert-bad" role="alert">
          You do not have access to withdrawals. This page is for platform admins and super admins.
        </div>
      ) : (
        <>
          <div className="awq-tabs" role="tablist" aria-label="Withdrawal lists">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`awq-tab${tab === t.id ? " awq-tab-active" : ""}`}
                onClick={() => changeTab(t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {banner && (
            <div className={`awq-alert awq-alert-${banner.tone}`} role="status" aria-live="polite">
              {banner.text}{" "}
              <button type="button" className="awq-link-btn" onClick={() => setBanner(null)}>
                Dismiss
              </button>
            </div>
          )}

          {loading && data.items.length === 0 ? (
            <div className="awq-center" aria-busy="true">
              <div className="awq-spinner" />
              <p>Loading…</p>
            </div>
          ) : loadError ? (
            <div className="awq-center">
              <p className="awq-error-text">{loadError.message}</p>
              <button type="button" className="awq-btn" onClick={refreshNow}>
                Try again
              </button>
            </div>
          ) : data.items.length === 0 ? (
            <p className="awq-empty">{EMPTY_TEXT[tab]}</p>
          ) : (
            <>
              <p className="awq-muted awq-count">
                {data.total} {data.total === 1 ? "withdrawal" : "withdrawals"} · oldest first
              </p>
              <ul className="awq-list">
                {data.items.map((item) => (
                  <WithdrawalCard key={item.id} item={item} role={role} busy={busyId === item.id} onAct={act} />
                ))}
              </ul>
              {data.pages > 1 && (
                <div className="awq-pager">
                  <button type="button" className="awq-btn" onClick={() => goToPage(Math.max(1, page - 1))} disabled={page <= 1 || loading}>
                    Previous
                  </button>
                  <span className="awq-muted">
                    Page {page} of {data.pages}
                  </span>
                  <button type="button" className="awq-btn" onClick={() => goToPage(Math.min(data.pages, page + 1))} disabled={page >= data.pages || loading}>
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
    </div>
  );
}

// ═══ END OF FILE: frontend/src/pages/Admin/AdminWithdrawals.jsx ═══