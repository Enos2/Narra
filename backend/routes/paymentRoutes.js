/**
 * File: backend/routes/paymentRoutes.js
 * Purpose: Wallet and payment routes. Mounted at /api/payments (server.js also
 *   exposes the video purchase handler at POST /api/videos/:id/purchase so the
 *   existing frontend keeps working).
 *
 * The previous router imported functions that did not exist and was never
 * mounted, so no payment route was reachable.
 *
 * Withdrawals: user routes need a signed-in user; /admin/withdrawals/* need an
 * admin (platformadmin or higher, resolve = superadmin only). Safaricom's two
 * payout callbacks are public but authenticated by the secret in their URL.
 */

const express = require('express');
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

// Purchases
router.post('/video/:id', protect, purchaseLimiter, purchaseVideo);
router.post('/live/:id', protect, purchaseLive);

module.exports = router;

// ═══ END OF FILE: backend/routes/paymentRoutes.js ═══