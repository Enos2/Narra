/**
 * File: backend/services/insightsService.js
 * Purpose: Read-only creator insights built from the wallet ledger: top
 *   supporters, earnings breakdown and tip history. Never changes money.
 */

'use strict';

const mongoose = require('mongoose');
const User = require('../models/User');
const Live = require('../models/Live');
const WalletTransaction = require('../models/WalletTransaction');
const { WalletError, round2, ledgerCurrency } = require('./walletService');

const DAY_MS = 24 * 60 * 60 * 1000;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

/** Totals what viewers PAID in tips (their 'purchase' rows marked as tips). */
const rankTippers = async (match, limit) => {
  const rows = await WalletTransaction.aggregate([
    { $match: { type: 'purchase', 'meta.kind': 'tip', ...match } },
    { $group: { _id: '$user', total: { $sum: '$amount' }, tips: { $sum: 1 } } },
    { $sort: { total: 1 } }, // amounts are negative, so ascending = biggest first
    { $limit: limit },
  ]);

  const users = await User.find({ _id: { $in: rows.map((r) => r._id) } })
    .select('username avatar')
    .lean();
  const byId = new Map(users.map((u) => [String(u._id), u]));

  return rows
    .filter((r) => byId.has(String(r._id)))
    .map((r, i) => ({
      rank: i + 1,
      user: {
        id: String(r._id),
        username: byId.get(String(r._id)).username,
        avatar: byId.get(String(r._id)).avatar || '',
      },
      total: round2(-r.total),
      tips: r.tips,
    }));
};

const streamSupporters = async (liveId) => {
  const live = await Live.findById(liveId).select('host approved isDeleted isRemoved isShadowBanned').lean();
  if (!live || !live.approved || live.isDeleted || live.isRemoved || live.isShadowBanned) {
    throw new WalletError(404, 'NOT_FOUND', 'Stream not found');
  }
  return {
    currency: ledgerCurrency(),
    supporters: await rankTippers({ counterparty: live.host, 'meta.liveId': String(liveId) }, 10),
  };
};

const creatorSupporters = async (creatorId) => ({
  currency: ledgerCurrency(),
  supporters: await rankTippers({ counterparty: oid(creatorId) }, 20),
});

/** Earnings per day (Nairobi time), split into tips and video sales. */
const earningsBreakdown = async (creatorId, days) => {
  const since = new Date(Date.now() - days * DAY_MS);
  const isTip = { $eq: ['$meta.kind', 'tip'] };

  const rows = await WalletTransaction.aggregate([
    { $match: { user: oid(creatorId), type: 'earning', createdAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Africa/Nairobi' } },
        tips: { $sum: { $cond: [isTip, '$amount', 0] } },
        sales: { $sum: { $cond: [isTip, 0, '$amount'] } },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const daily = rows.map((r) => ({ date: r._id, tips: round2(r.tips), sales: round2(r.sales) }));
  const tips = round2(daily.reduce((sum, d) => sum + d.tips, 0));
  const sales = round2(daily.reduce((sum, d) => sum + d.sales, 0));

  return { currency: ledgerCurrency(), days, totals: { tips, sales, all: round2(tips + sales) }, daily };
};

const tipHistory = async (creatorId, { page, limit }) => {
  const filter = { user: oid(creatorId), type: 'earning', 'meta.kind': 'tip' };
  const [rows, total] = await Promise.all([
    WalletTransaction.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('counterparty', 'username avatar')
      .lean(),
    WalletTransaction.countDocuments(filter),
  ]);

  return {
    currency: ledgerCurrency(),
    page,
    pages: Math.ceil(total / limit),
    total,
    items: rows.map((r) => ({
      id: r._id,
      from: r.counterparty?.username || 'Deleted user',
      received: r.amount,
      message: r.meta?.message || '',
      liveId: r.meta?.liveId || null,
      createdAt: r.createdAt,
    })),
  };
};

module.exports = { streamSupporters, creatorSupporters, earningsBreakdown, tipHistory };

// ═══ END OF FILE: backend/services/insightsService.js ═══