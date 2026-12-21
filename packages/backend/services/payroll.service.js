const {
    Attendance,
    AttendanceDispute,
    Contract,
    Employee,
    LeaveRequest,
    Overtime,
    Payroll,
    Setting,
    ShiftAssignment,
} = require('../models');
const guard = require('./periodGuard');
const { createHash } = require('node:crypto');
const { REQUEST_STATUS } = require('../constants/workflow');
const AppError = require('../utils/AppError');
const { monthRange } = require('../utils/date');
const { payableOvertimes } = require('../utils/overtime');
const holidayService = require('./holiday.service');
const { calculateStatutoryInsurance, calculatePersonalIncomeTax } = require('./taxAndInsurance.service');
const { decryptJSON, decrypt } = require('../utils/cryptoVault');

const DEFAULT_STANDARD_MONTH_HOURS = 176;
const DEFAULT_OVERTIME_RATE = 1.5;
const PAYROLL_CONTRACT_STATUSES = ['Approved', 'Signed'];

function workDateKey(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

async function ensureAttendanceReady(employee_id, start, end, calculatedAt) {
    const conflicts = [
        { review_status: { $nin: ['approved', 'verified', 'rejected'] } },
        { status: { $ne: 'CheckedOut' }, review_status: { $ne: 'rejected' } },
    ];
    if (await AttendanceDispute.exists({ employee_id, status: 'Pending', work_date: { $gte: start, $lte: end } })) {
        throw new AppError('Resolve pending attendance disputes before finalizing payroll', 409);
    }
    if (calculatedAt) conflicts.push({ updatedAt: { $gt: calculatedAt } });
    if (await Attendance.exists({ employee_id, work_date: { $gte: start, $lte: end }, $or: conflicts })) {
        throw new AppError('Review incomplete or changed attendance and regenerate payroll before finalizing', 409);
    }
}

function annualLeaveHours(leaves, coverage, holidays, shifts, worked, restDays) {
    const credits = new Map();
    for (const leave of leaves) {
        let remaining = leave.total_days;
        const last = Math.min(coverage.effective_end.getTime(), startOfDate(leave.end_date).getTime());
        // Consume the approved duration once across months, including half days.
        for (let time = startOfDate(leave.start_date).getTime(); time <= last && remaining > 0; time += 86400000) {
            const date = new Date(time);
            const key = workDateKey(date);
            const shift = shifts[key];
            if (holidays.has(key) || (!shift && restDays.includes(date.getUTCDay()))) continue;
            const fraction = Math.min(1, remaining);
            remaining -= fraction;
            if (date < coverage.effective_start) continue;
            const standard = shift?.standard_hours || 8;
            const available = Math.max(0, standard - (worked[key]?.worked_hours || 0));
            credits.set(key, Math.min(available, (credits.get(key) || 0) + fraction * standard));
        }
    }
    return roundMoney([...credits.values()].reduce((total, hours) => total + hours, 0));
}

async function loadInputs(employee_id, start, end) {
    const day = { employee_id, work_date: { $gte: start, $lte: end } };
    const range = { employee_id, start_date: { $lte: end }, end_date: { $gte: start } };
    const [employee, contracts, timeConfig, attendance, approvedOvertimes, assignments, holidayDates, leaves] = await Promise.all([
        Employee.findById(employee_id).select('full_name dependents_count bank_accounts.bank_name bank_accounts.is_primary bank_accounts.account_holder_name bank_accounts.account_number +bank_accounts.account_number_ciphertext').lean(),
        Contract.find({ employee_id, status: { $in: PAYROLL_CONTRACT_STATUSES }, start_date: { $lte: end },
            $or: [{ end_date: null }, { end_date: { $gte: start } }] }).sort({ start_date: 1, _id: 1 }).lean(),
        Setting.findOne({ key: 'time_config' }).lean(),
        Attendance.find(day).sort({ _id: 1 }).lean(),
        Overtime.find({ ...day, status: REQUEST_STATUS.APPROVED }).sort({ _id: 1 }).lean(),
        ShiftAssignment.find(day).populate('shift_id').sort({ _id: 1 }).lean(),
        holidayService.getHolidayDatesInRange(start, end),
        LeaveRequest.find({ ...range, status: REQUEST_STATUS.APPROVED }).sort({ _id: 1 }).lean(),
    ]);
    if (!employee) throw new AppError('Employee not found', 404);
    const overtimeRecords = payableOvertimes(approvedOvertimes);
    const dynamicConfig = timeConfig?.value || {};
    // Hash exactly the sorted inputs used by the calculation, including removal
    // of rows and changes to the shift behind an unchanged assignment.
    const fingerprint = createHash('sha256').update(JSON.stringify([
        employee, contracts, dynamicConfig, attendance, overtimeRecords, assignments, [...holidayDates].sort(), leaves,
    ])).digest('hex');
    return { employee, contracts, dynamicConfig, rawAttendanceRecords: attendance.filter(a => a.status === 'CheckedOut'),
        overtimeRecords, assignments, holidayDates, annualLeaves: leaves.filter(l => l.type === 'Annual'), fingerprint };
}

async function generatePayroll(payload, actorId) {
    const keys = [payload.employee_id];
    if (payload.finalize) keys.push(guard.CATALOG);
    return guard.withLocks(keys, () => calculatePayroll(payload, actorId));
}

async function calculatePayroll(payload, actorId) {
    const calculationStarted = new Date();
    const {
        employee_id, month, year, deduction = 0, standard_month_hours = DEFAULT_STANDARD_MONTH_HOURS,
        overtime_rate = DEFAULT_OVERTIME_RATE, finalize = false, engineConfig = {},
    } = payload;
    const { start, end } = monthRange(year, month);
    const existingPayroll = await Payroll.findOne({ employee_id, month, year });
    if (existingPayroll?.status === 'Finalized') throw new AppError('Finalized payroll cannot be regenerated', 409);
    if (existingPayroll?.applied_adjustments?.length) throw new AppError('Payroll with applied adjustments cannot be regenerated', 409);
    const { employee, contracts, dynamicConfig, rawAttendanceRecords, overtimeRecords, assignments,
        holidayDates, annualLeaves, fingerprint } = await loadInputs(employee_id, start, end);
    if (!(standard_month_hours > 0)) throw new AppError('Standard hours must be positive', 400);
    if (!contracts.length) throw new AppError('Approved or signed contract not found for payroll period', 409);
    const segments = contracts.map(row => ({ contract: row, coverage: getContractCoverage(row, start, end), shifts: [] }));
    for (let i = 1; i < segments.length; i++) {
        if (segments[i].coverage.effective_start <= segments[i - 1].coverage.effective_end) {
            throw new AppError('Overlapping contracts require HR review', 409);
        }
    }
    const { contract, coverage: contractCoverage } = segments.at(-1);
    const contractSnapshot = buildContractSnapshot(contract, contractCoverage);
    const PayrollEngine = require('./payrollEngine');
    const engine = new PayrollEngine({ ...dynamicConfig, ...engineConfig, useStrictOTApproval: true });

    // Enforce approval gate: only 'verified' or 'approved' attendance records are payable
    const attendanceRecords = [];
    const excludedAttendanceRecords = [];

    rawAttendanceRecords.forEach((att) => {
        const revStatus = att.review_status;
        if (revStatus === 'verified' || revStatus === 'approved') {
            attendanceRecords.push(att);
        } else {
            let reason = 'Unverified legacy record missing review status';
            if (revStatus === 'pending_review' || revStatus === 'pending') {
                reason = att.is_offline
                    ? 'Offline check-in pending biometric verification / review'
                    : 'Attendance check-out pending review';
            } else if (revStatus === 'rejected') {
                reason = 'Attendance record rejected by review';
            }
            excludedAttendanceRecords.push({
                attendance_id: att._id,
                work_date: att.work_date,
                check_in: att.check_in,
                check_out: att.check_out,
                review_status: revStatus || 'missing_review_status',
                reason,
            });
        }
    });

    const shiftMap = {};
    assignments.forEach(a => {
        const key = workDateKey(a.work_date);
        shiftMap[key] = a.shift_id;
    });

    // Detect unassigned shifts
    const unassignedShiftAttendances = [];
    attendanceRecords.forEach((att) => {
        const key = workDateKey(att.work_date);
        if (!shiftMap[key]) {
            unassignedShiftAttendances.push({
                attendance_id: att._id,
                work_date: att.work_date,
                check_in: att.check_in,
                check_out: att.check_out,
                worked_hours: att.worked_hours,
                warning: 'Unscheduled work without assigned shift',
            });
        }
    });

    const approvedOTByDate = {};
    overtimeRecords.forEach(ot => {
        const key = workDateKey(ot.work_date);
        if (!key) return;
        const type = ot.type;
        const dayType = type === 'Holiday' ? 'Holiday' : type === 'Weekend' ? 'Weekend' : 'Normal';
        const existing = approvedOTByDate[key] || { hours: 0, dayType: 'Normal', priority: 0 };
        const priority = dayType === 'Holiday' ? 2 : dayType === 'Weekend' ? 1 : 0;
        approvedOTByDate[key] = {
            hours: existing.hours + (ot.hours || 0),
            dayType: priority > existing.priority ? dayType : existing.dayType,
            priority: Math.max(priority, existing.priority),
        };
    });

    const totalWorkHours = roundMoney(attendanceRecords.reduce((sum, item) => sum + (item.worked_hours || 0), 0));
    const attendanceByDate = {};
    const restDays = Array.isArray(dynamicConfig.rest_days) ? dynamicConfig.rest_days
        : (Number(standard_month_hours) >= 208 ? [0] : [0, 6]);

    attendanceRecords.forEach(att => {
        const issue = require('./attendance.service').intervalIssue(att, shiftMap[workDateKey(att.work_date)]);
        if (issue && issue !== 'OUTSIDE_ASSIGNED_SHIFT') {
            throw new AppError('Invalid attendance interval. Correct attendance before calculating pay.', 409);
        }
        if (att.check_in && att.check_out) {
            const dateKey = workDateKey(att.work_date);
            attendanceByDate[dateKey] = att;

            const dayOfWeek = new Date(att.work_date).getUTCDay();
            const isHoliday = holidayDates.has(dateKey);
            const isWeekend = restDays.includes(dayOfWeek);
            // A night shift belongs to the business date on which it started.
            const date = startOfDate(att.work_date);
            const segment = segments.find(s => s.coverage.effective_start <= date && date <= s.coverage.effective_end);
            if (!segment) throw new AppError('Attendance outside contract coverage on ' + dateKey + '. Review required.', 409);
            segment.shifts.push({
                startTime: att.check_in,
                endTime: att.check_out,
                dayType: approvedOTByDate[dateKey]?.dayType === 'Holiday'
                    ? 'Holiday'
                    : isHoliday ? 'Holiday'
                    : approvedOTByDate[dateKey]?.dayType === 'Weekend'
                    ? 'Weekend'
                    : isWeekend ? 'Weekend'
                    : 'Normal',
                shiftConfig: shiftMap[dateKey] || null,
                allowedOTMins: (approvedOTByDate[dateKey]?.hours || 0) * 60
            });
        }
    });

    const breakdown = [];
    const contractSegments = [];
    const allowances = [];
    let contractBasicSalary = 0, contractAllowance = 0, coveredStandardHours = 0;
    let basicSalary = 0, allowance = 0, regularWorkHours = 0, paidLeaveHours = 0, payableRegularHours = 0;
    let overtimeSalary = 0, engineOvertimeHours = 0, nightAllowance = 0, normalNightWages = 0;
    // Apply the monthly cap once. A change of rate on a weekend must not
    // remove regular hours merely because weekdays are unevenly distributed.
    const calculated = segments.map(({ contract: row, coverage, shifts }) => {
        const rate = row.base_salary / standard_month_hours;
        const result = engine.calculate(rate, shifts);
        const ordinary = roundMoney(result.detailedBreakdown.filter(b => b.category.endsWith('_normal'))
            .reduce((sum, b) => sum + b.hours, 0));
        const leave = annualLeaveHours(annualLeaves, coverage, holidayDates, shiftMap, attendanceByDate, restDays);
        const proportion = coverage.covered_days / coverage.period_days;
        const hours = standard_month_hours * proportion;
        return { row, coverage, rate, result, ordinary, leave, proportion, hours };
    });
    const scheduledHours = calculated.reduce((total, part) => total + part.hours, 0);
    const recordedHours = calculated.reduce((total, part) => total + part.ordinary + part.leave, 0);
    const factor = recordedHours > scheduledHours ? scheduledHours / recordedHours : 1;
    for (const { row, coverage, rate, result, ordinary, leave, proportion, hours } of calculated) {
        const payable = (ordinary + leave) * factor;
        const fraction = payable / standard_month_hours;
        const base = row.base_salary * fraction;
        const extras = (row.allowances || []).reduce((sum, item) => sum + item.amount, 0);
        contractBasicSalary += row.base_salary * proportion;
        contractAllowance += extras * proportion;
        coveredStandardHours += hours;
        basicSalary += base;
        allowance += extras * fraction;
        regularWorkHours += ordinary;
        paidLeaveHours += leave;
        payableRegularHours += payable;
        contractSegments.push({ ...buildContractSnapshot(row, coverage), regular_hours: ordinary,
            leave_hours: leave, payable_hours: roundMoney(payable), basic_salary: roundMoney(base), hourly_rate: roundMoney(rate) });
        for (const a of row.allowances || []) {
            allowances.push({ name: a.name, contract_amount: a.amount, payable_amount: roundMoney(a.amount * fraction) });
        }
        for (const b of result.detailedBreakdown) {
            breakdown.push(b);
            if (b.category.includes('_ot')) {
                overtimeSalary += b.amount;
                engineOvertimeHours += b.hours;
            } else if (b.category.endsWith('_night_normal')) {
                normalNightWages += b.hours * rate;
                if (b.multiplier > 1) nightAllowance += Math.round(b.hours * rate * (b.multiplier - 1));
            }
        }
    }
    const attendanceRatio = coveredStandardHours ? payableRegularHours / coveredStandardHours : 0;
    contractBasicSalary = roundMoney(contractBasicSalary);
    contractAllowance = roundMoney(contractAllowance);
    basicSalary = roundMoney(basicSalary);
    allowance = roundMoney(allowance);
    const grossSalary = roundMoney(basicSalary + allowance + overtimeSalary + nightAllowance);
    const totalIncome = grossSalary;

    // Tự động tính các khoản trích nộp bảo hiểm bắt buộc theo luật (BHXH 8%, BHYT 1.5%, BHTN 1%)
    const statutoryInsurance = calculateStatutoryInsurance(contractBasicSalary, {
        year, month, region: dynamicConfig.insurance_region ?? 1,
    });
    const exemptWages = overtimeSalary + nightAllowance + Math.min(basicSalary, Math.round(normalNightWages));
    const pitTax = calculatePersonalIncomeTax(totalIncome, {
        year, month, exempt_wages: exemptWages,
        non_taxable_allowance: roundMoney(allowance),
        insurance_deduction: statutoryInsurance.total_insurance,
        personal_relief: payload.personal_relief,
        dependents_count: payload.dependents_count ?? employee.dependents_count ?? 0,
    });

    // Xác định các khoản khấu trừ áp dụng
    let insuranceDeduction = 0;
    let taxDeduction = 0;
    let finalDeduction = 0;

    const useStatutoryDeductions = payload.include_statutory_deductions ??
        payload.auto_deductions ?? dynamicConfig.auto_statutory_deductions ?? false;

    if (useStatutoryDeductions) {
        insuranceDeduction = statutoryInsurance.total_insurance;
        taxDeduction = pitTax.pit_amount;
        finalDeduction = roundMoney(insuranceDeduction + taxDeduction + (Number(payload.deduction) || 0));
    } else {
        // Giữ tương thích ngược với các lệnh gọi truyền trực tiếp deduction thủ công
        finalDeduction = roundMoney(Number(deduction || 0));
        insuranceDeduction = 0;
        taxDeduction = 0;
    }

    // Guard: deduction không được vượt quá tổng thu nhập
    if (finalDeduction > totalIncome) {
        throw new AppError(
            `Deduction (${finalDeduction}) cannot exceed total income (${totalIncome})`,
            400,
        );
    }

    const netSalary = roundMoney(totalIncome - finalDeduction);

    // Xử lý thông tin chi trả ngân hàng với số tài khoản được giải mã AES-GCM an toàn
    let bankPayoutInfo = null;
    if (Array.isArray(employee.bank_accounts) && employee.bank_accounts.length > 0) {
        const primary = employee.bank_accounts.find((a) => a.is_primary) || employee.bank_accounts[0];
        let rawAccount = primary.account_number;
        if (!rawAccount && primary.account_number_ciphertext) {
            try {
                rawAccount = decryptJSON(primary.account_number_ciphertext) || decrypt(primary.account_number_ciphertext);
            } catch (e) {
                rawAccount = null;
            }
        }
        const maskedAccount = rawAccount ? '****' + String(rawAccount).slice(-4) : 'N/A';
        bankPayoutInfo = {
            bank_name: primary.bank_name || 'N/A',
            account_holder_name: primary.account_holder_name || employee.full_name,
            account_number_masked: maskedAccount,
            payout_amount: netSalary,
            encryption_algorithm: 'AES-256-GCM',
            status: rawAccount ? 'Ready' : 'MissingAccount',
        };
    }

    if (finalize) await ensureAttendanceReady(employee_id, start, end, calculationStarted);
    await guard.assertOwned();
    const payroll = await Payroll.findOneAndUpdate(
        { employee_id, month, year, status: 'Draft', 'applied_adjustments.0': { $exists: false },
            ...(existingPayroll && { _id: existingPayroll._id, updatedAt: existingPayroll.updatedAt }) },
        {
            employee_id,
            month,
            year,
            total_work_hours: totalWorkHours,
            total_overtime_hours: engineOvertimeHours,
            basic_salary: basicSalary,
            overtime_salary: overtimeSalary,
            night_allowance: nightAllowance,
            allowance,
            gross_salary: grossSalary,
            insurance_deduction: insuranceDeduction,
            tax_deduction: taxDeduction,
            deduction: finalDeduction,
            net_salary: netSalary,
            status: finalize ? 'Finalized' : 'Draft',
            generated_at: calculationStarted,
            generated_by: actorId,
            calculation_details: {
                input_fingerprint: fingerprint,
                contract_segments: contractSegments,
                contract_id: contract._id,
                contract_status: contract.status,
                contract_type: contract.type,
                contract_snapshot: contractSnapshot,
                standard_month_hours,
                overtime_rate,
                attendance_record_count: attendanceRecords.length,
                excluded_attendance_count: excludedAttendanceRecords.length,
                excluded_attendances: excludedAttendanceRecords,
                unassigned_shift_attendance_count: unassignedShiftAttendances.length,
                unassigned_shift_attendances: unassignedShiftAttendances,
                overtime_record_count: overtimeRecords.length,
                covered_standard_hours: roundMoney(coveredStandardHours),
                include_statutory_deductions: useStatutoryDeductions,
                statutory_period: { year, month, insurance_region: dynamicConfig.insurance_region ?? 1 },
                paid_leave_hours: paidLeaveHours,
                regular_work_hours: regularWorkHours,
                payable_regular_hours: roundMoney(payableRegularHours),
                attendance_ratio: roundMoney(attendanceRatio),
                contract_basic_salary: contractBasicSalary,
                contract_allowance: contractAllowance,
                contract_allowances_breakdown: allowances,
                hourly_rate: segments.length === 1 ? contractSegments[0].hourly_rate : null,
                engine_breakdown: breakdown,
                night_allowance: nightAllowance,
                gross_salary: grossSalary,
                statutory_insurance: statutoryInsurance,
                pit_tax: pitTax,
                bank_payout: bankPayoutInfo,
            },
        },
        {
            upsert: !existingPayroll,
            returnDocument: 'after',
            runValidators: true,
        },
    ).populate('employee_id generated_by').catch(error => {
        if (error.code === 11000) throw new AppError('Payroll changed during generation', 409);
        throw error;
    });
    if (!payroll) throw new AppError('Payroll changed during generation', 409);

    return payroll;
}

function roundMoney(value) {
    return Math.round(Number(value || 0) * 100) / 100;
}

function startOfDate(value) {
    const date = new Date(value);
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
}

function daysInclusive(start, end) {
    const startDate = startOfDate(start);
    const endDate = startOfDate(end);
    return Math.max(0, Math.floor((endDate - startDate) / 86400000) + 1);
}

function getContractCoverage(contract, periodStart, periodEnd) {
    const effectiveStart = new Date(Math.max(startOfDate(contract.start_date).getTime(), startOfDate(periodStart).getTime()));
    const effectiveEnd = contract.end_date
        ? new Date(Math.min(startOfDate(contract.end_date).getTime(), startOfDate(periodEnd).getTime()))
        : startOfDate(periodEnd);
    const periodDays = daysInclusive(periodStart, periodEnd);
    const coveredDays = daysInclusive(effectiveStart, effectiveEnd);
    const ratio = periodDays > 0 ? Math.min(1, Math.max(0, coveredDays / periodDays)) : 0;

    return {
        period_start: periodStart,
        period_end: periodEnd,
        effective_start: effectiveStart,
        effective_end: effectiveEnd,
        period_days: periodDays,
        covered_days: coveredDays,
        ratio: roundMoney(ratio),
    };
}

function buildContractSnapshot(contract, coverage) {
    return {
        id: contract._id,
        type: contract.type,
        status: contract.status,
        start_date: contract.start_date,
        end_date: contract.end_date,
        base_salary: contract.base_salary,
        allowances: (contract.allowances || []).map((item) => ({
            name: item.name,
            amount: item.amount,
        })),
        coverage,
    };
}

async function finalizePayroll(payrollId, actorId, req) {
    const original = await Payroll.findById(payrollId).select('employee_id');
    if (!original) throw new AppError('Payroll record not found', 404);
    return guard.withLocks([original.employee_id, guard.CATALOG], () => finalizeLocked(payrollId, actorId, req));
}

async function finalizeLocked(payrollId, actorId, req) {
    const { logAction } = require('./audit.service');
    const { AUDIT_ACTIONS } = require('../constants/auditActions');

    const payroll = await Payroll.findById(payrollId);
    if (!payroll) {
        throw new AppError('Payroll record not found', 404);
    }
    if (payroll.status === 'Finalized') {
        return payroll;
    }
    const { start, end } = monthRange(payroll.year, payroll.month);
    await ensureAttendanceReady(payroll.employee_id, start, end, payroll.generated_at || payroll.createdAt);
    if (payroll.calculation_details?.excluded_attendances?.some(row => row.review_status !== 'rejected')) {
        throw new AppError('Regenerate payroll after attendance review', 409);
    }
    const current = await loadInputs(payroll.employee_id, start, end);
    if (current.fingerprint !== payroll.calculation_details?.input_fingerprint) {
        throw new AppError('Payroll inputs changed. Regenerate the draft before finalizing.', 409);
    }
    await guard.assertOwned();
    const locked = await Payroll.findOneAndUpdate(
        { _id: payrollId, status: 'Draft', updatedAt: payroll.updatedAt },
        { $set: { status: 'Finalized' } }, { returnDocument: 'after' },
    );
    if (!locked) throw new AppError('Payroll changed during finalization', 409);

    await logAction({
        userId: actorId,
        action: AUDIT_ACTIONS.PAYROLL_FINALIZE,
        target: `Payroll:${payroll._id}`,
        metadata: {
            payroll_id: payroll._id,
            employee_id: payroll.employee_id,
            month: payroll.month,
            year: payroll.year,
            net_salary: payroll.net_salary,
        },
        req,
    });

    return locked;
}

async function createPayrollAdjustment(payload, actorId, req) {
    const { PayrollAdjustment } = require('../models');
    const { logAction } = require('./audit.service');
    const { AUDIT_ACTIONS } = require('../constants/auditActions');

    const {
        payroll_id,
        adjustment_type = 'Correction',
        amount,
        reason,
    } = payload;

    if (!reason || typeof reason !== 'string' || !reason.trim()) {
        throw new AppError('Adjustment reason is required', 400);
    }
    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount === 0) {
        throw new AppError('Adjustment amount must be a non-zero number', 400);
    }

    const payroll = await Payroll.findById(payroll_id);
    if (!payroll) {
        throw new AppError('Payroll record not found', 404);
    }

    const beforeNetSalary = payroll.net_salary;
    const afterNetSalary = roundMoney(beforeNetSalary + numAmount);
    if (afterNetSalary < 0) {
        throw new AppError(`Adjustment would result in negative net salary (${afterNetSalary})`, 400);
    }

    // Require 2-step approval if absolute adjustment >= 5,000,000 VND or if payroll is already Finalized
    const requiresTwoStep = Math.abs(numAmount) >= 5000000 || payroll.status === 'Finalized';

    const adjustment = await PayrollAdjustment.create({
        payroll_id,
        employee_id: payroll.employee_id,
        adjustment_type,
        amount: numAmount,
        reason: reason.trim(),
        status: 'Pending',
        requires_two_step_approval: requiresTwoStep,
        created_by: actorId,
        before_net_salary: beforeNetSalary,
        after_net_salary: afterNetSalary,
    });

    await logAction({
        userId: actorId,
        action: AUDIT_ACTIONS.PAYROLL_ADJUSTMENT_CREATE,
        target: `PayrollAdjustment:${adjustment._id}`,
        metadata: {
            adjustment_id: adjustment._id,
            payroll_id,
            employee_id: payroll.employee_id,
            adjustment_type,
            amount: numAmount,
            reason: reason.trim(),
            requires_two_step_approval: requiresTwoStep,
        },
        req,
    });

    return adjustment;
}

