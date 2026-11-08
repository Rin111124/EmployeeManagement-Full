const {
    Employee,
    Payroll,
    Attendance,
    LeaveRequest,
    Overtime,
    Contract,
    Training,
} = require('../models');

function normalizeText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\u0111/g, 'd')
        .replace(/\u0110/g, 'D')
        .toLowerCase();
}

function formatMoney(value) {
    return `${new Intl.NumberFormat('vi-VN').format(Math.round(Number(value || 0)))} VND`;
}

function formatDate(value) {
    return value ? new Date(value).toLocaleDateString('vi-VN') : 'Chưa có';
}

function getUserRoleLevel(user) {
    if (!user) return 'ANONYMOUS';
    const roles = Array.isArray(user.roles) ? user.roles : [user.role].filter(Boolean);
    if (roles.some((r) => ['Admin', 'HR'].includes(r))) return 'ADMIN_HR';
    if (roles.includes('Manager')) return 'MANAGER';
    return 'EMPLOYEE';
}

function getEmployeeIdFromUser(user) {
    if (!user) return null;
    return user.employee_id?._id || user.employee_id || null;
}

/**
 * Phân tích chuỗi số tiền tệ trong tiếng Việt thành số nguyên (VND)
 * Hỗ trợ: "20 triệu", "20 trieu", "20tr", "20 củ", "20cu", "20k", "20.000.000", "20000000"
 */
function parseCurrencyValue(str) {
    if (!str) return null;
    const clean = String(str).trim().toLowerCase();

    // Dạng "20.000.000" hoặc "20000000"
    const rawNumberMatch = clean.match(/^(\d{1,3}(?:\.\d{3})+|\d{6,})$/);
    if (rawNumberMatch) {
        return Number(rawNumberMatch[1].replace(/\./g, ''));
    }

    // Dạng "20 triệu", "20.5 tr", "20 củ"
    const millionMatch = clean.match(/(\d+(?:[\.,]\d+)?)\s*(?:trieu|triệu|tr\b|cu\b|củ)/i);
    if (millionMatch) {
        const val = Number(millionMatch[1].replace(',', '.'));
        return Math.round(val * 1000000);
    }

    // Dạng "500k"
    const kMatch = clean.match(/(\d+(?:[\.,]\d+)?)\s*(?:k\b|nghin|nghìn)/i);
    if (kMatch) {
        const val = Number(kMatch[1].replace(',', '.'));
        return Math.round(val * 1000);
    }

    const simpleMatch = clean.match(/(\d+)/);
    if (simpleMatch) {
        const num = Number(simpleMatch[1]);
        if (num >= 100000) return num;
        // Nếu số nhỏ hơn 500 và không có đơn vị, thường trong ngữ cảnh lương là "triệu" (vd: "hơn 20")
        if (num > 0 && num <= 200) return num * 1000000;
    }

    return null;
}

/**
 * Trích xuất điều kiện lọc từ câu hỏi
 */
