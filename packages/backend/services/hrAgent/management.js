'use strict';

const { Employee, Attendance, Contract, Overtime, LeaveRequest, Payroll } = require('../../models');
const { monthRange, startOfDay } = require('../../utils/date');
const { monthFor } = require('./tools');

const denied = { isForbidden: true, message: 'Báo cáo này dành cho HR, Admin hoặc quản lý đã được gán phòng ban.' };
const accepted = { $in: ['verified', 'approved'] };

async function scopeFor(user) {
    const roles = user?.roles || [];
    const require2FA = process.env.ENFORCE_2FA_PRIVILEGED === 'true' ||
        ['production', 'staging'].includes(process.env.NODE_ENV);
    if (require2FA && !user?.two_factor_enabled) return null;
    if (roles.some(role => ['Admin', 'HR'].includes(role))) {
        return { name: 'Toàn công ty', employee: {}, records: {}, costs: true };
    }
    if (!roles.includes('Manager')) return null;
    const profile = user.employee_id;
    const department = profile?.department || (profile && (await Employee.findById(profile._id || profile).select('department').lean())?.department);
    if (!department?.trim()) return null;
    const employee = { department };
    const ids = await Employee.distinct('_id', employee);
    return { name: department, employee, records: { employee_id: { $in: ids } }, costs: false };
}

async function managementAlerts(user) {
    const scope = await scopeFor(user);
    if (!scope) return denied;
    const now = startOfDay();
    const month = now.getUTCMonth() + 1;
    const year = now.getUTCFullYear();
    const work_date = { $gte: monthRange(year, month).start, $lte: now };
    const pending = { ...scope.records, status: 'Pending' };
    const [lateRisks, expiringContracts, pendingLeaves, pendingOvertime, pendingReviews, missing] = await Promise.all([
        Attendance.aggregate([
            { $match: { ...scope.records, work_date, status: 'CheckedOut', review_status: accepted, late_minutes: { $gt: 0 } } },
            { $group: { _id: '$employee_id', late_count: { $sum: 1 }, total_late_minutes: { $sum: '$late_minutes' } } },
            { $match: { late_count: { $gte: 3 } } },
            { $sort: { late_count: -1 } },
            { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'emp' } },
            { $unwind: '$emp' },
            { $project: { _id: 0, full_name: '$emp.full_name', employee_code: '$emp.employee_code',
                department: '$emp.department', late_count: 1, total_late_minutes: 1 } },
        ]),
        Contract.find({ ...scope.records, status: { $in: ['Signed', 'Approved'] },
            end_date: { $gte: now, $lt: new Date(now.getTime() + 31 * 86400000) } })
            .select('employee_id contract_number end_date').sort({ end_date: 1 })
            .populate('employee_id', 'employee_code full_name department').lean(),
        LeaveRequest.countDocuments(pending),
        Overtime.countDocuments(pending),
        Attendance.countDocuments({ ...scope.records, review_status: 'pending_review' }),
        Attendance.countDocuments({ ...scope.records, work_date, review_status: { $ne: 'rejected' }, status: 'MissingCheckout' }),
    ]);
    return {
        isManagementAlerts: true, scope: scope.name, month, year, lateRisks, pendingReviews, missing,
        pendingLeaves, pendingOvertime,
        expiringContracts: expiringContracts.filter(c => c.employee_id).map(c => ({
            employee_code: c.employee_id.employee_code, full_name: c.employee_id.full_name,
            department: c.employee_id.department, contract_number: c.contract_number, end_date: c.end_date,
        })),
    };
}

async function inbox(user) {
    const alerts = await managementAlerts(user);
    if (alerts.isForbidden) return alerts;
    const items = [
        ['review', alerts.pendingReviews, 'bản công chờ rà soát', 'Kiểm tra trước khi tính lương.', '/attendance', 'attendance'],
        ['missing', alerts.missing, 'bản công thiếu giờ ra tháng này', 'Đối chiếu lịch ca và đơn giải trình.', '/attendance', 'attendance'],
        ['late', alerts.lateRisks.length, 'nhân viên đi muộn từ 3 lần trong tháng', 'Xem báo cáo chuyên cần để đối chiếu.', '/chatbot?report=alerts', 'warning'],
        ['contract', alerts.expiringContracts.length, 'hợp đồng sắp hết hạn', 'Rà soát các hợp đồng trong 30 ngày tới.', '/contracts', 'warning'],
        ['requests', alerts.pendingLeaves + alerts.pendingOvertime, 'đơn nghỉ phép hoặc tăng ca chờ duyệt', 'Kiểm tra lịch làm việc trước khi duyệt.', '/requests', 'info'],
    ];
    return items.filter(([, count]) => count > 0).map(([id, count, title, message, link, type]) => ({
        id: [alerts.year, alerts.month, id, count].join('-'), title: count + ' ' + title,
        message: alerts.scope + ' · ' + message, link, type,
    }));
}

