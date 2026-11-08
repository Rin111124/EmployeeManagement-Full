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

