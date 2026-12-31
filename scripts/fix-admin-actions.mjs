/**
 * File: scripts/fix-admin-actions.mjs
 * Purpose: Repairs "Create Admin" and saves the age rating and genre chosen when
 *   approving a video. Run from the project root:
 *   node scripts/fix-admin-actions.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, () => replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved. Send me this message.`);
  pending.set(file, next);
};

/* 1. The form posted to an address that does not exist. */
change("frontend/src/pages/Admin/CreateAdmin.jsx", "/api/admin/admins/create`", "/api/admin/admins`", "/api/admin/admins`");

/* The server never set the fields every user record requires. */
change("backend/controllers/adminController.js", "    const newAdmin = new User({\n      name,\n",
  `    const [firstName, ...rest] = String(name).trim().split(/\\s+/);
    const base = email.split('@')[0].toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'admin';
    let username = base.length >= 3 ? base : \`\${base}_admin\`;
    while (await User.exists({ username })) username = \`\${base}_\${Math.floor(1000 + Math.random() * 9000)}\`;

    const newAdmin = new User({
      username,
      firstName,
      lastName: rest.join(' ') || 'Admin',
`, "      username,\n      firstName,\n");

/* 2. The rating and genre had nowhere to be saved. */
pending.set("backend/routes/videoClassifyRoutes.js", `/**
 * File: backend/routes/videoClassifyRoutes.js
 * Purpose: Lets senior admins set a video's age rating and genre.
 *   Mounted at /api/admin/videos.
 */

'use strict';

const express = require('express');
const router = express.Router();
const Video = require('../models/Video');
const { protect } = require('../middleware/authMiddleware');

const SENIOR = ['superadmin', 'platformadmin'];
const RATINGS = ['G', 'PG', '13+', '16+', '18+'];

router.put('/:id/classify', protect, async (req, res) => {
  try {
    if (!SENIOR.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Senior admin access required' });
    }
    const { ageRating, genre } = req.body || {};
    const genres = Array.isArray(genre)
      ? genre.filter((g) => typeof g === 'string' && g.trim()).map((g) => g.trim().slice(0, 40)).slice(0, 10)
      : [];
    if (!/^[a-f\\d]{24}$/i.test(req.params.id) || !RATINGS.includes(ageRating) || !genres.length) {
      return res.status(400).json({ success: false, message: 'Choose an age rating and at least one genre' });
    }
    const video = await Video.findByIdAndUpdate(
      req.params.id,
      { $set: { ageRating, genre: genres } },
      { returnDocument: 'after', runValidators: true }
    ).select('ageRating genre');
    if (!video) return res.status(404).json({ success: false, message: 'Video not found' });
    return res.json({ success: true, video });
  } catch (err) {
    console.error('[Classify]', err.message);
    return res.status(400).json({ success: false, message: 'Could not save that rating or genre' });
  }
});

module.exports = router;

// ═══ END OF FILE: backend/routes/videoClassifyRoutes.js ═══
`);
change("backend/server.js", "app.use('/api/admin', adminRoutes);",
  "app.use('/api/admin/videos', require('./routes/videoClassifyRoutes'));\napp.use('/api/admin', adminRoutes);",
  "videoClassifyRoutes");

/* 3. Do not approve if the rating could not be saved. */
change("frontend/src/pages/Admin/AdminVideoApprovals.jsx", /await fetch\(`\$\{baseUrl\}\/api\/admin\/videos\/\$\{approvingVideo\._id\}\/classify`,\{[\s\S]*?\}\);\n/,
  `const classified = await fetch(\`\${baseUrl}/api/admin/videos/\${approvingVideo._id}/classify\`,{
        method:"PUT", headers:{Authorization:\`Bearer \${token}\`,"Content-Type":"application/json"},
        body:JSON.stringify({ageRating:approvalData.ageRating,genre:approvalData.genre})
      });
      if (!classified.ok) throw new Error((await classified.json().catch(() => ({}))).message || "Could not save the rating");
`, "if (!classified.ok)");

/* 4. Admin sign-ins on the normal page were rejected by the audit log. */
change("backend/controllers/authController.js", "actionLabel: 'Admin Login (user page)',", "actionLabel: 'Admin Login',", "actionLabel: 'Admin Login',\n        description: `Admin ${user.email} logged in from the user");
change("backend/controllers/adminController.js", "if (admin.adminActions) {", "if (admin.adminActions && typeof admin.save === 'function') {", "typeof admin.save === 'function'");

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log("Admin actions fixed. Restart the backend and the frontend.");

// ═══ END OF FILE: scripts/fix-admin-actions.mjs ═══