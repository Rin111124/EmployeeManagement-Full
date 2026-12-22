import type { Department } from '@/types/records';
import type { ScheduledEmployee } from '../types';
import React, { useState, useMemo } from 'react';
import { AlertCircle, Loader2, Search, UserCheck } from 'lucide-react';
import { cn } from '../../../lib/utils';
import { Shift, BulkAssignData } from '../types';
import { useShiftAssignments } from '../../../hooks/useShifts';

interface BulkAssignModalProps {
    isOpen: boolean;
    isSubmitting: boolean;
    selectedDept: string;
    departments: Department[];
    employees: ScheduledEmployee[];
    shifts: Shift[];
    bulkData: BulkAssignData;
    t: (key: string) => string;
    lang: string;
    onDeptSelect: (dept: string) => void;
    onBulkDataChange: (data: BulkAssignData) => void;
    onSubmit: (e: React.FormEvent) => void;
    onClose: () => void;
}

export function BulkAssignModal({
    isOpen,
    isSubmitting,
    selectedDept,
    departments,
    employees,
    shifts,
    bulkData,
    t,
    lang,
    onDeptSelect,
    onBulkDataChange,
    onSubmit,
    onClose,
}: BulkAssignModalProps) {
    const [filterMode, setFilterMode] = useState<'all' | 'unassigned' | 'assigned'>('all');
    const [searchEmp, setSearchEmp] = useState('');

    // Query existing shift assignments in the selected date range
    const { data: rawRangeAssignments, isLoading: loadingAssignments } = useShiftAssignments(
        {
            from: bulkData.start_date,
            to: bulkData.end_date,
            limit: 1000,
        },
        { enabled: isOpen && !!bulkData.start_date && !!bulkData.end_date }
    );

    // Calculate dates in target range matching selected days of week
    const targetDates = useMemo(() => {
        if (!bulkData.start_date || !bulkData.end_date) return [];
        const dates: string[] = [];
        const current = new Date(bulkData.start_date);
        const end = new Date(bulkData.end_date);
        current.setHours(0, 0, 0, 0);
        end.setHours(0, 0, 0, 0);

        let iterations = 0;
        while (current <= end && iterations < 366) {
            iterations++;
            const dow = current.getDay();
            if (!bulkData.days_of_week || bulkData.days_of_week.length === 0 || bulkData.days_of_week.includes(dow)) {
                const y = current.getFullYear();
                const m = String(current.getMonth() + 1).padStart(2, '0');
                const d = String(current.getDate()).padStart(2, '0');
                dates.push(`${y}-${m}-${d}`);
            }
            current.setDate(current.getDate() + 1);
        }
        return dates;
    }, [bulkData.start_date, bulkData.end_date, bulkData.days_of_week]);

    // Map each employee to the set of dates they already have shifts on target dates
    const employeeAssignmentMap = useMemo(() => {
        const map = new Map<string, Set<string>>();
        const assignmentsList = rawRangeAssignments ?? [];

        const targetDateSet = new Set(targetDates);

        assignmentsList.forEach((a) => {
            const empId = typeof a.employee_id === 'object' ? a.employee_id?._id : a.employee_id;
            if (!empId) return;
            const dateKey = a.work_date ? new Date(a.work_date).toISOString().slice(0, 10) : '';
            if (targetDateSet.has(dateKey)) {
                if (!map.has(empId)) {
                    map.set(empId, new Set());
                }
                map.get(empId)?.add(dateKey);
            }
        });

        return map;
    }, [rawRangeAssignments, targetDates]);

    // Employees filtered by selected department
    const deptEmployees = useMemo(() => {
        if (!selectedDept) return employees;
        return employees.filter((e) => {
            const dName = typeof e.department === 'object' ? e.department?.department_name || e.department?.name : e.department;
            const dId = typeof e.department_id === 'object' ? e.department_id?.department_name : e.department_id;
            return dName === selectedDept || dId === selectedDept;
        });
    }, [employees, selectedDept]);

    // Summary stats for filter tabs
    const stats = useMemo(() => {
        let unassigned = 0;
        let assigned = 0;
        deptEmployees.forEach((emp) => {
            const count = employeeAssignmentMap.get(emp._id)?.size || 0;
            if (count === 0) unassigned++;
            else assigned++;
        });
        return {
            total: deptEmployees.length,
            unassigned,
            assigned,
        };
    }, [deptEmployees, employeeAssignmentMap]);

    // Employees to display in the list based on search and status filter
    const displayedEmployees = useMemo(() => {
        return deptEmployees.filter((emp) => {
            if (searchEmp.trim()) {
                const q = searchEmp.trim().toLowerCase();
                const name = (emp.full_name || '').toLowerCase();
                const code = (emp.employee_code || '').toLowerCase();
                if (!name.includes(q) && !code.includes(q)) return false;
            }

            const count = employeeAssignmentMap.get(emp._id)?.size || 0;
            if (filterMode === 'unassigned') return count === 0;
            if (filterMode === 'assigned') return count > 0;
            return true;
        });
    }, [deptEmployees, searchEmp, filterMode, employeeAssignmentMap]);

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <form onSubmit={onSubmit} className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl p-6 animate-in zoom-in-95 duration-200">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-lg font-extrabold text-primary-container">{t('scheduling:bulk_title')}</h2>
                    <span className="text-xs text-outline font-medium">
                        {targetDates.length} {t('scheduling:workday') || 'ngày áp dụng'}
                    </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Left Column: Department & Employee Selection */}
                    <div className="space-y-4">
                        <div>
                            <label className="text-[11px] font-bold text-outline uppercase tracking-wider block mb-1">
                                {t('scheduling:select_dept_auto')}
                            </label>
                            <select
                                value={selectedDept}
                                onChange={(e) => onDeptSelect(e.target.value)}
                                className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary shadow-sm mb-3 bg-surface/10"
                            >
                                <option value="">{t('scheduling:all_depts_manual')}</option>
                                {departments.map((d) => (
                                    <option key={d._id} value={d.department_name}>{d.department_name}</option>
                                ))}
                            </select>

                            {/* Header with Selection Actions */}
                            <div className="flex items-center justify-between mb-2">
                                <label className="text-[11px] font-bold text-outline uppercase tracking-wider block">
                                    {t('common:employees')} *
                                </label>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const idsToAdd = displayedEmployees.map((e) => e._id);
                                            const merged = Array.from(new Set([...bulkData.employee_ids, ...idsToAdd]));
                                            onBulkDataChange({ ...bulkData, employee_ids: merged });
                                        }}
                                        className="text-[10px] font-bold text-secondary hover:underline"
                                    >
                                        {t('scheduling:select_all')}
                                    </button>
                                    <span className="text-outline-variant/40">|</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const unassignedIds = deptEmployees
                                                .filter((e) => (employeeAssignmentMap.get(e._id)?.size || 0) === 0)
                                                .map((e) => e._id);
                                            onBulkDataChange({ ...bulkData, employee_ids: unassignedIds });
                                        }}
                                        className="text-[10px] font-bold text-emerald-600 hover:underline flex items-center gap-1"
                                        title={t('scheduling:select_unassigned') || 'Chọn người chưa có ca'}
                                    >
                                        <UserCheck size={11} />
                                        {t('scheduling:select_unassigned') || 'Chưa có ca'}
                                    </button>
                                    <span className="text-outline-variant/40">|</span>
                                    <button
                                        type="button"
                                        onClick={() => onBulkDataChange({ ...bulkData, employee_ids: [] })}
                                        className="text-[10px] font-bold text-outline hover:underline"
                                    >
                                        {t('scheduling:clear')}
                                    </button>
                                </div>
                            </div>

                            {/* Filter Tabs & Quick Search */}
                            <div className="space-y-2 mb-2">
                                <div className="flex items-center gap-1 p-0.5 bg-surface/50 border border-outline-variant/20 rounded-lg">
                                    <button
                                        type="button"
                                        onClick={() => setFilterMode('all')}
                                        className={cn(
                                            'flex-1 py-1 px-2 rounded-md text-[10px] font-bold transition-all text-center',
                                            filterMode === 'all'
                                                ? 'bg-white text-primary-container shadow-xs font-black'
                                                : 'text-outline hover:text-primary-container'
                                        )}
                                    >
                                        {t('scheduling:filter_all') || 'Tất cả'} ({stats.total})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFilterMode('unassigned')}
                                        className={cn(
                                            'flex-1 py-1 px-2 rounded-md text-[10px] font-bold transition-all text-center flex items-center justify-center gap-1',
                                            filterMode === 'unassigned'
                                                ? 'bg-emerald-600 text-white shadow-xs font-black'
                                                : 'text-emerald-700 hover:bg-emerald-50'
                                        )}
                                    >
                                        <span className={cn('w-1.5 h-1.5 rounded-full', filterMode === 'unassigned' ? 'bg-white' : 'bg-emerald-500')} />
                                        {t('scheduling:filter_unassigned') || 'Chưa có ca'} ({stats.unassigned})
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setFilterMode('assigned')}
                                        className={cn(
                                            'flex-1 py-1 px-2 rounded-md text-[10px] font-bold transition-all text-center flex items-center justify-center gap-1',
                                            filterMode === 'assigned'
                                                ? 'bg-secondary text-white shadow-xs font-black'
                                                : 'text-secondary hover:bg-secondary/10'
                                        )}
                                    >
                                        <span className={cn('w-1.5 h-1.5 rounded-full', filterMode === 'assigned' ? 'bg-white' : 'bg-secondary')} />
                                        {t('scheduling:filter_assigned') || 'Đã có ca'} ({stats.assigned})
                                    </button>
                                </div>

                                <div className="relative">
                                    <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 text-outline" size={12} />
                                    <input
                                        type="text"
                                        value={searchEmp}
                                        onChange={(e) => setSearchEmp(e.target.value)}
                                        placeholder={t('scheduling:search_emp_placeholder') || 'Tìm kiếm nhân viên...'}
                                        className="w-full pl-7 pr-3 py-1 text-xs border border-outline-variant/30 rounded-lg focus:border-secondary shadow-xs bg-white"
                                    />
                                </div>
                            </div>

                            {/* Employee List with Status Tags */}
                            <div className="border border-outline-variant/30 rounded-lg p-2 max-h-52 overflow-y-auto space-y-1 bg-surface/20">
                                {displayedEmployees.length === 0 ? (
                                    <div className="text-center py-6 text-xs text-outline italic">
                                        {t('scheduling:no_emp_found') || 'Không tìm thấy nhân viên phù hợp'}
                                    </div>
                                ) : (
                                    displayedEmployees.map((emp) => {
                                        const count = employeeAssignmentMap.get(emp._id)?.size || 0;
                                        const isFullyAssigned = targetDates.length > 0 && count >= targetDates.length;

                                        return (
                                            <label
                                                key={emp._id}
                                                className="flex items-center justify-between p-1.5 hover:bg-white rounded-lg cursor-pointer transition-colors border border-transparent hover:border-outline-variant/20 group"
                                            >
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <input
                                                        type="checkbox"
                                                        checked={bulkData.employee_ids.includes(emp._id)}
                                                        onChange={(e) => {
                                                            const ids = e.target.checked
                                                                ? [...bulkData.employee_ids, emp._id]
                                                                : bulkData.employee_ids.filter((id) => id !== emp._id);
                                                            onBulkDataChange({ ...bulkData, employee_ids: ids });
                                                        }}
                                                        className="rounded border-outline-variant/30 text-secondary focus:ring-secondary"
                                                    />
                                                    <div className="min-w-0">
                                                        <span className="text-xs font-medium text-primary-container block truncate">
                                                            {emp.full_name}
                                                        </span>
                                                        {emp.employee_code && (
                                                            <span className="text-[10px] text-outline block truncate font-mono">
                                                                {emp.employee_code}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Status Tag */}
                                                <div className="flex-shrink-0 ml-2">
                                                    {loadingAssignments ? (
                                                        <span className="text-[10px] text-outline font-medium animate-pulse">...</span>
                                                    ) : count === 0 ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                                            {t('scheduling:no_shift')}
                                                        </span>
                                                    ) : isFullyAssigned ? (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                                                            {t('scheduling:fully_assigned')} ({count})
                                                        </span>
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-bold bg-amber-50 text-amber-700 border border-amber-200">
                                                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                                                            {targetDates.length > 0 ? `${count}/${targetDates.length} ca` : `${count} ca`}
                                                        </span>
                                                    )}
                                                </div>
                                            </label>
                                        );
                                    })
                                )}
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-outline mt-1.5">
                                <span>{bulkData.employee_ids.length} {t('scheduling:selected')}</span>
                                {loadingAssignments && (
                                    <span className="text-secondary flex items-center gap-1 font-medium">
                                        <Loader2 size={10} className="animate-spin" />
                                        Đang tải dữ liệu ca...
                                    </span>
                                )}
                            </div>
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-outline uppercase tracking-wider block mb-1">
                                {t('scheduling:target_shift')}
                            </label>
                            <select
                                required
                                value={bulkData.shift_id}
                                onChange={(e) => onBulkDataChange({ ...bulkData, shift_id: e.target.value })}
                                className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary shadow-sm"
                            >
                                <option value="">{t('scheduling:select_employee')}</option>
                                {shifts.map((s) => (
                                    <option key={s._id} value={s._id}>{s.shift_name} ({s.start_time}-{s.end_time})</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Right Column: Date Range, Days of Week, Holiday Overtime */}
                    <div className="space-y-4">
                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <label className="text-[11px] font-bold text-outline uppercase tracking-wider block mb-1">
                                    {t('scheduling:from_date')} *
                                </label>
                                <input
                                    required
                                    type="date"
                                    value={bulkData.start_date}
                                    onChange={(e) => onBulkDataChange({ ...bulkData, start_date: e.target.value })}
                                    className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary shadow-sm"
                                />
                            </div>
                            <div>
                                <label className="text-[11px] font-bold text-outline uppercase tracking-wider block mb-1">
                                    {t('scheduling:to_date')} *
                                </label>
                                <input
                                    required
                                    type="date"
                                    value={bulkData.end_date}
                                    onChange={(e) => onBulkDataChange({ ...bulkData, end_date: e.target.value })}
                                    className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary shadow-sm"
                                />
                            </div>
                        </div>

                        <div>
                            <label className="text-[11px] font-bold text-outline uppercase tracking-wider block mb-1">
                                {t('scheduling:days_of_week')}
                            </label>
                            <div className="flex flex-wrap gap-2">
                                {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((day, i) => (
                                    <button
                                        key={i}
                                        type="button"
                                        onClick={() => {
                                            const days = bulkData.days_of_week.includes(i)
                                                ? bulkData.days_of_week.filter((d) => d !== i)
                                                : [...bulkData.days_of_week, i];
                                            onBulkDataChange({ ...bulkData, days_of_week: days });
                                        }}
                                        className={cn(
                                            'px-3 py-1.5 rounded-lg text-[10px] font-black uppercase transition-all border',
                                            bulkData.days_of_week.includes(i)
                                                ? 'bg-secondary text-white border-secondary shadow-sm'
                                                : 'bg-surface text-outline border-outline-variant/20 hover:border-outline-variant/50',
                                        )}
                                    >
                                        {lang === 'vi' ? (['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][i]) : day}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div className="bg-amber-50 border border-amber-100 p-3 rounded-lg">
                            <p className="text-[10px] text-amber-700 leading-relaxed font-medium">
                                <AlertCircle size={12} className="inline mr-1 -mt-0.5" />
                                {t('scheduling:bulk_skip_notice')} Holiday dates configured in Settings are skipped automatically.
                            </p>
                        </div>

                        <label className="flex items-start gap-3 rounded-lg border border-emerald-100 bg-emerald-50 p-3 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={bulkData.create_holiday_overtime}
                                onChange={(e) => onBulkDataChange({ ...bulkData, create_holiday_overtime: e.target.checked })}
                                className="mt-0.5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                            />
                            <span>
                                <span className="block text-[11px] font-black uppercase tracking-wider text-emerald-700">Create Holiday OT</span>
                                <span className="block text-[10px] text-emerald-700 leading-relaxed">
                                    For skipped holidays, create approved Holiday overtime records using the target shift's standard hours.
                                </span>
                            </span>
                        </label>
                    </div>
                </div>

                <div className="flex justify-end gap-3 mt-8 border-t border-outline-variant/10 pt-6">
                    <button
                        type="button"
                        onClick={onClose}
                        className="px-6 py-2 border border-outline-variant/30 text-outline hover:bg-surface rounded-lg text-xs font-bold transition-all"
                    >
                        {t('common:cancel')}
                    </button>
                    <button
                        type="submit"
                        disabled={isSubmitting || bulkData.employee_ids.length === 0 || !bulkData.shift_id}
                        className="px-8 py-2 bg-secondary text-white hover:bg-secondary-container rounded-lg text-xs font-black shadow-lg shadow-secondary/20 disabled:opacity-50 disabled:shadow-none flex items-center gap-2"
                    >
                        {isSubmitting && <Loader2 size={14} className="animate-spin" />}
                        {t('scheduling:apply_schedule')}
                    </button>
                </div>
            </form>
        </div>
    );
}