function parseFilterCriteria(question) {
    const text = normalizeText(question);

    // 1. Kiểm tra Lọc theo Mức lương / Thu nhập
    // Ví dụ: "nhân viên hơn 20 triệu", "lương trên 15tr", "ai dưới 10 củ", "từ 15 đến 25 triệu"
    const isTimeOrDiscipline = /\d+\s*(?:nam|năm|thang|tháng|ngay|ngày|gio|giờ|tieng|tiếng|lan|lần)\b/i.test(question);
    const hasSalaryKeyword = /(luong|thu nhap|salary|payroll|net|gross)/i.test(text);
    const hasMoneyUnit = /\d+\s*(?:trieu|triệu|tr|cu|củ|dong|vnd|k)\b/i.test(question) || (hasSalaryKeyword && /\d+/.test(question));
    const hasCompareOp = /(hon|tren|duoi|it hon|nhieu hon|lon hon|cao hon|thap hon|tu|den|khoang|>|<|>=|<=)/i.test(text);

    if (!isTimeOrDiscipline && ((hasSalaryKeyword && hasCompareOp) || (hasMoneyUnit && hasCompareOp))) {
        // Kiểm tra khoảng: "từ X đến Y"
        const betweenMatch = question.match(/(?:từ|tu)\s+([0-9\.,]+\s*(?:triệu|trieu|tr|củ|cu|k)?)\s+(?:đến|den|tới|toi)\s+([0-9\.,]+\s*(?:triệu|trieu|tr|củ|cu|k|dong|vnd)?)/i);
        if (betweenMatch) {
            const min = parseCurrencyValue(betweenMatch[1]);
            const max = parseCurrencyValue(betweenMatch[2]);
            if (min !== null && max !== null) {
                return { field: 'salary', operator: 'between', min, max, label: `từ ${formatMoney(min)} đến ${formatMoney(max)}` };
            }
        }

        // Lớn hơn: "hơn 20 triệu", "trên 15tr", "nhiều hơn 10tr"
        const gteMatch = question.match(/(?:hơn|hon|trên|tren|nhiều hơn|nhieu hon|lớn hơn|lon hon|cao hơn|cao hon|>|>=)\s*([0-9\.,]+\s*(?:triệu|trieu|tr|củ|cu|k|dong|vnd)?)/i);
        if (gteMatch) {
            const val = parseCurrencyValue(gteMatch[1]);
            if (val !== null) {
                return { field: 'salary', operator: 'gte', value: val, label: `từ ${formatMoney(val)} trở lên` };
            }
        }

        // Nhỏ hơn: "dưới 10 triệu", "ít hơn 15tr", "thấp hơn 8 củ"
        const lteMatch = question.match(/(?:dưới|duoi|ít hơn|it hon|nhỏ hơn|nho hon|thấp hơn|thap hon|<|<=)\s*([0-9\.,]+\s*(?:triệu|trieu|tr|củ|cu|k|dong|vnd)?)/i);
        if (lteMatch) {
            const val = parseCurrencyValue(lteMatch[1]);
            if (val !== null) {
                return { field: 'salary', operator: 'lte', value: val, label: `dưới ${formatMoney(val)}` };
            }
        }
    }

    // 2. Kiểm tra Lọc theo Thâm niên làm việc
    // Ví dụ: "nhân viên làm việc trên 2 năm", "thâm niên hơn 3 năm", "mới vào dưới 6 tháng"
    if (/(tham nien|lam viec|vao cong ty|cong tac)/i.test(text) && hasCompareOp) {
        const yearMatch = text.match(/(hon|tren|duoi|it hon|nhieu hon)\s*(\d+(?:[\.,]\d+)?)\s*(?:nam|year)/i);
        if (yearMatch) {
            const isGte = /(hon|tren|nhieu hon)/.test(yearMatch[1]);
            const years = Number(yearMatch[2].replace(',', '.'));
            return { field: 'tenure', operator: isGte ? 'gte' : 'lte', years, label: `${isGte ? 'trên' : 'dưới'} ${years} năm` };
        }

        const monthMatch = text.match(/(hon|tren|duoi|it hon|nhieu hon)\s*(\d+)\s*(?:thang|month)/i);
        if (monthMatch) {
            const isGte = /(hon|tren|nhieu hon)/.test(monthMatch[1]);
            const months = Number(monthMatch[2]);
            return { field: 'tenure', operator: isGte ? 'gte' : 'lte', months, label: `${isGte ? 'trên' : 'dưới'} ${months} tháng` };
        }
    }

    // 3. Kiểm tra Lọc theo Kỷ luật & Đi muộn
    // Ví dụ: "nhân viên đi muộn nhiều hơn 3 lần", "ai đi muộn trên 2 lần"
    if (/(di muon|di tre|late)/i.test(text) && /(hon|tren|duoi|nhieu hon|it hon|\blan\b)/i.test(text)) {
        const countMatch = text.match(/(hon|tren|duoi|nhieu hon|it hon|>|<|>=|<=)?\s*(\d+)\s*(?:lan|luot)/i);
        if (countMatch) {
            const isGte = !countMatch[1] || /(hon|tren|nhieu hon|>|>=)/.test(countMatch[1]);
            const count = Number(countMatch[2]);
            return { field: 'late_count', operator: isGte ? 'gte' : 'lte', count, label: `${isGte ? 'từ' : 'dưới'} ${count} lần đi muộn` };
        }
    }

    // 4. Kiểm tra Lọc theo Tăng ca (OT)
    // Ví dụ: "tăng ca hơn 10 giờ", "ai ot trên 15 tiếng"
    if (/(tang ca|overtime|\bot\b)/i.test(text) && /(hon|tren|duoi|nhieu hon|it hon|\bgio\b|\btieng\b)/i.test(text)) {
        const hoursMatch = text.match(/(hon|tren|duoi|nhieu hon|it hon|>|<|>=|<=)?\s*(\d+(?:[\.,]\d+)?)\s*(?:gio|tieng|h)/i);
        if (hoursMatch) {
            const isGte = !hoursMatch[1] || /(hon|tren|nhieu hon|>|>=)/.test(hoursMatch[1]);
            const hours = Number(hoursMatch[2].replace(',', '.'));
            return { field: 'overtime_hours', operator: isGte ? 'gte' : 'lte', hours, label: `${isGte ? 'trên' : 'dưới'} ${hours} giờ OT` };
        }
    }

    // 5. Kiểm tra Hợp đồng sắp hết hạn
    // Ví dụ: "hợp đồng sắp hết hạn trong 30 ngày", "hết hạn hợp đồng dưới 15 ngày"
    if (/(hop dong|contract).*(sap het han|het han|con han)/i.test(text)) {
        const daysMatch = text.match(/(?:trong|duoi|khoang)?\s*(\d+)\s*(?:ngay|day)/i);
        const days = daysMatch ? Number(daysMatch[1]) : 30;
        return { field: 'contract_expiry', days, label: `trong vòng ${days} ngày tới` };
    }

    return null;
}

