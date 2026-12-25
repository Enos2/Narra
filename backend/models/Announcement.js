/**
 * File: backend/models/Announcement.js
 * Purpose: A site-wide notice that expires on its own.
 */

'use strict';

const mongoose = require('mongoose');

const AnnouncementSchema = new mongoose.Schema(
  {
    message: { type: String, required: true, maxlength: 300 },
    level: { type: String, enum: ['info', 'warning'], default: 'info' },
    expiresAt: { type: Date, required: true, index: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true }
);

module.exports = mongoose.model('Announcement', AnnouncementSchema);

// ═══ END OF FILE: backend/models/Announcement.js ═══