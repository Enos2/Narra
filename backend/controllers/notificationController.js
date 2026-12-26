/**
 * File: backend/controllers/notificationController.js
 * Purpose: Controllers for notification management.
 */

'use strict';

const Notification = require('../models/Notification');

const ID_RE = /^[a-f\d]{24}$/i;

const toInt = (value, fallback, max) => {
  const n = parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

const handle = (label, message, work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    console.error(`${label} error:`, err.message);
    res.status(500).json({ success: false, message });
  }
};

exports.getNotifications = handle('getNotifications', 'Error fetching notifications', async (req, res) => {
  const userId = req.user._id;
  const page = toInt(req.query.page, 1, 1000);
  const limit = toInt(req.query.limit, 20, 100);
  const { type, read } = req.query;

  const filter = { userId };
  if (typeof type === 'string' && type !== 'all') filter.type = type;
  if (read === 'true' || read === 'false') filter.read = read === 'true';

  const [notifications, total, unreadCount] = await Promise.all([
    Notification.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .populate('triggeredBy', 'username firstName avatar')
      .lean(),
    Notification.countDocuments(filter),
    Notification.getUnreadCount(userId),
  ]);

  await Notification.updateMany(
    { _id: { $in: notifications.map((n) => n._id) }, delivered: false },
    { $set: { delivered: true, deliveredAt: new Date() } }
  );

  res.json({
    success: true,
    notifications,
    unreadCount,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  });
});

const findAndRun = (label, message, work) =>
  handle(label, message, async (req, res) => {
    const { notificationId } = req.params;
    if (!ID_RE.test(notificationId)) return res.status(400).json({ success: false, message: 'Invalid id' });
    const done = await work(notificationId, req.user._id);
    if (!done) return res.status(404).json({ success: false, message: 'Notification not found' });
    return res.json({ success: true });
  });

exports.markAsRead = findAndRun('markAsRead', 'Error marking notification as read', async (id, userId) => {
  const notification = await Notification.findOne({ _id: id, userId });
  if (notification) await notification.markAsRead();
  return !!notification;
});

exports.deleteNotification = findAndRun('deleteNotification', 'Error deleting notification', async (id, userId) => {
  const result = await Notification.deleteOne({ _id: id, userId });
  return result.deletedCount > 0;
});

exports.markAllAsRead = handle('markAllAsRead', 'Error marking all notifications as read', async (req, res) => {
  const result = await Notification.markAllAsRead(req.user._id);
  res.json({ success: true, markedCount: result.modifiedCount });
});

exports.getUnreadCount = handle('getUnreadCount', 'Error getting unread count', async (req, res) => {
  const count = await Notification.getUnreadCount(req.user._id);
  // Both names are sent because different screens read different ones.
  res.json({ success: true, count, unreadCount: count });
});

// ═══ END OF FILE: backend/controllers/notificationController.js ═══