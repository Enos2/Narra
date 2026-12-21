/**
 * File: backend/scripts/walletPreflight.js
 * Purpose: Pre-launch check for the wallet, M-Pesa top-ups and creator withdrawals.
 *   Looks at the environment variables and the database and reports what would go wrong
 *   on launch day — BEFORE real money is involved.
 *
 * USAGE (from the backend folder, with the same environment the server will run with)
 *   node scripts/walletPreflight.js                    environment + database checks
 *   node scripts/walletPreflight.js --online           also: Safaricom sign-in, public callback URLs, CORS
 *   node scripts/walletPreflight.js --create-indexes   also create any missing unique indexes
 *
 * RESULT
 *   Each line is PASS, WARN (worth a look) or FAIL (fix before launch).
 *   Exit code 0 = no FAIL, 1 = at least one FAIL, 2 = the script itself could not run.
 *
 * SECURITY
 *   Never prints a secret: only whether a variable is set, its length, or what it is
 *   not allowed to be. Read-only unless --create-indexes is given. It never creates,
 *   changes or deletes any money record. The --online mode sends only harmless requests:
 *   a Safaricom sign-in, a health check, a CORS preflight, and callback calls that the
 *   server acknowledges and ignores.
 */

'use strict';

require('dotenv').config();

const crypto = require('crypto');
const fs = require('fs');
const mongoose = require('mongoose');

const args = new Set(process.argv.slice(2));
const ONLINE = args.has('--online');
const CREATE_INDEXES = args.has('--create-indexes');
const isProduction = process.env.NODE_ENV === 'production';

// ───────────────────────── reporting ─────────────────────────
const results = [];
const add = (level, name, detail = '') => results.push({ level, name, detail });
const pass = (name, detail) => add('PASS', name, detail);
const warn = (name, detail) => add('WARN', name, detail);
const fail = (name, detail) => add('FAIL', name, detail);

const set = (name) => typeof process.env[name] === 'string' && process.env[name].trim() !== '';
const num = (name) => Number(process.env[name]);

