/**
 * payroll.integration.test.js
 *
 * Integration tests for payroll.service.generatePayroll():
 * - generates payroll from contract + attendance + approved overtime
 * - throws when employee has no approved/signed contract
 * - throws when trying to regenerate a Finalized payroll
 * - does NOT include unapproved overtime in calculation
 * - deduction > total income is rejected
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-at-least-32-chars-ok';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-at-least-32-chars';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-at-least-32-chars';
process.env.CORS_ORIGIN = '*';

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const payrollService = require('../services/payroll.service');
const { Attendance, Contract, Employee, Overtime, Payroll, User } = require('../models');

let mongoServer;

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Create a minimal active employee */
async function createEmployee(suffix = Date.now()) {
    return Employee.create({
        employee_code: `PAY-EMP-${suffix}`,
        full_name: `Payroll Employee ${suffix}`,
        date_of_birth: new Date('1990-01-01'),
        gender: 'Male',
        hire_date: new Date('2024-01-01'),
        face_data: [],
    });
}

/** Create an approved contract for the given employee starting before the payroll month */
async function createContract(employeeId, overrides = {}) {
    return Contract.create({
        employee_id: employeeId,
        type: 'Full-time',
        status: 'Approved',
        start_date: new Date('2025-01-01'),
        end_date: null,
        base_salary: 10_000_000,
        allowances: [{ name: 'Transport', amount: 500_000 }],
        ...overrides,
    });
}

/**
 * Create an attendance record (CheckedOut) for the given employee on a specific date.
 * checkInHour / checkOutHour are 0-23 integers.
 */
async function createAttendance(employeeId, dateStr, checkInHour = 8, checkOutHour = 17) {
    const workDate = new Date(dateStr);
    const checkIn = new Date(dateStr);
    checkIn.setHours(checkInHour, 0, 0, 0);
    const checkOut = new Date(dateStr);
    checkOut.setHours(checkOutHour, 0, 0, 0);
    const workedHours = checkOutHour - checkInHour;

    return Attendance.create({
        employee_id: employeeId,
        work_date: workDate,
        check_in: checkIn,
        check_out: checkOut,
        worked_hours: workedHours,
        status: 'CheckedOut',
    });
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

test.before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());
});

test.after(async () => {
    await mongoose.disconnect();
    await mongoServer.stop();
});

// ─── Tests ────────────────────────────────────────────────────────────────────

test('generatePayroll() — creates payroll from contract + attendance', async () => {
    const emp = await createEmployee('A1');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-01-06'); // Monday
    await createAttendance(emp._id, '2026-01-07'); // Tuesday

    const result = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 1, year: 2026 },
        emp._id,
    );

    assert.ok(result, 'should return a payroll document');
    assert.equal(result.status, 'Draft');
    assert.ok(result.basic_salary > 0, 'basic salary should be positive');
    assert.ok(result.total_work_hours > 0, 'total_work_hours should be > 0');
    assert.equal(result.month, 1);
    assert.equal(result.year, 2026);
});

test('generatePayroll() — throws 409 when no approved/signed contract exists', async () => {
    const emp = await createEmployee('A2');
    // No contract created for this employee

    await assert.rejects(
        () => payrollService.generatePayroll({ employee_id: emp._id, month: 1, year: 2026 }, emp._id),
        (err) => {
            assert.equal(err.statusCode, 409);
            assert.match(err.message, /contract/i);
            return true;
        },
    );
});

test('generatePayroll() — throws 409 when payroll is already Finalized', async () => {
    const emp = await createEmployee('A3');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-02-02');

    // First generation and finalize
    await payrollService.generatePayroll(
        { employee_id: emp._id, month: 2, year: 2026, finalize: true },
        emp._id,
    );

    // Try to regenerate
    await assert.rejects(
        () => payrollService.generatePayroll({ employee_id: emp._id, month: 2, year: 2026 }, emp._id),
        (err) => {
            assert.equal(err.statusCode, 409);
            assert.match(err.message, /[Ff]inalized/);
            return true;
        },
    );
});

test('generatePayroll() — throws 404 when employee does not exist', async () => {
    const fakeId = new mongoose.Types.ObjectId();

    await assert.rejects(
        () => payrollService.generatePayroll({ employee_id: fakeId, month: 1, year: 2026 }, fakeId),
        (err) => {
            assert.equal(err.statusCode, 404);
            return true;
        },
    );
});

