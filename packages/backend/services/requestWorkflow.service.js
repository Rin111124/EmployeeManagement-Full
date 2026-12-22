const { LeaveRequest, Overtime } = require('../models');
const { REQUEST_STATUS } = require('../constants/workflow');
const AppError = require('../utils/AppError');

const guard = require('./periodGuard');
const scope = require('./employeeScope');
const validateLeave = require('./leaveOverlap');
const checkOvertime = require('./overtimeDuplicates');
const { requireOvertimeType } = require('../utils/overtime');
const { startOfDay } = require('../utils/date');

function normalizeRequest(type, data) {
    const payload = { ...data };
    if (type === 'overtime' && payload.type !== undefined) payload.type = requireOvertimeType(payload.type);
    for (const field of type === 'leave' ? ['start_date', 'end_date'] : ['work_date']) {
        if (payload[field]) payload[field] = startOfDay(payload[field]);
    }
    return payload;
}

const resources = {
    leave: {
        Model: LeaveRequest,
        name: 'Leave request',
        populate: 'employee_id reviewed_by',
    },
    overtime: {
        Model: Overtime,
        name: 'Overtime request',
        populate: 'employee_id reviewed_by',
    },
};

function getResource(type) {
    const resource = resources[type];
    if (!resource) {
        throw new AppError('Invalid workflow resource', 500);
    }
    return resource;
}

async function createOwn(type, employeeId, payload) {
    const { Model, populate } = getResource(type);
    payload = normalizeRequest(type, payload);

    if (type === 'leave') await validateLeave({ ...payload, employee_id: employeeId, status: 'Pending' });
    if (type === 'overtime') await checkOvertime({ ...payload, employee_id: employeeId, status: 'Pending' });
    const document = await Model.create({
        ...payload,
        employee_id: employeeId,
        status: REQUEST_STATUS.PENDING,
        reviewed_by: null,
        reviewed_at: null,
        review_note: null,
    });

    return Model.findById(document._id).populate(populate);
}

async function transition(type, id, status, reviewerId, reviewNote, user) {
    const { Model, name, populate } = getResource(type);
    const document = await Model.findById(id);

    if (!document) {
        throw new AppError(`${name} not found`, 404);
    }

    if (document.status !== REQUEST_STATUS.PENDING) {
        throw new AppError(`${name} is already ${document.status.toLowerCase()}`, 409);
    }

    await scope.reviewer(user, reviewerId, document.employee_id);
    if (status === REQUEST_STATUS.APPROVED) {
        await guard.assertOpen(document.employee_id, document.start_date || document.work_date, document.end_date);
        if (type === 'leave') await validateLeave(document);
        if (type === 'overtime') {
            document.type = requireOvertimeType(document.type);
            await checkOvertime(document);
        }
    }
    document.status = status;
    document.reviewed_by = reviewerId;
    document.reviewed_at = new Date();
    document.review_note = reviewNote || null;
    await document.save();

    return Model.findById(document._id).populate(populate);
}

async function updateOwn(type, id, employeeId, payload) {
    const { Model, name, populate } = getResource(type);
    const document = await Model.findById(id);

    if (!document) {
        throw new AppError(`${name} not found`, 404);
    }

    if (document.employee_id.toString() !== employeeId.toString()) {
        throw new AppError(`You do not have permission to update this ${name.toLowerCase()}`, 403);
    }

    if (document.status !== REQUEST_STATUS.PENDING) {
        throw new AppError(`Only pending ${name.toLowerCase()} can be updated`, 409);
    }

    Object.assign(document, normalizeRequest(type, payload));
    if (type === 'leave') await validateLeave(document);
    if (type === 'overtime') await checkOvertime(document);
    await document.save();

    return Model.findById(document._id).populate(populate);
}

async function cancelOwn(type, id, employeeId) {
    const { Model, name, populate } = getResource(type);
    const document = await Model.findById(id);

    if (!document) {
        throw new AppError(`${name} not found`, 404);
    }

    if (document.employee_id.toString() !== employeeId.toString()) {
        throw new AppError('You do not have permission to cancel this request', 403);
    }

    if (document.status !== REQUEST_STATUS.PENDING) {
        throw new AppError(`Only pending ${name.toLowerCase()} can be cancelled`, 409);
    }

    document.status = REQUEST_STATUS.CANCELLED;
    document.reviewed_at = new Date();
    document.review_note = 'Cancelled by employee';
    await document.save();

    return Model.findById(document._id).populate(populate);
}

function serialized(operation) {
    return async (type, id, ...args) => {
        const { Model, name } = getResource(type);
        const row = await Model.findById(id).select('employee_id');
        if (!row) throw new AppError(name + ' not found', 404);
        return guard.withLocks([row.employee_id], () => operation(type, id, ...args));
    };
}

module.exports = {
    normalizeRequest,
    cancelOwn: serialized(cancelOwn),
    createOwn: (type, employee, data) => guard.withLocks([employee], () => createOwn(type, employee, data)),
    transition: serialized(transition),
    updateOwn: serialized(updateOwn),
};
