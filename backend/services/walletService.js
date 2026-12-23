/**
 * File: backend/services/walletService.js
 * Purpose: All money movement. Controllers never touch `User.balance` directly.
 *
 * GUARANTEES
 *   - A debit only happens if the balance is sufficient, in ONE atomic database
 *     operation (`balance >= price` is part of the update filter). Two requests
 *     can no longer spend the same money twice (the old code read the balance,
 *     subtracted in memory and saved).
 *   - A video can only be purchased once per user: the purchase is claimed with
 *     an atomic "push if not present".
 *   - The buyer's debit, the creator's credit, the purchase record and the
 *     ledger entries succeed or fail TOGETHER (MongoDB transaction). On a
 *     database without transaction support (a standalone local mongod) the same
 *     steps run in a safe order with manual compensation — use a replica set /
 *     Atlas in production.
 *   - Every balance change writes an immutable WalletTransaction row. The
 *     ledger `reference` is unique, so one M-Pesa receipt can never credit a
 *     wallet twice, even if the callback is delivered repeatedly.
 *   - The creator now actually receives their share (80% by default). Before,
 *     the buyer was charged and nobody was paid.
 *
 *   - WITHDRAWALS (creator cash-out via M-Pesa B2C): only earned money can be
 *     withdrawn, the wallet is debited atomically first, the refund on failure
 *     happens at most once and ONLY when we are certain the payout did not
 *     happen. See the WITHDRAWALS section below. Creators and admins are told
 *     about outcomes through services/notificationService.js — best effort,
 *     sent AFTER the money work has committed, never able to affect it.
 *
 * CONFIGURATION
 *   PLATFORM_FEE_PERCENT  default 20
 *   WALLET_CURRENCY       e.g. KES. If unset, prices are used as plain numbers
 *                         (legacy behaviour). If set, videos priced in another
 *                         currency need a rate in FX_RATES, e.g. {"USD":129}.
 *
 *   WITHDRAWALS (all optional; defaults shown). Requires WALLET_CURRENCY=KES
 *   and the B2C variables documented in utils/mpesa.js.
 *   WITHDRAWALS_ENABLED          set to "false" to switch cash-outs off instantly
 *   WITHDRAW_MIN                 100      smallest withdrawal (whole KES)
 *   WITHDRAW_MAX                 150000   largest single withdrawal
 *   WITHDRAW_DAILY_MAX           150000   total per user per rolling 24h
 *   WITHDRAW_DAILY_COUNT         3        requests per user per rolling 24h
 *   WITHDRAW_FEE                 0        flat fee in whole KES (kept by the platform)
 *   WITHDRAW_REVIEW_THRESHOLD    20000    this amount or more waits for admin approval
 *   WITHDRAW_REVIEW_FIRST        true     a user's first withdrawal waits for approval
 *   WITHDRAW_REVIEW_NEW_PHONE    true     a withdrawal to a phone number that has never
 *                                         been paid out before waits for approval
 *                                         (also when another account was paid to that number)
 *   WITHDRAW_PASSWORD_COOLDOWN_HOURS 24   withdrawals paused after a password change
 *   WITHDRAW_EARNINGS_HOLD_DAYS  0        days after a sale before its earnings can be
 *                                         withdrawn (0 = no waiting period, maximum 60)
 */

'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Video = require('../models/Video');
const Payment = require('../models/Payment');
const WalletTransaction = require('../models/WalletTransaction');
const Withdrawal = require('../models/Withdrawal');
const WithdrawalLock = require('../models/WithdrawalLock');
const mpesa = require('../utils/mpesa');

class WalletError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    this.name = 'WalletError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

// ─────────────────────────────────────────────
// MONEY HELPERS
// ─────────────────────────────────────────────

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const platformFeePercent = () => {
  const n = Number(process.env.PLATFORM_FEE_PERCENT);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 90) : 20;
};

const walletCurrency = () => (process.env.WALLET_CURRENCY ? process.env.WALLET_CURRENCY.toUpperCase() : null);

