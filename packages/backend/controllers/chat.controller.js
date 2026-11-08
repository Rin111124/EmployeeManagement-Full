const chatService = require('../services/chat.service');
const auditService = require('../services/audit.service');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');

function getEmployeeId(user) {
    return user?.employee_id?._id || user?.employee_id;
}

const listConversations = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversations = await chatService.listConversations(employeeId);
    res.json({
        success: true,
        data: conversations,
    });
});

const getConversation = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.getConversation(req.params.id, employeeId);
    res.json({
        success: true,
        data: conversation,
    });
});

const createDirectConversation = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.createDirectConversation(
        employeeId,
        req.body.recipient_employee_id,
        { userId: req.user._id }
    );

    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.CONVERSATION_CREATE,
        target: { type: 'Conversation', id: conversation._id },
        metadata: { type: 'direct', recipient: req.body.recipient_employee_id },
        req,
    }).catch(() => {});

    res.status(201).json({
        success: true,
        message: 'Bắt đầu cuộc trò chuyện thành công',
        data: conversation,
    });
});

const createGroupConversation = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.createGroupConversation(
        employeeId,
        req.body,
        { userId: req.user._id }
    );

    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.CONVERSATION_CREATE,
        target: { type: 'Conversation', id: conversation._id },
        metadata: { type: 'group', title: req.body.title },
        req,
    }).catch(() => {});

    res.status(201).json({
        success: true,
        message: 'Tạo nhóm chat thành công',
        data: conversation,
    });
});

const listMessages = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const messages = await chatService.listMessages(req.params.id, employeeId, req.query);
    res.json({
        success: true,
        data: messages,
    });
});

const sendMessage = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const message = await chatService.sendMessage(
        req.params.id,
        employeeId,
        req.body,
        { userId: req.user._id }
    );

    res.status(201).json({
        success: true,
        message: 'Đã gửi tin nhắn',
        data: message,
    });
});

const markAsRead = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const result = await chatService.markAsRead(req.params.id, employeeId);
    res.json({
        success: true,
        data: result,
    });
});

const markAsDelivered = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const result = await chatService.markAsDelivered(
        req.params.id,
        employeeId,
        req.body
    );
    res.json({
        success: true,
        data: result,
    });
});

const searchMessages = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const result = await chatService.searchMessages(
        req.params.id,
        employeeId,
        req.query
    );
    res.json({
        success: true,
        data: result,
    });
});

const addGroupMembers = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.addGroupMembers(
        req.params.id,
        employeeId,
        req.body,
        { userId: req.user._id }
    );
    res.json({
        success: true,
        message: 'Thêm thành viên vào nhóm thành công',
        data: conversation,
    });
});

const removeGroupMember = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.removeGroupMember(
        req.params.id,
        employeeId,
        req.params.memberId,
        { userId: req.user._id }
    );
    res.json({
        success: true,
        message: 'Đã xóa thành viên khỏi nhóm',
        data: conversation,
    });
});

const updateGroup = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const conversation = await chatService.updateGroup(
        req.params.id,
        employeeId,
        req.body,
        { userId: req.user._id }
    );
    res.json({
        success: true,
        message: 'Cập nhật thông tin nhóm thành công',
        data: conversation,
    });
});

const toggleReaction = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên', 400);
    }

    const message = await chatService.toggleReaction(
        req.params.id,
        employeeId,
        req.params.messageId,
        req.body.emoji
    );
    res.json({
        success: true,
        data: message,
    });
});

const listColleagues = asyncHandler(async (req, res) => {
    const employeeId = getEmployeeId(req.user);
    const colleagues = await chatService.listColleagues(employeeId);
    res.json({
        success: true,
        data: colleagues,
    });
});

const syncOrgChatGroups = asyncHandler(async (req, res) => {
    const result = await chatService.syncOrganizationChatGroups({ userId: req.user?._id });
    await auditService.logAction({
        userId: req.user?._id,
        action: AUDIT_ACTIONS.CONVERSATION_SYNC_ORG_GROUPS,
        target: { type: 'OrganizationUnit', id: 'ALL' },
        metadata: {
            synced_groups_count: Array.isArray(result) ? result.length : 0,
            ip: req.ip,
        },
        req,
    });
    res.json({
        success: true,
        message: 'Đã tự động đồng bộ tất cả nhóm chat theo phòng, ban, tổ, chuyền sản xuất thành công',
        data: result,
    });
});

module.exports = {
    listConversations,
    getConversation,
    createDirectConversation,
    createGroupConversation,
    listMessages,
    sendMessage,
    markAsRead,
    markAsDelivered,
    searchMessages,
    addGroupMembers,
    removeGroupMember,
    updateGroup,
    toggleReaction,
    listColleagues,
    syncOrgChatGroups,
};

