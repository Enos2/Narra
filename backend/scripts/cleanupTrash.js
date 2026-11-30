/**
 * File: backend/scripts/cleanupTrash.js
 * Purpose: Permanently deletes videos whose 30 days in the trash have expired
 *   (database record + Cloudinary files + references). Runs nightly from
 *   server.js (node-cron) and can also be run by hand:  node scripts/cleanupTrash.js
 *
 * BUG FIXED: when the server's cron called this function it opened its own
 * connection to a hard-coded localhost database and then, in `finally`, called
 * `mongoose.disconnect()` — which closed the API's OWN shared connection. Every
 * night at 02:00 UTC the whole API lost its database until the next restart.
 * It now reuses the existing connection and only connects / disconnects when it
 * is run as a standalone script.
 */

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const mongoose = require('mongoose');
const Video = require('../models/Video');
const NotificationService = require('../services/notificationService');
const { purgeVideo } = require('../services/videoPurge');

async function cleanupExpiredTrashedVideos() {
  // Only own the connection if nobody else (the running server) already opened one.
  const ownsConnection = mongoose.connection.readyState === 0;

  console.log('========================================');
  console.log('🗑️ TRASH CLEANUP JOB STARTED');
  console.log(`Time: ${new Date().toISOString()}`);
  console.log('========================================');

  try {
    if (ownsConnection) {
      const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
      if (!uri) throw new Error('MONGODB_URI (or MONGO_URI) is not set');
      await mongoose.connect(uri);
      console.log('✅ Connected to MongoDB');
    }

    const expiredVideos = await Video.find({
      isDeleted: true,
      status: 'removed',
      trashExpiresAt: { $lt: new Date() },
    });
    console.log(`📊 Found ${expiredVideos.length} expired videos to delete`);

    let deletedCount = 0;
    let failedCount = 0;
    let filesDeleted = 0;

    for (const video of expiredVideos) {
      try {
        const { title, creator, _id } = video;

        const result = await purgeVideo(video);
        filesDeleted += result.assetsDeleted;
        deletedCount++;

        await NotificationService.createNotification({
          userId: creator,
          type: 'system',
          title: 'Video Permanently Deleted',
          message: `Your video "${title}" has been permanently deleted after 30 days in trash.`,
          priority: 'normal',
          data: { videoTitle: title, videoId: _id },
        }).catch((err) => console.error(`Failed to send notification for ${_id}:`, err.message));

        console.log(`✅ Deleted expired video: ${title} (${_id}) — ${result.assetsDeleted} file(s) removed`);
      } catch (err) {
        failedCount++;
        console.error(`❌ Failed to delete video ${video._id}:`, err.message);
      }
    }

    console.log('========================================');
    console.log('🗑️ TRASH CLEANUP JOB COMPLETED');
    console.log(`✅ Deleted: ${deletedCount} videos (${filesDeleted} files)`);
    console.log(`❌ Failed: ${failedCount} videos`);
    console.log('========================================');
  } catch (err) {
    console.error('❌ TRASH CLEANUP JOB FAILED:', err);
  } finally {
    if (ownsConnection) {
      await mongoose.disconnect();
      console.log('🔌 Disconnected from MongoDB');
    }
  }
}

// Run the cleanup if this script is executed directly
if (require.main === module) {
  cleanupExpiredTrashedVideos();
}

module.exports = cleanupExpiredTrashedVideos;

// ═══ END OF FILE: backend/scripts/cleanupTrash.js ═══