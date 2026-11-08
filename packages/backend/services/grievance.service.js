const { Grievance } = require('../models');
const AppError = require('../utils/AppError');
const { MANAGEMENT_ROLES } = require('../constants/roles');

async function createGrievance(employeeId, payload) {
    if (!employeeId) {
        throw new AppError('Employee profile required to submit a grievance', 400);
    }

    const grievance = await Grievance.create({
        employee_id: employeeId,
        title: payload.title,
        category: payload.category || 'other',
        priority: payload.priority || 'medium',
        content: payload.content,
        attachments: payload.attachments || [],
        status: 'Submitted',
    });

    return Grievance.findById(grievance._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('assigned_to', 'username roles');
}

async function listGrievances(query = {}, requestingUser) {
    const page = Number(query.page || 1);
    const limit = Number(query.limit || 20);
    const filter = {};

    const userRoles = requestingUser?.roles || [];
    const isManagement = MANAGEMENT_ROLES.some((role) => userRoles.includes(role));

    if (!isManagement) {
        const empId = requestingUser.employee_id?._id || requestingUser.employee_id;
        if (!empId) {
            return { items: [], pagination: { page: 1, limit, total: 0, total_pages: 0 } };
        }
        filter.employee_id = empId;
    } else if (query.employee_id) {
        filter.employee_id = query.employee_id;
    }

    if (query.status) {
        filter.status = query.status;
    }
    if (query.category) {
        filter.category = query.category;
    }
    if (query.priority) {
        filter.priority = query.priority;
    }

    const [items, total] = await Promise.all([
        Grievance.find(filter)
            .sort({ createdAt: -1 })
            .skip((page - 1) * limit)
            .limit(limit)
            .populate('employee_id', 'full_name employee_code department position')
            .populate('assigned_to', 'username roles'),
        Grievance.countDocuments(filter),
    ]);

    return {
        items,
        pagination: {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit),
        },
    };
}

async function getGrievance(id, requestingUser) {
    const grievance = await Grievance.findById(id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('assigned_to', 'username roles')
        .populate('comments.sender_id', 'username roles');

    if (!grievance) {
        throw new AppError('Grievance not found', 404);
    }

    const userRoles = requestingUser?.roles || [];
    const isManagement = MANAGEMENT_ROLES.some((role) => userRoles.includes(role));
    const empId = requestingUser.employee_id?._id || requestingUser.employee_id;

    if (!isManagement && (!empId || grievance.employee_id._id.toString() !== empId.toString())) {
        throw new AppError('You do not have permission to access this grievance', 403);
    }

    return grievance;
}

async function addComment(id, requestingUser, payload) {
    const grievance = await Grievance.findById(id);
    if (!grievance) {
        throw new AppError('Grievance not found', 404);
    }

    const userRoles = requestingUser?.roles || [];
    const isManagement = MANAGEMENT_ROLES.some((role) => userRoles.includes(role));
    const empId = requestingUser.employee_id?._id || requestingUser.employee_id;

    if (!isManagement && (!empId || grievance.employee_id.toString() !== empId.toString())) {
        throw new AppError('You do not have permission to comment on this grievance', 403);
    }

    const senderRole = isManagement ? (userRoles.find((r) => MANAGEMENT_ROLES.includes(r)) || 'HR') : 'Employee';
    const senderName = requestingUser.employee_id?.full_name || requestingUser.username;

    grievance.comments.push({
        sender_id: requestingUser._id,
        sender_name: senderName,
        sender_role: senderRole,
        message: payload.message,
        attachments: payload.attachments || [],
    });

    // If employee replies while waiting for employee, set back to InProgress
    if (!isManagement && grievance.status === 'WaitingForEmployee') {
        grievance.status = 'InProgress';
    }

    await grievance.save();

    return Grievance.findById(grievance._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('assigned_to', 'username roles');
}

async function updateStatus(id, reviewerUser, payload) {
    const grievance = await Grievance.findById(id);
    if (!grievance) {
        throw new AppError('Grievance not found', 404);
    }

    grievance.status = payload.status;
    if (payload.assigned_to !== undefined) {
        grievance.assigned_to = payload.assigned_to;
    }
    if (payload.resolution_note !== undefined) {
        grievance.resolution_note = payload.resolution_note;
    }
    if (['Resolved', 'Closed'].includes(payload.status)) {
        grievance.resolved_at = new Date();
    }

    await grievance.save();

    return Grievance.findById(grievance._id)
        .populate('employee_id', 'full_name employee_code department position')
        .populate('assigned_to', 'username roles');
}

module.exports = {
    createGrievance,
    listGrievances,
    getGrievance,
    addComment,
    updateStatus,
};