// ───────────────────────── environment checks ─────────────────────────
const checkEnvironment = () => {
  const withdrawalsOn = process.env.WITHDRAWALS_ENABLED !== 'false';

  // Currency
  const cur = (process.env.WALLET_CURRENCY || '').toUpperCase();
  if (cur === 'KES') pass('WALLET_CURRENCY', 'KES');
  else if (!cur) (withdrawalsOn ? fail : warn)('WALLET_CURRENCY', 'is not set. Withdrawals need KES (M-Pesa pays in shillings); without it prices are compared as plain numbers.');
  else (withdrawalsOn ? fail : warn)('WALLET_CURRENCY', `is "${cur}" but M-Pesa pays out in KES`);

  // FX rates
  if (set('FX_RATES')) {
    try {
      const rates = JSON.parse(process.env.FX_RATES);
      const bad = Object.entries(rates).filter(([, v]) => !(Number(v) > 0));
      if (!rates || typeof rates !== 'object' || Array.isArray(rates)) fail('FX_RATES', 'must be a JSON object such as {"USD":129}');
      else if (bad.length) fail('FX_RATES', `rate must be a positive number for: ${bad.map(([k]) => k).join(', ')}`);
      else pass('FX_RATES', `rates for ${Object.keys(rates).join(', ') || '(none)'}`);
    } catch {
      fail('FX_RATES', 'is not valid JSON (example: {"USD":129})');
    }
  } else {
    pass('FX_RATES', 'not set (only needed if videos are priced in a currency other than KES — see the video check below)');
  }

  const fee = Number(process.env.PLATFORM_FEE_PERCENT);
  if (!set('PLATFORM_FEE_PERCENT')) pass('PLATFORM_FEE_PERCENT', 'default 20%');
  else if (Number.isFinite(fee) && fee >= 0 && fee <= 90) pass('PLATFORM_FEE_PERCENT', `${fee}%`);
  else warn('PLATFORM_FEE_PERCENT', 'is not a number from 0 to 90, so the default 20% is used');

  // M-Pesa (top-ups)
  const stkVars = ['MPESA_CONSUMER_KEY', 'MPESA_CONSUMER_SECRET', 'MPESA_SHORTCODE', 'MPESA_PASSKEY'];
  const missingStk = stkVars.filter((v) => !set(v));
  if (missingStk.length) fail('M-Pesa top-up settings', `missing: ${missingStk.join(', ')}`);
  else pass('M-Pesa top-up settings', 'all set');

  if (!set('MPESA_CALLBACK_SECRET')) fail('MPESA_CALLBACK_SECRET', 'is not set — Safaricom callbacks cannot be authenticated');
  else if (process.env.MPESA_CALLBACK_SECRET.length < 24) fail('MPESA_CALLBACK_SECRET', `is only ${process.env.MPESA_CALLBACK_SECRET.length} characters; use at least 24 random ones`);
  else pass('MPESA_CALLBACK_SECRET', `${process.env.MPESA_CALLBACK_SECRET.length} characters`);

  // Public URL
  if (!set('API_PUBLIC_URL')) fail('API_PUBLIC_URL', 'is not set — Safaricom has nowhere to send results');
  else {
    const u = process.env.API_PUBLIC_URL;
    if (!/^https:\/\//i.test(u)) (isProduction ? fail : warn)('API_PUBLIC_URL', 'must be an https:// address that Safaricom can reach');
    else if (/localhost|127\.0\.0\.1/.test(u)) (isProduction ? fail : warn)('API_PUBLIC_URL', 'points at this machine; Safaricom cannot reach it');
    else pass('API_PUBLIC_URL', 'https address set');
  }

  // Sandbox vs production
  const mpesaEnv = process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox';
  if (isProduction && mpesaEnv !== 'production') warn('MPESA_ENV', 'is "sandbox" while NODE_ENV=production: real users would be paying into the test system');
  else pass('MPESA_ENV', mpesaEnv);

  // B2C (withdrawals)
  if (!withdrawalsOn) {
    warn('Withdrawals', 'are switched off (WITHDRAWALS_ENABLED=false)');
  } else {
    const b2cVars = ['MPESA_B2C_SHORTCODE', 'MPESA_INITIATOR_NAME', 'MPESA_INITIATOR_PASSWORD'];
    const missingB2c = b2cVars.filter((v) => !set(v));
    if (missingB2c.length) fail('M-Pesa B2C settings', `missing: ${missingB2c.join(', ')}`);
    else pass('M-Pesa B2C settings', 'all set');

    // Certificate: must load, be RSA, and be able to encrypt the initiator password.
    let pem = set('MPESA_B2C_CERT') ? process.env.MPESA_B2C_CERT.replace(/\\n/g, '\n') : '';
    if (!pem && set('MPESA_B2C_CERT_PATH')) {
      try {
        pem = fs.readFileSync(process.env.MPESA_B2C_CERT_PATH, 'utf8');
      } catch {
        fail('Safaricom certificate', 'MPESA_B2C_CERT_PATH is set but the file cannot be read');
      }
    }
    if (!pem) {
      if (!results.some((r) => r.name === 'Safaricom certificate')) fail('Safaricom certificate', 'set MPESA_B2C_CERT (PEM text) or MPESA_B2C_CERT_PATH');
    } else {
      try {
        const key = crypto.createPublicKey(pem);
        const bits = key.asymmetricKeyDetails && key.asymmetricKeyDetails.modulusLength;
        crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_PADDING }, Buffer.from('preflight'));
        if (key.asymmetricKeyType !== 'rsa') fail('Safaricom certificate', 'is not an RSA certificate');
        else if (bits && bits < 2048) warn('Safaricom certificate', `works but the key is only ${bits} bits`);
        else pass('Safaricom certificate', `loads and can encrypt (RSA ${bits || '?'} bits). Make sure it is the ${mpesaEnv} certificate.`);
      } catch {
        fail('Safaricom certificate', 'could not be loaded — check the PEM text / file');
      }
    }

    // Withdrawal rules
    const min = set('WITHDRAW_MIN') ? num('WITHDRAW_MIN') : 100;
    const max = set('WITHDRAW_MAX') ? num('WITHDRAW_MAX') : 150000;
    const wfee = set('WITHDRAW_FEE') ? num('WITHDRAW_FEE') : 0;
    const review = set('WITHDRAW_REVIEW_THRESHOLD') ? num('WITHDRAW_REVIEW_THRESHOLD') : 20000;
    const superT = set('WITHDRAW_SUPERADMIN_THRESHOLD') ? num('WITHDRAW_SUPERADMIN_THRESHOLD') : 100000;
    const rulesBad = [];
    if (![min, max, wfee, review, superT].every(Number.isFinite)) rulesBad.push('a WITHDRAW_* value is not a number');
    else {
      if (min < 1) rulesBad.push('WITHDRAW_MIN must be at least 1');
      if (max < min) rulesBad.push('WITHDRAW_MAX is smaller than WITHDRAW_MIN');
      if (wfee >= min) rulesBad.push('WITHDRAW_FEE must be smaller than WITHDRAW_MIN (the server would cap it)');
      if (review < min) rulesBad.push('WITHDRAW_REVIEW_THRESHOLD is below WITHDRAW_MIN, so every withdrawal needs approval');
    }
    if (rulesBad.length) fail('Withdrawal rules', rulesBad.join('; '));
    else pass('Withdrawal rules', `min ${min}, max ${max}, fee ${wfee}, admin approval from ${review}, super-admin approval from ${superT}`);

    if (process.env.WITHDRAW_REVIEW_FIRST === 'false') warn('WITHDRAW_REVIEW_FIRST', 'is false: a creator\'s first withdrawal is paid without an admin looking at it');
    if (process.env.WITHDRAW_REVIEW_NEW_PHONE === 'false') warn('WITHDRAW_REVIEW_NEW_PHONE', 'is false: a withdrawal to a new number is paid without review');
    if (isProduction && !set('MPESA_CALLBACK_IPS')) warn('MPESA_CALLBACK_IPS', 'is empty: payout callbacks rely on the URL secret alone (add Safaricom\'s current IPs for a second layer)');
  }

  // Auth / proxy basics that the wallet depends on
  if (!set('JWT_SECRET')) fail('JWT_SECRET', 'is not set');
  else if (process.env.JWT_SECRET.length < 32) warn('JWT_SECRET', 'is shorter than 32 characters');
  else pass('JWT_SECRET', 'set');

  if (isProduction && !set('TRUST_PROXY')) pass('TRUST_PROXY', 'not set: the default (1 proxy) is used in production — correct for Render');
  else if (set('TRUST_PROXY')) pass('TRUST_PROXY', `set to ${process.env.TRUST_PROXY}`);
};

