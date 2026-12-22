import type { ShiftAssignment } from '@/features/scheduling/types';
import type { User } from '@/contexts/AuthContext';
import type { AttendanceRecord, Asset, Contract, EmployeeRequest, PayrollRecord } from '@/types/records';
import type { LucideIcon } from 'lucide-react';
import { type ApiError } from '@/lib/apiError';
import LeavePeriod from '../components/LeavePeriod';
import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
    BadgeCheck,
    Briefcase,
    CalendarCheck,
    Clock,
    FileText,
    Laptop,
    Loader2,
    Send,
    UserRound,
    Wallet,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useEmployee } from '../features/employees/hooks/useEmployees';
import { useAttendanceHistory } from '../hooks/useAttendance';
import { usePayrollList } from '../hooks/usePayroll';
import { useEmployeeContracts, useGenerateHtmlContract } from '../hooks/useContracts';
import { useEmployeeAssets } from '../hooks/useAssets';
import { useLeaveRequests, useOvertimeRequests } from '../hooks/useRequests';
import { useShiftAssignments } from '../hooks/useShifts';
import api from '../lib/api';
import toast from '../lib/toast';
import { cn } from '../lib/utils';
import { useTranslation } from 'react-i18next';

function getEmployeeId(user: User | null) {
    return typeof user?.employee_id === 'string' ? user.employee_id : user?.employee_id?._id || '';
}

function formatDate(value?: string | Date | null) {
    if (!value) return '-';
    return new Date(value).toLocaleDateString('vi-VN');
}

