/**
 * File: backend/models/Block.js
 * Purpose: One row per "user A blocked user B".
 */

'use strict';

const mongoose = require('mongoose');

const BlockSchema = new mongoose.Schema(
  {
    blocker: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    blocked: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  },
  { timestamps: true }
);

BlockSchema.index({ blocker: 1, blocked: 1 }, { unique: true });

module.exports = mongoose.model('Block', BlockSchema);

// ═══ END OF FILE: backend/models/Block.js ═══