const fxRates = () => {
  try {
    const parsed = JSON.parse(process.env.FX_RATES || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

/** Price of a video expressed in the wallet's currency, or null if it cannot be converted. */
const priceInWalletCurrency = (video) => {
  const videoCurrency = String(video.currency || 'USD').toUpperCase();
  const wallet = walletCurrency();

  if (!wallet) return { price: round2(video.price), currency: videoCurrency }; // legacy mode
  if (videoCurrency === wallet) return { price: round2(video.price), currency: wallet };

  const rate = Number(fxRates()[videoCurrency]);
  if (rate > 0) return { price: round2(video.price * rate), currency: wallet };
  return null;
};

const ledgerCurrency = () => walletCurrency() || 'KES';

// ─────────────────────────────────────────────
// TRANSACTION RUNNER
// ─────────────────────────────────────────────

const isTransactionUnsupported = (err) => {
  if (!err) return false;
  // Newer drivers wrap the server's message, so look at the wrapped text as well.
  const text = [err.message, err.errorResponse?.message, err.errorResponse?.originalError?.message]
    .filter(Boolean)
    .join(' | ');
  return (
    err.code === 20 ||
    /Transaction numbers are only allowed|replica set member|transactions? (are|is) not supported|does not support retryable writes/i.test(text)
  );
};

/**
 * Runs `work(session)` inside a MongoDB transaction. On a deployment without
 * transaction support it runs `work(null)` instead (the work function then
 * compensates manually on failure).
 */
const runInTransaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } catch (err) {
    if (isTransactionUnsupported(err)) return work(null);
    throw err;
  } finally {
    session.endSession();
  }
};

const optsFor = (session) => (session ? { session } : {});

// ─────────────────────────────────────────────
// PURCHASE A VIDEO
// ─────────────────────────────────────────────

/**
 * @returns {Promise<{ newBalance:number, price:number, creatorCut:number, platformFee:number, currency:string }>}
 * @throws {WalletError}
 */
const purchaseVideo = async ({ buyerId, videoId }) => {
  const video = await Video.findById(videoId)
    .select('creator isPaid price currency status isDeleted title')
    .lean();

  if (!video || video.isDeleted || video.status !== 'released') {
    throw new WalletError(400, 'INVALID_PURCHASE', 'Invalid purchase');
  }
  if (!video.isPaid) throw new WalletError(400, 'FREE_VIDEO', 'Video is free');
  if (String(video.creator) === String(buyerId)) {
    throw new WalletError(400, 'OWN_VIDEO', 'You cannot purchase your own video');
  }

  const priced = priceInWalletCurrency(video);
  if (!priced) throw new WalletError(400, 'CURRENCY_UNSUPPORTED', 'This video cannot be purchased with a wallet balance');
  const { price, currency } = priced;
  if (!(price > 0)) throw new WalletError(400, 'INVALID_PRICE', 'This video has no valid price');

  const creatorExists = await User.exists({ _id: video.creator });
  if (!creatorExists) throw new WalletError(409, 'CREATOR_UNAVAILABLE', 'The creator of this video is unavailable');

  const platformFee = round2((price * platformFeePercent()) / 100);
  const creatorCut = round2(price - platformFee);
  const nonce = new mongoose.Types.ObjectId().toString();
  const title = String(video.title || 'video').slice(0, 120);

  const work = async (session) => {
    const opts = optsFor(session);
    const done = []; // for manual compensation when there is no transaction

    const undo = async () => {
      if (session) return; // the transaction rolls everything back by itself
      if (done.includes('credit')) {
        await User.updateOne({ _id: video.creator }, { $inc: { balance: -creatorCut, lifetimeEarnings: -creatorCut } });
      }
      if (done.includes('debit')) await User.updateOne({ _id: buyerId }, { $inc: { balance: price } });
      if (done.includes('claim')) await Video.updateOne({ _id: videoId }, { $pull: { purchases: { user: buyerId } } });
    };

    try {
      // 1) Claim the purchase — atomic "add if this user is not already in the list".
      const claim = await Video.updateOne(
        { _id: videoId, 'purchases.user': { $ne: buyerId } },
        { $push: { purchases: { user: buyerId, purchasedAt: new Date() } } },
        opts
      );
      if (claim.modifiedCount !== 1) throw new WalletError(400, 'ALREADY_PURCHASED', 'Already purchased');
      done.push('claim');

      // 2) Debit the buyer — only succeeds if the balance covers the price.
      const buyer = await User.findOneAndUpdate(
        { _id: buyerId, balance: { $gte: price } },
        { $inc: { balance: -price } },
        { returnDocument: 'after', projection: { balance: 1 }, ...opts }
      );
      if (!buyer) {
        const current = await User.findById(buyerId).select('balance').lean();
        throw new WalletError(402, 'INSUFFICIENT_BALANCE', 'Insufficient balance', {
          required: price,
          balance: current?.balance ?? 0,
        });
      }
      done.push('debit');

      // 3) Pay the creator their share.
      const creator = await User.findOneAndUpdate(
        { _id: video.creator },
        { $inc: { balance: creatorCut, lifetimeEarnings: creatorCut } },
        { returnDocument: 'after', projection: { balance: 1 }, ...opts }
      );
      if (!creator) throw new WalletError(409, 'CREATOR_UNAVAILABLE', 'The creator of this video is unavailable');
      done.push('credit');

      // 4) Ledger.
      const entries = [
        {
          user: buyerId,
          type: 'purchase',
          amount: -price,
          balanceAfter: buyer.balance,
          currency,
          reference: `purchase:${nonce}`,
          description: `Purchased "${title}"`,
          video: videoId,
          counterparty: video.creator,
        },
        {
          user: video.creator,
          type: 'earning',
          amount: creatorCut,
          balanceAfter: creator.balance,
          currency,
          reference: `earning:${nonce}`,
          description: `Sale of "${title}"`,
          video: videoId,
          counterparty: buyerId,
        },
      ];
      if (platformFee > 0) {
        entries.push({
          user: null,
          type: 'platform_fee',
          amount: platformFee,
          currency,
          reference: `fee:${nonce}`,
          description: `Platform fee on "${title}"`,
          video: videoId,
          counterparty: buyerId,
        });
      }
      await WalletTransaction.insertMany(entries, { ordered: true, ...opts });

      return { newBalance: buyer.balance, price, creatorCut, platformFee, currency };
    } catch (err) {
      await undo().catch((e) => console.error('[Wallet] COMPENSATION FAILED — manual review needed:', e.message));
      throw err;
    }
  };

  return runInTransaction(work);
};

// ─────────────────────────────────────────────
// TOP-UP COMPLETION / FAILURE (called from the M-Pesa callback or reconciliation)
// ─────────────────────────────────────────────

/**
 * Credits the wallet for a successful M-Pesa payment. Idempotent: calling it
 * again for the same CheckoutRequestID does nothing.
 * @returns {Promise<{ credited: boolean, reason?: string, balance?: number, amount?: number }>}
 */
const completeTopUp = async ({ checkoutRequestId, receipt = null, amountPaid = null, resultDesc = '' }) => {
  const work = async (session) => {
    const opts = optsFor(session);
    let flipped = null;

    try {
      // A late success callback may arrive after we marked the request "expired" — still honour it.
      const $set = {
        status: 'completed',
        completedAt: new Date(),
        resultCode: 0,
        resultDesc: String(resultDesc || '').slice(0, 300),
      };
      if (receipt) $set.mpesaReceipt = receipt;

      flipped = await Payment.findOneAndUpdate(
        { checkoutRequestId, status: { $in: ['pending', 'expired'] } },
        { $set },
        { returnDocument: 'after', ...opts }
      );
      if (!flipped) return { credited: false, reason: 'not_pending' };

      // Credit what was actually paid when Safaricom told us; otherwise what we asked for.
      const credit = round2(Number.isFinite(amountPaid) && amountPaid > 0 ? amountPaid : flipped.amount);

      const user = await User.findOneAndUpdate(
        { _id: flipped.user },
        { $inc: { balance: credit } },
        { returnDocument: 'after', projection: { balance: 1 }, ...opts }
      );
      if (!user) throw new WalletError(409, 'USER_UNAVAILABLE', 'Account unavailable');

      await WalletTransaction.create(
        [
          {
            user: flipped.user,
            type: 'topup',
            amount: credit,
            balanceAfter: user.balance,
            currency: flipped.currency || ledgerCurrency(),
            reference: `topup:${checkoutRequestId}`,
            description: receipt ? `M-Pesa top-up (${receipt})` : 'M-Pesa top-up',
            payment: flipped._id,
            meta: credit !== flipped.amount ? { requested: flipped.amount, paid: credit } : undefined,
          },
        ],
        opts
      );

      return { credited: true, balance: user.balance, amount: credit };
    } catch (err) {
      if (!session && flipped) {
        // No transaction available: put the payment back so a retry can credit it.
        await Payment.updateOne({ _id: flipped._id }, { $set: { status: 'pending' } }).catch(() => {});
      }
      if (err && err.code === 11000) return { credited: false, reason: 'already_credited' };
      throw err;
    }
  };

  return runInTransaction(work);
};

/** Marks a pending top-up as failed / cancelled. Never touches a completed one. */
const failTopUp = async ({ checkoutRequestId, resultCode, resultDesc }) => {
  const cancelled = Number(resultCode) === 1032; // customer pressed cancel
  const res = await Payment.updateOne(
    { checkoutRequestId, status: 'pending' },
    {
      $set: {
        status: cancelled ? 'cancelled' : 'failed',
        resultCode: Number.isFinite(Number(resultCode)) ? Number(resultCode) : null,
        resultDesc: String(resultDesc || '').slice(0, 300),
        failureReason: cancelled ? 'cancelled_by_user' : 'mpesa_failed',
      },
    }
  );
  return { updated: res.modifiedCount === 1, cancelled };
};

// ─────────────────────────────────────────────
// READ HELPERS
// ─────────────────────────────────────────────

const getBalance = async (userId) => {
  const u = await User.findById(userId).select('balance lifetimeEarnings').lean();
  return { balance: u?.balance ?? 0, lifetimeEarnings: u?.lifetimeEarnings ?? 0, currency: ledgerCurrency() };
};

const publicEntry = (t) => ({
  id: t._id,
  type: t.type,
  amount: t.amount,
  balanceAfter: t.balanceAfter,
  currency: t.currency,
  description: t.description,
  video: t.video || null,
  createdAt: t.createdAt,
});

const listTransactions = async (userId, { page = 1, limit = 20, type } = {}) => {
  const filter = { user: userId };
  if (type && WalletTransaction.TYPES.includes(type)) filter.type = type;

  const [items, total] = await Promise.all([
    WalletTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    WalletTransaction.countDocuments(filter),
  ]);

  return { items: items.map(publicEntry), total, page, pages: Math.ceil(total / limit) };
};

const getEarnings = async (userId) => {
  const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const [{ balance, lifetimeEarnings, currency }, agg, recent] = await Promise.all([
    getBalance(userId),
    WalletTransaction.aggregate([
      { $match: { user: new mongoose.Types.ObjectId(String(userId)), type: 'earning', createdAt: { $gte: since } } },
      { $group: { _id: null, total: { $sum: '$amount' }, sales: { $sum: 1 } } },
    ]),
    WalletTransaction.find({ user: userId, type: 'earning' }).sort({ createdAt: -1 }).limit(10).lean(),
  ]);

  return {
    balance,
    currency,
    lifetimeEarnings,
    last30Days: { total: round2(agg[0]?.total || 0), sales: agg[0]?.sales || 0 },
    recentSales: recent.map(publicEntry),
  };
};

// ═════════════════════════════════════════════
// WITHDRAWALS — creator cash-out to M-Pesa (B2C)
// ═════════════════════════════════════════════
//
// FLOW
//   requestWithdrawal()  checks → atomic debit → Withdrawal row → ledger row
//   dispatchWithdrawal() sends the payout to Safaricom (called AFTER the above commits)
//   handleB2CResult()    Safaricom's answer: completed, or failed → refund once
//   handleB2CTimeout()   outcome unknown → flagged for a human, money stays held
//   approve / reject / resolve    admin tools for the review queue
//   sweepWithdrawals()   housekeeping, meant to run every few minutes (cron)
//
// RULES THAT PROTECT MONEY
//   1. Only money EARNED from sales can be withdrawn. Top-ups cannot be cashed
//      out (stops "top up with a stolen / reversible payment, then withdraw").
//      With WITHDRAW_EARNINGS_HOLD_DAYS set, an earning also has to be that many
//      days old ("clearing period"), which leaves time to spot self-dealing
//      (buying from your own second account) or a disputed top-up.
//   2. The wallet is debited first, atomically (`balance >= amount` in the
//      update filter). The refund on failure happens at most once.
//   3. We refund ONLY when we are certain the payout did not happen. A timeout,
//      a 5xx or a network error is "unknown": the money stays held and a human
//      checks the M-Pesa portal (resolveWithdrawal).
//   4. A per-user lock serialises requests, so limits cannot be raced.
//   5. First withdrawal, large withdrawals, and any withdrawal to a phone number
//      that has never been paid out before wait for admin approval. The third
//      rule is based on payout history, not on a profile field, so it holds no
//      matter which code path changed the phone number. A number that ANOTHER
//      account was paid to is flagged too ("shared_number"): several accounts
//      cashing out to one phone is the usual shape of fraud rings.
//   6. A result we cannot understand (no usable ResultCode) NEVER refunds: the
//      payout may have gone through, so it is held for a human ("unclear_result").
//   7. A banned / deactivated / deleted account's withdrawal cannot be approved
//      or sent; it is held for a human ("account_blocked").

const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const MPESA_RECEIPT_RE = /^[A-Z0-9]{8,20}$/;
const LOCK_MS = 20 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const intEnv = (name, fallback, min = 0) => {
  const n = parseInt(process.env[name], 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
};

const withdrawalConfig = () => {
  const min = intEnv('WITHDRAW_MIN', 100, 1);
  const max = Math.max(min, intEnv('WITHDRAW_MAX', 150000, 1));
  return {
    min,
    max,
    dailyMax: Math.max(max, intEnv('WITHDRAW_DAILY_MAX', 150000, 1)),
    dailyCount: intEnv('WITHDRAW_DAILY_COUNT', 3, 1),
    fee: Math.min(intEnv('WITHDRAW_FEE', 0, 0), min - 1), // flat fee in whole shillings, always < min
    reviewThreshold: intEnv('WITHDRAW_REVIEW_THRESHOLD', 20000, 1),
    reviewFirst: process.env.WITHDRAW_REVIEW_FIRST !== 'false',
    reviewNewPhone: process.env.WITHDRAW_REVIEW_NEW_PHONE !== 'false',
    passwordCooldownHours: intEnv('WITHDRAW_PASSWORD_COOLDOWN_HOURS', 24, 0),
    earningsHoldDays: Math.min(60, intEnv('WITHDRAW_EARNINGS_HOLD_DAYS', 0, 0)),
  };
};

/** M-Pesa pays out in KES, so withdrawals need the wallet to be explicitly in KES. */
const withdrawalsEnabled = () =>
  process.env.WITHDRAWALS_ENABLED !== 'false' && walletCurrency() === 'KES' && mpesa.isB2CConfigured();

const maskPhone = (p) => (typeof p === 'string' && p.length >= 10 ? `${p.slice(0, 6)}***${p.slice(-3)}` : '');

/**
 * Fire-and-forget notification. Runs after the current work has finished, and any
 * error is only logged: a notification problem must never change what happens to
 * someone's money.
 */
const notify = (method, payload) => {
  setImmediate(() => {
    try {
      const NotificationService = require('./notificationService');
      Promise.resolve(NotificationService[method](...payload)).catch((err) =>
        console.error(`[Wallet] Notification "${method}" failed:`, err.message)
      );
    } catch (err) {
      console.error(`[Wallet] Notification "${method}" failed:`, err.message);
    }
  });
};

const publicWithdrawal = (w) => ({
  id: w._id,
  amount: w.amount,
  fee: w.fee,
  netAmount: w.netAmount,
  currency: w.currency,
  phone: maskPhone(w.phone),
  status: w.status === 'pending_review' ? 'pending_review' : w.status,
  mpesaReceipt: w.mpesaReceipt || null,
  createdAt: w.createdAt,
  completedAt: w.completedAt || null,
});

const adminWithdrawal = (w) => ({
  ...publicWithdrawal(w),
  user: w.user,
  phone: w.phone,
  reviewRequired: !!w.reviewRequired,
  reviewReason: w.reviewReason || '',
  reviewedBy: w.reviewedBy || null,
  reviewedAt: w.reviewedAt || null,
  reviewNote: w.reviewNote || '',
  failureReason: w.failureReason || '',
  resultCode: w.resultCode ?? null,
  resultDesc: w.resultDesc || '',
  originatorConversationId: w.originatorConversationId || null,
  conversationId: w.conversationId || null,
  sentAt: w.sentAt || null,
  refundedAt: w.refundedAt || null,
  requestIp: w.requestIp || '',
});

// ── per-user lock ──────────────────────────────────────────────────────────
const acquireLock = async (userId) => {
  const now = new Date();
  try {
    await WithdrawalLock.findOneAndUpdate(
      { user: userId, until: { $lt: now } },
      { $set: { until: new Date(now.getTime() + LOCK_MS) } },
      { upsert: true }
    );
    return true;
  } catch (err) {
    if (err && err.code === 11000) return false; // lock held by another request
    throw err;
  }
};

const releaseLock = (userId) => WithdrawalLock.updateOne({ user: userId }, { $set: { until: new Date(0) } });

// ── what can be withdrawn ──────────────────────────────────────────────────
/**
 * Earnings that have not been withdrawn yet (refunded withdrawals count as not withdrawn).
 *   all     = every such earning
 *   matured = the part that has cleared: earnings at least `holdDays` days old
 *             (with holdDays = 0 everything has cleared)
 */
const earningsSummary = async (userId, holdDays) => {
  const cutoff = new Date(Date.now() - holdDays * DAY_MS);
  const agg = await WalletTransaction.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(String(userId)),
        type: { $in: ['earning', 'withdrawal', 'withdrawal_refund'] },
      },
    },
    {
      $group: {
        _id: null,
        all: { $sum: '$amount' },
        held: {
          $sum: { $cond: [{ $and: [{ $eq: ['$type', 'earning'] }, { $gt: ['$createdAt', cutoff] }] }, '$amount', 0] },
        },
      },
    },
  ]);
  const all = Math.max(0, round2(agg[0]?.all || 0));
  const held = Math.max(0, round2(agg[0]?.held || 0));
  return { all, matured: Math.max(0, round2(all - held)) };
};

