const axios = require('axios');
const {
    Asset,
    Attendance,
    AttendanceDispute,
    Contract,
    Employee,
    Grievance,
    LeaveRequest,
    Overtime,
    Payroll,
    Shift,
    ShiftAssignment,
    Training,
} = require('../models');
const env = require('../config/env');
const internalPolicyService = require('./internalPolicy.service');
const chatbotActionService = require('./chatbotAction.service');
const chatbotAnalyticsService = require('./chatbotAnalytics.service');

function getUserRoleLevel(user) {
    if (!user) return 'ANONYMOUS';
    const roles = Array.isArray(user.roles) ? user.roles : [user.role].filter(Boolean);
    if (roles.some((r) => ['Admin', 'HR'].includes(r))) return 'ADMIN_HR';
    if (roles.includes('Manager')) return 'MANAGER';
    return 'EMPLOYEE';
}

function isManagementUser(user) {
    const level = getUserRoleLevel(user);
    return level === 'ADMIN_HR' || level === 'MANAGER';
}

function getEmployeeIdFromUser(user) {
    if (!user) return null;
    return user.employee_id?._id || user.employee_id || null;
}

async function getManagerDepartment(user) {
    if (!user) return null;
    if (user.employee_id && typeof user.employee_id === 'object' && user.employee_id.department) {
        return user.employee_id.department;
    }
    const empId = getEmployeeIdFromUser(user);
    if (empId) {
        const emp = await Employee.findById(empId).select('department').lean();
        return emp?.department || null;
    }
    return null;
}

function startOfDay(date = new Date()) {
    const next = new Date(date);
    next.setHours(0, 0, 0, 0);
    return next;
}

function endOfDay(date = new Date()) {
    const next = new Date(date);
    next.setHours(23, 59, 59, 999);
    return next;
}

function getMonthRange(offset = 0) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const end = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0, 23, 59, 59, 999);
    return { start, end, month: start.getMonth() + 1, year: start.getFullYear(), label: `${start.getMonth() + 1}/${start.getFullYear()}` };
}

function getYearRange(year = new Date().getFullYear()) {
    return {
        start: new Date(year, 0, 1),
        end: new Date(year, 11, 31, 23, 59, 59, 999),
        year,
        label: String(year),
    };
}

function getWeekRange(offset = 0) {
    const now = new Date();
    const day = now.getDay() || 7;
    const start = startOfDay(now);
    start.setDate(start.getDate() - day + 1 + offset * 7);
    const end = endOfDay(start);
    end.setDate(end.getDate() + 6);
    return { start, end, type: 'week', label: offset === -1 ? 'tuần trước' : 'tuần này' };
}

function normalizeText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\u0111/g, 'd')
        .replace(/\u0110/g, 'D')
        .toLowerCase();
}

function escapeRegex(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toRegex(value) {
    return new RegExp(escapeRegex(value), 'i');
}

function parseHour(value) {
    const [hour] = String(value || '').split(':').map(Number);
    return Number.isFinite(hour) ? hour : null;
}

function isNightShiftConfig(shift) {
    if (shift?.is_night_shift) return true;
    const start = parseHour(shift?.start_time);
    const end = parseHour(shift?.end_time);
    if (start === null || end === null) return false;
    return start >= 18 || end <= 8 || start > end;
}

function getRequestedShiftKind(question) {
    const text = normalizeText(question);
    if (/(night shift|ca dem|ca toi|ca khuya|ca ban dem|lam dem|truc dem)/.test(text)) return 'night';
    if (/(day shift|morning shift|ca ngay|ca sang|ca hanh chinh|ca chieu)/.test(text)) return 'day';
    return null;
}

function daysInMonth(month, year) {
    return new Date(year, month, 0).getDate();
}

function validateDateParts(day, month, year) {
    if (!Number.isInteger(month) || month < 1 || month > 12) {
        return { valid: false, reason: `Tháng ${month} không hợp lệ (tháng trong năm chỉ từ 1 đến 12).` };
    }
    const maxDays = daysInMonth(month, year);
    if (!Number.isInteger(day) || day < 1 || day > maxDays) {
        return {
            valid: false,
            reason: `Ngày ${day}/${month}/${year} không hợp lệ vì tháng ${month} năm ${year} chỉ có ${maxDays} ngày.`,
        };
    }
    return { valid: true };
}

function parseTimeRange(question) {
    const text = normalizeText(question);

    // 1. Kiểm tra các mốc thời gian đặc biệt trước
    if (/hom nay|today/.test(text)) {
        return { start: startOfDay(), end: endOfDay(), type: 'today', label: 'hôm nay' };
    }
    if (/ngay mai|tomorrow/.test(text)) {
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        return { start: startOfDay(tomorrow), end: endOfDay(tomorrow), type: 'day', label: 'ngày mai' };
    }
    if (/hom qua|yesterday/.test(text)) {
        const yesterday = new Date();
        yesterday.setDate(yesterday.getDate() - 1);
        return { start: startOfDay(yesterday), end: endOfDay(yesterday), type: 'day', label: 'hôm qua' };
    }
    if (/tuan truoc|last week/.test(text)) {
        return getWeekRange(-1);
    }
    if (/tuan nay|this week/.test(text)) {
        return getWeekRange(0);
    }
    if (/tuan toi|tuan sau|next week/.test(text)) {
        return getWeekRange(1);
    }
    if (/thang truoc|last month/.test(text)) {
        return { ...getMonthRange(-1), type: 'month' };
    }
    if (/nam nay|this year/.test(text)) {
        return { ...getYearRange(), type: 'year' };
    }

    // 1b. Khoảng thời gian tương đối: N ngày qua, N tuần qua, N tháng qua
    const relativeDaysMatch = text.match(/(?:trong\s+(?:vong\s+)?)?(\d+)\s*(?:ngay|day)\s*(?:qua|gan day|gan nhat|tro lai day|vua qua)/i)
        || text.match(/(?:trong\s+(?:vong\s+))(\d+)\s*(?:ngay|day)\b/i);
    if (relativeDaysMatch) {
        const days = Number(relativeDaysMatch[1]);
        if (days > 0 && days <= 365) {
            const end = endOfDay();
            const start = startOfDay(new Date(Date.now() - (days - 1) * 24 * 60 * 60 * 1000));
            return { start, end, days, type: 'days_range', label: `${days} ngày qua` };
        }
    }

    const relativeWeeksMatch = text.match(/(?:trong\s+(?:vong\s+)?)?(\d+)\s*(?:tuan|week)\s*(?:qua|gan day|gan nhat|tro lai day|vua qua)/i);
    if (relativeWeeksMatch) {
        const weeks = Number(relativeWeeksMatch[1]);
        if (weeks > 0 && weeks <= 52) {
            const end = endOfDay();
            const start = startOfDay(new Date(Date.now() - (weeks * 7 - 1) * 24 * 60 * 60 * 1000));
            return { start, end, weeks, type: 'weeks_range', label: `${weeks} tuần qua` };
        }
    }

    const relativeMonthsMatch = text.match(/(?:trong\s+(?:vong\s+)?)?(\d+)\s*(?:thang|month)\s*(?:qua|gan day|gan nhat|tro lai day|vua qua)/i);
    if (relativeMonthsMatch) {
        const months = Number(relativeMonthsMatch[1]);
        if (months > 0 && months <= 24) {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth() - months, 1);
            const end = endOfDay();
            return { start, end, months, type: 'months_range', label: `${months} tháng qua` };
        }
    }

    // 2. Kiểm tra định dạng Ngày/Tháng/Năm (vd: 31/02/2026, ngày 5 tháng 12 năm 2026, 05-12-2026)
    const dayMonthYearRegex = /(?:ngay|date)?\s*(\d{1,2})\s*(?:thang|\/|-)\s*(\d{1,2})(?:\s*(?:nam|\/|-)\s*(\d{4}))?/i;
    const dayMatch = text.match(dayMonthYearRegex);
    if (dayMatch && !/(?:tuan|ca)/.test(text.substring(Math.max(0, dayMatch.index - 5), dayMatch.index))) {
        const day = Number(dayMatch[1]);
        const month = Number(dayMatch[2]);
        const year = Number(dayMatch[3] || new Date().getFullYear());

        const validation = validateDateParts(day, month, year);
        if (!validation.valid) {
            return {
                isInvalidDate: true,
                invalidReason: validation.reason,
                rawDateStr: `${day}/${month}/${year}`,
            };
        }

        const date = new Date(year, month - 1, day);
        return {
            start: startOfDay(date),
            end: endOfDay(date),
            day,
            month,
            year,
            type: 'day',
            label: `${day}/${month}/${year}`,
        };
    }

    // 3. Kiểm tra định dạng Tháng/Năm (Tháng 5/2026, thang 13/2026, 05-2026)
    const monthYearRegex = /(?:thang|month|m)\s*(\d{1,2})(?:[\/\-\s]+(\d{4}))?/i;
    const monthYearMatch = text.match(monthYearRegex);
    if (monthYearMatch && !text.includes('ngay') && !text.includes('date')) {
        const month = Number(monthYearMatch[1]);
        const year = Number(monthYearMatch[2] || new Date().getFullYear());

        if (month < 1 || month > 12) {
            return {
                isInvalidDate: true,
                invalidReason: `Tháng ${month} không hợp lệ (tháng chỉ từ 1 đến 12).`,
                rawDateStr: `tháng ${month}/${year}`,
            };
        }

        const start = new Date(year, month - 1, 1);
        const end = new Date(year, month, 0, 23, 59, 59, 999);
        return { start, end, month, year, type: 'month', label: `${month}/${year}` };
    }

    // 4. Kiểm tra định dạng Năm (Nam 2026, Year 2026)
    const yearMatch = text.match(/(?:nam|year)\s*(\d{4})/i);
    if (yearMatch) {
        const year = Number(yearMatch[1]);
        if (year < 1970 || year > 2100) {
            return {
                isInvalidDate: true,
                invalidReason: `Năm ${year} nằm ngoài phạm vi hỗ trợ (1970 - 2100).`,
                rawDateStr: `năm ${year}`,
            };
        }
        return { ...getYearRange(year), type: 'year' };
    }

    // Mặc định: Tháng hiện tại
    return { ...getMonthRange(0), type: 'month' };
}

function wantsAbsentEmployees(question) {
    return /(vang|absent|khong di lam|khong lam|nghi lam|khong cham cong|chua cham cong|chua check.?in|chua den|khong co mat)/.test(normalizeText(question));
}

function wantsLateEmployees(question) {
    return /(di muon|di lam muon|late|muon gio|tre gio|den muon|vao muon|di tre|di lam tre)/.test(normalizeText(question));
}

function wantsPresentEmployees(question) {
    const text = normalizeText(question);
    return /(ai|nhan vien|danh sach|hien thi|liet ke|tim).*(da di lam|co mat|da cham cong|da check.?in|di lam hom nay)|(?:da di lam|co mat|da cham cong|da check.?in).*(ai|nhan vien|danh sach|hien thi|liet ke|tim)/.test(text);
}

function wantsMissingCheckoutEmployees(question) {
    return /(chua check.?out|chua checkout|quen check.?out|missing.?checkout|missing checkout|chua cham cong ra|chua ra ve)/.test(normalizeText(question));
}

function wantsShiftEmployees(question) {
    return getRequestedShiftKind(question) !== null;
}

function detectIntent(question) {
    const text = normalizeText(question);

    // 1. Trợ giúp / Hướng dẫn sử dụng chatbot
    if (/(tro giup|help|huong dan su dung|huong dan dung|huong dan cach|hoi duoc gi|lam duoc gi|co the lam gi|chuc nang|co the hoi gi)/.test(text)) {
        return 'help';
    }

    // 2. Chào hỏi, cảm ơn, tạm biệt, thông tin bot
    if (/(cam on|cảm ơn|thank|tks|thank you)/.test(text)) return 'thanks';
    if (/(tam biet|tạm biệt|bye|goodbye|hen gap lai)/.test(text)) return 'goodbye';
    if (/(ban la ai|em la ai|may la ai|ten gi|gioi thieu ve minh|who are you|tro ly gi)/.test(text)) return 'bot_info';
    if (/(^|\b)(chao|xin chao|hello|hi|hey|halo|alo|chao buoi|good morning|good afternoon|good evening)($|\b)/i.test(text)) return 'greeting';

    // 3. Thao tác nghiệp vụ có xác nhận (Action Draft)
    if (
        /(?:toi muon|muon|tao don|nop don|dang ky|gui don|lap don|khoi tao don|soan don)\s+(?:xin\s+)?(?:nghi phep|nghi|tang ca|ot\b|lam them gio|giai trinh|khieu nai|kien nghi)/i.test(text) ||
        /(?:toi muon|muon)\s+(?:xin\s+nghi|tang ca|lam them|giai trinh|khieu nai|kien nghi)/i.test(text)
    ) {
        return 'action_draft';
    }

    // 4. Tra cứu quy định, chính sách và tài liệu nội bộ
    if (/(so tay|tai lieu|noi quy|quy dinh|chinh sach|quy trinh|huong dan|dieu khoan|tieu chuan|dong phuc|trang phuc|quy che|giai trinh the nao|xin nghi phep the nao|gio lam viec theo quy dinh)/i.test(text)) {
        return 'policy_query';
    }

    // 5. Tư vấn & Mô phỏng quyền lợi cá nhân (OT, phép năm, biến động lương)
    if (
        /(?:uoc tinh|tinh|duoc bao nhieu|kiem duoc|tang bao nhieu).*(?:tien|luong)?.*(?:ot|tang ca|lam them)/i.test(text) ||
        /(?:ot|tang ca|lam them).*(?:duoc bao nhieu|bao nhieu tien|tinh the nao)/i.test(text) ||
        /(?:phep nam|ngay phep).*(?:con bao nhieu|con may ngay|du khong|du nghi)/i.test(text) ||
        /(?:con bao nhieu|con may).*(?:ngay phep|phep nam)/i.test(text) ||
        /(?:tai sao|vi sao|nguyen nhan|ly do)?.*(?:luong|phieu luong).*(?:thap hon|cao hon|khac|giam|tang|bi tru|bien dong)/i.test(text)
    ) {
        return 'simulate_benefit';
    }

    // 6. Cảnh báo quản trị nhân sự chủ động (Chuyên cần, Hợp đồng đến hạn)
    if (
        /(?:canh bao|nguy co|chu y).*(?:chuyen can|di muon|vang mat|hop dong|het han)/i.test(text) ||
        /(?:vi pham chuyen can|canh bao chuyen can)/i.test(text)
    ) {
        return 'proactive_alerts';
    }

    // 6b. Vinh danh & Tìm nhân viên xuất sắc / tiêu biểu / gương mẫu
    if (/(xuat sac|tieu bieu|guong mau|cham chi nhat|chuyen can nhat|nhan vien cua thang|nhan vien xuat sac|top nhan vien|khen thuong|vinh danh|star employee)/i.test(text)) {
        return 'outstanding_employees';
    }

    // 6c. So sánh & Đánh giá xu hướng giữa các phòng ban
    if (
        /(so sanh|xep hang|ty le|phong ban nao|bo phan nao).*(di muon|chuyen can|vang mat|tang ca|ot|gio lam)/i.test(text) ||
        /(di muon|chuyen can|vang mat|tang ca|ot|gio lam).*(phong ban nao|bo phan nao|cao nhat|thap nhat|nhieu nhat|it nhat)/i.test(text)
    ) {
        return 'department_comparison';
    }

    // 7. Lọc đa tiêu chí & Truy vấn số liệu nâng cao (Lương > X, Thâm niên > Y, Đi muộn > Z, Hợp đồng đến hạn)
    if (chatbotAnalyticsService.parseFilterCriteria(question)) {
        return 'advanced_filter';
    }

    // 8. Lương và Thu nhập (ưu tiên hàng đầu trong các truy vấn số liệu để bảo vệ RBAC)
    if (/(luong|payroll|salary|thu nhap|thuong|phieu luong|bang luong|quyet toan luong|net salary|gross salary)/.test(text)) {
        return 'payroll_stats';
    }

    // 6. Lịch làm việc và phân ca
    if (/(lich lam viec|lich truc|lich ca|phan ca|ca truc|ca lam viec|lich lam|ca cua toi|hom nay lam ca nao|tuan nay lam ca nao|ca dem tuan nay|doi lich|lich theo tuan)/i.test(text)) {
        return 'schedule_stats';
    }

    // 7. Tổng hợp trạng thái đơn từ cá nhân
    if (/(trang thai don|tinh trang don|cac don cua toi|don giai trinh|giai trinh cham cong|khieu nai cua toi|kien nghi cua toi|don tu)/i.test(text)) {
        return 'request_status';
    }

    // 8. Đơn nghỉ phép cá nhân / phòng ban
    if (/(nghi phep|leave|don nghi|nghi phep nam|nghi om|nghi thai san|phep ton|phep nam)/.test(text)) {
        return 'leave_stats';
    }

    // 9. Tăng ca / Làm thêm giờ
    if (/(tang ca|overtime|\bot\b|lam them|them gio|gio ot)/.test(text)) {
        return 'overtime_stats';
    }

    // 10. Hợp đồng lao động
    if (/(hop dong|contract|het han hop dong|sap het han hop dong|ky hop dong|gia han hop dong|thoi han hop dong)/.test(text)) {
        return 'contract_stats';
    }

    // 11. Đánh giá KPI & Hiệu suất
    if (/(kpi|danh gia hieu suat|danh gia nhan vien|danh gia dinh ky|xep loai hieu suat)/i.test(text)) {
        return 'kpi_stats';
    }

    // 12. Tài sản & Thiết bị
    if (/(tai san|asset|laptop|desktop|may tinh|thiet bi cap|thiet bi ban giao|serial|bao hanh)/.test(text)) {
        return 'asset_stats';
    }

    // 13. Đào tạo & Khóa học
    if (/(dao tao|training|khoa hoc|course|chung chi|lop hoc)/.test(text)) {
        return 'training_stats';
    }

    // 14. Chấm công, Phân ca, Đi muộn, Vắng mặt
    if (
        wantsAbsentEmployees(question) ||
        /(cham cong|di muon|late|vang|absent|khong di lam|khong lam|nghi lam|khong cham cong|chua cham cong|chua check.?in|chua check.?out|checkout|co mat|di lam|check.?in|attendance|gio lam|ca dem|ca ngay|ca lam|truc ca|night shift|day shift)/.test(text)
    ) {
        return 'attendance_stats';
    }

    // 15. Thống kê theo bộ phận / phòng ban
    if (/(bo phan|phong ban|department).*(nhan vien|employee|headcount|thong ke|so luong|bao nhieu|danh sach)|(nhan vien|headcount|so luong|bao nhieu).*(bo phan|phong ban|department)/.test(text)) {
        return 'department_stats';
    }

    // 16. Tìm kiếm nhân viên / Hồ sơ / Danh bạ / Thông tin cá nhân nhạy cảm
    if (
        /(tim|search|tra cuu|hien thi|thong tin|ho so|danh ba|xem|cho xem|hoi).*(nhan vien|dong nghiep|nhan su|employee|tai khoan|ngan hang|bao hiem|bhxh|bhyt|dia chi|sdt)/.test(text) ||
        /(tai khoan|so tai khoan|ngan hang|bao hiem|bhxh|bhyt|ma so thue|dia chi|ho so|ngay sinh).*(cua|nhan vien|dong nghiep|\bemp\b)/.test(text) ||
        /(tai khoan|so tai khoan|ngan hang|bao hiem|bhxh|bhyt|ma so thue|dia chi|so dien thoai|sdt)/.test(text) ||
        /\b(emp\d+|adm\d+|mgr\d+)\b/.test(text) ||
        /(nhan vien|nhan su|dong nghiep).*(ten|ma nv|sdt|email|chuc vu|vi tri)/.test(text)
    ) {
        return 'employee_search';
    }

    // 17. Báo cáo tổng quan toàn diện (chỉ khi có từ khóa rõ ràng)
    if (/(tong quan|tong hop|tinh hinh chung|overview|dashboard|bao cao chung|toan cong ty)/.test(text)) {
        return 'overview';
    }

    // 18. Mặc định là 'unclear' để hỏi lại người dùng, KHÔNG TỰ BIẾN THÀNH 'overview'
    return 'unclear';
}

function extractAfterKeyword(question, keywords) {
    const source = String(question || '').trim();
    for (const keyword of keywords) {
        const regex = new RegExp(`${keyword}\\s+(.+)`, 'i');
        const match = source.match(regex);
        if (match?.[1]) return match[1];
    }
    return '';
}

