/**
 * File: scripts/fix-live.mjs
 * Purpose: Makes live streaming produce video. Run after fix-admin.mjs, from the
 *   project root: node scripts/fix-live.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, () => replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved.`);
  pending.set(file, next);
};

const SERVER = "backend/streaming-server.js";
const WATCH = "frontend/src/pages/LiveWatch.jsx";
const STUDIO = "frontend/src/pages/LiveStream.jsx";

/* Video processing now waits for the stream key check to finish. Still fails closed. */
change(SERVER,
  "    const playbackId = playbackByKey.get(streamKey);\n    if (!validatedPublishers.has(streamKey) || !playbackId) {",
  `    // prePublish reads the database, and the server does not wait for it.
    for (let i = 0; i < 100 && validatedPublishers.get(streamKey) !== session; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }

    const playbackId = playbackByKey.get(streamKey);
    if (validatedPublishers.get(streamKey) !== session || !playbackId) {`,
  "the server does not wait for it");

/* Watch page: play by the public playback id, never by the secret stream key. */
change(WATCH, "data = { ...data, ...joined?.data.live };",
  `const { streamKey, rtmpUrl } = data;
          data = { ...data, ...joined?.data.live };
          if (data.isHost) Object.assign(data, { streamKey, rtmpUrl });`,
  "if (data.isHost) Object.assign");
change(WATCH, 's.on("stream:started", ({ startedAt }) => patch({ status: "live", startedAt }));',
  's.on("stream:started", ({ startedAt, playbackId }) => patch({ status: "live", startedAt, playbackId }));',
  "patch({ status: \"live\", startedAt, playbackId })");
change(WATCH, "{isLive && live.streamKey ? (", "{isLive && live.playbackId ? (", "{isLive && live.playbackId ? (");
change(WATCH, "/live/${live.streamKey}/index.m3u8", "/live/${live.playbackId}/index.m3u8", "/live/${live.playbackId}/index.m3u8");

/* Studio preview pointed at a port nothing listens on. */
change(STUDIO, /setPreviewUrl\(live\.hlsUrl \|\| `[^`]*`\);/,
  "setPreviewUrl(`${NARRA_API}/live/${live.playbackId}/index.m3u8`);",
  "${NARRA_API}/live/${live.playbackId}");
if (!read(STUDIO).includes("import { NARRA_API }")) {
  pending.set(STUDIO, read(STUDIO).replace(/^import /m, 'import { NARRA_API } from "../apiBase";\nimport '));
}

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log(`Live streaming fixed (${pending.size} files). Restart the backend and the frontend.`);

// ═══ END OF FILE: scripts/fix-live.mjs ═══