/**
 * File: backend/controllers/paymentController.js
 * Purpose: HTTP layer for the wallet — balance, transaction history, creator
 *   earnings, M-Pesa top-ups (STK push + callback + status), and buying a video
 *   with wallet balance. All money movement is delegated to
 *   services/walletService.js.
 *
 * WHAT WAS WRONG BEFORE
 *   - paymentRoutes.js imported purchaseVideo / purchaseLive / addBalance, which
 *     did not exist (and the router was never mounted), so none of it ran.
 *   - The code path that actually charged users (videoController.purchaseVideo)
 *     read the balance, subtracted in memory and saved: two simultaneous
 *     requests could spend the same money twice, and the creator was NEVER paid.
 *   - There was no way to put money into a wallet.
 *
 * ENDPOINTS (mounted at /api/payments; purchase also at /api/videos/:id/purchase)
 *   GET  /wallet                  balance + recent transactions + top-up limits
 *   GET  /transactions            paginated ledger
 *   GET  /earnings                creator earnings summary
 *   POST /topup                   { amount, phone }  → STK push to the phone
 *   GET  /topup/:paymentId        poll the status of a top-up
 *   POST /mpesa/callback/:secret  Safaricom → us (authenticated by the URL secret)
 *   POST /video/:id               buy a video with wallet balance
 *
 *   WITHDRAWALS (creator cash-out to M-Pesa — see services/walletService.js)
 *   GET  /withdrawals                      the user's own withdrawal history
 *   GET  /withdrawals/:withdrawalId        poll one withdrawal
 *   POST /withdraw                         { amount, password } + Idempotency-Key header
 *   POST /mpesa/b2c/result/:secret         Safaricom → us: payout result
 *   POST /mpesa/b2c/timeout/:secret        Safaricom → us: payout queue timed out
 *   GET  /admin/withdrawals                review queue (platformadmin+)
 *   POST /admin/withdrawals/:id/approve    platformadmin+ (large amounts: superadmin)
 *   POST /admin/withdrawals/:id/reject     platformadmin+
 *   POST /admin/withdrawals/:id/resolve    superadmin — settle a flagged payout
 *
 *   SECURITY NOTES (withdrawals)
 *   - The account password is re-checked on every withdrawal, so a stolen
 *     session alone cannot cash out. Wrong passwords are rate limited.
 *   - A request key (Idempotency-Key) is REQUIRED: a double tap or a retry can
 *     never create two withdrawals.
 *   - The payout always goes to the phone number saved on the profile; the
 *     request cannot choose a different number.
 *   - Safaricom's callbacks are authenticated by the URL secret (+ optional IP
 *     allowlist) and are always answered with an acknowledgement.
 *   - Every admin decision is written to the audit log.
 */

const Payment = require('../models/Payment');
const User = require('../models/User');
const Withdrawal = require('../models/Withdrawal');
const AdminAuditLog = require('../models/AdminAuditLog');
const mpesa = require('../utils/mpesa');
const wallet = require('../services/walletService');

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const isObjectId = (v) => typeof v === 'string' && OBJECT_ID_RE.test(v);

const topUpLimits = () => {
  const min = Math.max(1, parseInt(process.env.TOPUP_MIN, 10) || 10);
  const max = Math.max(min, parseInt(process.env.TOPUP_MAX, 10) || 150000);
  return { min, max };
};

const sendWalletError = (res, err, fallbackMessage) => {
  if (err instanceof wallet.WalletError) {
    return res.status(err.status).json({ success: false, message: err.message, code: err.code, ...err.extra });
  }
  console.error(`[Payments] ${fallbackMessage}:`, err.message);
  return res.status(500).json({ success: false, message: fallbackMessage });
};

/*
========================================
WALLET OVERVIEW
========================================
*/
exports.getWallet = async (req, res) => {
  try {
    const [{ balance, lifetimeEarnings, currency }, recent, withdrawal] = await Promise.all([
      wallet.getBalance(req.user._id),
      wallet.listTransactions(req.user._id, { page: 1, limit: 10 }),
      wallet.getWithdrawalInfo(req.user._id),
    ]);

    res.json({
      success: true,
      balance,
      lifetimeEarnings,
      currency,
      transactions: recent.items,
      topUp: { enabled: mpesa.isConfigured(), method: 'mpesa', ...topUpLimits() },
      withdrawal,
    });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load wallet');
  }
};

exports.getTransactions = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const type = typeof req.query.type === 'string' ? req.query.type : undefined;

    const result = await wallet.listTransactions(req.user._id, { page, limit, type });
    res.json({ success: true, ...result });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load transactions');
  }
};

