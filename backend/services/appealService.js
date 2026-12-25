/**
 * File: backend/services/appealService.js
 * Purpose: Submit, list and review video appeals. Accepting an appeal does NOT
 *   change the video: an admin restores it with the existing moderation tools.
 */

'use strict';

const Appeal = require('../models/Appeal');
const Video = require('../models/Video');
const NotificationService = require('./notificationService');

const APPEALABLE = ['rejected', 'flagged', 'restricted', 'shadowBanned', 'removed'];
const WAIT_MS = 7 * 24 * 60 * 60 * 1000;
const ID_RE = /^[a-f\d]{24}$/i;

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const fail = (res, status, message) => res.status(status).json({ success: false, message });

const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    if (err.code === 11000) return fail(res, 409, 'An appeal is already open for this video');
    console.error('[Appeal]', err.message);
    return fail(res, 500, 'Could not process the appeal');
  }
};

const submitAppeal = handle(async (req, res) => {
  const { videoId } = req.body || {};
  const reason = text(req.body?.reason, 1000);
  if (typeof videoId !== 'string' || !ID_RE.test(videoId)) return fail(res, 400, 'Invalid video');
  if (reason.length < 20) return fail(res, 400, 'Explain your appeal in at least 20 characters');

  const video = await Video.findById(videoId).select('creator status').lean();
  // Same answer for "missing" and "not yours", so ids cannot be probed.
  if (!video || String(video.creator) !== String(req.user._id)) return fail(res, 404, 'Video not found');
  if (!APPEALABLE.includes(video.status)) return fail(res, 400, 'This video has nothing to appeal');

  const recent = await Appeal.exists({
    video: videoId,
    status: 'rejected',
    reviewedAt: { $gt: new Date(Date.now() - WAIT_MS) },
  });
  if (recent) return fail(res, 429, 'Please wait 7 days before appealing this video again');

  const appeal = await Appeal.create({
    video: videoId,
    creator: req.user._id,
    videoStatus: video.status,
    reason,
  });
  return res.status(201).json({ success: true, appealId: appeal._id });
});

const myAppeals = handle(async (req, res) => {
  const appeals = await Appeal.find({ creator: req.user._id })
    .select('-reviewedBy')
    .populate('video', 'title')
    .sort({ createdAt: -1 })
    .limit(50)
    .lean();
  return res.json({ success: true, appeals });
});

const pendingAppeals = handle(async (_req, res) => {
  const appeals = await Appeal.find({ status: 'pending' })
    .populate('video', 'title status')
    .populate('creator', 'username')
    .sort({ createdAt: 1 })
    .limit(100)
    .lean();
  return res.json({ success: true, appeals });
});

const reviewAppeal = handle(async (req, res) => {
  const { decision } = req.body || {};
  if (!ID_RE.test(req.params.appealId)) return fail(res, 400, 'Invalid id');
  if (!['accepted', 'rejected'].includes(decision)) return fail(res, 400, 'Decision must be accepted or rejected');

  // Atomic: two admins cannot both decide the same appeal.
  const appeal = await Appeal.findOneAndUpdate(
    { _id: req.params.appealId, status: 'pending' },
    {
      $set: {
        status: decision,
        response: text(req.body.response, 500),
        reviewedBy: req.user._id,
        reviewedAt: new Date(),
      },
    },
    { returnDocument: 'after' }
  ).lean();
  if (!appeal) return fail(res, 409, 'This appeal was already reviewed');

  await NotificationService.createNotification({
    userId: appeal.creator,
    type: 'moderation',
    title: `Your appeal was ${decision}`,
    message: appeal.response || 'Our team has reviewed your appeal.',
  });
  return res.json({ success: true, status: appeal.status });
});

module.exports = { submitAppeal, myAppeals, pendingAppeals, reviewAppeal };

// ═══ END OF FILE: backend/services/appealService.js ═══