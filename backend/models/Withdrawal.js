/**
 * File: backend/models/Withdrawal.js
 * Purpose: One row per creator cash-out request (wallet → M-Pesa, B2C payout).
 *   This is the SOURCE OF TRUTH for the payout lifecycle; the wallet ledger
 *   (WalletTransaction) records the matching money movements.
 *
 *   LIFECYCLE
 *     pending_review ──approve──▶ processing ──▶ completed
 *          │                          │
 *          └──reject──▶ rejected      └──▶ failed        (wallet refunded)
 *     (amounts under the review threshold skip pending_review)
 *
 *   MONEY RULES
 *     - The wallet is debited when the request is created (not when the payout
 *       succeeds), so the same balance cannot be withdrawn twice.
 *     - rejected / failed → exactly ONE refund, guarded by `refundedAt` being
 *       set with an atomic "only if not yet refunded" update.
 *
 *   IDEMPOTENCY
 *     (user, idempotencyKey) is unique: a double tap or a retried request can
 *     never create two withdrawals.
 */

'use strict';

const mongoose = require('mongoose');

const STATUSES = ['pending_review', 'processing', 'completed', 'failed', 'rejected'];

const WithdrawalSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },

    amount: { type: Number, required: true, min: 1 }, // taken from the wallet
    fee: { type: Number, default: 0, min: 0 }, // part of `amount` kept by the platform
    netAmount: { type: Number, required: true, min: 1 }, // what the creator receives (amount − fee)
    currency: { type: String, default: 'KES' },

    phone: { type: String, required: true }, // normalised 2547XXXXXXXX
    status: { type: String, enum: STATUSES, default: 'processing', index: true },

    idempotencyKey: { type: String, required: true, maxlength: 80 },

    // M-Pesa B2C
    originatorConversationId: { type: String, default: undefined }, // ours; sent to Safaricom
    conversationId: { type: String, default: undefined }, // Safaricom's
    mpesaReceipt: { type: String, default: undefined },
    resultCode: { type: Number, default: null },
    resultDesc: { type: String, default: '', maxlength: 300 },
    sentAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },

    // Failure / refund
    failureReason: { type: String, default: '', maxlength: 200 },
    refundedAt: { type: Date, default: null },

    // Manual review
    reviewRequired: { type: Boolean, default: false },
    reviewReason: { type: String, default: '', maxlength: 200 },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    reviewNote: { type: String, default: '', maxlength: 300 },

    // Request context (for fraud investigation; never sent to clients)
    requestIp: { type: String, default: '' },
    userAgent: { type: String, default: '', maxlength: 300 },
  },
  { timestamps: true }
);

WithdrawalSchema.index({ user: 1, idempotencyKey: 1 }, { unique: true });
WithdrawalSchema.index({ originatorConversationId: 1 }, { unique: true, sparse: true });
WithdrawalSchema.index({ conversationId: 1 }, { unique: true, sparse: true });
WithdrawalSchema.index({ mpesaReceipt: 1 }, { unique: true, sparse: true });
WithdrawalSchema.index({ user: 1, createdAt: -1 });
WithdrawalSchema.index({ status: 1, createdAt: 1 });

module.exports = mongoose.model('Withdrawal', WithdrawalSchema);
module.exports.STATUSES = STATUSES;

// ═══ END OF FILE: backend/models/Withdrawal.js ═══