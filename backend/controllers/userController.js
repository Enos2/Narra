/**
 * File: backend/controllers/userController.js
 * Purpose: Profiles (public / own), profile editing, account deletion, avatar
 *   removal, username check, follow system (follow, unfollow, status,
 *   suggestions, followers, following, twins, following feed) and admin user
 *   management (list, ban, verify, deactivate, shadow-ban).
 *
 * WHAT WAS WRONG BEFORE (all fixed here)
 *   - PUBLIC PROFILE LEAK: `GET /users/:id/public` needs no login and returned
 *     the whole user document except the password — e-mail, phone, date of
 *     birth, wallet balance, payout method, links to uploaded ID documents, the
 *     password-reset token hash, role and ban details. `GET /users/:id` (any
 *     logged-in user) did the same. Every response is now a whitelist
 *     (utils/userView.js) and honours the profile's privacy settings.
 *   - PASSWORD CHANGE STORED THE PASSWORD IN PLAIN TEXT. updateProfile copied
 *     `req.body.password` into a findByIdAndUpdate (which skips the hashing
 *     hook), so the stored value was the raw password and the account could no
 *     longer log in. Passwords now need the CURRENT password, follow the
 *     password policy, are hashed, sign out every other session and send a
 *     notice e-mail.
 *   - ARBITRARY FILE DELETION: `avatar` was editable as free text and
 *     deleteAvatar then unlinked a file whose path came from it
 *     (`avatar = "/uploads/../server.js"`). The avatar can no longer be set as
 *     text and deleteAvatar never touches the file system — it removes the
 *     Cloudinary image only if it belongs to the user.
 *   - Date of birth could be edited at will, defeating every age restriction
 *     (a minor could make themselves 18). It can no longer be changed once set.
 *   - Changing the e-mail address needed no password: a stolen token plus
 *     "forgot password" meant permanent account takeover. It now needs the
 *     current password.
 *   - Admin actions had no hierarchy: a support admin could ban or deactivate a
 *     super admin. An admin can only act on someone of lower rank, never on
 *     themselves, and every action is written to the audit log.
 *   - Search: regex built from user input (ReDoS), unbounded page size, private
 *     profiles filtered AFTER pagination. Fixed.
 *   - Follow / unfollow were read-modify-save (lost updates) and the stored
 *     follower counts never updated. They are now atomic and keep the counts.
 *   - "Following feed" queried fields that do not exist (it always came back
 *     empty) and returned raw documents. It now returns safe video/live cards.
 *   - Follower / following lists ignored the privacy settings and page size.
 *   - Raw error messages were returned to clients on failure.
 */

const bcrypt = require('bcryptjs');
const User = require('../models/User');
const Video = require('../models/Video');
const Live = require('../models/Live');
const AdminActionLog = require('../models/AdminActionLog');
const NotificationService = require('../services/notificationService');
const cloud = require('../utils/cloudinaryAssets');
const {
  validatePassword,
  verifyPassword,
  isValidEmail,
  isValidUsername,
  checkLoginThrottle,
  recordLoginFailure,
  clearLoginFailures,
  MAX_PASSWORD_LENGTH,
} = require('../utils/authSecurity');
const { sendPasswordChangedEmail } = require('../utils/mailer');
const { serializeVideo, allowedRatingsFor, CREATOR_PUBLIC_FIELDS } = require('../utils/videoAccess');
const { serializeLive, evaluateAccess } = require('../utils/liveAccess');
const view = require('../utils/userView');
const uploadController = require('./uploadController');

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const isObjectId = (v) => typeof v === 'string' && OBJECT_ID_RE.test(v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clampInt = (value, min, max, fallback) => {
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : Math.min(Math.max(n, min), max);
};

class BadInput extends Error {}
const bad = (message, code) => Object.assign(new BadInput(message), { code });

const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });

const handle = (failureMessage, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof BadInput) return fail(res, 400, err.message, err.code ? { code: err.code } : {});
    if (err && err.code === 11000) return fail(res, 409, 'That value is already in use');
    if (err && err.name === 'ValidationError') return fail(res, 400, Object.values(err.errors).map((e) => e.message).join(', '));
    console.error(`[User] ${failureMessage}:`, err.message);
    return fail(res, 500, failureMessage);
  }
};

const logAction = async (req, action, target, details = {}) => {
  try {
    await AdminActionLog.create({
      admin: req.user._id,
      action,
      targetType: 'User',
      targetId: target._id,
      details: { username: target.username, ...details },
    });
  } catch (err) {
    console.error('[User] audit log failed:', err.message);
  }
};

