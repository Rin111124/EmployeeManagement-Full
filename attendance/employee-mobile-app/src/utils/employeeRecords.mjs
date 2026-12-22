// Display the same values as the finalized payroll. Recalculating deductions on
// the phone can disagree with the rules or adjustments applied for that month.
function amount(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function loadPayslips(api, employeeId) {
  if (!employeeId) return [];
  const response = await api.getPayroll({ employee_id: employeeId, status: 'Finalized', limit: '12' });
  const payload = response?.data ?? response;
  const items = payload?.items ?? payload?.data ?? payload;
  if (!Array.isArray(items)) throw new Error('Không đọc được danh sách phiếu lương.');
  return items
    .filter(row => row?.status === 'Finalized' && String(row.employee_id?._id ?? row.employee_id) === String(employeeId))
    .sort((a, b) => b.year - a.year || b.month - a.month)
    .map(row => ({
      _id: row._id,
      month: row.month,
      year: row.year,
      workHours: amount(row.total_work_hours),
      overtimeHours: amount(row.total_overtime_hours),
      basic: amount(row.basic_salary),
      overtime: amount(row.overtime_salary),
      night: amount(row.night_allowance),
      allowance: amount(row.allowance),
      gross: amount(row.gross_salary),
      insurance: amount(row.insurance_deduction),
      tax: amount(row.tax_deduction),
      deduction: amount(row.deduction),
      net: amount(row.net_salary),
    }));
}

export function attendanceSummary(row) {
  const pending = row.review_status === 'pending_review';
  const rejected = row.review_status === 'rejected';
  const closed = row.status === 'CheckedOut' && !!row.check_in && !!row.check_out;
  const confirmed = closed && ['approved', 'verified'].includes(row.review_status);
  const status = rejected ? 'Đã từ chối'
    : pending ? 'Chờ duyệt'
    : row.status === 'MissingCheckout' ? 'Thiếu giờ ra'
    : !closed ? 'Chưa đủ giờ vào và ra'
    : row.review_status === 'approved' ? 'Đã duyệt'
    : confirmed ? 'Đã xác minh' : 'Chưa xác minh';
  return { confirmed, status, hours: confirmed ? amount(row.worked_hours) : null };
}
