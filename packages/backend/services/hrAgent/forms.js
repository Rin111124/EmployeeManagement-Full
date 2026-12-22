'use strict';

const { randomUUID } = require('node:crypto');
const { startOfDay: vietnamDateStart } = require('../../utils/date');
const { saveSession } = require('./session');
const { prepareActionDraft } = require('../chatbotAction.service');

const DAY = 86400000;
const LEAVE = 'CREATE_LEAVE_REQUEST';
const OT = 'CREATE_OVERTIME_REQUEST';
const DISPUTE = 'CREATE_ATTENDANCE_DISPUTE';
const GRIEVANCE = 'CREATE_GRIEVANCE';
const dateKey = date => date.toISOString().slice(0, 10);
const display = day => day.split('-').reverse().join('/');
const fold = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');

function parseDates(text, today = vietnamDateStart()) {
    const matches = [];
    const normalized = text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, '$3/$2/$1');
    const explicit = /\b(\d{1,2})\s*(?:thang|\/|-)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?\b/g;
    for (const match of normalized.matchAll(explicit)) {
        const day = Number(match[1]);
        const month = Number(match[2]);
        const year = Number(match[3] || today.getUTCFullYear());
        const date = new Date(Date.UTC(year, month - 1, day));
        if (year < 1900 || date.getUTCDate() !== day || date.getUTCMonth() !== month - 1) {
            return { error: 'Ngày không hợp lệ. Vui lòng nhập ngày theo dạng DD/MM/YYYY.' };
        }
        matches.push({ at: match.index, day: dateKey(date) });
    }
    for (const match of normalized.matchAll(/\b(hom nay|hom qua|ngay mai|ngay kia|today|tomorrow|yesterday)\b/g)) {
        const offsets = { 'hom nay': 0, 'hom qua': -1, 'ngay mai': 1, 'ngay kia': 2,
            today: 0, tomorrow: 1, yesterday: -1 };
        matches.push({ at: match.index, day: dateKey(new Date(today.getTime() + offsets[match[1]] * DAY)) });
    }
    const weekday = normalized.match(/\b(?:thu (hai|ba|tu|nam|sau|bay|[2-7])|(chu nhat)) tuan (nay|sau|toi)\b/);
    if (weekday) {
        const weekdays = ['hai', 'ba', 'tu', 'nam', 'sau', 'bay'];
        const target = weekday[2] ? 6 : /^\d$/.test(weekday[1]) ? Number(weekday[1]) - 2 : weekdays.indexOf(weekday[1]);
        const delta = target - (today.getUTCDay() + 6) % 7 + (weekday[3] === 'nay' ? 0 : 7);
        matches.push({ at: weekday.index, day: dateKey(new Date(today.getTime() + delta * DAY)) });
    }
    const dates = matches.sort((a, b) => a.at - b.at).map(match => match.day);
    if (dates.length > 2 || (dates.length === 2 && !/\b(den|toi ngay|through|to)\b/.test(text))) {
        return { error: 'Hãy ghi rõ khoảng nghỉ từ ngày DD/MM/YYYY đến ngày DD/MM/YYYY.' };
    }
    if (dates.length === 1 && /\bden (?:ngay|thu|hom|\d)/.test(text)) {
        return { error: 'Vui lòng ghi đủ cả ngày bắt đầu và ngày kết thúc.' };
    }
    if (dates.length === 2 && dates[1] < dates[0]) return { error: 'Ngày kết thúc phải từ ngày bắt đầu trở đi.' };
    return { dates };
}

function identifyAction(text) {
    if (/\b(khieu nai|kien nghi|phan anh)\b/.test(text)) return GRIEVANCE;
    if (/\b(giai trinh|quen cham cong|sai gio)\b/.test(text)) return DISPUTE;
    if (/\b(tang ca|overtime|ot|lam them(?: gio)?)\b/.test(text)) return OT;
    if (/\b(nghi|nghi phep)\b/.test(text)) return LEAVE;
    return null;
}

function isCancel(text) {
    return /^(?:huy|bo qua|thoi|cancel|dung lai)(?: don| ban nhap| yeu cau)?[.!]?$/i.test(fold(text.trim()));
}

function shouldContinue(form, question, intent) {
    if (!form) return false;
    const text = fold(question.trim());
    if (isCancel(text)) return true;
    if (['policy_query', 'payroll_stats', 'schedule_stats'].includes(intent) &&
        !/^(sua|doi|chinh|ly do|vi |do )/.test(text)) return false;
    if (intent === 'action_draft' && !/^(sua|doi|chinh)\b/.test(text)) return false;
    if (/^(?:so sanh|(?:toi|minh|em) can xu ly gi)\b/.test(text) ||
        /\b(bao nhieu|the nao|quy dinh|kiem tra|cho xem|con lai)\b|\?/.test(text)) return false;
    return /^(sua|doi|chinh|ly do|vi |do |tu ngay|ngay |hom |thu |buoi |sang\b|chieu\b|vao\b|ra\b|gio vao|gio ra|luc |thieu gio|sai gio|sai ca|loi thiet bi|nua ngay|ca ngay|\d)/.test(text)
        || (intent === 'unclear' && !form.payload.reason && !/^(con|the con|vay con)\b/.test(text));
}