const safeNotify = async (fn) => {
  try {
    await fn();
  } catch (err) {
    console.error('[User] notification failed:', err.message);
  }
};

const reqText = (value, { label, max, min = 0, required = false }) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${label} is required`);
    return '';
  }
  if (typeof value !== 'string') throw bad(`${label} must be text`);
  const s = value.trim();
  if (required && !s) throw bad(`${label} is required`);
  if (s.length < min) throw bad(`${label} must be at least ${min} characters`);
  if (s.length > max) throw bad(`${label} must be ${max} characters or fewer`);
  return s;
};

const asBool = (v) => v === true || v === 'true';

/**
 * Checks a "confirm with your current password" field. Wrong guesses are throttled exactly like login,
 * so a stolen session token cannot be used to brute-force the password through this endpoint.
 * Returns true when the password is right; otherwise it has already sent the response.
 */
const confirmPassword = async (req, res, user, password) => {
  const key = `confirm:${user._id}`;
  const throttle = checkLoginThrottle(key, req.ip);
  if (throttle.locked) {
    res.set('Retry-After', String(throttle.retryAfterSec));
    fail(res, 429, `Too many wrong passwords. Try again in ${Math.ceil(throttle.retryAfterSec / 60)} minute(s).`);
    return false;
  }
  if (!(await verifyPassword(user, password))) {
    recordLoginFailure(key, req.ip);
    fail(res, 403, 'Current password is incorrect', { code: 'WRONG_PASSWORD' });
    return false;
  }
  clearLoginFailures(key, req.ip);
  return true;
};

/** Does `viewer` follow `ownerId`? */
const viewerFollows = async (viewer, ownerId) => !!(viewer && (await User.exists({ _id: ownerId, followers: viewer._id })));

/** May `viewer` see this owner's profile / lists? Returns { level: 'full' | 'limited' | 'none' }. */
const profileAccess = async (owner, viewer) => {
  const isSelf = !!viewer && view.sameId(viewer._id, owner._id);
  if (isSelf || (viewer && view.isAdminRole(viewer.role))) return { level: 'full', isSelf };

  const visibility = (owner.privacySettings && owner.privacySettings.profileVisibility) || 'public';
  if (visibility === 'public') return { level: 'full', isSelf };
  if (visibility === 'private') return { level: 'none', isSelf };
  return (await viewerFollows(viewer, owner._id)) ? { level: 'full', isSelf } : { level: 'limited', isSelf };
};

const LIVE_ACCOUNT = { isDeleted: false, isBanned: false, isDeactivated: { $ne: true } };

// ─────────────────────────────────────────────
// PUBLIC PROFILE + SEARCH
// ─────────────────────────────────────────────

exports.getPublicUserProfile = handle('Failed to load profile', async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) return fail(res, 400, 'Invalid user ID');

  const user = await User.findOne({ _id: id, ...LIVE_ACCOUNT }).lean();
  if (!user) return fail(res, 404, 'User not found');

  const access = await profileAccess(user, req.user);
  if (access.level === 'none') return fail(res, 403, 'This profile is private', { code: 'PRIVATE_PROFILE' });

  if (access.level === 'limited') {
    return res.json({ success: true, data: { ...view.serializeUserCard(user), restricted: true, isFollowing: false } });
  }

  const isFollowing = req.user && !access.isSelf ? await viewerFollows(req.user, user._id) : false;
  res.json({ success: true, data: view.serializePublicProfile(user, { isFollowing }) });
});

exports.searchUsers = handle('Search failed', async (req, res) => {
  const q = req.query.query ?? req.query.q ?? req.query.search;
  if (typeof q !== 'string' || q.trim().length < 2) {
    return res.json({ success: true, data: [], message: 'Search query must be at least 2 characters' });
  }
  const term = q.trim().slice(0, 50);
  const page = clampInt(req.query.page, 1, 1000, 1);
  const limit = clampInt(req.query.limit, 1, 30, 10);
  const rx = new RegExp(escapeRegex(term), 'i');

  const filter = {
    ...LIVE_ACCOUNT,
    'privacySettings.profileVisibility': { $ne: 'private' },
    $or: [{ username: rx }, { firstName: rx }, { lastName: rx }],
  };
  if (req.user) filter._id = { $ne: req.user._id };

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('firstName lastName username avatar bio followerCount isVerified isCreator')
      .sort({ followerCount: -1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  res.json({
    success: true,
    data: users.map(view.serializeUserCard),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
  });
});

// ─────────────────────────────────────────────
// OWN PROFILE
// ─────────────────────────────────────────────

exports.getProfile = handle('Failed to load profile', async (req, res) => {
  const user = await User.findById(req.user._id).lean();
  if (!user) return fail(res, 404, 'User not found');
  res.json({ success: true, data: view.serializeSelf(user) });
});

const NOTIFICATION_KEYS = () => {
  const sub = User.schema.path('notificationPreferences');
  return sub && sub.schema ? Object.keys(sub.schema.paths).filter((k) => k !== '_id') : [];
};
const PRIVACY_BOOLEANS = ['showEmail', 'showFollowers', 'showFollowing', 'showLikedVideos', 'showPurchasedContent', 'allowMessages', 'allowComments'];
const PRIVACY_VISIBILITY = ['public', 'followers_only', 'private'];

exports.updateProfile = handle('Failed to update profile', async (req, res) => {
  const b = req.body || {};
  const user = await User.findById(req.user._id);
  if (!user) return fail(res, 404, 'User not found');

  // ── identity text ──
  if (b.firstName !== undefined) user.firstName = reqText(b.firstName, { label: 'First name', min: 2, max: 50, required: true });
  if (b.lastName !== undefined) user.lastName = reqText(b.lastName, { label: 'Last name', min: 2, max: 50, required: true });
  if (b.middleName !== undefined) user.middleName = reqText(b.middleName, { label: 'Middle name', max: 50 });
  if (b.bio !== undefined) user.bio = reqText(b.bio, { label: 'Bio', max: 500 });
  if (b.location !== undefined) user.location = reqText(b.location, { label: 'Location', max: 100 });

  if (b.website !== undefined) {
    const w = reqText(b.website, { label: 'Website', max: 200 });
    if (w) {
      let ok = false;
      try {
        const u = new URL(w);
        ok = u.protocol === 'http:' || u.protocol === 'https:';
      } catch {
        ok = false;
      }
      if (!ok) throw bad('Website must start with http:// or https://');
    }
    user.website = w;
  }

  if (b.phoneNumber !== undefined) {
    const p = reqText(b.phoneNumber, { label: 'Phone number', max: 20 });
    if (p && !/^[+0-9 ()-]{6,20}$/.test(p)) throw bad('Enter a valid phone number');
    user.phoneNumber = p;
  }

  if (b.gender !== undefined) {
    const g = typeof b.gender === 'string' ? b.gender.toLowerCase() : null;
    if (g === null || !['male', 'female', ''].includes(g)) throw bad('Invalid gender');
    user.gender = g;
  }

  // The date of birth drives every age restriction — it can only be set once.
  if (b.dateOfBirth !== undefined && b.dateOfBirth !== null && b.dateOfBirth !== '') {
    const incoming = new Date(b.dateOfBirth);
    if (Number.isNaN(incoming.getTime())) throw bad('Invalid date of birth');
    if (user.dateOfBirth && incoming.getTime() !== new Date(user.dateOfBirth).getTime()) {
      throw bad('Your date of birth cannot be changed. Contact support if it is wrong.');
    }
    if (!user.dateOfBirth) user.dateOfBirth = incoming;
  }

  // ── username ──
  if (b.username !== undefined) {
    if (!isValidUsername(b.username)) throw bad('Username must be 3-30 characters: letters, numbers and underscores only');
    const next = b.username.toLowerCase();
    if (next !== user.username) {
      if (await User.exists({ username: next, _id: { $ne: user._id } })) return fail(res, 409, 'Username already taken');
      user.username = next;
    }
  }

  // ── e-mail & password need the current password ──
  const wantsEmail = b.email !== undefined && typeof b.email === 'string' && b.email.trim().toLowerCase() !== user.email;
  const newPassword = b.newPassword !== undefined ? b.newPassword : b.password;
  const wantsPassword = newPassword !== undefined && newPassword !== null && newPassword !== '';

  let passwordChanged = false;
  if (wantsEmail || wantsPassword) {
    if (typeof b.currentPassword !== 'string' || !b.currentPassword || b.currentPassword.length > MAX_PASSWORD_LENGTH) {
      throw bad('Your current password is required to change your e-mail or password', 'CURRENT_PASSWORD_REQUIRED');
    }
    if (!(await confirmPassword(req, res, user, b.currentPassword))) return;

    if (wantsEmail) {
      const email = b.email.trim().toLowerCase();
      if (!isValidEmail(email)) throw bad('Please enter a valid email address');
      if (await User.exists({ email, _id: { $ne: user._id } })) return fail(res, 409, 'Email already in use');
      user.email = email;
    }

    if (wantsPassword) {
      const policy = validatePassword(newPassword, { email: user.email, username: user.username, firstName: user.firstName, lastName: user.lastName });
      if (!policy.valid) throw bad(policy.message);
      user.password = await bcrypt.hash(newPassword, 12);
      user.lastPasswordChange = new Date();
      user.tokenVersion = (user.tokenVersion || 0) + 1; // signs out every other session
      passwordChanged = true;
    }
  } else if (b.email !== undefined && typeof b.email !== 'string') {
    throw bad('Please enter a valid email address');
  }

  // ── preferences ──
  if (b.theme !== undefined) {
    if (!['light', 'dark', 'system'].includes(b.theme)) throw bad('Invalid theme');
    user.theme = b.theme;
  }
  if (b.preferredLanguage !== undefined) {
    if (typeof b.preferredLanguage !== 'string' || !/^[a-z]{2}(-[A-Za-z]{2})?$/.test(b.preferredLanguage)) throw bad('Invalid language');
    user.preferredLanguage = b.preferredLanguage;
  }

  if (b.privacySettings !== undefined) {
    const p = b.privacySettings;
    if (!p || typeof p !== 'object' || Array.isArray(p)) throw bad('privacySettings must be an object');
    const current = user.privacySettings && user.privacySettings.toObject ? user.privacySettings.toObject() : { ...(user.privacySettings || {}) };
    for (const key of PRIVACY_BOOLEANS) if (p[key] !== undefined) current[key] = asBool(p[key]);
    if (p.profileVisibility !== undefined) {
      if (!PRIVACY_VISIBILITY.includes(p.profileVisibility)) throw bad('Invalid profile visibility');
      current.profileVisibility = p.profileVisibility;
    }
    user.privacySettings = current;
  }

  if (b.notificationPreferences !== undefined) {
    const n = b.notificationPreferences;
    if (!n || typeof n !== 'object' || Array.isArray(n)) throw bad('notificationPreferences must be an object');
    const current = user.notificationPreferences && user.notificationPreferences.toObject ? user.notificationPreferences.toObject() : { ...(user.notificationPreferences || {}) };
    for (const key of NOTIFICATION_KEYS()) if (n[key] !== undefined) current[key] = asBool(n[key]);
    user.notificationPreferences = current;
  }

  // NOTE: `avatar` is deliberately NOT editable here — use POST /api/uploads/avatar.
  await user.save();

  if (passwordChanged) {
    sendPasswordChangedEmail({ to: user.email, name: user.firstName }).catch((e) => console.error('[Mail] notice failed:', e.message));
  }

  res.json({
    success: true,
    message: passwordChanged ? 'Profile updated. Please log in again on your other devices.' : 'Profile updated successfully',
    data: view.serializeSelf(user.toObject()),
    sessionsRevoked: passwordChanged,
  });
});

exports.deleteUser = handle('Failed to delete account', async (req, res) => {
  const b = req.body || {};
  if (typeof b.password !== 'string' || !b.password) {
    throw bad('Enter your password to delete your account', 'PASSWORD_REQUIRED');
  }
  const reason = reqText(b.reason, { label: 'Reason', max: 500 });

  const user = await User.findById(req.user._id);
  if (!user) return fail(res, 404, 'User not found');
  if (view.isAdminRole(user.role)) return fail(res, 403, 'Administrator accounts cannot be deleted from here');
  if (!(await confirmPassword(req, res, user, b.password))) return;

  await user.softDelete(user._id, reason || 'Self-deleted');
  await endLivesOf(user._id);

  res.json({ success: true, message: 'Account deleted successfully' });
});

// Removes the user's avatar. NEVER touches the file system; only a Cloudinary image the user owns is deleted.
exports.deleteAvatar = handle('Failed to remove avatar', async (req, res) => {
  const user = await User.findById(req.user._id).select('avatar');
  if (!user) return fail(res, 404, 'User not found');

  const old = user.avatar;
  user.avatar = '';
  await user.save({ validateBeforeSave: false });

  const parsed = cloud.parseAssetUrl(old);
  if (parsed && parsed.type === 'upload' && cloud.isOwnedBy(parsed.publicId, req.user._id)) {
    await cloud.destroy(parsed.publicId, 'image').catch((e) => console.error('[User] avatar delete failed:', e.message));
  }

  res.json({ success: true, message: 'Avatar removed successfully', data: { avatar: '' } });
});

exports.checkUsername = handle('Failed to check username', async (req, res) => {
  const { username } = req.query;
  if (typeof username !== 'string') return fail(res, 400, 'Invalid username');
  if (username.length < 3) return res.json({ success: true, available: true });
  if (!isValidUsername(username)) return res.json({ success: true, available: false });

  const taken = await User.exists({ username: username.toLowerCase() });
  res.json({ success: true, available: !taken });
});

// One implementation of upload quotas (it read a non-existent field here and always reported zero).
exports.getUploadStatus = (req, res) => uploadController.getUploadStatus(req, res);

// ─────────────────────────────────────────────
// FOLLOW SYSTEM (atomic, keeps the stored counts correct)
// ─────────────────────────────────────────────

const addFollow = async (meId, targetId) => {
  await User.updateOne({ _id: meId, following: { $ne: targetId } }, { $addToSet: { following: targetId }, $inc: { followingCount: 1 } });
  const added = await User.updateOne({ _id: targetId, followers: { $ne: meId } }, { $addToSet: { followers: meId }, $inc: { followerCount: 1 } });

  // Mutual follow → "twins".
  if (await User.exists({ _id: targetId, following: meId })) {
    await User.updateOne({ _id: meId, twins: { $ne: targetId } }, { $addToSet: { twins: targetId }, $inc: { twinCount: 1 } });
    await User.updateOne({ _id: targetId, twins: { $ne: meId } }, { $addToSet: { twins: meId }, $inc: { twinCount: 1 } });
  }
  return added.modifiedCount === 1;
};

const removeFollow = async (meId, targetId) => {
  await User.updateOne({ _id: meId, following: targetId }, { $pull: { following: targetId }, $inc: { followingCount: -1 } });
  const removed = await User.updateOne({ _id: targetId, followers: meId }, { $pull: { followers: meId }, $inc: { followerCount: -1 } });
  await User.updateOne({ _id: meId, twins: targetId }, { $pull: { twins: targetId }, $inc: { twinCount: -1 } });
  await User.updateOne({ _id: targetId, twins: meId }, { $pull: { twins: meId }, $inc: { twinCount: -1 } });
  return removed.modifiedCount === 1;
};

exports.followUser = handle('Failed to follow user', async (req, res) => {
  const { userId } = req.params;
  if (!isObjectId(userId)) return fail(res, 400, 'Invalid user ID');
  if (view.sameId(userId, req.user._id)) return fail(res, 400, 'You cannot follow yourself');

  const target = await User.findOne({ _id: userId, ...LIVE_ACCOUNT }).select('privacySettings username').lean();
  if (!target) return fail(res, 404, 'User not found');

  const added = await addFollow(req.user._id, target._id);
  if (!added) return fail(res, 400, 'Already following');

  const me = await User.findById(req.user._id).select('firstName lastName username avatar').lean();
  await safeNotify(() =>
    NotificationService.createNotification({
      userId: target._id,
      type: 'new_follower',
      title: 'New follower',
      message: `${view.fullName(me)} started following you.`,
      data: { followerId: me._id },
    })
  );

  res.json({ success: true, message: 'Followed successfully', isFollowing: true });
});

exports.unfollowUser = handle('Failed to unfollow user', async (req, res) => {
  const { userId } = req.params;
  if (!isObjectId(userId)) return fail(res, 400, 'Invalid user ID');
  if (view.sameId(userId, req.user._id)) return fail(res, 400, 'You cannot unfollow yourself');

  const removed = await removeFollow(req.user._id, userId);
  if (!removed) return fail(res, 400, 'You are not following this user');
  res.json({ success: true, message: 'Unfollowed successfully', isFollowing: false });
});

exports.checkFollowStatus = handle('Failed to check follow status', async (req, res) => {
  const { userId } = req.params;
  if (!isObjectId(userId)) return fail(res, 400, 'Invalid user ID');

  const [isFollowing, followsMe] = await Promise.all([
    User.exists({ _id: req.user._id, following: userId }),
    User.exists({ _id: userId, following: req.user._id }),
  ]);
  res.json({ success: true, isFollowing: !!isFollowing, isFollowedBy: !!followsMe, isTwin: !!(isFollowing && followsMe) });
});

exports.getFollowSuggestions = handle('Failed to load suggestions', async (req, res) => {
  const me = await User.findById(req.user._id).select('following').lean();
  if (!me) return res.json({ success: true, data: [] });

  const suggestions = await User.find({
    ...LIVE_ACCOUNT,
    _id: { $ne: req.user._id, $nin: me.following || [] },
    'privacySettings.profileVisibility': { $ne: 'private' },
  })
    .sort({ followerCount: -1, _id: 1 })
    .limit(10)
    .select('firstName lastName username avatar bio followerCount isVerified isCreator')
    .lean();

  res.json({ success: true, data: suggestions.map(view.serializeUserCard) });
});

const listPeople = (field, flag, label) =>
  handle(`Failed to load ${label}`, async (req, res) => {
    const { userId } = req.params;
    if (!isObjectId(userId)) return fail(res, 400, 'Invalid user ID');

    const owner = await User.findOne({ _id: userId, ...LIVE_ACCOUNT }).select(`${field} privacySettings`).lean();
    if (!owner) return fail(res, 404, 'User not found');

    const access = await profileAccess(owner, req.user);
    const setting = (owner.privacySettings || {})[flag];
    if (access.level !== 'full' || (!access.isSelf && !(req.user && view.isAdminRole(req.user.role)) && setting === false)) {
      return fail(res, 403, `This user's ${label} list is private`, { code: 'PRIVATE_LIST' });
    }

    const page = clampInt(req.query.page, 1, 1000, 1);
    const limit = clampInt(req.query.limit, 1, 50, 20);
    const ids = owner[field] || [];

    const people = await User.find({ _id: { $in: ids.slice((page - 1) * limit, page * limit) }, ...LIVE_ACCOUNT })
      .select('firstName lastName username avatar bio followerCount isVerified isCreator')
      .lean();

    res.json({
      success: true,
      data: people.map(view.serializeUserCard),
      pagination: { total: ids.length, page, limit, totalPages: Math.ceil(ids.length / limit) },
    });
  });

