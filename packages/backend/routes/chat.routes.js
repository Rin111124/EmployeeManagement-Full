const express = require('express');
const chatController = require('../controllers/chat.controller');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { MANAGEMENT_ROLES } = require('../constants/roles');
const { chatSyncLimiter } = require('../middlewares/rateLimit.middleware');
const validate = require('../middlewares/validate.middleware');
const {
    idParamSchema,
    memberParamSchema,
    reactionParamSchema,
    createDirectSchema,
    createGroupSchema,
    sendMessageSchema,
    listMessagesQuerySchema,
    markDeliveredSchema,
    searchMessagesQuerySchema,
    addMembersSchema,
    updateGroupSchema,
    reactionSchema,
} = require('../validators/chat.validator');

const router = express.Router();

router.use(authenticate);

router.get('/', chatController.listConversations);
router.get('/colleagues', chatController.listColleagues);
router.post(
    '/sync-org-groups',
    authorize(...MANAGEMENT_ROLES),
    chatSyncLimiter,
    chatController.syncOrgChatGroups
);
router.post('/direct', validate(createDirectSchema), chatController.createDirectConversation);
router.post('/group', validate(createGroupSchema), chatController.createGroupConversation);

router.get('/:id', validate(idParamSchema, 'params'), chatController.getConversation);
router.patch(
    '/:id',
    validate(idParamSchema, 'params'),
    validate(updateGroupSchema),
    chatController.updateGroup
);

router.get(
    '/:id/messages/search',
    validate(idParamSchema, 'params'),
    validate(searchMessagesQuerySchema, 'query'),
    chatController.searchMessages
);
router.get(
    '/:id/messages',
    validate(idParamSchema, 'params'),
    validate(listMessagesQuerySchema, 'query'),
    chatController.listMessages
);
router.post(
    '/:id/messages',
    validate(idParamSchema, 'params'),
    validate(sendMessageSchema),
    chatController.sendMessage
);
router.post(
    '/:id/messages/:messageId/reactions',
    validate(reactionParamSchema, 'params'),
    validate(reactionSchema),
    chatController.toggleReaction
);

router.post(
    '/:id/members',
    validate(idParamSchema, 'params'),
    validate(addMembersSchema),
    chatController.addGroupMembers
);
router.delete(
    '/:id/members/:memberId',
    validate(memberParamSchema, 'params'),
    chatController.removeGroupMember
);

router.post('/:id/read', validate(idParamSchema, 'params'), chatController.markAsRead);
router.post(
    '/:id/delivered',
    validate(idParamSchema, 'params'),
    validate(markDeliveredSchema),
    chatController.markAsDelivered
);

module.exports = router;