exports.getEarnings = async (req, res) => {
  try {
    res.json({ success: true, ...(await wallet.getEarnings(req.user._id)) });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load earnings');
  }
};

/*
========================================
M-PESA TOP-UP — START
========================================
*/
exports.initiateTopUp = async (req, res) => {
  try {
    if (!mpesa.isConfigured()) {
      return res.status(503).json({ success: false, message: 'Top-ups are not available right now.' });
    }

    const { min, max } = topUpLimits();
    const amount = Number(req.body?.amount);
    if (!Number.isInteger(amount) || amount < min || amount > max) {
      return res.status(400).json({
        success: false,
        message: `Enter a whole amount between ${min} and ${max}.`,
      });
    }

    const phone = mpesa.normalizePhone(req.body?.phone);
    if (!phone) {
      return res.status(400).json({ success: false, message: 'Enter a valid Safaricom number, e.g. 0712345678.' });
    }

    // One prompt at a time: stops people (or scripts) stacking up pending requests.
    const waiting = await Payment.findOne({
      user: req.user._id,
      type: 'balance',
      status: 'pending',
      createdAt: { $gt: new Date(Date.now() - 3 * 60 * 1000) },
    })
      .select('_id')
      .lean();
    if (waiting) {
      return res.status(409).json({
        success: false,
        message: 'You already have a top-up waiting for confirmation. Check your phone.',
        paymentId: waiting._id,
      });
    }

    const payment = await Payment.create({
      user: req.user._id,
      type: 'balance',
      amount,
      currency: wallet.ledgerCurrency(),
      phone,
      status: 'pending',
      expiresAt: new Date(Date.now() + 5 * 60 * 1000),
    });

    try {
      const push = await mpesa.stkPush({
        phone,
        amount,
        reference: `NARRA${String(payment._id).slice(-6)}`,
        description: 'Narra wallet',
      });

      await Payment.updateOne(
        { _id: payment._id },
        { $set: { checkoutRequestId: push.checkoutRequestId, merchantRequestId: push.merchantRequestId } }
      );

      return res.status(202).json({
        success: true,
        message: push.customerMessage || 'Check your phone and enter your M-Pesa PIN to complete the payment.',
        paymentId: payment._id,
        status: 'pending',
      });
    } catch (err) {
      await Payment.updateOne(
        { _id: payment._id },
        { $set: { status: 'failed', failureReason: 'stk_push_failed', resultDesc: String(err.message).slice(0, 300) } }
      );
      console.error('[Payments] STK push failed:', err.message);
      return res.status(502).json({
        success: false,
        message: 'Could not start the M-Pesa payment. Please try again in a moment.',
      });
    }
  } catch (err) {
    sendWalletError(res, err, 'Failed to start top-up');
  }
};

/*
========================================
M-PESA TOP-UP — STATUS (the app polls this)
========================================
*/
exports.getTopUpStatus = async (req, res) => {
  try {
    const { paymentId } = req.params;
    if (!isObjectId(paymentId)) return res.status(400).json({ success: false, message: 'Invalid payment id.' });

    let payment = await Payment.findOne({ _id: paymentId, user: req.user._id });
    if (!payment) return res.status(404).json({ success: false, message: 'Payment not found.' });

    if (payment.status === 'pending') {
      const now = Date.now();
      const age = now - new Date(payment.createdAt).getTime();
      const sinceCheck = payment.lastCheckedAt ? now - new Date(payment.lastCheckedAt).getTime() : Infinity;

      // The callback normally arrives within seconds. If it has not, ask Safaricom directly.
      if (payment.checkoutRequestId && age > 30 * 1000 && sinceCheck > 15 * 1000 && mpesa.isConfigured()) {
        await Payment.updateOne({ _id: payment._id }, { $set: { lastCheckedAt: new Date() } });
        try {
          const q = await mpesa.stkQuery(payment.checkoutRequestId);
          if (!q.pending && q.resultCode === 0) {
            await wallet.completeTopUp({ checkoutRequestId: payment.checkoutRequestId, resultDesc: q.resultDesc });
          } else if (!q.pending) {
            await wallet.failTopUp({
              checkoutRequestId: payment.checkoutRequestId,
              resultCode: q.resultCode,
              resultDesc: q.resultDesc,
            });
          }
        } catch (err) {
          console.error('[Payments] STK query failed:', err.message);
        }
        payment = await Payment.findById(payment._id);
      }

      if (payment.status === 'pending' && payment.expiresAt && payment.expiresAt.getTime() < Date.now()) {
        await Payment.updateOne({ _id: payment._id, status: 'pending' }, { $set: { status: 'expired' } });
        payment = await Payment.findById(payment._id);
      }
    }

    const body = {
      success: true,
      paymentId: payment._id,
      status: payment.status,
      amount: payment.amount,
      currency: payment.currency,
    };

    if (payment.status === 'completed') {
      body.balance = (await wallet.getBalance(req.user._id)).balance;
      body.message = 'Top-up successful.';
    } else if (payment.status === 'cancelled') {
      body.message = 'The payment was cancelled on your phone.';
    } else if (payment.status === 'failed' || payment.status === 'expired') {
      body.message = 'The payment did not go through. You have not been charged.';
    } else {
      body.message = 'Waiting for you to confirm on your phone.';
    }

    res.json(body);
  } catch (err) {
    sendWalletError(res, err, 'Failed to check payment status');
  }
};

