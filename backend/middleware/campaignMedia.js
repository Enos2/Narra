/**
 * File: backend/middleware/campaignMedia.js
 * Purpose: Moves uploaded ad files from local disk to Cloudinary and records
 *   the permanent address on each file as `url`.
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