exports.getFollowers = listPeople('followers', 'showFollowers', 'followers');
exports.getFollowing = listPeople('following', 'showFollowing', 'following');
exports.getTwins = listPeople('twins', 'showFollowers', 'twins');

exports.getFollowingContent = handle('Failed to load your feed', async (req, res) => {
  const me = await User.findById(req.user._id).select('following dateOfBirth country continent').lean();
  const following = (me && me.following) || [];
  if (!following.length) return res.json({ success: true, data: { videos: [], lives: [] }, videos: [], lives: [] });

  const now = new Date();
  const [videoDocs, liveDocs] = await Promise.all([
    Video.find({
      creator: { $in: following },
      status: 'released',
      isDeleted: { $ne: true },
      isShadowBanned: { $ne: true },
      isPrivate: { $ne: true },
      ageRating: { $in: allowedRatingsFor(req.user) },
      $or: [{ releaseOption: { $ne: 'schedule' } }, { scheduledReleaseDate: null }, { scheduledReleaseDate: { $lte: now } }],
    })
      .select('-purchases -comments -reports -ratings -likes -dislikes -seasons.episodes')
      .populate('creator', CREATOR_PUBLIC_FIELDS)
      .sort({ uploadedAt: -1 })
      .limit(20)
      .lean(),
    Live.find({
      host: { $in: following },
      status: 'live',
      approved: true,
      isDeleted: false,
      isShadowBanned: { $ne: true },
      isRemoved: { $ne: true },
      rejected: { $ne: true },
    })
      .select('title description thumbnailUrl host status startedAt viewers peakViewers totalViews chatEnabled category tags ageRating playbackId approved blockedCountries blockedContinents createdAt')
      .populate('host', CREATOR_PUBLIC_FIELDS)
      .sort({ startedAt: -1 })
      .limit(20)
      .lean(),
  ]);

  const videos = videoDocs.map((v) => serializeVideo(v, { canWatch: !v.isPaid }));
  const lives = liveDocs.map((l) => serializeLive(l, { viewerCount: (l.viewers || []).length, allowPlayback: evaluateAccess(l, me).allowed }));

  res.json({ success: true, data: { videos, lives }, videos, lives });
});