async function summarize(scope, year, month, untilDay) {
    const { start, end } = monthRange(year, month);
    const work_date = { $gte: start, $lte: untilDay ? new Date(Date.UTC(year, month - 1, Math.min(untilDay, end.getUTCDate()), 23, 59, 59, 999)) : end };
    const [hires, [attendance], [ot], [pay]] = await Promise.all([
        Employee.countDocuments({ ...scope.employee, hire_date: work_date }),
        Attendance.aggregate([
            { $match: { ...scope.records, work_date, review_status: { $ne: 'rejected' } } },
            { $group: { _id: null,
                missing: { $sum: { $cond: [{ $eq: ['$status', 'MissingCheckout'] }, 1, 0] } },
                review: { $sum: { $cond: [{ $eq: ['$review_status', 'pending_review'] }, 1, 0] } },
                late: { $sum: { $cond: [{ $and: [{ $gt: ['$late_minutes', 0] }, { $eq: ['$status', 'CheckedOut'] },
                    { $in: ['$review_status', accepted.$in] }] }, 1, 0] } },
            } },
        ]),
        Overtime.aggregate([
            { $match: { ...scope.records, work_date, status: 'Approved' } },
            { $group: { _id: null, total: { $sum: '$hours' } } },
        ]),
        scope.costs ? Payroll.aggregate([
            { $match: { year, month, status: 'Finalized' } },
            { $group: { _id: null, count: { $sum: 1 }, gross: { $sum: '$gross_salary' }, overtime: { $sum: '$overtime_salary' } } },
            { $project: { _id: 0 } },
        ]) : [],
    ]);
    return {
        year, month, through: work_date.$lte.toISOString().slice(0, 10), hires, late: attendance?.late || 0,
        missing: attendance?.missing || 0, review: attendance?.review || 0,
        overtime: Math.round((ot?.total || 0) * 100) / 100, ...(scope.costs ? { payroll: pay || null } : {}),
    };
}

async function trends(text, user) {
    const scope = await scopeFor(user);
    if (!scope) return denied;
    const period = monthFor(text);
    const today = startOfDay();
    const thisMonth = today.getUTCMonth() + 1;
    const thisYear = today.getUTCFullYear();
    if (!period || period.year * 12 + period.month > thisYear * 12 + thisMonth || /thang sau/.test(text)) {
        return { isInvalidDate: true, message: 'Chọn tháng hiện tại hoặc một tháng đã qua, ví dụ tháng 02/2025.' };
    }
    const { year, month } = period;
    const day = month === thisMonth && year === thisYear ? today.getUTCDate() : null;
    const [current, previous] = await Promise.all([
        summarize(scope, year, month, day), summarize(scope, month === 1 ? year - 1 : year, month === 1 ? 12 : month - 1, day),
    ]);
    const lines = ['**Biến động nhân sự · ' + scope.name + '**',
        'Tháng ' + month + '/' + year + ' so với ' + previous.month + '/' + previous.year +
        (day ? ' (đến ngày ' + day + ' của mỗi tháng)' : ' (trọn tháng)')];
    for (const [key, label] of Object.entries({ hires: 'Nhân viên vào làm', late: 'Lượt đi muộn đã xác nhận',
        missing: 'Thiếu giờ ra', review: 'Bản công chờ rà soát', overtime: 'Giờ tăng ca được duyệt' })) {
        const diff = Math.round((current[key] - previous[key]) * 100) / 100;
        lines.push('- ' + label + ' **' + current[key] + '** (' + (diff > 0 ? '+' : '') + diff + ' so với kỳ trước)');
    }
    if (scope.costs) {
        for (const item of [current, previous]) {
            const pay = item.payroll;
            lines.push('Tháng ' + item.month + '/' + item.year + (pay
                ? ' có ' + pay.count + ' phiếu đã chốt, tổng lương gộp ' + pay.gross.toLocaleString('vi-VN') +
                    ' đ, trong đó tiền tăng ca ' + pay.overtime.toLocaleString('vi-VN') + ' đ.'
                : ' chưa có phiếu lương đã chốt.'));
        }
    }
    if (current.missing || current.review) lines.push('Nên rà soát giờ ra và các lượt chờ duyệt trước khi chốt công.');
    if (current.overtime > previous.overtime) lines.push('Giờ tăng ca tăng. Hãy đối chiếu lịch phân ca với các đơn đã duyệt.');
    return { scope: scope.name, current, previous, message: lines.join('\n'), as_of: new Date().toISOString() };
}

module.exports = { managementAlerts, trends, inbox };