async function applyAdjustment(adjustment) {
    const id = String(adjustment._id);
    for (let attempt = 0; attempt < 5; attempt++) {
        const payroll = await Payroll.findById(adjustment.payroll_id).lean();
        if (!payroll) throw new AppError('Payroll record not found', 404);
        const applied = payroll.applied_adjustments?.find(item => item.id === id);
        if (applied) return applied;

        const before = payroll.net_salary;
        const after = roundMoney(before + adjustment.amount);
        if (after < 0 || (payroll.status === 'Finalized' && !adjustment.step1_approved_by)) {
            adjustment.status = adjustment.step1_approved_by ? 'Approved_Step1' : 'Pending';
            adjustment.final_approved_by = null;
            adjustment.final_approved_at = null;
            await adjustment.save();
            throw new AppError('Review adjustment against current payroll before approval', 409);
        }
        const receipt = { id, before, after, applied_at: new Date() };
        const changes = { net_salary: after };
        if (adjustment.amount > 0) {
            changes.allowance = roundMoney((payroll.allowance || 0) + adjustment.amount);
            changes.gross_salary = roundMoney((payroll.gross_salary || before + payroll.deduction) + adjustment.amount);
            changes['calculation_details.gross_salary'] = changes.gross_salary;
        } else {
            changes.deduction = roundMoney((payroll.deduction || 0) - adjustment.amount);
        }
        if (payroll.calculation_details?.bank_payout) changes['calculation_details.bank_payout.payout_amount'] = after;
        const result = await Payroll.updateOne({
            _id: payroll._id, net_salary: before, status: payroll.status, updatedAt: payroll.updatedAt,
            'applied_adjustments.id': { $ne: id },
        }, { $set: changes, $push: { applied_adjustments: receipt } });
        if (result.modifiedCount) return receipt;
    }
    throw new AppError('Payroll changed concurrently. Retry adjustment.', 409);
}

