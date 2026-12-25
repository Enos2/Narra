/**
 * File: backend/scripts/smokeCheck.js
 * Purpose: Loads every model, util, middleware, service, controller and route to
 *   catch startup crashes (missing file, syntax error, undefined route handler)
 *   before deploying. Needs no database. Run with: npm run check
 */

'use strict';

const fs = require('fs');
const path = require('path');

// Dummy values so modules that read them at load time do not stop the check.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'smoke-check-only-not-a-real-secret-0123456789';
for (const name of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']) {
  process.env[name] = process.env[name] || 'smoke-check';
}

const root = path.join(__dirname, '..');
const folders = ['models', 'utils', 'middleware', 'services', 'controllers', 'routes'];
let loaded = 0;
const failures = [];

for (const folder of folders) {
  const dir = path.join(root, folder);
  if (!fs.existsSync(dir)) continue;
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort()) {
    try {
      require(path.join(dir, file));
      loaded += 1;
    } catch (err) {
      failures.push(`${folder}/${file}: ${err.message.split('\n')[0]}`);
    }
  }
}

console.log(`Loaded ${loaded} files, ${failures.length} failed.`);
failures.forEach((f) => console.log(`  FAIL ${f}`));
process.exit(failures.length ? 1 : 0);

// ═══ END OF FILE: backend/scripts/smokeCheck.js ═══