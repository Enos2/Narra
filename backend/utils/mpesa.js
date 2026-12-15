/**
 * File: backend/utils/mpesa.js
 * Purpose: Minimal Safaricom Daraja (M-Pesa) client —
 *   (A) wallet top-ups: OAuth token, STK push, STK status query, callback parsing
 *   (B) creator withdrawals: B2C payout request, SecurityCredential encryption,
 *       B2C result / timeout callback parsing
 *   plus phone normalisation and callback-secret verification.
 *
 * Written from the public Daraja API documentation and NOT yet exercised
 * against Safaricom's sandbox from this codebase — test top-ups AND payouts in
 * the sandbox (MPESA_ENV=sandbox) before going live.
 *
 * Environment variables (see .env.example):
 *   MPESA_ENV                 sandbox | production   (default sandbox)
 *   MPESA_CONSUMER_KEY / MPESA_CONSUMER_SECRET
 *   MPESA_SHORTCODE           paybill or till (store) number  (STK push)
 *   MPESA_PASSKEY             Lipa na M-Pesa Online passkey
 *   MPESA_TRANSACTION_TYPE    CustomerPayBillOnline (default) | CustomerBuyGoodsOnline
 *   MPESA_PARTY_B             defaults to MPESA_SHORTCODE (for till numbers use the till)
 *   MPESA_CALLBACK_SECRET     long random string (24+ chars); part of every callback URL
 *   API_PUBLIC_URL            public https URL of THIS API (e.g. https://narra-q4p4.onrender.com)
 *
 *   B2C PAYOUTS (all required to enable withdrawals)
 *   MPESA_B2C_SHORTCODE       the B2C paybill that pays out (PartyA)
 *   MPESA_INITIATOR_NAME      API operator username created on the M-Pesa portal
 *   MPESA_INITIATOR_PASSWORD  that operator's password (never logged, never stored)
 *   MPESA_B2C_CERT            Safaricom public certificate (PEM text; use \n for newlines)
 *     or MPESA_B2C_CERT_PATH  path to the PEM file instead
 *   MPESA_B2C_COMMAND_ID      BusinessPayment (default) | SalaryPayment | PromotionPayment
 *
 * MONEY-SAFETY NOTE (read before changing b2cPayment)
 *   A payout request that times out, or gets a 5xx / network error, is NOT a
 *   failure: Safaricom may still have sent the money. Such errors carry
 *   `definite: false`. Callers must only refund when `definite === true`
 *   (Safaricom clearly refused, or nothing was ever sent).
 */

'use strict';

const fs = require('fs');
const axios = require('axios');
const crypto = require('crypto');

const BASES = {
  sandbox: 'https://sandbox.safaricom.co.ke',
  production: 'https://api.safaricom.co.ke',
};

class MpesaError extends Error {
  /**
   * @param {object} [opts]
   * @param {boolean} [opts.definite] true  = the request was certainly NOT processed
   *                                          (rejected by Safaricom / never sent);
   *                                  false = outcome unknown (timeout, 5xx, network).
   */
  constructor(message, { code = null, status = null, definite = false } = {}) {
    super(message);
    this.name = 'MpesaError';
    this.code = code;
    this.status = status;
    this.definite = definite;
  }
}

