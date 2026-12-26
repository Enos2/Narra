/**
 * File: backend/scripts/makeAdmin.js
 * Purpose: Make an existing account a super admin. The password stays the same.
 *   Usage (from backend): node scripts/makeAdmin.js you@example.com
 */

'use strict';

const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../models/User');

const run = async () => {
  const email = (process.argv[2] || '').trim().toLowerCase();
  if (!email) throw new Error('Give the account e-mail, e.g. node scripts/makeAdmin.js you@example.com');

  await mongoose.connect(process.env.MONGODB_URI || process.env.MONGO_URI);
  const result = await User.updateOne({ email }, { $set: { role: 'superadmin', adminDeactivated: false } });
  if (!result.matchedCount) throw new Error('No account has that e-mail.');
  console.log(`${email} is now a super admin. Sign out and sign in again.`);
};

run()
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());

// ═══ END OF FILE: backend/scripts/makeAdmin.js ═══