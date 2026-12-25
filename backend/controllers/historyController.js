/**
 * File: backend/controllers/historyController.js
 * Purpose: Watch history and resume playback. Input is validated, and videos
 *   the viewer may no longer see are left out of every list.
 */

'use strict';

const History = require('../models/History');
const Video = require('../models/Video');
const { CREATOR_PUBLIC_FIELDS, evaluateVideoAccess, pickCreator } = require('../utils/videoAccess');

const ID_RE = /^[a-f\d]{24}$/i;
const NEW_VIEW_GAP_MS = 30 * 60 * 1000;
const MAX_SECONDS = 24 * 60 * 60;

const isId = (v) => typeof v === 'string' && ID_RE.test(v);
const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });

/** Whole number from 0 to 10000, otherwise null. Zero is a valid value. */
const partNumber = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 10000 ? n : null;
};

const toInt = (v, fallback, max) => {
  const n = parseInt(v, 10);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
};

const handle = (label, message, extra, work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    console.error(`${label} error:`, err.message);
    fail(res, 500, message, extra);
  }
};

/** Loads the videos for a set of history rows in one query, visible ones only. */
const visibleVideos = async (rows, user) => {
  const ids = rows.map((r) => r.video?._id || r.video).filter(Boolean);
  const videos = await Video.find({ _id: { $in: ids } })
    .select('title thumbnailUrl duration type creator status isDeleted isShadowBanned isPrivate ageRating isPaid releaseOption scheduledReleaseDate')
    .populate('creator', CREATOR_PUBLIC_FIELDS)
    .lean();
  return new Map(
    videos.filter((v) => evaluateVideoAccess(v, user).visible).map((v) => [String(v._id), v])
  );
};

const card = (video) => ({
  videoId: video._id,
  title: video.title,
  thumbnailUrl: video.thumbnailUrl,
  duration: video.duration,
  creator: pickCreator(video.creator),
  type: video.type,
});

const recordWatchProgress = handle('Record progress', 'Failed to record progress', {}, async (req, res) => {
  const body = req.body || {};
  const { videoId } = body;
  if (!isId(videoId)) return fail(res, 400, 'A valid video ID is required');

  const rawProgress = Number(body.progress);
  const rawDuration = Number(body.duration);
  if (!Number.isFinite(rawProgress) || rawProgress < 0) return fail(res, 400, 'Invalid progress');

  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? Math.min(rawDuration, MAX_SECONDS) : 0;
  const progress = Math.min(rawProgress, duration || MAX_SECONDS);
  const percentWatched = duration ? Math.min(100, (progress / duration) * 100) : 0;

  const video = await Video.findById(videoId)
    .select('creator status isDeleted isShadowBanned isPrivate ageRating isPaid releaseOption scheduledReleaseDate')
    .lean();
  if (!video || !evaluateVideoAccess(video, req.user).visible) return fail(res, 404, 'Video not found');

  const key = {
    user: req.user._id,
    video: videoId,
    seasonNumber: partNumber(body.seasonNumber),
    episodeNumber: partNumber(body.episodeNumber),
  };
  const history = (await History.findOne(key)) || new History({ ...key, watchCount: 1 });

  // Progress pings from one sitting are a single view.
  if (!history.isNew && Date.now() - history.lastWatchedAt.getTime() > NEW_VIEW_GAP_MS) {
    history.watchCount += 1;
  }
  Object.assign(history, {
    progress,
    duration,
    percentWatched,
    completed: percentWatched >= 95,
    lastWatchedAt: new Date(),
  });
  await history.save();

  return res.json({
    success: true,
    message: 'Progress recorded',
    history: {
      progress: history.progress,
      percentWatched: history.percentWatched,
      completed: history.completed,
      shouldResume: history.shouldResume(),
    },
  });
});

const getResumePosition = handle(
  'Resume position',
  'Failed to get resume position',
  { resumePosition: 0, shouldResume: false },
  async (req, res) => {
    const { videoId, seasonNumber, episodeNumber } = req.params;
    if (!isId(videoId)) return fail(res, 400, 'Invalid video ID', { resumePosition: 0, shouldResume: false });

    const history = await History.findOne({
      user: req.user._id,
      video: videoId,
      seasonNumber: partNumber(seasonNumber),
      episodeNumber: partNumber(episodeNumber),
    });
    if (!history) {
      return res.json({ success: true, hasHistory: false, resumePosition: 0, shouldResume: false });
    }
    return res.json({
      success: true,
      hasHistory: true,
      resumePosition: history.progress,
      percentWatched: history.percentWatched,
      completed: history.completed,
      shouldResume: history.shouldResume(),
      lastWatchedAt: history.lastWatchedAt,
    });
  }
);

const getContinueWatching = handle(
  'Continue watching',
  'Failed to get continue watching list',
  { continueWatching: [] },
  async (req, res) => {
    const rows = await History.getContinueWatching(req.user._id, toInt(req.query.limit, 10, 30));
    const videos = await visibleVideos(rows, req.user);

    const continueWatching = rows.flatMap((item) => {
      const video = videos.get(String(item.video?._id));
      if (!video) return [];
      return [{
        ...card(video),
        progress: item.progress,
        percentWatched: item.percentWatched,
        resumePosition: item.progress,
        lastWatchedAt: item.lastWatchedAt,
        seasonNumber: item.seasonNumber,
        episodeNumber: item.episodeNumber,
      }];
    });
    return res.json({ success: true, continueWatching });
  }
);

const getWatchHistory = handle(
  'Watch history',
  'Failed to get watch history',
  { watchHistory: [] },
  async (req, res) => {
    const page = toInt(req.query.page, 1, 1000);
    const { history, total, totalPages } = await History.getWatchHistory(
      req.user._id,
      page,
      toInt(req.query.limit, 20, 50)
    );
    const videos = await visibleVideos(history, req.user);

    const watchHistory = history.flatMap((item) => {
      const video = videos.get(String(item.video?._id));
      if (!video) return [];
      return [{
        ...card(video),
        progress: item.progress,
        percentWatched: item.percentWatched,
        completed: item.completed,
        watchedAt: item.lastWatchedAt,
        watchCount: item.watchCount,
      }];
    });
    return res.json({ success: true, watchHistory, total, page, totalPages });
  }
);

const clearWatchHistory = handle('Clear history', 'Failed to clear watch history', {}, async (req, res) => {
  await History.deleteMany({ user: req.user._id });
  return res.json({ success: true, message: 'Watch history cleared' });
});

const deleteHistoryEntry = handle('Delete entry', 'Failed to delete history entry', {}, async (req, res) => {
  if (!isId(req.params.historyId)) return fail(res, 400, 'Invalid ID');
  const result = await History.findOneAndDelete({ _id: req.params.historyId, user: req.user._id });
  if (!result) return fail(res, 404, 'History entry not found');
  return res.json({ success: true, message: 'History entry removed' });
});

module.exports = {
  recordWatchProgress,
  getResumePosition,
  getContinueWatching,
  getWatchHistory,
  clearWatchHistory,
  deleteHistoryEntry,
};

// ═══ END OF FILE: backend/controllers/historyController.js ═══