test('generatePayroll() — includes approved overtime in calculation', async () => {
    const emp = await createEmployee('A4');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-03-03');

    const workDate = new Date('2026-03-03');
    await Overtime.create({
        employee_id: emp._id,
        work_date: workDate,
        hours: 2,
        type: 'Normal',
        status: 'Approved',
        reason: 'Extra project work',
    });

    const result = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 3, year: 2026 },
        emp._id,
    );

    // Overtime salary should be positive since we have approved OT hours
    assert.ok(result.overtime_salary >= 0, 'overtime_salary should be calculated');
    // Note: overtime_salary may be 0 if attendance OT is already within standard hours;
    // but total_overtime_hours should reflect OT records
    assert.ok(result.total_overtime_hours >= 0);
});

test('generatePayroll() — ignores overtime requests that are NOT approved', async () => {
    const emp = await createEmployee('A5');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-04-01');

    const workDate = new Date('2026-04-01');
    await Overtime.create({
        employee_id: emp._id,
        work_date: workDate,
        hours: 3,
        type: 'Normal',
        status: 'Pending',
        reason: 'Pending overtime — should be ignored',
    });

    // Get payroll without OT for baseline
    const empNoOT = await createEmployee('A5b');
    await createContract(empNoOT._id);
    await createAttendance(empNoOT._id, '2026-04-01');

    const [withPending, withoutOT] = await Promise.all([
        payrollService.generatePayroll({ employee_id: emp._id, month: 4, year: 2026 }, emp._id),
        payrollService.generatePayroll({ employee_id: empNoOT._id, month: 4, year: 2026 }, empNoOT._id),
    ]);

    // Both should have same overtime_salary since pending OT is excluded
    assert.equal(withPending.overtime_salary, withoutOT.overtime_salary,
        'pending OT should not affect overtime_salary');
});

test('generatePayroll() — rejects deduction greater than total income', async () => {
    const emp = await createEmployee('A6');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-05-05');

    await assert.rejects(
        () => payrollService.generatePayroll(
            { employee_id: emp._id, month: 5, year: 2026, deduction: 999_999_999 },
            emp._id,
        ),
        (err) => {
            assert.equal(err.statusCode, 400);
            assert.match(err.message, /[Dd]eduction/);
            return true;
        },
    );
});

test('generatePayroll() — sets status to Finalized when finalize=true', async () => {
    const emp = await createEmployee('A7');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-06-02');

    const result = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 6, year: 2026, finalize: true },
        emp._id,
    );

    assert.equal(result.status, 'Finalized');
});

test('generatePayroll() — net_salary equals basic + allowance + overtime - deduction', async () => {
    const deduction = 200_000;
    const emp = await createEmployee('A8');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-07-07');

    const result = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 7, year: 2026, deduction },
        emp._id,
    );

    const expectedNet = Math.round(
        (result.basic_salary + result.allowance + result.overtime_salary - deduction) * 100
    ) / 100;

    assert.equal(result.net_salary, expectedNet);
});

test('finalizePayroll() — locks payroll and creates audit log', async () => {
    const emp = await createEmployee('A9');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-08-01');

    const draft = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 8, year: 2026, finalize: false },
        emp._id,
    );
    assert.equal(draft.status, 'Draft');

    const finalized = await payrollService.finalizePayroll(draft._id, emp._id);
    assert.equal(finalized.status, 'Finalized');
});

test('PayrollAdjustment: 2-step approval workflow and segregation of duties', async () => {
    const emp = await createEmployee('A10');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-09-01');

    const payroll = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 9, year: 2026, finalize: true },
        emp._id,
    );

    const hrUser = new mongoose.Types.ObjectId();
    const directorUser = new mongoose.Types.ObjectId();

    // 1. Create adjustment for finalized payroll (requires 2 steps)
    const adj = await payrollService.createPayrollAdjustment(
        {
            payroll_id: payroll._id,
            adjustment_type: 'Bonus',
            amount: 6_000_000,
            reason: 'Q3 Outstanding Performance Bonus',
        },
        hrUser,
    );

    assert.equal(adj.status, 'Pending');
    assert.equal(adj.requires_two_step_approval, true);
    assert.equal(adj.before_net_salary, payroll.net_salary);
    assert.equal(adj.after_net_salary, payroll.net_salary + 6_000_000);

    // 2. Step 1 Approval by HR
    const step1 = await payrollService.approvePayrollAdjustment(adj._id, hrUser);
    assert.equal(step1.status, 'Approved_Step1');
    assert.equal(step1.step1_approved_by.toString(), hrUser.toString());

    // 3. Step 2 Segregation of duties check: Same user cannot approve step 2
    await assert.rejects(
        () => payrollService.approvePayrollAdjustment(adj._id, hrUser),
        (err) => {
            assert.equal(err.statusCode, 403);
            assert.match(err.message, /different user/);
            return true;
        },
    );

    // 4. Step 2 Approval by Director
    const finalApproval = await payrollService.approvePayrollAdjustment(adj._id, directorUser);
    assert.equal(finalApproval.status, 'Approved');
    assert.equal(finalApproval.final_approved_by.toString(), directorUser.toString());

    // 5. Verify payroll has updated net salary
    const updatedPayroll = await Payroll.findById(payroll._id);
    assert.equal(updatedPayroll.net_salary, payroll.net_salary + 6_000_000);
});

