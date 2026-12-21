import test from 'node:test';
import assert from 'node:assert/strict';
import { disputeTimes, displayDisputeTime, vietnamDay } from '../src/utils/disputeTimes.mjs';

const shift = { workDate: '2032-01-31', checkInTime: '22:00', checkOutTime: '06:10', nextDay: true };

test('An overnight request crosses the month boundary in Vietnam regardless of device time zone', () => {
  const form = disputeTimes(shift);
  assert.equal(form.work_date, '2032-01-31');
  assert.equal(form.proposed_check_in, '2032-01-31T15:00:00.000Z');
  assert.equal(form.proposed_check_out, '2032-01-31T23:10:00.000Z');
  assert.equal(displayDisputeTime(form.proposed_check_out), '06:10 · 01/02/2032');
  assert.equal(vietnamDay('2032-01-31T17:00Z'), '2032-02-01');
});

test('Invalid dates, reversed times, missing hours and accidental extra days require correction', () => {
  for (const change of [{ workDate: '2032-02-30' }, { checkInTime: '24:00' }, { checkOutTime: '' },
    { nextDay: false }, { checkInTime: '01:00' }]) {
    assert.throws(() => disputeTimes({ ...shift, ...change }));
  }
});

test('Keep scan precision and never link an attendance record for another day', () => {
  const original = { _id: 'record', work_date: '2032-01-31T00:00:00Z', check_in: '2032-01-31T15:00:32.201Z' };
  const same = disputeTimes({ ...shift, original });
  assert.equal(same.proposed_check_in, original.check_in);
  assert.equal(same.attendance_id, original._id);
  const other = disputeTimes({ ...shift, original, workDate: '2032-02-01' });
  assert.equal(other.attendance_id, null);
  assert.equal(other.proposed_check_in, '2032-02-01T15:00:00.000Z');
});
