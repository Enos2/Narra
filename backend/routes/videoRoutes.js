/**
 * File: backend/routes/videoRoutes.js
 * Purpose: Video routes (mounted at /api/videos): public browsing and watching,
 *   viewer interactions, creator release / trash, and admin moderation.
 *
 * NOTES
 *   - Public routes use `optionalAuth` so signed-in viewers are recognised.
 *   - Ids in the path are validated (400 instead of a 500 CastError).
 *   - The legacy POST /upload answers 410.
 *   - POST /:id/purchase is served by the wallet code registered in server.js
 *     ahead of this router.
 */

const express = require('express');
const router = express.Router();

const videoController = require('../controllers/videoController');
const videoPublic = require('../controllers/videoPublicController');
const { protect } = require('../middleware/authMiddleware');
const optionalAuth = require('../middleware/optionalAuth');
const { guestAuth, guestRateLimiter } = require('../middleware/guestMiddleware');
const { listTrash } = require('../services/trashService');

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const validateId = (_req, res, next, value) =>
  OBJECT_ID_RE.test(value) ? next() : res.status(400).json({ success: false, message: 'Invalid video ID format' });
router.param('id', validateId);
router.param('videoId', validateId);

// Health check
router.get('/health', (req, res) => {
  res.json({ success: true, message: 'Video routes are working', timestamp: new Date() });
});

/* PUBLIC ROUTES (guests and logged-in users) */
router.get('/', optionalAuth, guestAuth, guestRateLimiter(100, 60000), videoPublic.getVideoFeed);
router.get('/recommended', optionalAuth, guestAuth, guestRateLimiter(50, 60000), videoPublic.getRecommendedVideos);
router.get('/:id', optionalAuth, guestAuth, guestRateLimiter(30, 60000), videoPublic.getVideoById);
router.get(
  '/:videoId/seasons/:seasonNumber/episodes/:episodeNumber',
  optionalAuth,
  guestAuth,
  guestRateLimiter(30, 60000),
  videoPublic.getSeriesEpisode
);
router.get('/:id/access', optionalAuth, guestAuth, guestRateLimiter(60, 60000), videoPublic.checkVideoAccess);
router.get('/:id/watch', optionalAuth, guestAuth, guestRateLimiter(60, 60000), videoPublic.watchVideo);
router.post('/:id/share', optionalAuth, guestAuth, guestRateLimiter(20, 60000), videoPublic.trackShare);

/* PROTECTED VIEWER ROUTES (purchase is handled by the wallet, see server.js) */
router.post('/:id/rate', protect, videoPublic.rateVideo);
router.put('/:id/edit', protect, videoPublic.editVideo);
router.post('/:id/like', protect, videoPublic.likeVideo);
router.post('/:id/dislike', protect, videoPublic.dislikeVideo);
router.get('/:id/interaction-status', protect, videoPublic.getVideoInteractionStatus);
router.post('/:id/progress', protect, videoPublic.recordWatchProgress);
router.get('/:id/resume', protect, videoPublic.getResumePosition);

/* CREATOR DASHBOARD ROUTES */
router.get('/status/:status', protect, videoController.getVideosByStatus);
router.get('/creator/approved', protect, videoController.getApprovedForRelease);
router.get('/creator/trash', protect, listTrash);
router.post('/:id/release', protect, videoController.releaseVideo);
router.post('/:id/release-episode', protect, videoController.releaseSeriesEpisode);

/* CREATOR DELETE ROUTES (soft delete and restore only) */
router.delete('/:id/delete', protect, videoController.userSoftDeleteVideo);
router.put('/:id/restore', protect, videoController.userRestoreVideo);
router.delete('/:id/permanent', protect, (req, res) => {
  res.status(403).json({
    success: false,
    message:
      'Users cannot permanently delete videos. Use soft delete (move to trash) instead. Videos in trash are automatically deleted after 30 days.',
  });
});

/* Legacy upload route removed */
router.post('/upload', protect, (req, res) => {
  res.status(410).json({
    success: false,
    message: 'This upload endpoint has been replaced. Use POST /api/uploads/video, or the direct upload flow (POST /api/uploads/sign then POST /api/uploads/video/finalize).',
  });
});

/* ADMIN ROUTES */
const requireAdmin = (req, res, next) => {
  if (req.user && ['superadmin', 'platformadmin', 'supportadmin'].includes(req.user.role)) {
    return next();
  }
  return res.status(403).json({ success: false, message: 'Admin access required' });
};

router.get('/admin/pending', protect, requireAdmin, videoController.getPendingVideosForAdmin);
router.get('/admin/moderation', protect, requireAdmin, videoController.getVideosForAdminModeration);
router.get('/admin/stats', protect, requireAdmin, videoController.getVideoModerationStats);
router.put('/admin/:id/approve', protect, requireAdmin, videoController.adminApproveVideo);
router.put('/admin/:id/reject', protect, requireAdmin, videoController.adminRejectVideo);
router.delete('/admin/:id/remove', protect, requireAdmin, videoController.adminRemoveVideo);
router.put('/admin/:id/restore', protect, requireAdmin, videoController.adminRestoreVideo);
router.delete('/admin/:id/permanent', protect, requireAdmin, videoController.adminPermanentDeleteVideo);
router.put('/admin/:id/restrict', protect, requireAdmin, videoController.adminRestrictVideo);
router.put('/admin/:id/remove-restriction', protect, requireAdmin, videoController.adminRemoveRestriction);
router.put('/admin/:id/flag', protect, requireAdmin, videoController.adminFlagVideo);
router.put('/admin/:id/remove-flag', protect, requireAdmin, videoController.adminRemoveFlag);
router.put('/admin/:id/shadow-ban', protect, requireAdmin, videoController.adminShadowBanVideo);
router.put('/admin/:id/remove-shadow-ban', protect, requireAdmin, videoController.adminRemoveShadowBan);
router.put('/:id/admin/flags', protect, requireAdmin, videoController.adminUpdateVideoFlags);
router.put('/:id/admin/status', protect, requireAdmin, videoController.updateVideoStatus);
router.post('/:id/admin/shadowban', protect, requireAdmin, videoController.shadowBanVideo);
router.delete('/:id/admin/delete', protect, requireAdmin, videoController.deleteVideo);

module.exports = router;

// ═══ END OF FILE: backend/routes/videoRoutes.js ═══