
/**
 * PROJECT: Narra
 * FILE: frontend/src/walletRequests.js
 * STATUS: UPDATED
 *
 * PURPOSE:
 * API requests for the Narra wallet, including wallet balance, transaction
 * history, M-Pesa top-ups, creator withdrawals, administrative withdrawal
 * management, and purchasing videos using wallet balance.
 *
 * DETAILED EXPLANATION:
 * - Provides a shared wallet API error class.
 * - Preserves machine-readable server error codes and response data.
 * - Handles network failures and request timeouts.
 * - Handles expired authentication sessions.
 * - Supports wallet balance and transaction retrieval.
 * - Supports M-Pesa wallet top-ups.
 * - Supports creator withdrawals and idempotency keys.
 * - Supports administrative withdrawal operations.
 * - Supports purchasing videos through the existing video purchase endpoint.
 *
 * VIDEO PURCHASE:
 * POST /api/videos/:id/purchase
 *
 * The purchase request uses the same WalletApiError structure as other
 * wallet operations, allowing purchaseHelpers.js to interpret errors such
 * as INSUFFICIENT_BALANCE, ALREADY_PURCHASED, OWN_VIDEO and FREE_VIDEO.
 *
 * SECURITY:
 * Authentication tokens are sent through Authorization headers.
 * No payment credentials or wallet secrets are stored in this file.
 */

// ======================================================
// CONFIGURATION
// ======================================================

const API_BASE_URL =
  import.meta.env.VITE_API_URL || "https://narra-q4p4.onrender.com";

const REQUEST_TIMEOUT_MS = 30000;

// ======================================================
// WALLET API ERROR
// ======================================================

export class WalletApiError extends Error {
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);

    this.name = "WalletApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

// ======================================================
// SHARED WALLET REQUEST HANDLER
// ======================================================

async function call(
  path,
  { method = "GET", token, body, headers = {} } = {}
) {
  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  let res;

  try {
    res = await fetch(`${API_BASE_URL}/api/payments${path}`, {
      method,

      headers: {
        "Content-Type": "application/json",

        ...(token
          ? { Authorization: `Bearer ${token}` }
          : {}),

        ...headers,
      },

      body:
        body === undefined
          ? undefined
          : JSON.stringify(body),

      signal: controller.signal,
    });
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new WalletApiError(
        "The request took too long.",
        { code: "TIMEOUT" }
      );
    }

    throw new WalletApiError(
      "Could not reach the server. Check your connection.",
      { code: "NETWORK" }
    );
  } finally {
    clearTimeout(timer);
  }

  let data = null;

  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (res.status === 401) {
    throw new WalletApiError(
      "Your session has expired. Please sign in again.",
      {
        status: 401,
        code: "SESSION_EXPIRED",
        data,
      }
    );
  }

  if (!res.ok) {
    const message =
      (data && data.message) ||
      `Request failed (${res.status})`;

    throw new WalletApiError(message, {
      status: res.status,
      code: (data && data.code) || null,
      data,
    });
  }

  return data;
}

// ======================================================
// VIDEO PURCHASE REQUEST
// ======================================================

/**
 * Purchases a video using the authenticated user's wallet balance.
 *
 * Endpoint:
 * POST /api/videos/:id/purchase
 *
 * Successful response:
 * {
 *   success: true,
 *   message: "Purchase successful",
 *   newBalance: number,
 *   price: number,
 *   currency: string
 * }
 *
 * Error responses preserve the server's machine-readable code and
 * additional response fields for purchaseHelpers.js.
 *
 * @param {string} token - Authenticated user access token.
 * @param {string} videoId - MongoDB video identifier.
 * @returns {Promise<object>} Purchase result.
 */

export async function purchaseVideoWithWallet(token, videoId) {
  if (!token) {
    throw new WalletApiError(
      "Your session has expired. Please sign in again.",
      { code: "SESSION_EXPIRED" }
    );
  }

  if (!videoId || typeof videoId !== "string") {
    throw new WalletApiError(
      "Invalid video selected for purchase.",
      { code: "INVALID_PURCHASE" }
    );
  }

  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );

  let res;

  try {
    res = await fetch(
      `${API_BASE_URL}/api/videos/${encodeURIComponent(videoId)}/purchase`,
      {
        method: "POST",

        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },

        signal: controller.signal,
      }
    );
  } catch (err) {
    if (err && err.name === "AbortError") {
      throw new WalletApiError(
        "The request took too long. We could not confirm your purchase.",
        { code: "TIMEOUT" }
      );
    }

    throw new WalletApiError(
      "Could not reach the server. Check your connection.",
      { code: "NETWORK" }
    );
  } finally {
    clearTimeout(timer);
  }

  let data = null;

  try {
    data = await res.json();
  } catch {
    data = null;
  }

  if (res.status === 401) {
    throw new WalletApiError(
      "Your session has expired. Please sign in again.",
      {
        status: 401,
        code: "SESSION_EXPIRED",
        data,
      }
    );
  }

  if (!res.ok) {
    const message =
      (data && data.message) ||
      `Purchase failed (${res.status})`;

    throw new WalletApiError(message, {
      status: res.status,
      code: (data && data.code) || null,
      data,
    });
  }

  if (!data || data.success !== true) {
    throw new WalletApiError(
      (data && data.message) ||
        "The purchase could not be completed.",
      {
        status: res.status,
        code: (data && data.code) || "INVALID_PURCHASE",
        data,
      }
    );
  }

  return data;
}

