'use strict';

const axios = require('axios');
const { Attendance, AttendanceDispute, LeaveRequest, Overtime } = require('../../models');
const { monthRange, startOfDay, endOfDay } = require('../../utils/date');
const { comparisonPeriods } = require('./reportPeriods');

const definitions = {
    my_attendance: {
        label: 'Chấm công', description: 'My days worked, attendance, forgotten checkouts, pending clock records.',
        async run(employee_id, start, end) {
            const rows = await Attendance.find({ employee_id, work_date: { $gte: start, $lte: end } })
                .select('work_date status review_status late_minutes worked_hours').sort({ work_date: 1 }).lean();
            const accepted = rows.filter(r => r.status === 'CheckedOut' && ['approved', 'verified'].includes(r.review_status));
            const pending = rows.filter(r => r.review_status === 'pending_review').length;
            const missing = rows.filter(r => r.review_status !== 'rejected' &&
                (r.status === 'MissingCheckout' || (r.status === 'CheckedIn' && r.work_date < startOfDay())))
                .map(r => r.work_date.toISOString().slice(0, 10));
            const hours = Math.round(accepted.reduce((sum, r) => sum + (r.worked_hours || 0), 0) * 100) / 100;
            const late = accepted.filter(r => r.late_minutes > 0).length;
            return { days: accepted.length, hours, pending, missing, late,
                text: accepted.length + ' ngày đã xác nhận (' + hours + ' giờ), ' + late +
                    ' ngày đi muộn, ' + pending + ' lượt đang chờ duyệt.' };
        },
    },
    my_leave: {
        label: 'Nghỉ phép', description: 'My approved and pending leave requests overlapping a month.',
        async run(employee_id, start, end) {
            const rows = await LeaveRequest.find({ employee_id, start_date: { $lte: end }, end_date: { $gte: start },
                status: { $in: ['Pending', 'Approved'] } }).select('status').lean();
            const approved = rows.filter(r => r.status === 'Approved').length;
            const pending = rows.length - approved;
            return { approved, pending, text: approved + ' đơn đã duyệt, ' + pending + ' đơn chờ duyệt.' };
        },
    },
    my_overtime: {
        label: 'Tăng ca', description: 'My approved and pending overtime registrations in hours, excluding actual pay.',
        async run(employee_id, start, end) {
            const rows = await Overtime.find({ employee_id, work_date: { $gte: start, $lte: end } })
                .select('hours status').lean();
            const sum = status => rows.filter(r => r.status === status).reduce((total, r) => total + r.hours, 0);
            const approved = sum('Approved');
            const pending = sum('Pending');
            return { approved, pending, text: approved + ' giờ đăng ký đã duyệt, ' + pending + ' giờ chờ duyệt.' };
        },
    },
};

const toolSpecs = Object.entries(definitions).map(([name, { description }]) => ({
    type: 'function',
    function: { name, description, parameters: { type: 'object', properties: {}, additionalProperties: false } },
}));

// The model can propose personal read tools. It cannot specify the employee,
// run queries, write data, change permissions or submit a form.
async function selectTools(question, config) {
    const { data } = await axios.post(config.host + '/api/chat', {
        model: config.model, stream: false, tools: toolSpecs,
        messages: [
            { role: 'system', content: 'Select tools for the signed-in employee’s monthly HR questions. Call each relevant tool once with {}. Do not guess. If unrelated, about another employee, requesting a change or unclear, call no tools.' },
            { role: 'user', content: question },
        ],
        options: { temperature: 0, num_gpu: config.numGpu, num_predict: 160 },
    }, { maxRedirects: 0, timeout: config.timeout, maxContentLength: 32768 });
    const calls = data?.message?.tool_calls;
    if (!Array.isArray(calls) || !calls.length || calls.length > toolSpecs.length) return [];
    const plan = [];
    for (const call of calls) {
        const name = call?.function?.name;
        const args = call?.function?.arguments;
        if (typeof name !== 'string' || !Object.hasOwn(definitions, name) || !args ||
            typeof args !== 'object' || Array.isArray(args) || Object.keys(args).length) return [];
        if (!plan.includes(name)) plan.push(name);
    }
    return plan;
}