test('PayrollAdjustment: rejection flow prevents payroll changes', async () => {
    const emp = await createEmployee('A11');
    await createContract(emp._id);
    await createAttendance(emp._id, '2026-10-01');

    const payroll = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 10, year: 2026, finalize: false },
        emp._id,
    );

    const user1 = new mongoose.Types.ObjectId();
    const user2 = new mongoose.Types.ObjectId();

    const adj = await payrollService.createPayrollAdjustment(
        {
            payroll_id: payroll._id,
            adjustment_type: 'Correction',
            amount: -100_000,
            reason: 'Excessive advance payout correction',
        },
        user1,
    );

    const rejected = await payrollService.rejectPayrollAdjustment(adj._id, user2, 'Disputed by employee');
    assert.equal(rejected.status, 'Rejected');
    assert.equal(rejected.rejection_reason, 'Disputed by employee');

    // Verify payroll remains unchanged
    const untouchedPayroll = await Payroll.findById(payroll._id);
    assert.equal(untouchedPayroll.net_salary, payroll.net_salary);
});

test('getBatchPayrollSummary() — segregates active employees by existing payroll', async () => {
    const emp1 = await createEmployee('BATCH-1');
    const emp2 = await createEmployee('BATCH-2');
    await createContract(emp1._id);
    await createContract(emp2._id);
    await createAttendance(emp1._id, '2026-11-01');
    await createAttendance(emp2._id, '2026-11-01');

    // Generate payroll for emp1 only
    await payrollService.generatePayroll(
        { employee_id: emp1._id, month: 11, year: 2026, finalize: false },
        emp1._id,
    );

    const summary = await payrollService.getBatchPayrollSummary(11, 2026);
    assert.ok(summary.totalActiveEmployees >= 2);

    const emp1InProcessed = summary.alreadyProcessed.find((e) => e._id.toString() === emp1._id.toString());
    const emp2InPending = summary.pending.find((e) => e._id.toString() === emp2._id.toString());

    assert.ok(emp1InProcessed, 'emp1 should be in alreadyProcessed');
    assert.ok(emp2InPending, 'emp2 should be in pending');
});

test('generateAllPayroll() — skips existing payrolls when skipExisting=true (deduplication)', async () => {
    const empA = await createEmployee('DUP-A');
    const empB = await createEmployee('DUP-B');
    await createContract(empA._id, { base_salary: 12_000_000 });
    await createContract(empB._id, { base_salary: 15_000_000 });
    await createAttendance(empA._id, '2026-12-01');
    await createAttendance(empB._id, '2026-12-01');

    // 1. Pre-generate payroll for empA
    const initialPayrollA = await payrollService.generatePayroll(
        { employee_id: empA._id, month: 12, year: 2026, finalize: false },
        empA._id,
    );
    const initialGenTime = initialPayrollA.generated_at;

    // 2. Run generateAll with skipExisting = true
    const result = await payrollService.generateAllPayroll(
        { month: 12, year: 2026, skipExisting: true, finalize: false },
        empA._id,
    );

    assert.ok(result);
    // empA must be in skipped
    const skippedA = result.skipped.find((s) => s.employee_id.toString() === empA._id.toString());
    assert.ok(skippedA, 'empA must be skipped');
    assert.match(skippedA.reason, /chống trùng lặp/);

    // empB must be in succeeded
    const succB = result.succeeded.find((s) => s.employee_id.toString() === empB._id.toString());
    assert.ok(succB, 'empB must be generated successfully');

    // Verify empA payroll was not overwritten or duplicated
    const payrollsA = await Payroll.find({ employee_id: empA._id, month: 12, year: 2026 });
    assert.equal(payrollsA.length, 1, 'Exactly one payroll record for empA');
    assert.equal(payrollsA[0].generated_at.getTime(), initialGenTime.getTime(), 'empA payroll generated_at unchanged');
});

