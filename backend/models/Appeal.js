/**
 * File: backend/models/Appeal.js
 * Purpose: A creator's appeal against a moderation decision on their video.
 */

'use strict';

const mongoose = require('mongoose');

const AppealSchema = new mongoose.Schema(
  {
    video: { type: mongoose.Schema.Types.ObjectId, ref: 'Video', required: true },
    creator: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    videoStatus: { type: String, required: true },
    reason: { type: String, required: true, maxlength: 1000 },
    status: { type: String, enum: ['pending', 'accepted', 'rejected'], default: 'pending', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    response: { type: String, default: '', maxlength: 500 },
  },
  { timestamps: true }
);

// Only one open appeal per video, enforced by the database.
AppealSchema.index({ video: 1 }, { unique: true, partialFilterExpression: { status: 'pending' } });

module.exports = mongoose.model('Appeal', AppealSchema);

// ═══ END OF FILE: backend/models/Appeal.js ═══