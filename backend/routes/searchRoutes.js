/**
 * File: backend/routes/searchRoutes.js
 * Purpose: Public unified search for videos and users (mounted at /api/search).
 *
 * Query params:
 *   q      search text, 2 to 80 characters
 *   type   all (default) | videos | users
 *   sort   popular (default) | newest
 *   page   1 to 50
 *   limit  results per category, 1 to 20 (default 10)
 */

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const User = require('../models/User');
const Video = require('../models/Video');

const ADMIN_ROLES = ['superadmin', 'platformadmin', 'supportadmin'];

const searchLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) =>
    res.status(429).json({ success: false, message: 'Too many searches. Please slow down.' }),
});

// Treat every character the user types as plain text.
const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const toInt = (value, fallback, max) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

const displayName = (u) =>
  [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username;

router.get('/', searchLimiter, async (req, res) => {
  try {
    // A repeated ?q= arrives as an array, so only accept a string.
    const term = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 80) : '';
    const type = ['videos', 'users'].includes(req.query.type) ? req.query.type : 'all';
    const newest = req.query.sort === 'newest';
    const page = toInt(req.query.page, 1, 50);
    const limit = toInt(req.query.limit, 10, 20);

    if (term.length < 2) {
      return res.json({ success: true, videos: [], users: [], total: 0, page: 1, hasMore: false });
    }

    const regex = new RegExp(escapeRegex(term), 'i');
    const skip = (page - 1) * limit;

    // Ask for one extra row to know whether another page exists.
    const videoQuery = type === 'users' ? [] : Video.find({
      status: 'released',
      isDeleted: false,
      isShadowBanned: false,
      $or: [{ title: regex }, { description: regex }, { tags: regex }, { genre: regex }],
    })
      .select('title thumbnailUrl type ageRating views creator status uploadedAt')
      .populate('creator', 'firstName lastName username avatar isVerified')
      .sort(newest ? { uploadedAt: -1, _id: -1 } : { views: -1, uploadedAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit + 1)
      .maxTimeMS(5000)
      .lean();

    // Never search by e-mail, and never list admins.
    const userQuery = type === 'videos' ? [] : User.find({
      isDeleted: false,
      isBanned: false,
      isDeactivated: { $ne: true },
      role: { $nin: ADMIN_ROLES },
      $or: [{ firstName: regex }, { lastName: regex }, { username: regex }],
    })
      .select('firstName lastName username avatar isVerified followerCount')
      .sort(newest ? { createdAt: -1, _id: -1 } : { followerCount: -1, createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit + 1)
      .maxTimeMS(5000)
      .lean();

    const [videoRows, userRows] = await Promise.all([videoQuery, userQuery]);

    const videos = videoRows.slice(0, limit).map((v) => ({
      _id: v._id,
      title: v.title,
      thumbnailUrl: v.thumbnailUrl,
      type: v.type,
      ageRating: v.ageRating,
      views: v.views || 0,
      creator: v.creator
        ? {
            _id: v.creator._id,
            name: displayName(v.creator),
            avatar: v.creator.avatar,
            isVerified: v.creator.isVerified,
          }
        : null,
      status: v.status,
    }));

    const users = userRows.slice(0, limit).map((u) => ({
      _id: u._id,
      name: displayName(u),
      username: u.username,
      avatar: u.avatar,
      isVerified: u.isVerified,
      followerCount: u.followerCount || 0,
    }));

    return res.json({
      success: true,
      videos,
      users,
      total: videos.length + users.length,
      page,
      hasMore: videoRows.length > limit || userRows.length > limit,
    });
  } catch (err) {
    console.error('Search error:', err.message);
    return res.status(500).json({ success: false, message: 'Search failed', videos: [], users: [], total: 0 });
  }
});

module.exports = router;

// ═══ END OF FILE: backend/routes/searchRoutes.js ═══