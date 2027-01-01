/**
 * File: scripts/fix-report-alerts.mjs
 * Purpose: Senior admins get a notification when a new report arrives. Run from
 *   the project root: node scripts/fix-report-alerts.mjs
 *   Safe to run more than once.
 */

import fs from "node:fs";

const file = "backend/routes/reportRoutes.js";
let text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

if (text.includes("const alertAdmins")) {
  console.log("Already added.");
} else {
  const importAt = "const { protect } = require('../middleware/authMiddleware');\n";
  const after = "  return res.status(201).json({ success: true });\n";
  if (!text.includes(importAt) || !text.includes(after)) throw new Error("reportRoutes.js is not what was expected.");

  text = text
    .replace(importAt, `${importAt}const NotificationService = require('../services/notificationService');

/** Tell senior admins. A failed alert never loses the report itself. */
const alertAdmins = async (urgent) => {
  try {
    const admins = await User.find({ role: { $in: ['superadmin', 'platformadmin'] }, adminDeactivated: { $ne: true } })
      .select('_id')
      .limit(50)
      .lean();
    await Promise.all(admins.map((admin) => NotificationService.createNotification({
      userId: admin._id,
      type: 'moderation',
      title: urgent ? 'URGENT: child safety report' : 'New report to review',
      message: 'Open Admin, then Insights, then Reports.',
      link: { url: '/admin/insights', text: 'Review' },
    })));
  } catch (err) {
    console.error('[Report] could not alert admins:', err.message);
  }
};
`)
    .replace(after, `  await alertAdmins(reason === 'minor_safety');\n${after}`);
  fs.writeFileSync(file, text);
  console.log("Report alerts added. Restart the backend.");
}

// ═══ END OF FILE: scripts/fix-report-alerts.mjs ═══