/**
 * File: backend/middleware/rateLimiters.js
 * Purpose: IP-based rate limiters for the HTTP API.
 *
 * Why: the only limiter that existed was the guest limiter, and it is skipped
 * entirely when a client omits or rotates the X-Guest-ID header, so login,
 * registration and password reset could be brute-forced without limit.
 *
 * Requires `app.set('trust proxy', ...)` behind Render/any reverse proxy so
 * req.ip is the real client address (configured in server.js).
 */

'use strict';

const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const make = ({ windowMs, limit, message, skipSuccessfulRequests = false, skip }) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skipSuccessfulRequests,
    skip,
    handler: (_req, res) => res.status(429).json({ success: false, message }),
  });

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Whole API — generous, just stops floods / scraping from one address.
const apiLimiter = make({
  windowMs: 15 * MINUTE,
  limit: 1500,
  message: 'Too many requests. Please slow down and try again shortly.',
  skip: (req) => req.method === 'OPTIONS' || req.path === '/health',
});

// Failed logins only (successful ones are not counted).
const loginLimiter = make({
  windowMs: 15 * MINUTE,
  limit: 15,
  skipSuccessfulRequests: true,
  message: 'Too many login attempts. Please try again in 15 minutes.',
});

const adminLoginLimiter = make({
  windowMs: 15 * MINUTE,
  limit: 8,
  skipSuccessfulRequests: true,
  message: 'Too many admin login attempts. Please try again in 15 minutes.',
});

const registerLimiter = make({
  windowMs: HOUR,
  limit: 10,
  message: 'Too many sign-ups from this network. Please try again later.',
});

const passwordLimiter = make({
  windowMs: HOUR,
  limit: 8,
  message: 'Too many password requests. Please try again later.',
});

// Wallet limits are per signed-in user (fall back to the IP address).
const userKey = (req) => (req.user?._id ? `u:${req.user._id}` : ipKeyGenerator(req.ip));

// Starting an M-Pesa prompt sends an SMS-like push to a phone: keep it scarce.
const topupLimiter = rateLimit({
  windowMs: 10 * MINUTE,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many top-up attempts. Please wait a few minutes.' }),
});

const purchaseLimiter = rateLimit({
  windowMs: MINUTE,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many purchase requests. Please slow down.' }),
});

// Withdrawals: a hard ceiling per signed-in user on top of the daily limits in walletService.
const withdrawLimiter = rateLimit({
  windowMs: HOUR,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many withdrawal requests. Please try again later.' }),
});

// Withdrawals: wrong-password attempts only (HTTP 403). Every other response —
// success, a typo in the amount, a limit message — is not counted, so honest
// mistakes never lock a creator out. Stops someone with a stolen session from
// guessing the account password at the withdraw endpoint.
const withdrawFailureLimiter = rateLimit({
  windowMs: 30 * MINUTE,
  limit: 6,
  skipSuccessfulRequests: true,
  requestWasSuccessful: (_req, res) => res.statusCode !== 403,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many failed withdrawal attempts. Please try again in 30 minutes.' }),
});

// Uploads (per signed-in user).
const uploadLimiter = rateLimit({
  windowMs: HOUR,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Upload limit reached. Please try again in a while.' }),
});

// Requesting signed direct-upload parameters (one per file, so more generous).
const signLimiter = rateLimit({
  windowMs: HOUR,
  limit: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many upload requests. Please try again later.' }),
});

// Avatar / cover / thumbnail / document uploads.
const mediaLimiter = rateLimit({
  windowMs: HOUR,
  limit: 40,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: userKey,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many uploads. Please try again later.' }),
});

module.exports = {
  apiLimiter,
  loginLimiter,
  adminLoginLimiter,
  registerLimiter,
  passwordLimiter,
  topupLimiter,
  purchaseLimiter,
  withdrawLimiter,
  withdrawFailureLimiter,
  uploadLimiter,
  signLimiter,
  mediaLimiter,
};

// ═══ END OF FILE: backend/middleware/rateLimiters.js ═══