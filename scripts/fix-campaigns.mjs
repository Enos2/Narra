/**
 * File: scripts/fix-campaigns.mjs
 * Purpose: Stores ad images and videos in Cloudinary (the server's disk is
 *   wiped on each deploy) and sends an ad back for approval when its media is
 *   replaced. Run from the project root: node scripts/fix-campaigns.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved. Send me this message.`);
  pending.set(file, next);
};

const ROUTES = "backend/routes/promotionRoutes.js";
const CONTROLLER = "backend/controllers/promotionController.js";

pending.set("backend/middleware/campaignMedia.js", `/**
 * File: backend/middleware/campaignMedia.js
 * Purpose: Moves uploaded ad files from local disk to Cloudinary and records
 *   the permanent address on each file as \`url\`.
 */

'use strict';

const fs = require('fs/promises');
const cloudinary = require('cloudinary').v2;
require('../utils/cloudinaryAssets'); // applies the account settings

const upload = (file) =>
  new Promise((resolve, reject) => {
    const video = file.mimetype.startsWith('video/');
    const send = video ? cloudinary.uploader.upload_large : cloudinary.uploader.upload;
    send.call(
      cloudinary.uploader,
      file.path,
      { folder: 'narra/campaigns', resource_type: video ? 'video' : 'image', chunk_size: 20 * 1024 * 1024 },
      (err, result) => (err || !result?.secure_url ? reject(err || new Error('Upload failed')) : resolve(result.secure_url))
    );
  });

module.exports = async (req, res, next) => {
  const files = Object.values(req.files || {}).flat();
  try {
    for (const file of files) file.url = await upload(file);
    return next();
  } catch (err) {
    console.error('[Campaign media]', err.message);
    return res.status(502).json({ success: false, message: 'Could not store the file. Please try again.' });
  } finally {
    await Promise.all(files.map((file) => fs.unlink(file.path).catch(() => {})));
  }
};
`);

change(ROUTES, "const User       = require('../models/User');\n",
  "const User       = require('../models/User');\nconst campaignMedia = require('../middleware/campaignMedia');\n", "campaignMedia = require");
change(ROUTES, /uploadMiddleware, controller\./g, "uploadMiddleware, campaignMedia, controller.", "uploadMiddleware, campaignMedia,");

change(CONTROLLER, /`\/uploads\/campaigns\/(videos|images)\/\$\{req\.files\.(video|image|thumbnail)\[0\]\.filename\}`/g,
  (_all, folder, field) => `req.files.${field}[0].url || \`/uploads/campaigns/${folder}/\${req.files.${field}[0].filename}\``,
  "[0].url ||");
change(CONTROLLER, "if (major.some(f => req.body[f] !== undefined)) {",
  "if (major.some(f => req.body[f] !== undefined) || req.files?.video || req.files?.image || req.files?.thumbnail) {",
  "|| req.files?.video ||");

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log("Campaign media fixed. Restart the backend.");

// ═══ END OF FILE: scripts/fix-campaigns.mjs ═══