// ─────────────────────────────────────────────
// GET USER BY ID (logged-in)
// ─────────────────────────────────────────────

exports.getUserById = handle('Failed to load user', async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) return fail(res, 400, 'Invalid user ID');

  const user = await User.findById(id).lean();
  if (!user) return fail(res, 404, 'User not found');

  if (view.isAdminRole(req.user.role)) return res.json({ success: true, data: view.serializeAdminUser(user) });
  if (view.sameId(req.user._id, user._id)) return res.json({ success: true, data: view.serializeSelf(user) });

  if (user.isDeleted || user.isBanned) return fail(res, 404, 'User not found');
  const access = await profileAccess(user, req.user);
  if (access.level === 'none') return fail(res, 403, 'This profile is private', { code: 'PRIVATE_PROFILE' });
  if (access.level === 'limited') return res.json({ success: true, data: { ...view.serializeUserCard(user), restricted: true } });

  res.json({ success: true, data: view.serializePublicProfile(user, { isFollowing: await viewerFollows(req.user, user._id) }) });
});

// ─────────────────────────────────────────────
// ADMIN USER MANAGEMENT
// ─────────────────────────────────────────────

const needAdmin = (req, res) => {
  if (view.isAdminRole(req.user && req.user.role)) return true;
  fail(res, 403, 'Admin access required');
  return false;
};