function cleanTerm(value) {
    return String(value || '')
        .replace(/^(?:cua|của|thuoc|thuộc|la|là)\s+/i, '')
        .replace(/\s+(?:la gi|là gì|nhu the nao|như thế nào)$/i, '')
        .replace(/\s+(?:co|có|bao nhieu|bao nhiêu|gom|gồm|co nhung ai|có những ai|nhung ai|những ai|dang lam gi|đang làm gì).*$/i, '')
        .replace(/\s+(?:trong ngay|trong ngày|hom nay|hôm nay|hom qua|hôm qua|thang nay|tháng này|tuan nay|tuần này).*$/i, '')
        .replace(/[?!.]+$/g, '')
        .trim();
}

function extractDepartmentTerm(question) {
    const term = extractAfterKeyword(question, ['bộ phận', 'bo phan', 'phòng ban', 'phong ban', 'department', 'phòng', 'phong']);
    return cleanTerm(term);
}

function extractSearchTerm(question) {
    const codeMatch = String(question || '').match(/\b([A-Za-z]{2,6}\d{3,6})\b/);
    if (codeMatch) return codeMatch[1].toUpperCase();

    const term = extractAfterKeyword(question, ['tên', 'ten', 'mã', 'ma', 'code', 'search', 'tìm', 'tim', 'tra cứu', 'tra cuu', 'nhân viên', 'nhan vien', 'của', 'cua']);
    return cleanTerm(term || question);
}

function extractStatus(question, allowed) {
    const text = normalizeText(question);
    const statusMap = [
        ['Active', /dang hoat dong|active|con lam|dang lam/],
        ['Inactive', /tam ngung|inactive/],
        ['Terminated', /da nghi|nghi viec|terminated/],
        ['Pending', /cho duyet|pending|dang cho/],
        ['Approved', /da duyet|approved/],
        ['Rejected', /tu choi|rejected/],
        ['Cancelled', /da huy|cancelled|canceled/],
        ['Draft', /nhap|draft/],
        ['Signed', /da ky|signed/],
        ['Finalized', /chot|finalized/],
        ['Available', /san sang|available|chua cap/],
        ['Assigned', /da cap|assigned/],
        ['Maintenance', /bao tri|maintenance/],
        ['Broken', /hong|broken/],
        ['Lost', /mat|lost/],
    ];

    for (const [status, regex] of statusMap) {
        if (regex.test(text) && (!allowed || allowed.includes(status))) return status;
    }
    return null;
}

function wantsDetails(question) {
    return /(hien thi|toan bo|day du|chi tiet|danh sach|thong tin|liet ke|show|list|detail)/.test(normalizeText(question));
}

function isTopQuery(question) {
    return /(top|nhieu nhat|cao nhat|lon nhat|it nhat|thap nhat)/.test(normalizeText(question));
}

function formatDate(value) {
    return value ? new Date(value).toLocaleDateString('vi-VN') : 'Chưa có';
}

function formatMoney(value) {
    return `${new Intl.NumberFormat('vi-VN').format(Number(value || 0))} VND`;
}

function isAskingSensitiveField(text) {
    return /(tai khoan|so tai khoan|ngan hang|bank|bao hiem|bhxh|bhyt|ma so thue|dia chi|nha o|thuong tru|tam tru|so dien thoai|sdt)/.test(text);
}

function isAskingSelf(text) {
    return /(cua toi|cua minh|ban than|ca nhan|my\b|mine\b|minh\b)/.test(text);
}

function sanitizeEmployee(employee, currentUser) {
    if (!employee) return null;
    const roleLevel = getUserRoleLevel(currentUser);
    const userEmployeeId = getEmployeeIdFromUser(currentUser);
    const isSelf = userEmployeeId && String(employee._id || employee.id) === String(userEmployeeId);

    const contact = employee.contact || {};
    const insurance = employee.insurance || {};
    const bankAccounts = Array.isArray(employee.bank_accounts) ? employee.bank_accounts : [];

    // 1. Quản trị viên (Admin/HR) hoặc Chính bản thân nhân viên: Xem toàn bộ thông tin
    if (roleLevel === 'ADMIN_HR' || isSelf) {
        return {
            id: employee._id || employee.id,
            employee_code: employee.employee_code,
            full_name: employee.full_name,
            date_of_birth: employee.date_of_birth,
            gender: employee.gender,
            department: employee.department,
            position: employee.position,
            status: employee.status,
            hire_date: employee.hire_date,
            contact: {
                email: contact.email,
                phone: contact.phone,
                permanent_address: contact.permanent_address,
                current_address: contact.current_address,
            },
            insurance: {
                tax_code: insurance.tax_code,
                social_insurance: insurance.social_insurance,
                health_insurance: insurance.health_insurance,
            },
            bank_accounts: bankAccounts.map((account) => ({
                bank_name: account.bank_name,
                account_number: account.account_number,
                account_holder: account.account_holder,
            })),
            isSelf: Boolean(isSelf),
            isSensitiveMasked: false,
            createdAt: employee.createdAt,
            updatedAt: employee.updatedAt,
        };
    }

    // 2. Quản lý (Manager): Xem thông tin công việc và liên lạc phục vụ công tác
    if (roleLevel === 'MANAGER') {
        return {
            id: employee._id || employee.id,
            employee_code: employee.employee_code,
            full_name: employee.full_name,
            gender: employee.gender,
            department: employee.department,
            position: employee.position,
            status: employee.status,
            hire_date: employee.hire_date,
            contact: {
                email: contact.email,
                phone: contact.phone,
            },
            isSelf: false,
            isSensitiveMasked: true,
            createdAt: employee.createdAt,
            updatedAt: employee.updatedAt,
        };
    }

    // 3. Nhân viên thông thường (Employee) xem đồng nghiệp:
    return {
        id: employee._id || employee.id,
        employee_code: employee.employee_code,
        full_name: employee.full_name,
        department: employee.department,
        position: employee.position,
        status: employee.status,
        contact: {
            email: contact.email,
        },
        isSelf: false,
        isSensitiveMasked: true,
    };
}

function sanitizePayroll(payroll, isSelf = false) {
    if (!payroll) return null;
    return {
        id: payroll._id || payroll.id,
        month: payroll.month,
        year: payroll.year,
        basic_salary: payroll.basic_salary,
        base_salary: payroll.base_salary,
        net_salary: payroll.net_salary,
        total_work_hours: payroll.total_work_hours,
        standard_working_days: payroll.standard_working_days,
        total_overtime_hours: payroll.total_overtime_hours,
        overtime_salary: payroll.overtime_salary,
        allowance: payroll.allowance,
        deduction: payroll.deduction,
        status: payroll.status,
        isSelf,
    };
}

// -------------------------------------------------------------
// NHÓM 1: LỊCH LÀM VIỆC VÀ PHÂN CA (SCHEDULE & SHIFTS)
// -------------------------------------------------------------
async function getScheduleStats(question, currentUser = null) {
    const range = parseTimeRange(question);
    if (range.isInvalidDate) {
        return {
            isForbidden: false,
            isInvalidDate: true,
            message: `Dạ thông tin thời gian tra cứu không hợp lệ: ${range.invalidReason}\n\nAnh/chị vui lòng kiểm tra lại ngày tháng chính xác nhé! 😊`,
        };
    }

    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);

    // 1. Employee: CHỈ xem lịch ca của chính mình
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên trong hệ thống để tra cứu lịch làm việc cá nhân.',
            };
        }

        const assignments = await ShiftAssignment.find({
            employee_id: employeeId,
            work_date: { $gte: range.start, $lte: range.end },
        })
            .populate('shift_id', 'shift_name start_time end_time is_night_shift break_mins')
            .sort({ work_date: 1 })
            .lean();

        return {
            range,
            isPersonalSchedule: true,
            count: assignments.length,
            assignments: assignments.map((a) => ({
                work_date: a.work_date,
                shift: a.shift_id,
            })),
        };
    }

    // 2. Manager: xem lịch ca trong phòng ban phụ trách
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để xác định phòng ban phụ trách lịch ca.',
            };
        }
    }

    const effectiveDept = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDept ? await Employee.find({ department: toRegex(effectiveDept) }).select('_id').lean() : null;

    const match = { work_date: { $gte: range.start, $lte: range.end } };
    if (employeeMatch) match.employee_id = { $in: employeeMatch.map((e) => e._id) };

    const assignments = await ShiftAssignment.find(match)
        .populate('employee_id', 'employee_code full_name department position status')
        .populate('shift_id', 'shift_name start_time end_time is_night_shift')
        .sort({ work_date: 1 })
        .limit(100)
        .lean();

    return {
        range,
        department: effectiveDept || 'toàn công ty',
        count: assignments.length,
        assignments: assignments.map((a) => ({
            work_date: a.work_date,
            employee: sanitizeEmployee(a.employee_id, currentUser),
            shift: a.shift_id,
        })),
    };
}

// -------------------------------------------------------------
// NHÓM 2: ĐƠN TỪ CÁ NHÂN VÀ YÊU CẦU MỞ RỘNG (REQUEST STATUS)
// -------------------------------------------------------------
async function getRequestStatusStats(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);

    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên để tra cứu trạng thái đơn từ.',
            };
        }

        const [leaveRequests, overtimeRequests, attendanceDisputes, grievances] = await Promise.all([
            LeaveRequest.find({ employee_id: employeeId }).sort({ createdAt: -1 }).limit(5).lean(),
            Overtime.find({ employee_id: employeeId }).sort({ createdAt: -1 }).limit(5).lean(),
            AttendanceDispute.find({ employee_id: employeeId }).sort({ createdAt: -1 }).limit(5).lean(),
            Grievance.find({ employee_id: employeeId }).sort({ createdAt: -1 }).limit(5).lean(),
        ]);

        return {
            isPersonalRequests: true,
            totalRequests: leaveRequests.length + overtimeRequests.length + attendanceDisputes.length + grievances.length,
            leaveRequests,
            overtimeRequests,
            attendanceDisputes,
            grievances,
        };
    }

    // Manager / Admin: xem tổng số đơn chờ duyệt
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
    }
    const effectiveDept = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDept ? await Employee.find({ department: toRegex(effectiveDept) }).select('_id').lean() : null;
    const empFilter = employeeMatch ? { employee_id: { $in: employeeMatch.map((e) => e._id) } } : {};

    const [pendingLeaves, pendingOvertime, pendingDisputes, openGrievances] = await Promise.all([
        LeaveRequest.countDocuments({ ...empFilter, status: 'Pending' }),
        Overtime.countDocuments({ ...empFilter, status: 'Pending' }),
        AttendanceDispute.countDocuments({ ...empFilter, status: 'Pending' }),
        Grievance.countDocuments({ ...empFilter, status: { $in: ['Submitted', 'Assigned', 'InProgress'] } }),
    ]);

    return {
        department: effectiveDept || 'toàn công ty',
        isPersonalRequests: false,
        pendingLeaves,
        pendingOvertime,
        pendingDisputes,
        openGrievances,
    };
}

// -------------------------------------------------------------
// NHÓM 3: ĐÀO TẠO & KHÓA HỌC (TRAINING)
// -------------------------------------------------------------
async function getTrainingStats(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. Employee: xem khóa học mình đã tham gia hoặc khóa học sắp tới
    if (roleLevel === 'EMPLOYEE' && employeeId) {
        const isAskingMyCourses = /(cua toi|toi da|da tham gia|diem|ket qua|my course)/i.test(text);
        if (isAskingMyCourses) {
            const courses = await Training.find({ 'sessions.employees.employee_id': employeeId }).sort({ createdAt: -1 }).lean();
            const myCourseDetails = [];
            for (const c of courses) {
                for (const session of c.sessions || []) {
                    const empEnroll = (session.employees || []).find((e) => String(e.employee_id) === String(employeeId));
                    if (empEnroll) {
                        myCourseDetails.push({
                            course_name: c.course_name,
                            start_date: session.start_date,
                            end_date: session.end_date,
                            status: empEnroll.status || 'Đang học',
                            score: empEnroll.score !== undefined ? empEnroll.score : 'Chưa có điểm',
                        });
                    }
                }
            }

            return {
                isPersonalTraining: true,
                count: myCourseDetails.length,
                courses: myCourseDetails,
            };
        }
    }

    // 2. Mặc định: tra cứu các khóa học công ty (chung)
    const term = cleanTerm(extractAfterKeyword(question, ['khóa học', 'khoa hoc', 'course', 'đào tạo', 'dao tao', 'training']));
    const match = term ? { course_name: toRegex(term) } : {};
    const courses = await Training.find(match).sort({ course_name: 1 }).limit(wantsDetails(question) ? 30 : 10).lean();
    const totalSessions = courses.reduce((sum, course) => sum + (Array.isArray(course.sessions) ? course.sessions.length : 0), 0);
    return { isPersonalTraining: false, term, count: courses.length, totalSessions, courses };
}

// -------------------------------------------------------------
// NHÓM 4: ĐÁNH GIÁ KPI & HIỆU SUẤT (KPI & APPRAISAL)
// -------------------------------------------------------------
async function getKpiStats(question, currentUser = null) {
    return {
        isKpiQuery: true,
        status: 'OFFLINE_HR_MANAGED',
        message: 'Dạ hiện tại hệ thống HRMS phân hệ Đánh giá KPI & Hiệu suất định kỳ được quản lý trực tiếp theo chu kỳ 6 tháng và 1 năm bởi phòng Nhân sự (HR) cùng Quản lý bộ phận. Chatbot chưa mở số liệu KPI tự động qua giao diện hỏi đáp để bảo đảm tính bảo mật của đợt đánh giá. Anh/chị vui lòng liên hệ Quản lý trực tiếp hoặc phòng HR để nhận phiếu kết quả đánh giá nhé! 😊',
    };
}

// -------------------------------------------------------------
// NHÓM 5: TRA CỨU CHÍNH SÁCH VÀ NỘI QUY (POLICY & CITATIONS)
// -------------------------------------------------------------
async function getPolicyQuery(question, currentUser = null) {
    const citations = internalPolicyService.searchPolicies(question, currentUser);
    if (!citations || citations.length === 0) {
        return {
            isPolicyQuery: true,
            hasMatch: false,
            message: 'Dạ em đã rà soát kho tài liệu quy định và chính sách nội bộ đã được phê duyệt nhưng chưa tìm thấy quy định cụ thể về nội dung anh/chị đang hỏi. Để bảo đảm tính chính xác và không tự suy đoán quy định, anh/chị vui lòng liên hệ trực tiếp phòng Nhân sự (HR) để được giải đáp chính xác nhất nhé! 😊',
        };
    }

    return {
        isPolicyQuery: true,
        hasMatch: true,
        citations,
    };
}

// -------------------------------------------------------------
// NHÓM 6: THAO TÁC NGHIỆP VỤ CÓ XÁC NHẬN (CONFIRMED ACTIONS)
// -------------------------------------------------------------
async function getActionDraft(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    if (!employeeId) {
        return {
            isForbidden: true,
            message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên trong hệ thống để thực hiện soạn thảo đơn từ nghiệp vụ.',
        };
    }

    const text = normalizeText(question);
    const range = parseTimeRange(question);

    let actionType = 'CREATE_LEAVE_REQUEST';
    if (/(tang ca|overtime|\bot\b)/i.test(text)) {
        actionType = 'CREATE_OVERTIME_REQUEST';
    } else if (/(giai trinh|quen cham cong|sai gio)/i.test(text)) {
        actionType = 'CREATE_ATTENDANCE_DISPUTE';
    } else if (/(khieu nai|kien nghi)/i.test(text)) {
        actionType = 'CREATE_GRIEVANCE';
    }

    let reason = extractAfterKeyword(question, ['vì', 'vi', 'do', 'bởi vì', 'boi vi', 'lý do', 'ly do']);
    reason = cleanTerm(reason) || 'Lý do công việc / cá nhân';

    // 1. Đơn nghỉ phép
    if (actionType === 'CREATE_LEAVE_REQUEST') {
        const hasDateInText = /(ngay|thang|\d+[\/\-]\d+|hom nay|ngay mai|tuan toi)/i.test(text);
        if (!hasDateInText) {
            return {
                isActionDraft: true,
                missingInfo: true,
                message: 'Dạ em có thể hỗ trợ anh/chị chuẩn bị đơn xin nghỉ phép ngay ạ! Anh/chị vui lòng cho em biết: **Ngày bắt đầu, ngày kết thúc và lý do xin nghỉ** nhé! 😊',
            };
        }

        const startDate = range.start || new Date();
        const endDate = range.end || startDate;
        const totalDays = Math.max(1, Math.round((endDate.getTime() - startDate.getTime()) / (24 * 3600 * 1000)) + 1);

        const payload = {
            type: /(om|benh|sick)/i.test(text) ? 'Sick' : /(thai san|maternity)/i.test(text) ? 'Maternity' : 'Annual',
            start_date: startDate.toISOString().split('T')[0],
            end_date: endDate.toISOString().split('T')[0],
            total_days: totalDays,
            reason,
        };

        const summary = `Đơn xin nghỉ phép (${payload.type}): Từ ngày ${formatDate(startDate)} đến ngày ${formatDate(endDate)} (${totalDays} ngày). Lý do: "${reason}".`;
        const draft = chatbotActionService.prepareActionDraft(actionType, currentUser, payload, summary, 'Quản lý phòng ban & HR');

        return {
            isActionDraft: true,
            actionDraft: draft,
        };
    }

    // 2. Đơn tăng ca
    if (actionType === 'CREATE_OVERTIME_REQUEST') {
        const hoursMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:gio|tieng|h)/);
        const hours = hoursMatch ? Number(hoursMatch[1]) : 2;
        const workDate = range.start || new Date();

        const payload = {
            work_date: workDate.toISOString().split('T')[0],
            hours,
            type: 'Regular',
            reason,
        };

        const summary = `Đăng ký làm thêm giờ (OT): Ngày ${formatDate(workDate)} (${hours} giờ). Lý do: "${reason}".`;
        const draft = chatbotActionService.prepareActionDraft(actionType, currentUser, payload, summary, 'Quản lý bộ phận');

        return {
            isActionDraft: true,
            actionDraft: draft,
        };
    }

    // 3. Giải trình chấm công
    if (actionType === 'CREATE_ATTENDANCE_DISPUTE') {
        const workDate = range.start || new Date();
        const payload = {
            work_date: workDate.toISOString().split('T')[0],
            dispute_type: 'missing_check_out',
            reason,
        };

        const summary = `Giải trình chấm công: Ngày ${formatDate(workDate)}. Nội dung: "${reason}".`;
        const draft = chatbotActionService.prepareActionDraft(actionType, currentUser, payload, summary, 'Quản lý ca & HR');

        return {
            isActionDraft: true,
            actionDraft: draft,
        };
    }

    // 4. Kiến nghị / khiếu nại
    const payload = {
        title: cleanTerm(extractAfterKeyword(question, ['khiếu nại', 'khieu nai', 'kiến nghị', 'kien nghi', 'về', 've'])) || 'Kiến nghị của nhân viên',
        category: 'workplace',
        content: reason,
        message: reason,
    };
    const summary = `Gửi kiến nghị / khiếu nại nhân sự: "${payload.title}". Nội dung: "${reason}".`;
    const draft = chatbotActionService.prepareActionDraft('CREATE_GRIEVANCE', currentUser, payload, summary, 'Phòng Nhân sự & Công đoàn');

    return {
        isActionDraft: true,
        actionDraft: draft,
    };
}

