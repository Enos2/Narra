/**
 * File: backend/services/reminderService.js
 * Purpose: Set / cancel stream reminders and notify viewers once the stream
 *   goes live (checked every minute).
 */

'use strict';

const Live = require('../models/Live');
const Reminder = require('../models/Reminder');
const NotificationService = require('./notificationService');

const MAX_PENDING = 100;

const setReminder = async (req, res) => {
  try {
    const live = await Live.findById(req.params.id)
      .select('host status approved isDeleted isRemoved isShadowBanned')
      .lean();
    if (!live || !live.approved || live.isDeleted || live.isRemoved || live.isShadowBanned || live.status !== 'scheduled') {
      return res.status(400).json({ success: false, message: 'Reminders are only for upcoming streams' });
    }
    if (String(live.host) === String(req.user._id)) {
      return res.status(400).json({ success: false, message: 'This is your own stream' });
    }
    if ((await Reminder.countDocuments({ user: req.user._id, sentAt: null })) >= MAX_PENDING) {
      return res.status(400).json({ success: false, message: 'You have too many reminders' });
    }
    await Reminder.updateOne(
      { user: req.user._id, live: live._id },
      { $setOnInsert: { user: req.user._id, live: live._id } },
      { upsert: true }
    );
    return res.json({ success: true, reminding: true });
  } catch (err) {
    console.error('[Reminder] set failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not set the reminder' });
  }
};

const cancelReminder = async (req, res) => {
  try {
    await Reminder.deleteOne({ user: req.user._id, live: req.params.id });
    return res.json({ success: true, reminding: false });
  } catch (err) {
    console.error('[Reminder] cancel failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not cancel the reminder' });
  }
};

const sendDueReminders = async () => {
  const pending = await Reminder.distinct('live', { sentAt: null });
  if (!pending.length) return;

  const started = await Live.find({
    _id: { $in: pending },
    status: 'live',
    approved: true,
    isDeleted: { $ne: true },
    isRemoved: { $ne: true },
    isShadowBanned: { $ne: true },
  })
    .select('title')
    .lean();

  for (const live of started) {
    for (let i = 0; i < 500; i += 1) {
      // Claim one reminder atomically so it can never be sent twice.
      const reminder = await Reminder.findOneAndUpdate(
        { live: live._id, sentAt: null },
        { $set: { sentAt: new Date() } }
      ).lean();
      if (!reminder) break;
      await NotificationService.createNotification({
        userId: reminder.user,
        type: 'live',
        title: 'A stream you were waiting for is live',
        message: `"${String(live.title).slice(0, 100)}" has started.`,
        link: { url: `/live/${live._id}`, text: 'Watch' },
      });
    }
  }
};

let running = false;
setInterval(async () => {
  if (running) return;
  running = true;
  try {
    await sendDueReminders();
  } catch (err) {
    console.error('[Reminder] sweep failed:', err.message);
  } finally {
    running = false;
  }
}, 60 * 1000).unref();

module.exports = { setReminder, cancelReminder, sendDueReminders };

// ═══ END OF FILE: backend/services/reminderService.js ═══