/** Loads the target user and enforces the hierarchy. Sends the error response itself. */
const loadTarget = async (req, res) => {
  const { id } = req.params;
  if (!isObjectId(id)) {
    fail(res, 400, 'Invalid user ID');
    return null;
  }
  const user = await User.findById(id);
  if (!user) {
    fail(res, 404, 'User not found');
    return null;
  }
  if (!view.canModerate(req.user, user)) {
    fail(res, 403, view.sameId(req.user._id, user._id) ? 'You cannot do this to your own account' : 'You cannot act on an account of equal or higher rank');
    return null;
  }
  return user;
};

/** Ends every live stream a user is broadcasting and cuts their encoder. */
const endLivesOf = async (userId) => {
  try {
    const lives = await Live.find({ host: userId, status: 'live' }).select('+streamKey');
    let streamingServer = null;
    try {
      streamingServer = require('../streaming-server');
    } catch {
      streamingServer = null;
    }
    for (const live of lives) {
      live.status = 'ended';
      live.endedAt = new Date();
      live.forceClosed = true;
      await live.save({ validateBeforeSave: false });
      if (live.streamKey && streamingServer && streamingServer.forceStop) streamingServer.forceStop(live.streamKey);
    }
  } catch (err) {
    console.error('[User] could not end live streams:', err.message);
  }
};