/**
 * What the creator can withdraw right now, and what is still in the clearing period.
 * (Spending wallet money on purchases is assumed to use cleared money first.)
 */
const getWithdrawable = async (userId) => {
  const cfg = withdrawalConfig();
  const [{ balance }, e] = await Promise.all([getBalance(userId), earningsSummary(userId, cfg.earningsHoldDays)]);
  const withdrawable = Math.max(0, Math.floor(Math.min(balance, e.matured)));
  const reachable = Math.max(0, Math.floor(Math.min(balance, e.all)));
  return { balance, withdrawable, clearing: Math.max(0, reachable - withdrawable), currency: ledgerCurrency() };
};

const getWithdrawalInfo = async (userId) => {
  const cfg = withdrawalConfig();
  const { withdrawable, clearing } = await getWithdrawable(userId);

  // When does the next earning clear?
  let clearsAt = null;
  if (cfg.earningsHoldDays > 0 && clearing > 0) {
    const cutoff = new Date(Date.now() - cfg.earningsHoldDays * DAY_MS);
    const next = await WalletTransaction.findOne({ user: userId, type: 'earning', createdAt: { $gt: cutoff } })
      .sort({ createdAt: 1 })
      .select('createdAt')
      .lean();
    if (next) clearsAt = new Date(new Date(next.createdAt).getTime() + cfg.earningsHoldDays * DAY_MS);
  }

  return {
    enabled: withdrawalsEnabled(),
    method: 'mpesa',
    currency: 'KES',
    withdrawable,
    clearing,
    clearsAt,
    holdDays: cfg.earningsHoldDays,
    min: cfg.min,
    max: cfg.max,
    fee: cfg.fee,
    dailyMax: cfg.dailyMax,
    dailyCount: cfg.dailyCount,
  };
};