// ───────────────────────── database checks ─────────────────────────
const EXPECTED_INDEXES = [
  { model: 'Withdrawal', file: '../models/Withdrawal', keys: [
    [{ user: 1, idempotencyKey: 1 }, 'no double withdrawal from one request key'],
    [{ originatorConversationId: 1 }, 'payout reference is unique'],
    [{ conversationId: 1 }, 'Safaricom conversation id is unique'],
    [{ mpesaReceipt: 1 }, 'one M-Pesa receipt cannot be attached twice'],
  ] },
  { model: 'WithdrawalLock', file: '../models/WithdrawalLock', keys: [[{ user: 1 }, 'one withdrawal request at a time per user']] },
  { model: 'Payment', file: '../models/Payment', keys: [
    [{ checkoutRequestId: 1 }, 'a top-up callback finds exactly one payment'],
    [{ mpesaReceipt: 1 }, 'one M-Pesa receipt cannot credit two top-ups'],
  ] },
  { model: 'WalletTransaction', file: '../models/WalletTransaction', keys: [[{ reference: 1 }, 'the ledger rejects a duplicate credit']] },
];

const checkIndexes = async () => {
  for (const group of EXPECTED_INDEXES) {
    const Model = require(group.file);
    if (CREATE_INDEXES) {
      try {
        await Model.createIndexes();
      } catch (err) {
        fail(`${group.model} indexes`, `could not be created: ${String(err.message).slice(0, 160)}`);
        continue;
      }
    }
    let existing = [];
    try {
      existing = await Model.collection.indexes();
    } catch {
      existing = []; // the collection does not exist yet
    }
    const missing = group.keys.filter(([key]) => !existing.some((ix) => ix.unique && JSON.stringify(ix.key) === JSON.stringify(key)));
    if (missing.length) {
      fail(`${group.model} indexes`, `missing unique index on ${missing.map(([k]) => Object.keys(k).join('+')).join(', ')} — run with --create-indexes`);
    } else {
      pass(`${group.model} indexes`, `${group.keys.length} unique index${group.keys.length > 1 ? 'es' : ''} in place`);
    }
  }
};