function formatDateTime(value?: string | Date | null) {
    if (!value) return '-';
    return new Date(value).toLocaleString('vi-VN', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

function statusClass(status?: string) {
    switch (status) {
        case 'Approved':
        case 'Signed':
        case 'Active':
        case 'CheckedOut':
            return 'bg-emerald-50 text-emerald-700 border-emerald-100';
        case 'Pending':
        case 'CheckedIn':
            return 'bg-amber-50 text-amber-700 border-amber-100';
        case 'Rejected':
        case 'Terminated':
        case 'Cancelled':
            return 'bg-rose-50 text-rose-700 border-rose-100';
        default:
            return 'bg-slate-50 text-slate-600 border-slate-100';
    }
}

function StatCard({ icon: Icon, label, value, tone = 'secondary' }: { icon: LucideIcon; label: string; value: React.ReactNode; tone?: string }) {
    return (
        <div className="rounded-xl border border-outline-variant/30 bg-white p-4 shadow-sm">
            <div className="flex items-center justify-between">
                <div>
                    <p className="text-[10px] font-black uppercase tracking-widest text-outline">{label}</p>
                    <p className="mt-2 text-2xl font-black text-primary-container">{value}</p>
                </div>
                <div className={cn(
                    'flex h-11 w-11 items-center justify-center rounded-xl',
                    tone === 'green' && 'bg-emerald-50 text-emerald-600',
                    tone === 'amber' && 'bg-amber-50 text-amber-600',
                    tone === 'rose' && 'bg-rose-50 text-rose-600',
                    tone === 'secondary' && 'bg-secondary/10 text-secondary',
                )}>
                    <Icon size={21} />
                </div>
            </div>
        </div>
    );
}

function Section({ title, icon: Icon, children, action }: { title: string; icon: LucideIcon; children: React.ReactNode; action?: React.ReactNode }) {
    return (
        <section className="rounded-xl border border-outline-variant/30 bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-outline-variant/10 px-5 py-4">
                <div className="flex items-center gap-2">
                    <Icon size={18} className="text-secondary" />
                    <h2 className="text-sm font-black text-primary-container">{title}</h2>
                </div>
                {action}
            </div>
            <div className="p-5">{children}</div>
        </section>
    );
}

export default function MyPortal() {
    const { user } = useAuth();
    const { t, i18n } = useTranslation();
    const isVi = i18n.language === 'vi';
    const queryClient = useQueryClient();
    const employeeId = getEmployeeId(user);
    const today = new Date();
    const monthStart = new Date(today.getFullYear(), today.getMonth(), 1).toISOString().slice(0, 10);
    const monthEnd = new Date(today.getFullYear(), today.getMonth() + 1, 0).toISOString().slice(0, 10);

    const { data: employeeResponse, isLoading: loadingEmployee } = useEmployee(employeeId);
    const employee = employeeResponse?.data || employeeResponse || user?.employee_id || null;
    const { data: attendanceRes } = useAttendanceHistory({ employee_id: employeeId, from: monthStart, to: monthEnd, limit: 100 });
    const attendance: AttendanceRecord[] = Array.isArray(attendanceRes) ? attendanceRes : (attendanceRes?.items || []);

    const { data: payrollRes } = usePayrollList({ employee_id: employeeId, limit: 12 });
    const payroll: PayrollRecord[] = Array.isArray(payrollRes) ? payrollRes : (payrollRes?.items || []);

    const { data: contractsRes } = useEmployeeContracts(employeeId);
    const { generateUrl } = useGenerateHtmlContract();

    const { data: assetsRes } = useEmployeeAssets(employeeId);
    const assets: Asset[] = assetsRes ?? [];

    const { data: leaveRequestsRes } = useLeaveRequests({ employee_id: employeeId, limit: 20 });
    const leaveRequests: EmployeeRequest[] = Array.isArray(leaveRequestsRes) ? leaveRequestsRes : (leaveRequestsRes?.items || []);

    const { data: overtimeRequestsRes } = useOvertimeRequests({ employee_id: employeeId, limit: 20 });
    const overtimeRequests: EmployeeRequest[] = Array.isArray(overtimeRequestsRes) ? overtimeRequestsRes : (overtimeRequestsRes?.items || []);

    const { data: assignmentsRes } = useShiftAssignments({ employee_id: employeeId, from: monthStart, to: monthEnd, limit: 100 });
    const assignments: ShiftAssignment[] = assignmentsRes ?? [];

    const [leaveForm, setLeaveForm] = useState({
        type: 'Annual',
        start_date: new Date().toISOString().slice(0, 10),
        end_date: new Date().toISOString().slice(0, 10),
        total_days: 1, leave_period: 'morning',
        reason: '',
    });
    const [otForm, setOtForm] = useState({
        work_date: new Date().toISOString().slice(0, 10),
        hours: 1,
        type: 'Weekday',
        reason: '',
    });

    const activeContract = useMemo(() => {
        const contracts: Contract[] = contractsRes ?? [];
        return [...contracts].sort((a, b) => new Date(b.start_date).getTime() - new Date(a.start_date).getTime())[0];
    }, [contractsRes]);
    const latestPayroll = payroll[0];
    const pendingRequests = leaveRequests.filter((item) => item.status === 'Pending').length
        + overtimeRequests.filter((item) => item.status === 'Pending').length;
    const totalLate = attendance.reduce((sum: number, item) => sum + Number(item.late_minutes || 0), 0);

    const createLeave = useMutation({
        mutationFn: (payload: object) => api.apiPost('/leave-requests/mine', payload),
        onSuccess: () => {
            toast(isVi ? 'Đã gửi đơn xin nghỉ phép thành công' : 'Submitted leave request successfully');
            queryClient.invalidateQueries({ queryKey: ['leave-requests'] });
            setLeaveForm((prev) => ({ ...prev, reason: '' }));
        },
        onError: (err: ApiError) => toast(err?.message || (isVi ? 'Không thể gửi đơn nghỉ phép' : 'Failed to submit leave request')),
    });

    const createOvertime = useMutation({
        mutationFn: (payload: object) => api.apiPost('/overtime/mine', payload),
        onSuccess: () => {
            toast(isVi ? 'Đã gửi yêu cầu làm thêm giờ thành công' : 'Submitted overtime request successfully');
            queryClient.invalidateQueries({ queryKey: ['overtime'] });
            setOtForm((prev) => ({ ...prev, reason: '' }));
        },
        onError: (err: ApiError) => toast(err?.message || (isVi ? 'Không thể gửi yêu cầu OT' : 'Failed to submit overtime request')),
    });

    if (!employeeId) {
        return (
            <div className="rounded-xl border border-amber-100 bg-amber-50 p-6 text-sm font-bold text-amber-700">
                {t('myPortal:no_employee_link')}
            </div>
        );
    }

    return (
        <div className="space-y-6 animate-in slide-in-from-top-4 duration-500">
            <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
                <div>
                    <p className="text-[10px] font-black uppercase tracking-[0.25em] text-secondary">{t('myPortal:eyebrow')}</p>
                    <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-primary-container">{t('common:my_portal')}</h1>
                    <p className="text-sm font-medium text-outline">{t('myPortal:description')}</p>
                </div>
                <div className="rounded-xl border border-outline-variant/30 bg-white px-4 py-3 text-right shadow-sm">
                    <p className="text-[10px] font-black uppercase tracking-widest text-outline">{t('common:employee')}</p>
                    <p className="text-sm font-black text-primary-container">{employee?.full_name || user?.username}</p>
                </div>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
                <StatCard icon={CalendarCheck} label={isVi ? 'Ngày công tháng này' : 'Workdays This Month'} value={attendance.length} tone="green" />
                <StatCard icon={Clock} label={isVi ? 'Phút đi muộn' : 'Lateness Minutes'} value={totalLate} tone={totalLate > 0 ? 'amber' : 'green'} />
                <StatCard icon={Wallet} label={isVi ? 'Phiếu lương gần nhất' : 'Latest Payslip'} value={latestPayroll ? `${latestPayroll.month}/${latestPayroll.year}` : '-'} />
                <StatCard icon={Send} label={isVi ? 'Yêu cầu đang chờ' : 'Pending Requests'} value={pendingRequests} tone={pendingRequests > 0 ? 'amber' : 'secondary'} />
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
                <Section title={isVi ? 'Hồ sơ cá nhân' : 'Personal Profile'} icon={UserRound}>
                    {loadingEmployee ? (
                        <Loader2 className="animate-spin text-secondary" size={20} />
                    ) : (
                        <div className="space-y-4">
                            <div className="flex items-center gap-4">
                                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-container text-lg font-black text-white">
                                    {(employee?.full_name || user?.username || 'NV').slice(0, 2).toUpperCase()}
                                </div>
                                <div>
                                    <p className="text-lg font-black text-primary-container">{employee?.full_name || '-'}</p>
                                    <p className="text-xs font-bold text-outline">{employee?.employee_code || '-'}</p>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3 text-xs">
                                <Info label={isVi ? 'Phòng ban' : 'Department'} value={employee?.department} />
                                <Info label={isVi ? 'Chức vụ' : 'Position'} value={employee?.position} />
                                <Info label="Email" value={employee?.contact?.email || employee?.email} />
                                <Info label={isVi ? 'Điện thoại' : 'Phone'} value={employee?.contact?.phone || employee?.phone} />
                                <Info label={isVi ? 'Ngày vào làm' : 'Hire Date'} value={formatDate(employee?.hire_date)} />
                                <Info label={isVi ? 'Trạng thái' : 'Status'} value={employee?.status} badge />
                            </div>
                        </div>
                    )}
                </Section>

                <Section title={isVi ? 'Hợp đồng hiện tại' : 'Current Contract'} icon={Briefcase}>
                    {activeContract ? (
                        <div className="space-y-3 text-xs">
                            <div className="flex items-center justify-between">
                                <p className="font-black text-primary-container">{activeContract.type}</p>
                                <span className={cn('rounded-full border px-2 py-1 text-[10px] font-black', statusClass(activeContract.status))}>{activeContract.status}</span>
                            </div>
                            <Info label={isVi ? 'Bắt đầu' : 'Start Date'} value={formatDate(activeContract.start_date)} />
                            <Info label={isVi ? 'Kết thúc' : 'End Date'} value={formatDate(activeContract.end_date)} />
                            <Info label={isVi ? 'Lương cơ bản' : 'Base Salary'} value={activeContract.base_salary?.toLocaleString('vi-VN')} />
                            <button
                                type="button"
                                onClick={() => window.open(generateUrl(activeContract._id), '_blank')}
                                className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-outline-variant/30 bg-surface/50 py-1.5 text-[11px] font-bold text-primary-container hover:bg-surface transition-colors"
                            >
                                <FileText size={13} /> {isVi ? 'Xem văn bản hợp đồng' : 'View Contract Document'}
                            </button>
                        </div>
                    ) : (
                        <EmptyText text={isVi ? 'Chưa có hợp đồng được ghi nhận.' : 'No contract recorded.'} />
                    )}
                </Section>

                <Section title={isVi ? 'Tài sản được cấp' : 'Assigned Assets'} icon={Laptop}>
                    {assets.length ? (
                        <div className="space-y-2">
                            {assets.slice(0, 4).map((asset) => (
                                <div key={asset._id} className="rounded-lg border border-outline-variant/20 bg-surface/30 p-3">
                                    <p className="text-xs font-black text-primary-container">{asset.asset_name}</p>
                                    <p className="mt-1 text-[10px] font-bold text-outline">{asset.category} • {asset.serial_number || 'No serial'}</p>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <EmptyText text={isVi ? 'Chưa có tài sản đang được gán.' : 'No assets currently assigned.'} />
                    )}
                </Section>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Section title={isVi ? 'Chấm công gần đây' : 'Recent Attendance'} icon={CalendarCheck}>
                    <div className="space-y-2">
                        {attendance.slice(0, 8).map((record) => (
                            <div key={record._id} className="grid grid-cols-4 gap-2 rounded-lg border border-outline-variant/20 p-3 text-xs">
                                <span className="font-black text-primary-container">{formatDate(record.work_date)}</span>
                                <span className="text-outline">{formatDateTime(record.check_in)}</span>
                                <span className="text-outline">{formatDateTime(record.check_out)}</span>
                                <span className={cn('justify-self-end rounded-full border px-2 py-0.5 text-[10px] font-black', statusClass(record.status))}>
                                    {record.late_minutes ? `${record.late_minutes}p late` : record.status}
                                </span>
                            </div>
                        ))}
                        {!attendance.length && <EmptyText text={isVi ? 'Chưa có dữ liệu chấm công trong tháng này.' : 'No attendance records this month.'} />}
                    </div>
                </Section>

                <Section title={isVi ? 'Lịch ca tháng này' : 'This Month Shift Roster'} icon={Clock}>
                    <div className="space-y-2">
                        {assignments.slice(0, 8).map((item) => {
                            const shift = typeof item.shift_id === 'object' ? item.shift_id : null;
                            return (
                                <div key={item._id} className="flex items-center justify-between rounded-lg border border-outline-variant/20 p-3 text-xs">
                                    <span className="font-black text-primary-container">{formatDate(item.work_date)}</span>
                                    <span className="font-bold text-secondary">{shift?.shift_name || 'Shift'}</span>
                                    <span className="text-outline">{shift?.start_time} - {shift?.end_time}</span>
                                </div>
                            );
                        })}
                        {!assignments.length && <EmptyText text={isVi ? 'Chưa có ca làm trong tháng này.' : 'No assigned shifts this month.'} />}
                    </div>
                </Section>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Section title={isVi ? 'Bảng lương gần đây' : 'Recent Payslips'} icon={Wallet}>
                    <div className="space-y-2">
                        {payroll.slice(0, 6).map((item) => (
                            <div key={item._id} className="flex items-center justify-between rounded-lg border border-outline-variant/20 p-3 text-xs">
                                <span className="font-black text-primary-container">{isVi ? `Tháng ${item.month}/${item.year}` : `Month ${item.month}/${item.year}`}</span>
                                <span className="font-black text-emerald-600">{Number(item.net_salary || 0).toLocaleString('vi-VN')} VND</span>
                                <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-black', statusClass(item.status))}>{item.status || 'Draft'}</span>
                            </div>
                        ))}
                        {!payroll.length && <EmptyText text={isVi ? 'Chưa có bảng lương.' : 'No payroll records available.'} />}
                    </div>
                </Section>

                <Section title={isVi ? 'Yêu cầu của tôi' : 'My Requests'} icon={FileText}>
                    <div className="space-y-2">
                        {[...leaveRequests, ...overtimeRequests]
                            .sort((a, b) => new Date(b.createdAt || b.work_date || b.start_date).getTime() - new Date(a.createdAt || a.work_date || a.start_date).getTime())
                            .slice(0, 6)
                            .map((item) => (
                                <div key={item._id} className="flex items-center justify-between rounded-lg border border-outline-variant/20 p-3 text-xs">
                                    <span className="font-black text-primary-container">{item.work_date ? `OT ${formatDate(item.work_date)}` : `Leave ${formatDate(item.start_date)}`}</span>
                                    <span className="text-outline">{item.reason || item.type}</span>
                                    <span className={cn('rounded-full border px-2 py-0.5 text-[10px] font-black', statusClass(item.status))}>{item.status}</span>
                                </div>
                            ))}
                        {!leaveRequests.length && !overtimeRequests.length && <EmptyText text={isVi ? 'Chưa có yêu cầu nào.' : 'No requests submitted yet.'} />}
                    </div>
                </Section>
            </div>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
                <Section title={isVi ? 'Gửi đơn nghỉ phép' : 'Submit Leave Request'} icon={Send}>
                    <form
                        className="grid grid-cols-1 gap-3 md:grid-cols-2"
                        onSubmit={(e) => {
                            e.preventDefault();
                            createLeave.mutate({ ...leaveForm, leave_period: leaveForm.total_days === 0.5 ? leaveForm.leave_period : undefined });
                        }}
                    >
                        <Select label={isVi ? 'Loại nghỉ' : 'Leave Type'} value={leaveForm.type} onChange={(type) => setLeaveForm({ ...leaveForm, type })} options={['Annual', 'Sick', 'Unpaid', 'Other']} />
                        <Input label={isVi ? 'Số ngày' : 'Total Days'} type="number" min="0.5" step="0.5" value={leaveForm.total_days} onChange={(total_days) => setLeaveForm({ ...leaveForm, total_days: Number(total_days) })} />
                        {leaveForm.total_days === 0.5 && <LeavePeriod value={leaveForm.leave_period} onChange={leave_period => setLeaveForm({ ...leaveForm, leave_period })} />}
                        <Input label={isVi ? 'Từ ngày' : 'From Date'} type="date" value={leaveForm.start_date} onChange={(start_date) => setLeaveForm({ ...leaveForm, start_date })} />
                        <Input label={isVi ? 'Đến ngày' : 'To Date'} type="date" value={leaveForm.end_date} onChange={(end_date) => setLeaveForm({ ...leaveForm, end_date })} />
                        <div className="md:col-span-2">
                            <Input label={isVi ? 'Lý do' : 'Reason'} value={leaveForm.reason} onChange={(reason) => setLeaveForm({ ...leaveForm, reason })} />
                        </div>
                        <SubmitButton loading={createLeave.isPending} label={isVi ? 'Gửi đơn nghỉ' : 'Submit Leave'} />
                    </form>
                </Section>

                <Section title={isVi ? 'Gửi yêu cầu làm thêm giờ (OT)' : 'Submit Overtime (OT) Request'} icon={BadgeCheck}>
                    <form
                        className="grid grid-cols-1 gap-3 md:grid-cols-2"
                        onSubmit={(e) => {
                            e.preventDefault();
                            createOvertime.mutate(otForm);
                        }}
                    >
                        <Input label={isVi ? 'Ngày OT' : 'OT Date'} type="date" value={otForm.work_date} onChange={(work_date) => setOtForm({ ...otForm, work_date })} />
                        <Input label={isVi ? 'Số giờ' : 'Hours'} type="number" min="0.5" step="0.5" value={otForm.hours} onChange={(hours) => setOtForm({ ...otForm, hours: Number(hours) })} />
                        <Select label={isVi ? 'Loại OT' : 'OT Type'} value={otForm.type} onChange={(type) => setOtForm({ ...otForm, type })} options={['Weekday', 'Weekend', 'Holiday']} />
                        <Input label={isVi ? 'Lý do' : 'Reason'} value={otForm.reason} onChange={(reason) => setOtForm({ ...otForm, reason })} />
                        <SubmitButton loading={createOvertime.isPending} label={isVi ? 'Gửi yêu cầu OT' : 'Submit OT Request'} />
                    </form>
                </Section>
            </div>
        </div>
    );
}

function Info({ label, value, badge }: { label: string; value?: string; badge?: boolean }) {
    return (
        <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-widest text-outline">{label}</p>
            {badge ? (
                <span className={cn('mt-1 inline-block rounded-full border px-2 py-1 text-[10px] font-black', statusClass(value))}>{value || '-'}</span>
            ) : (
                <p className="mt-1 truncate font-bold text-primary-container">{value || '-'}</p>
            )}
        </div>
    );
}

function EmptyText({ text }: { text: string }) {
    return <p className="rounded-lg border border-dashed border-outline-variant/30 bg-surface/20 p-4 text-center text-xs font-bold text-outline">{text}</p>;
}

function Input({ label, value, onChange, ...props }: { label: string; value: string | number; onChange: (value: string) => void } & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'onChange'>) {
    return (
        <label className="block">
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-outline">{label}</span>
            <input
                {...props}
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className="w-full rounded-lg border border-outline-variant/30 px-3 py-2 text-sm font-medium text-primary-container outline-none focus:border-secondary focus:ring-1 focus:ring-secondary"
            />
        </label>
    );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: string[] }) {
    return (
        <label className="block">
            <span className="mb-1 block text-[10px] font-black uppercase tracking-widest text-outline">{label}</span>
            <select
                value={value}
                onChange={(e) => onChange(e.target.value)}
                className="w-full rounded-lg border border-outline-variant/30 px-3 py-2 text-sm font-medium text-primary-container outline-none focus:border-secondary focus:ring-1 focus:ring-secondary"
            >
                {options.map((option: string) => <option key={option} value={option}>{option}</option>)}
            </select>
        </label>
    );
}

function SubmitButton({ loading, label }: { loading: boolean; label: string }) {
    return (
        <button
            type="submit"
            disabled={loading}
            className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-secondary px-4 text-xs font-black text-white shadow-sm shadow-secondary/20 hover:bg-secondary-container disabled:opacity-60"
        >
            {loading ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
            {label}
        </button>
    );
}
