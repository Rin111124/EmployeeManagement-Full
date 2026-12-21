const jwt = require('jsonwebtoken');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const auditService = require('./audit.service');
const workflowService = require('./requestWorkflow.service');
const { consumeDraft } = require('./hrAgent/session');
const disputeService = require('./attendanceDispute.service');
const grievanceService = require('./grievance.service');

const ACTION_TOKEN_SECRET = env.jwtSecret;
const ACTION_EXPIRY = '15m';

const SUPPORTED_ACTIONS = {
    CREATE_LEAVE_REQUEST: 'Tạo đơn xin nghỉ phép',
    CREATE_OVERTIME_REQUEST: 'Đăng ký làm thêm giờ (OT)',
    CREATE_ATTENDANCE_DISPUTE: 'Tạo đơn giải trình chấm công',
    CREATE_GRIEVANCE: 'Gửi kiến nghị / khiếu nại nhân sự',
};

/**
 * Chuẩn bị bản nháp thao tác nghiệp vụ cần người dùng xác nhận
 */
function prepareActionDraft(actionType, user, payload, summary, recipient, { id, sessionId }) {
    if (!SUPPORTED_ACTIONS[actionType]) {
        throw new AppError(`Thao tác không được hỗ trợ: ${actionType}`, 400);
    }

    const employeeId = user?.employee_id?._id || user?.employee_id;
    if (!employeeId) {
        throw new AppError('Tài khoản chưa được liên kết với hồ sơ nhân viên để thực hiện thao tác này.', 403);
    }

    const tokenPayload = {
        action_type: actionType,
        user_id: String(user._id || user.id),
        employee_id: String(employeeId),
        purpose: 'hrms-chatbot-action',
        session_id: sessionId,
        jti: id,
    };

    const confirmationToken = jwt.sign(tokenPayload, ACTION_TOKEN_SECRET, { expiresIn: ACTION_EXPIRY });

    return {
        action_type: actionType,
        action_title: SUPPORTED_ACTIONS[actionType],
        status: 'AWAITING_CONFIRMATION',
        summary,
        recipient,
        payload,
        confirmation_token: confirmationToken,
        expires_in_minutes: 15,
        message: 'Kiểm tra nội dung bản nháp trước khi xác nhận gửi.',
    };
}

/**
 * Thực thi thao tác nghiệp vụ sau khi người dùng bấm xác nhận
 */
async function executeConfirmedAction(confirmationToken, currentUser, req = null) {
    if (!confirmationToken) {
        throw new AppError('confirmation_token is required', 400);
    }

    let decoded;
    try {
        decoded = jwt.verify(confirmationToken, ACTION_TOKEN_SECRET);
    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            throw new AppError('Yêu cầu xác nhận đã hết hạn (quá 15 phút). Vui lòng yêu cầu chatbot chuẩn bị lại.', 400);
        }
        throw new AppError('Token xác nhận không hợp lệ hoặc đã bị chỉnh sửa.', 400);
    }

    const currentUserId = String(currentUser._id || currentUser.id);
    const currentUserEmployeeId = String(currentUser.employee_id?._id || currentUser.employee_id || '');

    // Đảm bảo người xác nhận chính là người đã khởi tạo bản nháp
    if (decoded.user_id !== currentUserId || decoded.employee_id !== currentUserEmployeeId) {
        throw new AppError('Bạn không có quyền xác nhận thao tác của tài khoản khác.', 403);
    }

    if (decoded.purpose !== 'hrms-chatbot-action' || !SUPPORTED_ACTIONS[decoded.action_type]) {
        throw new AppError('Vui lòng tạo lại bản nháp.', 400);
    }
    const { action_type, employee_id } = decoded;
    const { payload } = await consumeDraft(currentUser, decoded.session_id, decoded.jti);
    let result = null;

    if (action_type === 'CREATE_LEAVE_REQUEST') {
        // Gửi qua service nghiệp vụ workflow hiện có (luôn ở trạng thái Pending, không tự duyệt)
        result = await workflowService.createOwn('leave', employee_id, {
            type: payload.type,
            start_date: new Date(payload.start_date),
            end_date: new Date(payload.end_date),
            total_days: payload.total_days,
            leave_period: payload.leave_period,
            reason: payload.reason,
        });
    } else if (action_type === 'CREATE_OVERTIME_REQUEST') {
        result = await workflowService.createOwn('overtime', employee_id, {
            work_date: new Date(payload.work_date),
            hours: payload.hours,
            type: payload.type,
            reason: payload.reason,
        });
    } else if (action_type === 'CREATE_ATTENDANCE_DISPUTE') {
        result = await disputeService.createDispute(employee_id, {
            work_date: payload.work_date,
            dispute_type: payload.dispute_type,
            proposed_check_in: payload.proposed_check_in,
            proposed_check_out: payload.proposed_check_out,
            reason: payload.reason,
        });
    } else if (action_type === 'CREATE_GRIEVANCE') {
        result = await grievanceService.createGrievance(employee_id, {
            title: payload.title, category: payload.category, content: payload.content,
        });
    } else {
        throw new AppError(`Hành động không hợp lệ: ${action_type}`, 400);
    }

    // Ghi nhật ký kiểm toán (Audit Log)
    try {
        await auditService.logAction({
            userId: currentUser._id,
            action: `CHATBOT_${action_type}`,
            target: { type: action_type, id: result?._id },
            metadata: {
                source: 'CHATBOT_CONFIRMED_ACTION',
                action_type,
                employee_id,
                draft_id: decoded.jti,
            },
            req,
        });
    } catch (auditErr) {
        console.warn('[AUDIT_LOG_ERROR] Could not log chatbot confirmed action:', auditErr.message);
    }

    return {
        action_type,
        action_title: SUPPORTED_ACTIONS[action_type],
        status: 'SUBMITTED',
        message: action_type === 'CREATE_GRIEVANCE'
            ? 'Đã gửi kiến nghị đến phòng Nhân sự.'
            : 'Đã gửi đơn. Đơn đang chờ duyệt.',
        data: { _id: result._id, status: result.status, employee_id },
    };
}

module.exports = {
    SUPPORTED_ACTIONS,
    prepareActionDraft,
    executeConfirmedAction,
};
