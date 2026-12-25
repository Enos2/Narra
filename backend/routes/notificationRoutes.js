/**
 * File: backend/routes/notificationRoutes.js
 * Purpose: Notifications, video appeals and site announcements
 *   (mounted at /api/notifications).
 */

const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/authMiddleware');
const { checkAdminLevel } = require('../middleware/adminMiddleware');
const {
  getNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  getUnreadCount
} = require('../controllers/notificationController');
const appeals = require('../services/appealService');
const announcements = require('../services/announcementService');

// Public: visitors see announcements too
router.get('/announcements', announcements.active);

// Everything below requires authentication
router.use(protect);

router.get('/', getNotifications);
router.get('/user', getNotifications); // alias used by the frontend
router.get('/unread-count', getUnreadCount);
router.put('/:notificationId/read', markAsRead);
router.put('/read/all', markAllAsRead);

// Appeals
router.post('/appeals', appeals.submitAppeal);
router.get('/appeals/mine', appeals.myAppeals);
router.get('/appeals/pending', checkAdminLevel('platformadmin'), appeals.pendingAppeals);
router.put('/appeals/:appealId', checkAdminLevel('platformadmin'), appeals.reviewAppeal);

// Announcements (admin)
router.post('/announcements', checkAdminLevel('platformadmin'), announcements.publish);
router.delete('/announcements/:announcementId', checkAdminLevel('platformadmin'), announcements.remove);

// Keep last: this pattern matches any single path segment
router.delete('/:notificationId', deleteNotification);

module.exports = router;

// ═══ END OF FILE: backend/routes/notificationRoutes.js ═══