// ── request ────────────────────────────────────────────────────────────────
const replayOf = (existing, amount) => {
  if (existing.amount !== amount) {
    throw new WalletError(409, 'IDEMPOTENCY_MISMATCH', 'This request key was already used for a different amount.');
  }
  return { withdrawal: existing, replayed: true, needsDispatch: false };
};

/**
 * Creates a withdrawal: runs every check, debits the wallet and records it.
 * Does NOT contact Safaricom — call dispatchWithdrawal() afterwards when
 * `needsDispatch` is true. The caller must already have verified the user's password.
 *
 * @returns {Promise<{ withdrawal: object, replayed: boolean, needsDispatch: boolean }>}
 * @throws {WalletError}
 */
const requestWithdrawal = async ({ userId, amount, idempotencyKey, ip = '', userAgent = '' }) => {
  if (!withdrawalsEnabled()) {
    throw new WalletError(503, 'WITHDRAWALS_DISABLED', 'Withdrawals are not available right now.');
  }
  const cfg = withdrawalConfig();

  if (!Number.isInteger(amount) || amount < cfg.min || amount > cfg.max) {
    throw new WalletError(400, 'INVALID_AMOUNT', `Enter a whole amount between ${cfg.min} and ${cfg.max}.`, {
      min: cfg.min,
      max: cfg.max,
    });
  }
  if (typeof idempotencyKey !== 'string' || !IDEMPOTENCY_KEY_RE.test(idempotencyKey)) {
    throw new WalletError(400, 'INVALID_KEY', 'Invalid request key.');
  }

  const earlier = await Withdrawal.findOne({ user: userId, idempotencyKey }).lean();
  if (earlier) return replayOf(earlier, amount);

  if (!(await acquireLock(userId))) {
    throw new WalletError(429, 'BUSY', 'Another withdrawal is being processed. Please try again in a moment.');
  }

  try {
    // A twin request may have finished between our first look and taking the lock.
    const twin = await Withdrawal.findOne({ user: userId, idempotencyKey }).lean();
    if (twin) return replayOf(twin, amount);

    const user = await User.findById(userId).select('balance isBanned isDeactivated phoneNumber lastPasswordChange').lean();
    if (!user || user.isBanned || user.isDeactivated) {
      throw new WalletError(403, 'ACCOUNT_BLOCKED', 'Withdrawals are not available for this account.');
    }

    const phone = mpesa.normalizePhone(user.phoneNumber);
    if (!phone) {
      throw new WalletError(400, 'PHONE_REQUIRED', 'Add a valid M-Pesa phone number to your profile before withdrawing.');
    }

    if (cfg.passwordCooldownHours > 0 && user.lastPasswordChange) {
      const since = Date.now() - new Date(user.lastPasswordChange).getTime();
      if (since < cfg.passwordCooldownHours * 60 * 60 * 1000) {
        throw new WalletError(
          403,
          'RECENT_PASSWORD_CHANGE',
          `For your security, withdrawals are paused for ${cfg.passwordCooldownHours} hours after a password change.`
        );
      }
    }

    // Daily limits (pending, processing and completed count; failed / rejected do not).
    const day = await Withdrawal.aggregate([
      {
        $match: {
          user: new mongoose.Types.ObjectId(String(userId)),
          createdAt: { $gte: new Date(Date.now() - DAY_MS) },
          status: { $in: ['pending_review', 'processing', 'completed'] },
        },
      },
      { $group: { _id: null, total: { $sum: '$amount' }, count: { $sum: 1 } } },
    ]);
    const usedAmount = day[0]?.total || 0;
    const usedCount = day[0]?.count || 0;
    if (usedCount >= cfg.dailyCount) {
      throw new WalletError(429, 'DAILY_COUNT_LIMIT', 'You have reached the daily withdrawal limit. Try again tomorrow.');
    }
    if (usedAmount + amount > cfg.dailyMax) {
      throw new WalletError(429, 'DAILY_AMOUNT_LIMIT', 'This would exceed your daily withdrawal limit.', {
        remainingToday: Math.max(0, cfg.dailyMax - usedAmount),
      });
    }

    // Only earned money that has cleared can be withdrawn.
    const e = await earningsSummary(userId, cfg.earningsHoldDays);
    const balanceNow = user.balance || 0;
    const withdrawable = Math.max(0, Math.floor(Math.min(balanceNow, e.matured)));
    if (amount > withdrawable) {
      const reachable = Math.max(0, Math.floor(Math.min(balanceNow, e.all)));
      const stillClearing = cfg.earningsHoldDays > 0 && amount <= reachable;
      const hasBalance = balanceNow >= amount;
      throw new WalletError(
        402,
        stillClearing ? 'EARNINGS_CLEARING' : hasBalance ? 'NOT_WITHDRAWABLE' : 'INSUFFICIENT_BALANCE',
        stillClearing
          ? `Some of your earnings are still clearing (${cfg.earningsHoldDays} days after each sale). You can withdraw up to KES ${withdrawable.toLocaleString('en-US')} now.`
          : hasBalance
            ? 'You can only withdraw money you have earned from sales.'
            : 'Insufficient balance',
        { withdrawable, balance: balanceNow, clearing: Math.max(0, reachable - withdrawable) }
      );
    }

    // Manual review: large amounts, the first withdrawal, and a payout number we
    // have never successfully paid. (Several reasons can apply at once.)
    const reasons = [];
    if (amount >= cfg.reviewThreshold) reasons.push('large_amount');

    const hasCompleted = await Withdrawal.exists({ user: userId, status: 'completed' });
    const trustedByThisUser = hasCompleted ? await Withdrawal.exists({ user: userId, status: 'completed', phone }) : null;
    if (!hasCompleted) {
      if (cfg.reviewFirst) reasons.push('first_withdrawal');
    } else if (cfg.reviewNewPhone && !trustedByThisUser) {
      reasons.push('new_phone_number');
    }
    // A number this creator has never been paid at, but ANOTHER account was / is being paid to:
    // several accounts cashing out to one phone is the usual shape of fraud rings. (A number the
    // creator was already paid at is not re-flagged, so families sharing a phone are not nagged.)
    if (cfg.reviewNewPhone && !trustedByThisUser) {
      const usedByOthers = await Withdrawal.exists({
        phone,
        user: { $ne: userId },
        status: { $in: ['pending_review', 'processing', 'completed'] },
      });
      if (usedByOthers) reasons.push('shared_number');
    }
    const reviewReason = reasons.join(',');

    const fee = cfg.fee;
    const withdrawalId = new mongoose.Types.ObjectId();

    const work = async (session) => {
      const opts = optsFor(session);
      const done = [];

      const undo = async () => {
        if (session) return; // the transaction rolls everything back by itself
        if (done.includes('withdrawal')) await Withdrawal.deleteOne({ _id: withdrawalId });
        if (done.includes('debit')) await User.updateOne({ _id: userId }, { $inc: { balance: amount } });
      };

      try {
        const debited = await User.findOneAndUpdate(
          { _id: userId, balance: { $gte: amount } },
          { $inc: { balance: -amount } },
          { returnDocument: 'after', projection: { balance: 1 }, ...opts }
        );
        if (!debited) {
          throw new WalletError(402, 'INSUFFICIENT_BALANCE', 'Insufficient balance', { balance: user.balance || 0 });
        }
        done.push('debit');

        const [created] = await Withdrawal.create(
          [
            {
              _id: withdrawalId,
              user: userId,
              amount,
              fee,
              netAmount: amount - fee,
              currency: 'KES',
              phone,
              status: reviewReason ? 'pending_review' : 'processing',
              idempotencyKey,
              originatorConversationId: mpesa.newOriginatorConversationId(),
              reviewRequired: !!reviewReason,
              reviewReason,
              requestIp: String(ip || '').slice(0, 64),
              userAgent: String(userAgent || '').slice(0, 300),
            },
          ],
          opts
        );
        done.push('withdrawal');

        await WalletTransaction.create(
          [
            {
              user: userId,
              type: 'withdrawal',
              amount: -amount,
              balanceAfter: debited.balance,
              currency: 'KES',
              reference: `withdrawal:${withdrawalId}`,
              description: `Withdrawal to M-Pesa ${maskPhone(phone)}`,
              withdrawal: withdrawalId,
              meta: { fee },
            },
          ],
          opts
        );

        return created.toObject();
      } catch (err) {
        await undo().catch((e) => console.error('[Wallet] WITHDRAWAL COMPENSATION FAILED — manual review needed:', e.message));
        throw err;
      }
    };

    let withdrawal;
    try {
      withdrawal = await runInTransaction(work);
    } catch (err) {
      if (err && err.code === 11000) {
        const again = await Withdrawal.findOne({ user: userId, idempotencyKey }).lean();
        if (again) return replayOf(again, amount);
      }
      throw err;
    }

    if (withdrawal.status === 'pending_review') {
      notify('notifyWithdrawalWaiting', [userId, { withdrawalId: withdrawal._id, amount: withdrawal.amount }]);
      notify('notifyAdminsWithdrawalReview', [
        { withdrawalId: withdrawal._id, amount: withdrawal.amount, reviewReason: withdrawal.reviewReason, ownerId: userId },
      ]);
    }

    return { withdrawal, replayed: false, needsDispatch: withdrawal.status === 'processing' };
  } finally {
    await releaseLock(userId).catch(() => {});
  }
};

