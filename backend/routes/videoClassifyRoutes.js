/**
 * File: backend/routes/videoClassifyRoutes.js
 * Purpose: Lets senior admins set a video's age rating and genre.
 *   Mounted at /api/admin/videos.
 */

'use strict';

const express = require('express');
const router = express.Router();
const Video = require('../models/Video');
const { protect } = require('../middleware/authMiddleware');

const SENIOR = ['superadmin', 'platformadmin'];
const RATINGS = ['G', 'PG', '13+', '16+', '18+'];

router.put('/:id/classify', protect, async (req, res) => {
  try {
    if (!SENIOR.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Senior admin access required' });
    }
    const { ageRating, genre } = req.body || {};
    const genres = Array.isArray(genre)
      ? genre.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim().slice(0, 40)).slice(0, 10)
      : [];
    if (!/^[a-f\d]{24}$/i.test(req.params.id) || !RATINGS.includes(ageRating) || !genres.length) {
      return res.status(400).json({ success: false, message: 'Choose an age rating and at least one genre' });
    }
    const video = await Video.findByIdAndUpdate(
      req.params.id,
      { $set: { ageRating, genre: genres } },
      { returnDocument: 'after', runValidators: true }
    ).select('ageRating genre');
    if (!video) return res.status(404).json({ success: false, message: 'Video not found' });
    return res.json({ success: true, video });
  } catch (err) {
    console.error('[Classify]', err.message);
    return res.status(400).json({ success: false, message: 'Could not save that rating or genre' });
  }
});

module.exports = router;

// ═══ END OF FILE: backend/routes/videoClassifyRoutes.js ═══