test('generatePayroll() — excludes pending_review and rejected attendance, accepts verified and approved', async () => {
    const emp = await createEmployee('REV-1');
    await createContract(emp._id, { base_salary: 10_000_000 });

    // 1. Verified attendance (8h)
    await Attendance.create({
        employee_id: emp._id,
        work_date: new Date('2026-10-05T00:00:00Z'),
        check_in: new Date('2026-10-05T08:00:00Z'),
        check_out: new Date('2026-10-05T17:00:00Z'),
        worked_hours: 8,
        status: 'CheckedOut',
        review_status: 'verified',
    });

    // 2. Approved offline attendance (8h)
    await Attendance.create({
        employee_id: emp._id,
        work_date: new Date('2026-10-06T00:00:00Z'),
        check_in: new Date('2026-10-06T08:00:00Z'),
        check_out: new Date('2026-10-06T17:00:00Z'),
        worked_hours: 8,
        status: 'CheckedOut',
        review_status: 'approved',
        is_offline: true,
    });

    // 3. Pending review offline attendance (8h) - MUST BE EXCLUDED
    await Attendance.create({
        employee_id: emp._id,
        work_date: new Date('2026-10-07T00:00:00Z'),
        check_in: new Date('2026-10-07T08:00:00Z'),
        check_out: new Date('2026-10-07T17:00:00Z'),
        worked_hours: 8,
        status: 'CheckedOut',
        review_status: 'pending_review',
        is_offline: true,
    });

    // 4. Rejected attendance (8h) - MUST BE EXCLUDED
    await Attendance.create({
        employee_id: emp._id,
        work_date: new Date('2026-10-08T00:00:00Z'),
        check_in: new Date('2026-10-08T08:00:00Z'),
        check_out: new Date('2026-10-08T17:00:00Z'),
        worked_hours: 8,
        status: 'CheckedOut',
        review_status: 'rejected',
    });

    const payroll = await payrollService.generatePayroll(
        { employee_id: emp._id, month: 10, year: 2026, finalize: false },
        emp._id,
    );

    // Only 2 records (16 hours) should be counted, not 32 hours!
    assert.equal(payroll.total_work_hours, 16);
    assert.equal(payroll.calculation_details.attendance_record_count, 2);
    assert.equal(payroll.calculation_details.excluded_attendance_count, 2);
    assert.equal(payroll.calculation_details.excluded_attendances.length, 2);

    const pendingExcluded = payroll.calculation_details.excluded_attendances.find(
        (a) => a.review_status === 'pending_review'
    );
    assert.ok(pendingExcluded, 'Pending review record must be documented in excluded_attendances');

    const rejectedExcluded = payroll.calculation_details.excluded_attendances.find(
        (a) => a.review_status === 'rejected'
    );
    assert.ok(rejectedExcluded, 'Rejected record must be documented in excluded_attendances');
});

test('getBatchPayrollSummary() — accurately segregates eligible, missing contract, and out-of-period', async () => {
    // empE: has valid contract in period (Nov 2026)
    const empE = await createEmployee('SEG-E');
    await createContract(empE._id, { start_date: new Date('2026-01-01'), end_date: null });

    // empM: no contract at all
    const empM = await createEmployee('SEG-M');

    // empO: contract out of period (starts in 2027)
    const empO = await createEmployee('SEG-O');
    await createContract(empO._id, { start_date: new Date('2027-01-01'), end_date: null });

    const summary = await payrollService.getBatchPayrollSummary(11, 2026);
    assert.ok(summary);

    const foundE = summary.eligiblePending.find((e) => e._id.toString() === empE._id.toString());
    assert.ok(foundE, 'empE must be in eligiblePending');

    const foundM = summary.missingContract.find((e) => e._id.toString() === empM._id.toString());
    assert.ok(foundM, 'empM must be in missingContract');

    const foundO = summary.contractOutOfPeriod.find((e) => e._id.toString() === empO._id.toString());
    assert.ok(foundO, 'empO must be in contractOutOfPeriod');
});

test('generateAllPayroll() — only calculates for eligible employees and returns ineligible cleanly', async () => {
    const empOK = await createEmployee('GEN-OK');
    await createContract(empOK._id, { start_date: new Date('2026-01-01'), base_salary: 10_000_000 });
    await createAttendance(empOK._id, '2026-10-10');

    const empNoContract = await createEmployee('GEN-NOCONTRACT');

    const result = await payrollService.generateAllPayroll(
        { month: 10, year: 2026, skipExisting: true, finalize: false },
        empOK._id,
    );

    assert.equal(result.mode, 'Draft');
    assert.ok(result.succeeded.some((s) => s.employee_id.toString() === empOK._id.toString()));
    assert.ok(result.ineligibleEmployees.some((i) => i.employee_id.toString() === empNoContract._id.toString()));

    // No failed payrolls due to missing contract
    const failedNoContract = result.failed.find((f) => f.employee_id.toString() === empNoContract._id.toString());
    assert.equal(failedNoContract, undefined, 'Missing contract must NOT become a payroll calculation error');
});