async function approvePayrollAdjustment(adjustmentId, actorId, req) {
    const { PayrollAdjustment } = require('../models');
    const { logAction } = require('./audit.service');
    const { AUDIT_ACTIONS } = require('../constants/auditActions');

    const adjustment = await PayrollAdjustment.findById(adjustmentId);
    if (!adjustment) {
        throw new AppError('Payroll adjustment not found', 404);
    }

    if (adjustment.status === 'Approved' || adjustment.status === 'Rejected') {
        throw new AppError(`Adjustment is already in final state: ${adjustment.status}`, 400);
    }

    if (adjustment.status === 'Pending' && await Payroll.exists({ _id: adjustment.payroll_id, status: 'Finalized' })) {
        adjustment.requires_two_step_approval = true;
    }
    if (adjustment.requires_two_step_approval && adjustment.status === 'Pending') {
        // Step 1 approval
        adjustment.status = 'Approved_Step1';
        adjustment.step1_approved_by = actorId;
        adjustment.step1_approved_at = new Date();
        await adjustment.save();

        await logAction({
            userId: actorId,
            action: AUDIT_ACTIONS.PAYROLL_ADJUSTMENT_APPROVE_STEP1,
            target: `PayrollAdjustment:${adjustment._id}`,
            metadata: { adjustment_id: adjustment._id, step: 1 },
            req,
        });

        return adjustment;
    }

    // Final approval step
    if (adjustment.requires_two_step_approval) {
        if (adjustment.step1_approved_by && adjustment.step1_approved_by.toString() === actorId.toString()) {
            throw new AppError('Second approval must be performed by a different user (Two-step segregation)', 403);
        }
    }

    // Claim with optimistic concurrency before writing to a second collection.
    // Retrying after an interrupted save reads the receipt on the payroll.
    if (adjustment.status !== 'Applying') {
        adjustment.status = 'Applying';
        adjustment.final_approved_by = actorId;
        adjustment.final_approved_at = new Date();
        await adjustment.save();
    }

    const receipt = await applyAdjustment(adjustment);
    adjustment.before_net_salary = receipt.before;
    adjustment.after_net_salary = receipt.after;
    adjustment.status = 'Approved';
    adjustment.applied_at = receipt.applied_at;
    await adjustment.save();

    await logAction({
        userId: actorId,
        action: AUDIT_ACTIONS.PAYROLL_ADJUSTMENT_APPROVE_FINAL,
        target: `PayrollAdjustment:${adjustment._id}`,
        metadata: {
            adjustment_id: adjustment._id,
            payroll_id: adjustment.payroll_id,
            applied_amount: adjustment.amount,
            new_net_salary: adjustment.after_net_salary,
        },
        req,
    });

    return adjustment;
}

