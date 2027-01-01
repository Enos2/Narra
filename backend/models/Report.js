/**
 * File: backend/models/Report.js
 * Purpose: A user's complaint about a video, live stream or profile.
 */

'use strict';

const mongoose = require('mongoose');

const ReportSchema = new mongoose.Schema(
  {
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['video', 'live', 'user'], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, required: true },
    label: { type: String, default: '' },
    reason: { type: String, required: true },
    details: { type: String, default: '', maxlength: 500 },
    status: { type: String, enum: ['open', 'actioned', 'dismissed'], default: 'open', index: true },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One open report per person per item, so one user cannot flood the queue.
ReportSchema.index(
  { reporter: 1, targetType: 1, targetId: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } }
);

module.exports = mongoose.model('Report', ReportSchema);

// ═══ END OF FILE: backend/models/Report.js ═══
