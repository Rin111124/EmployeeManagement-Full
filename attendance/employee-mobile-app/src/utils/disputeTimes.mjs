// The HRMS business day is Vietnam time even if a phone is set to another zone.
const dayMs = 86400000;
const offset = 7 * 3600000;

function local(value) {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? new Date(time + offset).toISOString() : '';
}

export function vietnamDay(value) {
  return local(value).slice(0, 10);
}

export function vietnamClock(value) {
  return local(value).slice(11, 16);
}

export function displayDisputeTime(value) {
  if (!value) return '—';
  return vietnamClock(value) + ' · ' + vietnamDay(value).split('-').reverse().join('/');
}

export function disputeTimes({ workDate, checkInTime, checkOutTime, nextDay, original }) {
  const day = workDate.trim();
  const midnight = Date.parse(day + 'T00:00:00Z');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(midnight) ||
      new Date(midnight).toISOString().slice(0, 10) !== day) {
    throw new Error('Nhập ngày làm việc hợp lệ theo dạng YYYY-MM-DD.');
  }
  const linked = original && vietnamDay(original.work_date) === day ? original : null;
  function instant(value, rollover, previous) {
    const clock = value.trim();
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clock)) {
      throw new Error('Nhập đủ giờ vào và giờ ra theo dạng HH:mm, ví dụ 08:05.');
    }
    const date = new Date(midnight + (rollover ? dayMs : 0)).toISOString().slice(0, 10);
    // Keep original seconds and milliseconds when editing just one endpoint.
    if (vietnamDay(previous) === date && vietnamClock(previous) === clock) return previous;
    return new Date(date + 'T' + clock + ':00+07:00').toISOString();
  }
  const start = instant(checkInTime, false, linked?.check_in);
  const end = instant(checkOutTime, nextDay, linked?.check_out);
  const elapsed = Date.parse(end) - Date.parse(start);
  if (elapsed <= 0) throw new Error('Giờ ra phải sau giờ vào. Nếu làm ca đêm, chọn ra vào ngày hôm sau.');
  if (elapsed >= dayMs) throw new Error('Ca kéo dài từ 24 giờ trở lên. Hãy kiểm tra lại ngày và giờ ra.');
  return { attendance_id: linked?._id || null, work_date: day, proposed_check_in: start, proposed_check_out: end };
}
