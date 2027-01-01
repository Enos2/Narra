/**
 * File: scripts/fix-admin-delete.mjs
 * Purpose: Makes Delete user / Delete admin work, and lets admins moderate
 *   accounts that have old or incomplete details. Run from the project root:
 *   node scripts/fix-admin-delete.mjs
 *   Safe to run more than once.
 */

import fs from "node:fs";

const SERVER = "backend/server.js";
const ADMIN = "backend/controllers/adminController.js";
const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

/* A request without a body must not crash the code that reads it. */
let server = read(SERVER);
const parser = "app.use(express.urlencoded({ extended: true, limit: '1mb' }));\n";
if (!server.includes("req.body ??= {};")) {
  if (!server.includes(parser)) throw new Error("Could not find the body parser in backend/server.js.");
  server = server.replace(parser, `${parser}// Express 5 leaves req.body undefined when nothing is sent (most DELETE requests).
app.use((req, _res, next) => {
  req.body ??= {};
  next();
});
`);
  fs.writeFileSync(SERVER, server);
}

/* Banning or deleting checks only the fields being changed. */
const admin = read(ADMIN);
const next = admin.replace(/await (user|targetUser|targetAdmin)\.save\(\)/g, "await $1.save({ validateModifiedOnly: true })");
if (next !== admin) fs.writeFileSync(ADMIN, next);

console.log("Admin delete and moderation fixed. Restart the backend.");

// ═══ END OF FILE: scripts/fix-admin-delete.mjs ═══