async function rejectPayrollAdjustment(adjustmentId, actorId, reason, req) {
    const { PayrollAdjustment } = require('../models');
    const { logAction } = require('./audit.service');
    const { AUDIT_ACTIONS } = require('../constants/auditActions');

    const adjustment = await PayrollAdjustment.findById(adjustmentId);
    if (!adjustment) {
        throw new AppError('Payroll adjustment not found', 404);
    }

    if (adjustment.status === 'Approved' || adjustment.status === 'Rejected') {
        throw new AppError(`Adjustment is already in final state: ${adjustment.status}`, 400);
    }

    if (adjustment.status === 'Applying') throw new AppError('Adjustment is being applied', 409);
    adjustment.status = 'Rejected';
    adjustment.rejected_by = actorId;
    adjustment.rejection_reason = reason || 'Rejected by approver';
    await adjustment.save();

    await logAction({
        userId: actorId,
        action: AUDIT_ACTIONS.PAYROLL_ADJUSTMENT_REJECT,
        target: `PayrollAdjustment:${adjustment._id}`,
        metadata: {
            adjustment_id: adjustment._id,
            reason: adjustment.rejection_reason,
        },
        req,
    });

    return adjustment;
}

/**
 * Lấy tổng quan trạng thái tính lương toàn công ty cho một kỳ (tháng/năm).
 * Phân biệt rõ:
 *   - alreadyProcessed: đã có bảng lương trong kỳ
 *   - eligiblePending: đủ điều kiện hợp đồng hiệu lực (Signed/Approved trong kỳ) nhưng chưa tính
 *   - missingContract: chưa có hợp đồng hoặc hợp đồng không hiệu lực
 *   - contractOutOfPeriod: có hợp đồng hiệu lực nhưng nằm ngoài kỳ tính lương
 */