const USER_STATUSES = ['active', 'banned', 'deactivated'];
const ADMIN_USER_SORTS = ['createdAt', 'username', 'followerCount', 'lastActive'];

exports.getAllUsers = handle('Failed to load users', async (req, res) => {
  if (!needAdmin(req, res)) return;

  const page = clampInt(req.query.page, 1, 100000, 1);
  const limit = clampInt(req.query.limit, 1, 100, 20);
  const filter = { isDeleted: false };

  const { status, role, search } = req.query;
  if (typeof status === 'string' && status !== 'all') {
    if (!USER_STATUSES.includes(status)) return fail(res, 400, 'Invalid status filter');
    if (status === 'banned') filter.isBanned = true;
    else if (status === 'deactivated') filter.isDeactivated = true;
    else Object.assign(filter, { isBanned: false, isDeactivated: { $ne: true } });
  }
  if (typeof role === 'string' && role !== 'all') {
    if (!['user', ...view.ADMIN_ROLES].includes(role)) return fail(res, 400, 'Invalid role filter');
    filter.role = role;
  }
  if (typeof search === 'string' && search.trim()) {
    const rx = new RegExp(escapeRegex(search.trim().slice(0, 50)), 'i');
    filter.$or = [{ username: rx }, { firstName: rx }, { lastName: rx }, { email: rx }];
  }

  const sortKey = ADMIN_USER_SORTS.includes(req.query.sortBy) ? req.query.sortBy : 'createdAt';
  const direction = req.query.sortOrder === 'asc' ? 1 : -1;

  const [users, total] = await Promise.all([
    User.find(filter)
      .select('-password -passwordResetToken -passwordResetExpires -loginHistory -payoutMethod -balance')
      .sort({ [sortKey]: direction, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    User.countDocuments(filter),
  ]);

  res.json({
    success: true,
    data: users.map(view.serializeAdminUser),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
  });
});

exports.banUser = handle('Failed to ban user', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = reqText((req.body || {}).reason, { label: 'Ban reason', max: 500 }) || 'Violation of community guidelines';
  const user = await loadTarget(req, res);
  if (!user) return;
  if (user.isBanned) return fail(res, 400, 'User is already banned');

  user.isBanned = true;
  user.bannedAt = new Date();
  user.bannedBy = req.user._id;
  user.banReason = reason;
  user.tokenVersion = (user.tokenVersion || 0) + 1; // sign them out everywhere
  await user.save({ validateBeforeSave: false });
  await endLivesOf(user._id);

  await logAction(req, 'BAN_USER', user, { reason });
  await safeNotify(() =>
    NotificationService.createNotification({ userId: user._id, type: 'admin', title: 'Account banned', message: `Your account has been banned. Reason: ${reason}`, priority: 'urgent', triggeredBy: req.user._id })
  );

  res.json({ success: true, message: 'User banned successfully', data: { _id: user._id, status: 'banned' } });
});

exports.unbanUser = handle('Failed to unban user', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const user = await loadTarget(req, res);
  if (!user) return;
  if (!user.isBanned) return fail(res, 400, 'User is not banned');

  user.isBanned = false;
  user.bannedAt = null;
  user.bannedBy = null;
  user.banReason = '';
  await user.save({ validateBeforeSave: false });

  await logAction(req, 'UNBAN_USER', user);
  await safeNotify(() =>
    NotificationService.createNotification({ userId: user._id, type: 'admin', title: 'Account reinstated', message: 'Your account has been reinstated.', priority: 'high', triggeredBy: req.user._id })
  );

  res.json({ success: true, message: 'User unbanned successfully', data: { _id: user._id, status: 'active' } });
});

