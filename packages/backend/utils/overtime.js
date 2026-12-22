'use strict';

const AppError = require('./AppError');
const clean = text => String(text ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();

// Accept names used by old agent drafts, imports and demo data. The payroll
// engine's "Normal" bucket is not a fourth request type.
const types = new Map([
    ['weekday', 'Weekday'], ['normal', 'Weekday'], ['regular', 'Weekday'], ['weekday overtime', 'Weekday'],
    ['weekend', 'Weekend'], ['weekend overtime', 'Weekend'],
    ['holiday', 'Holiday'], ['holiday overtime', 'Holiday'],
]);

function overtimeType(value) {
    return typeof value === 'string' ? types.get(clean(value)) : undefined;
}

function requireOvertimeType(value) {
    const type = overtimeType(value);
    if (!type) throw new AppError('Loại tăng ca phải là Weekday, Weekend hoặc Holiday.', 400,
        { code: 'INVALID_OVERTIME_TYPE' });
    return type;
}

// The employee and stored work date are compared separately by the caller.
function overtimeKey(row) {
    return JSON.stringify([overtimeType(row.type) || clean(row.type), Number(row.hours), clean(row.reason)]);
}

// Run on both generation and finalization, including drafts from older releases.
// Conflicts require HR review. Never discard a row or change a finalized payslip.
function payableOvertimes(rows) {
    const seen = new Map();
    return rows.map(row => {
        const day = row.work_date.toISOString().slice(0, 10);
        const type = overtimeType(row.type);
        if (!type) throw new AppError('Cần kiểm tra loại tăng ca ngày ' + day + ' trước khi tính lương.', 409,
            { code: 'UNKNOWN_OVERTIME_TYPE', overtime_id: row._id });
        const key = day + overtimeKey(row);
        if (seen.has(key)) {
            throw new AppError('Có đơn tăng ca đã duyệt trùng ngày ' + day + '. Hãy đối soát trước khi tính lương.', 409,
                { code: 'DUPLICATE_APPROVED_OVERTIME', overtime_ids: [seen.get(key), row._id] });
        }
        seen.set(key, row._id);
        return { ...row, type };
    });
}

module.exports = { overtimeType, requireOvertimeType, overtimeKey, payableOvertimes };