// ── refund (the ONLY place a withdrawal is ever paid back) ─────────────────
/**
 * Marks a withdrawal failed / rejected and returns the money to the wallet —
 * exactly once (`refundedAt: null` is part of the atomic filter).
 *   status 'failed'   from 'processing'      (payout did not happen)
 *   status 'rejected' from 'pending_review'  (an admin said no)
 */
const failWithdrawal = async ({ withdrawalId, status = 'failed', reason, resultCode = null, resultDesc = '', reviewer = null, note = '' }) => {
  const from = status === 'rejected' ? 'pending_review' : 'processing';

  const work = async (session) => {
    const opts = optsFor(session);
    let flipped = null;
    let credited = false;

    try {
      const $set = {
        status,
        failureReason: String(reason || '').slice(0, 200),
        resultCode: Number.isFinite(Number(resultCode)) && resultCode !== null ? Number(resultCode) : null,
        resultDesc: String(resultDesc || '').slice(0, 300),
        refundedAt: new Date(),
        reviewRequired: false,
      };
      if (reviewer) {
        $set.reviewedBy = reviewer;
        $set.reviewedAt = new Date();
        $set.reviewNote = String(note || '').slice(0, 300);
      }

      flipped = await Withdrawal.findOneAndUpdate(
        { _id: withdrawalId, status: from, refundedAt: null },
        { $set },
        { returnDocument: 'after', ...opts }
      );
      if (!flipped) return { refunded: false, reason: 'not_refundable' };

      const user = await User.findOneAndUpdate(
        { _id: flipped.user },
        { $inc: { balance: flipped.amount } },
        { returnDocument: 'after', projection: { balance: 1 }, ...opts }
      );
      if (!user) throw new WalletError(409, 'USER_UNAVAILABLE', 'Account unavailable');
      credited = true;

      await WalletTransaction.create(
        [
          {
            user: flipped.user,
            type: 'withdrawal_refund',
            amount: flipped.amount,
            balanceAfter: user.balance,
            currency: flipped.currency || 'KES',
            reference: `withdrawal_refund:${flipped._id}`,
            description: status === 'rejected' ? 'Withdrawal declined — money returned' : 'Withdrawal failed — money returned',
            withdrawal: flipped._id,
          },
        ],
        opts
      );

      return { refunded: true, balance: user.balance, amount: flipped.amount, userId: flipped.user };
    } catch (err) {
      if (!session && flipped) {
        // No transaction available: undo by hand so a retry can refund cleanly.
        if (credited) await User.updateOne({ _id: flipped.user }, { $inc: { balance: -flipped.amount } }).catch(() => {});
        await Withdrawal.updateOne({ _id: flipped._id }, { $set: { status: from, refundedAt: null } }).catch(() => {});
      }
      if (err && err.code === 11000) return { refunded: false, reason: 'already_refunded' };
      throw err;
    }
  };

  const outcome = await runInTransaction(work);
  if (outcome && outcome.refunded) {
    const payload = [outcome.userId, { withdrawalId, amount: outcome.amount }];
    notify(status === 'rejected' ? 'notifyWithdrawalRejected' : 'notifyWithdrawalFailed', payload);
  }
  return outcome;
};

