const {
    Attendance,
    Contract,
    Employee,
    Overtime,
    Payroll,
    Setting,
    ShiftAssignment,
} = require('../models');
const { REQUEST_STATUS } = require('../constants/workflow');
const AppError = require('../utils/AppError');
const { monthRange } = require('../utils/date');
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

async function generatePayroll(payload, actorId) {
    const {
        employee_id,
        month,
        year,
        deduction = 0,
        standard_month_hours = DEFAULT_STANDARD_MONTH_HOURS,
        overtime_rate = DEFAULT_OVERTIME_RATE,
        finalize = false,
        engineConfig = {},
    } = payload;

    const employee = await Employee.findById(employee_id).select('+bank_accounts.account_number_ciphertext');
    if (!employee) {
        throw new AppError('Employee not found', 404);
    }

    const { start, end } = monthRange(year, month);
    const existingPayroll = await Payroll.findOne({ employee_id, month, year });
    if (existingPayroll?.status === 'Finalized') {
        throw new AppError('Finalized payroll cannot be regenerated', 409);
    }

    // 1. Strictly prioritize legally binding Signed contract first
    let contract = await Contract.findOne({
        employee_id,
        status: 'Signed',
        $or: [
            { start_date: { $lte: end } },
            { start_date: { $lte: end.toISOString() } },
        ],
        $and: [
            {
                $or: [
                    { end_date: null },
                    { end_date: { $gte: start } },
                    { end_date: { $gte: start.toISOString() } },
                ],
            },
        ],
    }).sort({ start_date: -1 });

    // 2. If no Signed contract exists, fallback to Approved contract
    if (!contract) {
        contract = await Contract.findOne({
            employee_id,
            status: 'Approved',
            $or: [
                { start_date: { $lte: end } },
                { start_date: { $lte: end.toISOString() } },
            ],
            $and: [
                {
                    $or: [
                        { end_date: null },
                        { end_date: { $gte: start } },
                        { end_date: { $gte: start.toISOString() } },
                    ],
                },
            ],
        }).sort({ start_date: -1 });
    }

    if (!contract) {
        throw new AppError('Approved or signed contract not found for payroll period', 409);
    }

    const contractCoverage = getContractCoverage(contract, start, end);
    const contractSnapshot = buildContractSnapshot(contract, contractCoverage);

    const timeConfig = await Setting.findOne({ key: 'time_config' });
    const dynamicConfig = timeConfig && timeConfig.value ? timeConfig.value : {};
    
    const PayrollEngine = require('./payrollEngine');
    // Attendance proves time worked; it does not approve overtime. Payroll may
    // pay overtime only up to the employee's separately approved OT record.
    const engine = new PayrollEngine({
        ...dynamicConfig,
        ...engineConfig,
        useStrictOTApproval: true,
    });

    const [rawAttendanceRecords, overtimeRecords, assignments, holidayDates] = await Promise.all([
        Attendance.find({
            employee_id,
            $or: [
                { work_date: { $gte: start, $lte: end } },
                { work_date: { $gte: start.toISOString(), $lte: end.toISOString() } },
            ],
            status: 'CheckedOut',
        }),
        Overtime.find({
            employee_id,
            $or: [
                { work_date: { $gte: start, $lte: end } },
                { work_date: { $gte: start.toISOString(), $lte: end.toISOString() } },
            ],
            status: REQUEST_STATUS.APPROVED,
        }),
        ShiftAssignment.find({
            employee_id,
            $or: [
                { work_date: { $gte: start, $lte: end } },
                { work_date: { $gte: start.toISOString(), $lte: end.toISOString() } },
            ],
        }).populate('shift_id'),
        holidayService.getHolidayDatesInRange(start, end),
    ]);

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
        const type = ['Weekday', 'Weekend', 'Holiday'].includes(ot.type) ? ot.type : 'Weekday';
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
    const totalOvertimeHours = roundMoney(overtimeRecords.reduce((sum, item) => sum + (item.hours || 0), 0));
    const coveredStandardHours = roundMoney(standard_month_hours * contractCoverage.ratio);
    const contractBasicSalary = roundMoney(contract.base_salary * contractCoverage.ratio);
    const contractAllowance = roundMoney((contract.allowances || []).reduce((sum, item) => sum + (item.amount || 0), 0) * contractCoverage.ratio);
    const hourlyRate = standard_month_hours > 0 ? contract.base_salary / standard_month_hours : 0;
    
    // Generate shifts for Payroll Engine
    let engineShifts = [];
    const attendanceByDate = {};

    attendanceRecords.forEach(att => {
        if (att.check_in && att.check_out) {
            const dateKey = workDateKey(att.work_date);
            attendanceByDate[dateKey] = att;

            const dayOfWeek = new Date(att.work_date).getUTCDay();
            const isHoliday = holidayDates.has(dateKey);
            const restDays = Array.isArray(dynamicConfig.rest_days)
                ? dynamicConfig.rest_days
                : (Number(standard_month_hours) >= 208 ? [0] : [0, 6]);
            const isWeekend = restDays.includes(dayOfWeek);
            engineShifts.push({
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

    // Handle Overtime records:
    // If there is an attendance record for the same day, the OT is likely ALREADY included in the duration.
    // We only add a separate OT shift if there's no attendance record (e.g., manual OT on day off).
    overtimeRecords.forEach(ot => {
        const dateKey = workDateKey(ot.work_date);
        
        if (!attendanceByDate[dateKey]) {
            // Case: No attendance at Kiosk, but approved OT record exists.
            // We treat this as a separate shift.
            // P1 FIX: Dùng 17:00 ICT (UTC+7 = 10:00 UTC) để đảm bảo tính giờ ca nhất quán theo giờ VN
            const workDate = new Date(ot.work_date);
            const otStart = new Date(Date.UTC(
                workDate.getUTCFullYear(),
                workDate.getUTCMonth(),
                workDate.getUTCDate(),
                10, 0, 0, 0
            ));
            const otEnd = new Date(otStart.getTime() + (ot.hours || 0) * 3600000);
            
            let dayType = 'Normal';
            if (holidayDates.has(dateKey)) dayType = 'Holiday';
            else if (ot.type === 'Weekend') dayType = 'Weekend';
            if (ot.type === 'Holiday') dayType = 'Holiday'; // explicit OT type always wins

            engineShifts.push({
                startTime: otStart,
                endTime: otEnd,
                dayType,
                allowedOTMins: (ot.hours || 0) * 60,
                overtimeOnly: true,
            });
        }
    });

    const engineResult = engine.calculate(hourlyRate, engineShifts);

    // Regular salary attendance ratio must not be inflated by overtime, whether
    // that overtime was approved or not. The engine breakdown separates normal
    // hours from OT using the shift rules and approval limit above.
    const regularWorkHours = roundMoney(engineResult.detailedBreakdown
        .filter((bucket) => bucket.category.endsWith('_day_normal') || bucket.category.endsWith('_night_normal'))
        .reduce((sum, bucket) => sum + bucket.hours, 0));
    const payableRegularHours = Math.min(regularWorkHours, coveredStandardHours);
    const attendanceRatio = coveredStandardHours > 0 ? payableRegularHours / coveredStandardHours : 0;
    const basicSalary = roundMoney(contractBasicSalary * attendanceRatio);
    const allowance = roundMoney(contractAllowance * attendanceRatio);

    // Dynamic OT & Night Allowance Calculation based on Engine breakdown
    let overtimeSalary = 0;
    let engineOvertimeHours = 0;
    let nightAllowance = 0;
    engineResult.detailedBreakdown.forEach(b => {
        if (b.category.includes('_ot')) {
            overtimeSalary += b.amount;
            engineOvertimeHours += b.hours;
        } else if (b.category.includes('night_normal') && b.multiplier > 1.0) {
            // Phụ cấp làm việc ban đêm 30% trên giờ làm việc tiêu chuẩn ca đêm (Khoản 2 Điều 98 BLLĐ 2019)
            nightAllowance += Math.round(b.hours * hourlyRate * (b.multiplier - 1.0));
        }
    });
    
    // Safety check: Ensure OT salary doesn't exceed total income if engine breakdown is complex
    overtimeSalary = Math.min(overtimeSalary, engineResult.totalIncome);

    const grossSalary = roundMoney(basicSalary + allowance + overtimeSalary + nightAllowance);
    const totalIncome = grossSalary;

    // Tự động tính các khoản trích nộp bảo hiểm bắt buộc theo luật (BHXH 8%, BHYT 1.5%, BHTN 1%)
    const statutoryInsurance = calculateStatutoryInsurance(contractBasicSalary);

    // Tính thuế Thu nhập cá nhân (TNCN) lũy tiến 7 bậc (Thông tư 111/2013/TT-BTC, NQ 954/2020/UBTVQH14)
    const nonTaxableAllowance = roundMoney(allowance); // Phụ cấp thỏa thuận không đóng BHXH và không chịu thuế
    const pitTax = calculatePersonalIncomeTax(totalIncome, {
        non_taxable_allowance: nonTaxableAllowance,
        insurance_deduction: statutoryInsurance.total_insurance,
        personal_relief: payload.personal_relief,
        dependents_count: payload.dependents_count || 0,
    });

    // Xác định các khoản khấu trừ áp dụng
    let insuranceDeduction = 0;
    let taxDeduction = 0;
    let finalDeduction = 0;

    const useStatutoryDeductions = payload.include_statutory_deductions === true ||
        payload.auto_deductions === true ||
        dynamicConfig.auto_statutory_deductions === true;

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
        const maskedAccount = rawAccount ? String(rawAccount).replace(/\d(?=\d{4})/g, '*') : 'N/A';
        bankPayoutInfo = {
            bank_name: primary.bank_name || 'N/A',
            account_holder_name: primary.account_holder_name || employee.full_name,
            account_number_decrypted: rawAccount,
            account_number_masked: maskedAccount,
            payout_amount: netSalary,
            encryption_algorithm: 'AES-256-GCM',
            status: 'Ready',
        };
    }

    const payroll = await Payroll.findOneAndUpdate(
        { employee_id, month, year },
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
            generated_at: new Date(),
            generated_by: actorId,
            calculation_details: {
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
                covered_standard_hours: coveredStandardHours,
                regular_work_hours: regularWorkHours,
                payable_regular_hours: payableRegularHours,
                attendance_ratio: roundMoney(attendanceRatio),
                contract_basic_salary: contractBasicSalary,
                contract_allowance: contractAllowance,
                contract_allowances_breakdown: (contract.allowances || []).map((a) => ({
                    name: a.name,
                    contract_amount: a.amount,
                    payable_amount: roundMoney((a.amount || 0) * contractCoverage.ratio * attendanceRatio),
                })),
                hourly_rate: roundMoney(hourlyRate),
                engine_breakdown: engineResult.detailedBreakdown,
                night_allowance: nightAllowance,
                gross_salary: grossSalary,
                statutory_insurance: statutoryInsurance,
                pit_tax: pitTax,
                bank_payout: bankPayoutInfo,
            },
        },
        {
            upsert: true,
            returnDocument: 'after',
            runValidators: true,
        },
    ).populate('employee_id generated_by');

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
    const { logAction } = require('./audit.service');
    const { AUDIT_ACTIONS } = require('../constants/auditActions');

    const payroll = await Payroll.findById(payrollId);
    if (!payroll) {
        throw new AppError('Payroll record not found', 404);
    }
    if (payroll.status === 'Finalized') {
        return payroll;
    }
    payroll.status = 'Finalized';
    await payroll.save();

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

    return payroll;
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
    if (isNaN(numAmount) || numAmount === 0) {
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

    adjustment.status = 'Approved';
    adjustment.final_approved_by = actorId;
    adjustment.final_approved_at = new Date();
    adjustment.applied_at = new Date();
    await adjustment.save();

    // Apply adjustment to payroll record
    const payroll = await Payroll.findById(adjustment.payroll_id);
    if (payroll) {
        payroll.net_salary = adjustment.after_net_salary;
        if (adjustment.amount > 0) {
            payroll.allowance = roundMoney((payroll.allowance || 0) + adjustment.amount);
        } else {
            payroll.deduction = roundMoney((payroll.deduction || 0) + Math.abs(adjustment.amount));
        }
        await payroll.save();
    }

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
                const isEligible = summary.eligiblePending.some(
                    (e) => e._id.toString() === existing._id.toString()
                );
                if (isEligible) {
                    targetEmployees.push(existing);
                }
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
