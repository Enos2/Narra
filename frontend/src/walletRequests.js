/**
 * FILE: frontend/src/walletRequests.js
 * Purpose: API calls for the wallet — balance and history, M-Pesa top-ups,
 *   creator withdrawals, and the admin withdrawal review queue.
 *
 * WHY A SEPARATE FILE FROM requests.js
 *   requests.js keeps only the `message` of an error response, but the wallet
 *   screens need the machine-readable `code` ("PASSWORD_INCORRECT",
 *   "NOT_WITHDRAWABLE", ...) and extra fields (`withdrawable`,
 *   `remainingToday`) to show the right help. Every function here throws a
 *   WalletApiError that carries `status`, `code` and `data`.
 *
 * ERROR CODES YOU CAN EXPECT (see backend/services/walletService.js)
 *   NETWORK            no answer from the server (the request MAY have gone through)
 *   SESSION_EXPIRED    401 — the login is no longer valid
 *   TIMEOUT            the request took too long (it MAY have gone through)
 *
 * MONEY SAFETY
 *   requestWithdrawal() needs an idempotency key. The caller generates ONE key
 *   per withdrawal intent (see newIdempotencyKey) and reuses it when retrying,
 *   so a double tap or a retry after a bad connection can never pay out twice.
 */

const API_BASE_URL = import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";
const REQUEST_TIMEOUT_MS = 30000;

export class WalletApiError extends Error {
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);
    this.name = "WalletApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

async function call(path, { method = "GET", token, body, headers = {} } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let res;
  try {
    res = await fetch(`${API_BASE_URL}/api/payments${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new WalletApiError("The request took too long.", { code: "TIMEOUT" });
    }
    throw new WalletApiError("Could not reach the server. Check your connection.", { code: "NETWORK" });
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null; // empty or non-JSON body
  }

  if (res.status === 401) {
    throw new WalletApiError("Your session has expired. Please sign in again.", { status: 401, code: "SESSION_EXPIRED", data });
  }
  if (!res.ok) {
    const message = (data && data.message) || `Request failed (${res.status})`;
    throw new WalletApiError(message, { status: res.status, code: (data && data.code) || null, data });
  }
  return data;
}

/** One new random key per withdrawal intent. Matches the server's /^[A-Za-z0-9_-]{8,80}$/. */
export function newIdempotencyKey() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/* ======================================================
   WALLET
====================================================== */

/** Balance, withdrawable amount, limits, and the 10 latest ledger entries. */
export const getWallet = (token) => call("/wallet", { token });

export const getTransactions = (token, { page = 1, limit = 20, type } = {}) => {
  const q = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (type) q.set("type", type);
  return call(`/transactions?${q}`, { token });
};

export const getEarnings = (token) => call("/earnings", { token });

/* ======================================================
   TOP-UP (M-Pesa STK push)
====================================================== */

export const initiateTopUp = (token, { amount, phone }) => call("/topup", { method: "POST", token, body: { amount, phone } });

export const getTopUpStatus = (token, paymentId) => call(`/topup/${encodeURIComponent(paymentId)}`, { token });

/* ======================================================
   WITHDRAWALS (creator cash-out to M-Pesa)
====================================================== */

export const getWithdrawals = (token, { page = 1, limit = 20 } = {}) =>
  call(`/withdrawals?page=${page}&limit=${limit}`, { token });

export const getWithdrawal = (token, withdrawalId) => call(`/withdrawals/${encodeURIComponent(withdrawalId)}`, { token });

/**
 * Starts a withdrawal. The password is re-checked by the server every time.
 * Resolves with { withdrawal, balance, replayed, message }.
 */
export const requestWithdrawal = (token, { amount, password, idempotencyKey }) =>
  call("/withdraw", {
    method: "POST",
    token,
    body: { amount, password },
    headers: { "Idempotency-Key": idempotencyKey },
  });

/* ======================================================
   ADMIN — withdrawal review queue (platform admin and above)
====================================================== */

export const adminListWithdrawals = (token, { status, flagged = false, page = 1, limit = 20 } = {}) => {
  const q = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (status) q.set("status", status);
  if (flagged) q.set("flagged", "true");
  return call(`/admin/withdrawals?${q}`, { token });
};

export const adminApproveWithdrawal = (token, withdrawalId, note = "") =>
  call(`/admin/withdrawals/${encodeURIComponent(withdrawalId)}/approve`, { method: "POST", token, body: { note } });

export const adminRejectWithdrawal = (token, withdrawalId, note) =>
  call(`/admin/withdrawals/${encodeURIComponent(withdrawalId)}/reject`, { method: "POST", token, body: { note } });

/** Super admin only. outcome: "failed" (money was NOT sent) or "completed" (needs the M-Pesa receipt). */
export const adminResolveWithdrawal = (token, withdrawalId, { outcome, receipt = "", note }) =>
  call(`/admin/withdrawals/${encodeURIComponent(withdrawalId)}/resolve`, {
    method: "POST",
    token,
    body: { outcome, receipt, note },
  });

export default {
  WalletApiError,
  newIdempotencyKey,
  getWallet,
  getTransactions,
  getEarnings,
  initiateTopUp,
  getTopUpStatus,
  getWithdrawals,
  getWithdrawal,
  requestWithdrawal,
  adminListWithdrawals,
  adminApproveWithdrawal,
  adminRejectWithdrawal,
  adminResolveWithdrawal,
};

// ═══ END OF FILE: frontend/src/walletRequests.js ═══