/**
 * File: scripts/fix-mobile-admin.mjs
 * Purpose: Stops wide admin tables spilling off phone screens; they scroll
 *   sideways inside the page instead. Run from the project root:
 *   node scripts/fix-mobile-admin.mjs
 */

import fs from "node:fs";

const file = "frontend/src/components/AdminLayout.css";
const marker = "/* narra: wide admin pages scroll inside the content area */";
const css = `
${marker}
.admin-main { min-width: 0; }
.admin-content { min-width: 0; max-width: 100%; overflow-x: auto; }
@media (max-width: 768px) {
  .admin-main { max-width: 100vw; }
}
`;

if (fs.readFileSync(file, "utf8").includes(marker)) {
  console.log("Already fixed.");
} else {
  fs.appendFileSync(file, css);
  console.log("Fixed. Refresh the admin page.");
}

// ═══ END OF FILE: scripts/fix-mobile-admin.mjs ═══