function monthFor(text) {
    const today = startOfDay();
    const explicit = text.match(/\bthang\s+(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?\b/);
    if (explicit && (Number(explicit[1]) < 1 || Number(explicit[1]) > 12 || Number(explicit[2]) < 1900)) return null;
    const date = explicit
        ? new Date(Date.UTC(Number(explicit[2] || today.getUTCFullYear()), Number(explicit[1]) - 1, 1))
        : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - Number(/thang (truoc|vua roi)|last month/.test(text)), 1));
    return { month: date.getUTCMonth() + 1, year: date.getUTCFullYear() };
}

function topics(text) {
    const tools = [];
    if (/\b(cong|cham cong|di lam|quet the|quen cham ra|thieu gio ra|di muon|gio lam)\b/.test(text)) tools.push('my_attendance');
    if (/\b(phep|nghi phep)\b/.test(text)) tools.push('my_leave');
    if (/\b(ot|tang ca|lam them)\b/.test(text)) tools.push('my_overtime');
    return tools;
}

function isComparison(text) {
    return /\b(so sanh|so voi)\b/.test(text);
}

function isReview(text) {
    return /^(?:thang nay )?(?:toi|minh|em) can xu ly gi(?: thang (?:nay|truoc|do|\d+(?:[/-]\d+)?))?[?!.]*$/.test(text);
}

function personalPlan(text) {
    if (isReview(text)) return Object.keys(definitions);
    // These monthly read-only requests have an unambiguous owner and subject.
    if (/^(?:toi|minh|em) (?:co bao nhieu (?:ngay cong|don nghi phep)|da dang ky tang ca bao nhieu gio) (?:trong )?thang (?:nay|truoc)[?!.]*$/.test(text)) {
        return topics(text);
    }
    if (!/\b(toi|minh|ca nhan|cua em)\b/.test(text)) return [];
    if (/tong hop (ca nhan|cong phep ot)|bao cao ca nhan|doi soat thang/.test(text)) return Object.keys(definitions);
    const tools = topics(text);
    if (tools.length > 1 || isComparison(text) || /kiem tra cong|doi soat cong|thieu gio ra|quen cham ra|ra soat cong/.test(text)) return tools;
    return [];
}

// Only short, unambiguous follow-ups may reuse a server-side personal report.
function reportFollowUp(text, session) {
    if (!session.period || !session.tools.length || !session.tools.every(name => Object.hasOwn(definitions, name))) return null;
    const question = text.trim().replace(/[?!.]+$/, '').replace(/\s+/g, ' ');
    if (/^(?:so sanh|so(?: sanh)? voi thang (?:lien truoc|truoc|nay|\d+(?:[/-]\d+)?))$/.test(question) ||
        /^so sanh (?:thang )?(?:nay|truoc|\d+(?:[/-]\d+)?) (?:voi|va) (?:thang )?(?:nay|truoc|\d+(?:[/-]\d+)?)$/.test(question)) {
        return { tools: session.tools, anchor: session.period };
    }
    if (isReview(question) && !/\bthang (?!do\b)/.test(question)) {
        return { tools: Object.keys(definitions), anchor: session.period };
    }
    if (/^(?:the |vay )?con (?:cham cong|cong|nghi phep|phep|ot|tang ca|di muon)(?: thang do)?(?: thi sao)?$/.test(question) ||
        /^(?:con )?(?:ngay nao thieu gio ra|thieu gio ra ngay nao)(?: thang do)?$/.test(question)) {
        return { tools: topics(question), anchor: session.period };
    }
    return null;
}

async function readItems(plan, employeeId, { start, end }) {
    return Promise.all(plan.map(async name => {
        const tool = definitions[name];
        return { name, label: tool.label, ...await tool.run(employeeId, start, end) };
    }));
}

const metrics = {
    my_attendance: [['days', 'Ngày công đã xác nhận'], ['hours', 'Giờ công'], ['late', 'Ngày đi muộn'], ['pending', 'Lượt công chờ duyệt']],
    my_leave: [['approved', 'Đơn nghỉ đã duyệt'], ['pending', 'Đơn nghỉ chờ duyệt']],
    my_overtime: [['approved', 'Giờ tăng ca đã duyệt'], ['pending', 'Giờ tăng ca chờ duyệt']],
};