function buildForm(question, previous, today) {
    const q = question.normalize('NFC').trim();
    const text = fold(q);
    const reasonMatch = [...text.matchAll(/\b(?:boi vi|ly do|vi|do)\b\s*[:,-]?\s*/g)]
        .find(match => !/^đ/i.test(q.slice(match.index)));
    const details = reasonMatch ? text.slice(0, reasonMatch.index) : text;
    const type = previous?.type || identifyAction(details);
    const p = { ...previous?.payload };
    if (reasonMatch) p.reason = q.slice(reasonMatch.index + reasonMatch[0].length).trim();
    const form = { type, payload: p };
    const ask = message => ({ form, message });
    if (!type) return { message: 'Bạn muốn soạn đơn nghỉ phép, tăng ca, giải trình công hay kiến nghị?' };

    if (type === GRIEVANCE) {
        const topic = /\b(khieu nai|kien nghi|phan anh)\b(?: ve)?\s*[:,-]?\s*/.exec(details);
        const edit = /^(?:sua|doi|chinh)(?: sang)?\s*/.exec(details);
        const title = q.slice(topic ? topic.index + topic[0].length : edit?.[0].length || 0, reasonMatch?.index).trim();
        if (title && !topic && edit && !reasonMatch) delete p.reason;
        p.title = title || p.title || p.reason;
        p.content = p.reason || title;
        p.category = 'workplace';
        if (!p.content) return ask('Bạn muốn gửi nội dung gì đến phòng nhân sự?');
        return { form, summary: 'Kiến nghị • ' + p.title + (p.content === p.title ? '' : '\n' + p.content), recipient: 'Phòng Nhân sự' };
    }

    const { dates, error } = parseDates(details, today);
    if (error || (type !== LEAVE && dates.length > 1)) {
        delete p.start_date;
        delete p.end_date;
        delete p.work_date;
        return ask(error || 'Vui lòng chọn một ngày làm việc cụ thể.');
    }
    if (dates.length) {
        if (type === LEAVE) {
            p.start_date = dates[0];
            p.end_date = dates[1] || dates[0];
        } else p.work_date = dates[0];
    }

    const hours = details.match(/(?:^|\s)(-?\d+(?:[.,]\d+)?)\s*(?:gio|tieng|h)\b/);
    const times = [...details.matchAll(/\b(\d{1,2})[:h](\d{2})\b/g)];
    if (previous && !reasonMatch && !dates.length && !hours && !times.length && !p.reason &&
        !/\b(sua|doi|nghi|buoi|sang|chieu|nua ngay|ca ngay|quen|vao|ra|gui|xac nhan|sai gio|sai ca|loi thiet bi)\b/.test(details)) {
        p.reason = q;
    }
    if (type === LEAVE) {
        if (/\b(khong luong|khong huong luong)\b/.test(details)) p.type = 'Unpaid';
        else if (/\b(om|benh|sick)\b/.test(details)) p.type = 'Sick';
        else if (/\b(thai san|maternity)\b/.test(details)) p.type = 'Maternity';
        else if (/\bphep nam\b/.test(details) || !p.type) p.type = 'Annual';
        const duration = details.match(/\b(\d+(?:[.,]\d+)?)\s+ngay\b/);
        if (duration) p.requested_days = Number(duration[1].replace(',', '.'));
        if (/\bsang\b/.test(details.replace(/\b(?:doi|chuyen|sua) sang\b/, ''))) p.leave_period = 'morning';
        if (/\bchieu\b/.test(details)) p.leave_period = 'afternoon';
        if (/\b(ca ngay|nguyen ngay)\b/.test(details)) {
            delete p.leave_period;
            delete p.half_day;
        }
        if (/\bnua ngay\b/.test(details) || p.requested_days === 0.5) p.half_day = true;
        if (p.half_day && !p.leave_period) return ask('Bạn nghỉ buổi sáng hay buổi chiều?');
        if (!p.start_date) return ask('Ngày bắt đầu, ngày kết thúc và lý do xin nghỉ của bạn là gì? Nếu nghỉ một ngày, bạn chỉ cần ghi ngày đó.');
        if (p.leave_period && p.start_date !== p.end_date) return ask('Vui lòng chọn một ngày cụ thể cho đơn nửa ngày hoặc ghi “cả ngày”.');
        p.total_days = p.leave_period ? 0.5 : (Date.parse(p.end_date) - Date.parse(p.start_date)) / DAY + 1;
        if (p.requested_days != null && p.total_days !== p.requested_days) {
            delete p.start_date;
            delete p.end_date;
            delete p.requested_days;
            return ask('Số ngày nghỉ chưa khớp. Bạn ghi rõ từ ngày nào đến ngày nào nhé.');
        }
        delete p.requested_days;
        delete p.half_day;
        if (!p.reason) return ask('Bạn cho mình biết lý do xin nghỉ nhé.');
        const label = { Annual: 'Phép năm', Sick: 'Nghỉ ốm', Maternity: 'Thai sản', Unpaid: 'Nghỉ không lương' };
        const range = display(p.start_date) + (p.start_date === p.end_date ? '' : ' – ' + display(p.end_date));
        const part = p.leave_period === 'morning' ? 'buổi sáng ' : p.leave_period === 'afternoon' ? 'buổi chiều ' : '';
        return { form, summary: label[p.type] + ' • ' + part + range + ' (' + p.total_days + ' ngày)\n' + p.reason,
            recipient: 'Quản lý phòng ban và HR' };
    }
    if (type === OT) {
        if (hours) p.hours = Number(hours[1].replace(',', '.'));
        if (/\b(tu|luc|den) \d+\s*(gio|h)|\d+\s*phut\b/.test(details)) delete p.hours;
        p.type = 'Weekday';
        if (!p.work_date) return ask('Bạn muốn tăng ca ngày nào?');
        if (!(p.hours > 0 && p.hours <= 24)) return ask('Bạn muốn đăng ký bao nhiêu giờ tăng ca? Ví dụ “1,5 giờ vì bàn giao ca”.');
        if (!p.reason) return ask('Bạn tăng ca vì lý do gì?');
        return { form, summary: 'Tăng ca • ' + display(p.work_date) + ' (' + p.hours + ' giờ)\n' + p.reason,
            recipient: 'Quản lý bộ phận' };
    }
    const previousType = p.dispute_type;
    if (/sai ca/.test(details)) p.dispute_type = 'wrong_shift';
    else if (/loi (may|thiet bi)/.test(details)) p.dispute_type = 'device_error';
    else if (/\b(gio vao|cham (?:cong )?vao|check[ -]?in)\b|^vao\b/.test(details)) p.dispute_type = 'missing_check_in';
    else if (/\b(gio (ra|ve)|cham (?:cong )?ra|check[ -]?out)\b|^ra\b/.test(details)) p.dispute_type = 'missing_check_out';
    else if (/sai gio/.test(details)) p.dispute_type = 'wrong_time';

    if (previousType !== p.dispute_type) delete p.local_time;
    delete p.proposed_check_in;
    delete p.proposed_check_out;
    const needsTime = ['missing_check_in', 'missing_check_out'].includes(p.dispute_type);
    if (needsTime && times.length) {
        const [, h, m] = times[0];
        if (times.length > 1 || Number(h) > 23 || Number(m) > 59) {
            delete p.local_time;
            return ask('Hãy nhập một mốc giờ hợp lệ theo dạng HH:mm, ví dụ 17:30.');
        }
        p.local_time = h.padStart(2, '0') + ':' + m;
    }
    if (!p.work_date) return ask('Bạn cần giải trình công ngày nào?');
    if (!p.dispute_type) return ask('Bạn thiếu giờ vào, giờ ra, sai giờ, sai ca hay gặp lỗi thiết bị?');
    if (needsTime) {
        const checkIn = p.dispute_type === 'missing_check_in';
        if (!p.local_time) return ask('Bạn đề xuất giờ ' + (checkIn ? 'vào' : 'ra') +
            ' nào trong ngày ' + display(p.work_date) + '? Nhập theo giờ Việt Nam, ví dụ “17:30 vì quên quẹt thẻ”.');
        const instant = new Date(p.work_date + 'T' + p.local_time + ':00+07:00');
        p[checkIn ? 'proposed_check_in' : 'proposed_check_out'] = instant.toISOString();
    }
    if (!p.reason) return ask('Bạn cho biết lý do cần điều chỉnh công nhé.');
    const labels = { missing_check_in: 'Thiếu giờ vào', missing_check_out: 'Thiếu giờ ra',
        wrong_time: 'Sai giờ', wrong_shift: 'Sai ca', device_error: 'Lỗi thiết bị' };
    const proposal = needsTime ? ' • Đề xuất ' + p.local_time + ' (giờ Việt Nam)' : '';
    return { form, summary: labels[p.dispute_type] + ' • ' + display(p.work_date) + proposal + '\n' + p.reason,
        recipient: 'Quản lý ca và HR' };
}

async function prepareForm(question, user, session, continuing) {
    if (!user?.employee_id) return { isForbidden: true, message: 'Tài khoản chưa được liên kết với hồ sơ nhân viên.' };
    if (isCancel(question)) {
        if (!session.form) return { cancelled: true, message: 'Không có bản nháp nào đang chờ.' };
        await saveSession(session, []);
        return { cancelled: true, message: 'Đã hủy bản nháp. Chưa gửi đơn nào.' };
    }
    const { form, message, summary, recipient } = buildForm(question, continuing ? session.form : null);
    const id = summary ? randomUUID() : null;
    await saveSession(session, ['action_draft'], { form, draftId: id });
    if (!summary) return { isActionDraft: true, missingInfo: true, message };
    return { isActionDraft: true, actionDraft: prepareActionDraft(
        form.type, user, form.payload, summary, recipient, { id, sessionId: session.sessionId },
    ) };
}

module.exports = { prepareForm, shouldContinue, buildForm, isCancel };
