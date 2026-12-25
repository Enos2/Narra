/**
 * File: backend/services/accountService.js
 * Purpose: Upcoming streams from followed creators, and a download of the
 *   signed-in user's own data.
 */

'use strict';

const User = require('../models/User');
const Live = require('../models/Live');
const Block = require('../models/Block');
const WalletTransaction = require('../models/WalletTransaction');

const followingSchedule = async (req, res) => {
  try {
    const me = await User.findById(req.user._id).select('following').lean();
    const streams = await Live.find({
      host: { $in: me?.following || [] },
      status: 'scheduled',
      scheduledAt: { $gte: new Date() },
      approved: true,
      isDeleted: { $ne: true },
      isRemoved: { $ne: true },
      isShadowBanned: { $ne: true },
    })
      .select('title thumbnailUrl host scheduledAt category ageRating')
      .populate('host', 'username avatar')
      .sort({ scheduledAt: 1 })
      .limit(30)
      .lean();
    return res.json({ success: true, streams });
  } catch (err) {
    console.error('[Account] schedule failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not load the schedule' });
  }
};

const exportMyData = async (req, res) => {
  try {
    const [profile, transactions, blocks] = await Promise.all([
      // Whitelist only: never password hashes, tokens or moderation fields.
      User.findById(req.user._id)
        .select('username email firstName lastName dateOfBirth country createdAt')
        .lean(),
      WalletTransaction.find({ user: req.user._id })
        .select('type amount currency description createdAt -_id')
        .sort({ createdAt: -1 })
        .limit(5000)
        .lean(),
      Block.find({ blocker: req.user._id }).select('blocked createdAt -_id').lean(),
    ]);
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, exportedAt: new Date(), profile, transactions, blocks });
  } catch (err) {
    console.error('[Account] export failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not export your data' });
  }
};

module.exports = { followingSchedule, exportMyData };

// ═══ END OF FILE: backend/services/accountService.js ═══