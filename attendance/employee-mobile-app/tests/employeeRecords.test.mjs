import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceSummary, loadPayslips } from '../src/utils/employeeRecords.mjs';

test('no finalized payroll means no payslip, including after a change of account', async () => {
  const getPayroll = async query => {
    assert.equal(query.status, 'Finalized');
    assert.equal(query.employee_id, 'a');
    return { data: { items: [
      { employee_id: 'a', status: 'Draft' },
      { employee_id: 'b', status: 'Finalized' },
    ] } };
  };
  assert.deepEqual(await loadPayslips({ getPayroll }, 'a'), []);
  await assert.rejects(loadPayslips({ getPayroll: async () => ({}) }, 'a'), /Không đọc được/);
});

test('payslip preserves zeros, missing fields, totals and order across years', async () => {
  const previous = { employee_id: 'a', status: 'Finalized', month: 12, year: 2025, net_salary: 100 };
  const current = { ...previous, employee_id: { _id: 'a' }, month: 1, year: 2026,
    total_work_hours: 0, basic_salary: 0, allowance: 0, deduction: 0, net_salary: 0 };
  const rows = await loadPayslips({ getPayroll: async () => [previous, current] }, 'a');
  assert.equal(rows[0].net, 0);
  assert.equal(rows[0].basic, 0);
  assert.equal(rows[0].workHours, 0);
  assert.equal(rows[0].allowance, 0);
  assert.equal(rows[0].deduction, 0);
  assert.equal(rows[0].insurance, null);
  assert.equal(rows[1].net, 100);
});

test('incomplete, rejected and pending scans do not count as confirmed working hours', () => {
  const row = { status: 'CheckedOut', check_in: '08:00', check_out: '17:00', worked_hours: 8, review_status: 'verified' };
  for (const change of [{ check_out: null }, { review_status: 'pending_review' }, { review_status: 'rejected' }]) {
    const summary = attendanceSummary({ ...row, ...change });
    assert.equal(summary.confirmed, false);
    assert.equal(summary.hours, null);
  }
  assert.equal(attendanceSummary(row).hours, 8);
  assert.equal(attendanceSummary({ ...row, worked_hours: 0, review_status: 'approved' }).hours, 0);
});