const setVerified = (value) =>
  handle(value ? 'Failed to verify user' : 'Failed to remove verification', async (req, res) => {
    if (!needAdmin(req, res)) return;
    const user = await loadTarget(req, res);
    if (!user) return;
    if (!!user.isVerified === value) return fail(res, 400, value ? 'User is already verified' : 'User is not verified');

    user.isVerified = value;
    await user.save({ validateBeforeSave: false });

    await logAction(req, value ? 'VERIFY_USER' : 'UNVERIFY_USER', user);
    if (value) {
      await safeNotify(() =>
        NotificationService.createNotification({ userId: user._id, type: 'admin', title: 'Account verified', message: 'Your account is now verified.', priority: 'normal', triggeredBy: req.user._id })
      );
    }

    res.json({ success: true, message: value ? 'User verified successfully' : 'Verification removed', data: { _id: user._id, isVerified: value } });
  });

exports.verifyUser = setVerified(true);
exports.unverifyUser = setVerified(false);

exports.deactivateUser = handle('Failed to deactivate user', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = reqText((req.body || {}).reason, { label: 'Reason', max: 500 }) || 'Deactivated by administrator';
  const user = await loadTarget(req, res);
  if (!user) return;
  if (user.isDeactivated) return fail(res, 400, 'User is already deactivated');

  user.isDeactivated = true;
  user.deactivatedAt = new Date();
  user.tokenVersion = (user.tokenVersion || 0) + 1;
  await user.save({ validateBeforeSave: false });
  await endLivesOf(user._id);

  await logAction(req, 'DEACTIVATE_USER', user, { reason });
  res.json({ success: true, message: 'User deactivated successfully', data: { _id: user._id, status: 'deactivated' } });
});

