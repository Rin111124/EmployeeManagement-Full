const employeeService = require('../services/employee.service');
const auditService = require('../services/audit.service');
const { AUDIT_ACTIONS } = require('../constants/auditActions');
const asyncHandler = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const { invalidateFaceCache } = require('../services/attendance.service');

const createEmployee = asyncHandler(async (req, res) => {
    const employee = await employeeService.createEmployee(req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.EMPLOYEE_CREATE,
        target: { type: 'Employee', id: employee._id },
        req,
    });
    res.status(201).json({
        success: true,
        message: 'Employee created successfully',
        data: employee,
    });
});

const updateEmployee = asyncHandler(async (req, res) => {
    const employee = await employeeService.updateEmployee(req.params.id, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.EMPLOYEE_UPDATE,
        target: { type: 'Employee', id: employee._id },
        metadata: { fields: Object.keys(req.body) },
        req,
    });
    res.json({
        success: true,
        message: 'Employee updated successfully',
        data: employee,
    });
});

const updateOwnProfile = asyncHandler(async (req, res) => {
    const employeeId = req.user.employee_id?._id || req.user.employee_id;
    if (!employeeId) {
        throw new AppError('No employee profile associated with this user', 400);
    }
    const employee = await employeeService.updateOwnProfile(employeeId, req.body);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.EMPLOYEE_PROFILE_UPDATE_SELF,
        target: { type: 'Employee', id: employee._id },
        metadata: { fields: Object.keys(req.body) },
        req,
    });
    res.json({
        success: true,
        message: 'Profile updated successfully',
        data: employee,
    });
});

const deleteEmployee = asyncHandler(async (req, res) => {
    await employeeService.deleteEmployee(req.params.id);
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.EMPLOYEE_DELETE,
        target: { type: 'Employee', id: req.params.id },
        req,
    });
    res.status(204).send();
});

const getEmployee = asyncHandler(async (req, res) => {
    const employee = await employeeService.getEmployee(req.params.id);
    res.json({
        success: true,
        data: employee,
    });
});

const listEmployees = asyncHandler(async (req, res) => {
    const result = await employeeService.listEmployees(req.query);
    res.json({
        success: true,
        data: result,
    });
});

const addFaceData = asyncHandler(async (req, res) => {
    const employee = await employeeService.addFaceData(req.params.id, req.body.face_data);
    // Invalidate face embedding cache vì đã thêm face data mới
    invalidateFaceCache();
    await auditService.logAction({
        userId: req.user._id,
        action: AUDIT_ACTIONS.EMPLOYEE_FACE_DATA_ADD,
        target: { type: 'Employee', id: employee._id },
        req,
    });
    res.json({
        success: true,
        message: 'Face data added successfully',
        data: employee,
    });
});

const BiometricRequest = require('../models/BiometricRequest');

const confirmBiometrics = asyncHandler(async (req, res) => {
    const { embedding } = req.body;
    // Keep the invariant at the controller boundary too, so this action cannot
    // mark an employee registered without a usable face vector.
    if (
        !Array.isArray(embedding)
        || embedding.length !== 512
        || embedding.some((value) => !Number.isFinite(value) || value < -2 || value > 2)
        || embedding.every((value) => value === 0)
    ) {
        throw new AppError('A valid non-zero 512-dimensional face embedding is required', 400);
    }

    const employee = await employeeService.addFaceData(req.params.id, {
        label: 'REGISTERED_AT_KIOSK',
        provider: 'insightface',
        embedding,
    });

    // Invalidate cache vì face_data vừa được cập nhật qua confirm biometrics
    invalidateFaceCache();

    // FIX: Tự động đánh dấu các yêu cầu phê duyệt thành 'completed' ngay khi xác nhận
    await BiometricRequest.updateMany(
        { employee_id: employee._id, status: 'approved' },
        { $set: { status: 'completed' } }
    );

    res.json({
        success: true,
        message: 'Biometrics registration confirmed',
        data: { 
            id: employee._id,
            employee_code: employee.employee_code,
            status: 'registered'
        }
    });
});


module.exports = {
    createEmployee,
    updateEmployee,
    updateOwnProfile,
    deleteEmployee,
    getEmployee,
    listEmployees,
    addFaceData,
    confirmBiometrics,
};