// ── account status ─────────────────────────────────────────────────────────
/** True when the account is banned, deactivated or deleted (the User model hides deleted users, so they read as null). */
const accountBlocked = async (userId) => {
  const u = await User.findById(userId).select('isBanned isDeactivated').lean();
  return !u || !!u.isBanned || !!u.isDeactivated;
};

// ── sending the payout ─────────────────────────────────────────────────────
const flagForReview = (withdrawalId, reason) =>
  Withdrawal.updateOne({ _id: withdrawalId, status: 'processing' }, { $set: { reviewRequired: true, reviewReason: reason } });

/**
 * Sends one approved/processing withdrawal to Safaricom. Safe to call twice:
 * only the call that wins the atomic `sentAt` claim actually sends.
 *
 * @returns {Promise<{ dispatched: boolean, reason?: string, refunded?: boolean }>}
 */
const dispatchWithdrawal = async (withdrawalId) => {
  const claimed = await Withdrawal.findOneAndUpdate(
    { _id: withdrawalId, status: 'processing', sentAt: null },
    { $set: { sentAt: new Date() } },
    { returnDocument: 'after' }
  ).lean();
  if (!claimed) return { dispatched: false, reason: 'not_dispatchable' };

  // Never pay out for an account that was banned / deactivated / deleted in the meantime.
  if (await accountBlocked(claimed.user)) {
    console.warn(`[Wallet] Withdrawal ${claimed._id} NOT sent: the account is banned, deactivated or deleted — flagged for review`);
    await flagForReview(claimed._id, 'account_blocked').catch(() => {});
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: claimed._id, amount: claimed.amount, reviewReason: 'account_blocked', ownerId: claimed.user },
    ]);
    return { dispatched: false, reason: 'account_blocked' };
  }

  try {
    const sent = await mpesa.b2cPayment({
      originatorConversationId: claimed.originatorConversationId,
      phone: claimed.phone,
      amount: claimed.netAmount,
      remarks: 'Narra withdrawal',
      occasion: 'Creator payout',
    });
    if (sent.conversationId) {
      await Withdrawal.updateOne({ _id: claimed._id }, { $set: { conversationId: sent.conversationId } }).catch(() => {});
    }
    return { dispatched: true };
  } catch (err) {
    if (err instanceof mpesa.MpesaError && err.definite) {
      // Safaricom clearly refused (or nothing was sent): safe to give the money back.
      console.warn(`[Wallet] Payout refused (${err.code || err.status || 'n/a'}): ${err.message}`);
      const r = await failWithdrawal({ withdrawalId: claimed._id, status: 'failed', reason: 'payout_rejected', resultDesc: err.message });
      return { dispatched: false, reason: 'rejected', refunded: !!r.refunded };
    }
    // Unknown outcome: the payout may have gone through. Hold the money, flag for a human.
    console.error(`[Wallet] Payout outcome UNKNOWN for withdrawal ${claimed._id} — flagged for review:`, err.message);
    await flagForReview(claimed._id, 'payout_outcome_unknown').catch(() => {});
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: claimed._id, amount: claimed.amount, reviewReason: 'payout_outcome_unknown', ownerId: claimed.user },
    ]);
    return { dispatched: false, reason: 'unknown_outcome' };
  }
};

