/**
 * File: backend/models/WithdrawalLock.js
 * Purpose: A tiny per-user mutex for withdrawal requests. While a user's lock
 *   is held, no second withdrawal request for that user can run its limit
 *   checks, so two simultaneous requests can never both slip under the daily
 *   limit or the "earned money only" rule.
 *
 *   HOW IT WORKS
 *     One row per user (unique index on `user`). To take the lock we run an
 *     upsert that only matches when the row's `until` is in the past. If the
 *     lock is still held, the filter does not match, the upsert tries to insert
 *     a second row for the same user, and the unique index rejects it
 *     (E11000) — that is "lock busy".
 *     Locks expire on their own (`until`), so a crashed request can never
 *     block a user for more than a few seconds.
 */

'use strict';

const mongoose = require('mongoose');

const WithdrawalLockSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    until: { type: Date, required: true },
  },
  { timestamps: false }
);

module.exports = mongoose.model('WithdrawalLock', WithdrawalLockSchema);

// ═══ END OF FILE: backend/models/WithdrawalLock.js ═══