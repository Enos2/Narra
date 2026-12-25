/**
 * File: backend/models/EmailVerification.js
 * Purpose: Verification state for one user's e-mail address.
 */

'use strict';

const mongoose = require('mongoose');

const EmailVerificationSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  email: { type: String, required: true },
  codeHash: { type: String, default: null },
  expiresAt: { type: Date, required: true },
  sentAt: { type: Date, default: null },
  attempts: { type: Number, default: 0 },
  verifiedAt: { type: Date, default: null },
});

module.exports = mongoose.model('EmailVerification', EmailVerificationSchema);

// ═══ END OF FILE: backend/models/EmailVerification.js ═══