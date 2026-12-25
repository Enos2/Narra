/**
 * File: backend/controllers/insightsController.js
 * Purpose: HTTP handlers for creator insights. "My" endpoints always use the
 *   signed-in user's id, never an id sent by the client.
 */

'use strict';

const insights = require('../services/insightsService');
const { WalletError } = require('../services/walletService');

const toInt = (value, fallback, max) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

const handle = (work) => async (req, res) => {
  try {
    return res.json({ success: true, ...(await work(req)) });
  } catch (err) {
    if (err instanceof WalletError) {
      return res.status(err.status).json({ success: false, code: err.code, message: err.message });
    }
    console.error('[Insights]', err.message);
    return res.status(500).json({ success: false, message: 'Could not load this information.' });
  }
};

module.exports = {
  getStreamSupporters: handle((req) => insights.streamSupporters(req.params.id)),
  getMySupporters: handle((req) => insights.creatorSupporters(req.user._id)),
  getMyBreakdown: handle((req) => insights.earningsBreakdown(req.user._id, toInt(req.query.days, 30, 365))),
  getMyTips: handle((req) =>
    insights.tipHistory(req.user._id, {
      page: toInt(req.query.page, 1, 10000),
      limit: toInt(req.query.limit, 20, 50),
    })
  ),
};

// ═══ END OF FILE: backend/controllers/insightsController.js ═══