const checkDatabase = async () => {
  const uri = process.env.MONGODB_URI || process.env.MONGO_URI;
  if (!uri) {
    fail('Database', 'MONGODB_URI / MONGO_URI is not set');
    return;
  }

  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
    pass('Database connection', 'connected');
  } catch (err) {
    fail('Database connection', `could not connect: ${String(err.message).slice(0, 120)}`);
    return;
  }

  // Transactions need a replica set (Atlas always is).
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (hello.setName || hello.msg === 'isdbgrid') pass('Transactions', 'supported (replica set) — purchases and payouts are all-or-nothing');
    else (isProduction ? fail : warn)('Transactions', 'this is a standalone MongoDB: the wallet falls back to step-by-step compensation. Use Atlas / a replica set in production.');
  } catch {
    warn('Transactions', 'could not tell whether transactions are supported');
  }

  await checkIndexes();

  // Paid videos must be buyable.
  try {
    const Video = require('../models/Video');
    const walletCur = (process.env.WALLET_CURRENCY || '').toUpperCase();
    let rates = {};
    try {
      rates = JSON.parse(process.env.FX_RATES || '{}') || {};
    } catch {
      rates = {};
    }
    const rows = await Video.aggregate([
      { $match: { isPaid: true, isDeleted: { $ne: true } } },
      { $group: { _id: { $toUpper: { $ifNull: ['$currency', 'USD'] } }, count: { $sum: 1 } } },
    ]);
    if (!rows.length) {
      pass('Paid videos', 'none yet');
    } else if (!walletCur) {
      warn('Paid videos', `${rows.reduce((n, r) => n + r.count, 0)} paid video(s); set WALLET_CURRENCY=KES so their prices are compared in one currency`);
    } else {
      const stuck = rows.filter((r) => r._id !== walletCur && !(Number(rates[r._id]) > 0));
      if (stuck.length) {
        fail('Paid videos', `${stuck.map((r) => `${r.count} priced in ${r._id}`).join(', ')} cannot be bought: add a rate to FX_RATES (e.g. {"${stuck[0]._id}":129}) or re-price them in ${walletCur}`);
      } else {
        pass('Paid videos', rows.map((r) => `${r.count} in ${r._id}`).join(', ') + ' — all can be priced in ' + walletCur);
      }
    }
    const badPrice = await Video.countDocuments({ isPaid: true, isDeleted: { $ne: true }, $or: [{ price: { $lte: 0 } }, { price: { $exists: false } }] });
    if (badPrice) warn('Paid videos', `${badPrice} paid video(s) have no valid price and cannot be bought`);
  } catch (err) {
    warn('Paid videos', `could not be checked: ${String(err.message).slice(0, 100)}`);
  }

  // Data sanity
  try {
    const User = require('../models/User');
    const negative = await User.countDocuments({ balance: { $lt: 0 } });
    if (negative) fail('Wallet balances', `${negative} account(s) have a NEGATIVE balance — investigate before launch`);
    else pass('Wallet balances', 'no negative balances');

    const admins = await User.countDocuments({ role: { $in: ['platformadmin', 'superadmin'] }, isDeactivated: { $ne: true }, isBanned: { $ne: true } });
    if (!admins) warn('Withdrawal approvers', 'no active platform admin or super admin exists, so first withdrawals could never be approved');
    else pass('Withdrawal approvers', `${admins} active platform/super admin(s) can approve withdrawals`);
  } catch (err) {
    warn('Wallet data', `could not be checked: ${String(err.message).slice(0, 100)}`);
  }

  try {
    const Withdrawal = require('../models/Withdrawal');
    const flagged = await Withdrawal.countDocuments({ status: 'processing', reviewRequired: true });
    const waiting = await Withdrawal.countDocuments({ status: 'pending_review' });
    if (flagged) warn('Withdrawals needing attention', `${flagged} flagged payout(s) need a super admin to settle them`);
    else pass('Withdrawals needing attention', 'none flagged');
    if (waiting) warn('Withdrawals waiting', `${waiting} withdrawal(s) are waiting for approval`);
  } catch {
    /* no withdrawals collection yet */
  }
};