// ── Safaricom's answer ─────────────────────────────────────────────────────
const completeWithdrawal = async (w, cb) => {
  const anomalies = [];
  if (cb.amount !== null && cb.amount !== w.netAmount) anomalies.push('amount_mismatch');
  if (cb.receiverPhone && cb.receiverPhone !== w.phone) anomalies.push('phone_mismatch');

  if (w.status === 'failed' || w.status === 'rejected') {
    // Worst case: we refunded, but Safaricom says it paid. Never touch balances automatically.
    console.error(`[Wallet] CRITICAL: success callback for refunded withdrawal ${w._id} — manual reconciliation needed`);
    await Withdrawal.updateOne(
      { _id: w._id },
      { $set: { reviewRequired: true, reviewReason: 'success_after_refund' } }
    ).catch(() => {});
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: w._id, amount: w.amount, reviewReason: 'success_after_refund', ownerId: w.user },
    ]);
    return { handled: true, anomaly: 'success_after_refund' };
  }

  const $set = {
    status: 'completed',
    completedAt: new Date(),
    resultCode: 0,
    resultDesc: String(cb.resultDesc || '').slice(0, 300),
  };
  if (cb.conversationId && !w.conversationId) $set.conversationId = cb.conversationId;
  if (cb.receipt) $set.mpesaReceipt = cb.receipt;
  if (anomalies.length) {
    $set.reviewRequired = true;
    $set.reviewReason = anomalies.join(',');
    console.error(`[Wallet] Withdrawal ${w._id} completed with anomalies: ${anomalies.join(', ')}`);
  }

  let flipped;
  try {
    flipped = await Withdrawal.findOneAndUpdate({ _id: w._id, status: 'processing' }, { $set }, { returnDocument: 'after' });
  } catch (err) {
    if (!(err && err.code === 11000)) throw err;
    // The receipt is already attached to another withdrawal — keep the payout, drop the receipt, flag it.
    delete $set.mpesaReceipt;
    $set.reviewRequired = true;
    $set.reviewReason = 'duplicate_receipt';
    flipped = await Withdrawal.findOneAndUpdate({ _id: w._id, status: 'processing' }, { $set }, { returnDocument: 'after' });
  }
  if (!flipped) return { handled: true, reason: 'not_processing' }; // duplicate callback

  if (flipped.fee > 0) {
    await WalletTransaction.create([
      {
        user: null,
        type: 'platform_fee',
        amount: flipped.fee,
        currency: flipped.currency || 'KES',
        reference: `withdrawal_fee:${flipped._id}`,
        description: 'Withdrawal fee',
        withdrawal: flipped._id,
        counterparty: flipped.user,
      },
    ]).catch((e) => {
      if (!(e && e.code === 11000)) console.error('[Wallet] Could not record withdrawal fee:', e.message);
    });
  }

  notify('notifyWithdrawalCompleted', [
    flipped.user,
    { withdrawalId: flipped._id, netAmount: flipped.netAmount, maskedPhone: maskPhone(flipped.phone), receipt: flipped.mpesaReceipt },
  ]);
  if ($set.reviewRequired) {
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: flipped._id, amount: flipped.amount, reviewReason: $set.reviewReason, ownerId: flipped.user },
    ]);
  }
  return { handled: true, completed: true, anomalies };
};

/** Applies the parsed B2C RESULT callback (see mpesa.parseB2CResult). */
const handleB2CResult = async (cb) => {
  const w = await Withdrawal.findOne({ originatorConversationId: cb.originatorConversationId }).lean();
  if (!w) return { handled: false, reason: 'unknown_withdrawal' };

  if (w.conversationId && cb.conversationId && w.conversationId !== cb.conversationId) {
    console.warn('[Wallet] B2C callback conversationId mismatch — ignored');
    return { handled: false, reason: 'conversation_mismatch' };
  }

  // Safaricom answered, but we cannot tell WHAT it said. Never refund on a guess: the money may
  // have been sent. Hold it for a human, who checks the M-Pesa portal and settles it.
  if (!Number.isFinite(cb.resultCode)) {
    console.error(`[Wallet] B2C result for withdrawal ${w._id} has no usable ResultCode — flagged for review`);
    await flagForReview(w._id, 'unclear_result').catch(() => {});
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: w._id, amount: w.amount, reviewReason: 'unclear_result', ownerId: w.user },
    ]);
    return { handled: false, reason: 'unclear_result' };
  }

  if (cb.resultCode === 0) return completeWithdrawal(w, cb);

  const r = await failWithdrawal({
    withdrawalId: w._id,
    status: 'failed',
    reason: 'mpesa_failed',
    resultCode: cb.resultCode,
    resultDesc: cb.resultDesc,
  });
  return { handled: true, failed: true, refunded: !!r.refunded };
};

/** Safaricom's queue timed out: the payout may still happen. Hold the money and flag it. */
const handleB2CTimeout = async ({ originatorConversationId }) => {
  const flagged = await Withdrawal.findOneAndUpdate(
    { originatorConversationId, status: 'processing' },
    { $set: { reviewRequired: true, reviewReason: 'payout_timeout' } },
    { returnDocument: 'after' }
  ).lean();
  if (flagged) {
    notify('notifyAdminsWithdrawalFlagged', [
      { withdrawalId: flagged._id, amount: flagged.amount, reviewReason: 'payout_timeout', ownerId: flagged.user },
    ]);
  }
  return { handled: !!flagged };
};

// ── admin review queue ─────────────────────────────────────────────────────
const NOTE_MIN = 5;
const cleanNote = (note) => String(note || '').trim().slice(0, 300);

/** pending_review → processing. The caller then runs dispatchWithdrawal(). */
const approveWithdrawal = async ({ withdrawalId, adminId, note = '' }) => {
  const w = await Withdrawal.findById(withdrawalId).select('user status').lean();
  if (!w) throw new WalletError(404, 'NOT_FOUND', 'Withdrawal not found');
  if (String(w.user) === String(adminId)) {
    throw new WalletError(403, 'SELF_APPROVAL', 'You cannot approve your own withdrawal.');
  }
  if (await accountBlocked(w.user)) {
    throw new WalletError(409, 'ACCOUNT_BLOCKED', 'This account is banned, deactivated or deleted. Decline the withdrawal, or reinstate the account first.');
  }

  const flipped = await Withdrawal.findOneAndUpdate(
    { _id: withdrawalId, status: 'pending_review' },
    { $set: { status: 'processing', reviewRequired: false, reviewedBy: adminId, reviewedAt: new Date(), reviewNote: cleanNote(note) } },
    { returnDocument: 'after' }
  ).lean();
  if (!flipped) throw new WalletError(409, 'NOT_PENDING', 'This withdrawal is no longer waiting for review.');
  return flipped;
};

/** pending_review → rejected, money returned to the wallet. */
const rejectWithdrawal = async ({ withdrawalId, adminId, note = '' }) => {
  const exists = await Withdrawal.exists({ _id: withdrawalId });
  if (!exists) throw new WalletError(404, 'NOT_FOUND', 'Withdrawal not found');

  const r = await failWithdrawal({
    withdrawalId,
    status: 'rejected',
    reason: 'rejected_by_admin',
    reviewer: adminId,
    note,
  });
  if (!r.refunded) throw new WalletError(409, 'NOT_PENDING', 'This withdrawal is no longer waiting for review.');
  return r;
};

/**
 * Settles a flagged withdrawal (timeout / unknown outcome / no result) after a
 * human has checked the M-Pesa portal.
 *   outcome 'failed'    → the money was NOT sent: refund the wallet
 *   outcome 'completed' → the money WAS sent: needs the M-Pesa receipt
 */