exports.activateUser = handle('Failed to activate user', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const user = await loadTarget(req, res);
  if (!user) return;
  if (!user.isDeactivated) return fail(res, 400, 'User is not deactivated');

  user.isDeactivated = false;
  user.deactivatedAt = null;
  user.deactivationRequestedAt = null;
  await user.save({ validateBeforeSave: false });

  await logAction(req, 'ACTIVATE_USER', user);
  res.json({ success: true, message: 'User activated successfully', data: { _id: user._id, status: 'active' } });
});

const stringList = (value, label) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${label} must be a list`);
  return value.map((v) => {
    if (typeof v !== 'string' || !v.trim() || v.length > 60) throw bad(`${label} contains an invalid value`);
    return v.trim();
  }).slice(0, 100);
};

exports.applyShadowBanUser = handle('Failed to shadow ban user', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const b = req.body || {};
  const countries = stringList(b.countries, 'countries');
  const continents = stringList(b.continents, 'continents');
  const reason = reqText(b.reason, { label: 'Reason', max: 500 });
  const user = await loadTarget(req, res);
  if (!user) return;

  user.isShadowBanned = true;
  user.shadowBannedCountries = countries;
  user.shadowBannedContinents = continents;
  await user.save({ validateBeforeSave: false });

  await logAction(req, 'SHADOW_BAN_USER', user, { reason, countries, continents });
  res.json({ success: true, message: 'Shadow ban applied', data: { _id: user._id, isShadowBanned: true } });
});

exports.removeShadowBanUser = handle('Failed to remove shadow ban', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const user = await loadTarget(req, res);
  if (!user) return;
  if (!user.isShadowBanned) return fail(res, 400, 'User is not shadow banned');

  user.isShadowBanned = false;
  user.shadowBannedCountries = [];
  user.shadowBannedContinents = [];
  await user.save({ validateBeforeSave: false });

  await logAction(req, 'REMOVE_SHADOW_BAN_USER', user);
  res.json({ success: true, message: 'Shadow ban removed', data: { _id: user._id, isShadowBanned: false } });
});

// ═══ END OF FILE: backend/controllers/userController.js ═══