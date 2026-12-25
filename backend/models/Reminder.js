/**
 * File: backend/models/Reminder.js
 * Purpose: A viewer's "remind me when this stream starts" request.
 */

'use strict';

const mongoose = require('mongoose');

const ReminderSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    live: { type: mongoose.Schema.Types.ObjectId, ref: 'Live', required: true, index: true },
    sentAt: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);

ReminderSchema.index({ user: 1, live: 1 }, { unique: true });

module.exports = mongoose.model('Reminder', ReminderSchema);

// ═══ END OF FILE: backend/models/Reminder.js ═══