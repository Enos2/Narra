/**
 * File: scripts/fix-block.mjs
 * Purpose: Blocking now also covers comments, comment edits, message edits and
 *   live chat. Run from the project root: node scripts/fix-block.mjs
 *   Safe to run more than once. Nothing is saved unless every change applies.
 */

import fs from "node:fs";

const pending = new Map();
const read = (f) => pending.get(f) ?? fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");
const change = (file, find, replace, done) => {
  const text = read(file);
  if (text.includes(done)) return;
  const next = text.replace(find, replace);
  if (next === text) throw new Error(`Could not update ${file} (looking for ${find}). Nothing was saved.`);
  pending.set(file, next);
};

const COMMENTS = "backend/routes/commentRoutes.js";
const MESSAGES = "backend/routes/messageRoutes.js";
const SOCKET = "backend/socket/socketServer.js";

/* Comments: check the video's creator, and the person being replied to. */
change(COMMENTS, "const Video = require('../models/Video');\n",
  `const Video = require('../models/Video');
const { blockGuard } = require('../services/blockService');

const OBJECT_ID = /^[a-f\\d]{24}$/i;
const creatorOf = async (videoId) =>
  OBJECT_ID.test(videoId) ? (await Video.findById(videoId).select('creator').lean())?.creator : null;
const authorOf = async (commentId) =>
  OBJECT_ID.test(commentId || '') ? (await Comment.findById(commentId).select('user').lean())?.user : null;

const guardVideoOwner = blockGuard((req) => creatorOf(req.params.videoId));
const guardReplyTarget = blockGuard((req) => authorOf(req.body?.parentCommentId));
const guardCommentEdit = blockGuard(async (req) => {
  if (!OBJECT_ID.test(req.params.commentId)) return null;
  const comment = await Comment.findById(req.params.commentId).select('video').lean();
  return comment ? creatorOf(String(comment.video)) : null;
});
`, "guardVideoOwner");
change(COMMENTS, "router.post('/:videoId', protect, async", "router.post('/:videoId', protect, guardVideoOwner, guardReplyTarget, async", "protect, guardVideoOwner,");
change(COMMENTS, "router.put('/:commentId', protect, async", "router.put('/:commentId', protect, guardCommentEdit, async", "protect, guardCommentEdit,");

/* Editing an old message must not be a way round a block. */
change(MESSAGES, "// All message routes require authentication",
  `const Message = require('../models/Message');

const guardEdit = blockGuard(async (req) => {
  if (req.actor.model !== 'User' || !/^[a-f\\d]{24}$/i.test(req.params.messageId)) return null;
  const message = await Message.findById(req.params.messageId).select('conversationId conversation').lean();
  const id = message?.conversationId || message?.conversation;
  const conversation = id && (await Conversation.findById(id).select('participants').lean());
  return conversation?.participants.find((p) => String(p.participantId) !== String(req.actor.id))?.participantId;
});

// All message routes require authentication`, "const guardEdit");
change(MESSAGES, /router\.put\('\/:messageId',\s+ctrl\.editMessage\);/, "router.put('/:messageId',    guardEdit, ctrl.editMessage);", "guardEdit, ctrl.editMessage");

/* Live chat. Admins and the host are never affected. */
change(SOCKET, "const { evaluateAccess } = require('../utils/liveAccess');\n",
  "const { evaluateAccess } = require('../utils/liveAccess');\nconst { isBlockedBetween } = require('../services/blockService');\n",
  "isBlockedBetween }");
change(SOCKET, /        const isHost = String\(meta\.host\) === String\(actor\.id\);\n(?=        if \(meta\.chatSlowMode)/,
  `        const isHost = String(meta.host) === String(actor.id);
        if (!isHost && !socket.data.isAdmin && (await isBlockedBetween(actor.id, meta.host))) {
          return socket.emit('live:chat:error', {
            liveId,
            code: 'BLOCKED',
            message: 'You cannot chat in this stream.',
          });
        }
`, "code: 'BLOCKED'");

for (const [file, text] of pending) fs.writeFileSync(file, text);
console.log(`Blocking updated in ${pending.size} files. Restart the backend.`);

// ═══ END OF FILE: scripts/fix-block.mjs ═══