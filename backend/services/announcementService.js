/**
 * File: backend/services/announcementService.js
 * Purpose: Publish, list and remove site announcements. Messages are plain
 *   text: render them as text, never as HTML.
 */

'use strict';

const Announcement = require('../models/Announcement');

const HOUR_MS = 60 * 60 * 1000;

const handle = (work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    console.error('[Announcement]', err.message);
    return res.status(500).json({ success: false, message: 'Could not process the announcement' });
  }
};

const active = handle(async (_req, res) => {
  const announcements = await Announcement.find({ expiresAt: { $gt: new Date() } })
    .select('message level expiresAt')
    .sort({ createdAt: -1 })
    .limit(3)
    .lean();
  return res.json({ success: true, announcements });
});

const publish = handle(async (req, res) => {
  const { level = 'info', hours = 24 } = req.body || {};
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 300 || !['info', 'warning'].includes(level) ||
      !Number.isInteger(hours) || hours < 1 || hours > 720) {
    return res.status(400).json({ success: false, message: 'Check the message, level and hours (1 to 720)' });
  }
  const item = await Announcement.create({
    message,
    level,
    expiresAt: new Date(Date.now() + hours * HOUR_MS),
    createdBy: req.user._id,
  });
  return res.status(201).json({ success: true, id: item._id });
});

const remove = handle(async (req, res) => {
  if (!/^[a-f\d]{24}$/i.test(req.params.announcementId)) {
    return res.status(400).json({ success: false, message: 'Invalid id' });
  }
  await Announcement.deleteOne({ _id: req.params.announcementId });
  return res.json({ success: true });
});

module.exports = { active, publish, remove };

// ═══ END OF FILE: backend/services/announcementService.js ═══