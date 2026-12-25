/**
 * File: backend/services/emailVerifyService.js
 * Purpose: E-mail verification with a 6-digit code. Only a keyed hash of the
 *   code is stored; codes expire in 15 minutes and allow 5 attempts.
 *   Uses the same SMTP_* variables as utils/mailer.js.
 */

'use strict';

const crypto = require('crypto');
const nodemailer = require('nodemailer');
const User = require('../models/User');
const EmailVerification = require('../models/EmailVerification');

const TTL_MS = 15 * 60 * 1000;
const COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const hashCode = (userId, code) =>
  crypto.createHmac('sha256', process.env.JWT_SECRET).update(`${userId}:${code}`).digest('hex');

const sendCode = async (to, code) => {
  const { SMTP_HOST, SMTP_USER, SMTP_PASS, SMTP_PORT, MAIL_FROM } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    if (process.env.NODE_ENV === 'production') return false;
    console.log(`[Verify][dev] Code for ${to}: ${code}`);
    return true;
  }
  const port = Number(SMTP_PORT) || 587;
  const transport = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === 'true' || port === 465,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 10000,
    socketTimeout: 15000,
  });
  await transport.sendMail({
    from: MAIL_FROM || `Narra <${SMTP_USER}>`,
    to,
    subject: 'Your Narra verification code',
    text: `Your Narra verification code is ${code}. It expires in 15 minutes.\n\nIf you did not ask for it, ignore this e-mail.`,
  });
  return true;
};

const isVerified = async (userId) => {
  const [user, row] = await Promise.all([
    User.findById(userId).select('email').lean(),
    EmailVerification.findOne({ user: userId }).lean(),
  ]);
  // Changing the e-mail address makes the account unverified again.
  return !!(user && row?.verifiedAt && row.email === user.email);
};

const status = async (req, res) => {
  try {
    return res.json({ success: true, verified: await isVerified(req.user._id) });
  } catch (err) {
    console.error('[Verify] status failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not check your e-mail status' });
  }
};

const requestCode = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('email').lean();
    if (!user?.email) return res.status(400).json({ success: false, message: 'No e-mail on this account' });
    if (await isVerified(user._id)) return res.json({ success: true, verified: true });

    const row = await EmailVerification.findOne({ user: user._id }).lean();
    if (row?.sentAt && Date.now() - row.sentAt.getTime() < COOLDOWN_MS) {
      return res.status(429).json({ success: false, message: 'Please wait a minute before asking again' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    await EmailVerification.updateOne(
      { user: user._id },
      {
        $set: {
          email: user.email,
          codeHash: hashCode(user._id, code),
          expiresAt: new Date(Date.now() + TTL_MS),
          sentAt: new Date(),
          attempts: 0,
          verifiedAt: null,
        },
      },
      { upsert: true }
    );

    if (!(await sendCode(user.email, code))) {
      return res.status(503).json({ success: false, message: 'E-mail is not available right now' });
    }
    return res.json({ success: true, sent: true });
  } catch (err) {
    console.error('[Verify] send failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not send the code' });
  }
};

const confirmCode = async (req, res) => {
  try {
    const code = req.body?.code;
    const fail = () => res.status(400).json({ success: false, message: 'Invalid or expired code' });
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return fail();

    const user = await User.findById(req.user._id).select('email').lean();
    // Count the attempt first, atomically, so parallel guesses cannot exceed the limit.
    const row = await EmailVerification.findOneAndUpdate(
      { user: req.user._id, email: user?.email, expiresAt: { $gt: new Date() }, attempts: { $lt: MAX_ATTEMPTS } },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' }
    ).lean();
    if (!row?.codeHash) return fail();

    const given = Buffer.from(hashCode(req.user._id, code));
    const stored = Buffer.from(row.codeHash);
    if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) return fail();

    await EmailVerification.updateOne(
      { _id: row._id },
      { $set: { verifiedAt: new Date(), codeHash: null } }
    );
    return res.json({ success: true, verified: true });
  } catch (err) {
    console.error('[Verify] confirm failed:', err.message);
    return res.status(500).json({ success: false, message: 'Could not verify the code' });
  }
};

module.exports = { isVerified, status, requestCode, confirmCode };

// ═══ END OF FILE: backend/services/emailVerifyService.js ═══