/**
 * Xử lý truy vấn Lọc nâng cao (Advanced Filter)
 */
async function handleAdvancedFilter(question, currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    const criteria = parseFilterCriteria(question);

    if (!criteria) {
        return {
            isAdvancedFilter: true,
            hasData: false,
            message: 'Dạ anh/chị có thể yêu cầu lọc nhân sự theo các tiêu chí cụ thể như:\n- Lương (vd: "nhân viên lương hơn 20 triệu", "ai dưới 15tr")\n- Thâm niên (vd: "nhân viên làm việc trên 2 năm")\n- Chuyên cần (vd: "ai đi muộn nhiều hơn 3 lần tháng này")\n- Hợp đồng (vd: "hợp đồng sắp hết hạn trong 30 ngày")',
        };
    }

    // 1. BẢO VỆ RBAC CHO LỌC THEO MỨC LƯƠNG
    if (criteria.field === 'salary') {
        if (roleLevel === 'EMPLOYEE' || roleLevel === 'MANAGER') {
            return {
                isForbidden: true,
                message: 'Dạ vì lý do bảo mật dữ liệu tiền lương theo quy định nội bộ và Nghị định 13/2023/NĐ-CP, danh sách tiền lương của nhân sự thuộc thẩm quyền quản trị của Ban Giám đốc và phòng Nhân sự (HR/Admin). Em có thể hỗ trợ anh/chị tra cứu phiếu lương cá nhân của riêng mình nhé! 😊',
            };
        }

        // Vai trò ADMIN / HR: Thực thi lọc lương thực tế
        const match = {};
        if (criteria.operator === 'gte') {
            match.$or = [
                { net_salary: { $gte: criteria.value } },
                { basic_salary: { $gte: criteria.value } },
            ];
        } else if (criteria.operator === 'lte') {
            match.$or = [
                { net_salary: { $lte: criteria.value } },
                { basic_salary: { $lte: criteria.value } },
            ];
        } else if (criteria.operator === 'between') {
            match.$or = [
                { net_salary: { $gte: criteria.min, $lte: criteria.max } },
                { basic_salary: { $gte: criteria.min, $lte: criteria.max } },
            ];
        }

        // Lấy kỳ gần nhất
        const latestSlip = await Payroll.findOne().sort({ year: -1, month: -1 }).lean();
        if (latestSlip) {
            match.month = latestSlip.month;
            match.year = latestSlip.year;
        }

        const payrolls = await Payroll.find(match)
            .populate('employee_id', 'employee_code full_name department position status')
            .sort({ net_salary: -1 })
            .limit(50)
            .lean();

        const validList = payrolls.filter((p) => p.employee_id);

        return {
            isAdvancedFilter: true,
            filterType: 'salary',
            criteria,
            month: latestSlip?.month || new Date().getMonth() + 1,
            year: latestSlip?.year || new Date().getFullYear(),
            count: validList.length,
            results: validList.map((p) => ({
                employee_code: p.employee_id.employee_code,
                full_name: p.employee_id.full_name,
                department: p.employee_id.department || 'Chưa rõ',
                position: p.employee_id.position || 'Nhân viên',
                net_salary: p.net_salary,
                basic_salary: p.basic_salary || p.base_salary,
                status: p.status,
            })),
        };
    }

    // 2. LỌC THEO THÂM NIÊN LÀM VIỆC (TENURE)
    if (criteria.field === 'tenure') {
        const now = new Date();
        let targetDate = new Date();
        if (criteria.years) {
            targetDate.setFullYear(now.getFullYear() - criteria.years);
        } else if (criteria.months) {
            targetDate.setMonth(now.getMonth() - criteria.months);
        }

        const query = { status: 'Active' };
        if (criteria.operator === 'gte') {
            query.hire_date = { $lte: targetDate }; // Vào làm trước ngày targetDate -> Thâm niên cao hơn
        } else {
            query.hire_date = { $gte: targetDate }; // Vào làm sau targetDate -> Thâm niên ít hơn
        }

        // Nếu là Manager: giới hạn phòng ban
        if (roleLevel === 'MANAGER') {
            const empId = getEmployeeIdFromUser(currentUser);
            const myDoc = empId ? await Employee.findById(empId).select('department').lean() : null;
            if (myDoc?.department) query.department = myDoc.department;
        }

        const employees = await Employee.find(query)
            .select('employee_code full_name department position hire_date')
            .sort({ hire_date: criteria.operator === 'gte' ? 1 : -1 })
            .limit(50)
            .lean();

        return {
            isAdvancedFilter: true,
            filterType: 'tenure',
            criteria,
            count: employees.length,
            results: employees.map((e) => {
                const diffMs = now.getTime() - new Date(e.hire_date).getTime();
                const totalMonths = Math.floor(diffMs / (30.44 * 24 * 3600 * 1000));
                const y = Math.floor(totalMonths / 12);
                const m = totalMonths % 12;
                return {
                    employee_code: e.employee_code,
                    full_name: e.full_name,
                    department: e.department || 'Chưa rõ',
                    position: e.position || 'Nhân viên',
                    hire_date: e.hire_date,
                    tenure_text: y > 0 ? `${y} năm ${m} tháng` : `${m} tháng`,
                };
            }),
        };
    }

    // 3. LỌC THEO KỶ LUẬT & ĐI MUỘN
    if (criteria.field === 'late_count') {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

        const match = {
            work_date: { $gte: start, $lte: end },
            late_minutes: { $gt: 0 },
        };

        const aggregated = await Attendance.aggregate([
            { $match: match },
            {
                $group: {
                    _id: '$employee_id',
                    lateCount: { $sum: 1 },
                    totalLateMins: { $sum: '$late_minutes' },
                },
            },
            {
                $match: criteria.operator === 'gte'
                    ? { lateCount: { $gte: criteria.count } }
                    : { lateCount: { $lte: criteria.count } },
            },
            { $sort: { lateCount: -1 } },
            { $limit: 30 },
            {
                $lookup: {
                    from: 'employees',
                    localField: '_id',
                    foreignField: '_id',
                    as: 'employee',
                },
            },
            { $unwind: '$employee' },
        ]);

        return {
            isAdvancedFilter: true,
            filterType: 'late_count',
            criteria,
            month: now.getMonth() + 1,
            year: now.getFullYear(),
            count: aggregated.length,
            results: aggregated.map((item) => ({
                employee_code: item.employee.employee_code,
                full_name: item.employee.full_name,
                department: item.employee.department,
                position: item.employee.position,
                late_count: item.lateCount,
                total_late_minutes: item.totalLateMins,
            })),
        };
    }

    // 4. LỌC HỢP ĐỒNG SẮP HẾT HẠN
    if (criteria.field === 'contract_expiry') {
        const now = new Date();
        const futureDate = new Date();
        futureDate.setDate(futureDate.getDate() + criteria.days);

        const contracts = await Contract.find({
            status: { $in: ['Signed', 'Approved'] },
            end_date: { $gte: now, $lte: futureDate },
        })
            .populate('employee_id', 'employee_code full_name department position')
            .sort({ end_date: 1 })
            .limit(50)
            .lean();

        const validContracts = contracts.filter((c) => c.employee_id);

        return {
            isAdvancedFilter: true,
            filterType: 'contract_expiry',
            criteria,
            count: validContracts.length,
            results: validContracts.map((c) => {
                const diffDays = Math.ceil((new Date(c.end_date).getTime() - now.getTime()) / (24 * 3600 * 1000));
                return {
                    employee_code: c.employee_id.employee_code,
                    full_name: c.employee_id.full_name,
                    department: c.employee_id.department,
                    contract_number: c.contract_number || 'HĐLĐ',
                    contract_type: c.type || c.contract_type || 'Xác định thời hạn',
                    end_date: c.end_date,
                    days_remaining: diffDays,
                };
            }),
        };
    }

    return {
        isAdvancedFilter: true,
        hasData: false,
        message: 'Dạ em chưa tìm thấy dữ liệu phù hợp với điều kiện lọc trên.',
    };
}

