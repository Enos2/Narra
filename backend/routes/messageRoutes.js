/**
 * File: backend/routes/messageRoutes.js
 * Purpose: Direct messaging routes for users and admins, plus admin moderation.
 *   User-to-user messages are refused when either side has blocked the other.
 */

const express = require('express');
const router  = express.Router();

const { protect, platformAdminOrHigher, superAdminOnly } = require('../middleware/authMiddleware');
const { resolveActor, userLaneOnly, adminLaneOnly }       = require('../middleware/messagingMiddleware');
const ctrl = require('../controllers/messageController');
const Conversation = require('../models/Conversation');
const { blockGuard } = require('../services/blockService');

const guardNewChat = blockGuard((req) =>
  req.actor.model === 'User' ? req.body?.recipientId : null
);

const guardReply = blockGuard(async (req) => {
  if (req.actor.model !== 'User' || !/^[a-f\d]{24}$/i.test(req.params.id)) return null;
  const conversation = await Conversation.findById(req.params.id).select('participants').lean();
  const other = conversation?.participants.find(
    (p) => String(p.participantId) !== String(req.actor.id)
  );
  return other?.participantId;
});

const Message = require('../models/Message');

const guardEdit = blockGuard(async (req) => {
  if (req.actor.model !== 'User' || !/^[a-f\d]{24}$/i.test(req.params.messageId)) return null;
  const message = await Message.findById(req.params.messageId).select('conversationId conversation').lean();
  const id = message?.conversationId || message?.conversation;
  const conversation = id && (await Conversation.findById(id).select('participants').lean());
  return conversation?.participants.find((p) => String(p.participantId) !== String(req.actor.id))?.participantId;
});

// All message routes require authentication + actor resolution
router.use(protect, resolveActor);

/* ── User-facing ── */
router.get('/search-users',  userLaneOnly, ctrl.searchUsers);
router.get('/search-admins', adminLaneOnly, ctrl.searchAdmins);

router.post('/conversations',        guardNewChat, ctrl.startConversation);
router.get('/conversations',         ctrl.listConversations);
router.get('/conversations/:id',     ctrl.getConversation);
router.post('/conversations/:id',    guardReply, ctrl.sendMessage);
router.put('/conversations/:id/read', ctrl.markAsRead);

router.put('/:messageId',    guardEdit, ctrl.editMessage);
router.delete('/:messageId', ctrl.deleteMessage); // body: { scope: 'me' | 'everyone' }

/* ── Admin moderation — platform admin + super admin ── */
router.get(
  '/admin/user-conversations',
  platformAdminOrHigher,
  ctrl.adminListUserConversations
);
router.get(
  '/admin/user-conversations/:id',
  platformAdminOrHigher,
  ctrl.adminGetUserConversation
);

/* ── Super admin only — view admin conversations ── */
router.get(
  '/admin/admin-conversations',
  superAdminOnly,
  ctrl.superAdminListAdminConversations
);
router.get(
  '/admin/admin-conversations/:id',
  superAdminOnly,
  ctrl.superAdminGetAdminConversation
);

module.exports = router;

// ═══ END OF FILE: backend/routes/messageRoutes.js ═══