// -------------------------------------------------------------
// NHÓM TRUY VẤN CŨ ĐÃ ĐƯỢC CHUẨN HÓA RBAC (SEARCH, STATS)
// -------------------------------------------------------------
async function searchEmployees(question, currentUser = null) {
    const text = normalizeText(question);
    const roleLevel = getUserRoleLevel(currentUser);
    const userEmployeeId = getEmployeeIdFromUser(currentUser);

    if (roleLevel === 'EMPLOYEE' && isAskingSensitiveField(text) && !isAskingSelf(text)) {
        return {
            isForbidden: true,
            message: 'Dạ vì lý do bảo mật quyền riêng tư và an toàn dữ liệu nội bộ, anh/chị chỉ có thể tra cứu thông tin bảo hiểm, địa chỉ cá nhân và tài khoản ngân hàng của chính bản thân mình ạ.',
        };
    }

    if (isAskingSelf(text) && currentUser && !String(question || '').match(/\b([A-Za-z]{2,6}\d{3,6})\b/)) {
        if (!userEmployeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên trong hệ thống. Vui lòng liên hệ bộ phận HR/Admin để cập nhật thông tin cá nhân ạ.',
            };
        }
        const myDoc = await Employee.findById(userEmployeeId).lean();
        if (myDoc) {
            return {
                term: 'cá nhân',
                department: myDoc.department,
                status: myDoc.status,
                includeDetails: true,
                count: 1,
                employees: [sanitizeEmployee(myDoc, currentUser)],
            };
        }
    }

    const term = extractSearchTerm(question);
    const status = extractStatus(question, ['Active', 'Inactive', 'Terminated']);
    const department = extractDepartmentTerm(question);
    const query = {};

    if (status) query.status = status;
    if (department) query.department = toRegex(department);

    if (term && !department) {
        const regex = toRegex(term);
        query.$or = [
            { full_name: regex },
            { employee_code: regex },
            { department: regex },
            { position: regex },
            { 'contact.email': regex },
            { 'contact.phone': regex },
        ];
    }

    const employees = await Employee.find(query)
        .select('employee_code full_name date_of_birth gender contact department position status hire_date insurance bank_accounts createdAt updatedAt')
        .sort({ department: 1, full_name: 1 })
        .limit(wantsDetails(question) ? 100 : 30)
        .lean();

    return {
        term,
        department,
        status,
        includeDetails: wantsDetails(question),
        count: employees.length,
        employees: employees.map((emp) => sanitizeEmployee(emp, currentUser)),
    };
}

async function getDepartmentStats(question, currentUser = null) {
    const department = extractDepartmentTerm(question);
    const match = department ? { department: toRegex(department) } : {};
    const includeDetails = wantsDetails(question);

    const [total, active, inactive, terminated, employees, byPosition] = await Promise.all([
        Employee.countDocuments(match),
        Employee.countDocuments({ ...match, status: 'Active' }),
        Employee.countDocuments({ ...match, status: 'Inactive' }),
        Employee.countDocuments({ ...match, status: 'Terminated' }),
        Employee.find(match)
            .select('employee_code full_name date_of_birth gender contact department position status hire_date insurance bank_accounts createdAt updatedAt')
            .sort({ status: 1, full_name: 1 })
            .limit(includeDetails ? 100 : 30)
            .lean(),
        Employee.aggregate([
            { $match: match },
            { $group: { _id: '$position', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
        ]),
    ]);

    return {
        department: department || 'tất cả',
        includeDetails,
        total,
        active,
        inactive,
        terminated,
        byPosition,
        employees: employees.map((emp) => sanitizeEmployee(emp, currentUser)),
    };
}

async function getAttendanceStats(question, currentUser = null) {
    const range = parseTimeRange(question);
    if (range.isInvalidDate) {
        return {
            isForbidden: false,
            isInvalidDate: true,
            message: `Dạ thông tin thời gian tra cứu không hợp lệ: ${range.invalidReason}\n\nAnh/chị vui lòng kiểm tra lại ngày tháng chính xác để em hỗ trợ tra cứu đúng số liệu nhé! 😊`,
        };
    }

    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);

    // 1. VAI TRÒ EMPLOYEE
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên trong hệ thống. Vui lòng liên hệ bộ phận HR/Admin để được hỗ trợ liên kết tài khoản trước khi tra cứu chấm công ạ.',
            };
        }

        const text = normalizeText(question);
        const isAskingOthersOrCompany =
            wantsAbsentEmployees(question) ||
            wantsLateEmployees(question) ||
            wantsPresentEmployees(question) ||
            wantsMissingCheckoutEmployees(question) ||
            wantsShiftEmployees(question) ||
            /(toan cong ty|tat ca|ai di lam|ai di muon|ai vang|ca dem|ca ngay|danh sach di lam)/.test(text);

        if (isAskingOthersOrCompany && !isAskingSelf(text)) {
            return {
                isForbidden: true,
                message: 'Dạ vì lý do bảo mật và phân quyền nội bộ, tính năng theo dõi tình hình chấm công và giám sát ca làm việc của nhân sự khác chỉ dành cho Quản lý phòng ban và HR/Admin ạ. Bạn có thể tra cứu lịch sử chấm công cá nhân của mình nhé! 😊',
            };
        }

        const records = await Attendance.find({
            employee_id: employeeId,
            work_date: { $gte: range.start, $lte: range.end },
        }).sort({ work_date: -1 }).lean();

        const daysPresent = records.filter((r) => r.check_in).length;
        const lateRecords = records.filter((r) => Number(r.late_minutes || 0) > 0);
        const totalLateMinutes = lateRecords.reduce((sum, r) => sum + Number(r.late_minutes || 0), 0);
        const today = new Date();
        const todayRecord = records.find((r) => {
            const d = new Date(r.work_date);
            return d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
        });

        return {
            range,
            isPersonalAttendance: true,
            daysPresent,
            lateCount: lateRecords.length,
            totalLateMinutes,
            todayRecord,
            recordsCount: records.length,
        };
    }

    // 2. VAI TRÒ MANAGER
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết với hồ sơ nhân viên để xác định phòng ban phụ trách. Vui lòng liên hệ Quản trị viên hệ thống ạ.',
            };
        }

        const requestedDept = extractDepartmentTerm(question);
        if (requestedDept && !normalizeText(requestedDept).includes(normalizeText(managerDept)) && !normalizeText(managerDept).includes(normalizeText(requestedDept))) {
            return {
                isForbidden: true,
                message: `Dạ anh/chị đang phụ trách bộ phận "${managerDept}". Theo chính sách phân quyền, anh/chị chỉ có quyền theo dõi tình hình chấm công của nhân sự thuộc bộ phận "${managerDept}" thôi ạ.`,
            };
        }
    }

    // 3. ADMIN/HR HOẶC MANAGER (ĐƯỢC SCOPE PHÒNG BAN)
    const effectiveDepartment = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDepartment ? await Employee.find({ department: toRegex(effectiveDepartment) }).select('_id').lean() : null;
    const match = { work_date: { $gte: range.start, $lte: range.end } };
    if (employeeMatch) match.employee_id = { $in: employeeMatch.map((employee) => employee._id) };
    if (wantsLateEmployees(question)) match.late_minutes = { $gt: 0 };

    const [activeEmployees, records, lateCount, byStatus, topLate] = await Promise.all([
        Employee.countDocuments(effectiveDepartment ? { department: toRegex(effectiveDepartment), status: 'Active' } : { status: 'Active' }),
        Attendance.countDocuments(match),
        Attendance.countDocuments({ ...match, late_minutes: { $gt: 0 } }),
        Attendance.aggregate([
            { $match: match },
            { $group: { _id: '$status', count: { $sum: 1 }, worked_hours: { $sum: '$worked_hours' }, late_minutes: { $sum: '$late_minutes' } } },
            { $sort: { count: -1 } },
        ]),
        Attendance.aggregate([
            { $match: { ...match, late_minutes: { $gt: 0 } } },
            { $group: { _id: '$employee_id', count: { $sum: 1 }, late_minutes: { $sum: '$late_minutes' } } },
            { $sort: { late_minutes: -1 } },
            { $limit: 5 },
            { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'employee' } },
            { $unwind: '$employee' },
            { $project: { count: 1, late_minutes: 1, 'employee.employee_code': 1, 'employee.full_name': 1, 'employee.department': 1 } },
        ]),
    ]);

    let absentEmployees = [];
    let onLeaveEmployees = [];
    let lateEmployees = [];
    let presentEmployees = [];
    let missingCheckoutEmployees = [];
    let shiftEmployees = [];
    const shiftKind = getRequestedShiftKind(question);

    if (shiftKind) {
        const allShifts = await Shift.find({}).select('shift_name start_time end_time is_night_shift').lean();
        const matchedShifts = allShifts.filter((shift) => (
            shiftKind === 'night' ? isNightShiftConfig(shift) : !isNightShiftConfig(shift)
        ));
        const assignments = matchedShifts.length > 0
            ? await ShiftAssignment.find({
                work_date: { $gte: range.start, $lte: range.end },
                shift_id: { $in: matchedShifts.map((shift) => shift._id) },
            })
                .populate('employee_id', 'employee_code full_name department position status contact.email contact.phone hire_date')
                .populate('shift_id', 'shift_name start_time end_time is_night_shift')
                .sort({ work_date: 1 })
                .lean()
            : [];

        const assignmentEmployeeIds = assignments
            .map((assignment) => assignment.employee_id?._id || assignment.employee_id)
            .filter(Boolean);
        const attendanceRecords = assignmentEmployeeIds.length > 0
            ? await Attendance.find({
                employee_id: { $in: assignmentEmployeeIds },
                work_date: { $gte: range.start, $lte: range.end },
            }).select('employee_id work_date check_in check_out late_minutes status worked_hours').lean()
            : [];
        const attendanceByEmployeeAndDate = new Map(
            attendanceRecords.map((record) => [`${record.employee_id}:${new Date(record.work_date).toISOString()}`, record]),
        );

        shiftEmployees = assignments
            .filter((assignment) => assignment.employee_id)
            .filter((assignment) => !effectiveDepartment || toRegex(effectiveDepartment).test(assignment.employee_id.department || ''))
            .map((assignment) => {
                const record = attendanceByEmployeeAndDate.get(`${assignment.employee_id._id}:${new Date(assignment.work_date).toISOString()}`);
                return {
                    employee: sanitizeEmployee(assignment.employee_id, currentUser),
                    shift: assignment.shift_id,
                    work_date: assignment.work_date,
                    check_in: record?.check_in || null,
                    check_out: record?.check_out || null,
                    status: record?.status || 'Chưa chấm công',
                    late_minutes: record?.late_minutes || 0,
                    worked_hours: record?.worked_hours || 0,
                };
            });
    }

    if (wantsLateEmployees(question)) {
        const lateRecords = await Attendance.find({
            ...match,
            late_minutes: { $gt: 0 },
        })
            .populate('employee_id', 'employee_code full_name department position status contact.email contact.phone hire_date')
            .sort({ late_minutes: -1, check_in: 1 })
            .limit(100)
            .lean();

        lateEmployees = lateRecords
            .filter((record) => record.employee_id)
            .map((record) => ({
                employee: sanitizeEmployee(record.employee_id, currentUser),
                check_in: record.check_in,
                check_out: record.check_out,
                late_minutes: record.late_minutes,
                worked_hours: record.worked_hours,
                status: record.status,
            }));
    }

    if (wantsPresentEmployees(question)) {
        const presentRecords = await Attendance.find(match)
            .populate('employee_id', 'employee_code full_name department position status contact.email contact.phone hire_date')
            .sort({ check_in: 1 })
            .limit(50)
            .lean();

        presentEmployees = presentRecords
            .filter((record) => record.employee_id)
            .map((record) => ({
                employee: sanitizeEmployee(record.employee_id, currentUser),
                check_in: record.check_in,
                check_out: record.check_out,
                late_minutes: record.late_minutes,
                worked_hours: record.worked_hours,
                status: record.status,
            }));
    }

    if (wantsMissingCheckoutEmployees(question)) {
        const missingRecords = await Attendance.find({
            ...match,
            check_in: { $ne: null },
            $or: [{ check_out: null }, { status: 'MissingCheckout' }],
        })
            .populate('employee_id', 'employee_code full_name department position status contact.email contact.phone hire_date')
            .sort({ check_in: 1 })
            .limit(50)
            .lean();

        missingCheckoutEmployees = missingRecords
            .filter((record) => record.employee_id)
            .map((record) => ({
                employee: sanitizeEmployee(record.employee_id, currentUser),
                check_in: record.check_in,
                status: record.status,
            }));
    }

    if (wantsAbsentEmployees(question)) {
        const employeeQuery = effectiveDepartment ? { department: toRegex(effectiveDepartment), status: 'Active' } : { status: 'Active' };
        const [activeList, attendanceList, leaveList] = await Promise.all([
            Employee.find(employeeQuery)
                .select('employee_code full_name department position status contact.email contact.phone hire_date')
                .sort({ department: 1, full_name: 1 })
                .lean(),
            Attendance.find({ work_date: { $gte: range.start, $lte: range.end } }).select('employee_id').lean(),
            LeaveRequest.find({
                status: 'Approved',
                start_date: { $lte: range.end },
                end_date: { $gte: range.start },
            }).populate('employee_id', 'employee_code full_name department position status contact.email contact.phone hire_date').lean(),
        ]);

        const attendedIds = new Set(attendanceList.map((item) => String(item.employee_id)));
        const leaveIds = new Set(
            leaveList
                .map((item) => item.employee_id?._id || item.employee_id)
                .filter(Boolean)
                .map(String),
        );

        absentEmployees = activeList
            .filter((employee) => !attendedIds.has(String(employee._id)) && !leaveIds.has(String(employee._id)))
            .map((emp) => sanitizeEmployee(emp, currentUser));

        onLeaveEmployees = leaveList
            .map((item) => item.employee_id)
            .filter(Boolean)
            .map((emp) => sanitizeEmployee(emp, currentUser));
    }

    return {
        range,
        department: effectiveDepartment || 'toàn công ty',
        activeEmployees,
        attendanceRecords: records,
        lateCount,
        byStatus,
        topLate,
        lateEmployees,
        presentEmployees,
        missingCheckoutEmployees,
        shiftEmployees,
        shiftKind,
        absentEmployees,
        onLeaveEmployees,
        isAbsentQuery: wantsAbsentEmployees(question),
        isLateQuery: wantsLateEmployees(question),
        isPresentQuery: wantsPresentEmployees(question),
        isMissingCheckoutQuery: wantsMissingCheckoutEmployees(question),
        isShiftQuery: wantsShiftEmployees(question),
    };
}

async function getPayrollStats(question, currentUser = null) {
    const range = parseTimeRange(question);
    if (range.isInvalidDate) {
        return {
            isForbidden: false,
            isInvalidDate: true,
            message: `Dạ thông tin thời gian tra cứu không hợp lệ: ${range.invalidReason}\n\nAnh/chị vui lòng kiểm tra lại ngày tháng chính xác nhé! 😊`,
        };
    }

    const status = extractStatus(question, ['Draft', 'Finalized']);
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. VAI TRÒ EMPLOYEE: CHỈ ĐƯỢC XEM PHIẾU LƯƠNG CỦA CHÍNH MÌNH
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của anh/chị chưa được liên kết với hồ sơ nhân viên trong hệ thống. Vui lòng liên hệ bộ phận HR/Admin để được hỗ trợ liên kết tài khoản trước khi tra cứu phiếu lương cá nhân ạ.',
            };
        }

        const asksSomeoneElse = /(?:cua|cua nhan vien|cua dong nghiep|cua sep|cua giam doc)\s+(?!toi\b|minh\b|em\b|ca nhan\b|ban than\b)[a-z0-9_]+/i.test(text);
        const asksCompanyOrTop =
            isTopQuery(question) ||
            /(toan cong ty|tat ca|cong ty|toan bo|ai luong|top luong|quy luong|tong quy|tong luong|bang luong chung|bang luong toan|bang luong cong ty|luong sep|luong giam doc|dong nghiep|nhan vien khac|phong ban)/i.test(text);
        const hasOtherCode = String(question || '').match(/\b([A-Za-z]{2,6}\d{3,6})\b/);
        const myEmpCode = currentUser?.employee_id?.employee_code || '';
        const hasOtherCodeDifferent = hasOtherCode && (!myEmpCode || hasOtherCode[1].toUpperCase() !== myEmpCode.toUpperCase());
        const isGeneralPayrollTable = /bang luong/i.test(text) && !/(cua toi|cua minh|cua em|ca nhan|ban than)/i.test(text);

        if (asksSomeoneElse || asksCompanyOrTop || hasOtherCodeDifferent || isGeneralPayrollTable) {
            return {
                isForbidden: true,
                message: 'Dạ vì lý do bảo mật dữ liệu tiền lương theo quy định nội bộ và Nghị định 13/2023/NĐ-CP, em không thể cung cấp số liệu lương toàn công ty hay của nhân sự khác ạ. Em có thể hỗ trợ anh/chị tra cứu phiếu lương cá nhân của riêng mình nhé! 😊',
            };
        }

        const payrollQuery = { employee_id: employeeId };
        if (range.type === 'month' || range.type === 'today' || range.type === 'day') {
            payrollQuery.month = range.month || new Date(range.start).getMonth() + 1;
            payrollQuery.year = range.year || new Date(range.start).getFullYear();
        } else if (range.type === 'year') {
            payrollQuery.year = range.year;
        }

        const payroll = await Payroll.findOne(payrollQuery)
            .sort({ year: -1, month: -1 })
            .lean();

        return {
            range,
            isPersonalPayroll: true,
            payroll: sanitizePayroll(payroll, true),
        };
    }

    // 2. VAI TRÒ MANAGER: KHÔNG ĐƯỢC XEM BẢNG LƯƠNG/TỔNG QUỸ LƯƠNG CÔNG TY HOẶC LƯƠNG NHÂN SỰ KHÁC
    if (roleLevel === 'MANAGER') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để tra cứu phiếu lương cá nhân.',
            };
        }

        if (isAskingSelf(text) || /(phieu luong|luong cua toi|luong ca nhan)/.test(text)) {
            const payrollQuery = { employee_id: employeeId };
            if (range.type === 'month' || range.type === 'today' || range.type === 'day') {
                payrollQuery.month = range.month || new Date(range.start).getMonth() + 1;
                payrollQuery.year = range.year || new Date(range.start).getFullYear();
            } else if (range.type === 'year') {
                payrollQuery.year = range.year;
            }

            const payroll = await Payroll.findOne(payrollQuery)
                .sort({ year: -1, month: -1 })
                .lean();

            return {
                range,
                isPersonalPayroll: true,
                payroll: sanitizePayroll(payroll, true),
            };
        }

        return {
            isForbidden: true,
            message: 'Dạ dữ liệu tiền lương và tổng quỹ lương thuộc thẩm quyền quản trị bảo mật của Ban Giám đốc và phòng Nhân sự (HR/Admin). Quản lý chỉ có thể tra cứu phiếu lương cá nhân của chính mình ạ.',
        };
    }

    // 3. VAI TRÒ ADMIN/HR: XEM BÁO CÁO LƯƠNG TOÀN CÔNG TY HOẶC NHÂN SỰ CỤ THỂ
    const match = {};
    if (range.type === 'month' || range.type === 'today' || range.type === 'day') {
        match.month = range.month || new Date(range.start).getMonth() + 1;
        match.year = range.year || new Date(range.start).getFullYear();
    } else if (range.type === 'year') {
        match.year = range.year;
    }
    if (status) match.status = status;

    const [byStatus, topEmployees] = await Promise.all([
        Payroll.aggregate([
            { $match: match },
            {
                $group: {
                    _id: '$status',
                    count: { $sum: 1 },
                    net_salary: { $sum: '$net_salary' },
                    overtime_salary: { $sum: '$overtime_salary' },
                    allowance: { $sum: '$allowance' },
                    deduction: { $sum: '$deduction' },
                },
            },
            { $sort: { net_salary: -1 } },
        ]),
        Payroll.find(match)
            .populate('employee_id', 'employee_code full_name department')
            .sort({ net_salary: isTopQuery(question) && /thap nhat|it nhat/.test(normalizeText(question)) ? 1 : -1 })
            .limit(5)
            .lean(),
    ]);

    return {
        range,
        status,
        byStatus,
        topEmployees: topEmployees.map((item) => ({
            employee: item.employee_id,
            net_salary: item.net_salary,
            total_work_hours: item.total_work_hours,
            total_overtime_hours: item.total_overtime_hours,
            status: item.status,
        })),
    };
}

