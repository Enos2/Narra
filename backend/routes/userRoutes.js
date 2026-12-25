/**
 * File: backend/routes/userRoutes.js
 * Purpose: User routes (mounted at /api/users): public profiles and search,
 *   own profile, follow system, blocking, schedule, data export and admin
 *   user management.
 *
 * NOTES
 *   - Public routes use `optionalAuth` so the profile's privacy settings can be
 *     applied to WHO is looking (follower / stranger / owner / admin).
 *   - `GET /search/public` is declared before `/:id/public`.
 *   - `:id` / `:userId` are validated as ids.
 *   - Rate limits: search, follow / block, profile changes and data export.
 *   - Admin hierarchy is enforced in the controller, on top of these role guards.
 */

const express = require('express');
const router = express.Router();
const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

const userController = require('../controllers/userController');
const { protect, requireRole } = require('../middleware/authMiddleware');
const optionalAuth = require('../middleware/optionalAuth');
const { blockGuard, blockUser, unblockUser, listBlocked } = require('../services/blockService');
const { followingSchedule, exportMyData } = require('../services/accountService');

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const validateId = (_req, res, next, value) =>
  OBJECT_ID_RE.test(value) ? next() : res.status(400).json({ success: false, message: 'Invalid user ID' });
router.param('id', validateId);
router.param('userId', validateId);

const keyOf = (req) => (req.user && req.user._id ? `u:${req.user._id}` : ipKeyGenerator(req.ip));
const limiter = (windowMs, limit, message) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: keyOf,
    handler: (_req, res) => res.status(429).json({ success: false, message }),
  });

const searchLimiter = limiter(60 * 1000, 40, 'Too many searches. Please slow down.');
const followLimiter = limiter(60 * 60 * 1000, 200, 'Too many follow actions. Please try again later.');
const profileChangeLimiter = limiter(60 * 60 * 1000, 30, 'Too many profile changes. Please try again later.');
const exportLimiter = limiter(24 * 60 * 60 * 1000, 3, 'You can export your data 3 times a day.');

const ADMINS = ['superadmin', 'platformadmin', 'supportadmin'];
const SENIOR = ['superadmin', 'platformadmin'];

/*
|---------------------------------------------------------------------------
| PUBLIC ROUTES (login optional — used only to apply privacy settings)
|---------------------------------------------------------------------------
*/

// Search users (privacy filters applied) — MUST come before '/:id/public'
router.get('/search/public', optionalAuth, searchLimiter, userController.searchUsers);

// Get public user profile by ID (privacy rules applied)
router.get('/:id/public', optionalAuth, userController.getPublicUserProfile);

/*
|---------------------------------------------------------------------------
| PROTECTED ROUTES (AUTHENTICATED USERS)
|---------------------------------------------------------------------------
*/

router.use(protect);

// ================================
// OWN PROFILE MANAGEMENT
// ================================
router.get('/me', userController.getProfile);
router.put('/me', profileChangeLimiter, userController.updateProfile);
router.delete('/me', profileChangeLimiter, userController.deleteUser);
router.get('/me/export', exportLimiter, exportMyData);
router.delete('/avatar', profileChangeLimiter, userController.deleteAvatar);
router.get('/check-username', searchLimiter, userController.checkUsername);
router.get('/upload-status', userController.getUploadStatus);

// ================================
// FOLLOW SYSTEM
// ================================
router.get('/suggestions', userController.getFollowSuggestions);
router.get('/following-content', userController.getFollowingContent);
router.get('/following-schedule', followingSchedule);
router.get('/search', searchLimiter, userController.searchUsers);

router.post(
  '/:userId/follow',
  followLimiter,
  blockGuard((req) => req.params.userId),
  userController.followUser
);
router.delete('/:userId/follow', followLimiter, userController.unfollowUser);
router.get('/:userId/follow-status', userController.checkFollowStatus);

router.get('/:userId/followers', userController.getFollowers);
router.get('/:userId/following', userController.getFollowing);
router.get('/:userId/twins', userController.getTwins);

// ================================
// BLOCKING ('/blocks' must stay above '/:id')
// ================================
router.get('/blocks', listBlocked);
router.post('/:userId/block', followLimiter, blockUser);
router.delete('/:userId/block', followLimiter, unblockUser);

// ================================
// GET USER BY ID (privacy rules / admin view applied in the controller)
// ================================
router.get('/:id', userController.getUserById);

/*
|---------------------------------------------------------------------------
| ADMIN ROUTES
|---------------------------------------------------------------------------
*/
router.get('/', requireRole(...ADMINS), userController.getAllUsers);

router.post('/:id/ban', requireRole(...ADMINS), userController.banUser);
router.post('/:id/unban', requireRole(...ADMINS), userController.unbanUser);
router.post('/:id/verify', requireRole(...SENIOR), userController.verifyUser);
router.post('/:id/unverify', requireRole(...SENIOR), userController.unverifyUser);
router.put('/:id/deactivate', requireRole(...SENIOR), userController.deactivateUser);
router.put('/:id/activate', requireRole(...SENIOR), userController.activateUser);
router.post('/:id/shadow-ban', requireRole(...SENIOR), userController.applyShadowBanUser);
router.post('/:id/remove-shadow-ban', requireRole(...SENIOR), userController.removeShadowBanUser);

module.exports = router;

// ═══ END OF FILE: backend/routes/userRoutes.js ═══