// ======================================================
// IDEMPOTENCY KEY GENERATOR
// ======================================================

/**
 * Generates a new random key for one withdrawal intent.
 *
 * The same key should be reused when retrying that withdrawal.
 */

export function newIdempotencyKey() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }

  const bytes = new Uint8Array(16);

  crypto.getRandomValues(bytes);

  return Array.from(
    bytes,
    (b) => b.toString(16).padStart(2, "0")
  ).join("");
}

// ======================================================
// WALLET
// ======================================================

/**
 * Retrieves wallet balance, withdrawable amount, limits,
 * and recent ledger entries.
 */

export const getWallet = (token) =>
  call("/wallet", { token });

/**
 * Retrieves paginated wallet transactions.
 */

export const getTransactions = (
  token,
  { page = 1, limit = 20, type } = {}
) => {
  const q = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  if (type) {
    q.set("type", type);
  }

  return call(`/transactions?${q}`, { token });
};

/**
 * Retrieves creator earnings.
 */

export const getEarnings = (token) =>
  call("/earnings", { token });

// ======================================================
// TOP-UP — M-PESA STK PUSH
// ======================================================

/**
 * Initiates an M-Pesa wallet top-up.
 */

export const initiateTopUp = (
  token,
  { amount, phone }
) =>
  call("/topup", {
    method: "POST",
    token,
    body: { amount, phone },
  });

/**
 * Retrieves the status of an M-Pesa top-up.
 */

export const getTopUpStatus = (token, paymentId) =>
  call(
    `/topup/${encodeURIComponent(paymentId)}`,
    { token }
  );

// ======================================================
// WITHDRAWALS — CREATOR CASH-OUT
// ======================================================

/**
 * Retrieves the authenticated user's withdrawal history.
 */

export const getWithdrawals = (
  token,
  { page = 1, limit = 20 } = {}
) =>
  call(
    `/withdrawals?page=${page}&limit=${limit}`,
    { token }
  );

/**
 * Retrieves an individual withdrawal.
 */

export const getWithdrawal = (token, withdrawalId) =>
  call(
    `/withdrawals/${encodeURIComponent(withdrawalId)}`,
    { token }
  );

/**
 * Starts a withdrawal.
 *
 * The password is verified by the server.
 * An idempotency key is required.
 */

export const requestWithdrawal = (
  token,
  { amount, password, idempotencyKey }
) =>
  call("/withdraw", {
    method: "POST",
    token,

    body: {
      amount,
      password,
    },

    headers: {
      "Idempotency-Key": idempotencyKey,
    },
  });

// ======================================================
// ADMIN — WITHDRAWAL REVIEW QUEUE
// ======================================================

/**
 * Retrieves withdrawals for administrative review.
 */

export const adminListWithdrawals = (
  token,
  {
    status,
    flagged = false,
    page = 1,
    limit = 20,
  } = {}
) => {
  const q = new URLSearchParams({
    page: String(page),
    limit: String(limit),
  });

  if (status) {
    q.set("status", status);
  }

  if (flagged) {
    q.set("flagged", "true");
  }

  return call(
    `/admin/withdrawals?${q}`,
    { token }
  );
};

/**
 * Approves a creator withdrawal.
 */

export const adminApproveWithdrawal = (
  token,
  withdrawalId,
  note = ""
) =>
  call(
    `/admin/withdrawals/${encodeURIComponent(withdrawalId)}/approve`,
    {
      method: "POST",
      token,
      body: { note },
    }
  );

/**
 * Rejects a creator withdrawal.
 */

export const adminRejectWithdrawal = (
  token,
  withdrawalId,
  note
) =>
  call(
    `/admin/withdrawals/${encodeURIComponent(withdrawalId)}/reject`,
    {
      method: "POST",
      token,
      body: { note },
    }
  );

/**
 * Resolves a flagged withdrawal.
 *
 * outcome:
 * - failed: money was NOT sent.
 * - completed: money was sent and requires the M-Pesa receipt.
 */

export const adminResolveWithdrawal = (
  token,
  withdrawalId,
  {
    outcome,
    receipt = "",
    note,
  }
) =>
  call(
    `/admin/withdrawals/${encodeURIComponent(withdrawalId)}/resolve`,
    {
      method: "POST",
      token,

      body: {
        outcome,
        receipt,
        note,
      },
    }
  );

// ======================================================
// DEFAULT EXPORT
// ======================================================

export default {
  WalletApiError,

  // Video purchases
  purchaseVideoWithWallet,

  // General wallet
  newIdempotencyKey,
  getWallet,
  getTransactions,
  getEarnings,

  // Top-ups
  initiateTopUp,
  getTopUpStatus,

  // Withdrawals
  getWithdrawals,
  getWithdrawal,
  requestWithdrawal,

  // Administrative withdrawals
  adminListWithdrawals,
  adminApproveWithdrawal,
  adminRejectWithdrawal,
  adminResolveWithdrawal,
};

// ======================================================
// END OF FILE
// ======================================================
