/**
 * File: scripts/fix-cors.mjs
 * Purpose: Always allow the local frontend, except on Render (production).
 *   Run from the project root: node scripts/fix-cors.mjs
 */

import fs from "node:fs";

const file = "backend/server.js";
const marker = "const allowedOrigins = [";
const added = "\n  ...(process.env.RENDER ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']),";

const text = fs.readFileSync(file, "utf8");

if (text.includes(added.trim())) {
  console.log("Already fixed.");
} else if (!text.includes(marker)) {
  throw new Error("Could not find the CORS list in backend/server.js.");
} else {
  fs.writeFileSync(file, text.replace(marker, marker + added));
  console.log("Fixed. Now restart the backend.");
}

// ═══ END OF FILE: scripts/fix-cors.mjs ═══