/**
 * Tư vấn & Mô phỏng quyền lợi cá nhân (Benefits & Advisory)
 */
async function simulatePersonalBenefit(question, currentUser = null) {
    const employeeId = getEmployeeIdFromUser(currentUser);
    if (!employeeId) {
        return {
            isForbidden: true,
            message: 'Dạ tài khoản của anh/chị chưa được liên kết hồ sơ nhân viên để thực hiện mô phỏng hoặc tư vấn quyền lợi cá nhân.',
        };
    }

    const text = normalizeText(question);

    // 1. MÔ PHỎNG TIỀN LÀM THÊM GIỜ (OT ESTIMATOR)
    // Ví dụ: "Tháng này tôi làm thêm 10 tiếng ngày chủ nhật thì được bao nhiêu tiền?"
    if (/(ot|tang ca|lam them).*(duoc bao nhieu|bao nhieu tien|tinh the nao|them tien)/i.test(text) ||
        /(uoc tinh|tinh|duoc bao nhieu).*(tien|luong).*(ot|tang ca)/i.test(text)) {
        
        // Tìm lương cơ bản
        const payroll = await Payroll.findOne({ employee_id: employeeId }).sort({ year: -1, month: -1 }).lean();
        const baseSalary = payroll?.basic_salary || payroll?.base_salary || 10000000; // fallback mức lương cơ bản sàn

        // Số giờ OT
        const hoursMatch = text.match(/(\d+(?:[\.,]\d+)?)\s*(?:gio|tieng|h)/i);
        const hours = hoursMatch ? Number(hoursMatch[1].replace(',', '.')) : 4;

        // Xác định loại ngày: Chủ nhật (200%), Ngày lễ (300%), Ngày thường (150%)
        let rate = 1.5;
        let dayType = 'Ngày làm việc thường (Hệ số 150%)';
        if (/(chu nhat|thu 7|thu bay|cuoi tuan|weekend)/i.test(text)) {
            rate = 2.0;
            dayType = 'Ngày nghỉ hàng tuần / Cuối tuần (Hệ số 200%)';
        } else if (/(le|tet|nghi le)/i.test(text)) {
            rate = 3.0;
            dayType = 'Ngày nghỉ Lễ, Tết (Hệ số 300%)';
        }

        const standardHoursPerMonth = 208; // 26 ngày * 8 giờ
        const hourlyRate = baseSalary / standardHoursPerMonth;
        const estimatedOtPay = Math.round(hourlyRate * hours * rate);

        return {
            isBenefitSimulation: true,
            simulationType: 'overtime',
            baseSalary,
            hours,
            rate,
            dayType,
            hourlyRate: Math.round(hourlyRate),
            estimatedOtPay,
            reference: 'Mục 3 Quy trình QTNP-2026',
        };
    }

    // 2. TƯ VẤN PHÉP NĂM VÀ NGHỈ PHÉP (LEAVE ADVISORY)
    // Ví dụ: "Tôi còn bao nhiêu ngày phép năm, có đủ nghỉ 3 ngày không?"
    if (/(phep nam|ngay phep|nghi phep).*(con bao nhieu|con may ngay|du khong|du nghi khong)/i.test(text) ||
        /(con bao nhieu|con lai bao nhieu).*(ngay phep|phep nam)/i.test(text)) {

        const currentYear = new Date().getFullYear();
        const startOfYear = new Date(currentYear, 0, 1);
        const endOfYear = new Date(currentYear, 11, 31, 23, 59, 59);

        const approvedLeaves = await LeaveRequest.find({
            employee_id: employeeId,
            type: { $in: ['Annual', 'Nghỉ phép năm'] },
            status: 'Approved',
            start_date: { $gte: startOfYear, $lte: endOfYear },
        }).lean();

        const usedDays = approvedLeaves.reduce((sum, r) => sum + Number(r.total_days || 0), 0);
        const totalAnnualLeave = 12; // Tiêu chuẩn 12 ngày phép năm
        const remainingDays = Math.max(0, totalAnnualLeave - usedDays);

        const requestedDaysMatch = text.match(/(\d+)\s*(?:ngay|day)/i);
        const requestedDays = requestedDaysMatch ? Number(requestedDaysMatch[1]) : 0;
        const isEnough = requestedDays <= remainingDays;

        return {
            isBenefitSimulation: true,
            simulationType: 'leave_balance',
            currentYear,
            totalAnnualLeave,
            usedDays,
            remainingDays,
            requestedDays,
            isEnough,
            reference: 'Mục 1 Quy trình QTNP-2026',
        };
    }

    // 3. GIẢI THÍCH BIẾN ĐỘNG LƯƠNG (SALARY VARIANCE)
    // Ví dụ: "Tại sao lương tháng này khác tháng trước?"
    const slips = await Payroll.find({ employee_id: employeeId })
        .sort({ year: -1, month: -1 })
        .limit(2)
        .lean();

    if (slips.length < 2) {
        return {
            isBenefitSimulation: true,
            simulationType: 'salary_variance_not_enough',
            message: 'Dạ hệ thống cần ít nhất 2 kỳ lương đã chốt để so sánh biến động thu nhập của anh/chị ạ.',
        };
    }

    const currentSlip = slips[0];
    const prevSlip = slips[1];
    const diffNet = currentSlip.net_salary - prevSlip.net_salary;
    const diffWorkHours = (currentSlip.total_work_hours || 0) - (prevSlip.total_work_hours || 0);
    const diffOt = (currentSlip.overtime_salary || 0) - (prevSlip.overtime_salary || 0);
    const diffDeduction = (currentSlip.deduction || 0) - (prevSlip.deduction || 0);

    return {
        isBenefitSimulation: true,
        simulationType: 'salary_variance',
        currentSlip,
        prevSlip,
        diffNet,
        diffWorkHours,
        diffOt,
        diffDeduction,
    };
}

