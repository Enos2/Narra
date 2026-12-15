/**
 * File: backend/models/Payment.js
 * Purpose: Records every inbound M-Pesa payment attempt (wallet top-ups) and
 *   legacy per-item payments. One row per STK push.
 *
 * WHY THIS FILE CHANGED
 *   The wallet code (paymentController + walletService) reads and writes
 *   checkoutRequestId, merchantRequestId, mpesaReceipt, phone, currency,
 *   expiresAt, resultCode, resultDesc, failureReason, completedAt and
 *   lastCheckedAt, and sets the statuses "cancelled" and "expired". None of
 *   those existed in the old schema, so Mongoose (strict mode) silently
 *   dropped them: the CheckoutRequestID was never saved, so the M-Pesa
 *   callback could never find the payment and no top-up could ever complete.
 *
 * SECURITY NOTES
 *   - checkoutRequestId and mpesaReceipt are UNIQUE (sparse): one M-Pesa
 *     receipt can never be attached to two payments.
 *   - Nothing here is ever returned raw to a client; controllers pick fields.
 */

'use strict';

const mongoose = require('mongoose');

const STATUSES = ['pending', 'completed', 'failed', 'cancelled', 'expired'];

const PaymentSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    type: { type: String, enum: ['video', 'live', 'balance'], required: true },
    targetId: { type: mongoose.Schema.Types.ObjectId, refPath: 'type' }, // videoId or liveId (legacy)

    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'KES' },
    status: { type: String, enum: STATUSES, default: 'pending', index: true },
    method: { type: String, enum: ['mpesa', 'manual'], default: 'mpesa' },

    phone: { type: String, default: '' },

    // M-Pesa (STK push)
    merchantRequestId: { type: String, default: undefined },
    checkoutRequestId: { type: String, default: undefined },
    mpesaReceipt: { type: String, default: undefined },
    resultCode: { type: Number, default: null },
    resultDesc: { type: String, default: '', maxlength: 300 },
    failureReason: { type: String, default: '' },

    expiresAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    lastCheckedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

PaymentSchema.index({ user: 1, type: 1 });
PaymentSchema.index({ user: 1, status: 1, createdAt: -1 });
PaymentSchema.index({ targetId: 1, status: 1 });
PaymentSchema.index({ checkoutRequestId: 1 }, { unique: true, sparse: true });
PaymentSchema.index({ mpesaReceipt: 1 }, { unique: true, sparse: true });

module.exports = mongoose.model('Payment', PaymentSchema);
module.exports.STATUSES = STATUSES;

// ═══ END OF FILE: backend/models/Payment.js ═══