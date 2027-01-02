/**
 * File: backend/routes/reportRoutes.js
 * Purpose: Send and review reports (mounted at /api/reports). Reporter names
 *   are shown to senior admins only, never to the person reported.
 */

'use strict';

const express = require('express');
const { rateLimit } = require('express-rate-limit');
const router = express.Router();
const Report = require('../models/Report');
const Video = require('../models/Video');
const Live = require('../models/Live');
const User = require('../models/User');
const { protect } = require('../middleware/authMiddleware');
const NotificationService = require('../services/notificationService');

/** Tell senior admins. A failed alert never loses the report itself. */
const alertAdmins = async (urgent) => {
  try {
    const admins = await User.find({ role: { $in: ['superadmin', 'platformadmin'] }, adminDeactivated: { $ne: true } })
      .select('_id')
      .limit(50)
      .lean();
    await Promise.all(admins.map((admin) => NotificationService.createNotification({
      userId: admin._id,
      type: 'moderation',
      title: urgent ? 'URGENT: child safety report' : 'New report to review',
      message: 'Open Admin, then Insights, then Reports.',
      link: { url: '/admin/insights', text: 'Review' },
    })));
  } catch (err) {
    console.error('[Report] could not alert admins:', err.message);
  }
};

const SENIOR = ['superadmin', 'platformadmin'];
const REASONS = ['sexual', 'violence', 'hate', 'harassment', 'copyright', 'scam', 'minor_safety', 'other'];
const ID_RE = /^[a-f\d]{24}$/i;
const TARGETS = {
  video: { model: Video, owner: 'creator', name: 'title' },
  live: { model: Live, owner: 'host', name: 'title' },
  user: { model: User, owner: '_id', name: 'username' },
};

const fail = (res, status, message) => res.status(status).json({ success: false, message });
const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    if (err.code === 11000) return fail(res, 409, 'You have already reported this. We will review it.');
    console.error('[Report]', err.message);
    return fail(res, 500, 'Could not process the report');
  }
};

const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: (req) => `u:${req.user._id}`,
  handler: (_req, res) => fail(res, 429, 'You have sent many reports. Please try again later.'),
});

router.use(protect);

router.post('/', limiter, handle(async (req, res) => {
  const { targetType, targetId, reason, details } = req.body || {};
  const target = TARGETS[targetType];
  if (!Object.hasOwn(TARGETS, targetType) || typeof targetId !== 'string' || !ID_RE.test(targetId)) return fail(res, 400, 'Nothing to report');
  if (!REASONS.includes(reason)) return fail(res, 400, 'Choose a reason');

  const item = await target.model.findById(targetId).select(`${target.owner} ${target.name}`).lean();
  if (!item) return fail(res, 404, 'Not found');
  if (String(item[target.owner]) === String(req.user._id)) return fail(res, 400, 'You cannot report yourself');

  await Report.create({
    reporter: req.user._id,
    targetType,
    targetId,
    label: String(item[target.name] || '').slice(0, 120),
    reason,
    details: typeof details === 'string' ? details.trim().slice(0, 500) : '',
  });
  await alertAdmins(reason === 'minor_safety');
  return res.status(201).json({ success: true });
}));

const seniorOnly = (req, res, next) => (SENIOR.includes(req.user.role) ? next() : fail(res, 403, 'Senior admin access required'));

router.get('/', seniorOnly, handle(async (_req, res) => {
  const reports = await Report.find({ status: 'open' })
    .populate('reporter', 'username')
    .sort({ createdAt: 1 })
    .limit(200)
    .lean();
  // Child-safety reports always come first.
  reports.sort((a, b) => (b.reason === 'minor_safety') - (a.reason === 'minor_safety'));
  return res.json({ success: true, reports });
}));

router.put('/:id', seniorOnly, handle(async (req, res) => {
  const { status } = req.body || {};
  if (!ID_RE.test(req.params.id) || !['actioned', 'dismissed'].includes(status)) return fail(res, 400, 'Invalid request');
  const report = await Report.findOneAndUpdate(
    { _id: req.params.id, status: 'open' },
    { $set: { status, reviewedBy: req.user._id, reviewedAt: new Date() } },
    { returnDocument: 'after' }
  );
  if (!report) return fail(res, 409, 'This report was already reviewed');
  return res.json({ success: true });
}));

module.exports = router;

// ═══ END OF FILE: backend/routes/reportRoutes.js ═══