/**
 * Cảnh báo thông minh cho Cán bộ Quản lý và HR (Proactive Alerts)
 */
async function getManagementAlerts(currentUser = null) {
    const roleLevel = getUserRoleLevel(currentUser);
    if (roleLevel === 'EMPLOYEE') {
        return {
            isForbidden: true,
            message: 'Dạ tính năng Cảnh báo quản trị nhân sự và rà soát chuyên cần toàn bộ phận chỉ dành riêng cho Cán bộ Quản lý (Manager) và phòng Nhân sự (Admin/HR) ạ.',
        };
    }

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59);

    // 1. Cảnh báo đi muộn >= 3 lần trong tháng (nguy cơ hạ mức chuyên cần theo Điều 2 Nội quy)
    const lateRisks = await Attendance.aggregate([
        { $match: { work_date: { $gte: startOfMonth, $lte: endOfMonth }, late_minutes: { $gt: 0 } } },
        { $group: { _id: '$employee_id', lateCount: { $sum: 1 }, totalLateMins: { $sum: '$late_minutes' } } },
        { $match: { lateCount: { $gte: 3 } } },
        { $sort: { lateCount: -1 } },
        { $lookup: { from: 'employees', localField: '_id', foreignField: '_id', as: 'emp' } },
        { $unwind: '$emp' },
    ]);

    // 2. Cảnh báo hợp đồng sắp hết hạn trong 30 ngày
    const in30Days = new Date();
    in30Days.setDate(in30Days.getDate() + 30);
    const expiringContracts = await Contract.find({
        status: { $in: ['Signed', 'Approved'] },
        end_date: { $gte: now, $lte: in30Days },
    })
        .populate('employee_id', 'employee_code full_name department')
        .lean();

    // 3. Đơn từ chờ duyệt
    const pendingLeaves = await LeaveRequest.countDocuments({ status: 'Pending' });
    const pendingOvertime = await Overtime.countDocuments({ status: 'Pending' });

    return {
        isManagementAlerts: true,
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        lateRisks: lateRisks.map((item) => ({
            employee_code: item.emp.employee_code,
            full_name: item.emp.full_name,
            department: item.emp.department,
            late_count: item.lateCount,
            total_late_minutes: item.totalLateMins,
        })),
        expiringContracts: expiringContracts.filter((c) => c.employee_id).map((c) => ({
            employee_code: c.employee_id.employee_code,
            full_name: c.employee_id.full_name,
            department: c.employee_id.department,
            contract_number: c.contract_number,
            end_date: c.end_date,
        })),
        pendingLeaves,
        pendingOvertime,
    };
}