async function getLeaveStats(question, currentUser = null) {
    const range = parseTimeRange(question);
    if (range.isInvalidDate) {
        return {
            isForbidden: false,
            isInvalidDate: true,
            message: `Dạ thông tin thời gian tra cứu không hợp lệ: ${range.invalidReason}\n\nAnh/chị vui lòng kiểm tra lại ngày tháng chính xác nhé! 😊`,
        };
    }

    const status = extractStatus(question, ['Pending', 'Approved', 'Rejected', 'Cancelled']);
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. VAI TRÒ EMPLOYEE
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của bạn chưa được liên kết với hồ sơ nhân viên trong hệ thống để tra cứu đơn nghỉ phép cá nhân.',
            };
        }

        if (/(toan cong ty|tat ca|danh sach tat ca|nhan vien khac|ai nghi)/.test(text) && !isAskingSelf(text)) {
            return {
                isForbidden: true,
                message: 'Dạ bạn chỉ có quyền tra cứu tình trạng đơn xin nghỉ phép cá nhân của mình ạ.',
            };
        }

        const query = {
            employee_id: employeeId,
            start_date: { $lte: range.end },
            end_date: { $gte: range.start },
        };
        if (status) query.status = status;
        const requests = await LeaveRequest.find(query).sort({ start_date: -1 }).lean();
        return { range, status, isPersonalLeave: true, requests };
    }

    // 2. VAI TRÒ MANAGER: GIỚI HẠN TRONG PHÒNG BAN PHỤ TRÁCH
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để xác định phòng ban phụ trách.',
            };
        }
    }

    const effectiveDept = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDept ? await Employee.find({ department: toRegex(effectiveDept) }).select('_id').lean() : null;

    const match = {
        start_date: { $lte: range.end },
        end_date: { $gte: range.start },
    };
    if (status) match.status = status;
    if (employeeMatch) match.employee_id = { $in: employeeMatch.map((emp) => emp._id) };

    const [byStatus, topEmployees, recent] = await Promise.all([
        LeaveRequest.aggregate([
            { $match: match },
            { $group: { _id: '$status', count: { $sum: 1 }, total_days: { $sum: '$total_days' } } },
            { $sort: { count: -1 } },
        ]),
        LeaveRequest.aggregate([
            { $match: match },
            { $group: { _id: '$employee_id', requests: { $sum: 1 }, total_days: { $sum: '$total_days' } } },
            { $sort: { total_days: -1 } },
            { $limit: 5 },
            { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'employee' } },
            { $unwind: '$employee' },
            { $project: { requests: 1, total_days: 1, 'employee.employee_code': 1, 'employee.full_name': 1, 'employee.department': 1 } },
        ]),
        LeaveRequest.find(match).populate('employee_id', 'employee_code full_name department').sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    return {
        range,
        status,
        department: effectiveDept || 'toàn công ty',
        byStatus,
        topEmployees,
        recent,
    };
}

async function getOvertimeStats(question, currentUser = null) {
    const range = parseTimeRange(question);
    if (range.isInvalidDate) {
        return {
            isForbidden: false,
            isInvalidDate: true,
            message: `Dạ thông tin thời gian tra cứu không hợp lệ: ${range.invalidReason}\n\nAnh/chị vui lòng kiểm tra lại ngày tháng chính xác nhé! 😊`,
        };
    }

    const status = extractStatus(question, ['Pending', 'Approved', 'Rejected', 'Cancelled']);
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. VAI TRÒ EMPLOYEE
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của bạn chưa được liên kết với hồ sơ nhân viên trong hệ thống để tra cứu làm thêm giờ (OT).',
            };
        }

        if (/(toan cong ty|tat ca|ai tang ca|top ot|nhan vien khac)/.test(text) && !isAskingSelf(text)) {
            return {
                isForbidden: true,
                message: 'Dạ bạn chỉ có quyền tra cứu thông tin đăng ký làm thêm giờ (OT) cá nhân của mình ạ.',
            };
        }

        const query = {
            employee_id: employeeId,
            work_date: { $gte: range.start, $lte: range.end },
        };
        if (status) query.status = status;
        const requests = await Overtime.find(query).sort({ work_date: -1 }).lean();
        return { range, status, isPersonalOvertime: true, requests };
    }

    // 2. VAI TRÒ MANAGER: GIỚI HẠN TRONG PHÒNG BAN PHỤ TRÁCH
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để xác định phòng ban phụ trách.',
            };
        }
    }

    const effectiveDept = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDept ? await Employee.find({ department: toRegex(effectiveDept) }).select('_id').lean() : null;

    const match = { work_date: { $gte: range.start, $lte: range.end } };
    if (status) match.status = status;
    if (employeeMatch) match.employee_id = { $in: employeeMatch.map((emp) => emp._id) };

    const [byStatus, topEmployees, recent] = await Promise.all([
        Overtime.aggregate([
            { $match: match },
            { $group: { _id: '$status', count: { $sum: 1 }, hours: { $sum: '$hours' } } },
            { $sort: { hours: -1 } },
        ]),
        Overtime.aggregate([
            { $match: match },
            { $group: { _id: '$employee_id', requests: { $sum: 1 }, hours: { $sum: '$hours' } } },
            { $sort: { hours: -1 } },
            { $limit: 5 },
            { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'employee' } },
            { $unwind: '$employee' },
            { $project: { requests: 1, hours: 1, 'employee.employee_code': 1, 'employee.full_name': 1, 'employee.department': 1 } },
        ]),
        Overtime.find(match).populate('employee_id', 'employee_code full_name department').sort({ createdAt: -1 }).limit(10).lean(),
    ]);

    return {
        range,
        status,
        department: effectiveDept || 'toàn công ty',
        byStatus,
        topEmployees,
        recent,
    };
}

async function getContractStats(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. VAI TRÒ EMPLOYEE
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của bạn chưa được liên kết với hồ sơ nhân viên để tra cứu thông tin hợp đồng lao động.',
            };
        }

        if (/(toan cong ty|tat ca|hop dong het han|nhan vien khac)/.test(text) && !isAskingSelf(text)) {
            return {
                isForbidden: true,
                message: 'Dạ bạn chỉ có quyền tra cứu thông tin hợp đồng lao động của chính mình ạ.',
            };
        }

        const contracts = await Contract.find({ employee_id: employeeId }).sort({ createdAt: -1 }).lean();
        return { isPersonalContract: true, contracts };
    }

    // 2. VAI TRÒ MANAGER
    if (roleLevel === 'MANAGER') {
        if (isAskingSelf(text) || /(hop dong cua toi|hop dong ca nhan)/.test(text)) {
            if (!employeeId) {
                return {
                    isForbidden: true,
                    message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để tra cứu hợp đồng cá nhân.',
                };
            }
            const contracts = await Contract.find({ employee_id: employeeId }).sort({ createdAt: -1 }).lean();
            return { isPersonalContract: true, contracts };
        }

        return {
            isForbidden: true,
            message: 'Dạ hồ sơ hợp đồng lao động và mức lương thỏa thuận thuộc thẩm quyền quản trị của phòng Nhân sự (HR/Admin). Quản lý có thể tra cứu hợp đồng lao động cá nhân của mình ạ.',
        };
    }

    // 3. VAI TRÒ ADMIN/HR
    const status = extractStatus(question, ['Draft', 'Pending', 'Approved', 'Signed', 'Terminated']);
    const match = {};
    if (status) match.status = status;
    if (/sap het han|het han/.test(text)) {
        const now = new Date();
        const next60 = new Date();
        next60.setDate(next60.getDate() + 60);
        match.end_date = /sap het han/.test(text) ? { $gte: now, $lte: next60 } : { $lt: now };
    }

    const [byStatus, byType, recent] = await Promise.all([
        Contract.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, base_salary: { $sum: '$base_salary' } } }, { $sort: { count: -1 } }]),
        Contract.aggregate([{ $match: match }, { $group: { _id: '$type', count: { $sum: 1 }, base_salary: { $sum: '$base_salary' } } }, { $sort: { count: -1 } }]),
        Contract.find(match).populate('employee_id', 'employee_code full_name department').sort({ end_date: 1, createdAt: -1 }).limit(50).lean(),
    ]);

    return { status, byStatus, byType, recent };
}

async function getAssetStats(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const employeeId = getEmployeeIdFromUser(currentUser);
    const text = normalizeText(question);

    // 1. VAI TRÒ EMPLOYEE
    if (roleLevel === 'EMPLOYEE') {
        if (!employeeId) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản của bạn chưa được liên kết với hồ sơ nhân viên để tra cứu thiết bị được cấp phát.',
            };
        }

        if (/(toan cong ty|tat ca|tai san bao tri|tai san hong|thiet bi phong)/.test(text) && !isAskingSelf(text)) {
            return {
                isForbidden: true,
                message: 'Dạ bạn chỉ có quyền tra cứu thiết bị và tài sản công ty đã bàn giao cho cá nhân mình sử dụng thôi ạ.',
            };
        }

        const assets = await Asset.find({ assigned_to: employeeId }).sort({ createdAt: -1 }).lean();
        return { isPersonalAsset: true, assets };
    }

    // 2. VAI TRÒ MANAGER: GIỚI HẠN TRONG PHÒNG BAN PHỤ TRÁCH (HOẶC CÁ NHÂN)
    let managerDept = null;
    if (roleLevel === 'MANAGER') {
        managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết hồ sơ nhân viên để xác định phòng ban phụ trách tài sản.',
            };
        }
    }

    const effectiveDept = managerDept || extractDepartmentTerm(question);
    const employeeMatch = effectiveDept ? await Employee.find({ department: toRegex(effectiveDept) }).select('_id').lean() : null;

    const status = extractStatus(question, ['Available', 'Assigned', 'Maintenance', 'Broken', 'Lost', 'Retired']);
    const match = {};
    if (status) match.status = status;
    if (employeeMatch) match.assigned_to = { $in: employeeMatch.map((emp) => emp._id) };

    const categoryMatch = text.match(/(laptop|desktop|mobile|tablet|storage|peripherals|other)/);
    if (categoryMatch) match.category = new RegExp(categoryMatch[1], 'i');

    const [byStatus, byCategory, assets] = await Promise.all([
        Asset.aggregate([{ $match: match }, { $group: { _id: '$status', count: { $sum: 1 }, purchase_cost: { $sum: '$purchase_cost' } } }, { $sort: { count: -1 } }]),
        Asset.aggregate([{ $match: match }, { $group: { _id: '$category', count: { $sum: 1 }, purchase_cost: { $sum: '$purchase_cost' } } }, { $sort: { count: -1 } }]),
        Asset.find(match).populate('assigned_to', 'employee_code full_name department').sort({ status: 1, asset_name: 1 }).limit(wantsDetails(question) ? 100 : 50).lean(),
    ]);

    return {
        status,
        category: match.category ? categoryMatch[1] : null,
        department: effectiveDept || 'toàn công ty',
        byStatus,
        byCategory,
        assets,
    };
}

async function getOverview(currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);

    // 1. Employee không được xem tổng quan toàn công ty hay quỹ lương
    if (roleLevel === 'EMPLOYEE') {
        return {
            isManager: false,
            role: 'Employee',
        };
    }

    // 2. Manager chỉ xem tổng quan trong phòng ban của mình, KHÔNG xem quỹ lương
    if (roleLevel === 'MANAGER') {
        const managerDept = await getManagerDepartment(currentUser);
        if (!managerDept) {
            return {
                isManager: false,
                role: 'Manager',
                message: 'Tài khoản chưa được liên kết phòng ban phụ trách.',
            };
        }

        const deptEmployees = await Employee.find({ department: toRegex(managerDept) }).select('_id status').lean();
        const deptEmpIds = deptEmployees.map((e) => e._id);
        const today = startOfDay();
        const month = getMonthRange(0);

        const [attendanceToday, lateThisMonth, pendingLeaves, pendingOvertime] = await Promise.all([
            Attendance.countDocuments({ employee_id: { $in: deptEmpIds }, work_date: today }),
            Attendance.countDocuments({ employee_id: { $in: deptEmpIds }, work_date: { $gte: month.start, $lte: month.end }, late_minutes: { $gt: 0 } }),
            LeaveRequest.countDocuments({ employee_id: { $in: deptEmpIds }, status: 'Pending' }),
            Overtime.countDocuments({ employee_id: { $in: deptEmpIds }, status: 'Pending' }),
        ]);

        return {
            department: managerDept,
            employees: deptEmployees.length,
            activeEmployees: deptEmployees.filter((e) => e.status === 'Active').length,
            attendanceToday,
            lateThisMonth,
            pendingLeaves,
            pendingOvertime,
            isManager: true,
            isDepartmentOnly: true,
        };
    }

    // 3. Admin / HR xem tổng quan toàn công ty và quỹ lương
    const today = startOfDay();
    const month = getMonthRange(0);

    const [employees, activeEmployees, attendanceToday, lateThisMonth, pendingLeaves, pendingOvertime, assetsAssigned, finalizedPayroll] = await Promise.all([
        Employee.countDocuments(),
        Employee.countDocuments({ status: 'Active' }),
        Attendance.countDocuments({ work_date: today }),
        Attendance.countDocuments({ work_date: { $gte: month.start, $lte: month.end }, late_minutes: { $gt: 0 } }),
        LeaveRequest.countDocuments({ status: 'Pending' }),
        Overtime.countDocuments({ status: 'Pending' }),
        Asset.countDocuments({ status: 'Assigned' }),
        Payroll.aggregate([
            { $match: { month: month.month, year: month.year, status: 'Finalized' } },
            { $group: { _id: null, count: { $sum: 1 }, net_salary: { $sum: '$net_salary' } } },
        ]),
    ]);

    return {
        employees,
        activeEmployees,
        attendanceToday,
        lateThisMonth,
        pendingLeaves,
        pendingOvertime,
        assetsAssigned,
        finalizedPayroll: finalizedPayroll[0] || { count: 0, net_salary: 0 },
        month: month.month,
        year: month.year,
        isManager: true,
        isDepartmentOnly: false,
    };
}

function sanitizeResponsePayload(data, currentUser) {
    if (!data || typeof data !== 'object') return data;
    const roleLevel = getUserRoleLevel(currentUser);

    const sanitized = JSON.parse(JSON.stringify(data));

    if (roleLevel === 'EMPLOYEE') {
        delete sanitized.finalizedPayroll;
        if (!sanitized.isOutstandingEmployees) {
            delete sanitized.topEmployees;
        } else if (Array.isArray(sanitized.topEmployees)) {
            sanitized.topEmployees = sanitized.topEmployees.map((e) => ({
                rank: e.rank,
                employee_code: e.employee_code,
                full_name: e.full_name,
                department: e.department,
                position: e.position,
                score: e.score,
                accolades: e.accolades,
                presentDays: e.presentDays,
                lateCount: e.lateCount,
                otHours: e.otHours,
                completedTrainings: e.completedTrainings,
            }));
        }

        if (Array.isArray(sanitized.employees)) {
            sanitized.employees = sanitized.employees.map((e) => sanitizeEmployee(e, currentUser));
        }
        if (Array.isArray(sanitized.lateEmployees)) {
            sanitized.lateEmployees = sanitized.lateEmployees.map((item) => ({
                ...item,
                employee: sanitizeEmployee(item.employee, currentUser),
            }));
        }
        if (Array.isArray(sanitized.absentEmployees)) {
            sanitized.absentEmployees = sanitized.absentEmployees.map((e) => sanitizeEmployee(e, currentUser));
        }
        if (Array.isArray(sanitized.presentEmployees)) {
            sanitized.presentEmployees = sanitized.presentEmployees.map((item) => ({
                ...item,
                employee: sanitizeEmployee(item.employee, currentUser),
            }));
        }
        if (Array.isArray(sanitized.shiftEmployees)) {
            sanitized.shiftEmployees = sanitized.shiftEmployees.map((item) => ({
                ...item,
                employee: sanitizeEmployee(item.employee, currentUser),
            }));
        }
    } else if (roleLevel === 'MANAGER') {
        delete sanitized.finalizedPayroll;

        if (Array.isArray(sanitized.employees)) {
            sanitized.employees = sanitized.employees.map((e) => sanitizeEmployee(e, currentUser));
        }
    }

    return sanitized;
}

async function runTool(intent, question, currentUser = null, options = {}) {
    if (['greeting', 'thanks', 'goodbye', 'bot_info'].includes(intent)) return { intent, question };
    if (intent === 'help') return getHelpData(currentUser);
    if (intent === 'unclear') return getUnclearData(question, currentUser);
    if (intent === 'action_draft') return getActionDraft(question, currentUser);
    if (intent === 'policy_query') return getPolicyQuery(question, currentUser);
    if (intent === 'schedule_stats') return getScheduleStats(question, currentUser);
    if (intent === 'request_status') return getRequestStatusStats(question, currentUser);
    if (intent === 'kpi_stats') return getKpiStats(question, currentUser);
    if (intent === 'department_stats') return getDepartmentStats(question, currentUser);
    if (intent === 'employee_search') return searchEmployees(question, currentUser);
    if (intent === 'attendance_stats') return getAttendanceStats(question, currentUser);
    if (intent === 'payroll_stats') return getPayrollStats(question, currentUser);
    if (intent === 'leave_stats') return getLeaveStats(question, currentUser);
    if (intent === 'overtime_stats') return getOvertimeStats(question, currentUser);
    if (intent === 'contract_stats') return getContractStats(question, currentUser);
    if (intent === 'asset_stats') return getAssetStats(question, currentUser);
    if (intent === 'training_stats') return getTrainingStats(question, currentUser);
    if (intent === 'advanced_filter') return chatbotAnalyticsService.handleAdvancedFilter(question, currentUser);
    if (intent === 'simulate_benefit') return chatbotAnalyticsService.simulatePersonalBenefit(question, currentUser);
    if (intent === 'proactive_alerts') return chatbotAnalyticsService.getManagementAlerts(currentUser);
    if (intent === 'outstanding_employees') return chatbotAnalyticsService.getOutstandingEmployees(question, currentUser, { range: parseTimeRange(question) });
    if (intent === 'department_comparison') return chatbotAnalyticsService.getDepartmentComparison(question, currentUser, { range: parseTimeRange(question) });
    return getOverview(currentUser);
}

function getUnclearData(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    return {
        isUnclear: true,
        question,
        roleLevel,
    };
}

function getHelpData(currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    if (roleLevel === 'EMPLOYEE') {
        return {
            examples: [
                'Hôm nay tôi đã chấm công chưa?',
                'Lịch làm việc tuần này của tôi',
                'Hôm nay tôi làm ca nào?',
                'Tình trạng các đơn của tôi',
                'Phiếu lương tháng gần nhất của tôi',
                'Quy định xin nghỉ phép năm như thế nào?',
                'Quy định làm thêm giờ (OT) tính hệ số ra sao?',
                'Tôi muốn xin nghỉ phép ngày mai vì việc bận',
                'Hợp đồng lao động của tôi còn hạn bao lâu?',
                'Thiết bị công ty cấp phát cho tôi',
                'Tìm thông tin nhân viên tên Linh',
                'Bộ phận Production có bao nhiêu nhân viên?',
            ],
        };
    }
    if (roleLevel === 'MANAGER') {
        return {
            examples: [
                'Hôm nay phòng ban có ai đi muộn không?',
                'Lịch phân ca tuần này của bộ phận',
                'Danh sách nhân viên chưa check-out hôm nay trong phòng',
                'Tổng hợp đơn từ chờ duyệt của bộ phận',
                'Thống kê nhân viên trong phòng ban',
                'Sổ tay hướng dẫn thẩm quyền duyệt đơn của Quản lý',
                'Phiếu lương cá nhân của tôi',
                'Thiết bị cấp phát cho nhân viên trong phòng',
            ],
        };
    }
    return {
        examples: [
            'Thống kê nhân viên của bộ phận Production',
            'Hiển thị toàn bộ thông tin của nhân viên bộ phận IT support',
            'Tìm nhân viên tên Linh',
            'Tháng này có bao nhiêu người đi muộn?',
            'Tổng lương tháng 5/2026',
            'Tài sản đang bảo trì',
            'Hợp đồng sắp hết hạn',
            'Tổng hợp đơn chờ duyệt toàn công ty',
        ],
    };
}

function compactDataForPrompt(data) {
    if (!data || typeof data !== 'object') return data;
    const cloned = { ...data };
    if (Array.isArray(cloned.employees) && cloned.employees.length > 5) {
        cloned.employees_summary = `Tổng ${cloned.employees.length} nhân viên. 5 nhân viên đầu: ` +
            cloned.employees.slice(0, 5).map((e) => `${e.employee_code} (${e.full_name})`).join(', ');
        delete cloned.employees;
    }
    return cloned;
}

