/**
 * File: scripts/fix-hold.mjs
 * Purpose: Shows creators the earnings still on hold, and documents the hold
 *   setting. Run from the project root: node scripts/fix-hold.mjs
 *   Safe to run more than once.
 */

import fs from "node:fs";

const PAGE = "frontend/src/pages/Wallet.jsx";
const ENV = "backend/.env.example";

const page = fs.readFileSync(PAGE, "utf8").replace(/\r\n/g, "\n");
if (!page.includes("wd?.clearing > 0")) {
  const marker = "            {/* ---------- result of the withdrawal just started ---------- */}";
  if (!page.includes(marker)) throw new Error("Could not find the balances section in Wallet.jsx.");
  fs.writeFileSync(PAGE, page.replace(marker, `            {wd?.clearing > 0 && (
              <div className="wlt-alert wlt-alert-info" role="status">
                <strong>{formatKes(wd.clearing)} is still on hold.</strong>
                <p>
                  Earnings can be withdrawn {wd.holdDays} days after each sale or tip.
                  {wd.clearsAt && \` The next amount clears on \${new Date(wd.clearsAt).toLocaleDateString("en-KE", { day: "numeric", month: "long" })}.\`}
                </p>
              </div>
            )}

${marker}`));
  console.log("Updated Wallet.jsx");
}

if (!fs.readFileSync(ENV, "utf8").includes("WITHDRAW_EARNINGS_HOLD_DAYS=")) {
  fs.appendFileSync(ENV, `
# Days after a sale or tip before the money can be withdrawn (0 = no hold, max 60).
# A hold gives you time to spot someone paying themselves from a second account.
WITHDRAW_EARNINGS_HOLD_DAYS=7
`);
  console.log("Updated .env.example");
}
console.log("Done. Add WITHDRAW_EARNINGS_HOLD_DAYS=7 to backend/.env and to Render.");

// ═══ END OF FILE: scripts/fix-hold.mjs ═══