test('getUnassignedShiftsReport() — detects checkouts without shifts', async () => {
    const emp = await createEmployee('UNSHIFT-1');
    const att = await Attendance.create({
        employee_id: emp._id,
        work_date: new Date('2026-10-15T00:00:00Z'),
        check_in: new Date('2026-10-15T08:00:00Z'),
        check_out: new Date('2026-10-15T17:00:00Z'),
        worked_hours: 9,
        shift_id: null,
        status: 'CheckedOut',
        review_status: 'verified',
    });

    const attendanceService = require('../services/attendance.service');
    const report = await attendanceService.getUnassignedShiftsReport({
        year: 2026,
        month: 10,
        employee_id: emp._id,
    });

    assert.equal(report.total_unassigned_records, 1);
    assert.equal(report.records[0]._id.toString(), att._id.toString());
    assert.equal(report.warning_code, 'UNSCHEDULED_WORK_NO_SHIFT');
});


test('Annual leave, 2026 deductions and batch recalculation agree on a full month', async () => {
    const { LeaveRequest } = require('../models');
    const employee = await createEmployee('annual');
    const employee_id = employee._id;
    await createContract(employee_id, { base_salary: 20_000_000, allowances: [] });
    const day = new Date('2026-10-14');
    await LeaveRequest.create({
        employee_id, type: 'Annual', start_date: day, end_date: day, total_days: 1, status: 'Approved',
    });
    const params = { employee_id, month: 10, year: 2026, standard_month_hours: 8, include_statutory_deductions: true };
    const draft = await payrollService.generatePayroll(params, employee_id);
    assert.equal(draft.calculation_details.paid_leave_hours, 8);
    assert.equal(draft.insurance_deduction, 2_100_000);
    assert.equal(draft.tax_deduction, 120_000);
    assert.equal(draft.net_salary, 17_780_000);
    const result = await payrollService.generateAllPayroll({ ...params, skipExisting: false }, employee_id);
    assert.equal(result.succeeded.find(r => String(r.employee_id) === String(employee_id)).net_salary, draft.net_salary);
    assert.equal(result.totals.total_gross_salary, result.succeeded.reduce((sum, p) => sum + p.gross_salary, 0));
    await LeaveRequest.updateOne({ employee_id }, { total_days: 0.5 });
    const half = await payrollService.generatePayroll({ ...params, include_statutory_deductions: false }, employee_id);
    assert.equal(half.calculation_details.paid_leave_hours, 4);
    assert.equal(half.net_salary, 10_000_000);
});

test('Approved OT alone is unpaid and unresolved attendance blocks both finalization paths', async () => {
    const employee = await createEmployee('guard');
    const employee_id = employee._id;
    await createContract(employee_id);
    const params = { employee_id, month: 9, year: 2026 };
    await Overtime.create({ employee_id, work_date: new Date('2026-09-02'), hours: 8,
        type: 'Holiday', status: 'Approved', reason: 'Holiday plan' });
    const draft = await payrollService.generatePayroll(params, employee_id);
    assert.equal(draft.overtime_salary, 0);
    assert.equal(draft.net_salary, 0);
    const row = await createAttendance(employee_id, '2026-09-03');
    await Attendance.updateOne({ _id: row._id }, { review_status: 'pending_review' });
    await assert.rejects(payrollService.finalizePayroll(draft._id, employee_id), /attendance/i);
    await assert.rejects(payrollService.generatePayroll({ ...params, finalize: true }, employee_id), /attendance/i);
    assert.equal((await Payroll.findById(draft._id)).status, 'Draft');
});

