/**
 * File: backend/controllers/videoController.js
 * Purpose: The creator dashboard (my videos by status, release), admin
 *   moderation (queue, approve, reject, remove, restore, restrict, flag,
 *   shadow-ban, flags), the trash (user soft delete / restore, admin trash
 *   tools) and permanent deletion.
 *
 *   Viewing, interaction and editing of a video live in videoPublicController.js;
 *   uploads live in uploadController.js; payments in paymentController.js.
 *
 * THIS FILE WAS ~3,700 LINES. It now holds only the handlers that are still
 * routed. Removed as dead / replaced: the old upload (no permission checks, held
 * files in memory), feed, detail, watch, episode, like / dislike, rating,
 * progress, edit and the old wallet purchase (it never paid the creator).
 *
 * SECURITY CHANGES
 *   - "My videos" took `?userId=` from the query, so any logged-in user could
 *     list ANOTHER user's pending / rejected / unreleased videos (with file URLs
 *     and e-mails). It now always uses the signed-in user. Only admins may ask
 *     for someone else's. The "manual filtering" fallbacks that loaded every
 *     video of a status into memory are gone.
 *   - Responses to creators are whitelisted (no buyer list, no internal admin
 *     notes, no other users' e-mails).
 *   - release: price validated (0 – 1,000,000), currency validated, strict
 *     booleans; the chosen currency is now stored on the video (the wallet
 *     reads it); flagged / restricted / shadow-banned videos cannot be released.
 *   - Permanent deletion now removes the Cloudinary files and every reference
 *     (services/videoPurge.js). Deleting a live video needs a SUPER ADMIN (the
 *     old error message already said so, but any admin role was accepted);
 *     deleting from the trash needs platform admin or higher. "Delete from
 *     trash" used to delete ANY video by id, in trash or not.
 *   - A creator can no longer restore a video that MODERATORS removed by
 *     calling the "restore from trash" endpoint, nor delete a video that is
 *     under moderation (flagged / restricted / shadow-banned).
 *   - Admin search escapes user input; limits, sort fields, status and reason
 *     fields are validated (a non-string reason used to crash the handler).
 *   - Notifications can no longer turn a successful action into a 500.
 *   - Bulk operations are capped (100) and ids validated.
 */

const Video = require('../models/Video');
const AdminActionLog = require('../models/AdminActionLog');
const NotificationService = require('../services/notificationService');
const { purgeVideo } = require('../services/videoPurge');

// ─────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────

const ADMIN_ROLES = ['superadmin', 'platformadmin', 'supportadmin'];
const TRASH_DELETE_ROLES = ['superadmin', 'platformadmin'];
const OBJECT_ID_RE = /^[a-f\d]{24}$/i;
const isObjectId = (v) => typeof v === 'string' && OBJECT_ID_RE.test(v);
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const clampInt = (value, min, max, fallback) => {
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : Math.min(Math.max(n, min), max);
};

class BadInput extends Error {}
const bad = (message) => new BadInput(message);

const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });

/** Wraps a handler: BadInput → 400, anything else → logged + generic 500. */
const handle = (failureMessage, fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    if (err instanceof BadInput) return fail(res, 400, err.message);
    console.error(`[VideoAdmin] ${failureMessage}:`, err.message);
    return fail(res, 500, failureMessage);
  }
};

const isAdmin = (u) => !!u && ADMIN_ROLES.includes(u.role);
const needAdmin = (req, res) => {
  if (isAdmin(req.user)) return true;
  fail(res, 403, 'Admin access required');
  return false;
};
const needRole = (req, res, roles, message) => {
  if (req.user && roles.includes(req.user.role)) return true;
  fail(res, 403, message);
  return false;
};