// ───────────────────────── online checks ─────────────────────────
const checkOnline = async () => {
  const base = (process.env.API_PUBLIC_URL || '').replace(/\/+$/, '');
  const mpesaBase = process.env.MPESA_ENV === 'production' ? 'https://api.safaricom.co.ke' : 'https://sandbox.safaricom.co.ke';

  // Safaricom sign-in
  if (set('MPESA_CONSUMER_KEY') && set('MPESA_CONSUMER_SECRET')) {
    try {
      const auth = Buffer.from(`${process.env.MPESA_CONSUMER_KEY}:${process.env.MPESA_CONSUMER_SECRET}`).toString('base64');
      const res = await fetch(`${mpesaBase}/oauth/v1/generate?grant_type=client_credentials`, { headers: { Authorization: `Basic ${auth}` }, signal: AbortSignal.timeout(15000) });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.access_token) pass('Safaricom sign-in', `OK against the ${process.env.MPESA_ENV === 'production' ? 'production' : 'sandbox'} system`);
      else fail('Safaricom sign-in', `Safaricom answered ${res.status}: check the consumer key / secret and MPESA_ENV`);
    } catch (err) {
      fail('Safaricom sign-in', `could not reach Safaricom (${err.name === 'TimeoutError' ? 'timed out' : 'network error'})`);
    }
  } else {
    fail('Safaricom sign-in', 'skipped: consumer key / secret not set');
  }

  if (!base) {
    fail('Public API checks', 'skipped: API_PUBLIC_URL is not set');
    return;
  }

  // Is the API reachable from outside, and healthy?
  try {
    const res = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(15000) });
    const body = await res.json().catch(() => ({}));
    if (res.ok && body.database === 'connected') pass('Public API', 'reachable, database connected');
    else fail('Public API', `answered ${res.status}${body.database ? `, database ${body.database}` : ''}`);
  } catch {
    fail('Public API', `could not reach ${base}`);
  }

  // Callback endpoints: the wrong secret must be refused, the right one acknowledged.
  if (set('MPESA_CALLBACK_SECRET')) {
    const secret = process.env.MPESA_CALLBACK_SECRET;
    for (const path of ['mpesa/callback', 'mpesa/b2c/result', 'mpesa/b2c/timeout']) {
      try {
        const post = (s) => fetch(`${base}/api/payments/${path}/${encodeURIComponent(s)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: AbortSignal.timeout(15000) });
        const wrong = await post('definitely-not-the-secret');
        const right = await post(secret);
        if (wrong.status !== 404) fail(`Callback /${path}`, `a wrong secret got ${wrong.status} instead of 404`);
        else if (right.status !== 200) fail(`Callback /${path}`, `the right secret got ${right.status} instead of 200 — is MPESA_CALLBACK_SECRET the same on the live server? (or MPESA_CALLBACK_IPS blocks this machine)`);
        else pass(`Callback /${path}`, 'wrong secret refused (404), right secret acknowledged (200)');
      } catch {
        fail(`Callback /${path}`, 'request failed');
      }
    }
  }

  // The browser must be allowed to send the Idempotency-Key header.
  const origin = process.env.FRONTEND_URL;
  if (origin) {
    try {
      const res = await fetch(`${base}/api/payments/withdraw`, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization,content-type,idempotency-key' },
        signal: AbortSignal.timeout(15000),
      });
      const allowed = (res.headers.get('access-control-allow-headers') || '').toLowerCase();
      if (allowed.includes('idempotency-key')) pass('CORS for withdrawals', `${origin} may send Idempotency-Key`);
      else fail('CORS for withdrawals', `the live server does not allow the Idempotency-Key header from ${origin} — deploy the latest server.js`);
    } catch {
      fail('CORS for withdrawals', 'request failed');
    }
  } else {
    warn('CORS for withdrawals', 'FRONTEND_URL is not set, so this was not checked');
  }
};

// ───────────────────────── run ─────────────────────────
const SYMBOL = { PASS: '✅', WARN: '⚠️ ', FAIL: '❌' };

(async () => {
  console.log(`\nNarra wallet preflight  (NODE_ENV=${process.env.NODE_ENV || 'development'}${ONLINE ? ', online checks on' : ''})\n`);

  checkEnvironment();
  await checkDatabase();
  if (ONLINE) await checkOnline();

  for (const r of results) console.log(`${SYMBOL[r.level]} ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);

  const count = (lvl) => results.filter((r) => r.level === lvl).length;
  console.log(`\n${count('PASS')} passed, ${count('WARN')} to look at, ${count('FAIL')} to fix.`);
  if (!ONLINE) console.log('Tip: run again with --online once the server is deployed (Safaricom sign-in, callback URLs, CORS).');
  console.log(count('FAIL') ? 'NOT ready: fix the ❌ items above.' : 'No blockers found.');

  await mongoose.disconnect().catch(() => {});
  process.exit(count('FAIL') ? 1 : 0);
})().catch(async (err) => {
  console.error('Preflight could not run:', err.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(2);
});

// ═══ END OF FILE: backend/scripts/walletPreflight.js ═══