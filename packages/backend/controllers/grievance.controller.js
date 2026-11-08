const grievanceService = require('../services/grievance.service');
const auditService = require('../services/audit.service');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');

const createGrievance = asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id?._id || req.user.employee_id;
    if (!employeeId) {
        throw new AppError('No employee profile associated with this account', 400);
    }

    const grievance = await grievanceService.createGrievance(employeeId, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.GRIEVANCE_SUBMIT,
        target: { type: 'Grievance', id: grievance._id },
        metadata: { title: req.body.title, category: req.body.category },
        req,
    });

    res.status(201).json({
        success: true,
        message: 'Grievance submitted successfully',
        data: grievance,
    });
});

const listGrievances = asyncHandler(async (req, res) => {
    const result = await grievanceService.listGrievances(req.query, req.user);
    res.json({
        success: true,
        data: result.items,
        pagination: result.pagination,
    });
});

const getGrievance = asyncHandler(async (req, res) => {
    const grievance = await grievanceService.getGrievance(req.params.id, req.user);
    res.json({
        success: true,
        data: grievance,
    });
});

const addComment = asyncHandler(async (req, res) => {
    const grievance = await grievanceService.addComment(req.params.id, req.user, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.GRIEVANCE_COMMENT,
        target: { type: 'Grievance', id: grievance._id },
        req,
    });

    res.status(201).json({
        success: true,
        message: 'Comment added successfully',
        data: grievance,
    });
});

const updateStatus = asyncHandler(async (req, res) => {
    const grievance = await grievanceService.updateStatus(req.params.id, req.user, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.GRIEVANCE_STATUS_UPDATE,
        target: { type: 'Grievance', id: grievance._id },
        metadata: { status: req.body.status, resolution_note: req.body.resolution_note },
        req,
    });

    res.json({
        success: true,
        message: 'Grievance status updated successfully',
        data: grievance,
    });
});

module.exports = {
    createGrievance,
    listGrievances,
    getGrievance,
    addComment,
    updateStatus,
};