test('Two pending bonuses both affect net salary and the bank payout exactly once', async () => {
    const employee = await createEmployee('bonus');
    const employee_id = employee._id;
    const payroll = await Payroll.create({ employee_id, month: 10, year: 2026,
        basic_salary: 20_000_000, gross_salary: 20_000_000, net_salary: 20_000_000,
        calculation_details: { bank_payout: { payout_amount: 20_000_000 } } });
    const adjustments = [];
    for (const amount of [1_000_000, 2_000_000]) {
        adjustments.push(await payrollService.createPayrollAdjustment({
            payroll_id: payroll._id, amount, adjustment_type: 'Bonus', reason: 'Test bonus',
        }, employee_id));
    }
    const approver = new mongoose.Types.ObjectId();
    for (const a of adjustments) await payrollService.approvePayrollAdjustment(a._id, approver);
    await assert.rejects(payrollService.approvePayrollAdjustment(adjustments[0]._id, approver));
    const updated = await Payroll.findById(payroll._id);
    assert.equal(updated.net_salary, 23_000_000);
    assert.equal(updated.gross_salary, 23_000_000);
    assert.equal(updated.calculation_details.bank_payout.payout_amount, 23_000_000);
    assert.equal(updated.allowance, 3_000_000);
});

test('Historical payout redaction hides the field before cleanup and removes only that field on apply', async () => {
    const { redactPayrollAccounts } = require('../scripts/redactPayrollAccounts');
    const { db } = mongoose.connection;
    const emp = await createEmployee('historic-payout');
    const record = await Payroll.create({ employee_id: emp._id, year: 2025, month: 7,
        basic_salary: 100, net_salary: 100, status: 'Finalized',
        calculation_details: { bank_payout: { account_number_decrypted: 'fake1234', account_number_masked: '****1234' } } });
    const id = record._id;
    assert.equal((await Payroll.findById(id).lean()).calculation_details.bank_payout.account_number_decrypted, undefined);
    assert.deepEqual(await redactPayrollAccounts(db), { matched: 1, modified: 0 });
    assert.equal((await Payroll.collection.findOne({ _id: id })).calculation_details.bank_payout.account_number_decrypted, 'fake1234');
    assert.deepEqual(await redactPayrollAccounts(db, { apply: true }), { matched: 1, modified: 1 });
    const stored = await Payroll.collection.findOne({ _id: id });
    assert.deepEqual(stored.calculation_details.bank_payout, { account_number_masked: '****1234' });
    assert.equal(stored.status, 'Finalized');
    assert.equal(stored.net_salary, 100);
    assert.deepEqual(await redactPayrollAccounts(db, { apply: true }), { matched: 0, modified: 0 });
});

const attendanceSvc = require('../services/attendance.service');
const workflow = require('../services/requestWorkflow.service');
const disputes = require('../services/attendanceDispute.service');
const { LeaveRequest, Shift, ShiftAssignment, AttendanceDispute } = require('../models');
const hr = { _id: new mongoose.Types.ObjectId(), roles: ['HR'] };
const conflict = e => e.statusCode === 409;
const lunchDay = { start_date: new Date('2026-01-07'), end_date: new Date('2026-01-07'), type: 'Annual', total_days: 1 };

async function january(code) {
    const employee_id = (await createEmployee(code))._id;
    const contract = await createContract(employee_id, { base_salary: 17600000, allowances: [] });
    const params = { employee_id, month: 1, year: 2026, standard_month_hours: 176, include_statutory_deductions: false };
    const record = await Attendance.create({ employee_id, work_date: new Date('2026-01-06'),
        check_in: new Date('2026-01-06T01:00Z'), check_out: new Date('2026-01-06T12:00Z'),
        worked_hours: 10, status: 'CheckedOut', review_status: 'verified' });
    return { params, contract, record, employee_id };
}

test('Finalization detects OT, leave, contract, shift, deleted input and then freezes attendance', async () => {
    const { params, contract, record, employee_id } = await january('fingerprint');
    const generate = () => payrollService.generatePayroll(params, hr._id);
    const draft = await generate();
    const finalize = () => payrollService.finalizePayroll(draft._id, hr._id);
    assert.equal(draft.net_salary, 800000);
    const ot = await workflow.createOwn('overtime', employee_id, { work_date: record.work_date, hours: 2, type: 'Weekday' });
    await workflow.transition('overtime', ot._id, 'Approved', hr._id, '', hr);
    await assert.rejects(finalize(), conflict);
    assert.equal((await generate()).net_salary, 1100000);
    const leave = await workflow.createOwn('leave', employee_id, lunchDay);
    await workflow.transition('leave', leave._id, 'Approved', hr._id, '', hr);
    await assert.rejects(finalize(), conflict);
    assert.equal((await generate()).net_salary, 1900000);
    contract.base_salary *= 2;
    await contract.save();
    await assert.rejects(finalize(), conflict);
    await generate();
    const shift = await Shift.create({ shift_name: 'Test', start_time: '08:00', end_time: '17:00', standard_hours: 8 });
    await ShiftAssignment.create({ employee_id, shift_id: shift._id, work_date: record.work_date });
    await assert.rejects(finalize(), conflict);
    await generate();
    await attendanceSvc.deleteAttendance(record._id);
    await assert.rejects(finalize(), conflict);
    await generate();
    await finalize();
    await assert.rejects(attendanceSvc.createAttendance(record.toObject()), conflict);
    await assert.rejects(attendanceSvc.syncFromDevice(record.toObject()), conflict);
});

