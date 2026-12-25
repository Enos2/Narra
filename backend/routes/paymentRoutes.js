/**
 * File: backend/routes/paymentRoutes.js
 * Purpose: Wallet and payment routes. Mounted at /api/payments (server.js also
 *   exposes the video purchase handler at POST /api/videos/:id/purchase so the
 *   existing frontend keeps working).
 *
 * Withdrawals: user routes need a signed-in user; /admin/* need an admin.
 * Safaricom's callbacks are public but authenticated by the secret in the URL.
 * Tips: POST /live/:id/tip. Insights: /creator/* and /live/:id/supporters.
 * Admin finance: /admin/revenue (superadmin), /admin/risk (platformadmin+).
 */

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();

const { protect } = require('../middleware/authMiddleware');
const { checkAdminLevel } = require('../middleware/adminMiddleware');
const {
  topupLimiter,
  purchaseLimiter,
  withdrawLimiter,
  withdrawFailureLimiter,
} = require('../middleware/rateLimiters');
const {
  getWallet,
  getTransactions,
  getEarnings,
  initiateTopUp,
  getTopUpStatus,
  mpesaCallback,
  purchaseVideo,
  purchaseLive,
  requestWithdrawal,
  getWithdrawals,
  getWithdrawal,
  mpesaB2CResult,
  mpesaB2CTimeout,
  adminListWithdrawals,
  adminApproveWithdrawal,
  adminRejectWithdrawal,
  adminResolveWithdrawal,
} = require('../controllers/paymentController');
const { tipLive } = require('../controllers/tipController');
const {
  getStreamSupporters,
  getMySupporters,
  getMyBreakdown,
  getMyTips,
} = require('../controllers/insightsController');
const { revenue, risk } = require('../services/adminFinanceService');

// Runs after `protect`, so req.user is always set.
const tipLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'You are tipping too fast. Please wait a moment.' }),
});

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
router.param('id', (_req, res, next, value) =>
  OBJECT_ID_RE.test(value) ? next() : res.status(400).json({ success: false, message: 'Invalid id.' })
);
router.param('paymentId', (_req, res, next, value) =>
  OBJECT_ID_RE.test(value) ? next() : res.status(400).json({ success: false, message: 'Invalid id.' })
);
router.param('withdrawalId', (_req, res, next, value) =>
  OBJECT_ID_RE.test(value) ? next() : res.status(400).json({ success: false, message: 'Invalid id.' })
);

// Public: called by Safaricom. Authenticated by the secret in the URL.
router.post('/mpesa/callback/:secret', mpesaCallback);
router.post('/mpesa/b2c/result/:secret', mpesaB2CResult);
router.post('/mpesa/b2c/timeout/:secret', mpesaB2CTimeout);

// Wallet
router.get('/wallet', protect, getWallet);
router.get('/transactions', protect, getTransactions);
router.get('/earnings', protect, getEarnings);

// Top-up
router.post('/topup', protect, topupLimiter, initiateTopUp);
router.get('/topup/:paymentId', protect, getTopUpStatus);

// Withdrawals (creator cash-out)
router.get('/withdrawals', protect, getWithdrawals);
router.get('/withdrawals/:withdrawalId', protect, getWithdrawal);
router.post('/withdraw', protect, withdrawLimiter, withdrawFailureLimiter, requestWithdrawal);

// Withdrawal review queue (admins)
router.get('/admin/withdrawals', protect, checkAdminLevel('platformadmin'), adminListWithdrawals);
router.post('/admin/withdrawals/:withdrawalId/approve', protect, checkAdminLevel('platformadmin'), adminApproveWithdrawal);
router.post('/admin/withdrawals/:withdrawalId/reject', protect, checkAdminLevel('platformadmin'), adminRejectWithdrawal);
router.post('/admin/withdrawals/:withdrawalId/resolve', protect, checkAdminLevel('superadmin'), adminResolveWithdrawal);

// Admin finance
router.get('/admin/revenue', protect, checkAdminLevel('superadmin'), revenue);
router.get('/admin/risk', protect, checkAdminLevel('platformadmin'), risk);

// Purchases
router.post('/video/:id', protect, purchaseLimiter, purchaseVideo);
router.post('/live/:id', protect, purchaseLive);

// Tips
router.post('/live/:id/tip', protect, tipLimiter, tipLive);

// Insights
router.get('/live/:id/supporters', getStreamSupporters);
router.get('/creator/supporters', protect, getMySupporters);
router.get('/creator/earnings', protect, getMyBreakdown);
router.get('/creator/tips', protect, getMyTips);

module.exports = router;

// ═══ END OF FILE: backend/routes/paymentRoutes.js ═══