/*
========================================
M-PESA CALLBACK (Safaricom → us)
Authenticated by the secret in the URL; always answers 200 so Safaricom is satisfied.
========================================
*/
const ACK = { ResultCode: 0, ResultDesc: 'Accepted' };

/**
 * Shared gate for every Safaricom → us callback: the secret in the URL must match,
 * and (optionally) the caller's IP must be on MPESA_CALLBACK_IPS.
 */
const callbackAllowed = (req) => {
  if (!mpesa.verifyCallbackSecret(req.params.secret)) return false;

  const allowedIps = (process.env.MPESA_CALLBACK_IPS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowedIps.length && !allowedIps.includes(req.ip)) {
    console.warn('[Payments] M-Pesa callback from a non-allowed IP rejected');
    return false;
  }
  return true;
};

exports.mpesaCallback = async (req, res) => {
  if (!callbackAllowed(req)) return res.sendStatus(404);

  try {
    const cb = mpesa.parseCallback(req.body);
    if (!cb) return res.json(ACK);

    // Only act on requests WE created, and only if the merchant request id matches.
    const payment = await Payment.findOne({ checkoutRequestId: cb.checkoutRequestId })
      .select('merchantRequestId')
      .lean();
    if (!payment) return res.json(ACK);
    if (payment.merchantRequestId && cb.merchantRequestId && payment.merchantRequestId !== cb.merchantRequestId) {
      console.warn('[Payments] Callback merchantRequestId mismatch — ignored');
      return res.json(ACK);
    }

    if (cb.resultCode === 0) {
      const result = await wallet.completeTopUp({
        checkoutRequestId: cb.checkoutRequestId,
        receipt: cb.receipt,
        amountPaid: cb.amount,
        resultDesc: cb.resultDesc,
      });
      if (result.credited) console.log(`[Payments] Top-up credited (${result.amount})`);
    } else {
      await wallet.failTopUp({
        checkoutRequestId: cb.checkoutRequestId,
        resultCode: cb.resultCode,
        resultDesc: cb.resultDesc,
      });
    }
  } catch (err) {
    // Safaricom will not retry, but the status endpoint reconciles via STK query.
    console.error('[Payments] Callback processing error:', err.message);
  }

  return res.json(ACK);
};

/*
========================================
BUY A VIDEO WITH WALLET BALANCE
(also mounted at POST /api/videos/:id/purchase — same response shape as before)
========================================
*/
exports.purchaseVideo = async (req, res) => {
  try {
    const videoId = req.params.id;
    if (!isObjectId(videoId)) {
      return res.status(400).json({ success: false, message: 'Invalid purchase' });
    }

    const result = await wallet.purchaseVideo({ buyerId: req.user._id, videoId });

    res.json({
      success: true,
      message: 'Purchase successful',
      newBalance: result.newBalance,
      price: result.price,
      currency: result.currency,
    });
  } catch (err) {
    sendWalletError(res, err, 'Payment failed');
  }
};

/*
========================================
WITHDRAWALS — creator cash-out to M-Pesa
========================================
*/
const intEnv = (name, fallback) => {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Sends the payout after the HTTP response, so the client never waits on Safaricom. */
const dispatchInBackground = (withdrawalId) => {
  setImmediate(() => {
    wallet
      .dispatchWithdrawal(withdrawalId)
      .catch((err) => console.error('[Payments] Payout dispatch error:', err.message));
  });
};

const STATUS_MESSAGES = {
  pending_review: 'Your withdrawal is waiting for approval.',
  processing: 'Your withdrawal is being sent to your M-Pesa.',
  completed: 'Your withdrawal was sent to your M-Pesa.',
  failed: 'The withdrawal could not be completed. The money has been returned to your wallet.',
  rejected: 'Your withdrawal was declined. The money has been returned to your wallet.',
};

const parseAmount = (value) => {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d{1,9}$/.test(value.trim())) return Number(value.trim());
  return NaN;
};