function compareItems(items, previous, lines) {
    const deltas = {};
    items.forEach((item, index) => {
        const base = previous[index];
        deltas[item.name] = {};
        for (const [key, label] of metrics[item.name]) {
            const diff = Math.round((item[key] - base[key]) * 100) / 100;
            deltas[item.name][key] = diff;
            const change = diff === 0 ? 'không đổi' : (diff > 0 ? 'tăng ' : 'giảm ') + Math.abs(diff);
            lines.push('- ' + label + ': ' + item[key] + ' so với ' + base[key] + ' (' + change + ').');
        }
    });
    return deltas;
}

async function attendanceActions(employee_id, attendance, lines, suggestions) {
    if (!attendance?.missing.length) return;
    const disputes = await AttendanceDispute.find({
        employee_id, status: 'Pending',
        work_date: { $gte: startOfDay(attendance.missing[0]), $lte: endOfDay(attendance.missing.at(-1)) },
    }).select('work_date').lean();
    const waiting = new Set(disputes.map(r => r.work_date.toISOString().slice(0, 10)));
    const format = day => day.split('-').reverse().join('/');
    attendance.awaiting_dispute = attendance.missing.filter(day => waiting.has(day));
    const dates = attendance.missing.filter(day => !waiting.has(day)).map(format);
    if (dates.length) {
        lines.push('\nThiếu giờ ra ngày ' + dates.join(', ') + '. Chọn ngày cần giải trình để soạn bản nháp.');
        for (const date of dates) suggestions.push('Soạn đơn giải trình thiếu giờ ra ngày ' + date);
    }
    if (attendance.awaiting_dispute.length) {
        lines.push('\nThiếu giờ ra nhưng đã có giải trình chờ duyệt ngày ' + attendance.awaiting_dispute.map(format).join(', ') + '.');
    }
}

async function runPersonalTools(plan, user, text, anchor = null) {
    const employeeId = user?.employee_id?._id || user?.employee_id;
    if (!employeeId) return { isForbidden: true, message: 'Tài khoản chưa được liên kết với hồ sơ nhân viên.' };
    const comparison = isComparison(text) ? comparisonPeriods(text, anchor) : null;
    if (comparison?.error) return { isInvalidDate: true, message: comparison.error };
    const period = comparison?.period || anchor || monthFor(text);
    if (!period) return { isInvalidDate: true, message: 'Tháng không hợp lệ. Vui lòng nhập từ 1 đến 12.' };
    const [items, baseline] = await Promise.all([
        readItems(plan, employeeId, comparison?.range || monthRange(period.year, period.month)),
        comparison && readItems(plan, employeeId, comparison.baseline),
    ]);
    const title = period.month + '/' + period.year;
    const lines = [];
    const result = { period, as_of: new Date().toISOString(), items };
    if (comparison) {
        const { reference, throughDay } = comparison;
        lines.push('**So sánh cá nhân tháng ' + title + ' với tháng ' + reference.month + '/' + reference.year + '**');
        if (throughDay) lines.push('Tính từ ngày 1 đến hết ngày ' + throughDay + ' của mỗi tháng.');
        result.comparison = { reference, through_day: throughDay, items: baseline, deltas: compareItems(items, baseline, lines) };
    } else {
        lines.push('**Tổng hợp cá nhân tháng ' + title + '**', ...items.map(item => '- **' + item.label + '** — ' + item.text));
    }
    const suggestions = [];
    const attendance = items.find(item => item.name === 'my_attendance');
    await attendanceActions(employeeId, attendance, lines, suggestions);
    if (isReview(text)) {
        if (!attendance?.missing.length) lines.push('\nKhông ghi nhận ngày thiếu giờ ra trong kỳ.');
        if (items.some(item => item.pending > 0)) lines.push('Các mục chờ duyệt cần theo dõi kết quả, chưa cần gửi lại.');
    }
    if (!comparison && !suggestions.length && monthRange(period.year, period.month).start <= startOfDay()) {
        suggestions.push('So sánh với tháng trước');
    }
    return { ...result, suggestions, message: lines.join('\n') };
}

module.exports = { monthFor, selectTools, personalPlan, reportFollowUp, isComparison, runPersonalTools, names: Object.keys(definitions) };