/**
 * Lấy phòng ban của Manager
 */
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

/**
 * Bình chọn và vinh danh Top Nhân viên Xuất sắc / Tiêu biểu trong kỳ
 * Đánh giá đa chiều: Chuyên cần, Giờ làm việc, Làm thêm giờ (OT), Khóa học (Training)
 */
async function getOutstandingEmployees(question, currentUser = null, options = {}) {
    const text = normalizeText(question);
    const roleLevel = getUserRoleLevel(currentUser);
    const currentEmpId = getEmployeeIdFromUser(currentUser);

    // Xác định kỳ thời gian
    let range = options.range;
    if (!range) {
        if (/thang truoc|last month/.test(text)) {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
            const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
            range = { start, end, month: start.getMonth() + 1, year: start.getFullYear(), label: `${start.getMonth() + 1}/${start.getFullYear()}` };
        } else {
            const now = new Date();
            const start = new Date(now.getFullYear(), now.getMonth(), 1);
            const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
            range = { start, end, month: start.getMonth() + 1, year: start.getFullYear(), label: `${start.getMonth() + 1}/${start.getFullYear()}` };
        }
    }

    // Xác định phạm vi phòng ban
    let targetDepartment = null;
    if (roleLevel === 'MANAGER') {
        targetDepartment = await getManagerDepartment(currentUser);
        if (!targetDepartment) {
            return {
                isForbidden: true,
                message: 'Dạ tài khoản Quản lý chưa được liên kết với hồ sơ nhân viên để xác định phòng ban phụ trách.',
            };
        }
    } else {
        // ADMIN_HR hoặc EMPLOYEE (hỏi theo phòng ban cụ thể nếu có nhắc đến)
        const deptMatch = text.match(/(?:phong|bo phan|ban|khoi)\s+([a-zA-Z0-9\s_]+)/i);
        if (deptMatch) {
            const rawDept = deptMatch[1].trim();
            if (rawDept.length > 1 && !/nao|gi|nhat|xuat sac/i.test(rawDept)) {
                targetDepartment = rawDept;
            }
        }
    }

    const empQuery = { status: 'Active' };
    if (targetDepartment) {
        empQuery.department = new RegExp(targetDepartment, 'i');
    }

    const activeEmployees = await Employee.find(empQuery)
        .select('employee_code full_name department position hire_date')
        .lean();

    if (activeEmployees.length === 0) {
        return {
            isOutstandingEmployees: true,
            hasData: false,
            range,
            department: targetDepartment || 'toàn công ty',
            message: `Dạ trong kỳ ${range.label}, không tìm thấy dữ liệu nhân sự đang hoạt động tại ${targetDepartment || 'công ty'}.`,
        };
    }

    const empIds = activeEmployees.map((e) => e._id);

    // Truy vấn song song dữ liệu trong kỳ
    const [attendances, overtimes, trainings] = await Promise.all([
        Attendance.find({
            employee_id: { $in: empIds },
            work_date: { $gte: range.start, $lte: range.end },
        }).select('employee_id late_minutes worked_hours status').lean(),
        Overtime.find({
            employee_id: { $in: empIds },
            work_date: { $gte: range.start, $lte: range.end },
            status: 'Approved',
        }).select('employee_id hours').lean(),
        Training.find({
            'sessions.employees.employee_id': { $in: empIds },
        }).select('course_name sessions').lean(),
    ]);

    // Thống kê theo nhân viên
    const statsByEmp = new Map();
    for (const emp of activeEmployees) {
        statsByEmp.set(String(emp._id), {
            employee: emp,
            presentDays: 0,
            totalWorkedHours: 0,
            lateCount: 0,
            totalLateMinutes: 0,
            otHours: 0,
            completedTrainings: 0,
            score: 0,
            accolades: [],
        });
    }

    // 1. Attendance
    for (const att of attendances) {
        const item = statsByEmp.get(String(att.employee_id));
        if (item) {
            item.presentDays += 1;
            item.totalWorkedHours += (att.worked_hours || 0);
            if (att.late_minutes > 0) {
                item.lateCount += 1;
                item.totalLateMinutes += att.late_minutes;
            }
        }
    }

    // 2. Overtime
    for (const ot of overtimes) {
        const item = statsByEmp.get(String(ot.employee_id));
        if (item) {
            item.otHours += (ot.hours || 0);
        }
    }

    // 3. Training
    for (const t of trainings) {
        for (const session of t.sessions || []) {
            for (const enrolled of session.employees || []) {
                const item = statsByEmp.get(String(enrolled.employee_id));
                if (item && (enrolled.status === 'Completed' || enrolled.status === 'Pass' || enrolled.status === 'Hoàn thành')) {
                    item.completedTrainings += 1;
                }
            }
        }
    }

    // Tính điểm và phân loại danh hiệu
    const scoredList = [];
    for (const item of statsByEmp.values()) {
        let score = (item.presentDays * 10) +
            Math.round(item.totalWorkedHours * 1.5) +
            Math.round(item.otHours * 4) +
            (item.completedTrainings * 15) -
            (item.lateCount * 20) -
            Math.round(item.totalLateMinutes * 0.5);

        if (score < 0) score = 0;
        item.score = score;

        const accolades = [];
        if (item.presentDays > 0 && item.lateCount === 0) {
            accolades.push('🥇 Gương mẫu Chuyên cần (100% đúng giờ)');
        }
        if (item.otHours >= 10) {
            accolades.push(`⚡ Cống hiến Năng nổ (${item.otHours}h tăng ca)`);
        }
        if (item.completedTrainings > 0) {
            accolades.push(`🎓 Tinh thần Học tập (${item.completedTrainings} khóa hoàn thành)`);
        }
        if (accolades.length === 0) {
            accolades.push('⭐ Nhân viên Tiêu biểu');
        }
        item.accolades = accolades;
        scoredList.push(item);
    }

    // Sắp xếp điểm giảm dần
    scoredList.sort((a, b) => b.score - a.score);

    // Gắn danh hiệu cao nhất cho Top 1
    if (scoredList.length > 0 && scoredList[0].score > 0) {
        scoredList[0].accolades.unshift('🏆 Ngôi sao Xuất sắc Toàn diện (Star Performer)');
    }

    const topEmployees = scoredList.slice(0, 5);

    // Kiểm tra thành tích cá nhân của người dùng hiện tại (nếu có employee_id)
    let myPerformance = null;
    if (currentEmpId) {
        const myItem = scoredList.find((item) => String(item.employee._id) === String(currentEmpId));
        if (myItem) {
            const myRank = scoredList.findIndex((item) => String(item.employee._id) === String(currentEmpId)) + 1;
            myPerformance = {
                rank: myRank,
                score: myItem.score,
                presentDays: myItem.presentDays,
                workedHours: myItem.totalWorkedHours,
                lateCount: myItem.lateCount,
                otHours: myItem.otHours,
                completedTrainings: myItem.completedTrainings,
                accolades: myItem.accolades,
                isTopRank: myRank <= 5,
            };
        }
    }

    return {
        isOutstandingEmployees: true,
        hasData: true,
        range,
        department: targetDepartment || 'toàn công ty',
        totalEvaluated: scoredList.length,
        myPerformance,
        topEmployees: topEmployees.map((item, idx) => ({
            rank: idx + 1,
            employee_code: item.employee.employee_code,
            full_name: item.employee.full_name,
            department: item.employee.department,
            position: item.employee.position,
            score: item.score,
            presentDays: item.presentDays,
            lateCount: item.lateCount,
            otHours: item.otHours,
            completedTrainings: item.completedTrainings,
            accolades: item.accolades,
        })),
    };
}