exports.requestWithdrawal = async (req, res) => {
  try {
    if (!wallet.withdrawalsEnabled()) {
      return res.status(503).json({ success: false, code: 'WITHDRAWALS_DISABLED', message: 'Withdrawals are not available right now.' });
    }

    const amount = parseAmount(req.body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) {
      return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Enter a whole amount.' });
    }

    const idempotencyKey = req.get('Idempotency-Key') || req.body?.idempotencyKey;
    if (typeof idempotencyKey !== 'string' || !idempotencyKey) {
      return res.status(400).json({ success: false, code: 'INVALID_KEY', message: 'Missing request key.' });
    }

    const password = req.body?.password;
    if (typeof password !== 'string' || !password || password.length > 200) {
      return res.status(400).json({ success: false, code: 'PASSWORD_REQUIRED', message: 'Enter your password to confirm.' });
    }

    // req.user never carries the password hash, so load it just for this check.
    const account = await User.findById(req.user._id).select('password');
    const passwordOk = !!account && (await account.comparePassword(password));
    if (!passwordOk) {
      return res.status(403).json({ success: false, code: 'PASSWORD_INCORRECT', message: 'Incorrect password.' });
    }

    const result = await wallet.requestWithdrawal({
      userId: req.user._id,
      amount,
      idempotencyKey,
      ip: req.ip,
      userAgent: req.get('user-agent') || '',
    });

    if (result.needsDispatch) dispatchInBackground(result.withdrawal._id);

    const w = wallet.publicWithdrawal(result.withdrawal);
    return res.status(result.replayed ? 200 : 202).json({
      success: true,
      replayed: result.replayed,
      message: STATUS_MESSAGES[w.status] || STATUS_MESSAGES.processing,
      withdrawal: w,
      balance: (await wallet.getBalance(req.user._id)).balance,
    });
  } catch (err) {
    sendWalletError(res, err, 'Failed to start withdrawal');
  }
};

exports.getWithdrawals = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    res.json({ success: true, ...(await wallet.listWithdrawals(req.user._id, { page, limit })) });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load withdrawals');
  }
};

exports.getWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    if (!isObjectId(withdrawalId)) return res.status(400).json({ success: false, message: 'Invalid id.' });

    // Scoped to the owner: someone else's withdrawal looks like "not found".
    const w = await Withdrawal.findOne({ _id: withdrawalId, user: req.user._id }).lean();
    if (!w) return res.status(404).json({ success: false, message: 'Withdrawal not found.' });

    const view = wallet.publicWithdrawal(w);
    res.json({ success: true, withdrawal: view, message: STATUS_MESSAGES[view.status] || STATUS_MESSAGES.processing });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load withdrawal');
  }
};

/*
========================================
B2C CALLBACKS (Safaricom → us)
========================================
*/
exports.mpesaB2CResult = async (req, res) => {
  if (!callbackAllowed(req)) return res.sendStatus(404);

  try {
    const cb = mpesa.parseB2CResult(req.body);
    if (cb) {
      const outcome = await wallet.handleB2CResult(cb);
      if (outcome.completed) console.log('[Payments] Withdrawal completed');
      else if (outcome.failed) console.log(`[Payments] Withdrawal failed (code ${cb.resultCode}); refunded: ${!!outcome.refunded}`);
    }
  } catch (err) {
    // The withdrawal stays "processing"; the sweep flags it for an admin if no result is ever recorded.
    console.error('[Payments] B2C result processing error:', err.message);
  }

  return res.json(ACK);
};

exports.mpesaB2CTimeout = async (req, res) => {
  if (!callbackAllowed(req)) return res.sendStatus(404);

  try {
    const cb = mpesa.parseB2CResult(req.body);
    if (cb) await wallet.handleB2CTimeout({ originatorConversationId: cb.originatorConversationId });
  } catch (err) {
    console.error('[Payments] B2C timeout processing error:', err.message);
  }

  return res.json(ACK);
};

