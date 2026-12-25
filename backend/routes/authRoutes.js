/**
 * File: backend/routes/authRoutes.js
 * Purpose: Authentication routes: register, login, admin login, logout,
 *   logout-all-devices, profile, deactivate / reactivate, password reset and
 *   e-mail verification.
 *
 * Mounted at /api/auth (see server.js, where the global login / register /
 * password limiters are applied to the canonical paths).
 */

const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { protect, protectAllowDeactivated } = require('../middleware/authMiddleware');
const { loginLimiter, passwordLimiter } = require('../middleware/rateLimiters');
const emailVerify = require('../services/emailVerifyService');

/*
========================================
PUBLIC ROUTES
========================================
*/

router.post('/register', authController.register);
router.post('/login', authController.login);

// Admin login (audit logging is handled inside authController.adminLogin)
router.post('/admin/login', authController.adminLogin);

// Reactivate a deactivated account by proving ownership with the password
router.post('/reactivate', loginLimiter, authController.reactivateWithPassword);

// Request password reset (email or username)
router.post('/password/forgot', authController.requestPasswordReset);
router.post('/forgot-password', passwordLimiter, authController.requestPasswordReset); // alias

// Reset password using the e-mailed token
router.put('/password/reset/:token', authController.resetPassword);
router.put('/reset-password/:token', passwordLimiter, authController.resetPassword); // alias
router.post('/reset-password/:token', passwordLimiter, authController.resetPassword); // alias (ResetPassword.jsx)

/*
========================================
PROTECTED USER ROUTES
========================================
*/

router.post('/logout', protect, authController.logout);
router.post('/logout-all', protect, authController.logoutAll);
router.get('/me', protect, authController.getMyProfile);
router.put('/deactivate', protect, authController.deactivateAccount);

// Reactivate account while still signed in (deactivated accounts are allowed through)
router.put('/reactivate', protectAllowDeactivated, authController.reactivateAccount);

// E-mail verification
router.get('/email/status', protect, emailVerify.status);
router.post('/email/send-code', protect, passwordLimiter, emailVerify.requestCode);
router.post('/email/verify', protect, loginLimiter, emailVerify.confirmCode);

module.exports = router;

// ═══ END OF FILE: backend/routes/authRoutes.js ═══