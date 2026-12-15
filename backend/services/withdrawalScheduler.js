/**
 * File: backend/services/withdrawalScheduler.js
 * Purpose: Background housekeeping for creator withdrawals, plus a startup
 *   status line that says whether withdrawals are on and, if not, why.
 *
 *   Every 2 minutes walletService.sweepWithdrawals() runs:
 *     1) a payout that was recorded but never sent (the server restarted or
 *        crashed between saving it and calling Safaricom) is sent now;
 *     2) a payout that was sent but never got a result from Safaricom is
 *        flagged "no_result_received" so an admin checks the M-Pesa portal.
 *
 *   SAFE ON SEVERAL SERVERS: every step in the wallet service is an atomic
 *   database operation (a payout is "claimed" by exactly one caller), so two
 *   instances sweeping at once - for example during a Render deploy - can never
 *   send the same payout twice. No extra lock is needed.
 *
 *   A sweep never overlaps itself inside one process: if the previous run is
 *   still going when the timer fires, that tick is skipped.
 */

'use strict';

const mongoose = require('mongoose');
const wallet = require('./walletService');
const mpesa = require('../utils/mpesa');

const SWEEP_SCHEDULE = '*/2 * * * *'; // every 2 minutes

/**
 * Logs whether withdrawals are enabled. Returns { enabled, reasons } so it can
 * be tested; the reasons are env-variable NAMES only, never values.
 */
const reportWithdrawalStatus = () => {
  const reasons = [];
  if (process.env.WITHDRAWALS_ENABLED === 'false') reasons.push('WITHDRAWALS_ENABLED is "false"');
  if ((process.env.WALLET_CURRENCY || '').toUpperCase() !== 'KES') reasons.push('WALLET_CURRENCY is not KES');
  if (!mpesa.isB2CConfigured()) reasons.push('M-Pesa B2C settings are incomplete');

  const enabled = wallet.withdrawalsEnabled();
  if (!enabled) {
    console.log(`💸 Withdrawals: DISABLED (${reasons.join('; ') || 'not configured'})`);
    return { enabled, reasons };
  }

  console.log('💸 Withdrawals: enabled');
  if (process.env.NODE_ENV === 'production' && process.env.MPESA_ENV !== 'production') {
    console.warn('⚠️  Withdrawals are enabled in production but MPESA_ENV is not "production" — payouts go to the Safaricom SANDBOX.');
  }
  if (process.env.NODE_ENV === 'production' && !process.env.MPESA_CALLBACK_IPS) {
    console.warn('⚠️  MPESA_CALLBACK_IPS is empty — payout callbacks are protected by the URL secret only.');
  }
  return { enabled, reasons };
};

/** One sweep. Returns the counts, or null when the database is not connected. */
const runSweepOnce = async () => {
  if (mongoose.connection.readyState !== 1) return null;
  const result = await wallet.sweepWithdrawals();
  if (result.resent || result.flagged) {
    console.log(`💸 Withdrawal sweep: re-sent ${result.resent}, flagged for review ${result.flagged}`);
  }
  return result;
};

/**
 * Schedules the sweep with node-cron. Returns the task (call .stop() on
 * shutdown) or null when cron is not available.
 */
const startWithdrawalSweep = (cron) => {
  if (!cron) {
    console.warn('⚠️ node-cron not installed — withdrawal housekeeping is disabled.');
    return null;
  }

  let running = false;
  const task = cron.schedule(
    SWEEP_SCHEDULE,
    async () => {
      if (running) return;
      running = true;
      try {
        await runSweepOnce();
      } catch (err) {
        console.error('❌ Withdrawal sweep failed:', err.message);
      } finally {
        running = false;
      }
    },
    { timezone: 'UTC' }
  );

  console.log('✅ Withdrawal sweep scheduled (every 2 minutes)');
  return task;
};

module.exports = { SWEEP_SCHEDULE, reportWithdrawalStatus, runSweepOnce, startWithdrawalSweep };

// ═══ END OF FILE: backend/services/withdrawalScheduler.js ═══