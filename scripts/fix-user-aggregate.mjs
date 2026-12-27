/**
 * File: scripts/fix-user-aggregate.mjs
 * Purpose: Stops User.aggregate() crashing ("this.getOptions is not a function").
 *   Run from the project root: node scripts/fix-user-aggregate.mjs
 */

import fs from "node:fs";

const file = "backend/models/User.js";
const broken = /(UserSchema\.pre\('aggregate', function\(next\) \{\s*if \()this\.getOptions\(\)\.includeDeleted/;
const text = fs.readFileSync(file, "utf8");

if (text.includes("this.options?.includeDeleted")) {
  console.log("Already fixed.");
} else if (!broken.test(text)) {
  throw new Error("Could not find the aggregate hook in backend/models/User.js.");
} else {
  fs.writeFileSync(file, text.replace(broken, "$1this.options?.includeDeleted"));
  console.log("Fixed. Restart the backend.");
}

// ═══ END OF FILE: scripts/fix-user-aggregate.mjs ═══