/*
========================================
ADMIN — withdrawal review queue
========================================
*/
const audit = async (req, { actionType, actionLabel, withdrawalId, description, reason = null, metadata = {} }) => {
  try {
    await AdminAuditLog.create({
      adminId: req.user._id,
      adminName: req.user.name || req.user.username || 'Unknown',
      adminRole: req.user.role,
      adminEmail: req.user.email,
      actionType,
      actionLabel,
      targetType: 'Withdrawal',
      targetId: withdrawalId,
      description,
      reason,
      ipAddress: req.ip,
      userAgent: String(req.get('user-agent') || '').slice(0, 300),
      metadata,
    });
  } catch (err) {
    console.error('[Payments] AUDIT LOG FAILED for a withdrawal decision:', err.message);
  }
};

const noteFrom = (req) => (typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) : '');

exports.adminListWithdrawals = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const flagged = req.query.flagged === 'true';
    res.json({ success: true, ...(await wallet.listWithdrawalsForAdmin({ status, flagged, page, limit })) });
  } catch (err) {
    sendWalletError(res, err, 'Failed to load withdrawals');
  }
};

exports.adminApproveWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const existing = await Withdrawal.findById(withdrawalId).select('amount').lean();
    if (!existing) return res.status(404).json({ success: false, message: 'Withdrawal not found' });

    // The biggest payouts need a super admin.
    const superThreshold = intEnv('WITHDRAW_SUPERADMIN_THRESHOLD', 100000);
    if (existing.amount >= superThreshold && req.user.role !== 'superadmin') {
      return res.status(403).json({
        success: false,
        code: 'SUPERADMIN_REQUIRED',
        message: 'Withdrawals of this size need super admin approval.',
      });
    }

    const approved = await wallet.approveWithdrawal({ withdrawalId, adminId: req.user._id, note: noteFrom(req) });
    await audit(req, {
      actionType: 'APPROVE_WITHDRAWAL',
      actionLabel: 'Approve Withdrawal',
      withdrawalId: approved._id,
      description: `Approved a withdrawal of ${approved.amount} ${approved.currency}`,
      reason: noteFrom(req) || null,
      metadata: { amount: approved.amount, userId: String(approved.user) },
    });

    dispatchInBackground(approved._id);
    res.json({
      success: true,
      message: 'Approved. The payout is being sent.',
      withdrawal: wallet.publicWithdrawal(approved),
    });
  } catch (err) {
    sendWalletError(res, err, 'Failed to approve withdrawal');
  }
};

exports.adminRejectWithdrawal = async (req, res) => {
  try {
    const note = noteFrom(req);
    if (note.length < 5) {
      return res.status(400).json({ success: false, code: 'NOTE_REQUIRED', message: 'Add a note explaining why it was declined.' });
    }

    const { withdrawalId } = req.params;
    const result = await wallet.rejectWithdrawal({ withdrawalId, adminId: req.user._id, note });
    await audit(req, {
      actionType: 'REJECT_WITHDRAWAL',
      actionLabel: 'Reject Withdrawal',
      withdrawalId,
      description: `Rejected a withdrawal of ${result.amount} and returned it to the wallet`,
      reason: note,
      metadata: { amount: result.amount, userId: String(result.userId) },
    });

    res.json({ success: true, message: 'Withdrawal declined and the money was returned to the wallet.' });
  } catch (err) {
    sendWalletError(res, err, 'Failed to reject withdrawal');
  }
};

exports.adminResolveWithdrawal = async (req, res) => {
  try {
    const { withdrawalId } = req.params;
    const outcome = req.body?.outcome;
    const receipt = typeof req.body?.receipt === 'string' ? req.body.receipt : '';

    const result = await wallet.resolveWithdrawal({
      withdrawalId,
      adminId: req.user._id,
      outcome,
      receipt,
      note: noteFrom(req),
    });

    await audit(req, {
      actionType: 'RESOLVE_WITHDRAWAL',
      actionLabel: 'Resolve Withdrawal',
      withdrawalId,
      description: `Resolved a flagged withdrawal as ${outcome}`,
      reason: noteFrom(req),
      metadata: { outcome, receipt: outcome === 'completed' ? receipt.trim().toUpperCase() : undefined },
    });

    res.json({
      success: true,
      message: result.refunded ? 'Marked as not sent. The money was returned to the wallet.' : 'Marked as sent.',
      outcome: result.outcome,
    });
  } catch (err) {
    sendWalletError(res, err, 'Failed to resolve withdrawal');
  }
};

exports.purchaseLive = (_req, res) =>
  res.status(400).json({ success: false, message: 'All live streams are free.' });

// ═══ END OF FILE: backend/controllers/paymentController.js ═══