/**
 * So sánh tình hình chuyên cần, đi muộn, làm thêm giờ giữa các phòng ban
 */
async function getDepartmentComparison(question, currentUser = null, options = {}) {
    // Xác định kỳ thời gian
    let range = options.range;
    if (!range) {
        const now = new Date();
        const start = new Date(now.getFullYear(), now.getMonth(), 1);
        const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
        range = { start, end, month: start.getMonth() + 1, year: start.getFullYear(), label: `${start.getMonth() + 1}/${start.getFullYear()}` };
    }

    // Lấy tất cả phòng ban và nhân viên
    const employees = await Employee.find({ status: 'Active' })
        .select('department employee_code full_name')
        .lean();

    const depts = [...new Set(employees.map((e) => e.department).filter(Boolean))];
    if (depts.length === 0) {
        return {
            isDepartmentComparison: true,
            hasData: false,
            message: 'Chưa có dữ liệu phòng ban nào trên hệ thống.',
        };
    }

    const empIdToDept = new Map();
    const deptHeadcount = {};
    for (const d of depts) deptHeadcount[d] = 0;
    for (const e of employees) {
        if (e.department) {
            empIdToDept.set(String(e._id), e.department);
            deptHeadcount[e.department] = (deptHeadcount[e.department] || 0) + 1;
        }
    }

    const [attendances, overtimes] = await Promise.all([
        Attendance.find({
            work_date: { $gte: range.start, $lte: range.end },
        }).select('employee_id late_minutes worked_hours status').lean(),
        Overtime.find({
            work_date: { $gte: range.start, $lte: range.end },
            status: 'Approved',
        }).select('employee_id hours').lean(),
    ]);

    const deptStats = {};
    for (const d of depts) {
        deptStats[d] = {
            department: d,
            headcount: deptHeadcount[d] || 0,
            attendanceCount: 0,
            lateCount: 0,
            totalLateMinutes: 0,
            totalWorkedHours: 0,
            otHours: 0,
        };
    }

    for (const att of attendances) {
        const dept = empIdToDept.get(String(att.employee_id));
        if (dept && deptStats[dept]) {
            deptStats[dept].attendanceCount += 1;
            deptStats[dept].totalWorkedHours += (att.worked_hours || 0);
            if (att.late_minutes > 0) {
                deptStats[dept].lateCount += 1;
                deptStats[dept].totalLateMinutes += att.late_minutes;
            }
        }
    }

    for (const ot of overtimes) {
        const dept = empIdToDept.get(String(ot.employee_id));
        if (dept && deptStats[dept]) {
            deptStats[dept].otHours += (ot.hours || 0);
        }
    }

    const comparisonList = Object.values(deptStats).map((item) => {
        const lateRate = item.attendanceCount > 0 ? Math.round((item.lateCount / item.attendanceCount) * 1000) / 10 : 0;
        const punctualityRate = Math.round((100 - lateRate) * 10) / 10;
        const avgWorkedHours = item.headcount > 0 ? Math.round((item.totalWorkedHours / item.headcount) * 10) / 10 : 0;
        return {
            ...item,
            lateRate,
            punctualityRate,
            avgWorkedHours,
        };
    });

    const sortedByLate = [...comparisonList].sort((a, b) => b.lateRate - a.lateRate);
    const sortedByPunctuality = [...comparisonList].sort((a, b) => b.punctualityRate - a.punctualityRate);
    const sortedByOT = [...comparisonList].sort((a, b) => b.otHours - a.otHours);

    return {
        isDepartmentComparison: true,
        hasData: true,
        range,
        highestLateDept: sortedByLate[0] || null,
        bestPunctualityDept: sortedByPunctuality[0] || null,
        highestOTDept: sortedByOT[0] || null,
        departments: sortedByPunctuality,
    };
}

module.exports = {
    parseCurrencyValue,
    parseFilterCriteria,
    handleAdvancedFilter,
    simulatePersonalBenefit,
    getManagementAlerts,
    getOutstandingEmployees,
    getDepartmentComparison,
};
