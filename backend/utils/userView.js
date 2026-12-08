/**
 * File: backend/utils/userView.js
 * Purpose: Whitelist serialisers for user accounts — what a stranger, the owner
 *   and an administrator may each see — plus the admin-hierarchy rule.
 *
 * WHY: the public profile endpoint (no login needed) and `GET /users/:id` (any
 * logged-in user) returned the raw user document minus only the password. To
 * anyone on the internet that included: e-mail address, phone number, date of
 * birth, wallet balance, payout method, the links to uploaded ID documents,
 * the password-reset token hash, role, ban details and more.
 * Nothing leaves through these functions unless it is listed here.
 */

'use strict';

const ADMIN_ROLES = ['supportadmin', 'platformadmin', 'superadmin'];
const RANK = { user: 0, supportadmin: 1, platformadmin: 2, superadmin: 3 };

const isAdminRole = (role) => ADMIN_ROLES.includes(role);
const rankOf = (u) => RANK[(u && u.role) || 'user'] ?? 0;
const sameId = (a, b) => !!a && !!b && String(a) === String(b);

/** An admin may only act on someone of STRICTLY lower rank, and never on themselves. */
const canModerate = (actor, target) =>
  isAdminRole(actor && actor.role) && !sameId(actor._id, target._id) && rankOf(actor) > rankOf(target);

const fullName = (u) => u.fullName || [u.firstName, u.middleName, u.lastName].filter(Boolean).join(' ') || u.username || '';

const arrLen = (a) => (Array.isArray(a) ? a.length : 0);
const count = (u, key, arrayKey) => (typeof u[key] === 'number' ? u[key] : arrLen(u[arrayKey]));

/** Name + picture only — safe for lists, search results and restricted profiles. */
const serializeUserCard = (u) => ({
  _id: u._id,
  id: u._id,
  username: u.username,
  firstName: u.firstName,
  lastName: u.lastName,
  name: fullName(u),
  avatar: u.avatar,
  isVerified: !!u.isVerified,
  isCreator: !!u.isCreator,
  bio: u.bio,
  followerCount: count(u, 'followerCount', 'followers'),
});

/**
 * What a stranger sees on a profile page.
 * @param {object} u    lean user
 * @param {object} ctx  { isFollowing?: boolean }
 */
const serializePublicProfile = (u, ctx = {}) => {
  const privacy = u.privacySettings || {};
  const out = {
    ...serializeUserCard(u),
    middleName: u.middleName,
    location: u.location,
    website: u.website,
    coverImage: u.coverImage,
    createdAt: u.createdAt,
    followingCount: count(u, 'followingCount', 'following'),
    twinCount: count(u, 'twinCount', 'twins'),
    isAdmin: isAdminRole(u.role), // a badge, never the exact role
    allowMessages: privacy.allowMessages !== false,
    allowComments: privacy.allowComments !== false,
    isFollowing: !!ctx.isFollowing,
  };
  if (privacy.showEmail === true) out.email = u.email;
  return out;
};

/** The owner's own full profile. Never includes password, tokens or document links. */
const serializeSelf = (u) => ({
  ...serializeUserCard(u),
  middleName: u.middleName,
  email: u.email,
  role: u.role,
  gender: u.gender || '',
  coverImage: u.coverImage,
  location: u.location,
  website: u.website,
  phoneNumber: u.phoneNumber,
  dateOfBirth: u.dateOfBirth,
  createdAt: u.createdAt,
  status: u.isBanned ? 'banned' : u.isDeactivated ? 'deactivated' : 'active',
  restrictions: u.restrictions || { upload: false, goLive: false, comment: false },
  canGoLive: !!u.canGoLive,
  followingCount: count(u, 'followingCount', 'following'),
  twinCount: count(u, 'twinCount', 'twins'),
  balance: u.balance || 0,
  lifetimeEarnings: u.lifetimeEarnings || 0,
  payoutMethod: u.payoutMethod || null,
  notificationPreferences: u.notificationPreferences || {},
  privacySettings: u.privacySettings || {},
  theme: u.theme || 'system',
  preferredLanguage: u.preferredLanguage || 'en',
  verification: {
    documents: (u.verificationDocuments || []).map((d) => ({ _id: d._id, type: d.type, status: d.status, uploadedAt: d.uploadedAt })),
  },
  loginHistory: (u.loginHistory || []).slice(-20).map((h) => ({ ip: h.ip, userAgent: h.userAgent, timestamp: h.timestamp })),
});

/** What an administrator sees in the user table (no money, no credentials, no document links). */
const serializeAdminUser = (u) => ({
  ...serializeUserCard(u),
  email: u.email,
  phoneNumber: u.phoneNumber,
  role: u.role,
  createdAt: u.createdAt,
  lastActive: u.lastActive,
  lastLogin: u.lastLogin,
  online: !!u.online,
  status: u.isBanned ? 'banned' : u.isDeactivated ? 'deactivated' : 'active',
  isBanned: !!u.isBanned,
  banReason: u.banReason,
  bannedAt: u.bannedAt,
  isDeactivated: !!u.isDeactivated,
  adminDeactivated: !!u.adminDeactivated,
  isShadowBanned: !!u.isShadowBanned,
  shadowBannedCountries: u.shadowBannedCountries,
  shadowBannedContinents: u.shadowBannedContinents,
  canGoLive: !!u.canGoLive,
  liveStrikeCount: arrLen(u.liveStrikes),
  restrictions: u.restrictions || { upload: false, goLive: false, comment: false },
  verification: {
    documents: (u.verificationDocuments || []).map((d) => ({ _id: d._id, type: d.type, status: d.status, uploadedAt: d.uploadedAt })),
  },
  followingCount: count(u, 'followingCount', 'following'),
});

module.exports = {
  ADMIN_ROLES,
  isAdminRole,
  rankOf,
  canModerate,
  sameId,
  fullName,
  serializeUserCard,
  serializePublicProfile,
  serializeSelf,
  serializeAdminUser,
};

// ═══ END OF FILE: backend/utils/userView.js ═══