async function getBatchPayrollSummary(month, year) {
    const activeEmployees = await Employee.find({ status: 'Active' })
        .select('_id employee_code full_name department position status')
        .sort({ employee_code: 1 })
        .lean();

    const existingPayrolls = await Payroll.find(
        { month, year },
        { employee_id: 1, status: 1, net_salary: 1, basic_salary: 1, overtime_salary: 1, generated_at: 1 }
    ).lean();

    const existingMap = new Map();
    existingPayrolls.forEach((p) => {
        if (p.employee_id) {
            existingMap.set(p.employee_id.toString(), p);
        }
    });

    const alreadyProcessed = [];
    const pendingEmployees = [];

    activeEmployees.forEach((emp) => {
        const empIdStr = emp._id.toString();
        if (existingMap.has(empIdStr)) {
            const p = existingMap.get(empIdStr);
            alreadyProcessed.push({
                _id: emp._id,
                employee_code: emp.employee_code,
                full_name: emp.full_name,
                department: emp.department || '—',
                position: emp.position || '—',
                payroll_id: p._id,
                payroll_status: p.status,
                net_salary: p.net_salary,
                basic_salary: p.basic_salary,
                overtime_salary: p.overtime_salary,
                generated_at: p.generated_at,
            });
        } else {
            pendingEmployees.push(emp);
        }
    });

    // Query all contracts for pending employees to categorize readiness
    const { start, end } = monthRange(year, month);
    const pendingIds = pendingEmployees.map((e) => e._id);
    const allContracts = await Contract.find({
        employee_id: { $in: pendingIds },
    }).sort({ start_date: -1 }).lean();

    const contractsByEmp = new Map();
    allContracts.forEach((c) => {
        const k = c.employee_id.toString();
        if (!contractsByEmp.has(k)) contractsByEmp.set(k, []);
        contractsByEmp.get(k).push(c);
    });

    const eligiblePending = [];
    const missingContract = [];
    const contractOutOfPeriod = [];
    const pending = [];

    pendingEmployees.forEach((emp) => {
        const empContracts = contractsByEmp.get(emp._id.toString()) || [];
        const validContracts = empContracts.filter(
            (c) => c.status === 'Signed' || c.status === 'Approved'
        );

        if (validContracts.length === 0) {
            const reason = empContracts.length === 0
                ? 'Chưa có hợp đồng nào trong hệ thống'
                : `Hợp đồng hiện tại ở trạng thái không hiệu lực (${empContracts.map((c) => c.status).join(', ')})`;
            const item = {
                _id: emp._id,
                employee_code: emp.employee_code,
                full_name: emp.full_name,
                department: emp.department || '—',
                position: emp.position || '—',
                contract_status: empContracts[0]?.status || 'NoContract',
                contract_type: empContracts[0]?.type || null,
                base_salary: 0,
                has_valid_contract: false,
                contract_readiness: 'missing_contract',
                reason,
            };
            missingContract.push(item);
            pending.push(item);
            return;
        }

        // Check if any valid contract overlaps with [start, end]
        // Signed contracts take priority over Approved
        validContracts.sort((a, b) => (b.status === 'Signed' ? 1 : 0) - (a.status === 'Signed' ? 1 : 0));
        const inPeriodContract = validContracts.find((c) => {
            const cStart = new Date(c.start_date);
            const cEnd = c.end_date ? new Date(c.end_date) : null;
            return cStart <= end && (!cEnd || cEnd >= start);
        });

        if (inPeriodContract) {
            const item = {
                _id: emp._id,
                employee_code: emp.employee_code,
                full_name: emp.full_name,
                department: emp.department || '—',
                position: emp.position || '—',
                contract_id: inPeriodContract._id,
                contract_status: inPeriodContract.status,
                contract_type: inPeriodContract.type,
                base_salary: inPeriodContract.base_salary,
                has_valid_contract: true,
                contract_readiness: 'eligible',
            };
            eligiblePending.push(item);
            pending.push(item);
        } else {
            const reason = 'Có hợp đồng hiệu lực nhưng thời hạn nằm ngoài kỳ tính lương';
            const item = {
                _id: emp._id,
                employee_code: emp.employee_code,
                full_name: emp.full_name,
                department: emp.department || '—',
                position: emp.position || '—',
                contract_status: validContracts[0].status,
                contract_type: validContracts[0].type,
                base_salary: validContracts[0].base_salary || 0,
                has_valid_contract: false,
                contract_readiness: 'out_of_period',
                reason,
                contracts: validContracts.map((c) => ({
                    status: c.status,
                    start_date: c.start_date,
                    end_date: c.end_date,
                })),
            };
            contractOutOfPeriod.push(item);
            pending.push(item);
        }
    });

    return {
        month: Number(month),
        year: Number(year),
        totalActiveEmployees: activeEmployees.length,
        alreadyProcessedCount: alreadyProcessed.length,
        eligiblePendingCount: eligiblePending.length,
        missingContractCount: missingContract.length,
        contractOutOfPeriodCount: contractOutOfPeriod.length,
        pendingCount: pending.length,
        alreadyProcessed,
        eligiblePending,
        missingContract,
        contractOutOfPeriod,
        pending,
    };
}

