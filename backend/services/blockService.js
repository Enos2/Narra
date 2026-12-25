/**
 * File: backend/services/blockService.js
 * Purpose: Block / unblock logic, HTTP handlers and the guard that stops
 *   interaction between two users when either has blocked the other.
 */

'use strict';

const mongoose = require('mongoose');
const Block = require('../models/Block');
const User = require('../models/User');

const MAX_BLOCKS = 500;
const oid = (id) => new mongoose.Types.ObjectId(String(id));

const isBlockedBetween = async (a, b) =>
  !!(await Block.exists({ $or: [{ blocker: a, blocked: b }, { blocker: b, blocked: a }] }));

/** Removes `other` from the followers / following / twins of `userId`. */
const cutTies = (userId, other) => {
  const without = (field) => ({
    $filter: { input: { $ifNull: [`$${field}`, []] }, cond: { $ne: ['$$this', oid(other)] } },
  });
  return User.collection.updateOne({ _id: oid(userId) }, [
    { $set: { followers: without('followers'), following: without('following'), twins: without('twins') } },
    {
      $set: {
        followerCount: { $size: '$followers' },
        followingCount: { $size: '$following' },
        twinCount: { $size: '$twins' },
      },
    },
  ]);
};

const blockUser = async (req, res) => {
  try {
    const me = req.user._id;
    const target = req.params.userId;

    if (String(me) === target) {
      return res.status(400).json({ success: false, message: 'You cannot block yourself' });
    }
    if (!(await User.exists({ _id: target }))) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    if ((await Block.countDocuments({ blocker: me })) >= MAX_BLOCKS) {
      return res.status(400).json({ success: false, message: 'Block list is full' });
    }

    await Block.updateOne(
      { blocker: me, blocked: target },
      { $setOnInsert: { blocker: me, blocked: target } },
      { upsert: true }
    );
    await Promise.all([cutTies(me, target), cutTies(target, me)]);

    return res.json({ success: true, blocked: true });
  } catch (err) {
    console.error('[Block] block failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not block this user' });
  }
};

const unblockUser = async (req, res) => {
  try {
    await Block.deleteOne({ blocker: req.user._id, blocked: req.params.userId });
    return res.json({ success: true, blocked: false });
  } catch (err) {
    console.error('[Block] unblock failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not unblock this user' });
  }
};

const listBlocked = async (req, res) => {
  try {
    const rows = await Block.find({ blocker: req.user._id })
      .sort({ createdAt: -1 })
      .populate('blocked', 'username avatar')
      .lean();
    return res.json({ success: true, users: rows.map((r) => r.blocked).filter(Boolean) });
  } catch (err) {
    console.error('[Block] list failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not load your block list' });
  }
};

/** Middleware factory: `getTarget(req)` returns the other user's id. */
const blockGuard = (getTarget) => async (req, res, next) => {
  try {
    const target = await getTarget(req);
    if (!target || !mongoose.isValidObjectId(target)) return next(); // the controller validates
    if (await isBlockedBetween(req.user._id, target)) {
      return res.status(403).json({ success: false, code: 'BLOCKED', message: 'You cannot interact with this user' });
    }
    return next();
  } catch (err) {
    console.error('[Block] guard failed:', err.message);
    return res.status(500).json({ success: false, message: 'Please try again' }); // fail closed
  }
};

module.exports = { isBlockedBetween, blockGuard, blockUser, unblockUser, listBlocked };

// ═══ END OF FILE: backend/services/blockService.js ═══