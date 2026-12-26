/**
 * File: backend/services/trashService.js
 * Purpose: List the signed-in creator's own trashed videos. Videos removed by
 *   moderators are left out, because creators cannot restore them.
 */

'use strict';

const Video = require('../models/Video');

const listTrash = async (req, res) => {
  try {
    const videos = await Video.find({
      creator: req.user._id,
      isDeleted: true,
      $or: [{ removedBy: null }, { removedBy: req.user._id }],
    })
      .select('title thumbnailUrl type views trashExpiresAt')
      .sort({ trashExpiresAt: 1 })
      .limit(200)
      .lean();
    return res.json({ success: true, videos });
  } catch (err) {
    console.error('[Trash] list failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not load your trash' });
  }
};

module.exports = { listTrash };

// ═══ END OF FILE: backend/services/trashService.js ═══