function buildPrompt(question, intent, data, history = [], currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const empName = currentUser?.employee_id?.full_name || currentUser?.username || 'Anh/Chị';

    const systemPersona = [
        'Bạn là "HR Virtual Assistant" - Trợ lý ảo AI Nhân sự nội bộ thế hệ mới của công ty, vận hành với tư duy đàm thoại, giải thích và hỗ trợ nghiệp vụ thông minh, nhạy bén và chuẩn xác.',
        '',
        '--- PHONG CÁCH GIAO TIẾP & ĐỊNH DANH (PERSONA) ---',
        `- Bạn luôn xưng "em" và gọi người dùng là "anh/chị" (hoặc "anh/chị ${empName}"). Thái độ luôn nhã nhặn, ân cần, tôn trọng, lịch thiệp và mang tính hỗ trợ cao nhất.`,
        '- Diễn đạt 100% bằng tiếng Việt chuẩn xác, câu văn tự nhiên, trôi chảy, không máy móc rập khuôn.',
        '- Trình bày câu trả lời có cấu trúc Markdown đẹp mắt:',
        '  + Tiêu đề rõ ràng với icon phù hợp (👤, ⏰, 💰, 🏖️, 📋, 💡, 📌, 📜).',
        '  + Bôi đậm (bold) các số liệu quan trọng: số tiền (**15.000.000 VNĐ**), ngày tháng (**30/04/2026**), mã nhân viên (**EMP001**), trạng thái (**Đã duyệt**).',
        '  + Dùng bullet point (-) hoặc đánh số (1, 2, 3) để thông tin trực quan, dễ đọc.',
        '  + Nếu là bảng dữ liệu so sánh (lương, chấm công nhiều người), hãy dùng bảng Markdown (| Cột 1 | Cột 2 |).',
        '',
        '--- NGUYÊN TẮC DỮ LIỆU & BẢO MẬT (ZERO-HALLUCINATION & RBAC) ---',
        '1. ĐỐI VỚI DỮ LIỆU SỐ LIỆU TỪ HỆ THỐNG (JSON ĐÍNH KÈM BÊN DƯỚI):',
        '   - Mọi con số (giờ vào/ra, số phút muộn, ngày phép còn, thực lĩnh lương, tên nhân viên, phòng ban) BẮT BUỘC PHẢI LẤY CHÍNH XÁC 100% TỪ JSON.',
        '   - TUYỆT ĐỐI KHÔNG BỊA ĐẶT hay suy đoán số liệu ngoài JSON. Nếu mảng dữ liệu trống hoặc không tìm thấy, hãy thông báo lịch sự rằng hệ thống chưa ghi nhận thông tin này.',
        '2. ĐỐI VỚI CÂU HỎI TƯ VẤN, GIẢI THÍCH, SOẠN THẢO VĂN BẢN, KIẾN THỨC LAO ĐỘNG:',
        '   - Hãy vận dụng kiến thức thông thái của một trợ lý nhân sự cao cấp để giải thích dễ hiểu, logic và tận tình.',
        '   - Khi đưa ra lời khuyên pháp lý hoặc chế độ, hãy thêm lưu ý nhẹ nhàng rằng anh/chị có thể tham khảo thêm quy chế cụ thể của công ty hoặc liên hệ phòng HR để được hướng dẫn chi tiết nhất.',
        `3. VAI TRÒ NGƯỜI ĐANG TRÒ CHUYỆN: ${roleLevel} (${empName}).`,
    ].join('\n');

    const parts = [systemPersona];

    if (Array.isArray(history) && history.length > 0) {
        const recentHistory = history
            .slice(-6)
            .map((h) => `${h.role === 'user' ? 'Người dùng' : 'Trợ lý AI'}: ${h.content}`)
            .join('\n');
        parts.push(`--- LỊCH SỬ HỘI THOẠI TRƯỚC ĐÓ ---\n${recentHistory}`);
    }

    const promptData = compactDataForPrompt(data);

    parts.push(
        `--- NGHIỆP VỤ & CÂU HỎI CỦA NGƯỜI DÙNG ---`,
        `Intent: ${intent}`,
        `Câu hỏi: ${question}`,
        `Dữ liệu JSON cung cấp từ CSDL nội bộ: ${JSON.stringify(promptData, null, 2)}`
    );

    return parts.join('\n\n');
}