/** A required / optional free-text field from the request body. */
const textField = (value, { label, max, required = false }) => {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${label} is required`);
    return '';
  }
  if (typeof value !== 'string') throw bad(`${label} must be text`);
  const s = value.trim();
  if (required && !s) throw bad(`${label} is required`);
  if (s.length > max) throw bad(`${label} must be ${max} characters or fewer`);
  return s;
};

const stringList = (value, { label, maxItems = 50, maxLen = 60 }) => {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw bad(`${label} must be a list`);
  const out = [];
  for (const v of value) {
    if (typeof v !== 'string' || !v.trim() || v.length > maxLen) throw bad(`${label} contains an invalid value`);
    out.push(v.trim());
    if (out.length > maxItems) throw bad(`${label} has too many entries`);
  }
  return out;
};

/** Loads a video by :id; sends 400 / 404 itself and returns null when it cannot. */
const loadVideo = async (req, res) => {
  const id = req.params.id;
  if (!isObjectId(id)) {
    fail(res, 400, 'Invalid video ID format');
    return null;
  }
  const video = await Video.findById(id);
  if (!video) {
    fail(res, 404, 'Video not found');
    return null;
  }
  return video;
};

const logAction = async (req, action, video, details = {}) => {
  try {
    await AdminActionLog.create({
      admin: req.user._id,
      action,
      targetType: 'Video',
      targetId: video._id,
      details: { title: video.title, ...details },
    });
  } catch (err) {
    console.error('Failed to log admin action:', err.message);
  }
};

/** Notifications are a courtesy — their failure must never fail the action. */
const safeNotify = async (fn) => {
  try {
    await fn();
  } catch (err) {
    console.error('[VideoAdmin] notification failed:', err.message);
  }
};

const underModeration = (v) => !!(v.isShadowBanned || v.restricted || v.flagged);

// ─────────────────────────────────────────────
// CREATOR VIEW OF OWN VIDEOS (whitelist)
// ─────────────────────────────────────────────

const RELEASE_STATUS = { pending: 'pending_approval', approved: 'ready_to_release', released: 'released', rejected: 'rejected' };

const ownerVideo = (v) => {
  const seasons = v.seasons || [];
  const episodes = seasons.flatMap((s) => s.episodes || []);
  return {
    _id: v._id,
    title: v.title,
    description: v.description,
    type: v.type,
    genre: v.genre,
    tags: v.tags,
    ageRating: v.ageRating,
    language: v.language,
    thumbnailUrl: v.thumbnailUrl,
    trailerUrl: v.trailerUrl,
    videoUrl: v.videoUrl, // the owner may always see their own file
    duration: v.duration,
    status: v.status,
    moderationStatus: v.status,
    releaseStatus: RELEASE_STATUS[v.status] || v.status,
    approved: !!v.approved,
    rejected: !!v.rejected,
    released: !!v.released,
    rejectionReason: v.rejectionReason,
    rejectionDetails: v.rejectionDetails,
    restrictedReason: v.restricted ? v.restrictedReason : undefined,
    approvedAt: v.approvedAt,
    releasedAt: v.releasedAt,
    publishedAt: v.publishedAt,
    uploadedAt: v.uploadedAt,
    createdAt: v.createdAt,
    isPaid: !!v.isPaid,
    price: v.price,
    currency: v.currency,
    isPrivate: !!v.isPrivate,
    views: v.views || 0,
    likesCount: (v.likes || []).length,
    dislikesCount: (v.dislikes || []).length,
    averageRating: v.averageRating || 0,
    isDeleted: !!v.isDeleted,
    trashExpiresAt: v.trashExpiresAt,
    totalSeasons: v.type === 'series' ? seasons.length : undefined,
    totalEpisodes: v.type === 'series' ? episodes.length : undefined,
    publishedEpisodesCount: v.type === 'series' ? episodes.filter((e) => e.published).length : undefined,
    seasons:
      v.type === 'series'
        ? seasons.map((s) => ({
            _id: s._id,
            seasonNumber: s.seasonNumber,
            title: s.title,
            description: s.description,
            trailerUrl: s.trailerUrl,
            isPublished: !!s.isPublished,
            episodes: (s.episodes || []).map((e) => ({
              _id: e._id,
              episodeNumber: e.episodeNumber,
              title: e.title,
              description: e.description,
              thumbnailUrl: e.thumbnailUrl,
              videoUrl: e.videoUrl,
              duration: e.duration,
              price: e.price,
              published: !!e.published,
              views: e.views || 0,
            })),
          }))
        : undefined,
  };
};

const OWN_FIELDS_EXCLUDED = '-purchases -comments -reports -ratings';

/** Whose videos to show: always the caller's own. Admins may name another user. */
const subjectUserId = (req) => {
  if (isAdmin(req.user) && isObjectId(req.query.userId)) return req.query.userId;
  return req.user._id;
};

const OWN_STATUSES = ['pending', 'approved', 'released', 'rejected'];

exports.getVideosByStatus = handle('Failed to fetch videos', async (req, res) => {
  const { status } = req.params;
  if (!OWN_STATUSES.includes(status)) return fail(res, 400, 'Invalid status');

  const videos = await Video.find({ creator: subjectUserId(req), status, isDeleted: false })
    .select(OWN_FIELDS_EXCLUDED)
    .sort({ uploadedAt: -1 })
    .limit(200)
    .lean();

  res.json({ success: true, status, count: videos.length, videos: videos.map(ownerVideo) });
});

exports.getApprovedForRelease = handle('Failed to fetch approved videos', async (req, res) => {
  const videos = await Video.find({ creator: subjectUserId(req), status: 'approved', approved: true, isDeleted: false })
    .select(OWN_FIELDS_EXCLUDED)
    .sort({ approvedAt: -1 })
    .limit(200)
    .lean();

  res.json({ success: true, count: videos.length, videos: videos.map(ownerVideo) });
});

// ─────────────────────────────────────────────
// RELEASE (creator publishes an approved video and sets the price)
// ─────────────────────────────────────────────

const parsePrice = (value) => {
  if (value === undefined || value === null || value === '') return 0;
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 1000000) throw bad('Price must be a number between 0 and 1,000,000');
  return Math.round(n * 100) / 100;
};

const parseCurrency = (value, fallback) => {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value !== 'string' || !/^[A-Za-z]{3}$/.test(value)) throw bad('Currency must be a 3-letter code');
  return value.toUpperCase();
};

exports.releaseVideo = handle('Failed to release video', async (req, res) => {
  const video = await loadVideo(req, res);
  if (!video) return;

  if (String(video.creator) !== String(req.user._id)) return fail(res, 403, 'You can only release your own videos');
  if (video.isDeleted) return fail(res, 400, 'This video is in the trash');
  if (underModeration(video)) return fail(res, 403, 'This video is under review and cannot be released right now');
  if (video.status === 'released') return fail(res, 400, 'Video is already released');
  if (!video.approved || video.status !== 'approved') return fail(res, 400, 'Video must be approved by an admin before release');

  const price = parsePrice((req.body || {}).price);
  const currency = parseCurrency((req.body || {}).currency, video.currency || 'USD');

  video.isPaid = price > 0;
  video.price = price;
  video.currency = currency;
  video.releaseCurrency = currency;
  video.status = 'released';
  video.released = true;
  video.releasedAt = new Date();
  video.releasedBy = req.user._id;
  video.publishedAt = new Date();
  await video.save();

  res.json({
    success: true,
    message: price > 0 ? `Video released as a paid video at ${price} ${currency}` : 'Video released for free',
    video: ownerVideo(video.toObject()),
  });
});

exports.releaseSeriesEpisode = handle('Failed to release episode', async (req, res) => {
  const video = await loadVideo(req, res);
  if (!video) return;

  if (String(video.creator) !== String(req.user._id)) return fail(res, 403, 'You can only release your own videos');
  if (video.type !== 'series') return fail(res, 400, 'Only series support episode release');
  if (video.isDeleted) return fail(res, 400, 'This video is in the trash');
  if (underModeration(video)) return fail(res, 403, 'This video is under review and cannot be released right now');
  if (!video.approved || !['approved', 'released'].includes(video.status)) {
    return fail(res, 400, 'Series must be approved by an admin before releasing episodes');
  }

  const b = req.body || {};
  const seasonNumber = Number(b.seasonNumber);
  const episodeNumber = Number(b.episodeNumber);
  if (!Number.isInteger(seasonNumber) || !Number.isInteger(episodeNumber)) throw bad('seasonNumber and episodeNumber are required');
  const price = parsePrice(b.price);

  const season = video.seasons.find((s) => s.seasonNumber === seasonNumber);
  if (!season) return fail(res, 404, 'Season not found');
  const episode = season.episodes.find((e) => e.episodeNumber === episodeNumber);
  if (!episode) return fail(res, 404, 'Episode not found');
  if (episode.published) return fail(res, 400, 'Episode is already released');

  episode.price = price;
  episode.published = true;
  episode.publishedAt = new Date();

  if (!season.isPublished) {
    season.isPublished = true;
    season.publishedAt = new Date();
  }

  if (video.status === 'approved') {
    video.status = 'released';
    video.released = true;
    video.releasedAt = new Date();
    video.releasedBy = req.user._id;
    video.publishedAt = new Date();
  }
  await video.save();

  res.json({
    success: true,
    message: `Episode ${episodeNumber} released${price > 0 ? ` at ${price}` : ' for free'}`,
    episode: { seasonNumber, episodeNumber, title: episode.title, price: episode.price, published: true },
  });
});

// ─────────────────────────────────────────────
// ADMIN: QUEUE, LIST, STATS
// ─────────────────────────────────────────────

const MODERATION_STATUSES = ['all', 'pending', 'approved', 'released', 'rejected', 'removed', 'restricted', 'flagged', 'shadowBanned'];

const adminVideoRow = (v) => ({
  _id: v._id,
  title: v.title,
  description: v.description,
  thumbnailUrl: v.thumbnailUrl,
  videoUrl: v.videoUrl, // moderators must be able to review the file
  trailerUrl: v.trailerUrl,
  type: v.type,
  ageRating: v.ageRating,
  genre: v.genre || [],
  tags: v.tags || [],
  language: v.language,
  creator: v.creator,
  uploadedBy: v.creator,
  uploadedAt: v.uploadedAt,
  createdAt: v.createdAt,
  status: v.status,
  moderationStatus: v.status,
  releaseStatus: RELEASE_STATUS[v.status] || v.status,
  approved: !!v.approved,
  rejected: !!v.rejected,
  released: !!v.released,
  restricted: !!v.restricted,
  flagged: !!v.flagged,
  isShadowBanned: !!v.isShadowBanned,
  isDeleted: !!v.isDeleted,
  rejectionReason: v.rejectionReason,
  rejectionDetails: v.rejectionDetails,
  restrictedReason: v.restrictedReason,
  flaggedReason: v.flaggedReason,
  shadowBanReason: v.shadowBanReason,
  approvedBy: v.approvedBy,
  approvedAt: v.approvedAt,
  releasedBy: v.releasedBy,
  releasedAt: v.releasedAt,
  views: v.views || 0,
  likesCount: (v.likes || []).length,
  isPaid: !!v.isPaid,
  price: v.price,
  currency: v.currency,
  contentFlags: v.contentFlags,
  totalSeasons: v.type === 'series' ? (v.seasons || []).length : 0,
  totalEpisodes: v.type === 'series' ? (v.seasons || []).reduce((n, s) => n + (s.episodes || []).length, 0) : 0,
  seasons:
    v.type === 'series'
      ? (v.seasons || []).map((s) => ({
          title: s.title,
          seasonNumber: s.seasonNumber,
          description: s.description,
          trailerUrl: s.trailerUrl,
          isPublished: !!s.isPublished,
          episodes: (s.episodes || []).map((e) => ({
            title: e.title,
            episodeNumber: e.episodeNumber,
            description: e.description,
            videoUrl: e.videoUrl,
            thumbnailUrl: e.thumbnailUrl,
            trailerUrl: e.trailerUrl,
            duration: e.duration,
            published: !!e.published,
          })),
        }))
      : undefined,
});

const ADMIN_CREATOR_FIELDS = 'firstName lastName username email avatar isVerified';
const ADMIN_ACTOR_FIELDS = 'firstName lastName username';

exports.getPendingVideosForAdmin = handle('Failed to fetch pending videos', async (req, res) => {
  if (!needAdmin(req, res)) return;

  const videos = await Video.find({ status: 'pending', isDeleted: false })
    .select('-purchases -comments -reports -ratings')
    .populate('creator', ADMIN_CREATOR_FIELDS)
    .sort({ uploadedAt: -1 })
    .limit(500)
    .lean();

  res.json({ success: true, count: videos.length, videos: videos.map(adminVideoRow) });
});

exports.getVideosForAdminModeration = handle('Failed to fetch videos', async (req, res) => {
  if (!needAdmin(req, res)) return;

  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const type = typeof req.query.type === 'string' ? req.query.type : 'all';
  if (!MODERATION_STATUSES.includes(status)) return fail(res, 400, 'Invalid status filter');
  if (!['all', 'movie', 'series'].includes(type)) return fail(res, 400, 'Invalid type filter');

  const page = clampInt(req.query.page, 1, 100000, 1);
  const limit = clampInt(req.query.limit, 1, 100, 20);

  const query = {};
  if (status === 'removed') query.isDeleted = true;
  else query.isDeleted = false;
  if (status !== 'all' && status !== 'removed') query.status = status;
  if (type !== 'all') query.type = type;

  if (typeof req.query.search === 'string' && req.query.search.trim()) {
    const rx = new RegExp(escapeRegex(req.query.search.trim().slice(0, 100)), 'i');
    query.$or = [{ title: rx }, { description: rx }, { tags: rx }];
  }

  const direction = req.query.sortOrder === 'asc' ? 1 : -1;
  const sortKey = ['title', 'views', 'createdAt'].includes(req.query.sortBy) ? req.query.sortBy : 'uploadedAt';

  const [videos, total] = await Promise.all([
    Video.find(query)
      .select('-purchases -comments -reports -ratings')
      .populate('creator', ADMIN_CREATOR_FIELDS)
      .populate('approvedBy', ADMIN_ACTOR_FIELDS)
      .populate('releasedBy', ADMIN_ACTOR_FIELDS)
      .sort({ [sortKey]: direction, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Video.countDocuments(query),
  ]);

  res.json({
    success: true,
    videos: videos.map(adminVideoRow),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit), hasMore: page * limit < total },
  });
});

exports.getVideoModerationStats = handle('Failed to fetch moderation stats', async (req, res) => {
  if (!needAdmin(req, res)) return;

  const live = { isDeleted: false };
  const startOfToday = new Date(new Date().setHours(0, 0, 0, 0));
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

  const [pending, approved, released, rejected, total, movies, series, today, last7Days] = await Promise.all([
    Video.countDocuments({ ...live, status: 'pending' }),
    Video.countDocuments({ ...live, status: 'approved' }),
    Video.countDocuments({ ...live, status: 'released' }),
    Video.countDocuments({ ...live, status: 'rejected' }),
    Video.countDocuments(live),
    Video.countDocuments({ ...live, type: 'movie' }),
    Video.countDocuments({ ...live, type: 'series' }),
    Video.countDocuments({ ...live, uploadedAt: { $gte: startOfToday } }),
    Video.countDocuments({ ...live, uploadedAt: { $gte: sevenDaysAgo } }),
  ]);

  res.json({
    success: true,
    stats: {
      byStatus: { pending, approved, released, rejected, total },
      byType: { movies, series },
      activity: { today, last7Days },
    },
  });
});

// ─────────────────────────────────────────────
// ADMIN: APPROVE / REJECT / REMOVE / RESTORE
// ─────────────────────────────────────────────

const brief = (v) => ({ _id: v._id, title: v.title, status: v.status });

exports.adminApproveVideo = handle('Failed to approve video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;

  if (video.isDeleted) return fail(res, 400, 'Video is in the trash');
  if (video.status === 'approved') return fail(res, 400, 'Video already approved');
  if (video.status === 'released') return fail(res, 400, 'Video already released');
  if (underModeration(video)) return fail(res, 400, 'Lift the restriction / flag / shadow-ban before approving this video');

  video.approved = true;
  video.status = 'approved';
  video.rejected = false;
  video.rejectionReason = '';
  video.rejectionDetails = '';
  video.approvedBy = req.user._id;
  video.approvedAt = new Date();
  await video.save();

  await logAction(req, 'APPROVE_VIDEO', video);
  await safeNotify(() => NotificationService.notifyVideoApproved(video.creator, video.title, video._id, req.user._id));

  res.json({ success: true, message: 'Video approved successfully', video: brief(video) });
});

exports.adminRejectVideo = handle('Failed to reject video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const body = req.body || {};
  const reason = textField(body.rejectionReason, { label: 'Rejection reason', max: 500, required: true });
  const details = textField(body.rejectionDetails, { label: 'Rejection details', max: 2000 });

  const video = await loadVideo(req, res);
  if (!video) return;

  if (video.isDeleted) return fail(res, 400, 'Video is in the trash');
  if (video.status === 'released') return fail(res, 400, 'Cannot reject a released video');

  video.approved = false;
  video.status = 'rejected';
  video.rejected = true;
  video.rejectionReason = reason;
  video.rejectionDetails = details;
  video.approvedBy = null;
  video.approvedAt = null;
  await video.save();

  await logAction(req, 'REJECT_VIDEO', video, { reason });
  await safeNotify(() => NotificationService.notifyVideoRejected(video.creator, video.title, video._id, reason));

  res.json({
    success: true,
    message: 'Video rejected successfully',
    video: { ...brief(video), rejectionReason: video.rejectionReason },
  });
});

exports.adminRemoveVideo = handle('Failed to remove video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = textField((req.body || {}).reason, { label: 'Reason', max: 500 }) || 'Removed by admin';

  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.isDeleted) return fail(res, 400, 'Video already removed');

  video.previousStatus = video.status;
  video.isDeleted = true;
  video.status = 'removed';
  video.removedAt = new Date();
  video.removedBy = req.user._id;
  await video.save();

  await logAction(req, 'REMOVE_VIDEO', video, { reason });
  await safeNotify(() => NotificationService.notifyVideoRemoved(video.creator, video.title, video._id, reason));

  res.json({ success: true, message: 'Video removed successfully', video: { ...brief(video), isDeleted: video.isDeleted } });
});

exports.adminRestoreVideo = handle('Failed to restore video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  if (!video.isDeleted) return fail(res, 400, 'Video is not removed');

  video.isDeleted = false;
  video.status = 'pending'; // restored content is reviewed again
  video.removedAt = null;
  video.removedBy = null;
  await video.save();

  await logAction(req, 'RESTORE_VIDEO', video);
  await safeNotify(() => NotificationService.notifyVideoRestored(video.creator, video.title, video._id));

  res.json({ success: true, message: 'Video restored successfully', video: { ...brief(video), isDeleted: video.isDeleted } });
});

// Deleting a LIVE video outright (not via the trash) is the most destructive action: super admins only.
exports.adminPermanentDeleteVideo = handle('Failed to delete video', async (req, res) => {
  if (!needRole(req, res, ['superadmin'], 'Super admin access required')) return;
  const video = await loadVideo(req, res);
  if (!video) return;

  const result = await purgeVideo(video);
  await logAction(req, 'PERMANENT_DELETE_VIDEO', video, { filesDeleted: result.assetsDeleted, filesFailed: result.assetsFailed.length });

  res.json({
    success: true,
    message: 'Video permanently deleted',
    files: { deleted: result.assetsDeleted, failed: result.assetsFailed.length },
  });
});

// ─────────────────────────────────────────────
// ADMIN: RESTRICT / FLAG / SHADOW-BAN (+ lifting them)
// ─────────────────────────────────────────────

exports.adminRestrictVideo = handle('Failed to restrict video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = textField((req.body || {}).reason, { label: 'Restriction reason', max: 500, required: true });
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status === 'restricted') return fail(res, 400, 'Video is already restricted');

  video.status = 'restricted';
  video.restricted = true;
  video.restrictedReason = reason;
  video.restrictedAt = new Date();
  video.restrictedBy = req.user._id;
  await video.save();

  await logAction(req, 'RESTRICT_VIDEO', video, { reason });
  await safeNotify(() => NotificationService.notifyVideoRestricted(video.creator, video.title, video._id, reason));

  res.json({ success: true, message: 'Video restricted successfully', video: brief(video) });
});

exports.adminRemoveRestriction = handle('Failed to remove restriction', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status !== 'restricted') return fail(res, 400, 'Video is not restricted');

  video.status = 'pending';
  video.restricted = false;
  video.restrictedReason = null;
  video.restrictedAt = null;
  video.restrictedBy = null;
  await video.save();

  await logAction(req, 'REMOVE_RESTRICTION', video);
  await safeNotify(() => NotificationService.notifyVideoRestrictionRemoved(video.creator, video.title, video._id));

  res.json({ success: true, message: 'Restriction removed; the video is back in the review queue', video: brief(video) });
});

exports.adminFlagVideo = handle('Failed to flag video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = textField((req.body || {}).reason, { label: 'Flag reason', max: 500, required: true });
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status === 'flagged') return fail(res, 400, 'Video is already flagged');

  video.status = 'flagged';
  video.flagged = true;
  video.flaggedReason = reason;
  video.flaggedAt = new Date();
  video.flaggedBy = req.user._id;
  await video.save();

  await logAction(req, 'FLAG_VIDEO', video, { reason });
  res.json({ success: true, message: 'Video flagged successfully', video: brief(video) });
});

exports.adminRemoveFlag = handle('Failed to remove flag', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status !== 'flagged') return fail(res, 400, 'Video is not flagged');

  video.status = 'pending';
  video.flagged = false;
  video.flaggedReason = null;
  video.flaggedAt = null;
  video.flaggedBy = null;
  await video.save();

  await logAction(req, 'REMOVE_FLAG', video);
  res.json({ success: true, message: 'Flag removed; the video is back in the review queue', video: brief(video) });
});

const applyShadowBan = async (req, res, reason, countries, continents) => {
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status === 'shadowBanned') return fail(res, 400, 'Video is already shadow banned');

  video.status = 'shadowBanned';
  video.isShadowBanned = true;
  video.shadowBanReason = reason;
  video.shadowBannedAt = new Date();
  video.shadowBannedBy = req.user._id;
  video.blockedCountries = countries;
  video.blockedContinents = continents;
  await video.save();

  await logAction(req, 'SHADOW_BAN_VIDEO', video, { reason, countries, continents });
  res.json({ success: true, message: 'Video shadow banned successfully', video: brief(video) });
};

exports.adminShadowBanVideo = handle('Failed to shadow ban video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const b = req.body || {};
  const reason = textField(b.reason, { label: 'Shadow ban reason', max: 500, required: true });
  const countries = stringList(b.countries, { label: 'countries' });
  const continents = stringList(b.continents, { label: 'continents' });
  await applyShadowBan(req, res, reason, countries, continents);
});

exports.adminRemoveShadowBan = handle('Failed to remove shadow ban', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  if (video.status !== 'shadowBanned' && !video.isShadowBanned) return fail(res, 400, 'Video is not shadow banned');

  video.status = 'pending';
  video.isShadowBanned = false;
  video.shadowBanReason = null;
  video.shadowBannedAt = null;
  video.shadowBannedBy = null;
  video.blockedCountries = [];
  video.blockedContinents = [];
  await video.save();

  await logAction(req, 'REMOVE_SHADOW_BAN', video);
  res.json({ success: true, message: 'Shadow ban removed; the video is back in the review queue', video: brief(video) });
});

// ─────────────────────────────────────────────
// ADMIN: LEGACY ENDPOINTS (kept for the current admin UI; thin and validated)
// ─────────────────────────────────────────────

const AGE_RATINGS = ['G', 'PG', '13+', '16+', '18+', 'PG-13'];

exports.adminUpdateVideoFlags = handle('Failed to update video flags', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const b = req.body || {};
  const video = await loadVideo(req, res);
  if (!video) return;

  if (b.ageRating !== undefined) {
    if (!AGE_RATINGS.includes(b.ageRating)) throw bad('Invalid age rating');
    video.ageRating = b.ageRating;
  }
  if (b.contentFlags !== undefined) {
    const f = b.contentFlags;
    if (!f || typeof f !== 'object' || Array.isArray(f)) throw bad('contentFlags must be an object');
    const current = video.contentFlags ? video.contentFlags.toObject?.() ?? video.contentFlags : {};
    video.contentFlags = {
      violence: f.violence !== undefined ? f.violence === true || f.violence === 'true' : !!current.violence,
      sex: f.sex !== undefined ? f.sex === true || f.sex === 'true' : !!current.sex,
      language: f.language !== undefined ? f.language === true || f.language === 'true' : !!current.language,
      graphic: f.graphic !== undefined ? f.graphic === true || f.graphic === 'true' : !!current.graphic,
    };
  }
  if (b.genre !== undefined) video.genre = stringList(b.genre, { label: 'genre', maxItems: 10, maxLen: 30 });
  await video.save();

  await logAction(req, 'UPDATE_VIDEO_FLAGS', video, { ageRating: video.ageRating });
  res.json({
    success: true,
    message: 'Video flags updated',
    video: { _id: video._id, title: video.title, ageRating: video.ageRating, contentFlags: video.contentFlags, genre: video.genre },
  });
});

// Legacy "set status" — only the two decisions it was ever meant for.
exports.updateVideoStatus = handle('Failed to update video status', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const status = (req.body || {}).status;
  if (status === 'approved') return exports.adminApproveVideo(req, res);
  if (status === 'rejected') {
    req.body = { rejectionReason: (req.body || {}).rejectionReason || (req.body || {}).reason, rejectionDetails: (req.body || {}).rejectionDetails };
    return exports.adminRejectVideo(req, res);
  }
  return fail(res, 400, 'status must be "approved" or "rejected"');
});

exports.shadowBanVideo = handle('Failed to shadow ban video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const reason = textField((req.body || {}).reason, { label: 'Shadow ban reason', max: 500 }) || 'Shadow banned by admin';
  await applyShadowBan(req, res, reason, [], []);
});

exports.deleteVideo = (req, res) => exports.adminRemoveVideo(req, res);

// ─────────────────────────────────────────────
// USER: SOFT DELETE / RESTORE (trash)
// ─────────────────────────────────────────────

exports.userSoftDeleteVideo = handle('Failed to delete video', async (req, res) => {
  const video = await loadVideo(req, res);
  if (!video) return;

  if (String(video.creator) !== String(req.user._id)) return fail(res, 403, 'You can only delete your own videos');
  if (video.isDeleted) return fail(res, 400, 'Video already in trash');
  if (underModeration(video)) return fail(res, 403, 'This video is under review by moderators and cannot be deleted right now');

  const check = video.canDelete();
  if (!check.canDelete) return fail(res, 400, check.message);

  await video.moveToTrash();

  await safeNotify(() =>
    NotificationService.createNotification({
      userId: video.creator,
      type: 'video_deleted',
      title: 'Video moved to trash',
      message: `Your video "${video.title}" has been moved to trash. It will be automatically deleted in 30 days. You can restore it before then.`,
      data: { videoId: video._id, videoTitle: video.title, expiresAt: video.trashExpiresAt },
    })
  );

  res.json({
    success: true,
    message: 'Video moved to trash. You can restore it within 30 days.',
    video: {
      _id: video._id,
      title: video.title,
      status: video.status,
      isDeleted: video.isDeleted,
      removedAt: video.removedAt,
      trashExpiresAt: video.trashExpiresAt,
    },
  });
});

exports.userRestoreVideo = handle('Failed to restore video', async (req, res) => {
  const video = await loadVideo(req, res);
  if (!video) return;

  if (String(video.creator) !== String(req.user._id)) return fail(res, 403, 'You can only restore your own videos');
  if (!video.isDeleted) return fail(res, 400, 'Video is not in trash');

  // A video that MODERATORS removed is not "in the creator's trash".
  if (video.removedBy && String(video.removedBy) !== String(req.user._id)) {
    return fail(res, 403, 'This video was removed by moderators and can only be restored by an administrator');
  }

  if (video.isExpiredInTrash()) {
    await purgeVideo(video);
    return fail(res, 400, 'This video has expired in trash and has been permanently deleted.');
  }

  const restoreResult = await video.restoreFromTrash(req.user._id);
  if (!restoreResult.success) {
    await purgeVideo(video);
    return fail(res, 400, `${restoreResult.message} The video has been permanently deleted.`);
  }

  await safeNotify(() =>
    NotificationService.createNotification({
      userId: video.creator,
      type: 'video_restored',
      title: 'Video restored from trash',
      message: `Your video "${video.title}" has been restored. You have ${restoreResult.restoresRemaining} restores remaining for this video.`,
      data: { videoId: video._id, videoTitle: video.title, restoresRemaining: restoreResult.restoresRemaining },
    })
  );

  res.json({
    success: true,
    message: restoreResult.message,
    video: {
      _id: video._id,
      title: video.title,
      status: video.status,
      isDeleted: video.isDeleted,
      restoresRemaining: restoreResult.restoresRemaining,
      cooldownUntil: video.cooldownUntil,
    },
  });
});

// ─────────────────────────────────────────────
// ADMIN: TRASH TOOLS
// ─────────────────────────────────────────────

exports.getTrashedVideos = handle('Failed to fetch trashed videos', async (req, res) => {
  if (!needAdmin(req, res)) return;

  // The model builds a regex from `search`; hand it only sanitised values.
  const q = req.query || {};
  const filters = {
    page: clampInt(q.page, 1, 100000, 1),
    limit: clampInt(q.limit, 1, 100, 20),
  };
  if (typeof q.search === 'string' && q.search.trim()) filters.search = escapeRegex(q.search.trim().slice(0, 100));
  if (isObjectId(q.creator)) filters.creator = q.creator;
  if (['removedAt', 'trashExpiresAt', 'title', 'views'].includes(q.sortBy)) filters.sortBy = q.sortBy;
  if (q.sortOrder === 'asc' || q.sortOrder === 'desc') filters.sortOrder = q.sortOrder;

  const result = await Video.getTrashedVideos(filters);
  res.json({
    success: true,
    videos: result.videos,
    pagination: { total: result.total, page: result.page, limit: result.limit, totalPages: result.totalPages },
  });
});

exports.getTrashStats = handle('Failed to fetch trash stats', async (req, res) => {
  if (!needAdmin(req, res)) return;
  res.json({ success: true, stats: await Video.getTrashStats() });
});

const restoreOneFromTrash = async (video) => {
  video.status = video.previousStatus || 'pending';
  video.isDeleted = false;
  video.removed = false;
  video.removedAt = null;
  video.removedBy = null;
  video.trashExpiresAt = null;
  video.permanentDeleteScheduledAt = null;
  video.cooldownUntil = null;
  await video.save();
};

exports.adminRestoreTrashedVideo = handle('Failed to restore video', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  if (!video.isDeleted) return fail(res, 400, 'Video is not in trash');

  await restoreOneFromTrash(video);
  await logAction(req, 'ADMIN_RESTORE_TRASHED_VIDEO', video);
  await safeNotify(() =>
    NotificationService.createNotification({
      userId: video.creator,
      type: 'video_restored',
      title: 'Video restored',
      message: `Your video "${video.title}" has been restored from trash by an administrator.`,
      data: { videoId: video._id, videoTitle: video.title },
    })
  );

  res.json({ success: true, message: 'Video restored successfully', video: { ...brief(video), isDeleted: video.isDeleted } });
});

exports.adminPermanentDeleteTrashedVideo = handle('Failed to delete video', async (req, res) => {
  if (!needRole(req, res, TRASH_DELETE_ROLES, 'Platform admin access required to permanently delete videos')) return;
  const video = await loadVideo(req, res);
  if (!video) return;
  // This used to delete ANY video by id — it must be in the trash.
  if (!video.isDeleted) return fail(res, 400, 'Only videos in the trash can be permanently deleted here');

  const result = await purgeVideo(video);
  await logAction(req, 'ADMIN_PERMANENT_DELETE_TRASHED_VIDEO', video, { filesDeleted: result.assetsDeleted });
  res.json({ success: true, message: 'Video permanently deleted', files: { deleted: result.assetsDeleted, failed: result.assetsFailed.length } });
});

const bulkIds = (body) => {
  const ids = (body || {}).videoIds;
  if (!Array.isArray(ids) || ids.length === 0) throw bad('videoIds must be a non-empty list');
  if (ids.length > 100) throw bad('You can process at most 100 videos at a time');
  if (!ids.every(isObjectId)) throw bad('videoIds contains an invalid id');
  return [...new Set(ids)];
};

exports.adminBulkRestoreTrashedVideos = handle('Failed to restore videos', async (req, res) => {
  if (!needAdmin(req, res)) return;
  const ids = bulkIds(req.body);

  const restored = [];
  const failed = [];
  for (const id of ids) {
    try {
      const video = await Video.findById(id);
      if (!video || !video.isDeleted) {
        failed.push({ id, reason: 'Not found or not in trash' });
        continue;
      }
      await restoreOneFromTrash(video);
      restored.push(id);
      await logAction(req, 'ADMIN_RESTORE_TRASHED_VIDEO', video, { bulk: true });
    } catch (err) {
      failed.push({ id, reason: 'Could not restore' });
    }
  }

  res.json({ success: true, message: `Restored ${restored.length} of ${ids.length} videos`, restored, failed });
});

exports.adminBulkDeleteTrashedVideos = handle('Failed to delete videos', async (req, res) => {
  if (!needRole(req, res, TRASH_DELETE_ROLES, 'Platform admin access required to permanently delete videos')) return;
  const ids = bulkIds(req.body);

  const deleted = [];
  const failed = [];
  for (const id of ids) {
    try {
      const video = await Video.findById(id);
      if (!video || !video.isDeleted) {
        failed.push({ id, reason: 'Not found or not in trash' });
        continue;
      }
      await purgeVideo(video);
      deleted.push(id);
      await logAction(req, 'ADMIN_PERMANENT_DELETE_TRASHED_VIDEO', video, { bulk: true });
    } catch (err) {
      failed.push({ id, reason: 'Could not delete' });
    }
  }

  res.json({ success: true, message: `Permanently deleted ${deleted.length} of ${ids.length} videos`, deleted, failed });
});

// ═══ END OF FILE: backend/controllers/videoController.js ═══