/**
 * File: backend/services/tipService.js
 * Purpose: Live-stream tipping. Moves wallet money from a viewer to the host in
 *   one MongoDB transaction (requires a replica set, e.g. Atlas; no fallback).
 *
 * Ledger: the viewer gets a 'purchase' row and the host an 'earning' row, both
 *   marked meta.kind = 'tip', so tips follow the same withdrawal and hold rules
 *   as video sales.
 *
 * Env (whole KES): TIP_MIN=10, TIP_MAX=10000, TIP_DAILY_MAX=20000
 */

'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Live = require('../models/Live');
const WalletTransaction = require('../models/WalletTransaction');
const { WalletError, round2, ledgerCurrency } = require('./walletService');
const { evaluateAccess } = require('../utils/liveAccess');

const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

const intEnv = (name, fallback) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

const feePercent = () => {
  const n = Number(process.env.PLATFORM_FEE_PERCENT);
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), 90) : 20;
};

const cleanMessage = (value) =>
  typeof value === 'string'
    ? value.replace(/[\u0000-\u001F\u007F<>]/g, ' ').trim().slice(0, 200)
    : '';

/** A repeated request with the same key returns the first result, never a second charge. */
const findReplay = async (reference, liveId, amount) => {
  const row = await WalletTransaction.findOne({ reference }).lean();
  if (!row) return null;
  if (String(row.meta?.liveId) !== String(liveId) || -row.amount !== amount) {
    throw new WalletError(409, 'KEY_REUSED', 'This request key was already used for a different tip');
  }
  return { replayed: true, amount, newBalance: row.balanceAfter, currency: row.currency };
};

const sendTip = async ({ tipper, liveId, amount, message, idempotencyKey }) => {
  const min = intEnv('TIP_MIN', 10);
  const max = intEnv('TIP_MAX', 10000);
  const dailyMax = intEnv('TIP_DAILY_MAX', 20000);

  if (typeof idempotencyKey !== 'string' || !KEY_RE.test(idempotencyKey)) {
    throw new WalletError(400, 'INVALID_KEY', 'A valid idempotency key is required');
  }
  if (!Number.isInteger(amount) || amount < min || amount > max) {
    throw new WalletError(400, 'INVALID_AMOUNT', `Tips must be a whole amount from ${min} to ${max}`);
  }

  const reference = `tip:${tipper._id}:${idempotencyKey}`;
  const replay = await findReplay(reference, liveId, amount);
  if (replay) return replay;

  const live = await Live.findById(liveId).lean();
  if (
    !live || live.status !== 'live' || !live.approved || live.isDeleted ||
    live.isRemoved || live.adminEnded || live.isShadowBanned
  ) {
    throw new WalletError(400, 'NOT_LIVE', 'This stream is not accepting tips');
  }
  if (String(live.host) === String(tipper._id)) {
    throw new WalletError(400, 'OWN_STREAM', 'You cannot tip your own stream');
  }
  const access = evaluateAccess(live, tipper);
  if (!access.allowed) throw new WalletError(403, access.code, access.message);

  const host = await User.findById(live.host).select('isBanned isDeactivated').lean();
  if (!host || host.isBanned || host.isDeactivated) {
    throw new WalletError(409, 'CREATOR_UNAVAILABLE', 'This creator cannot receive tips');
  }

  const currency = ledgerCurrency();
  const fee = round2((amount * feePercent()) / 100);
  const creatorCut = round2(amount - fee);
  const note = cleanMessage(message);
  const meta = { kind: 'tip', liveId: String(live._id), message: note };
  const title = String(live.title || 'live stream').slice(0, 120);

  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      // Debit first: concurrent tips from one user then conflict and retry,
      // which keeps the daily limit accurate.
      const viewer = await User.findOneAndUpdate(
        { _id: tipper._id, balance: { $gte: amount } },
        { $inc: { balance: -amount } },
        { returnDocument: 'after', projection: { balance: 1 }, session }
      );
      if (!viewer) throw new WalletError(402, 'INSUFFICIENT_BALANCE', 'Insufficient balance', { required: amount });

      const [spent] = await WalletTransaction.aggregate([
        {
          $match: {
            user: new mongoose.Types.ObjectId(String(tipper._id)),
            type: 'purchase',
            'meta.kind': 'tip',
            createdAt: { $gte: new Date(Date.now() - DAY_MS) },
          },
        },
        { $group: { _id: null, total: { $sum: '$amount' } } },
      ]).session(session);
      if (-(spent?.total || 0) + amount > dailyMax) {
        throw new WalletError(429, 'TIP_DAILY_LIMIT', `Daily tipping limit is ${currency} ${dailyMax}`);
      }

      const creator = await User.findOneAndUpdate(
        { _id: live.host },
        { $inc: { balance: creatorCut, lifetimeEarnings: creatorCut } },
        { returnDocument: 'after', projection: { balance: 1 }, session }
      );
      if (!creator) throw new WalletError(409, 'CREATOR_UNAVAILABLE', 'This creator cannot receive tips');

      const entries = [
        {
          user: tipper._id, type: 'purchase', amount: -amount, balanceAfter: viewer.balance,
          currency, reference, description: `Tip on "${title}"`, counterparty: live.host, meta,
        },
        {
          user: live.host, type: 'earning', amount: creatorCut, balanceAfter: creator.balance,
          currency, reference: `earning:${reference}`, description: `Tip on "${title}"`,
          counterparty: tipper._id, meta,
        },
      ];
      if (fee > 0) {
        entries.push({
          user: null, type: 'platform_fee', amount: fee, currency, reference: `fee:${reference}`,
          description: `Platform fee on tip`, counterparty: tipper._id, meta,
        });
      }
      await WalletTransaction.insertMany(entries, { ordered: true, session });

      result = { replayed: false, amount, newBalance: viewer.balance, currency, message: note };
    });
    return result;
  } catch (err) {
    if (err?.code === 11000) {
      const original = await findReplay(reference, liveId, amount);
      if (original) return original;
    }
    throw err;
  } finally {
    await session.endSession();
  }
};

module.exports = { sendTip };

// ═══ END OF FILE: backend/services/tipService.js ═══