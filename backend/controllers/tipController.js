/**
 * File: backend/controllers/tipController.js
 * Purpose: HTTP handler for live-stream tips, plus the real-time tip alert.
 *
 * Socket event: 'live:tip' is sent to the room `live:<liveId>` only after the
 *   money has moved, and never again for a repeated (replayed) request.
 */

'use strict';

const Live = require('../models/Live');
const { sendTip } = require('../services/tipService');
const { WalletError } = require('../services/walletService');
const { isBlockedBetween } = require('../services/blockService');

/** A failed alert must never turn a successful payment into an error. */
const announceTip = async (io, liveId, user, tip) => {
  if (!io) return;
  try {
    const live = await Live.findById(liveId).select('chatEnabled').lean();
    io.to(`live:${liveId}`).emit('live:tip', {
      liveId,
      from: { id: String(user._id), username: user.username || 'Viewer' },
      amount: tip.amount,
      currency: tip.currency,
      message: live?.chatEnabled ? tip.message : '',
      createdAt: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Tips] alert failed:', err.message);
  }
};

const tipLive = async (req, res) => {
  try {
    const { amount, message, idempotencyKey } = req.body || {};
    const liveId = req.params.id;

    const target = await Live.findById(liveId).select('host').lean();
    if (target && (await isBlockedBetween(req.user._id, target.host))) {
      return res.status(403).json({ success: false, code: 'BLOCKED', message: 'You cannot tip this creator' });
    }

    const tip = await sendTip({ tipper: req.user, liveId, amount, message, idempotencyKey });
    if (!tip.replayed) await announceTip(req.app.get('io'), liveId, req.user, tip);

    return res.status(tip.replayed ? 200 : 201).json({ success: true, tip });
  } catch (err) {
    if (err instanceof WalletError) {
      return res.status(err.status).json({ success: false, code: err.code, message: err.message, ...err.extra });
    }
    console.error('[Tips] send failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not send the tip. Please try again.' });
  }
};

module.exports = { tipLive };

// ═══ END OF FILE: backend/controllers/tipController.js ═══