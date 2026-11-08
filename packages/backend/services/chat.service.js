const { Conversation, Message, Employee, OrganizationUnit, Department, AuditLog } = require('../models');
const AppError = require('../utils/AppError');
const { AUDIT_ACTIONS } = require('../constants/auditActions');

function escapeRegex(str = '') {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function emitSocketEvent(room, event, data) {
    try {
        const socketManager = require('../utils/socket');
        const io = socketManager.getIo();
        if (io) {
            io.to(room).emit(event, data);
        }
    } catch (_err) {
        // Socket.IO may not be initialized in test runner
    }
}

async function listConversations(employeeId) {
    if (!employeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const conversations = await Conversation.find({
        'members.employee_id': employeeId,
    })
        .sort({ last_activity_at: -1 })
        .populate('members.employee_id', 'full_name employee_code position department contact avatar')
        .populate('leader_info.employee_id', 'full_name employee_code position department contact avatar')
        .populate('org_unit_id', 'name code type')
        .lean();

    // Calculate unread count for each conversation
    const formatted = await Promise.all(
        conversations.map(async (conv) => {
            const memberInfo = conv.members.find(
                (m) => String(m.employee_id?._id || m.employee_id) === String(employeeId)
            );
            const lastReadAt = memberInfo?.last_read_at || new Date(0);

            const unreadCount = await Message.countDocuments({
                conversation_id: conv._id,
                sender_id: { $ne: employeeId },
                createdAt: { $gt: lastReadAt },
            });

            let displayTitle = conv.title;
            let displaySubtitle = '';
            const isDirect = conv.type === 'direct';

            if (isDirect) {
                const otherMember = conv.members.find(
                    (m) => String(m.employee_id?._id || m.employee_id) !== String(employeeId)
                );
                if (otherMember?.employee_id) {
                    displayTitle = otherMember.employee_id.full_name || 'Đồng nghiệp';
                    displaySubtitle = `${otherMember.employee_id.position || 'Nhân viên'} • ${otherMember.employee_id.department || ''}`;
                }
            } else {
                if (conv.leader_info?.full_name) {
                    displaySubtitle = `👑 ${conv.leader_info.title || 'Trưởng nhóm'}: ${conv.leader_info.full_name} • ${conv.members.length} thành viên`;
                } else {
                    displaySubtitle = `${conv.members.length} thành viên${conv.org_unit_id?.name ? ` • ${conv.org_unit_id.name}` : ''}`;
                }
            }

            return {
                ...conv,
                display_title: displayTitle,
                display_subtitle: displaySubtitle,
                unread_count: unreadCount,
            };
        })
    );

    return formatted;
}

async function getConversation(conversationId, employeeId) {
    if (!employeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const conversation = await Conversation.findById(conversationId)
        .populate('members.employee_id', 'full_name employee_code position department contact avatar')
        .populate('leader_info.employee_id', 'full_name employee_code position department contact avatar')
        .populate('org_unit_id', 'name code type');

    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    const isMember = conversation.members.some(
        (m) => String(m.employee_id?._id || m.employee_id) === String(employeeId)
    );

    if (!isMember) {
        throw new AppError('Bạn không có quyền truy cập cuộc hội thoại này', 403);
    }

    return conversation;
}

async function createDirectConversation(senderEmployeeId, recipientEmployeeId, userContext = {}) {
    if (!senderEmployeeId || !recipientEmployeeId) {
        throw new AppError('Cả người gửi và người nhận đều bắt buộc', 400);
    }

    if (String(senderEmployeeId) === String(recipientEmployeeId)) {
        throw new AppError('Không thể tạo cuộc trò chuyện với chính mình', 400);
    }

    const recipient = await Employee.findById(recipientEmployeeId);
    if (!recipient) {
        throw new AppError('Không tìm thấy thông tin đồng nghiệp nhận tin', 404);
    }

    // Check if a direct conversation already exists between these 2 employees
    const existing = await Conversation.findOne({
        type: 'direct',
        $and: [
            { 'members.employee_id': senderEmployeeId },
            { 'members.employee_id': recipientEmployeeId },
        ],
    })
        .populate('members.employee_id', 'full_name employee_code position department')
        .populate('org_unit_id', 'name code type');

    if (existing) {
        return existing;
    }

    const conversation = await Conversation.create({
        type: 'direct',
        created_by: senderEmployeeId,
        members: [
            { employee_id: senderEmployeeId, role: 'admin' },
            { employee_id: recipientEmployeeId, role: 'member' },
        ],
        last_activity_at: new Date(),
    });

    if (userContext.userId && AuditLog) {
        await AuditLog.create({
            action: AUDIT_ACTIONS.CONVERSATION_CREATE,
            actor_id: userContext.userId,
            target_id: conversation._id,
            target_type: 'Conversation',
            details: { type: 'direct', recipient_id: recipientEmployeeId },
        }).catch(() => {});
    }

    return Conversation.findById(conversation._id)
        .populate('members.employee_id', 'full_name employee_code position department')
        .populate('org_unit_id', 'name code type');
}

async function createGroupConversation(creatorEmployeeId, payload, userContext = {}) {
    if (!creatorEmployeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const { title, member_employee_ids = [], org_unit_id = null, avatar = null } = payload;
    if (!title || !title.trim()) {
        throw new AppError('Tên nhóm chat là bắt buộc', 400);
    }

    // Ensure uniqueness of member ids and include creator
    const uniqueIds = Array.from(new Set([String(creatorEmployeeId), ...member_employee_ids.map(String)]));
    if (uniqueIds.length < 2) {
        throw new AppError('Nhóm chat cần ít nhất 2 thành viên', 400);
    }

    // Verify all members exist
    const validEmployees = await Employee.find({ _id: { $in: uniqueIds } }).select('_id full_name');
    if (validEmployees.length !== uniqueIds.length) {
        throw new AppError('Một số thành viên được chọn không tồn tại', 400);
    }

    const creator = validEmployees.find((e) => String(e._id) === String(creatorEmployeeId));

    const members = uniqueIds.map((id) => ({
        employee_id: id,
        role: id === String(creatorEmployeeId) ? 'admin' : 'member',
        joined_at: new Date(),
        last_read_at: new Date(),
    }));

    const conversation = await Conversation.create({
        type: 'group',
        title: title.trim(),
        avatar: avatar || null,
        created_by: creatorEmployeeId,
        org_unit_id: org_unit_id || null,
        members,
        last_activity_at: new Date(),
        last_message: {
            content: `${creator?.full_name || 'Trưởng nhóm'} đã tạo nhóm ${title.trim()}`,
            sender_id: creatorEmployeeId,
            sender_name: 'Hệ thống',
            message_type: 'system',
            createdAt: new Date(),
        },
    });

    // Create system greeting message
    await Message.create({
        conversation_id: conversation._id,
        sender_id: creatorEmployeeId,
        content: `${creator?.full_name || 'Trưởng nhóm'} đã tạo nhóm chat "${title.trim()}".`,
        message_type: 'system',
        status: 'sent',
    });

    if (userContext.userId && AuditLog) {
        await AuditLog.create({
            action: AUDIT_ACTIONS.CONVERSATION_CREATE,
            actor_id: userContext.userId,
            target_id: conversation._id,
            target_type: 'Conversation',
            details: { type: 'group', title: title.trim(), members_count: members.length },
        }).catch(() => {});
    }

    // Notify all members via user rooms
    uniqueIds.forEach((id) => {
        emitSocketEvent(`user:${id}`, 'conversation:new', { conversation_id: conversation._id, title: conversation.title });
    });

    return Conversation.findById(conversation._id)
        .populate('members.employee_id', 'full_name employee_code position department')
        .populate('org_unit_id', 'name code type');
}

async function listMessages(conversationId, employeeId, query = {}) {
    await getConversation(conversationId, employeeId); // validates existence and membership

    const limit = Math.min(Number(query.limit || 50), 100);
    const filter = { conversation_id: conversationId };

    if (query.before) {
        filter.createdAt = { $lt: new Date(query.before) };
    }

    const messages = await Message.find(filter)
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('sender_id', 'full_name employee_code position contact avatar')
        .populate({
            path: 'reply_to',
            select: 'content sender_id message_type',
            populate: { path: 'sender_id', select: 'full_name employee_code' },
        })
        .populate('reactions.employee_id', 'full_name')
        .lean();

    return messages.reverse();
}

async function sendMessage(conversationId, senderEmployeeId, payload, _userContext = {}) {
    if (!senderEmployeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    const isMember = conversation.members.some(
        (m) => String(m.employee_id) === String(senderEmployeeId)
    );
    if (!isMember) {
        throw new AppError('Bạn không có quyền gửi tin nhắn vào cuộc hội thoại này', 403);
    }

    // Deduplication check: if client_message_id is provided, check if it already exists
    if (payload.client_message_id) {
        const existingMessage = await Message.findOne({
            conversation_id: conversationId,
            client_message_id: payload.client_message_id,
        })
            .populate('sender_id', 'full_name employee_code position contact avatar')
            .populate({
                path: 'reply_to',
                select: 'content sender_id message_type',
                populate: { path: 'sender_id', select: 'full_name' },
            })
            .lean();

        if (existingMessage) {
            return existingMessage;
        }
    }

    const sender = await Employee.findById(senderEmployeeId).select('full_name employee_code position');
    if (!sender) {
        throw new AppError('Không tìm thấy thông tin người gửi', 404);
    }

    // Verify reply_to if specified
    if (payload.reply_to) {
        const replyMsg = await Message.findOne({
            _id: payload.reply_to,
            conversation_id: conversationId,
        });
        if (!replyMsg) {
            payload.reply_to = null;
        }
    }

    const message = await Message.create({
        conversation_id: conversationId,
        sender_id: senderEmployeeId,
        client_message_id: payload.client_message_id || null,
        content: payload.content.trim(),
        message_type: payload.message_type || 'text',
        status: 'sent',
        reply_to: payload.reply_to || null,
        attachments: payload.attachments || [],
        read_by: [{ employee_id: senderEmployeeId, read_at: new Date() }],
    });

    // Update conversation metadata
    const now = new Date();
    conversation.last_message = {
        content: payload.content.trim(),
        sender_id: senderEmployeeId,
        sender_name: sender.full_name,
        message_type: payload.message_type || 'text',
        client_message_id: payload.client_message_id || null,
        createdAt: now,
    };
    conversation.last_activity_at = now;

    // Update sender's last_read_at
    const memberIndex = conversation.members.findIndex(
        (m) => String(m.employee_id) === String(senderEmployeeId)
    );
    if (memberIndex >= 0) {
        conversation.members[memberIndex].last_read_at = now;
    }

    await conversation.save();

    const populatedMessage = await Message.findById(message._id)
        .populate('sender_id', 'full_name employee_code position contact avatar')
        .populate({
            path: 'reply_to',
            select: 'content sender_id message_type',
            populate: { path: 'sender_id', select: 'full_name employee_code' },
        })
        .lean();

    // Emit real-time message to conversation room
    emitSocketEvent(`conversation:${conversationId}`, 'message:new', populatedMessage);

    // Emit conversation update to each member's personal room
    conversation.members.forEach((m) => {
        emitSocketEvent(`user:${m.employee_id}`, 'conversation:updated', {
            conversationId,
            last_message: conversation.last_message,
        });
    });

    return populatedMessage;
}

async function markAsDelivered(conversationId, employeeId, payload = {}) {
    const messageIds = Array.isArray(payload) ? payload : (payload?.message_ids || []);
    if (!employeeId || !Array.isArray(messageIds) || !messageIds.length) {
        return { success: false, delivered_count: 0, count: 0 };
    }

    const conversation = await Conversation.findById(conversationId).select('members');
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    const isMember = conversation.members.some(
        (m) => String(m.employee_id) === String(employeeId)
    );
    if (!isMember) {
        throw new AppError('Bạn không phải thành viên cuộc hội thoại này', 403);
    }

    const now = new Date();
    await Message.updateMany(
        {
            conversation_id: conversationId,
            _id: { $in: messageIds },
            sender_id: { $ne: employeeId },
            'delivered_to.employee_id': { $ne: employeeId },
        },
        {
            $push: { delivered_to: { employee_id: employeeId, delivered_at: now } },
            $set: { status: 'delivered' },
        }
    );

    emitSocketEvent(`conversation:${conversationId}`, 'message:delivered', {
        conversationId,
        employee_id: employeeId,
        message_ids: messageIds,
        delivered_at: now,
    });

    return { success: true, count: messageIds.length, delivered_count: messageIds.length };
}

async function markAsRead(conversationId, employeeId) {
    if (!employeeId) {
        throw new AppError('Employee profile required', 400);
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    const memberIndex = conversation.members.findIndex(
        (m) => String(m.employee_id) === String(employeeId)
    );
    if (memberIndex === -1) {
        throw new AppError('Bạn không phải thành viên cuộc hội thoại này', 403);
    }

    const now = new Date();
    conversation.members[memberIndex].last_read_at = now;
    await conversation.save();

    // Add read receipt and set status = 'read' for unread messages
    Message.updateMany(
        {
            conversation_id: conversationId,
            sender_id: { $ne: employeeId },
            'read_by.employee_id': { $ne: employeeId },
        },
        {
            $push: { read_by: { employee_id: employeeId, read_at: now } },
            $set: { status: 'read' },
        }
    ).catch(() => {});

    emitSocketEvent(`conversation:${conversationId}`, 'message:read', {
        conversationId,
        employee_id: employeeId,
        read_at: now,
    });

    emitSocketEvent(`conversation:${conversationId}`, 'conversation:read', {
        conversationId,
        employee_id: employeeId,
        read_at: now,
    });

    emitSocketEvent(`user:${employeeId}`, 'conversation:updated', {
        conversationId,
        unread_count: 0,
    });

    return { success: true, conversationId };
}

async function searchMessages(conversationId, employeeId, query = {}) {
    await getConversation(conversationId, employeeId); // validates membership

    const q = (query.q || '').trim();
    if (!q) {
        return { items: [], pagination: { total: 0, page: 1, limit: 30, totalPages: 0 } };
    }

    const limit = Math.min(Number(query.limit || 30), 100);
    const page = Math.max(Number(query.page || 1), 1);
    const skip = (page - 1) * limit;

    const regex = new RegExp(escapeRegex(q), 'i');
    const filter = {
        conversation_id: conversationId,
        content: regex,
        message_type: { $ne: 'system' },
    };

    const [items, total] = await Promise.all([
        Message.find(filter)
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .populate('sender_id', 'full_name employee_code position contact avatar')
            .populate({
                path: 'reply_to',
                select: 'content sender_id message_type',
                populate: { path: 'sender_id', select: 'full_name' },
            })
            .lean(),
        Message.countDocuments(filter),
    ]);

    return {
        items,
        pagination: {
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit),
        },
    };
}

async function addGroupMembers(conversationId, requesterEmployeeId, payload = {}, userContext = {}) {
    const newMemberEmployeeIds = Array.isArray(payload) ? payload : (payload?.member_employee_ids || []);
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    if (conversation.type !== 'group') {
        throw new AppError('Chỉ có thể thêm thành viên vào nhóm chat', 400);
    }

    const requesterMember = conversation.members.find(
        (m) => String(m.employee_id) === String(requesterEmployeeId)
    );
    if (!requesterMember || requesterMember.role !== 'admin') {
        throw new AppError('Chỉ quản trị viên nhóm mới có quyền thêm thành viên', 403);
    }

    const existingIds = new Set(conversation.members.map((m) => String(m.employee_id)));
    const idsToAdd = Array.from(new Set(newMemberEmployeeIds.map(String))).filter((id) => !existingIds.has(id));

    if (!idsToAdd.length) {
        throw new AppError('Tất cả nhân viên được chọn đã có trong nhóm', 400);
    }

    const validEmployees = await Employee.find({ _id: { $in: idsToAdd } }).select('_id full_name');
    if (validEmployees.length !== idsToAdd.length) {
        throw new AppError('Một số thành viên không tồn tại', 404);
    }

    const requester = await Employee.findById(requesterEmployeeId).select('full_name');
    const now = new Date();

    validEmployees.forEach((emp) => {
        conversation.members.push({
            employee_id: emp._id,
            role: 'member',
            joined_at: now,
            last_read_at: now,
        });
    });

    const addedNames = validEmployees.map((e) => e.full_name).join(', ');
    const systemContent = `${requester?.full_name || 'Quản trị viên'} đã thêm ${addedNames} vào nhóm.`;

    conversation.last_message = {
        content: systemContent,
        sender_id: requesterEmployeeId,
        sender_name: 'Hệ thống',
        message_type: 'system',
        createdAt: now,
    };
    conversation.last_activity_at = now;
    await conversation.save();

    const sysMsg = await Message.create({
        conversation_id: conversation._id,
        sender_id: requesterEmployeeId,
        content: systemContent,
        message_type: 'system',
        status: 'sent',
    });

    if (userContext.userId && AuditLog) {
        await AuditLog.create({
            action: AUDIT_ACTIONS.CONVERSATION_MEMBER_ADD,
            actor_id: userContext.userId,
            target_id: conversation._id,
            target_type: 'Conversation',
            details: { added_employee_ids: idsToAdd },
        }).catch(() => {});
    }

    emitSocketEvent(`conversation:${conversationId}`, 'message:new', sysMsg);
    conversation.members.forEach((m) => {
        emitSocketEvent(`user:${m.employee_id}`, 'conversation:updated', {
            conversationId,
            last_message: conversation.last_message,
        });
    });

    return Conversation.findById(conversation._id)
        .populate('members.employee_id', 'full_name employee_code position department contact avatar');
}

async function removeGroupMember(conversationId, requesterEmployeeId, targetEmployeeId, userContext = {}) {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    if (conversation.type !== 'group') {
        throw new AppError('Chỉ có thể thao tác với nhóm chat', 400);
    }

    const requesterMember = conversation.members.find(
        (m) => String(m.employee_id) === String(requesterEmployeeId)
    );
    if (!requesterMember) {
        throw new AppError('Bạn không phải thành viên nhóm này', 403);
    }

    const isSelfLeaving = String(requesterEmployeeId) === String(targetEmployeeId);
    if (!isSelfLeaving && requesterMember.role !== 'admin') {
        throw new AppError('Chỉ quản trị viên mới có quyền xóa thành viên khỏi nhóm', 403);
    }

    const targetIndex = conversation.members.findIndex(
        (m) => String(m.employee_id) === String(targetEmployeeId)
    );
    if (targetIndex === -1) {
        throw new AppError('Thành viên không có trong nhóm', 404);
    }

    const targetEmp = await Employee.findById(targetEmployeeId).select('full_name');
    const requester = await Employee.findById(requesterEmployeeId).select('full_name');

    // Remove member
    conversation.members.splice(targetIndex, 1);

    // If no admin left, promote the first remaining member
    const hasAdmin = conversation.members.some((m) => m.role === 'admin');
    if (!hasAdmin && conversation.members.length > 0) {
        conversation.members[0].role = 'admin';
    }

    const now = new Date();
    const systemContent = isSelfLeaving
        ? `${targetEmp?.full_name || 'Thành viên'} đã rời khỏi nhóm.`
        : `${requester?.full_name || 'Quản trị viên'} đã xóa ${targetEmp?.full_name || 'thành viên'} khỏi nhóm.`;

    conversation.last_message = {
        content: systemContent,
        sender_id: requesterEmployeeId,
        sender_name: 'Hệ thống',
        message_type: 'system',
        createdAt: now,
    };
    conversation.last_activity_at = now;
    await conversation.save();

    const sysMsg = await Message.create({
        conversation_id: conversation._id,
        sender_id: requesterEmployeeId,
        content: systemContent,
        message_type: 'system',
        status: 'sent',
    });

    if (userContext.userId && AuditLog) {
        await AuditLog.create({
            action: AUDIT_ACTIONS.CONVERSATION_MEMBER_REMOVE,
            actor_id: userContext.userId,
            target_id: conversation._id,
            target_type: 'Conversation',
            details: { removed_employee_id: targetEmployeeId, is_self_leave: isSelfLeaving },
        }).catch(() => {});
    }

    emitSocketEvent(`conversation:${conversationId}`, 'message:new', sysMsg);
    emitSocketEvent(`user:${targetEmployeeId}`, 'conversation:removed', { conversationId });
    conversation.members.forEach((m) => {
        emitSocketEvent(`user:${m.employee_id}`, 'conversation:updated', {
            conversationId,
            last_message: conversation.last_message,
        });
    });

    return Conversation.findById(conversation._id)
        .populate('members.employee_id', 'full_name employee_code position department contact avatar');
}

async function updateGroup(conversationId, requesterEmployeeId, payload = {}, userContext = {}) {
    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
        throw new AppError('Cuộc hội thoại không tồn tại', 404);
    }

    if (conversation.type !== 'group') {
        throw new AppError('Chỉ có thể cập nhật thông tin nhóm chat', 400);
    }

    const requesterMember = conversation.members.find(
        (m) => String(m.employee_id) === String(requesterEmployeeId)
    );
    if (!requesterMember || requesterMember.role !== 'admin') {
        throw new AppError('Chỉ quản trị viên nhóm mới có quyền chỉnh sửa thông tin nhóm', 403);
    }

    const requester = await Employee.findById(requesterEmployeeId).select('full_name');
    const now = new Date();
    let titleChanged = false;

    if (payload.title && payload.title.trim() && payload.title.trim() !== conversation.title) {
        const oldTitle = conversation.title;
        conversation.title = payload.title.trim();
        titleChanged = true;

        const systemContent = `${requester?.full_name || 'Quản trị viên'} đã đổi tên nhóm từ "${oldTitle}" thành "${conversation.title}".`;
        conversation.last_message = {
            content: systemContent,
            sender_id: requesterEmployeeId,
            sender_name: 'Hệ thống',
            message_type: 'system',
            createdAt: now,
        };
        conversation.last_activity_at = now;

        await Message.create({
            conversation_id: conversation._id,
            sender_id: requesterEmployeeId,
            content: systemContent,
            message_type: 'system',
            status: 'sent',
        });
    }

    if (payload.avatar !== undefined) {
        conversation.avatar = payload.avatar;
    }

    await conversation.save();

    if (userContext.userId && AuditLog) {
        await AuditLog.create({
            action: AUDIT_ACTIONS.CONVERSATION_CREATE,
            actor_id: userContext.userId,
            target_id: conversation._id,
            target_type: 'Conversation',
            details: { action: 'update_group_info', title: conversation.title },
        }).catch(() => {});
    }

    conversation.members.forEach((m) => {
        emitSocketEvent(`user:${m.employee_id}`, 'conversation:updated', {
            conversationId,
            title: conversation.title,
            avatar: conversation.avatar,
            last_message: conversation.last_message,
        });
    });

    return Conversation.findById(conversation._id)
        .populate('members.employee_id', 'full_name employee_code position department contact avatar');
}

async function toggleReaction(conversationId, employeeId, messageId, emoji) {
    await getConversation(conversationId, employeeId); // validates membership

    const message = await Message.findOne({ _id: messageId, conversation_id: conversationId });
    if (!message) {
        throw new AppError('Tin nhắn không tồn tại', 404);
    }

    const existingIndex = message.reactions.findIndex(
        (r) => String(r.employee_id) === String(employeeId) && r.emoji === emoji
    );

    if (existingIndex > -1) {
        message.reactions.splice(existingIndex, 1);
    } else {
        message.reactions.push({
            employee_id: employeeId,
            emoji: emoji.trim(),
            created_at: new Date(),
        });
    }

    await message.save();

    emitSocketEvent(`conversation:${conversationId}`, 'message:reaction', {
        messageId,
        conversationId,
        employee_id: employeeId,
        reactions: message.reactions,
    });

    return { _id: message._id, reactions: message.reactions };
}

async function listColleagues(employeeId) {
    const filter = { status: 'Active' };
    if (employeeId) {
        filter._id = { $ne: employeeId };
    }

    return Employee.find(filter)
        .select('_id full_name employee_code position department contact avatar')
        .sort({ full_name: 1 })
        .lean();
}

function getLeaderTitle(type = 'team', position = '') {
    if (type === 'line' || /chuyền/i.test(position)) return 'Chuyền trưởng';
    if (type === 'team' || /tổ/i.test(position)) return 'Tổ trưởng';
    if (type === 'shift' || /ca/i.test(position)) return 'Trưởng ca';
    if (type === 'department' || /phòng/i.test(position)) return 'Trưởng phòng';
    if (/lead|quản đốc|supervisor/i.test(position)) return 'Quản đốc';
    if (/giám đốc|director/i.test(position)) return 'Giám đốc';
    if (/trưởng/i.test(position)) return 'Trưởng nhóm';
    return 'Nhóm trưởng';
}

async function syncOrganizationChatGroups(userContext = {}) {
    let createdCount = 0;
    let updatedCount = 0;

    // 1. TỰ ĐỘNG ĐỒNG BỘ THEO ORGANIZATION UNITS (TỔ, NHÓM, CHUYỀN SẢN XUẤT)
    const orgUnits = await OrganizationUnit.find({ status: 'active' })
        .populate('manager_employee_ids', 'full_name employee_code position department')
        .populate('member_employee_ids', 'full_name employee_code position department');

    for (const unit of orgUnits) {
        const managers = unit.manager_employee_ids || [];
        const membersList = unit.member_employee_ids || [];

        const memberMap = new Map();
        managers.forEach((m) => memberMap.set(String(m._id || m), m));
        membersList.forEach((m) => memberMap.set(String(m._id || m), m));

        const uniqueMembers = Array.from(memberMap.values());
        if (uniqueMembers.length < 2) continue;

        let primaryLeader = managers[0];
        if (!primaryLeader) {
            primaryLeader = uniqueMembers.find((m) =>
                m.position && /(trưởng|lead|manager|supervisor|quản lý|quản đốc)/i.test(m.position)
            ) || uniqueMembers[0];
        }

        const leaderTitle = getLeaderTitle(unit.type, primaryLeader?.position || '');
        const prefix = unit.type === 'line' ? '[Chuyền]' : (unit.type === 'team' ? '[Tổ]' : (unit.type === 'shift' ? '[Ca]' : '[Phòng]'));
        const groupTitle = `${prefix} ${unit.name}`;

        const leaderInfo = {
            employee_id: primaryLeader._id,
            full_name: primaryLeader.full_name,
            title: leaderTitle,
            position: primaryLeader.position || '',
        };

        let conv = await Conversation.findOne({ org_unit_id: unit._id });

        if (conv) {
            const existingMemberMap = new Map();
            conv.members.forEach((m) => existingMemberMap.set(String(m.employee_id), m));

            const newMembers = uniqueMembers.map((m) => {
                const idStr = String(m._id);
                const existing = existingMemberMap.get(idStr);
                const isLeader = idStr === String(primaryLeader._id);
                const isManager = managers.some((mgr) => String(mgr._id) === idStr);

                return {
                    employee_id: m._id,
                    role: (isLeader || isManager) ? 'admin' : 'member',
                    is_leader: isLeader,
                    title: isLeader ? leaderTitle : (isManager ? 'Phó/Quản lý' : 'Thành viên'),
                    joined_at: existing?.joined_at || new Date(),
                    last_read_at: existing?.last_read_at || new Date(),
                };
            });

            conv.title = groupTitle;
            conv.group_type = unit.type || 'team';
            conv.leader_info = leaderInfo;
            conv.members = newMembers;
            await conv.save();
            updatedCount++;
        } else {
            const memberDocs = uniqueMembers.map((m) => {
                const idStr = String(m._id);
                const isLeader = idStr === String(primaryLeader._id);
                const isManager = managers.some((mgr) => String(mgr._id) === idStr);

                return {
                    employee_id: m._id,
                    role: (isLeader || isManager) ? 'admin' : 'member',
                    is_leader: isLeader,
                    title: isLeader ? leaderTitle : (isManager ? 'Phó/Quản lý' : 'Thành viên'),
                    joined_at: new Date(),
                    last_read_at: new Date(),
                };
            });

            conv = await Conversation.create({
                type: 'group',
                group_type: unit.type || 'team',
                title: groupTitle,
                created_by: primaryLeader._id,
                org_unit_id: unit._id,
                leader_info: leaderInfo,
                auto_created: true,
                members: memberDocs,
                last_activity_at: new Date(),
                last_message: {
                    content: `Nhóm chat ${groupTitle} đã được hệ thống kích hoạt tự động. 👑 ${leaderTitle}: ${primaryLeader.full_name}.`,
                    sender_id: primaryLeader._id,
                    sender_name: 'Hệ thống',
                    message_type: 'system',
                    createdAt: new Date(),
                },
            });

            await Message.create({
                conversation_id: conv._id,
                sender_id: primaryLeader._id,
                sender_name: 'Hệ thống',
                content: `Nhóm chat ${groupTitle} đã được hệ thống kích hoạt tự động. 👑 ${leaderTitle}: ${primaryLeader.full_name} (${primaryLeader.position || ''}). Mọi người cùng trao đổi công việc tại đây!`,
                message_type: 'system',
                status: 'sent',
            });

            createdCount++;
        }
    }

    // 2. TỰ ĐỘNG ĐỒNG BỘ THEO PHÒNG BAN (DEPARTMENTS)
    const departments = await Department.find({}).populate('manager_id', 'full_name employee_code position department');

    for (const dept of departments) {
        const deptName = dept.department_name;
        const deptEmployees = await Employee.find({
            department: deptName,
            status: 'Active',
        }).select('_id full_name employee_code position department');

        if (deptEmployees.length < 2) continue;

        let leader = dept.manager_id;
        const leaderInDept = leader && deptEmployees.some((e) => String(e._id) === String(leader._id));
        if (!leaderInDept) {
            leader = deptEmployees.find((e) =>
                e.position && /(trưởng|director|head|manager|lead|chủ quản|giám đốc)/i.test(e.position)
            ) || deptEmployees[0];
        }

        const isLineOrFactory = /(line|assembly|packaging|chuyền|xưởng)/i.test(deptName);
        const prefix = isLineOrFactory ? '[Chuyền]' : '[Phòng]';
        const groupTitle = `${prefix} ${deptName}`;
        const leaderTitle = isLineOrFactory ? 'Chuyền trưởng' : 'Trưởng phòng';

        const leaderInfo = {
            employee_id: leader._id,
            full_name: leader.full_name,
            title: leaderTitle,
            position: leader.position || '',
        };

        let conv = await Conversation.findOne({
            $or: [
                { department_name: deptName },
                { title: groupTitle },
            ],
        });

        if (conv) {
            const existingMemberMap = new Map();
            conv.members.forEach((m) => existingMemberMap.set(String(m.employee_id), m));

            const newMembers = deptEmployees.map((e) => {
                const idStr = String(e._id);
                const isLeader = idStr === String(leader._id);
                const existing = existingMemberMap.get(idStr);

                return {
                    employee_id: e._id,
                    role: isLeader ? 'admin' : 'member',
                    is_leader: isLeader,
                    title: isLeader ? leaderTitle : 'Thành viên',
                    joined_at: existing?.joined_at || new Date(),
                    last_read_at: existing?.last_read_at || new Date(),
                };
            });

            conv.title = groupTitle;
            conv.department_name = deptName;
            conv.group_type = 'department';
            conv.leader_info = leaderInfo;
            conv.members = newMembers;
            await conv.save();
            updatedCount++;
        } else {
            const memberDocs = deptEmployees.map((e) => {
                const idStr = String(e._id);
                const isLeader = idStr === String(leader._id);

                return {
                    employee_id: e._id,
                    role: isLeader ? 'admin' : 'member',
                    is_leader: isLeader,
                    title: isLeader ? leaderTitle : 'Thành viên',
                    joined_at: new Date(),
                    last_read_at: new Date(),
                };
            });

            conv = await Conversation.create({
                type: 'group',
                group_type: 'department',
                title: groupTitle,
                department_name: deptName,
                created_by: leader._id,
                leader_info: leaderInfo,
                auto_created: true,
                members: memberDocs,
                last_activity_at: new Date(),
                last_message: {
                    content: `Nhóm chat ${groupTitle} đã được hệ thống tạo tự động. 👑 ${leaderTitle}: ${leader.full_name}.`,
                    sender_id: leader._id,
                    sender_name: 'Hệ thống',
                    message_type: 'system',
                    createdAt: new Date(),
                },
            });

            await Message.create({
                conversation_id: conv._id,
                sender_id: leader._id,
                sender_name: 'Hệ thống',
                content: `Nhóm chat ${groupTitle} đã được hệ thống tạo tự động. 👑 ${leaderTitle}: ${leader.full_name} (${leader.position || ''}). Chúc mọi người làm việc hiệu quả!`,
                message_type: 'system',
                status: 'sent',
            });

            createdCount++;
        }
    }

    return {
        created: createdCount,
        updated: updatedCount,
        total: createdCount + updatedCount,
    };
}

module.exports = {
    listConversations,
    getConversation,
    createDirectConversation,
    createGroupConversation,
    listMessages,
    sendMessage,
    markAsDelivered,
    markAsRead,
    searchMessages,
    addGroupMembers,
    removeGroupMember,
    updateGroup,
    toggleReaction,
    listColleagues,
    syncOrganizationChatGroups,
};