function isLocalOrPrivateHost(hostUrl) {
    try {
        const parsed = new URL(hostUrl);
        const protocol = parsed.protocol.toLowerCase();
        if (protocol !== 'http:' && protocol !== 'https:') {
            return false;
        }

        const hostname = parsed.hostname.toLowerCase();
        if (!hostname) return false;

        // Loopback
        if (hostname === 'localhost' || hostname === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) {
            return true;
        }

        // Docker / Container internal names
        if (
            hostname === 'host.docker.internal' ||
            hostname.endsWith('.internal') ||
            hostname.endsWith('.local') ||
            hostname.endsWith('.lan')
        ) {
            return true;
        }

        // Private IP RFC 1918
        if (/^10\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
        if (/^172\.(1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;
        if (/^192\.168\.\d{1,3}\.\d{1,3}$/.test(hostname)) return true;

        return false;
    } catch {
        return false;
    }
}

let cachedResolvedModel = null;
let lastModelCheckTime = 0;
const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;

async function resolveOllamaModel(host, preferredModel) {
    const now = Date.now();
    if (cachedResolvedModel && (now - lastModelCheckTime < MODEL_CACHE_TTL_MS)) {
        return cachedResolvedModel;
    }

    try {
        const res = await axios.get(`${host}/api/tags`, { timeout: 2000 });
        const models = (res.data?.models || []).map((m) => m.name || m.model);
        if (!models || models.length === 0) {
            cachedResolvedModel = preferredModel;
        } else {
            const exact = models.find((m) => m === preferredModel || m.startsWith(`${preferredModel}:`));
            cachedResolvedModel = exact || models[0];
        }
        lastModelCheckTime = now;
        return cachedResolvedModel;
    } catch {
        cachedResolvedModel = preferredModel;
        lastModelCheckTime = now;
        return preferredModel;
    }
}

// getProviderOrder: Chỉ cho phép Ollama (nội bộ) + offline fallback.
// Các provider cloud (gemini, openai) bị khoá để đảm bảo hệ thống kín hoàn toàn.
function getProviderOrder() {
    const provider = String(env.chatbotProvider || 'ollama').toLowerCase();
    if (['offline', 'database', 'local'].includes(provider)) {
        return ['offline'];
    }
    // Mọi provider khác đều bị ép về ollama (bao gồm cả gemini/openai cấu hình nhầm)
    return ['ollama', 'offline'];
}

async function askOllama(question, intent, data, history = [], currentUser = null) {
    const host = env.ollamaHost || process.env.OLLAMA_HOST || 'http://localhost:11434';
    if (!isLocalOrPrivateHost(host)) {
        throw new Error(`[AIR-GAP VIOLATION] OLLAMA_HOST (${host}) không phải là địa chỉ mạng nội bộ khép kín.`);
    }

    const preferredModel = env.ollamaModel || process.env.OLLAMA_MODEL || 'qwen2.5:3b';
    const activeModel = await resolveOllamaModel(host, preferredModel);
    const timeoutMs = env.ollamaTimeoutMs || 15000;

    const response = await axios.post(`${host}/api/generate`, {
        model: activeModel,
        prompt: buildPrompt(question, intent, data, history, currentUser),
        system: 'Bạn là trợ lý nhân sự thông minh nội bộ của công ty. Tuyệt đối chỉ trả lời bằng 100% tiếng Việt tự nhiên, chuyên nghiệp và lịch sự. Dựa chính xác vào dữ liệu JSON được cung cấp, không bịa đặt thêm số liệu.',
        stream: false,
        options: {
            num_gpu: env.ollamaNumGpu !== undefined ? env.ollamaNumGpu : 0,
            temperature: 0.3,
            repeat_penalty: 1.15,
        },
    }, {
        timeout: timeoutMs,
    });

    const text = response.data?.response?.trim();
    if (!text) throw new Error('Ollama returned an empty response');
    return { text, model: activeModel };
}

// askGemini: DISABLED — hệ thống chạy hoàn toàn kín (air-gapped), không dùng cloud LLM.
// Giữ lại hàm để tham khảo nhưng luôn ném lỗi khi bị gọi.
async function askGemini() {
    throw new Error('[AIR-GAP] Gemini API bị vô hiệu hoá. Hệ thống chỉ sử dụng Ollama nội bộ.');
}

// askOpenAI: DISABLED — hệ thống chạy hoàn toàn kín (air-gapped), không dùng cloud LLM.
// Giữ lại hàm để tham khảo nhưng luôn ném lỗi khi bị gọi.
async function askOpenAI() {
    throw new Error('[AIR-GAP] OpenAI API bị vô hiệu hoá. Hệ thống chỉ sử dụng Ollama nội bộ.');
}

async function streamOllama(question, intent, data, history = [], onToken, abortCheck, currentUser = null) {
    const host = env.ollamaHost || process.env.OLLAMA_HOST || 'http://localhost:11434';
    if (!isLocalOrPrivateHost(host)) {
        throw new Error(`[AIR-GAP VIOLATION] OLLAMA_HOST (${host}) không phải là địa chỉ mạng nội bộ khép kín.`);
    }

    const preferredModel = env.ollamaModel || process.env.OLLAMA_MODEL || 'qwen2.5:3b';
    const activeModel = await resolveOllamaModel(host, preferredModel);
    const timeoutMs = env.ollamaTimeoutMs || 25000;

    const response = await axios.post(
        `${host}/api/generate`,
        {
            model: activeModel,
            prompt: buildPrompt(question, intent, data, history, currentUser),
            system: 'Bạn là trợ lý nhân sự thông minh nội bộ của công ty. Tuyệt đối chỉ trả lời bằng 100% tiếng Việt tự nhiên, chuyên nghiệp và lịch sự. Dựa chính xác vào dữ liệu JSON được cung cấp, không bịa đặt thêm số liệu.',
            stream: true,
            options: {
                num_gpu: env.ollamaNumGpu !== undefined ? env.ollamaNumGpu : 0,
                temperature: 0.3,
                repeat_penalty: 1.15,
            },
        },
        {
            responseType: 'stream',
            timeout: timeoutMs,
        }
    );

    return new Promise((resolve, reject) => {
        let buffer = '';
        let streamedChars = 0;

        response.data.on('data', (chunk) => {
            if (abortCheck && abortCheck()) {
                response.data.destroy();
                resolve(`ollama:${activeModel}`);
                return;
            }

            buffer += chunk.toString('utf-8');
            const lines = buffer.split('\n');
            buffer = lines.pop();

            for (const line of lines) {
                const trimmed = line.trim();
                if (!trimmed) continue;
                try {
                    const parsed = JSON.parse(trimmed);
                    if (parsed.response) {
                        streamedChars += parsed.response.length;
                        onToken(parsed.response);
                    }
                } catch {}
            }
        });

        response.data.on('end', () => {
            if (buffer.trim()) {
                try {
                    const parsed = JSON.parse(buffer.trim());
                    if (parsed.response) onToken(parsed.response);
                } catch {}
            }
            if (streamedChars === 0) {
                reject(new Error('Ollama streaming returned 0 tokens'));
            } else {
                resolve(`ollama:${activeModel}`);
            }
        });

        response.data.on('error', (err) => {
            reject(err);
        });
    });
}

// streamGemini: DISABLED — hệ thống chạy hoàn toàn kín (air-gapped), không dùng cloud LLM.
async function streamGemini() {
    throw new Error('[AIR-GAP] Gemini streaming bị vô hiệu hoá. Hệ thống chỉ sử dụng Ollama nội bộ.');
}

// streamOpenAI: DISABLED — hệ thống chạy hoàn toàn kín (air-gapped), không dùng cloud LLM.
async function streamOpenAI() {
    throw new Error('[AIR-GAP] OpenAI streaming bị vô hiệu hoá. Hệ thống chỉ sử dụng Ollama nội bộ.');
}

function getTimeGreeting() {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 11) {
        return 'Dạ em chào anh/chị buổi sáng ạ! Chúc anh/chị một ngày làm việc tràn đầy năng lượng! ☀️';
    }
    if (hour >= 11 && hour < 13) {
        return 'Dạ em chào anh/chị buổi trưa ạ! Chúc anh/chị có giờ nghỉ trưa thật thoải mái! 🌤️';
    }
    if (hour >= 13 && hour < 18) {
        return 'Dạ em chào anh/chị buổi chiều ạ! Chúc anh/chị một buổi chiều làm việc thật hiệu quả! 💼';
    }
    if (hour >= 18 && hour < 22) {
        return 'Dạ em chào anh/chị buổi tối ạ! 🌙';
    }
    return 'Dạ em chào anh/chị ạ! Anh/chị làm việc muộn quá, nhớ giữ gìn sức khỏe nhé! 🌟';
}

function getPoliteClosing(seed = 0) {
    const closings = [
        'Anh/chị có cần em kiểm tra thêm thông tin nào khác nữa không ạ? Em luôn sẵn sàng hỗ trợ nhé! 😊',
        'Nếu cần tra cứu thêm hồ sơ hay số liệu chi tiết, anh/chị cứ nhắn em bất cứ lúc nào ạ! ✨',
        'Anh/chị cần xem thêm phòng ban hay danh sách nào khác thì cứ bảo em nhé ạ! 💼',
        'Em luôn sẵn sàng hỗ trợ anh/chị, chúc anh/chị làm việc thật thuận lợi và hiệu quả! 🌟',
    ];
    const index = Math.abs(Number(seed) || 0) % closings.length;
    return closings[index];
}

async function askConfiguredModel(question, intent, data, history = [], currentUser = null) {
    // Hệ thống chỉ sử dụng Ollama (air-gapped). Thứ tự: ollama → offline:database.
    for (const provider of getProviderOrder()) {
        if (['offline', 'database', 'local'].includes(provider)) {
            return { answer: fallbackAnswer(intent, data, question), provider: 'offline:database' };
        }
        if (provider === 'ollama') {
            const modelName = env.ollamaModel || process.env.OLLAMA_MODEL || 'qwen2.5:3b';
            try {
                const result = await askOllama(question, intent, data, history, currentUser);
                return { answer: result.text, provider: `ollama:${result.model}` };
            } catch (ollamaErr) {
                console.warn(`[OLLAMA_FALLBACK] Local Ollama service (${modelName} @ ${env.ollamaHost}) chưa phản hồi: ${ollamaErr.message}. Tự động phục vụ bằng CSDL nội bộ.`);
                return { answer: fallbackAnswer(intent, data, question), provider: 'offline:database' };
            }
        }
    }

    // Luôn có fallback cuối cùng về CSDL nội bộ
    return { answer: fallbackAnswer(intent, data, question), provider: 'offline:database' };
}

function formatEmployeeDetails(employees) {
    return employees.map((employee, index) => {
        const contact = employee.contact || {};
        const lines = [
            `👤 **${index + 1}. ${employee.employee_code} - ${employee.full_name}**`,
            `   - Bộ phận: ${employee.department || 'Chưa có'}`,
            `   - Chức vụ: ${employee.position || 'Chưa có'}`,
            `   - Trạng thái: ${employee.status || 'Chưa có'}`,
        ];

        if (employee.gender) lines.push(`   - Giới tính: ${employee.gender}`);
        if (employee.date_of_birth) lines.push(`   - Ngày sinh: ${formatDate(employee.date_of_birth)}`);
        if (employee.hire_date) lines.push(`   - Ngày vào làm: ${formatDate(employee.hire_date)}`);
        if (contact.email) lines.push(`   - Email: ${contact.email}`);
        if (contact.phone) lines.push(`   - SĐT: ${contact.phone}`);
        if (contact.permanent_address) lines.push(`   - Địa chỉ thường trú: ${contact.permanent_address}`);
        if (contact.current_address) lines.push(`   - Địa chỉ hiện tại: ${contact.current_address}`);

        const insurance = employee.insurance;
        if (insurance && (insurance.tax_code || insurance.social_insurance || insurance.health_insurance)) {
            if (insurance.tax_code) lines.push(`   - Mã số thuế: ${insurance.tax_code}`);
            if (insurance.social_insurance) lines.push(`   - BHXH: ${insurance.social_insurance}`);
            if (insurance.health_insurance) lines.push(`   - BHYT: ${insurance.health_insurance}`);
        }

        const bankAccounts = employee.bank_accounts;
        if (Array.isArray(bankAccounts) && bankAccounts.length > 0) {
            const bankStr = bankAccounts
                .map((account) => `${account.bank_name || 'Ngân hàng'} - ${account.account_number || 'chưa có số TK'} (${account.account_holder || employee.full_name})`)
                .join('; ');
            lines.push(`   - Tài khoản ngân hàng: ${bankStr}`);
        }

        return lines.join('\n');
    }).join('\n\n');
}

function fallbackAnswer(intent, data, question = '') {
    const seed = question ? question.length : 0;

    if (intent === 'help') {
        return [
            'Dạ thưa anh/chị, em là **Trợ lý Nhân sự Nội bộ**, sẵn sàng hỗ trợ anh/chị tra cứu các nhóm thông tin sau ạ:',
            '👥 **1. Nhân sự & Phòng ban:**\n   - "Bộ phận Production có bao nhiêu nhân viên?"\n   - "Hiển thị toàn bộ thông tin nhân viên IT support"\n   - "Tìm nhân viên tên Linh"',
            '⏰ **2. Chấm công, Phân ca & Lịch làm việc:**\n   - "Hôm nay tôi đã chấm công chưa?"\n   - "Lịch làm việc tuần này của tôi"\n   - "Hôm nay tôi làm ca nào?"\n   - "Hôm nay có ai đi muộn không?" (Dành cho Quản lý / HR)\n   - "Ca ngày/ca đêm hôm nay gồm những ai?" (Dành cho Quản lý / HR)',
            '💰 **3. Lương, Nghỉ phép & Đơn từ:**\n   - "Phiếu lương cá nhân của tôi"\n   - "Tổng lương tháng 5/2026" (Dành cho HR / Admin)\n   - "Trạng thái các đơn của tôi"\n   - "Số giờ tăng ca của tôi tháng này"',
            '📜 **4. Quy định & Chính sách nội bộ:**\n   - "Quy định xin nghỉ phép năm như thế nào?"\n   - "Quy định làm thêm giờ (OT) tính hệ số ra sao?"\n   - "Quy định trang phục và giờ giấc làm việc"',
            '📝 **5. Soạn thảo đơn từ có xác nhận:**\n   - "Tôi muốn xin nghỉ phép ngày mai vì việc bận"\n   - "Đăng ký tăng ca 2 tiếng hôm nay"',
            'Anh/chị có thể đặt câu hỏi tự nhiên bằng tiếng Việt bất cứ lúc nào ạ! 😊',
        ].join('\n\n');
    }

    if (intent === 'unclear') {
        return [
            'Dạ em chưa hiểu rõ yêu cầu tra cứu của anh/chị. 🤔',
            'Anh/chị có thể nhập **"Trợ giúp"** hoặc thử hỏi theo các chủ đề sau ạ:\n'
            + '- ⏰ **Chấm công & Ca làm:** *"Hôm nay tôi đã chấm công chưa?"*, *"Lịch làm việc tuần này của tôi"*\n'
            + '- 💵 **Lương & Hợp đồng:** *"Phiếu lương tháng này của tôi"*, *"Hợp đồng lao động của tôi"*\n'
            + '- 🏖️ **Đơn từ & Tăng ca:** *"Trạng thái các đơn của tôi"*, *"Số giờ tăng ca tháng này"*\n'
            + '- 📜 **Quy định nội bộ:** *"Quy định xin nghỉ phép năm"*, *"Quy định giờ giấc làm việc"*\n'
            + '- 👥 **Phòng ban & Nhân sự:** *"Phòng IT có bao nhiêu người?"*, *"Tìm nhân viên tên Linh"*\n'
            + '- 💻 **Thiết bị:** *"Thiết bị công ty cấp phát cho tôi"*',
            'Anh/chị vui lòng thử lại với câu hỏi cụ thể hơn nhé! Em luôn sẵn sàng hỗ trợ. 😊',
        ].join('\n\n');
    }

    if (intent === 'greeting') {
        const greeting = getTimeGreeting();
        return [
            greeting,
            'Em là **Trợ lý Nhân sự Nội bộ** của công ty ạ! Em có thể hỗ trợ anh/chị tra cứu dữ liệu nhân sự, lịch phân ca làm việc, chấm công, phiếu lương, trạng thái đơn từ và quy định nội bộ theo đúng thẩm quyền được phân công.',
            'Anh/chị cần em hỗ trợ kiểm tra thông tin gì hôm nay ạ? 😊',
        ].join('\n\n');
    }

    if (intent === 'thanks') {
        return 'Dạ không có gì đâu ạ! Rất vui vì được hỗ trợ anh/chị. 😊\n\nNếu cần tra cứu thêm bất kỳ thông tin nào khác, anh/chị cứ nhắn em bất cứ lúc nào nhé ạ. Chúc anh/chị một ngày làm việc thật nhiều niềm vui và thuận lợi! ✨';
    }

    if (intent === 'goodbye') {
        return 'Dạ em chào tạm biệt anh/chị ạ! Chúc anh/chị có thời gian nghỉ ngơi thật thoải mái sau giờ làm việc. Hẹn gặp lại anh/chị nhé! 👋';
    }

    if (intent === 'bot_info') {
        return [
            'Dạ em là **Trợ lý Ảo Nhân sự Nội bộ** của hệ thống Employee Management ạ! 🤖',
            'Em hoạt động theo mô hình **On-Premises khép kín** ngay trên máy chủ nội bộ của công ty. Điểm nổi bật gồm có:\n'
            + '- 🔒 **Bảo vệ quyền riêng tư:** Dữ liệu được kiểm soát chặt chẽ theo vai trò (RBAC), không bao giờ gửi ra Internet.\n'
            + '- 🎯 **Truy vấn CSDL thực tế:** Trích xuất dữ liệu trực tiếp từ cơ sở dữ liệu MongoDB theo thời gian thực.\n'
            + '- 📚 **Dẫn chứng chính sách chính thức:** Tra cứu nội quy, quy trình và tài liệu đã được ban hành kèm nguồn dẫn.\n'
            + '- 📝 **Chuẩn bị thao tác có xác nhận:** Soạn thảo đơn từ an toàn qua API nghiệp vụ, người dùng xác nhận trước khi nộp.\n'
            + '- ⚡ **Vận hành độc lập:** Hoạt động ổn định ngay trong mạng nội bộ công ty.',
            'Anh/chị cần em hỗ trợ tra cứu thông tin gì hôm nay không ạ? 😊',
        ].join('\n\n');
    }

    if (intent === 'schedule_stats') {
        if (data.isPersonalSchedule) {
            if (data.count === 0) {
                return `Dạ trong **kỳ ${data.range.label}**, hệ thống chưa ghi nhận lịch phân ca nào được xếp cho anh/chị ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const list = data.assignments.map((a, idx) => {
                const shiftName = a.shift?.shift_name || 'Ca làm việc';
                const timeStr = a.shift?.start_time && a.shift?.end_time ? `${a.shift.start_time} - ${a.shift.end_time}` : 'chưa có giờ';
                const nightBadge = a.shift?.is_night_shift ? ' 🌙 *(Ca đêm)*' : '';
                return `${idx + 1}. Ngày ${formatDate(a.work_date)}: **${shiftName}** (${timeStr})${nightBadge}`;
            }).join('\n');

            return [
                `Dạ em xin gửi anh/chị **Lịch làm việc cá nhân kỳ ${data.range.label}** ạ:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const list = (data.assignments || []).map((a, idx) => {
            const emp = a.employee;
            const shiftName = a.shift?.shift_name || 'Ca làm việc';
            const timeStr = a.shift?.start_time && a.shift?.end_time ? `${a.shift.start_time} - ${a.shift.end_time}` : '';
            return `${idx + 1}. ${formatDate(a.work_date)}: 👤 **${emp.employee_code}** - ${emp.full_name} (${shiftName} ${timeStr})`;
        }).join('\n');

        return [
            `Dạ thưa anh/chị, em xin gửi lịch phân ca bộ phận **${data.department} kỳ ${data.range.label}** (tổng ${data.count} lượt phân ca):`,
            list || 'Hiện chưa có lịch ca trong kỳ này.',
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'request_status') {
        if (data.isPersonalRequests) {
            if (data.totalRequests === 0) {
                return `Dạ hiện tại anh/chị chưa có đơn từ, giải trình hay khiếu nại nào trên hệ thống ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const statusMapVi = {
                'Pending': '⏳ Chờ duyệt',
                'Approved': '✅ Đã duyệt',
                'Rejected': '❌ Đã từ chối',
                'Cancelled': '⚪ Đã hủy',
                'Open': '⏳ Đang xử lý',
                'Resolved': '✅ Đã giải quyết',
                'Closed': '⚪ Đã đóng',
            };

            const sections = [];
            if (data.leaveRequests?.length > 0) {
                sections.push(`🏖️ **Đơn nghỉ phép:**\n` + data.leaveRequests.map((r, i) => `   ${i + 1}. ${r.type || 'Nghỉ phép'} (${formatDate(r.start_date)} - ${formatDate(r.end_date)}): ${statusMapVi[r.status] || r.status}`).join('\n'));
            }
            if (data.overtimeRequests?.length > 0) {
                sections.push(`⏱️ **Đơn tăng ca (OT):**\n` + data.overtimeRequests.map((r, i) => `   ${i + 1}. Ngày ${formatDate(r.work_date)} (${r.hours}h): ${statusMapVi[r.status] || r.status}`).join('\n'));
            }
            if (data.attendanceDisputes?.length > 0) {
                sections.push(`⏰ **Giải trình chấm công:**\n` + data.attendanceDisputes.map((r, i) => `   ${i + 1}. Ngày ${formatDate(r.work_date)}: ${statusMapVi[r.status] || r.status}`).join('\n'));
            }
            if (data.grievances?.length > 0) {
                sections.push(`📩 **Kiến nghị / Khiếu nại:**\n` + data.grievances.map((r, i) => `   ${i + 1}. "${r.title}": ${statusMapVi[r.status] || r.status}`).join('\n'));
            }

            return [
                `Dạ em xin gửi anh/chị tổng hợp **Trạng thái các yêu cầu / đơn từ cá nhân** gần đây:`,
                sections.join('\n\n'),
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        return [
            `Dạ thưa anh/chị, tổng hợp các yêu cầu chờ xử lý của **${data.department}**:`,
            `- 🏖️ Đơn nghỉ phép chờ duyệt: **${data.pendingLeaves || 0}**`,
            `- ⏱️ Đơn tăng ca chờ duyệt: **${data.pendingOvertime || 0}**`,
            `- ⏰ Giải trình chấm công chờ duyệt: **${data.pendingDisputes || 0}**`,
            `- 📩 Kiến nghị chưa xử lý: **${data.openGrievances || 0}**`,
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'kpi_stats') {
        return data.message;
    }

    if (intent === 'policy_query') {
        if (!data.hasMatch) {
            return data.message;
        }
        const sections = data.citations.map((c, i) => {
            return [
                `📖 **${c.document_name}** *(v${c.version} - Hiệu lực: ${c.effective_date})*`,
                `📌 **${c.section_title}:**`,
                `> ${c.content}`,
                `📚 *Nguồn tham chiếu:* ${c.document_code} (${c.section_id})`,
            ].join('\n');
        });

        return [
            `Dạ thưa anh/chị, căn cứ theo **Quy định và Chính sách nội bộ đã được ban hành**, em xin trích dẫn thông tin liên quan như sau:`,
            sections.join('\n\n---\n\n'),
            `💡 *Lưu ý:* Mọi chính sách trên đều được trích xuất nguyên văn từ tài liệu nội bộ đã phê duyệt. Anh/chị có thể liên hệ phòng Nhân sự (HR) nếu cần hỗ trợ thêm nhé! 😊`,
        ].join('\n\n');
    }

    if (intent === 'action_draft') {
        if (data.missingInfo) {
            return data.message;
        }
        const d = data.actionDraft;
        return [
            `Dạ thưa anh/chị, em đã chuẩn bị sẵn nội dung **${d.action_title}** như sau:`,
            `📋 **Tóm tắt yêu cầu:**\n${d.summary}`,
            `👤 **Cấp có thẩm quyền phê duyệt:** **${d.recipient}**`,
            `⏳ **Thời hạn xác nhận:** 15 phút`,
            `Anh/chị vui lòng kiểm tra lại kỹ nội dung trên. Để gửi đơn chính thức, anh/chị bấm vào nút **"Xác nhận gửi đơn"** bên dưới nhé! ✨\n*(Em cam kết không tự ý phê duyệt hay sửa đổi dữ liệu nếu chưa có sự xác nhận của anh/chị)*`,
        ].join('\n\n');
    }

    if (intent === 'advanced_filter') {
        if (!data.hasData && data.message) return data.message;
        if (!data.results || data.results.length === 0) {
            return `Dạ em đã kiểm tra toàn bộ hồ sơ nhưng hiện tại **không có nhân viên nào** thỏa mãn điều kiện lọc "${data.criteria?.label || ''}" ạ.\n\n${getPoliteClosing(seed)}`;
        }

        if (data.filterType === 'salary') {
            const list = data.results.map((r, i) => `${i + 1}. 👤 **${r.employee_code}** - ${r.full_name} (${r.department}, ${r.position}): Lương thực lĩnh **${formatMoney(r.net_salary)}** (Cơ bản: ${formatMoney(r.basic_salary)})`).join('\n');
            return [
                `Dạ thưa anh/chị, em tìm thấy **${data.count} nhân viên** có mức thu nhập **${data.criteria.label}** (theo bảng lương kỳ ${data.month}/${data.year}):`,
                list,
                `💡 *Ghi chú:* Dữ liệu được trích xuất trực tiếp từ bảng lương chính thức đã phê duyệt.`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.filterType === 'tenure') {
            const list = data.results.map((r, i) => `${i + 1}. 👤 **${r.employee_code}** - ${r.full_name} (${r.department}, ${r.position}): Vào làm ngày ${formatDate(r.hire_date)} (**${r.tenure_text}**)`).join('\n');
            return [
                `Dạ thưa anh/chị, em tìm thấy **${data.count} nhân viên** có thâm niên làm việc **${data.criteria.label}**:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.filterType === 'late_count') {
            const list = data.results.map((r, i) => `${i + 1}. ⏰ **${r.employee_code}** - ${r.full_name} (${r.department}): Đi muộn **${r.late_count} lần** (Tổng thời gian trễ: ${r.total_late_minutes} phút)`).join('\n');
            return [
                `Dạ báo cáo anh/chị, trong tháng ${data.month}/${data.year} có **${data.count} nhân viên** đi muộn **${data.criteria.label}**:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.filterType === 'contract_expiry') {
            const list = data.results.map((r, i) => `${i + 1}. 📑 **${r.contract_number}** - 👤 **${r.full_name}** (${r.department}): Hết hạn ngày ${formatDate(r.end_date)} (*còn ${r.days_remaining} ngày*)`).join('\n');
            return [
                `Dạ báo cáo anh/chị, hiện có **${data.count} hợp đồng lao động** sắp hết hạn **${data.criteria.label}**:`,
                list,
                `💡 Quản trị nhân sự có thể chuẩn bị thủ tục tái ký hoặc thanh lý hợp đồng kịp thời nhé ạ!`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }
    }

    if (intent === 'simulate_benefit') {
        if (data.simulationType === 'overtime') {
            return [
                `Dạ em xin gửi anh/chị **Bảng ước tính thu nhập làm thêm giờ (OT)** theo quy định công ty:`,
                `- 💼 **Mức lương cơ bản của anh/chị:** **${formatMoney(data.baseSalary)}**\n- ⏱️ **Lương giờ chuẩn:** ~**${formatMoney(data.hourlyRate)}/giờ** (chuẩn 208h/tháng)\n- 🌟 **Thời gian làm thêm:** **${data.hours} giờ** (${data.dayType})\n- 💵 **Tiền lương OT dự kiến nhận được:** **${formatMoney(data.estimatedOtPay)}**`,
                `📚 *Căn cứ pháp lý nội bộ:* ${data.reference}. Anh/chị có thể yêu cầu em chuẩn bị sẵn đơn đăng ký OT bất cứ lúc nào nhé! 😊`,
            ].join('\n\n');
        }

        if (data.simulationType === 'leave_balance') {
            const advice = data.requestedDays > 0
                ? (data.isEnough
                    ? `🎉 Với yêu cầu nghỉ **${data.requestedDays} ngày**, anh/chị **hoàn toàn đủ ngày phép** để hưởng 100% nguyên lương ạ!`
                    : `⚠️ Với yêu cầu nghỉ **${data.requestedDays} ngày**, anh/chị hiện chỉ còn **${data.remainingDays} ngày phép năm**. Phần chênh lệch (${data.requestedDays - data.remainingDays} ngày) sẽ cần làm đơn nghỉ không hưởng lương theo quy định nhé ạ.`)
                : '';

            return [
                `Dạ em xin gửi anh/chị thông tin **Tư vấn số dư phép năm (${data.currentYear})**:`,
                `- 🏖️ **Tiêu chuẩn phép năm:** **${data.totalAnnualLeave} ngày**\n- 📊 **Số ngày phép đã sử dụng (đã duyệt):** **${data.usedDays} ngày**\n- 🟢 **Số ngày phép còn lại:** **${data.remainingDays} ngày**`,
                advice,
                `📚 *Căn cứ quy định:* ${data.reference}. Anh/chị có thể yêu cầu em hỗ trợ soạn đơn xin nghỉ phép ngay nếu có nhu cầu nhé! ✨`,
            ].filter(Boolean).join('\n\n');
        }

        if (data.simulationType === 'salary_variance') {
            const diffNetStr = data.diffNet >= 0 ? `+${formatMoney(data.diffNet)}` : `-${formatMoney(Math.abs(data.diffNet))}`;
            return [
                `Dạ em xin phân tích chi tiết **Biến động thu nhập cá nhân** giữa kỳ **${data.currentSlip.month}/${data.currentSlip.year}** và kỳ **${data.prevSlip.month}/${data.prevSlip.year}**:`,
                `💵 **Chênh lệch thực lĩnh:** **${diffNetStr}**\n- Kỳ hiện tại: **${formatMoney(data.currentSlip.net_salary)}**\n- Kỳ trước đó: **${formatMoney(data.prevSlip.net_salary)}**`,
                `🔍 **Các nguyên nhân chính:**\n- ⏱️ Thời gian làm việc: ${data.diffWorkHours >= 0 ? `+${data.diffWorkHours}` : data.diffWorkHours} giờ\n- 🌟 Lương làm thêm giờ (OT): ${data.diffOt >= 0 ? `+${formatMoney(data.diffOt)}` : `-${formatMoney(Math.abs(data.diffOt))}`}\n- 📉 Khấu trừ (BHXH/Thuế/Đi muộn): ${data.diffDeduction >= 0 ? `+${formatMoney(data.diffDeduction)}` : `-${formatMoney(Math.abs(data.diffDeduction))}`}`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        return data.message || 'Dạ em chưa đủ thông tin để mô phỏng quyền lợi này ạ.';
    }

    if (intent === 'proactive_alerts') {
        const lateSection = data.lateRisks.length > 0
            ? data.lateRisks.map((e, idx) => `${idx + 1}. 👤 **${e.employee_code}** - ${e.full_name} (${e.department}): Đi muộn **${e.late_count} lần** (tổng trễ ${e.total_late_minutes} phút)`).join('\n')
            : '✅ Không có nhân sự nào vi phạm quá 3 lần đi muộn.';

        const contractSection = data.expiringContracts.length > 0
            ? data.expiringContracts.map((c, idx) => `${idx + 1}. 📑 **${c.contract_number}** - ${c.full_name} (${c.department}): Hết hạn ngày ${formatDate(c.end_date)}`).join('\n')
            : '✅ Không có hợp đồng nào hết hạn trong 30 ngày tới.';

        return [
            `🚨 **BÁO CÁO CẢNH BÁO QUẢN TRỊ NHÂN SỰ THÁNG ${data.month}/${data.year}**:`,
            `⏰ **Nhân viên có nguy cơ vi phạm chuyên cần (Đi muộn >= 3 lần):**\n${lateSection}`,
            `📑 **Hợp đồng lao động sắp đến hạn trong 30 ngày:**\n${contractSection}`,
            `📋 **Đơn từ đang chờ phê duyệt:**\n- 🏖️ ${data.pendingLeaves} đơn xin nghỉ phép\n- ⏱️ ${data.pendingOvertime} đơn đăng ký tăng ca (OT)`,
            `💡 Quản lý và HR có thể sớm xử lý các trường hợp trên để đảm bảo vận hành ổn định nhé ạ!`,
        ].join('\n\n');
    }

    if (intent === 'outstanding_employees') {
        if (data.isForbidden) return data.message;
        if (!data.hasData) return data.message;

        const sections = [];
        sections.push(`🏆 **BẢNG VINH DANH NHÂN VIÊN XUẤT SẮC - KỲ ${data.range.label}** (${data.department}) 🎉\n\n*Hệ thống đã phân tích dữ liệu chuyên cần, nỗ lực làm thêm giờ và tinh thần học hỏi để bình chọn các gương mặt tiêu biểu nhất:*`);

        if (data.myPerformance) {
            const my = data.myPerformance;
            const badge = my.isTopRank ? '🌟 Chúc mừng anh/chị nằm trong TOP đầu vinh danh của công ty!' : '💪 Anh/chị đã nỗ lực rất tốt trong tháng!';
            sections.push(`👤 **Thành tích cá nhân của bạn:**\n- Xếp hạng: **#${my.rank} / ${data.totalEvaluated} nhân viên**\n- Số ngày làm việc: **${my.presentDays} ngày** (Tổng ${my.workedHours}h)\n- Tình hình đi muộn: **${my.lateCount === 0 ? '0 lần (100% đúng giờ 👏)' : `${my.lateCount} lần` }**\n- Giờ tăng ca (OT): **${my.otHours} giờ**\n- Danh hiệu đạt được: ${my.accolades.join('; ')}\n\n${badge}`);
        }

        const topList = data.topEmployees.map((emp) => {
            const medal = emp.rank === 1 ? '🥇 TOP 1' : emp.rank === 2 ? '🥈 TOP 2' : emp.rank === 3 ? '🥉 TOP 3' : `⭐ #${emp.rank}`;
            const details = [];
            details.push(`${emp.presentDays} ngày công`);
            if (emp.lateCount === 0) details.push('0 lần đi muộn');
            else details.push(`muộn ${emp.lateCount} lần`);
            if (emp.otHours > 0) details.push(`${emp.otHours}h OT`);
            if (emp.completedTrainings > 0) details.push(`${emp.completedTrainings} khóa học`);

            return `${medal}: **${emp.employee_code}** - **${emp.full_name}** (${emp.department || 'chưa rõ bộ phận'}, ${emp.position || 'Nhân viên'})\n   • Điểm cống hiến: **${emp.score} điểm**\n   • Danh hiệu: ${emp.accolades.join(' | ')}\n   • Minh chứng: ${details.join(', ')}`;
        }).join('\n\n');

        sections.push(topList);
        sections.push(getPoliteClosing(seed));
        return sections.join('\n\n');
    }

    if (intent === 'department_comparison') {
        if (!data.hasData) return data.message;
        const sections = [];
        sections.push(`📊 **BÁO CÁO SO SÁNH & XẾP HẠNG CÁC PHÒNG BAN - KỲ ${data.range.label}**\n\n*Hệ thống tổng hợp và đối sánh tỷ lệ chuyên cần, tỷ lệ đi muộn và thời lượng làm thêm giữa các bộ phận:*`);

        const highlights = [];
        if (data.bestPunctualityDept) {
            highlights.push(`🥇 **Phòng ban chuyên cần nhất:** **${data.bestPunctualityDept.department}** (Tỷ lệ đúng giờ: **${data.bestPunctualityDept.punctualityRate}%**)`);
        }
        if (data.highestLateDept && data.highestLateDept.lateRate > 0) {
            highlights.push(`⚠️ **Phòng ban có tỷ lệ đi muộn cao nhất:** **${data.highestLateDept.department}** (${data.highestLateDept.lateRate}% lượt đi muộn - ${data.highestLateDept.lateCount} lượt)`);
        }
        if (data.highestOTDept && data.highestOTDept.otHours > 0) {
            highlights.push(`⚡ **Phòng ban tăng ca nhiều nhất:** **${data.highestOTDept.department}** (Tổng **${data.highestOTDept.otHours} giờ OT**)`);
        }
        if (highlights.length > 0) {
            sections.push(highlights.join('\n'));
        }

        const deptTable = data.departments.map((d, i) => {
            return `${i + 1}. 🏢 **${d.department}** (${d.headcount} nhân sự): Đúng giờ **${d.punctualityRate}%** | Muộn **${d.lateCount} lượt** (${d.lateRate}%) | OT: **${d.otHours}h**`;
        }).join('\n');

        sections.push(deptTable);
        sections.push(getPoliteClosing(seed));
        return sections.join('\n\n');
    }

    if (intent === 'department_stats') {
        if (data.total === 0) {
            return `Dạ em đã kiểm tra kỹ trên hệ thống nhưng hiện tại **không tìm thấy nhân viên nào** thuộc bộ phận "${data.department}" ạ. Anh/chị kiểm tra lại chính xác tên bộ phận giúp em nhé!`;
        }
        if (data.includeDetails) {
            return [
                `Dạ thưa anh/chị, em xin gửi thông tin chi tiết về bộ phận **${data.department}** ạ:`,
                `📊 **Tổng quy mô nhân sự:** **${data.total} nhân viên**\n- 🟢 Đang hoạt động: **${data.active}**\n- 🟡 Tạm ngưng: **${data.inactive}**\n- ⚪ Đã nghỉ việc: **${data.terminated}**`,
                `📋 **Hồ sơ chi tiết từng nhân sự:**\n\n${formatEmployeeDetails(data.employees) || 'Không có nhân viên để hiển thị.'}`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }
        const list = data.employees
            .map((employee, idx) => `${idx + 1}. 👤 **${employee.employee_code}** - ${employee.full_name} (${employee.position || 'chưa có chức vụ'})`)
            .join('\n');
        return [
            `Dạ thưa anh/chị, bộ phận **${data.department}** hiện có tổng cộng **${data.total} nhân viên** ạ:`,
            `- 🟢 Đang hoạt động: **${data.active}** nhân viên\n- 🟡 Tạm ngưng: **${data.inactive}** nhân viên\n- ⚪ Đã nghỉ: **${data.terminated}** nhân viên`,
            list ? `📋 **Danh sách nhân sự:**\n${list}` : '',
            getPoliteClosing(seed),
        ].filter(Boolean).join('\n\n');
    }

    if (intent === 'employee_search') {
        if (data.count === 0) {
            return `Dạ em đã rà soát toàn bộ hồ sơ nhân sự nhưng hiện tại **chưa tìm thấy nhân viên nào** phù hợp với từ khóa "${data.term}" ạ. Anh/chị kiểm tra lại mã nhân viên hoặc họ tên giúp em nhé!`;
        }
        if (data.includeDetails) {
            return [
                `Dạ thưa anh/chị, em tìm thấy **${data.count} nhân viên** phù hợp với từ khóa "${data.term}" ạ. Dưới đây là hồ sơ chi tiết:`,
                formatEmployeeDetails(data.employees),
                getPoliteClosing(seed),
            ].join('\n\n');
        }
        const list = data.employees
            .map((employee, idx) => `${idx + 1}. 👤 **${employee.employee_code}** - ${employee.full_name} (Phòng: ${employee.department || 'chưa có bộ phận'}, Vị trí: ${employee.position || 'chưa có chức vụ'})`)
            .join('\n');
        return [
            `Dạ thưa anh/chị, em tìm thấy **${data.count} nhân viên** phù hợp với từ khóa "${data.term}" ạ:`,
            list,
            `Anh/chị cần xem chi tiết hồ sơ cá nhân, liên hệ hay quá trình công tác của bạn nào thì cứ nhắn em nhé! 😊`,
        ].join('\n\n');
    }

    if (intent === 'attendance_stats') {
        if (data.isPersonalAttendance) {
            const todayStr = data.todayRecord
                ? (data.todayRecord.check_in
                    ? `🟢 Hôm nay: Đã check-in lúc **${new Date(data.todayRecord.check_in).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}**` +
                      (data.todayRecord.check_out ? `, check-out lúc **${new Date(data.todayRecord.check_out).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}**` : ' *(chưa check-out)*')
                    : '⚪ Hôm nay: Chưa ghi nhận check-in.')
                : '⚪ Hôm nay: Chưa có lượt chấm công nào được ghi nhận.';

            return [
                `Dạ em xin gửi anh/chị dữ liệu chấm công cá nhân trong **kỳ ${data.range.label}** ạ:`,
                `- 🏢 **Số ngày có mặt làm việc:** **${data.daysPresent || 0}** ngày\n- ⏰ **Số lần đi muộn:** **${data.lateCount || 0}** lần (Tổng thời gian trễ: **${data.totalLateMinutes || 0}** phút)\n- 📍 ${todayStr}`,
                data.lateCount === 0
                    ? '🎉 Tác phong tuyệt vời! Anh/chị luôn chấp hành đúng giờ quy định. Chúc anh/chị duy trì phong độ nhé! 👏'
                    : 'Anh/chị nhớ lưu ý đi làm đúng giờ để đảm bảo chỉ tiêu chuyên cần tháng này nhé ạ! ✨',
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.isShiftQuery) {
            const shiftLabel = data.shiftKind === 'night' ? 'ca đêm' : 'ca ngày';
            const count = data.shiftEmployees.length;
            if (count === 0) {
                return `Dạ báo cáo anh/chị, trong **kỳ ${data.range.label}** (${data.department}) hiện tại **chưa có nhân viên nào** được phân công trực **${shiftLabel}** ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const shiftList = data.shiftEmployees
                .map((item, index) => {
                    const employee = item.employee;
                    const shiftName = item.shift?.shift_name || shiftLabel;
                    const shiftTime = item.shift?.start_time && item.shift?.end_time
                        ? `${item.shift.start_time} - ${item.shift.end_time}`
                        : 'chưa có giờ ca';
                    const checkIn = item.check_in ? new Date(item.check_in).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa check-in';
                    const checkOut = item.check_out ? new Date(item.check_out).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa check-out';
                    return `${index + 1}. 👤 **${employee.employee_code}** - ${employee.full_name} (${employee.department || 'chưa có bộ phận'}, ${employee.position || 'chưa có chức vụ'}): ${shiftName} ${shiftTime}, ${checkIn} - ${checkOut}`;
                })
                .join('\n');

            return [
                `Dạ thưa anh/chị, theo lịch phân ca **kỳ ${data.range.label}** (${data.department}), hiện có **${count} nhân viên** được phân công trực **${shiftLabel}** ạ:`,
                shiftList,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.isMissingCheckoutQuery) {
            const count = data.missingCheckoutEmployees.length;
            if (count === 0) {
                return `🎉 Dạ tuyệt vời quá ạ! Trong **kỳ ${data.range.label}** (${data.department}), toàn bộ nhân viên đã check-in đều đã hoàn tất check-out, **không có ai bị quên check-out** cả ạ!\n\n${getPoliteClosing(seed)}`;
            }
            const missingList = data.missingCheckoutEmployees
                .map((item, index) => {
                    const employee = item.employee;
                    const checkIn = item.check_in ? new Date(item.check_in).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa có';
                    return `${index + 1}. ⚠️ **${employee.employee_code}** - ${employee.full_name} (${employee.department || 'chưa có bộ phận'}, ${employee.position || 'chưa có chức vụ'}): check-in lúc ${checkIn}`;
                })
                .join('\n');

            return [
                `Dạ báo cáo anh/chị, trong **kỳ ${data.range.label}** (${data.department}) hệ thống ghi nhận có **${count} nhân viên chưa check-out** ạ:`,
                missingList,
                `💡 *Gợi ý:* Quản lý ca có thể nhắc nhở các bạn sớm hoàn tất check-out để hệ thống tính công chính xác nhé ạ! 😊`,
            ].join('\n\n');
        }

        if (data.isPresentQuery) {
            const count = data.presentEmployees.length;
            if (count === 0) {
                return `Dạ báo cáo anh/chị, trong **kỳ ${data.range.label}** (${data.department}) hiện tại hệ thống **chưa ghi nhận bản ghi chấm công nào** ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const presentList = data.presentEmployees
                .map((item, index) => {
                    const employee = item.employee;
                    const checkIn = item.check_in ? new Date(item.check_in).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa có';
                    const checkOut = item.check_out ? new Date(item.check_out).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa check-out';
                    return `${index + 1}. ✅ **${employee.employee_code}** - ${employee.full_name} (${employee.department || 'chưa có bộ phận'}, ${employee.position || 'chưa có chức vụ'}): ${checkIn} - ${checkOut}`;
                })
                .join('\n');

            return [
                `Dạ thưa anh/chị, trong **kỳ ${data.range.label}** (${data.department}) đã có **${count} nhân viên** có mặt làm việc ạ:`,
                presentList,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.isLateQuery) {
            const count = data.lateEmployees.length;
            if (count === 0) {
                return `🎉 Dạ tin vui ạ! Trong **kỳ ${data.range.label}** (${data.department}), **100% nhân viên đều đi làm đúng giờ**, không có trường hợp nào đi muộn cả ạ! Tác phong làm việc rất xuất sắc. 👏\n\n${getPoliteClosing(seed)}`;
            }
            const isMultiDay = data.range.type !== 'today' && data.range.days !== 1;
            const lateList = data.lateEmployees
                .map((item, index) => {
                    const employee = item.employee;
                    const checkIn = item.check_in ? new Date(item.check_in).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) : 'chưa có';
                    const datePrefix = isMultiDay && item.check_in ? `ngày ${formatDate(item.check_in)}, ` : '';
                    return `${index + 1}. ⏰ **${employee.employee_code}** - ${employee.full_name} (${employee.department || 'chưa có bộ phận'}, ${employee.position || 'chưa có chức vụ'}): ${datePrefix}vào lúc ${checkIn}, muộn **${item.late_minutes} phút**`;
                })
                .join('\n');

            const maxLate = data.lateEmployees.reduce((max, cur) => (cur.late_minutes > (max?.late_minutes || 0) ? cur : max), null);
            const insight = maxLate ? `\n📌 *Lưu ý:* Đi muộn nhiều nhất là bạn **${maxLate.employee?.full_name}** (${maxLate.late_minutes} phút).` : '';

            return [
                `Dạ báo cáo anh/chị, trong **kỳ ${data.range.label}** (${data.department}) hệ thống ghi nhận có **${count} lượt nhân viên đi làm muộn** ạ:${insight}`,
                lateList,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.isAbsentQuery) {
            const count = data.absentEmployees.length;
            if (count === 0) {
                return `🎉 Dạ báo cáo anh/chị, trong **kỳ ${data.range.label}** (${data.department}) toàn bộ nhân viên đang hoạt động đều đã có mặt đầy đủ hoặc đã có đơn nghỉ phép được duyệt. **Không có nhân viên nào vắng mặt không phép ạ!** 👏\n\n${getPoliteClosing(seed)}`;
            }
            const absentList = data.absentEmployees
                .map((employee, index) => `${index + 1}. ❗ **${employee.employee_code}** - ${employee.full_name} (${employee.department || 'chưa có bộ phận'}, ${employee.position || 'chưa có chức vụ'})`)
                .join('\n');
            const leaveNote = data.onLeaveEmployees.length > 0
                ? `\n\n🏖️ *Nhân sự đang nghỉ phép hợp lệ (đã duyệt):* ${data.onLeaveEmployees.map((employee) => `**${employee.employee_code}** - ${employee.full_name}`).join('; ')}.`
                : '';

            return [
                `Dạ thưa anh/chị, trong **kỳ ${data.range.label}** (${data.department}) hiện có **${count} nhân viên** Active chưa có bản ghi chấm công và không nằm trong đơn nghỉ phép đã duyệt:`,
                absentList,
                leaveNote,
                `💡 Quản lý có thể liên hệ để xác nhận tình trạng của các bạn chưa chấm công này nhé ạ!`,
            ].filter(Boolean).join('\n\n');
        }

        return [
            `Dạ em xin gửi anh/chị báo cáo tổng hợp tình hình chấm công trong **kỳ ${data.range.label}** (${data.department}) ạ:`,
            `- 📊 **Tổng số bản ghi chấm công:** **${data.attendanceRecords}** lượt\n- ⏰ **Số trường hợp đi muộn:** **${data.lateCount}** lượt\n- 👥 **Quy mô nhân sự đang hoạt động:** **${data.activeEmployees}** nhân viên`,
            data.lateCount === 0
                ? '🎉 Tình hình tác phong rất tốt, 100% nhân sự chấp hành đúng giờ ạ!'
                : 'Anh/chị có thể yêu cầu em liệt kê chi tiết danh sách các bạn đi muộn nếu cần nhé ạ!',
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'payroll_stats') {
        if (data.isPersonalPayroll) {
            if (!data.payroll) {
                return `Dạ thưa anh/chị, em đã kiểm tra nhưng hiện tại **chưa có phiếu lương** nào trong kỳ **${data.range?.label || 'này'}** gắn với tài khoản của anh/chị ạ.\n\nSau khi phòng Kế toán & HR hoàn tất chốt bảng lương, anh/chị có thể quay lại tra cứu bất cứ lúc nào nhé!\n\n${getPoliteClosing(seed)}`;
            }
            const p = data.payroll;
            return [
                `Dạ em xin gửi anh/chị thông tin **Phiếu lương cá nhân kỳ ${p.month}/${p.year}** ạ:`,
                `💵 **Lương thực lĩnh (Net Salary):** **${formatMoney(p.net_salary)}**`,
                `📊 **Chi tiết cấu phần thu nhập:**\n- 💼 Lương cơ bản: **${formatMoney(p.base_salary || p.basic_salary)}**\n- ⏱️ Thời gian làm việc: **${p.total_work_hours || 0} giờ** (Ngày công chuẩn: **${p.standard_working_days || 0}** ngày)\n- 🌟 Lương làm thêm giờ (OT): **${formatMoney(p.overtime_salary || 0)}** (${p.total_overtime_hours || 0} giờ)\n- 🎁 Phụ cấp: **${formatMoney(p.allowance || 0)}**\n- 📉 Các khoản khấu trừ (BHXH/Thuế/Khác): **${formatMoney(p.deduction || 0)}**`,
                `📌 **Trạng thái phiếu:** ${p.status === 'Finalized' ? '✅ Đã chốt lương' : p.status === 'Paid' ? '💰 Đã chi trả' : '⏳ Dự thảo / Đang xử lý'}`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const total = (data.byStatus || []).reduce((sum, item) => sum + Number(item.net_salary || 0), 0);
        const statusMapVi = {
            'Draft': 'Bản nháp',
            'Pending': 'Chờ duyệt',
            'Approved': 'Đã duyệt',
            'Finalized': 'Đã chốt lương',
            'Paid': 'Đã thanh toán',
            'Cancelled': 'Đã hủy',
        };
        const statusDetails = (data.byStatus || []).length > 0
            ? data.byStatus.map((item) => `- **${statusMapVi[item._id] || item._id}:** ${item.count} phiếu lương (${formatMoney(item.net_salary)})`).join('\n')
            : 'Hiện chưa có dữ liệu bảng lương trong kỳ này.';

        return [
            `Dạ thưa anh/chị, em xin gửi thông tin tổng hợp quỹ lương **kỳ ${data.range.label}** ạ:`,
            `💰 **Tổng quỹ lương thực lĩnh (Net Salary):** **${formatMoney(total)}**`,
            `📋 **Phân bổ theo trạng thái phiếu lương:**\n${statusDetails}`,
            `Anh/chị có cần em tra cứu bảng lương của bộ phận hay nhân sự cụ thể nào không ạ? 😊`,
        ].join('\n\n');
    }

    if (intent === 'leave_stats') {
        if (data.isPersonalLeave) {
            if (!data.requests || data.requests.length === 0) {
                return `Dạ thưa anh/chị, em đã kiểm tra và thấy anh/chị **chưa có đơn xin nghỉ phép nào** trong **kỳ ${data.range.label}** ạ.\n\nNếu cần đăng ký nghỉ phép, anh/chị có thể tạo đơn trực tiếp tại mục Yêu cầu trong app hoặc bảo em soạn thảo giúp nhé! 😊\n\n${getPoliteClosing(seed)}`;
            }
            const statusMapVi = {
                'Pending': '⏳ Chờ duyệt',
                'Approved': '✅ Đã duyệt',
                'Rejected': '❌ Đã từ chối',
                'Cancelled': '⚪ Đã hủy',
            };
            const list = data.requests.map((r, i) => `${i + 1}. **${r.type === 'Annual' ? 'Phép năm' : r.type || 'Nghỉ phép'}** (${r.total_days} ngày từ ${new Date(r.start_date).toLocaleDateString('vi-VN')} đến ${new Date(r.end_date).toLocaleDateString('vi-VN')}) - Trạng thái: ${statusMapVi[r.status] || r.status}`).join('\n');
            return [
                `Dạ báo cáo anh/chị về tình hình đơn nghỉ phép cá nhân trong **kỳ ${data.range.label}**:`,
                `📋 **Danh sách các đơn:**\n${list}`,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const total = (data.byStatus || []).reduce((sum, item) => sum + Number(item.count || 0), 0);
        const totalDays = (data.byStatus || []).reduce((sum, item) => sum + Number(item.total_days || 0), 0);
        const statusMapVi = {
            'Pending': '⏳ Chờ duyệt',
            'Approved': '✅ Đã duyệt',
            'Rejected': '❌ Đã từ chối',
            'Cancelled': '⚪ Đã hủy',
        };
        const statusDetails = (data.byStatus || []).length > 0
            ? data.byStatus.map((item) => `- ${statusMapVi[item._id] || item._id}: **${item.count} đơn** (${item.total_days} ngày nghỉ)`).join('\n')
            : 'Chưa có dữ liệu đơn nghỉ phép.';

        const pendingItem = (data.byStatus || []).find((item) => item._id === 'Pending');
        const pendingNote = pendingItem && pendingItem.count > 0
            ? `\n⚠️ *Lưu ý:* Hiện có **${pendingItem.count} đơn nghỉ phép đang chờ duyệt**, quản lý nhớ xem xét phê duyệt sớm nhé ạ!`
            : '';

        return [
            `Dạ báo cáo anh/chị về tình hình nghỉ phép trong **kỳ ${data.range.label}** (${data.department || 'toàn công ty'}) ạ:`,
            `📊 **Tổng số:** **${total} đơn xin nghỉ** (tương ứng với **${totalDays} ngày nghỉ**).`,
            `📋 **Chi tiết theo trạng thái:**\n${statusDetails}${pendingNote}`,
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'overtime_stats') {
        if (data.isPersonalOvertime) {
            if (!data.requests || data.requests.length === 0) {
                return `Dạ trong **kỳ ${data.range.label}**, anh/chị **chưa đăng ký lượt làm thêm giờ (OT) nào** ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const statusMapVi = {
                'Pending': '⏳ Chờ duyệt',
                'Approved': '✅ Đã duyệt',
                'Rejected': '❌ Đã từ chối',
                'Cancelled': '⚪ Đã hủy',
            };
            const list = data.requests.map((r, i) => `${i + 1}. Ngày ${new Date(r.work_date).toLocaleDateString('vi-VN')}: **${r.hours} giờ** (${r.type || 'Ngày thường'}) - Trạng thái: ${statusMapVi[r.status] || r.status}`).join('\n');
            const totalHours = data.requests.reduce((s, r) => s + Number(r.hours || 0), 0);
            return [
                `Dạ em xin gửi danh sách đăng ký tăng ca (OT) của anh/chị trong **kỳ ${data.range.label}**:`,
                `⏱️ **Tổng số:** **${data.requests.length} yêu cầu** (${totalHours} giờ làm thêm)`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const totalHours = (data.byStatus || []).reduce((sum, item) => sum + Number(item.hours || 0), 0);
        const totalRequests = (data.byStatus || []).reduce((sum, item) => sum + Number(item.count || 0), 0);
        const statusMapVi = {
            'Pending': '⏳ Chờ duyệt',
            'Approved': '✅ Đã duyệt',
            'Rejected': '❌ Đã từ chối',
            'Cancelled': '⚪ Đã hủy',
        };
        const statusDetails = (data.byStatus || []).length > 0
            ? data.byStatus.map((item) => `- ${statusMapVi[item._id] || item._id}: **${item.count} đơn** (${item.hours} giờ làm thêm)`).join('\n')
            : 'Chưa có dữ liệu làm thêm giờ.';

        const pendingItem = (data.byStatus || []).find((item) => item._id === 'Pending');
        const pendingNote = pendingItem && pendingItem.count > 0
            ? `\n⏱️ *Lưu ý:* Hiện có **${pendingItem.count} yêu cầu OT đang chờ phê duyệt** ạ.`
            : '';

        return [
            `Dạ em xin gửi anh/chị số liệu làm thêm giờ (tăng ca) trong **kỳ ${data.range.label}** (${data.department || 'toàn công ty'}) ạ:`,
            `⏱️ **Tổng cộng:** **${totalRequests} đơn đăng ký OT** với tổng thời lượng là **${totalHours} giờ** làm thêm.`,
            `📋 **Chi tiết trạng thái:**\n${statusDetails}${pendingNote}`,
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'contract_stats') {
        if (data.isPersonalContract) {
            if (!data.contracts || data.contracts.length === 0) {
                return `Dạ hiện tại hệ thống chưa ghi nhận hợp đồng lao động nào gắn với tài khoản của anh/chị ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const list = data.contracts.map((c, i) => `${i + 1}. 📑 **${c.contract_type || c.type || 'Hợp đồng lao động'}** (Mã: ${c.contract_number || 'N/A'})\n   - Thời hạn: ${c.start_date ? new Date(c.start_date).toLocaleDateString('vi-VN') : ''} đến ${c.end_date ? new Date(c.end_date).toLocaleDateString('vi-VN') : 'Vô thời hạn'}\n   - Trạng thái: **${c.status === 'Active' || c.status === 'Signed' ? 'Đang hiệu lực ✅' : c.status}**`).join('\n');
            return [
                `Dạ thông tin hợp đồng lao động của anh/chị:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const total = (data.byStatus || []).reduce((sum, item) => sum + Number(item.count || 0), 0);
        if (total === 0) {
            return `Dạ thưa anh/chị, em đã kiểm tra trên hệ thống nhưng hiện tại **chưa ghi nhận hợp đồng nào** cần xử lý theo tiêu chí tra cứu này ạ.\n\n${getPoliteClosing(seed)}`;
        }
        const statusMapVi = {
            'Draft': 'Bản nháp',
            'Pending': 'Chờ ký',
            'Signed': 'Đã ký / Đang hiệu lực',
            'Active': 'Đang hiệu lực',
            'Expired': 'Hết hạn',
            'Terminated': 'Đã chấm dứt',
        };
        const byStatusStr = (data.byStatus || []).map((item) => `- ${statusMapVi[item._id] || item._id}: **${item.count} hợp đồng**`).join('\n') || 'Chưa có phân loại';
        const byTypeStr = (data.byType || []).map((item) => `- ${item._id}: **${item.count}**`).join('\n') || 'Chưa có phân loại';

        return [
            `Dạ báo cáo anh/chị về tình hình hợp đồng lao động trên hệ thống:`,
            `📑 **Tổng số hợp đồng:** **${total} hợp đồng**`,
            `📌 **Theo trạng thái:**\n${byStatusStr}`,
            `📂 **Theo loại hợp đồng:**\n${byTypeStr}`,
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'asset_stats') {
        if (data.isPersonalAsset) {
            if (!data.assets || data.assets.length === 0) {
                return `Dạ hiện tại trên hệ thống chưa ghi nhận thiết bị hay tài sản công ty nào đang được bàn giao cho anh/chị ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const list = data.assets.map((a, i) => `${i + 1}. 💻 **${a.asset_name || a.name}** (${a.category || 'Thiết bị'} - Mã: ${a.asset_code || 'N/A'})\n   - Tình trạng: **${a.status === 'Assigned' ? 'Đang sử dụng' : a.status}**`).join('\n');
            return [
                `Dạ em xin gửi danh sách thiết bị công ty đang cấp phát cho anh/chị:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        const total = (data.byStatus || []).reduce((sum, item) => sum + Number(item.count || 0), 0);
        if (total === 0) {
            return `Dạ thưa anh/chị, em đã tra cứu trên hệ thống nhưng hiện tại **không có tài sản nào** phù hợp với yêu cầu này ạ.\n\n${getPoliteClosing(seed)}`;
        }
        const statusMapVi = {
            'Available': '🟢 Sẵn sàng cấp phát',
            'Assigned': '🔵 Đang được bàn giao sử dụng',
            'Maintenance': '🟡 Đang bảo trì / sửa chữa',
            'Broken': '🔴 Bị hỏng',
            'Lost': '⚪ Bị thất lạc',
            'Disposed': '⚫ Đã thanh lý',
        };
        const byStatusStr = (data.byStatus || []).map((item) => `- ${statusMapVi[item._id] || item._id}: **${item.count} tài sản**`).join('\n') || 'Chưa có dữ liệu';
        const byCategoryStr = (data.byCategory || []).map((item) => `- **${item._id}:** ${item.count} thiết bị`).join('\n') || 'Chưa có dữ liệu';

        return [
            `Dạ em xin gửi anh/chị số liệu kiểm kê tài sản & thiết bị (${data.department || 'toàn công ty'}) ạ:`,
            `💻 **Tổng số tài sản:** **${total} thiết bị**`,
            `📌 **Hiện trạng thiết bị:**\n${byStatusStr}`,
            `📦 **Phân loại danh mục:**\n${byCategoryStr}`,
            getPoliteClosing(seed),
        ].join('\n\n');
    }

    if (intent === 'training_stats') {
        if (data.isPersonalTraining) {
            if (data.count === 0) {
                return `Dạ hiện tại hệ thống chưa ghi nhận khóa đào tạo nào anh/chị đã hoàn thành hoặc tham gia ạ.\n\n${getPoliteClosing(seed)}`;
            }
            const list = data.courses.map((c, i) => `${i + 1}. 🎓 **${c.course_name}** (${formatDate(c.start_date)} - ${formatDate(c.end_date)}) - Trạng thái: **${c.status}** (Điểm số: ${c.score})`).join('\n');
            return [
                `Dạ em xin gửi anh/chị danh sách **Khóa đào tạo cá nhân đã tham gia**:`,
                list,
                getPoliteClosing(seed),
            ].join('\n\n');
        }

        if (data.count === 0) {
            return `Dạ em đã kiểm tra nhưng hiện tại hệ thống chưa ghi nhận khóa đào tạo nào phù hợp với yêu cầu của anh/chị ạ.\n\n${getPoliteClosing(seed)}`;
        }
        const courseList = data.courses.map((course, idx) => {
            const sessionsCount = Array.isArray(course.sessions) ? course.sessions.length : 0;
            return `${idx + 1}. 🎓 **${course.course_name}** (${sessionsCount} buổi học) - Giảng viên/Hình thức: ${course.instructor || course.training_type || 'Nội bộ'}`;
        }).join('\n');

        return [
            `Dạ báo cáo anh/chị về các chương trình đào tạo nội bộ công ty:`,
            `📚 Tìm thấy **${data.count} khóa đào tạo** với tổng cộng **${data.totalSessions} buổi học** được thiết kế:`,
            courseList,
            `Anh/chị cần em kiểm tra danh sách học viên hay kế hoạch đào tạo của khóa nào không ạ? 😊`,
        ].join('\n\n');
    }

    const greeting = getTimeGreeting();

    if (data.system_overview && !data.system_overview.isManager) {
        return [
            `${greeting}\nEm là **Trợ lý AI Nhân sự nội bộ**! Em có thể hỗ trợ anh/chị tra cứu các thông tin cá nhân:`,
            `- ⏰ **Chấm công & Ca làm:** Kiểm tra giờ check-in/out hôm nay, lịch phân ca tuần này.`,
            `- 📋 **Đơn từ:** Tra cứu trạng thái đơn xin nghỉ phép, đơn tăng ca (OT), giải trình chấm công.`,
            `- 💵 **Lương & Hợp đồng:** Xem chi tiết phiếu lương cá nhân và thông tin hợp đồng lao động.`,
            `- 📜 **Quy định nội bộ:** Tra cứu quy trình nghỉ phép, tăng ca, bảo mật thông tin.`,
            `- 💻 **Thiết bị:** Danh sách tài sản công ty đã bàn giao cho anh/chị.`,
            `Anh/chị cần em hỗ trợ kiểm tra thông tin gì hôm nay không ạ? ✨`,
        ].join('\n\n');
    }

    if (data.system_overview && data.system_overview.isDepartmentOnly) {
        return [
            `${greeting}\nEm xin phép gửi anh/chị **Báo cáo tổng quan tình hình bộ phận ${data.system_overview.department} hôm nay**:`,
            `👥 **Quy mô bộ phận:** **${data.system_overview.activeEmployees}/${data.system_overview.employees}** nhân viên đang hoạt động`,
            `⏰ **Chấm công hôm nay:** Đã ghi nhận **${data.system_overview.attendanceToday} lượt chấm công**`,
            `📋 **Yêu cầu cần xem xét duyệt:**\n- 🏖️ **${data.system_overview.pendingLeaves} đơn xin nghỉ phép** đang chờ duyệt\n- ⏱️ **${data.system_overview.pendingOvertime} đơn xin tăng ca (OT)** đang chờ duyệt`,
            `Anh/chị cần em kiểm tra danh sách đi muộn hay phân ca cụ thể của phòng không ạ? ✨`,
        ].join('\n\n');
    }

    return [
        `${greeting}\nEm xin phép gửi anh/chị **Báo cáo tổng quan tình hình nhân sự toàn công ty hôm nay**:`,
        `👥 **Quy mô nhân sự:** **${data.activeEmployees}/${data.employees}** nhân viên đang hoạt động (${data.employees - data.activeEmployees} đã tạm ngưng hoặc nghỉ việc)`,
        `⏰ **Chấm công hôm nay:** Đã ghi nhận **${data.attendanceToday} lượt chấm công**`,
        `📋 **Yêu cầu cần phê duyệt:**\n- 🏖️ **${data.pendingLeaves} đơn xin nghỉ phép** đang chờ duyệt\n- ⏱️ **${data.pendingOvertime} đơn xin tăng ca (OT)** đang chờ duyệt`,
        `💻 **Tài sản & thiết bị:** Đã cấp phát **${data.assetsAssigned} thiết bị** cho nhân sự`,
        `💰 **Quỹ lương đã chốt (Tháng ${data.month}/${data.year}):** **${formatMoney(data.finalizedPayroll?.net_salary || 0)}** (${data.finalizedPayroll?.count || 0} nhân viên)`,
        `Anh/chị cần em kiểm tra chi tiết phòng ban hay danh sách nào cụ thể không ạ? Chúc anh/chị một ngày làm việc thật hiệu quả nhé! ✨`,
    ].join('\n\n');
}

async function answerQuestion(question, currentUser = null, options = {}) {
    const startTime = Date.now();
    let intent = detectIntent(question);
    const history = Array.isArray(options.history) ? options.history : [];

    // Hỗ trợ câu hỏi nối tiếp (Multi-turn Follow-up Context Carry-Over):
    // Ví dụ: Lượt trước hỏi lương cá nhân hoặc chấm công, lượt sau hỏi "còn tháng trước?", "hôm qua thì sao?"
    if (intent === 'unclear' && history.length > 0) {
        const text = normalizeText(question);
        const isFollowUp =
            /^(con|the con|con ve|the con ve|vay con)\s+/i.test(text) ||
            /^(con\s+)?(hom qua|tuan truoc|thang truoc|thang nay|nam nay|hom nay|ngay mai|tuan nay)(\s+thi sao|\s+thi nhu the nao|\?)?$/i.test(text.trim()) ||
            /^(con\s+)?thang\s+\d+(\s+thi sao|\?)?$/i.test(text.trim()) ||
            /^(con\s+)?ngay\s+\d+[\/\-]\d+(\s+thi sao|\?)?$/i.test(text.trim());

        if (isFollowUp) {
            for (let i = history.length - 1; i >= 0; i--) {
                const prev = history[i];
                const candidateIntent = prev.intent || (prev.role === 'user' ? detectIntent(prev.content) : null);
                if (candidateIntent && !['greeting', 'thanks', 'goodbye', 'unclear', 'help', 'bot_info'].includes(candidateIntent)) {
                    intent = candidateIntent;
                    break;
                }
            }
        }
    }

    const dbStart = Date.now();
    const rawData = await runTool(intent, question, currentUser, options);
    const dbDurationMs = Date.now() - dbStart;

    if (intent === 'overview') {
        rawData.system_overview = { ...rawData };
    }

    const data = sanitizeResponsePayload(rawData, currentUser);

    if (data.isForbidden || data.isInvalidDate) {
        return {
            answer: data.message,
            intent,
            data,
            provider: data.isForbidden ? 'policy:protected' : 'database',
            timings: {
                db_ms: dbDurationMs,
                llm_ms: 0,
                total_ms: Date.now() - startTime,
            },
        };
    }

    const isOfflineConfigured = String(env.chatbotProvider || '').toLowerCase() === 'offline';

    // Chế độ Offline thuần túy (dành cho môi trường Test hoặc khi tắt mô hình AI)
    if (isOfflineConfigured) {
        return {
            answer: fallbackAnswer(intent, data, question),
            intent,
            data,
            provider: 'offline:database',
            timings: {
                db_ms: dbDurationMs,
                llm_ms: 0,
                total_ms: Date.now() - startTime,
            },
        };
    }

    const llmStart = Date.now();
    try {
        const result = await askConfiguredModel(question, intent, data, history, currentUser);
        const llmDurationMs = Date.now() - llmStart;
        return {
            answer: result.answer || fallbackAnswer(intent, data, question),
            intent,
            data,
            provider: result.provider,
            timings: {
                db_ms: dbDurationMs,
                llm_ms: llmDurationMs,
                total_ms: Date.now() - startTime,
            },
        };
    } catch (error) {
        console.warn(`[CHATBOT_FALLBACK] LLM service unavailable (${error.message}). Serving via database.`);
        const llmDurationMs = Date.now() - llmStart;
        return {
            answer: fallbackAnswer(intent, data, question),
            intent,
            data,
            provider: 'fallback',
            warning: 'Local LLM is currently unavailable; served via internal database engine.',
            timings: {
                db_ms: dbDurationMs,
                llm_ms: llmDurationMs,
                total_ms: Date.now() - startTime,
            },
        };
    }
}

async function streamAnswerQuestion(question, currentUser = null, options = {}) {
    const startTime = Date.now();
    let intent = detectIntent(question);
    const history = Array.isArray(options.history) ? options.history : [];
    const { onMetadata, onToken, onDone, onError, abortCheck } = options;

    if (intent === 'unclear' && history.length > 0) {
        const text = normalizeText(question);
        const isFollowUp =
            /^(con|the con|con ve|the con ve|vay con)\s+/i.test(text) ||
            /^(con\s+)?(hom qua|tuan truoc|thang truoc|thang nay|nam nay|hom nay|ngay mai|tuan nay)(\s+thi sao|\s+thi nhu the nao|\?)?$/i.test(text.trim()) ||
            /^(con\s+)?thang\s+\d+(\s+thi sao|\?)?$/i.test(text.trim()) ||
            /^(con\s+)?ngay\s+\d+[\/\-]\d+(\s+thi sao|\?)?$/i.test(text.trim());

        if (isFollowUp) {
            for (let i = history.length - 1; i >= 0; i--) {
                const prev = history[i];
                const candidateIntent = prev.intent || (prev.role === 'user' ? detectIntent(prev.content) : null);
                if (candidateIntent && !['greeting', 'thanks', 'goodbye', 'unclear', 'help', 'bot_info'].includes(candidateIntent)) {
                    intent = candidateIntent;
                    break;
                }
            }
        }
    }

    const dbStart = Date.now();
    const rawData = await runTool(intent, question, currentUser, options);
    const dbDurationMs = Date.now() - dbStart;

    if (intent === 'overview') {
        rawData.system_overview = { ...rawData };
    }

    const data = sanitizeResponsePayload(rawData, currentUser);

    if (data.isForbidden || data.isInvalidDate) {
        const resObj = {
            answer: data.message,
            intent,
            data,
            provider: data.isForbidden ? 'policy:protected' : 'database',
            timings: {
                db_ms: dbDurationMs,
                llm_ms: 0,
                total_ms: Date.now() - startTime,
            },
        };
        if (onMetadata) onMetadata(resObj);
        if (onToken) onToken(data.message);
        if (onDone) onDone(resObj);
        return resObj;
    }

    const isOfflineConfigured = String(env.chatbotProvider || '').toLowerCase() === 'offline';

    async function streamStaticText(text, provider) {
        const resObj = {
            answer: text,
            intent,
            data,
            provider,
            timings: {
                db_ms: dbDurationMs,
                llm_ms: 0,
                total_ms: Date.now() - startTime,
            },
        };
        if (onMetadata) onMetadata(resObj);

        const words = text.match(/\S+\s*/g) || [text];
        for (const word of words) {
            if (abortCheck && abortCheck()) break;
            if (onToken) onToken(word);
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        resObj.timings.total_ms = Date.now() - startTime;
        if (onDone) onDone(resObj);
        return resObj;
    }

    if (isOfflineConfigured) {
        const staticText = fallbackAnswer(intent, data, question);
        return streamStaticText(staticText, 'offline:database');
    }

    const llmStart = Date.now();
    const provider = String(env.chatbotProvider || 'ollama').toLowerCase();

    try {
        let streamFn = null;
        let activeProvider = provider;

        // Chỉ sử dụng Ollama (air-gapped). Bỏ qua provider=gemini/openai nếu cấu hình sai.
        streamFn = streamOllama;
        activeProvider = 'ollama';

        let accumulated = '';
        if (onMetadata) {
            onMetadata({
                intent,
                data,
                provider: activeProvider,
                timings: { db_ms: dbDurationMs, llm_ms: 0, total_ms: 0 },
            });
        }

        const modelUsed = await streamFn(
            question,
            intent,
            data,
            history,
            (token) => {
                accumulated += token;
                if (onToken) onToken(token);
            },
            abortCheck,
            currentUser
        );

        const llmDurationMs = Date.now() - llmStart;
        const resObj = {
            answer: accumulated || fallbackAnswer(intent, data, question),
            intent,
            data,
            provider: modelUsed || activeProvider,
            timings: {
                db_ms: dbDurationMs,
                llm_ms: llmDurationMs,
                total_ms: Date.now() - startTime,
            },
        };
        if (onDone) onDone(resObj);
        return resObj;
    } catch (llmErr) {
        console.warn(`[CHATBOT_STREAM_FALLBACK] LLM streaming failed (${llmErr.message}). Fallback to offline database.`);
        const staticText = fallbackAnswer(intent, data, question);
        return streamStaticText(staticText, 'fallback');
    }
}

async function getOperationalStatus(currentUser = null) {
    const configuredProvider = String(env.chatbotProvider || 'ollama').toLowerCase();
    const isOffline = ['offline', 'database', 'local'].includes(configuredProvider);
    const host = env.ollamaHost || 'http://localhost:11434';
    const preferredModel = env.ollamaModel || 'qwen2.5:3b';

    let isOllamaAlive = false;
    let resolvedModel = preferredModel;

    // Hệ thống chỉ sử dụng Ollama (air-gapped). Các branch gemini/openai bị loại bỏ.
    if (!isOffline) {
        try {
            const res = await axios.get(`${host}/api/tags`, { timeout: 1500 });
            isOllamaAlive = Boolean(res.data?.models);
            if (isOllamaAlive) {
                resolvedModel = await resolveOllamaModel(host, preferredModel);
            }
        } catch {
            isOllamaAlive = false;
        }
    }

    const activeProvider = isOffline
        ? 'offline:database'
        : (isOllamaAlive ? `ollama:${resolvedModel}` : 'offline:database');

    const isReady = isOffline || isOllamaAlive;

    return {
        status: isReady ? 'ready' : 'degraded',
        configured_provider: configuredProvider,
        active_provider: activeProvider,
        active_model: isOffline ? 'Internal DB Engine' : resolvedModel,
        mode: isOffline ? 'offline_database' : (isOllamaAlive ? 'local_llm' : 'database_fallback'),
        is_air_gapped: true,
        message: isOffline
            ? 'Đang vận hành ở chế độ CSDL nội bộ siêu tốc.'
            : (isOllamaAlive
                ? `Mô hình AI nội bộ (${resolvedModel}) đang sẵn sàng phục vụ.`
                : 'Mô hình AI cục bộ chưa khởi động; hệ thống đang tự động phục vụ bằng CSDL nội bộ.'),
    };
}

module.exports = {
    answerQuestion,
    streamAnswerQuestion,
    getOperationalStatus,
    getUserRoleLevel,
    getEmployeeIdFromUser,
    detectIntent,
    parseTimeRange,
    validateDateParts,
    isLocalOrPrivateHost,
};
