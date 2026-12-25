/**
 * File: backend/controllers/playlistController.js
 * Purpose: User playlists ("Save to Playlist").
 *
 * SECURITY: video records are never returned raw. Lists contain whitelisted
 *   card fields only (no video file links, buyers or moderation data).
 */

'use strict';

const Playlist = require('../models/Playlist');
const Video = require('../models/Video');
const {
  CREATOR_PUBLIC_FIELDS,
  evaluateVideoAccess,
  serializeVideo,
  sameId,
} = require('../utils/videoAccess');

const MAX_PLAYLISTS = 100;
const MAX_VIDEOS = 500;
const ID_RE = /^[a-f\d]{24}$/i;

const isId = (v) => typeof v === 'string' && ID_RE.test(v);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const fail = (res, status, message, extra = {}) => res.status(status).json({ success: false, message, ...extra });

const handle = (label, message, work) => async (req, res) => {
  try {
    await work(req, res);
  } catch (err) {
    console.error(`${label} error:`, err.message);
    fail(res, 500, message);
  }
};

const findOwn = (req, playlistId) =>
  isId(playlistId) ? Playlist.findOne({ _id: playlistId, user: req.user._id }) : null;

const accessFor = (video, user) =>
  evaluateVideoAccess(video, user, {
    purchased: (video.purchases || []).some((p) => sameId(p.user, user._id)),
  });

const summary = (p) => ({ _id: p._id, name: p.name, videoCount: p.videos.length });

const getUserPlaylists = handle('Get playlists', 'Failed to fetch playlists', async (req, res) => {
  const playlists = await Playlist.find({ user: req.user._id }).sort({ createdAt: -1 }).lean();

  const firstIds = playlists.map((p) => p.videos[0]?.video).filter(Boolean);
  const thumbs = await Video.find({
    _id: { $in: firstIds },
    status: 'released',
    isDeleted: false,
    isShadowBanned: false,
  })
    .select('thumbnailUrl')
    .lean();
  const thumbById = new Map(thumbs.map((v) => [String(v._id), v.thumbnailUrl]));

  res.json({
    success: true,
    playlists: playlists.map((p) => ({
      ...p,
      thumbnailUrl: thumbById.get(String(p.videos[0]?.video)) || p.thumbnailUrl || '',
      videoCount: p.videos.length,
    })),
  });
});

const createPlaylist = handle('Create playlist', 'Failed to create playlist', async (req, res) => {
  const body = req.body || {};
  const name = text(body.name, 100);
  if (!name) return fail(res, 400, 'Playlist name is required');
  if ((await Playlist.countDocuments({ user: req.user._id })) >= MAX_PLAYLISTS) {
    return fail(res, 400, 'You have reached the playlist limit');
  }

  const playlist = await Playlist.create({
    name,
    description: text(body.description, 500),
    user: req.user._id,
    isPublic: body.isPublic === true,
  });
  return res.status(201).json({ success: true, message: 'Playlist created successfully', playlist });
});

const updatePlaylist = handle('Update playlist', 'Failed to update playlist', async (req, res) => {
  const playlist = await findOwn(req, req.params.playlistId);
  if (!playlist) return fail(res, 404, 'Playlist not found');

  const body = req.body || {};
  if (text(body.name, 100)) playlist.name = text(body.name, 100);
  if (typeof body.description === 'string') playlist.description = text(body.description, 500);
  if (typeof body.isPublic === 'boolean') playlist.isPublic = body.isPublic;
  await playlist.save();

  return res.json({ success: true, message: 'Playlist updated successfully', playlist });
});

const deletePlaylist = handle('Delete playlist', 'Failed to delete playlist', async (req, res) => {
  const playlist = await findOwn(req, req.params.playlistId);
  if (!playlist) return fail(res, 404, 'Playlist not found');
  await playlist.deleteOne();
  return res.json({ success: true, message: 'Playlist deleted successfully' });
});

const addVideoToPlaylist = handle('Save video', 'Failed to save video to playlist', async (req, res) => {
  const { playlistId, videoId, notes } = req.body || {};
  if (!isId(videoId)) return fail(res, 400, 'Invalid video');

  const video = await Video.findById(videoId).lean();
  // Hidden, unreleased and private videos look the same as missing ones.
  if (!video || !accessFor(video, req.user).visible) return fail(res, 404, 'Video not found');

  const playlist = playlistId
    ? await findOwn(req, playlistId)
    : await Playlist.getOrCreateWatchLater(req.user._id);
  if (!playlist) return fail(res, 404, 'Playlist not found');
  if (playlist.videos.length >= MAX_VIDEOS) return fail(res, 400, 'This playlist is full');
  if (!playlist.addVideo(videoId, text(notes, 200))) return fail(res, 400, 'Video already in playlist');

  if (!playlist.thumbnailUrl && video.thumbnailUrl) playlist.thumbnailUrl = video.thumbnailUrl;
  await playlist.save();

  return res.json({ success: true, message: 'Video saved to playlist', playlist: summary(playlist) });
});

const removeVideoFromPlaylist = handle('Remove video', 'Failed to remove video from playlist', async (req, res) => {
  const playlist = await findOwn(req, req.params.playlistId);
  if (!playlist) return fail(res, 404, 'Playlist not found');
  if (!isId(req.params.videoId) || !playlist.removeVideo(req.params.videoId)) {
    return fail(res, 404, 'Video not found in playlist');
  }
  await playlist.save();
  return res.json({ success: true, message: 'Video removed from playlist', playlist: summary(playlist) });
});

const checkVideoSaved = handle('Check saved', 'Failed to check save status', async (req, res) => {
  if (!isId(req.params.videoId)) return fail(res, 400, 'Invalid video', { saved: false, playlists: [] });
  const playlists = await Playlist.find({ user: req.user._id, 'videos.video': req.params.videoId })
    .select('_id name')
    .lean();
  return res.json({
    success: true,
    saved: playlists.length > 0,
    playlists: playlists.map((p) => ({ _id: p._id, name: p.name })),
  });
});

const getPlaylistVideos = handle('Playlist videos', 'Failed to fetch playlist videos', async (req, res) => {
  const playlist = await findOwn(req, req.params.playlistId);
  if (!playlist) return fail(res, 404, 'Playlist not found', { videos: [] });

  const page = Math.max(1, Math.min(1000, parseInt(req.query.page, 10) || 1));
  const limit = Math.max(1, Math.min(50, parseInt(req.query.limit, 10) || 20));
  const skip = (page - 1) * limit;
  const ids = playlist.videos.slice(skip, skip + limit).map((v) => v.video);

  const found = await Video.find({ _id: { $in: ids } })
    .populate('creator', CREATOR_PUBLIC_FIELDS)
    .lean();
  const byId = new Map(found.map((v) => [String(v._id), v]));

  const videos = [];
  for (const id of ids) {
    const video = byId.get(String(id));
    if (!video) continue;
    const access = accessFor(video, req.user);
    if (access.visible) videos.push(serializeVideo(video, { ...access, includeStreamUrl: false }));
  }

  return res.json({
    success: true,
    playlist: {
      _id: playlist._id,
      name: playlist.name,
      description: playlist.description,
      videoCount: playlist.videos.length,
    },
    videos,
    page,
    hasMore: skip + ids.length < playlist.videos.length,
  });
});

module.exports = {
  getUserPlaylists,
  createPlaylist,
  updatePlaylist,
  deletePlaylist,
  addVideoToPlaylist,
  removeVideoFromPlaylist,
  checkVideoSaved,
  getPlaylistVideos,
};

// ═══ END OF FILE: backend/controllers/playlistController.js ═══