const mode = () => (process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox');
const baseUrl = () => BASES[mode()];

const isConfigured = () =>
  !!(
    process.env.MPESA_CONSUMER_KEY &&
    process.env.MPESA_CONSUMER_SECRET &&
    process.env.MPESA_SHORTCODE &&
    process.env.MPESA_PASSKEY &&
    process.env.MPESA_CALLBACK_SECRET &&
    process.env.MPESA_CALLBACK_SECRET.length >= 24 &&
    process.env.API_PUBLIC_URL
  );

/** Public callback URL registered with every STK push. The secret authenticates Safaricom. */
const buildCallbackUrl = () =>
  `${String(process.env.API_PUBLIC_URL).replace(/\/+$/, '')}/api/payments/mpesa/callback/${process.env.MPESA_CALLBACK_SECRET}`;

/** Constant-time comparison of the secret taken from the callback URL. */
const verifyCallbackSecret = (provided) => {
  const expected = process.env.MPESA_CALLBACK_SECRET || '';
  if (typeof provided !== 'string' || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
};

/**
 * 0712345678 / 0112345678 / +254712345678 / 254712345678 / 712345678 → 254712345678
 * Returns null when the number is not a valid Kenyan mobile number.
 */
const normalizePhone = (input) => {
  if (typeof input !== 'string' && typeof input !== 'number') return null;
  let p = String(input).replace(/[\s\-().]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (/^0[17]\d{8}$/.test(p)) p = `254${p.slice(1)}`;
  else if (/^[17]\d{8}$/.test(p)) p = `254${p}`;
  return /^254[17]\d{8}$/.test(p) ? p : null;
};

/** YYYYMMDDHHmmss in East Africa Time (UTC+3). */
const timestamp = () => {
  const d = new Date(Date.now() + 3 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  );
};

const password = (ts) =>
  Buffer.from(`${process.env.MPESA_SHORTCODE}${process.env.MPESA_PASSKEY}${ts}`).toString('base64');

// ── OAuth token (cached until shortly before it expires) ───────────────────
let cachedToken = null;
let cachedUntil = 0;

const getAccessToken = async () => {
  if (cachedToken && Date.now() < cachedUntil) return cachedToken;

  try {
    const res = await axios.get(`${baseUrl()}/oauth/v1/generate`, {
      params: { grant_type: 'client_credentials' },
      auth: { username: process.env.MPESA_CONSUMER_KEY, password: process.env.MPESA_CONSUMER_SECRET },
      timeout: 15000,
    });
    cachedToken = res.data.access_token;
    cachedUntil = Date.now() + Math.max(60, Number(res.data.expires_in || 3500) - 60) * 1000;
    return cachedToken;
  } catch (err) {
    cachedToken = null;
    throw new MpesaError('Could not authenticate with M-Pesa', { status: err.response?.status || null, definite: true });
  }
};

const post = async (path, body) => {
  const token = await getAccessToken();
  try {
    const res = await axios.post(`${baseUrl()}${path}`, body, {
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      timeout: 20000,
    });
    return res.data;
  } catch (err) {
    const data = err.response?.data;
    if (err.response?.status === 401) cachedToken = null;
    throw new MpesaError(data?.errorMessage || data?.ResponseDescription || 'M-Pesa request failed', {
      code: data?.errorCode || data?.ResponseCode || null,
      status: err.response?.status || null,
      definite: !!err.response && err.response.status >= 400 && err.response.status < 500,
    });
  }
};

/**
 * Sends the "enter your PIN" prompt to the customer's phone.
 * @returns {{ merchantRequestId: string, checkoutRequestId: string, customerMessage: string }}
 */
const stkPush = async ({ phone, amount, reference, description }) => {
  const ts = timestamp();
  const shortcode = process.env.MPESA_SHORTCODE;

  const data = await post('/mpesa/stkpush/v1/processrequest', {
    BusinessShortCode: shortcode,
    Password: password(ts),
    Timestamp: ts,
    TransactionType: process.env.MPESA_TRANSACTION_TYPE || 'CustomerPayBillOnline',
    Amount: Math.round(amount),
    PartyA: phone,
    PartyB: process.env.MPESA_PARTY_B || shortcode,
    PhoneNumber: phone,
    CallBackURL: buildCallbackUrl(),
    AccountReference: String(reference).slice(0, 12),
    TransactionDesc: String(description || 'Narra wallet').slice(0, 13),
  });

  if (String(data.ResponseCode) !== '0' || !data.CheckoutRequestID) {
    throw new MpesaError(data.ResponseDescription || 'M-Pesa rejected the request', { code: data.ResponseCode });
  }

  return {
    merchantRequestId: data.MerchantRequestID,
    checkoutRequestId: data.CheckoutRequestID,
    customerMessage: data.CustomerMessage || '',
  };
};

/**
 * Asks Safaricom what happened to a push whose callback never arrived.
 * @returns {{ pending: boolean, resultCode: number|null, resultDesc: string }}
 */
const stkQuery = async (checkoutRequestId) => {
  const ts = timestamp();
  try {
    const data = await post('/mpesa/stkpushquery/v1/query', {
      BusinessShortCode: process.env.MPESA_SHORTCODE,
      Password: password(ts),
      Timestamp: ts,
      CheckoutRequestID: checkoutRequestId,
    });
    return { pending: false, resultCode: Number(data.ResultCode), resultDesc: data.ResultDesc || '' };
  } catch (err) {
    // Daraja answers "still being processed" with an error body, not a result.
    if (err instanceof MpesaError && /process/i.test(err.message)) {
      return { pending: true, resultCode: null, resultDesc: err.message };
    }
    throw err;
  }
};

/** Normalises the asynchronous callback Safaricom POSTs. Returns null if malformed. */
const parseCallback = (body) => {
  const cb = body && body.Body && body.Body.stkCallback;
  if (!cb || typeof cb.CheckoutRequestID !== 'string') return null;

  const items = Array.isArray(cb.CallbackMetadata?.Item) ? cb.CallbackMetadata.Item : [];
  const pick = (name) => items.find((i) => i && i.Name === name)?.Value;

  const amount = Number(pick('Amount'));
  const receipt = pick('MpesaReceiptNumber');

  return {
    merchantRequestId: String(cb.MerchantRequestID || ''),
    checkoutRequestId: cb.CheckoutRequestID,
    resultCode: Number(cb.ResultCode),
    resultDesc: String(cb.ResultDesc || '').slice(0, 300),
    amount: Number.isFinite(amount) ? amount : null,
    receipt: typeof receipt === 'string' && /^[A-Z0-9]{8,20}$/i.test(receipt) ? receipt.toUpperCase() : null,
    phone: pick('PhoneNumber') ? String(pick('PhoneNumber')) : '',
  };
};

// ═════════════════════════════════════════════════════════════════════════
// B2C PAYOUTS (creator withdrawals)
// ═════════════════════════════════════════════════════════════════════════

const COMMAND_IDS = ['BusinessPayment', 'SalaryPayment', 'PromotionPayment'];

let cachedCert = null;
const loadCertificate = () => {
  if (cachedCert) return cachedCert;
  let pem = process.env.MPESA_B2C_CERT ? String(process.env.MPESA_B2C_CERT).replace(/\\n/g, '\n') : '';
  if (!pem && process.env.MPESA_B2C_CERT_PATH) {
    try {
      pem = fs.readFileSync(process.env.MPESA_B2C_CERT_PATH, 'utf8');
    } catch {
      return null;
    }
  }
  if (!pem.includes('BEGIN')) return null;
  try {
    crypto.createPublicKey(pem); // throws if the PEM is not a usable certificate / key
  } catch {
    return null;
  }
  cachedCert = pem;
  return cachedCert;
};

const isB2CConfigured = () =>
  !!(
    process.env.MPESA_CONSUMER_KEY &&
    process.env.MPESA_CONSUMER_SECRET &&
    process.env.MPESA_B2C_SHORTCODE &&
    process.env.MPESA_INITIATOR_NAME &&
    process.env.MPESA_INITIATOR_PASSWORD &&
    process.env.MPESA_CALLBACK_SECRET &&
    process.env.MPESA_CALLBACK_SECRET.length >= 24 &&
    process.env.API_PUBLIC_URL &&
    loadCertificate()
  );

/** Result + timeout URLs sent with every payout. The URL secret authenticates Safaricom. */
const buildB2CUrls = () => {
  const root = `${String(process.env.API_PUBLIC_URL).replace(/\/+$/, '')}/api/payments/mpesa/b2c`;
  const secret = process.env.MPESA_CALLBACK_SECRET;
  return { resultUrl: `${root}/result/${secret}`, timeoutUrl: `${root}/timeout/${secret}` };
};

/**
 * SecurityCredential = base64( RSA-encrypt( initiator password, Safaricom cert ) ).
 * Computed once and cached; the plaintext password is never logged or returned.
 */
let cachedCredential = null;
const securityCredential = () => {
  if (cachedCredential) return cachedCredential;
  const cert = loadCertificate();
  if (!cert) throw new MpesaError('B2C certificate is missing or invalid', { definite: true });
  cachedCredential = crypto
    .publicEncrypt(
      { key: cert, padding: crypto.constants.RSA_PKCS1_PADDING },
      Buffer.from(process.env.MPESA_INITIATOR_PASSWORD, 'utf8')
    )
    .toString('base64');
  return cachedCredential;
};

/** Unique id we generate per payout; Safaricom echoes it back in the result callback. */
const newOriginatorConversationId = () => crypto.randomUUID();

/**
 * Asks Safaricom to send `amount` KES from the B2C shortcode to `phone`.
 * Success here only means "accepted for processing"; the final outcome arrives
 * later on the result callback.
 *
 * @throws {MpesaError} check `err.definite` before deciding to refund.
 * @returns {{ conversationId: string, originatorConversationId: string, responseDescription: string }}
 */
const b2cPayment = async ({ originatorConversationId, phone, amount, remarks = 'Narra payout', occasion = 'Withdrawal' }) => {
  if (!/^[0-9a-f-]{36}$/i.test(String(originatorConversationId || ''))) {
    throw new MpesaError('Invalid payout reference', { definite: true });
  }
  if (!/^254[17]\d{8}$/.test(String(phone || ''))) {
    throw new MpesaError('Invalid payout phone number', { definite: true });
  }
  if (!Number.isInteger(amount) || amount < 1) {
    throw new MpesaError('Payout amount must be a whole number of shillings', { definite: true });
  }

  const commandId = COMMAND_IDS.includes(process.env.MPESA_B2C_COMMAND_ID) ? process.env.MPESA_B2C_COMMAND_ID : 'BusinessPayment';
  const { resultUrl, timeoutUrl } = buildB2CUrls();

  const data = await post('/mpesa/b2c/v3/paymentrequest', {
    OriginatorConversationID: originatorConversationId,
    InitiatorName: process.env.MPESA_INITIATOR_NAME,
    SecurityCredential: securityCredential(),
    CommandID: commandId,
    Amount: amount,
    PartyA: process.env.MPESA_B2C_SHORTCODE,
    PartyB: phone,
    Remarks: String(remarks).slice(0, 100),
    QueueTimeOutURL: timeoutUrl,
    ResultURL: resultUrl,
    Occasion: String(occasion).slice(0, 100),
  });

  // Safaricom answered synchronously and said no → nothing will be sent.
  if (String(data.ResponseCode) !== '0') {
    throw new MpesaError(data.ResponseDescription || 'M-Pesa rejected the payout', {
      code: data.ResponseCode,
      definite: true,
    });
  }
  // Accepted, but the echo does not match what we sent: treat the outcome as unknown.
  if (data.OriginatorConversationID && data.OriginatorConversationID !== originatorConversationId) {
    throw new MpesaError('Unexpected payout acknowledgement', { definite: false });
  }

  return {
    conversationId: String(data.ConversationID || ''),
    originatorConversationId,
    responseDescription: String(data.ResponseDescription || '').slice(0, 300),
  };
};

/**
 * Normalises the B2C result (or timeout) callback Safaricom POSTs. Returns null if malformed.
 * ResultCode 0 = money was sent. Anything else = not sent (for the RESULT url).
 * Anything arriving on the TIMEOUT url is "outcome unknown", whatever it says.
 */
const parseB2CResult = (body) => {
  const r = body && body.Result;
  if (!r || typeof r.OriginatorConversationID !== 'string') return null;

  const raw = r.ResultParameters && r.ResultParameters.ResultParameter;
  const items = Array.isArray(raw) ? raw : raw ? [raw] : [];
  const pick = (key) => items.find((i) => i && i.Key === key)?.Value;

  const amount = Number(pick('TransactionAmount'));
  const receipt = pick('TransactionReceipt') || r.TransactionID;
  const receiver = pick('ReceiverPartyPublicName');
  const receiverPhone = typeof receiver === 'string' ? (receiver.match(/^\s*(254[17]\d{8})\b/) || [])[1] || null : null;

  return {
    originatorConversationId: r.OriginatorConversationID,
    conversationId: String(r.ConversationID || ''),
    resultCode: Number(r.ResultCode),
    resultDesc: String(r.ResultDesc || '').slice(0, 300),
    amount: Number.isFinite(amount) ? amount : null,
    receipt: typeof receipt === 'string' && /^[A-Z0-9]{8,20}$/i.test(receipt) ? receipt.toUpperCase() : null,
    receiverPhone,
  };
};

module.exports = {
  MpesaError,
  isConfigured,
  normalizePhone,
  buildCallbackUrl,
  verifyCallbackSecret,
  stkPush,
  stkQuery,
  parseCallback,
  // B2C payouts
  isB2CConfigured,
  buildB2CUrls,
  newOriginatorConversationId,
  b2cPayment,
  parseB2CResult,
};

// ═══ END OF FILE: backend/utils/mpesa.js ═══