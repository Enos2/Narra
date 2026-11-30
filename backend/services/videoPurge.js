/**
 * File: backend/services/videoPurge.js
 * Purpose: Permanently delete a video COMPLETELY — the database record, the
 *   files in Cloudinary, and everything that pointed at it.
 *
 * WHY: every "permanent delete" path (admin delete, trash delete, bulk delete,
 * the nightly 30-day trash cleanup) used `Video.findByIdAndDelete`. That left
 * the video/trailer/thumbnail files in Cloudinary forever (storage you keep
 * paying for), plus dangling references in users' uploaded/liked lists,
 * playlists, watch history and comments.
 *
 * SAFETY: a file is only deleted if no OTHER video still references it, so a
 * tampered record can never destroy somebody else's file.
 */

'use strict';

const Video = require('../models/Video');
const User = require('../models/User');
const History = require('../models/History');
const Playlist = require('../models/Playlist');
const Comment = require('../models/Comment');
const cloud = require('../utils/cloudinaryAssets');

const urlsOf = (v) => [
  v.videoUrl,
  v.trailerUrl,
  v.thumbnailUrl,
  ...(v.seasons || []).flatMap((s) => [
    s.trailerUrl,
    ...(s.episodes || []).flatMap((e) => [e.videoUrl, e.trailerUrl, e.thumbnailUrl]),
  ]),
];

/** Every Cloudinary asset this video owns: server-recorded ones plus anything its URLs point at. */
const collectAssets = (video) => {
  const found = new Map(); // publicId -> { publicId, resourceType, url? }

  for (const a of (video.metadata && video.metadata.storage && video.metadata.storage.assets) || []) {
    if (a && a.publicId) found.set(a.publicId, { publicId: a.publicId, resourceType: a.resourceType || 'video' });
  }
  for (const url of urlsOf(video)) {
    const parsed = cloud.parseAssetUrl(url);
    if (parsed && parsed.type === 'upload' && !found.has(parsed.publicId)) {
      found.set(parsed.publicId, { publicId: parsed.publicId, resourceType: parsed.resourceType, url });
    }
  }
  return [...found.values()];
};

const referencedElsewhere = (videoId, asset) => {
  const or = [{ filePath: asset.publicId }, { 'metadata.storage.assets.publicId': asset.publicId }];
  if (asset.url) {
    or.push(
      { videoUrl: asset.url },
      { trailerUrl: asset.url },
      { thumbnailUrl: asset.url },
      { 'seasons.trailerUrl': asset.url },
      { 'seasons.episodes.videoUrl': asset.url },
      { 'seasons.episodes.trailerUrl': asset.url },
      { 'seasons.episodes.thumbnailUrl': asset.url }
    );
  }
  return Video.exists({ _id: { $ne: videoId }, $or: or });
};

/**
 * @param {object} video  a video document (or lean object) — needs _id, URLs, seasons, metadata
 * @returns {Promise<{ assetsDeleted: number, assetsFailed: string[], assetsKept: number }>}
 */
const purgeVideo = async (video) => {
  const id = video._id;
  const assets = collectAssets(video);

  const toDelete = [];
  for (const a of assets) {
    if (!(await referencedElsewhere(id, a))) toDelete.push(a);
  }

  // Remove the record first: the video disappears immediately even if Cloudinary is slow.
  await Video.deleteOne({ _id: id });

  const log = (what) => (e) => console.error(`[Purge] ${what} failed for ${id}:`, e.message);
  await Promise.all([
    User.updateMany({ $or: [{ uploadedVideos: id }, { likedVideos: id }] }, { $pull: { uploadedVideos: id, likedVideos: id } }).catch(log('user refs')),
    History.deleteMany({ video: id }).catch(log('history')),
    Playlist.updateMany({ 'videos.video': id }, { $pull: { videos: { video: id } } }).catch(log('playlists')),
    Comment.deleteMany({ video: id }).catch(log('comments')),
  ]);

  const failed = [];
  await Promise.all(
    toDelete.map((a) =>
      cloud.destroy(a.publicId, a.resourceType, 'upload').catch((e) => {
        failed.push(a.publicId);
        console.error(`[Purge] could not delete ${a.publicId}:`, e.message);
      })
    )
  );

  return { assetsDeleted: toDelete.length - failed.length, assetsFailed: failed, assetsKept: assets.length - toDelete.length };
};

module.exports = { purgeVideo, collectAssets };

// ═══ END OF FILE: backend/services/videoPurge.js ═══