const resolveWithdrawal = async ({ withdrawalId, adminId, outcome, receipt = '', note = '' }) => {
  const reason = cleanNote(note);
  if (reason.length < NOTE_MIN) throw new WalletError(400, 'NOTE_REQUIRED', 'Add a note explaining how you checked.');
  if (!['failed', 'completed'].includes(outcome)) throw new WalletError(400, 'INVALID_OUTCOME', 'Outcome must be "failed" or "completed".');

  const w = await Withdrawal.findById(withdrawalId).select('status reviewRequired user').lean();
  if (!w) throw new WalletError(404, 'NOT_FOUND', 'Withdrawal not found');
  if (w.status !== 'processing' || !w.reviewRequired) {
    throw new WalletError(409, 'NOT_FLAGGED', 'Only flagged, in-progress withdrawals can be resolved.');
  }

  if (outcome === 'failed') {
    const r = await failWithdrawal({
      withdrawalId,
      status: 'failed',
      reason: 'admin_resolved_failed',
      reviewer: adminId,
      note: reason,
    });
    if (!r.refunded) throw new WalletError(409, 'NOT_FLAGGED', 'This withdrawal was already settled.');
    return { outcome, refunded: true };
  }

  const code = String(receipt || '').trim().toUpperCase();
  if (!MPESA_RECEIPT_RE.test(code)) throw new WalletError(400, 'RECEIPT_REQUIRED', 'Enter the M-Pesa receipt number.');

  let flipped;
  try {
    flipped = await Withdrawal.findOneAndUpdate(
      { _id: withdrawalId, status: 'processing', reviewRequired: true },
      {
        $set: {
          status: 'completed',
          completedAt: new Date(),
          mpesaReceipt: code,
          reviewRequired: false,
          reviewedBy: adminId,
          reviewedAt: new Date(),
          reviewNote: reason,
        },
      },
      { returnDocument: 'after' }
    );
  } catch (err) {
    if (err && err.code === 11000) throw new WalletError(409, 'DUPLICATE_RECEIPT', 'That receipt is already attached to another withdrawal.');
    throw err;
  }
  if (!flipped) throw new WalletError(409, 'NOT_FLAGGED', 'This withdrawal was already settled.');

  if (flipped.fee > 0) {
    await WalletTransaction.create([
      {
        user: null,
        type: 'platform_fee',
        amount: flipped.fee,
        currency: flipped.currency || 'KES',
        reference: `withdrawal_fee:${flipped._id}`,
        description: 'Withdrawal fee',
        withdrawal: flipped._id,
        counterparty: flipped.user,
      },
    ]).catch((e) => {
      if (!(e && e.code === 11000)) console.error('[Wallet] Could not record withdrawal fee:', e.message);
    });
  }

  notify('notifyWithdrawalCompleted', [
    flipped.user,
    { withdrawalId: flipped._id, netAmount: flipped.netAmount, maskedPhone: maskPhone(flipped.phone), receipt: flipped.mpesaReceipt },
  ]);
  return { outcome, refunded: false };
};

// ── housekeeping (run every few minutes) ───────────────────────────────────
/**
 * 1) Withdrawals that were recorded but never sent (the server stopped between
 *    the commit and the send) are sent now — nothing went out, so this is safe.
 * 2) Withdrawals that were sent but never got a result are flagged for review.
 */
const sweepWithdrawals = async ({ resendAfterMinutes = 2, flagAfterMinutes = 30 } = {}) => {
  if (!withdrawalsEnabled()) return { resent: 0, flagged: 0 };

  const stuckUnsent = await Withdrawal.find({
    status: 'processing',
    sentAt: null,
    createdAt: { $lt: new Date(Date.now() - resendAfterMinutes * 60 * 1000) },
  })
    .select('_id')
    .limit(20)
    .lean();

  let resent = 0;
  for (const w of stuckUnsent) {
    const r = await dispatchWithdrawal(w._id);
    if (r.dispatched) resent += 1;
  }

  const flagged = await Withdrawal.updateMany(
    {
      status: 'processing',
      reviewRequired: false,
      sentAt: { $ne: null, $lt: new Date(Date.now() - flagAfterMinutes * 60 * 1000) },
    },
    { $set: { reviewRequired: true, reviewReason: 'no_result_received' } }
  );

  const flaggedCount = flagged.modifiedCount || 0;
  if (flaggedCount > 0) {
    notify('notifyAdminsWithdrawalFlagged', [{ reviewReason: 'no_result_received', count: flaggedCount }]);
  }

  return { resent, flagged: flaggedCount };
};

// ── lists ──────────────────────────────────────────────────────────────────
const listWithdrawals = async (userId, { page = 1, limit = 20 } = {}) => {
  const [items, total] = await Promise.all([
    Withdrawal.find({ user: userId }).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
    Withdrawal.countDocuments({ user: userId }),
  ]);
  return { items: items.map(publicWithdrawal), total, page, pages: Math.ceil(total / limit) };
};

const listWithdrawalsForAdmin = async ({ status, flagged = false, page = 1, limit = 20 } = {}) => {
  const filter = {};
  if (status && Withdrawal.STATUSES.includes(status)) filter.status = status;
  if (flagged) filter.reviewRequired = true;

  const [items, total] = await Promise.all([
    Withdrawal.find(filter).sort({ createdAt: 1 }).skip((page - 1) * limit).limit(limit).lean(),
    Withdrawal.countDocuments(filter),
  ]);

  // For "new phone number" reviews, show the reviewer the number this creator was last paid at.
  const needsContext = items.filter((w) => /new_phone_number/.test(w.reviewReason || '')).map((w) => w.user);
  const lastPaid = new Map();
  if (needsContext.length) {
    const rows = await Withdrawal.aggregate([
      { $match: { user: { $in: needsContext }, status: 'completed' } },
      { $sort: { completedAt: -1 } },
      { $group: { _id: '$user', phone: { $first: '$phone' } } },
    ]);
    rows.forEach((r) => lastPaid.set(String(r._id), r.phone));
  }

  return {
    items: items.map((w) => ({ ...adminWithdrawal(w), lastPaidPhone: lastPaid.get(String(w.user)) || null })),
    total,
    page,
    pages: Math.ceil(total / limit),
  };
};

module.exports = {
  WalletError,
  round2,
  runInTransaction,
  purchaseVideo,
  completeTopUp,
  failTopUp,
  getBalance,
  listTransactions,
  getEarnings,
  ledgerCurrency,
  // withdrawals
  withdrawalsEnabled,
  withdrawalConfig,
  getWithdrawable,
  getWithdrawalInfo,
  requestWithdrawal,
  dispatchWithdrawal,
  handleB2CResult,
  handleB2CTimeout,
  approveWithdrawal,
  rejectWithdrawal,
  resolveWithdrawal,
  sweepWithdrawals,
  listWithdrawals,
  listWithdrawalsForAdmin,
  publicWithdrawal,
};

// ═══ END OF FILE: backend/services/walletService.js ═══