/**
 * Tính lương cho toàn bộ nhân viên trong công ty.
 * Chỉ đưa nhân viên có hợp đồng Approved/Signed hiệu lực vào batch xử lý.
 * Trả danh sách nhân viên thiếu hợp đồng riêng thay vì biến họ thành lỗi tính lương.
 */
async function generateAllPayroll(payload, actorId) {
    const {
        month,
        year,
        skipExisting = true,
        finalize = false, // Mặc định chạy ở trạng thái Draft; HR đối chiếu trước khi chốt
        deduction = 0,
        standard_month_hours = DEFAULT_STANDARD_MONTH_HOURS,
        overtime_rate = DEFAULT_OVERTIME_RATE,
        engineConfig = {},
    } = payload;

    const summary = await getBatchPayrollSummary(month, year);
    const existingMap = new Map();
    summary.alreadyProcessed.forEach((item) => {
        existingMap.set(item._id.toString(), item);
    });

    let targetEmployees = [];
    const skipped = [];
    const ineligibleEmployees = [];

    // Tách riêng nhân viên thiếu hợp đồng hoặc hợp đồng ngoài kỳ
    summary.missingContract.forEach((item) => {
        ineligibleEmployees.push({
            employee_id: item._id,
            employee_code: item.employee_code,
            full_name: item.full_name,
            department: item.department,
            position: item.position,
            category: 'missing_contract',
            reason: item.reason || 'Thiếu hợp đồng hiệu lực (Signed/Approved)',
        });
    });

    summary.contractOutOfPeriod.forEach((item) => {
        ineligibleEmployees.push({
            employee_id: item._id,
            employee_code: item.employee_code,
            full_name: item.full_name,
            department: item.department,
            position: item.position,
            category: 'contract_out_of_period',
            reason: item.reason || 'Hợp đồng hiệu lực nhưng nằm ngoài kỳ tính lương',
        });
    });

    if (skipExisting) {
        // Chỉ xử lý những ai đủ điều kiện hợp đồng và chưa có bảng lương
        targetEmployees = summary.eligiblePending;
        summary.alreadyProcessed.forEach((item) => {
            skipped.push({
                employee_id: item._id,
                employee_code: item.employee_code,
                full_name: item.full_name,
                status: item.payroll_status,
                net_salary: item.net_salary,
                reason: `Đã có bảng lương tháng ${month}/${year} (${item.payroll_status}, Thực lĩnh: ${Number(item.net_salary || 0).toLocaleString('vi-VN')} đ). Bỏ qua để chống trùng lặp.`,
            });
        });
    } else {
        // Nếu không skipExisting, chỉ bỏ qua các bảng lương đã chốt (Finalized) vì Finalized không được ghi đè
        summary.alreadyProcessed.forEach((existing) => {
            if (existing.payroll_status === 'Finalized') {
                skipped.push({
                    employee_id: existing._id,
                    employee_code: existing.employee_code,
                    full_name: existing.full_name,
                    status: existing.payroll_status,
                    reason: `Bảng lương đã chốt (Finalized), không được phép tính lại.`,
                });
            } else {
                targetEmployees.push(existing);
            }
        });
        targetEmployees.push(...summary.eligiblePending);
    }

    const succeeded = [];
    const failed = [];

    // Chạy batch xử lý theo khối (concurrency = 5) để tối ưu hiệu năng
    const BATCH_SIZE = 5;
    for (let i = 0; i < targetEmployees.length; i += BATCH_SIZE) {
        const batch = targetEmployees.slice(i, i + BATCH_SIZE);
        await Promise.all(
            batch.map(async (emp) => {
                try {
                    const payroll = await generatePayroll(
                        {
                            employee_id: emp._id,
                            month,
                            year,
                            deduction,
                            standard_month_hours,
                            overtime_rate,
                            finalize: Boolean(finalize),
                            include_statutory_deductions: payload.include_statutory_deductions,
                            engineConfig,
                        },
                        actorId
                    );
                    succeeded.push({
                        employee_id: emp._id,
                        employee_code: emp.employee_code,
                        full_name: emp.full_name,
                        payroll_id: payroll._id,
                        total_work_hours: payroll.total_work_hours,
                        total_overtime_hours: payroll.total_overtime_hours,
                        basic_salary: payroll.basic_salary,
                        overtime_salary: payroll.overtime_salary,
                        allowance: payroll.allowance,
                        gross_salary: payroll.gross_salary,
                        net_salary: payroll.net_salary,
                        status: payroll.status,
                    });
                } catch (err) {
                    failed.push({
                        employee_id: emp._id,
                        employee_code: emp.employee_code,
                        full_name: emp.full_name,
                        error: err.message,
                    });
                }
            })
        );
    }

    const totals = {
        total_work_hours: roundMoney(succeeded.reduce((s, p) => s + (p.total_work_hours || 0), 0)),
        total_overtime_hours: roundMoney(succeeded.reduce((s, p) => s + (p.total_overtime_hours || 0), 0)),
        total_basic_salary: roundMoney(succeeded.reduce((s, p) => s + (p.basic_salary || 0), 0)),
        total_allowance: roundMoney(succeeded.reduce((s, p) => s + (p.allowance || 0), 0)),
        total_overtime_salary: roundMoney(succeeded.reduce((s, p) => s + (p.overtime_salary || 0), 0)),
        total_gross_salary: roundMoney(succeeded.reduce((s, p) => s + (p.gross_salary || 0), 0)),
        total_net_salary: roundMoney(succeeded.reduce((s, p) => s + (p.net_salary || 0), 0)),
    };

    return {
        month: Number(month),
        year: Number(year),
        mode: finalize ? 'Finalized' : 'Draft',
        totalActiveEmployees: summary.totalActiveEmployees,
        alreadyProcessedCount: summary.alreadyProcessedCount,
        eligibleCount: summary.eligiblePendingCount,
        processedCount: targetEmployees.length,
        succeededCount: succeeded.length,
        failedCount: failed.length,
        skippedCount: skipped.length,
        ineligibleCount: ineligibleEmployees.length,
        totals,
        succeeded,
        failed,
        skipped,
        ineligibleEmployees,
    };
}

module.exports = {
    generatePayroll,
    finalizePayroll,
    createPayrollAdjustment,
    approvePayrollAdjustment,
    rejectPayrollAdjustment,
    getBatchPayrollSummary,
    generateAllPayroll,
};