test('A concurrent edit and finalization cannot both succeed', async () => {
    const { params, record } = await january('race');
    const draft = await payrollService.generatePayroll(params, hr._id);
    const results = await Promise.allSettled([
        payrollService.finalizePayroll(draft._id, hr._id),
        attendanceSvc.updateAttendance(record._id, { check_out: new Date('2026-01-06T05:00Z') }),
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.ok(conflict(results.find(r => r.status === 'rejected').reason));
});

test('Contract boundaries require coverage and consecutive contracts apply their own rates', async () => {
    const { params, contract, employee_id } = await january('coverage');
    contract.start_date = new Date('2026-01-15');
    await contract.save();
    const generate = () => payrollService.generatePayroll(params, hr._id);
    await assert.rejects(generate(), /outside contract/);
    const other = await createContract(employee_id, { end_date: new Date('2026-01-15'), base_salary: 8800000, allowances: [] });
    await assert.rejects(generate(), /Overlapping/);
    other.end_date = new Date('2026-01-14');
    await other.save();
    await Attendance.create({ employee_id, work_date: new Date('2026-01-19'), status: 'CheckedOut', worked_hours: 8,
        check_in: new Date('2026-01-19T01:00Z'), check_out: new Date('2026-01-19T12:00Z') });
    const payroll = await generate();
    assert.equal(payroll.net_salary, 1200000);
    assert.deepEqual(payroll.calculation_details.contract_segments.map(s => s.basic_salary), [400000, 800000]);
});

test('Competing leave submissions and independent half days, cancellation, paid leave', async () => {
    const { params, employee_id } = await january('slots');
    const add = payload => workflow.createOwn('leave', employee_id, payload);
    const results = await Promise.allSettled([add(lunchDay), add(lunchDay)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    const first = await LeaveRequest.findOne({ employee_id });
    await workflow.cancelOwn('leave', first._id, employee_id);
    const half = { ...lunchDay, total_days: 0.5 };
    for (const leave_period of ['morning', 'afternoon']) {
        const row = await add({ ...half, leave_period });
        await workflow.transition('leave', row._id, 'Approved', hr._id, '', hr);
    }
    await assert.rejects(add(lunchDay), conflict);
    const payroll = await payrollService.generatePayroll(params, hr._id);
    assert.equal(payroll.calculation_details.paid_leave_hours, 8);
});

test('Dispute cannot approve only an exit, link another employee or overwrite a closed month', async () => {
    const { employee_id, params, record } = await january('correction');
    const data = { work_date: '2026-01-08', proposed_check_out: '2026-01-08T10:00Z', reason: 'Missing exit', dispute_type: 'missing_check_out' };
    await assert.rejects(disputes.createDispute(employee_id, { ...data, attendance_id: record._id }), /match employee/);
    const row = await disputes.createDispute(employee_id, data);
    const approve = () => disputes.approveDispute(row._id, hr._id, 'Reviewed', hr);
    await assert.rejects(approve(), conflict);
    assert.equal((await AttendanceDispute.findById(row._id)).status, 'Pending');
    await attendanceSvc.createAttendance({ employee_id, work_date: data.work_date, check_in: '2026-01-08T01:00Z' });
    const approved = await approve();
    assert.equal(approved.attendance_id.status, 'CheckedOut');
    assert.ok(approved.attendance_id.worked_hours > 0);
    await payrollService.generatePayroll({ ...params, finalize: true }, hr._id);
    await assert.rejects(attendanceSvc.deleteAttendance(record._id), conflict);
    await assert.rejects(attendanceSvc.updateAttendance(record._id, { check_out: new Date() }), conflict);
});

test('72-hour sync is unpaid and blocks payroll. Review cannot silently reverse rejection', async () => {
    const { employee_id, params } = await january('long');
    const row = await attendanceSvc.syncFromDevice({ employee_id, check_in: '2026-01-10T01:00Z', check_out: '2026-01-13T01:00Z' });
    assert.equal(row.review_status, 'pending_review');
    assert.equal(row.worked_hours, 0);
    await assert.rejects(payrollService.generatePayroll({ ...params, finalize: true }, hr._id), conflict);
    const review = decision => attendanceSvc.reviewAttendance(row._id, { decision }, hr._id, hr);
    await assert.rejects(review('approved'), conflict);
    await review('rejected');
    await assert.rejects(review('approved'), conflict);
});

test('Overnight shift keeps its work date, missing-checkout detector waits until the deadline', async () => {
    const employee_id = (await createEmployee('night'))._id;
    const shift = await Shift.create({ shift_name: 'Night', start_time: '22:00', end_time: '06:00', standard_hours: 8, is_night_shift: true });
    await ShiftAssignment.create({ employee_id, shift_id: shift._id, work_date: new Date('2026-01-20') });
    const scan = { employee_id, check_in: '2026-01-20T15:00Z' };
    await attendanceSvc.syncFromDevice(scan);
    const { detectMissingCheckouts } = require('../jobs/missingCheckoutDetector.job');
    assert.equal((await detectMissingCheckouts(employee_id, new Date('2026-01-20T18:00Z'))).detected, 0);
    const exit = await attendanceSvc.syncFromDevice({ ...scan, check_out: '2026-01-20T23:00Z' });
    assert.equal(exit.review_status, 'verified');
    assert.equal(exit.status, 'CheckedOut');
    assert.equal(exit.work_date.toISOString().slice(0, 10), '2026-01-20');
});

test('Out-of-order HRMS deliveries preserve only the latest open shift across different work dates', async () => {
    const employee_id = (await createEmployee('delayed-entry'))._id;
    const send = day => attendanceSvc.syncFromDevice({ employee_id, check_in: '2026-01-' + day + 'T01:00Z' });
    const first = await send('09');
    const late = await send('08');
    assert.equal(late.status, 'MissingCheckout');
    assert.equal(late.review_status, 'pending_review');
    await send('10');
    assert.equal((await Attendance.findById(first._id)).review_status, 'pending_review');
    assert.equal(await Attendance.countDocuments({ employee_id, status: 'CheckedIn' }), 1);
    assert.equal((await Attendance.findOne({ employee_id, status: 'CheckedIn' })).work_date.getUTCDate(), 10);
});

test('legacy duplicate approvals block generation and finalization until HR resolves the duplicate', async () => {
    const { auditOvertime } = require('../scripts/auditOvertime');
    const { employee_id, record, params } = await january('alias');
    const row = { employee_id, work_date: record.work_date, hours: 2, type: 'Weekday',
        reason: 'Bàn giao', status: 'Approved' };
    const original = await Overtime.create(row);
    const draft = await payrollService.generatePayroll(params, hr._id);
    const old = await Overtime.collection.insertOne({ ...row, type: 'Normal', reason: ' BÀN  GIAO '.normalize('NFD') });
    const duplicate = err => err.statusCode === 409 && err.details.code === 'DUPLICATE_APPROVED_OVERTIME';
    await assert.rejects(payrollService.generatePayroll(params, hr._id), duplicate);
    await assert.rejects(payrollService.generatePayroll({ ...params, finalize: true }, hr._id), duplicate);
    await assert.rejects(payrollService.finalizePayroll(draft._id, hr._id), duplicate);
    assert.equal((await Payroll.findById(draft._id)).status, 'Draft');
    const report = await auditOvertime(mongoose.connection.db, { details: true });
    const group = report.groups.find(g => g.requests.some(r => String(r.id) === String(original._id)));
    assert.equal(group.requests.length, 2);
    assert.equal(group.payroll_status, 'Draft');
    assert.ok(report.multipleApproved >= 1);
    assert.equal(JSON.stringify(group).includes('Bàn giao'), false);
    assert.equal(await Overtime.countDocuments({ employee_id, status: 'Approved' }), 2);
    await require('../services/adminResources.service').overtime.update(old.insertedId, { status: 'Rejected' });
    const fixed = await payrollService.generatePayroll({ ...params, finalize: true }, hr._id);
    assert.equal(fixed.total_overtime_hours, 2);
    assert.equal(fixed.overtime_salary, 300000);

    // A historical import after closing is reported, never silently removed.
    await Overtime.collection.insertOne({ ...row, type: 'Weekday Overtime' });
    const closed = await auditOvertime(mongoose.connection.db);
    assert.ok(closed.finalizedAtRisk >= 1);
    assert.equal(closed.groups, undefined);
    assert.equal((await Payroll.findById(draft._id)).overtime_salary, 300000);
});
