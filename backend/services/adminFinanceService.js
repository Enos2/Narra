/**
 * File: backend/services/adminFinanceService.js
 * Purpose: Read-only finance tools for admins: platform revenue and
 *   self-dealing risk signals. Signals are prompts for review, not proof.
 */

'use strict';

const User = require('../models/User');
const Payment = require('../models/Payment');
const Withdrawal = require('../models/Withdrawal');
const WalletTransaction = require('../models/WalletTransaction');
const { round2, ledgerCurrency } = require('./walletService');

const DAY_MS = 24 * 60 * 60 * 1000;
const CONCENTRATION = 0.8;
const MIN_VOLUME = 1000;

const toDays = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 365) : 30;
};

// Compare the last 9 digits so 07.., 2547.. and +2547.. all match.
const phoneKey = (phone) => String(phone || '').replace(/\D/g, '').slice(-9);

const revenue = async (req, res) => {
  try {
    const days = toDays(req.query.days);
    const since = new Date(Date.now() - days * DAY_MS);

    const [fees, balances, withdrawals] = await Promise.all([
      WalletTransaction.aggregate([
        { $match: { type: 'platform_fee', createdAt: { $gte: since } } },
        {
          $group: {
            _id: {
              date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Africa/Nairobi' } },
              source: { $cond: [{ $eq: ['$meta.kind', 'tip'] }, 'tips', 'sales'] },
            },
            total: { $sum: '$amount' },
          },
        },
        { $sort: { '_id.date': 1 } },
      ]),
      User.aggregate([{ $group: { _id: null, total: { $sum: '$balance' } } }]),
      Withdrawal.aggregate([{ $group: { _id: '$status', total: { $sum: '$amount' }, count: { $sum: 1 } } }]),
    ]);

    return res.json({
      success: true,
      currency: ledgerCurrency(),
      days,
      feeTotal: round2(fees.reduce((sum, f) => sum + f.total, 0)),
      daily: fees.map((f) => ({ date: f._id.date, source: f._id.source, total: round2(f.total) })),
      owedToUsers: round2(balances[0]?.total || 0),
      withdrawals: withdrawals.map((w) => ({ status: w._id, total: round2(w.total), count: w.count })),
    });
  } catch (err) {
    console.error('[Finance] revenue failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not load revenue' });
  }
};

const risk = async (req, res) => {
  try {
    const days = toDays(req.query.days);
    const since = new Date(Date.now() - days * DAY_MS);

    // How much each payer gave each creator (video purchases and tips).
    const pairs = await WalletTransaction.aggregate([
      { $match: { type: 'purchase', counterparty: { $ne: null }, createdAt: { $gte: since } } },
      { $group: { _id: { creator: '$counterparty', payer: '$user' }, total: { $sum: '$amount' } } },
    ]).allowDiskUse(true);

    const creators = new Map();
    for (const p of pairs) {
      const key = String(p._id.creator);
      const entry = creators.get(key) || { total: 0, payers: [] };
      const paid = -p.total;
      entry.total += paid;
      entry.payers.push({ id: String(p._id.payer), paid });
      creators.set(key, entry);
    }

    const candidates = [...creators.entries()]
      .filter(([, c]) => c.total >= MIN_VOLUME)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 200);

    const creatorIds = candidates.map(([id]) => id);
    const payerIds = candidates.flatMap(([, c]) => c.payers.map((p) => p.id));

    const [payouts, topups, users] = await Promise.all([
      Withdrawal.find({ user: { $in: creatorIds } }).select('user phone').lean(),
      Payment.find({ user: { $in: payerIds }, status: 'completed' }).select('user phone').lean(),
      User.find({ _id: { $in: creatorIds } }).select('username').lean(),
    ]);

    const phonesBy = (rows) => {
      const map = new Map();
      for (const r of rows) {
        const phone = phoneKey(r.phone);
        if (phone.length !== 9) continue;
        const id = String(r.user);
        if (!map.has(id)) map.set(id, new Set());
        map.get(id).add(phone);
      }
      return map;
    };
    const payoutPhones = phonesBy(payouts);
    const topupPhones = phonesBy(topups);
    const names = new Map(users.map((u) => [String(u._id), u.username]));

    const flagged = [];
    for (const [creatorId, c] of candidates) {
      const own = payoutPhones.get(creatorId) || new Set();
      const sharedPhonePayers = c.payers
        .filter((p) => [...(topupPhones.get(p.id) || [])].some((phone) => own.has(phone)))
        .map((p) => p.id);
      const top = c.payers.reduce((best, p) => (p.paid > best.paid ? p : best));
      const share = top.paid / c.total;

      const signals = [];
      if (sharedPhonePayers.length) signals.push('shared_phone');
      if (share >= CONCENTRATION) signals.push('one_payer_dominates');
      if (!signals.length) continue;

      flagged.push({
        creator: { id: creatorId, username: names.get(creatorId) || 'Unknown' },
        volume: round2(c.total),
        signals,
        topPayer: { id: top.id, share: Math.round(share * 100) },
        sharedPhonePayers,
      });
    }

    // Shared phone is the stronger signal, so list it first.
    flagged.sort((a, b) => b.sharedPhonePayers.length - a.sharedPhonePayers.length || b.volume - a.volume);

    return res.json({ success: true, currency: ledgerCurrency(), days, flagged });
  } catch (err) {
    console.error('[Finance] risk failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not build the risk report' });
  }
};

module.exports = { revenue, risk };

// ═══ END OF FILE: backend/services/adminFinanceService.js ═══