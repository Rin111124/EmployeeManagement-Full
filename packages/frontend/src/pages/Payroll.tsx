import type { PayrollRecord } from '@/types/records';
import type { Employee } from '@/features/employees/types';
import { asApiError } from '@/lib/apiError';
import React, { useState } from 'react';
import {
    CircleDollarSign, Search, Download, CreditCard,
    Building, CheckCircle, MoreHorizontal, Loader2, Play, Settings,
    X, ChevronDown, ChevronUp, Info, Users, AlertTriangle, Clock,
    Trash2, Lock, RefreshCw,
} from 'lucide-react';
import { cn } from '../lib/utils';
import {
    usePayrollList,
    useGeneratePayroll,
    useBatchPayrollSummary,
    useGenerateAllPayroll,
    usePayrollDetail,
    useFinalizePayroll,
    useDeletePayroll,
} from '../hooks/usePayroll';
import { useEmployees } from '../features/employees/hooks/useEmployees';
import toast from '../lib/toast';
import AdjustmentPanel from '../features/payroll/AdjustmentPanel';
import { useTranslation } from 'react-i18next';
import Pagination from '../components/ui/Pagination';
import SearchableSelect from '../components/ui/SearchableSelect';

const now = new Date();

const DEFAULT_ENGINE_CONFIG = {
    nightStartHour: 22,
    nightEndHour: 6,
    standardHoursPerDay: 8,
    dayBreakMins: 30,
    nightBreakMins: 45,
    rates: {
        Normal: { day_normal: 1.0, night_normal: 1.3, day_ot: 1.5, night_ot: 2.0 },
        Weekend: { day_normal: 2.0, night_normal: 2.7, day_ot: 2.0, night_ot: 2.7 },
        Holiday: { day_normal: 3.0, night_normal: 3.9, day_ot: 3.0, night_ot: 3.9 },
    },
};

function formatVND(amount: number, locale: string = 'vi-VN') {
    if (!amount || amount === 0) return '—';
    return new Intl.NumberFormat(locale, { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
}

function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
    return (
        <label className="flex items-center gap-1 text-[11px] font-bold text-outline uppercase tracking-wider mb-1">
            {children}
            {hint && <span title={hint} className="cursor-help text-outline/40 hover:text-outline"><Info size={11} /></span>}
        </label>
    );
}

function NumInput({ value, onChange, min, max, step }: { value: number; onChange: (value: number) => void; min?: number; max?: number; step?: number }) {
    return (
        <input
            type="number" value={value} min={min} max={max} step={step}
            onChange={e => onChange(Number(e.target.value))}
            className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary focus:ring-1 focus:ring-secondary"
        />
    );
}

// ─── Batch Summary Modal ────────────────────────────────────────────────────────

interface BatchModalProps {
    onClose: () => void;
    dateLocale: string;
}

function BatchPayrollModal({ onClose, dateLocale }: BatchModalProps) {
    const { t, i18n } = useTranslation();
    const isVi = i18n.language === 'vi';
    const [month, setMonth] = useState(now.getMonth() + 1);
    const [year, setYear] = useState(now.getFullYear());
    const [stdHours, setStdHours] = useState(176);
    const [finalize, setFinalize] = useState(false);
    const [includeDeductions, setIncludeDeductions] = useState(true);
    const [activeTab, setActiveTab] = useState<'pending' | 'done' | 'ineligible'>('pending');
    const [bulkResult, setBulkResult] = useState<{
        succeededCount: number; skippedCount: number; failedCount: number; ineligibleCount: number;
        totals?: { total_net_salary: number; total_gross_salary: number };
        failed?: { employee_id: string; error: string }[];
    } | null>(null);

    const { data: summary, isLoading: loadingSummary, refetch: refetchSummary } = useBatchPayrollSummary(month, year);
    const generateAll = useGenerateAllPayroll();

    const handleGenerateAll = async () => {
        if (!summary?.eligiblePendingCount) {
            toast(isVi ? 'Không có nhân viên nào cần tính lương trong kỳ này' : 'No employees pending calculation in this period');
            return;
        }
        try {
            const res = await generateAll.mutateAsync({
                month,
                year,
                skipExisting: true,
                finalize,
                standard_month_hours: stdHours,
                include_statutory_deductions: includeDeductions,
            });
            setBulkResult(res);
            refetchSummary();
            toast(t('common:success'));
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.data?.message || t('common:error'));
        }
    };

    const periodLabel = new Date(year, month - 1).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' });

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto animate-in zoom-in-95 duration-200 flex flex-col">
                {/* Header */}
                <div className="sticky top-0 bg-white border-b border-outline-variant/10 px-6 py-4 flex items-center justify-between z-10">
                    <div>
                        <h2 className="text-lg font-extrabold text-primary-container">{t('payroll:bulk_modal_title')}</h2>
                        <p className="text-xs text-outline mt-0.5">{t('payroll:bulk_modal_desc')}</p>
                    </div>
                    <button onClick={onClose} className="p-2 hover:bg-surface rounded-lg text-outline transition-colors">
                        <X size={18} />
                    </button>
                </div>

                <div className="p-6 space-y-5 flex-1">
                    {/* Period + Options */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        <div>
                            <FieldLabel>{t('payroll:month_label')}</FieldLabel>
                            <select value={month} onChange={e => { setMonth(Number(e.target.value)); setBulkResult(null); }}
                                className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary focus:ring-1 focus:ring-secondary">
                                {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                    <option key={m} value={m}>{new Date(2000, m - 1).toLocaleString(dateLocale, { month: 'long' })}</option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <FieldLabel>{t('payroll:year_label')}</FieldLabel>
                            <NumInput value={year} onChange={(v: number) => { setYear(v); setBulkResult(null); }} min={2020} max={2100} step={1} />
                        </div>
                        <div>
                            <FieldLabel hint={t('payroll:standard_hours_hint')}>{t('payroll:standard_hours_label')}</FieldLabel>
                            <NumInput value={stdHours} onChange={setStdHours} min={1} step={1} />
                        </div>
                        <div className="flex flex-col justify-end gap-2">
                            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                                <input type="checkbox" checked={finalize} onChange={e => setFinalize(e.target.checked)} className="accent-secondary w-4 h-4" />
                                {t('payroll:finalize_immediately')}
                            </label>
                            <label className="flex items-center gap-2 cursor-pointer text-xs font-bold">
                                <input type="checkbox" checked={includeDeductions} onChange={e => setIncludeDeductions(e.target.checked)} className="accent-secondary w-4 h-4" />
                                {t('payroll:deduct_insurance_tax')}
                            </label>
                        </div>
                    </div>

                    {/* Summary Cards */}
                    {loadingSummary ? (
                        <div className="flex items-center justify-center py-8">
                            <Loader2 className="animate-spin text-secondary" size={28} />
                        </div>
                    ) : summary ? (
                        <>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                {[
                                    { icon: Users, label: t('payroll:total_active_emp'), value: summary.totalActiveEmployees, color: 'text-primary-container', bg: 'bg-surface' },
                                    { icon: CheckCircle, label: t('payroll:already_calculated'), value: summary.alreadyProcessedCount, color: 'text-emerald-600', bg: 'bg-emerald-50' },
                                    { icon: Clock, label: t('payroll:pending_calculation'), value: summary.eligiblePendingCount, color: 'text-amber-600', bg: 'bg-amber-50' },
                                    { icon: AlertTriangle, label: t('payroll:ineligible_count'), value: summary.missingContractCount + summary.contractOutOfPeriodCount, color: 'text-red-500', bg: 'bg-red-50' },
                                ].map((card, i) => (
                                    <div key={i} className={cn('rounded-xl p-3 border border-outline-variant/20', card.bg)}>
                                        <card.icon className={cn('mb-1', card.color)} size={18} />
                                        <p className="text-[10px] font-bold text-outline uppercase tracking-wider">{card.label}</p>
                                        <p className={cn('text-2xl font-black', card.color)}>{card.value}</p>
                                    </div>
                                ))}
                            </div>

                            {/* Tabs: Pending / Done / Ineligible */}
                            <div>
                                <div className="flex gap-1 border-b border-outline-variant/20 mb-3">
                                    {([
                                        { key: 'pending', label: `${t('payroll:pending_calculation')} (${summary.eligiblePendingCount})`, color: 'text-amber-600' },
                                        { key: 'done', label: `${t('payroll:already_calculated')} (${summary.alreadyProcessedCount})`, color: 'text-emerald-600' },
                                        { key: 'ineligible', label: `${t('payroll:ineligible_summary')} (${summary.missingContractCount + summary.contractOutOfPeriodCount})`, color: 'text-red-500' },
                                    ] as const).map(tab => (
                                        <button key={tab.key} onClick={() => setActiveTab(tab.key)}
                                            className={cn(
                                                'px-3 py-2 text-[11px] font-bold border-b-2 transition-colors',
                                                activeTab === tab.key
                                                    ? `border-secondary ${tab.color}`
                                                    : 'border-transparent text-outline hover:text-primary-container'
                                            )}>
                                            {tab.label}
                                        </button>
                                    ))}
                                </div>

                                {/* Tab: Pending (eligiblePending) */}
                                {activeTab === 'pending' && (
                                    <div className="max-h-48 overflow-y-auto rounded-lg border border-outline-variant/20">
                                        {summary.eligiblePending?.length === 0 ? (
                                            <p className="text-center py-4 text-xs text-outline">{t('payroll:all_processed')}</p>
                                        ) : (
                                            <table className="w-full text-xs">
                                                <thead className="bg-amber-50 sticky top-0">
                                                    <tr>
                                                        <th className="px-3 py-2 text-left font-black text-amber-700 uppercase tracking-wider text-[10px]">{t('common:employee_code')}</th>
                                                        <th className="px-3 py-2 text-left font-black text-amber-700 uppercase tracking-wider text-[10px]">{t('common:full_name')}</th>
                                                        <th className="px-3 py-2 text-left font-black text-amber-700 uppercase tracking-wider text-[10px]">{t('common:departments')}</th>
                                                        <th className="px-3 py-2 text-right font-black text-amber-700 uppercase tracking-wider text-[10px]">{t('payroll:basic_salary_item')}</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-outline-variant/10">
                                                    {summary.eligiblePending.map((emp: Employee & { base_salary: number }) => (
                                                        <tr key={emp._id} className="hover:bg-amber-50/50">
                                                            <td className="px-3 py-2 font-mono text-outline">{emp.employee_code}</td>
                                                            <td className="px-3 py-2 font-semibold">{emp.full_name}</td>
                                                            <td className="px-3 py-2 text-outline">{emp.department}</td>
                                                            <td className="px-3 py-2 text-right font-bold text-amber-600">{formatVND(emp.base_salary, dateLocale)}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                )}

                                {/* Tab: Done (alreadyProcessed) */}
                                {activeTab === 'done' && (
                                    <div className="max-h-48 overflow-y-auto rounded-lg border border-outline-variant/20">
                                        {summary.alreadyProcessed?.length === 0 ? (
                                            <p className="text-center py-4 text-xs text-outline">{t('payroll:no_records_in_period')}</p>
                                        ) : (
                                            <table className="w-full text-xs">
                                                <thead className="bg-emerald-50 sticky top-0">
                                                    <tr>
                                                        <th className="px-3 py-2 text-left font-black text-emerald-700 uppercase tracking-wider text-[10px]">{t('common:full_name')}</th>
                                                        <th className="px-3 py-2 text-left font-black text-emerald-700 uppercase tracking-wider text-[10px]">{t('common:status')}</th>
                                                        <th className="px-3 py-2 text-right font-black text-emerald-700 uppercase tracking-wider text-[10px]">{t('payroll:net_salary_item')}</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-outline-variant/10">
                                                    {summary.alreadyProcessed.map((emp: Employee & { payroll_status: string; net_salary: number }) => (
                                                        <tr key={emp._id} className="hover:bg-emerald-50/50">
                                                            <td className="px-3 py-2 font-semibold">{emp.full_name}</td>
                                                            <td className="px-3 py-2">
                                                                <span className={cn('px-2 py-0.5 rounded-full text-[10px] font-bold',
                                                                    emp.payroll_status === 'Finalized' ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'
                                                                )}>
                                                                    {emp.payroll_status === 'Finalized' ? t('payroll:status_finalized') : 'Draft'}
                                                                </span>
                                                            </td>
                                                            <td className="px-3 py-2 text-right font-bold text-emerald-600">{formatVND(emp.net_salary, dateLocale)}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                )}

                                {/* Tab: Ineligible */}
                                {activeTab === 'ineligible' && (
                                    <div className="max-h-48 overflow-y-auto rounded-lg border border-outline-variant/20">
                                        {(summary.missingContract?.length + summary.contractOutOfPeriod?.length) === 0 ? (
                                            <p className="text-center py-4 text-xs text-outline">{t('payroll:all_have_valid_contract')}</p>
                                        ) : (
                                            <table className="w-full text-xs">
                                                <thead className="bg-red-50 sticky top-0">
                                                    <tr>
                                                        <th className="px-3 py-2 text-left font-black text-red-700 uppercase tracking-wider text-[10px]">{t('common:full_name')}</th>
                                                        <th className="px-3 py-2 text-left font-black text-red-700 uppercase tracking-wider text-[10px]">{t('common:reason')}</th>
                                                    </tr>
                                                </thead>
                                                <tbody className="divide-y divide-outline-variant/10">
                                                    {[...(summary.missingContract || []), ...(summary.contractOutOfPeriod || [])].map((emp) => (
                                                        <tr key={emp._id} className="hover:bg-red-50/50">
                                                            <td className="px-3 py-2 font-semibold">{emp.full_name} <span className="text-outline font-mono text-[10px]">({emp.employee_code})</span></td>
                                                            <td className="px-3 py-2 text-red-600">{emp.reason || (isVi ? 'Hợp đồng ngoài kỳ tính lương' : 'Contract outside payroll period')}</td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Bulk Result */}
                            {bulkResult && (
                                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2">
                                    <p className="text-[11px] font-black text-emerald-700 uppercase tracking-widest">{t('payroll:completed_payroll_title').replace('{period}', periodLabel)}</p>
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                                        {[
                                            { label: t('payroll:success_count'), value: bulkResult.succeededCount, color: 'text-emerald-700' },
                                            { label: t('payroll:skipped_count'), value: bulkResult.skippedCount, color: 'text-blue-600' },
                                            { label: t('payroll:failed_count'), value: bulkResult.failedCount, color: 'text-red-600' },
                                            { label: t('payroll:ineligible_summary'), value: bulkResult.ineligibleCount, color: 'text-orange-600' },
                                        ].map(item => (
                                            <div key={item.label} className="text-center">
                                                <p className={cn('text-2xl font-black', item.color)}>{item.value}</p>
                                                <p className="text-[10px] text-outline">{item.label}</p>
                                            </div>
                                        ))}
                                    </div>
                                    {bulkResult.totals && (
                                        <div className="text-xs text-emerald-800 font-bold border-t border-emerald-200 pt-2">
                                            {t('payroll:total_net_summary')}: {formatVND(bulkResult.totals.total_net_salary, dateLocale)} • {t('payroll:total_gross_summary')}: {formatVND(bulkResult.totals.total_gross_salary, dateLocale)}
                                        </div>
                                    )}
                                    {bulkResult.failed?.length > 0 && (
                                        <div className="text-xs text-red-600 mt-1">
                                            <p className="font-bold">{t('common:error')}:</p>
                                            {bulkResult.failed.map((f) => (
                                                <p key={f.employee_id}>• {f.employee_id}: {f.error}</p>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="text-center py-8 text-outline text-xs">{t('payroll:load_overview_error')}</div>
                    )}
                </div>

                {/* Footer */}
                <div className="sticky bottom-0 bg-white border-t border-outline-variant/10 px-6 py-4 flex justify-between items-center gap-3">
                    <button onClick={() => { refetchSummary(); }}
                        className="flex items-center gap-1 text-xs text-outline hover:text-secondary font-bold transition-colors">
                        <RefreshCw size={13} />{t('common:refresh')}
                    </button>
                    <div className="flex gap-3">
                        <button type="button" onClick={onClose}
                            className="px-4 py-2 border border-outline-variant/30 text-outline hover:bg-surface rounded-lg text-xs font-bold transition-colors">
                            {t('common:close')}
                        </button>
                        <button
                            onClick={handleGenerateAll}
                            disabled={generateAll.isPending || !summary?.eligiblePendingCount}
                            className="px-6 py-2 bg-secondary text-white hover:bg-secondary-container rounded-lg text-xs font-bold flex items-center gap-2 transition-colors disabled:opacity-50"
                        >
                            {generateAll.isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                            {generateAll.isPending
                                ? t('payroll:calculating_all')
                                : `${t('payroll:btn_start_bulk')} (${summary?.eligiblePendingCount ?? 0} NV)`}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}

// ─── Detail Drawer ────────────────────────────────────────────────────────────

interface DetailDrawerProps {
    item: PayrollRecord;
    onClose: () => void;
    dateLocale: string;
    onFinalize: (id: string) => void;
    onDelete: (id: string) => void;
    finalizing: boolean;
    deleting: boolean;
}

function otherDeductions(record: { deduction?: number; insurance_deduction?: number; tax_deduction?: number }) {
    return Math.max(0, (record.deduction || 0) - (record.insurance_deduction || 0) - (record.tax_deduction || 0));
}

function PayrollDetailDrawer({ item, onClose, dateLocale, onFinalize, onDelete, finalizing, deleting }: DetailDrawerProps) {
    const { t, i18n } = useTranslation();
    const isVi = i18n.language === 'vi';
    const { data: detail, isLoading } = usePayrollDetail(item._id);
    const record: PayrollRecord = detail || item;

    const periodLabel = record.month && record.year
        ? new Date(record.year, record.month - 1).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' })
        : '—';

    return (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30 backdrop-blur-sm" onClick={onClose}>
            <div
                className="bg-white w-full max-w-md h-full shadow-2xl overflow-y-auto animate-in slide-in-from-right duration-200"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="sticky top-0 bg-white border-b border-outline-variant/10 px-5 py-4 flex items-center justify-between z-10">
                    <div>
                        <h3 className="font-extrabold text-primary-container text-sm">{t('payroll:salary_details_title')}</h3>
                        <p className="text-[11px] text-outline mt-0.5">{record.employee_id?.full_name || '—'} • {periodLabel}</p>
                    </div>
                    <button onClick={onClose} className="p-1.5 hover:bg-surface rounded-lg text-outline transition-colors">
                        <X size={16} />
                    </button>
                </div>

                {isLoading ? (
                    <div className="flex items-center justify-center h-64">
                        <Loader2 className="animate-spin text-secondary" size={28} />
                    </div>
                ) : (
                    <div className="p-5 space-y-5">
                        {/* Status Badge */}
                        <div className="flex items-center gap-3">
                            <span className={cn(
                                'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-black uppercase tracking-wider border',
                                record.status === 'Finalized'
                                    ? 'bg-emerald-50 text-emerald-600 border-emerald-200'
                                    : 'bg-amber-50 text-amber-600 border-amber-100'
                            )}>
                                {record.status === 'Finalized' ? <Lock size={10} /> : <Clock size={10} />}
                                {record.status === 'Finalized' ? t('payroll:status_finalized') : 'Draft'}
                            </span>
                            {record.generated_at && (
                                <span className="text-[11px] text-outline italic">
                                    {(isVi ? 'Tạo: ' : 'Created: ') + new Date(record.generated_at).toLocaleDateString(dateLocale)}
                                </span>
                            )}
                        </div>

                        {/* Salary Breakdown */}
                        <div className="bg-surface/40 rounded-xl p-4 border border-outline-variant/10 space-y-2">
                            <p className="text-[10px] font-black text-secondary uppercase tracking-widest mb-3">{t('payroll:salary_structure')}</p>
                            {[
                                { label: t('payroll:basic_salary_item'), value: record.basic_salary },
                                { label: t('payroll:allowance_item'), value: record.allowance },
                                { label: t('payroll:ot_salary_item'), value: record.overtime_salary, accent: 'text-amber-600' },
                                { label: t('payroll:night_allowance_item'), value: record.night_allowance },
                                { label: t('payroll:gross_salary_item'), value: record.gross_salary, bold: true },
                                { label: t('payroll:insurance_tax_deduction'), value: -((record.insurance_deduction || 0) + (record.tax_deduction || 0)), accent: 'text-red-500' },
                                { label: t('payroll:other_deduction'), value: -otherDeductions(record), accent: 'text-red-500' },
                                { label: t('payroll:net_salary_item'), value: record.net_salary, bold: true, big: true },
                            ].filter(r => r.value || r.bold).map(row => (
                                <div key={row.label} className={cn('flex justify-between text-xs', row.bold ? 'font-black' : 'font-semibold', row.big ? 'text-base' : '')}>
                                    <span className={cn('text-outline', row.bold && 'text-primary-container')}>{row.label}</span>
                                    <span className={row.accent || (row.bold ? 'text-primary-container' : '')}>{formatVND(row.value || 0, dateLocale)}</span>
                                </div>
                            ))}
                        </div>

                        {/* Work Hours */}
                        <div className="grid grid-cols-2 gap-3">
                            <div className="bg-blue-50 rounded-xl p-3 border border-blue-100 text-center">
                                <p className="text-[10px] text-blue-600 font-black uppercase">{t('payroll:work_hours_short')}</p>
                                <p className="text-xl font-black text-blue-800">{record.total_work_hours?.toFixed(1) || '0'}h</p>
                            </div>
                            <div className="bg-amber-50 rounded-xl p-3 border border-amber-100 text-center">
                                <p className="text-[10px] text-amber-600 font-black uppercase">{t('payroll:ot_hours_short')}</p>
                                <p className="text-xl font-black text-amber-700">{record.total_overtime_hours?.toFixed(1) || '0'}h</p>
                            </div>
                        </div>

                        {record.calculation_details?.paid_leave_hours > 0 && (
                            <p className="text-xs font-bold text-secondary">
                                {t('payroll:paid_leave_hours')} {record.calculation_details.paid_leave_hours}h
                            </p>
                        )}

                        {/* Statutory Insurance Breakdown */}
                        {record.calculation_details?.statutory_insurance && (record.insurance_deduction > 0 || record.tax_deduction > 0) && (
                            <div className="bg-surface/40 rounded-xl p-4 border border-outline-variant/10">
                                <p className="text-[10px] font-black text-secondary uppercase tracking-widest mb-3">{t('payroll:social_insurance_tax_title')}</p>
                                <div className="space-y-1.5 text-xs">
                                    {[
                                        { label: 'BHXH (8%)', value: record.calculation_details.statutory_insurance.social_insurance },
                                        { label: 'BHYT (1.5%)', value: record.calculation_details.statutory_insurance.health_insurance },
                                        { label: 'BHTN (1%)', value: record.calculation_details.statutory_insurance.unemployment_insurance },
                                        { label: t('payroll:total_insurance_rate'), value: record.calculation_details.statutory_insurance.total_insurance, bold: true },
                                    ].map(row => (
                                        <div key={row.label} className={cn('flex justify-between', row.bold ? 'font-black border-t border-outline-variant/10 pt-1' : 'font-semibold text-outline')}>
                                            <span>{row.label}</span>
                                            <span className="text-red-500">{formatVND(row.value || 0, dateLocale)}</span>
                                        </div>
                                    ))}
                                    {record.calculation_details.pit_tax && (
                                        <div className="flex justify-between font-black border-t border-outline-variant/10 pt-1">
                                            <span>{t('payroll:progressive_tax')}</span>
                                            <span className="text-red-500">{formatVND(record.tax_deduction || 0, dateLocale)}</span>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Bank Payout */}
                        {record.calculation_details?.bank_payout && (
                            <div className="bg-blue-50 rounded-xl p-4 border border-blue-100">
                                <p className="text-[10px] font-black text-blue-700 uppercase tracking-widest mb-2">{t('payroll:bank_transfer_info')}</p>
                                <div className="text-xs space-y-1">
                                    <div className="flex justify-between font-semibold">
                                        <span className="text-blue-600">{t('payroll:bank_name_label')}</span>
                                        <span className="font-bold">{record.calculation_details.bank_payout.bank_name}</span>
                                    </div>
                                    <div className="flex justify-between font-semibold">
                                        <span className="text-blue-600">{t('payroll:account_number_label')}</span>
                                        <span className="font-mono font-bold">{record.calculation_details.bank_payout.account_number_masked}</span>
                                    </div>
                                    <div className="flex justify-between font-semibold">
                                        <span className="text-blue-600">{t('payroll:account_holder_label')}</span>
                                        <span className="font-bold">{record.calculation_details.bank_payout.account_holder_name}</span>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* Engine Breakdown */}
                        {record.calculation_details?.engine_breakdown?.length > 0 && (
                            <div className="bg-surface/40 rounded-xl p-4 border border-outline-variant/10">
                                <p className="text-[10px] font-black text-secondary uppercase tracking-widest mb-3">{t('payroll:hours_breakdown')}</p>
                                <div className="space-y-1.5">
                                    {record.calculation_details.engine_breakdown.map((b, i: number) => (
                                        <div key={i} className="flex justify-between text-xs font-semibold">
                                            <span className="text-outline">{b.description} ({b.hours}h × {b.multiplier}×)</span>
                                            <span className="font-bold text-primary-container">{formatVND(b.amount, dateLocale)}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {record.status === 'Finalized' && <AdjustmentPanel key={record._id} payrollId={record._id} />}
                        {/* Actions */}
                        {record.status === 'Draft' && (
                            <div className="flex gap-3 pt-2 border-t border-outline-variant/10">
                                <button
                                    onClick={() => onFinalize(record._id)}
                                    disabled={finalizing}
                                    className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors disabled:opacity-50"
                                >
                                    {finalizing ? <Loader2 size={13} className="animate-spin" /> : <Lock size={13} />}
                                    {t('payroll:finalize_payroll_btn')}
                                </button>
                                <button
                                    onClick={() => onDelete(record._id)}
                                    disabled={deleting}
                                    className="flex items-center justify-center gap-2 px-4 py-2.5 border border-red-200 text-red-500 hover:bg-red-50 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
                                >
                                    {deleting ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} />}
                                    {t('payroll:delete_payroll_btn')}
                                </button>
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

// ─── Main Payroll Page ─────────────────────────────────────────────────────────

export default function Payroll() {
    const { t, i18n } = useTranslation();
    const isVi = i18n.language === 'vi';
    const dateLocale = isVi ? 'vi-VN' : 'en-US';
    const [searchQuery, setSearchQuery] = useState('');
    const [showModal, setShowModal] = useState(false);
    const [showBatchModal, setShowBatchModal] = useState(false);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [resultRecord, setResultRecord] = useState<PayrollRecord | null>(null);
    const [page, setPage] = useState(1);
    const [selectedItem, setSelectedItem] = useState<PayrollRecord | null>(null);
    const limit = 20;

    const { data: payrollRes, isLoading, refetch } = usePayrollList({ page, limit });
    const payrollRecords = payrollRes?.items || [];
    const pagination = payrollRes?.pagination;
    const generatePayroll = useGeneratePayroll();
    const finalizePayroll = useFinalizePayroll();
    const deletePayroll = useDeletePayroll();

    const { data: empData } = useEmployees({ limit: 500 });
    let employees: Employee[] = [];
    if (Array.isArray(empData)) employees = empData;
    else if (Array.isArray(empData?.items)) employees = empData.items;
    else if (Array.isArray(empData?.data)) employees = empData.data;
    else if (Array.isArray(empData?.data?.items)) employees = empData.data.items;

    // Form state
    const [form, setForm] = useState({
        employee_id: '',
        month: now.getMonth() + 1,
        year: now.getFullYear(),
        deduction: 0,
        standard_month_hours: 176,
        include_statutory_deductions: true,
        finalize: false,
    });
    const [engineConfig, setEngineConfig] = useState({ ...DEFAULT_ENGINE_CONFIG });

    const setRate = (type: keyof typeof engineConfig.rates, key: keyof typeof engineConfig.rates.Normal, val: number) => {
        setEngineConfig(prev => ({
            ...prev,
            rates: {
                ...prev.rates,
                [type]: { ...prev.rates[type], [key]: val },
            },
        }));
    };

    const handleRun = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form.employee_id) { toast(t('payroll:select_employee')); return; }
        try {
            const res = await generatePayroll.mutateAsync({ ...form, engineConfig });
            setResultRecord(res);
            refetch();
            toast(t('common:success'));
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.data?.message || t('common:error'));
        }
    };

    const handleFinalize = async (id: string) => {
        try {
            await finalizePayroll.mutateAsync(id);
            toast(t('payroll:finalize_success'));
            setSelectedItem(null);
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.status === 409 && /regenerate/i.test(err.message)
                ? t('payroll:adjust_stale') : err?.response?.data?.message || t('common:error'));
        }
    };

    const handleDelete = async (id: string) => {
        if (!window.confirm(t('payroll:delete_confirm_msg'))) return;
        try {
            await deletePayroll.mutateAsync(id);
            toast(t('payroll:delete_success'));
            setSelectedItem(null);
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.data?.message || t('common:error'));
        }
    };

    // Export CSV
    const handleExportCSV = () => {
        if (payrollRecords.length === 0) { toast(t('common:no_export_data')); return; }
        const headers = isVi
            ? ['Mã NV', 'Họ tên', 'Tháng', 'Năm', 'Giờ làm', 'Giờ OT', 'Lương cơ bản', 'Lương OT', 'Phụ cấp', 'Gross', 'Khấu trừ BH', 'Thuế TNCN', 'Khấu trừ khác', 'Thực nhận', 'Trạng thái']
            : ['Emp Code', 'Full Name', 'Month', 'Year', 'Work Hours', 'OT Hours', 'Base Salary', 'OT Salary', 'Allowance', 'Gross', 'Insurance Deduction', 'PIT Tax', 'Other Deductions', 'Net Payout', 'Status'];
        const rows = payrollRecords.map((r) => [
            r.employee_id?.employee_code || '',
            r.employee_id?.full_name || '',
            r.month, r.year,
            r.total_work_hours?.toFixed(2) || 0,
            r.total_overtime_hours?.toFixed(2) || 0,
            r.basic_salary || 0,
            r.overtime_salary || 0,
            r.allowance || 0,
            r.gross_salary || 0,
            r.insurance_deduction || 0,
            r.tax_deduction || 0,
            otherDeductions(r),
            r.net_salary || 0,
            r.status,
        ]);
        const csv = [headers, ...rows].map(row => row.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
        const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `payroll-page-${page}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        toast(t('common:export_csv_success'));
    };

    const totalNetSalary = payrollRecords.reduce((s: number, r) => s + (r.net_salary || 0), 0);
    const totalDeduction = payrollRecords.reduce((s: number, r) => s + (r.deduction || 0), 0);
    const totalBasic = payrollRecords.reduce((s: number, r) => s + (r.basic_salary || 0), 0);

    const filtered = searchQuery
        ? payrollRecords.filter((r) => {
            const name = r.employee_id?.full_name?.toLowerCase() || '';
            const code = r.employee_id?.employee_code?.toLowerCase() || '';
            const q = searchQuery.toLowerCase();
            return name.includes(q) || code.includes(q) || `${r.month}/${r.year}`.includes(q);
        })
        : payrollRecords;

    return (
        <div className="space-y-6 animate-in fade-in duration-700">
            {/* Header */}
            <div className="flex flex-col min-[1150px]:flex-row min-[1150px]:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-extrabold text-primary-container tracking-tight">{t('payroll:title')}</h1>
                    <p className="text-sm text-outline font-medium">{t('payroll:description')}</p>
                </div>
                <div className="flex flex-wrap gap-3">
                    {/* Bulk Payroll Button */}
                    <button
                        onClick={() => setShowBatchModal(true)}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-secondary/40 text-secondary rounded-lg text-xs font-bold hover:bg-secondary/5 shadow-sm transition-all"
                    >
                        <Users size={14} />
                        {t('payroll:run_bulk_payroll')}
                    </button>
                    {/* Single Payroll Button */}
                    <button
                        onClick={() => { setShowModal(true); setResultRecord(null); }}
                        className="flex items-center gap-2 px-4 py-2 bg-secondary text-white rounded-lg text-xs font-bold hover:bg-secondary-container shadow-sm transition-all"
                    >
                        <Play size={14} />
                        {t('payroll:run_payroll')} — {now.toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' })}
                    </button>
                </div>
            </div>

            {/* KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 lg:gap-5">
                {[
                    { icon: CircleDollarSign, label: t('payroll:total_net'), value: totalNetSalary, sub: `${payrollRecords.length} ${t('attendance:records')}`, dark: true },
                    { icon: CreditCard, label: t('payroll:total_deductions'), value: totalDeduction, sub: t('payroll:tax_insurance') },
                    { icon: Building, label: t('payroll:total_basic'), value: totalBasic, sub: t('payroll:before_allowances') },
                ].map((kpi, i) => (
                    <div key={i} className={cn(
                        'p-4 lg:p-5 rounded-xl border relative overflow-hidden group shadow-sm',
                        kpi.dark ? 'bg-primary-container border-primary-container shadow-primary-container/20' : 'bg-white border-outline-variant/30'
                    )}>
                        <kpi.icon className={cn('absolute -right-4 -bottom-4 w-24 h-24 group-hover:scale-110 transition-transform', kpi.dark ? 'text-white/10' : 'text-surface')} />
                        <p className={cn('text-[13px] font-semibold mb-1 relative z-10', kpi.dark ? 'text-white/80' : 'text-outline')}>{kpi.label}</p>
                        {isLoading ? <Loader2 className={cn('animate-spin mt-2', kpi.dark ? 'text-white/60' : 'text-outline-variant')} size={22} /> : (
                            <>
                                <h3 className={cn('text-xl lg:text-2xl tabular-nums tracking-tight font-extrabold mb-1 relative z-10 wrap-anywhere', kpi.dark ? 'text-white' : 'text-primary-container')}>{formatVND(kpi.value, dateLocale)}</h3>
                                <p className={cn('text-xs font-medium relative z-10', kpi.dark ? 'text-white/80' : 'text-outline')}>{kpi.sub}</p>
                            </>
                        )}
                    </div>
                ))}
            </div>

            {/* Table */}
            <div className="bg-white rounded-xl border border-outline-variant/30 shadow-sm overflow-hidden min-h-[400px] flex flex-col">
                <div className="px-6 py-4 border-b border-outline-variant/10 flex flex-wrap items-center justify-between gap-4 bg-surface/30">
                    <h2 className="text-sm font-black text-primary-container uppercase tracking-tight">{t('payroll:records_title')}</h2>
                    <div className="flex items-center gap-3">
                        <div className="relative">
                            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" size={14} />
                            <input type="text" placeholder={t('payroll:search_placeholder')} value={searchQuery}
                                onChange={e => setSearchQuery(e.target.value)}
                                className="h-8 pl-9 pr-3 text-xs bg-white border border-outline-variant/20 rounded-lg focus:outline-none focus:border-secondary w-48 shadow-sm"
                            />
                        </div>
                        <button
                            onClick={handleExportCSV}
                            title={t('payroll:export_csv_btn')}
                            className="h-8 w-8 bg-white border border-outline-variant/20 rounded-lg flex items-center justify-center text-outline hover:text-secondary shadow-sm transition-all"
                        >
                            <Download size={14} />
                        </button>
                    </div>
                </div>

                <div className="flex-1 overflow-x-auto">
                    <table className="records-table w-full min-w-[64rem] text-left">
                        <thead>
                            <tr className="bg-surface/50 border-b border-outline-variant/20">
                                {[t('common:employee'), t('payroll:period'), t('payroll:work_hours'), t('payroll:basic_salary'), t('payroll:ot_salary'), t('payroll:net_salary'), t('common:status'), t('payroll:generated'), ''].map(h => (
                                    <th key={h} className="px-4 py-3 text-[11px] font-bold text-outline uppercase tracking-wide">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-outline-variant/10 text-xs font-semibold text-primary-container">
                            {isLoading ? (
                                <tr><td colSpan={9} className="py-8 text-center"><Loader2 className="animate-spin text-secondary mx-auto" size={24} /></td></tr>
                            ) : filtered.length === 0 ? (
                                <tr><td colSpan={9} className="py-8 text-center text-outline">
                                    {searchQuery ? t('payroll:no_matching') : t('common:no_data')}
                                </td></tr>
                            ) : filtered.map((item) => (
                                <tr key={item._id} className="hover:bg-secondary/5 transition-colors group cursor-pointer"
                                    onClick={() => setSelectedItem(item)}>
                                    <td className="px-4 py-3.5">
                                        <div className="flex items-center gap-3">
                                            <div className="w-7 h-7 rounded-full bg-secondary/10 flex items-center justify-center text-[10px] text-secondary font-bold shrink-0">
                                                {item.employee_id?.full_name?.[0] || '?'}
                                            </div>
                                            <div>
                                                <p className="font-extrabold">{item.employee_id?.full_name || '—'}</p>
                                                <p className="text-[10px] text-outline font-mono">{item.employee_id?.employee_code || '—'}</p>
                                            </div>
                                        </div>
                                    </td>
                                    <td className="px-4 py-3.5 font-extrabold">
                                        {item.month && item.year ? new Date(item.year, item.month - 1).toLocaleDateString(dateLocale, { month: 'long', year: 'numeric' }) : '—'}
                                    </td>
                                    <td className="px-4 py-3.5 font-mono">
                                        {item.total_work_hours?.toFixed(1) || '0'}h
                                        {item.total_overtime_hours > 0 && <span className="ml-1 text-amber-600">(+{item.total_overtime_hours?.toFixed(1)}h OT)</span>}
                                    </td>
                                    <td className="px-4 py-3.5">{formatVND(item.basic_salary || 0, dateLocale)}</td>
                                    <td className="px-4 py-3.5 text-amber-600">{formatVND(item.overtime_salary || 0, dateLocale)}</td>
                                    <td className="px-4 py-3.5 font-black">{formatVND(item.net_salary || 0, dateLocale)}</td>
                                    <td className="px-4 py-3.5">
                                        <span className={cn('inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black uppercase tracking-wider border',
                                            item.status === 'Finalized' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' : 'bg-amber-50 text-amber-600 border-amber-100'
                                        )}>
                                            {item.status === 'Finalized' ? <Lock size={10} /> : <Clock size={10} />}
                                            {item.status === 'Finalized' ? t('payroll:status_finalized') : 'Draft'}
                                        </span>
                                    </td>
                                    <td className="px-4 py-3.5 text-outline italic">{item.generated_at ? new Date(item.generated_at).toLocaleDateString(dateLocale) : '—'}</td>
                                    <td className="px-4 py-3.5 text-right">
                                        <button
                                            onClick={e => { e.stopPropagation(); setSelectedItem(item); }}
                                            className="p-2 hover:bg-white rounded-lg text-outline shadow-sm border border-transparent hover:border-outline-variant/20 transition-all opacity-0 group-hover:opacity-100"
                                        >
                                            <MoreHorizontal size={16} />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {pagination && (
                    <Pagination
                        page={pagination.page}
                        limit={pagination.limit}
                        total={pagination.total}
                        totalPages={pagination.total_pages}
                        onPageChange={setPage}
                    />
                )}
            </div>

            {/* Run Single Payroll Modal */}
            {showModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto animate-in zoom-in-95 duration-200">
                        {/* Modal Header */}
                        <div className="sticky top-0 bg-white border-b border-outline-variant/10 px-6 py-4 flex items-center justify-between z-10">
                            <div>
                                <h2 className="text-lg font-extrabold text-primary-container">{t('payroll:run_engine')}</h2>
                                <p className="text-xs text-outline mt-0.5">{t('payroll:labor_code_notice')}</p>
                            </div>
                            <button onClick={() => setShowModal(false)} className="p-2 hover:bg-surface rounded-lg text-outline transition-colors">
                                <X size={18} />
                            </button>
                        </div>

                        <form onSubmit={handleRun} className="p-6 space-y-6">
                            {/* Basic */}
                            <div>
                                <p className="text-[10px] font-black text-secondary uppercase tracking-widest mb-3">{t('payroll:parameters')}</p>
                                <div className="grid grid-cols-2 gap-4">
                                    <div className="col-span-2">
                                        <FieldLabel>{t('common:employee')} *</FieldLabel>
                                        <SearchableSelect
                                            options={employees.map((emp) => ({ value: emp._id, label: `${emp.full_name} (${emp.employee_code})` }))}
                                            value={form.employee_id}
                                            onChange={val => setForm({ ...form, employee_id: val })}
                                            placeholder={t('payroll:select_employee')}
                                        />
                                    </div>
                                    <div>
                                        <FieldLabel>{t('payroll:month')} *</FieldLabel>
                                        <select value={form.month} onChange={e => setForm({ ...form, month: Number(e.target.value) })}
                                            className="w-full p-2 border border-outline-variant/30 rounded-lg text-sm focus:border-secondary focus:ring-1 focus:ring-secondary">
                                            {Array.from({ length: 12 }, (_, i) => i + 1).map(m => (
                                                <option key={m} value={m}>{new Date(2000, m - 1).toLocaleString(dateLocale, { month: 'long' })}</option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <FieldLabel>{t('payroll:year')} *</FieldLabel>
                                        <NumInput value={form.year} onChange={(v: number) => setForm({ ...form, year: v })} min={2020} max={2100} step={1} />
                                    </div>
                                    <div>
                                        <FieldLabel hint={t('payroll:std_month_hours_hint')}>{t('payroll:std_month_hours')}</FieldLabel>
                                        <NumInput value={form.standard_month_hours} onChange={(v: number) => setForm({ ...form, standard_month_hours: v })} min={1} step={1} />
                                    </div>
                                    <div>
                                        <FieldLabel hint={t('payroll:deduction_hint')}>{t('payroll:deduction_vnd')}</FieldLabel>
                                        <NumInput value={form.deduction} onChange={(v: number) => setForm({ ...form, deduction: v })} min={0} step={1000} />
                                    </div>
                                    <div className="col-span-2 flex items-center gap-3">
                                        <input type="checkbox" id="finalize" checked={form.finalize} onChange={e => setForm({ ...form, finalize: e.target.checked })}
                                            className="w-4 h-4 accent-secondary" />
                                        <label htmlFor="finalize" className="text-xs font-bold text-primary-container cursor-pointer">
                                            {t('payroll:mark_finalized')}
                                        </label>
                                    </div>
                                </div>
                            </div>

                            {/* Shift Time Config */}
                            <div>
                                <div className="flex items-center justify-between mb-3">
                                    <p className="text-[10px] font-black text-secondary uppercase tracking-widest">{t('payroll:shift_config')}</p>
                                    <button type="button" onClick={() => setEngineConfig({ ...DEFAULT_ENGINE_CONFIG })}
                                        className="text-[10px] text-outline hover:text-secondary font-bold">{t('payroll:reset_defaults')}</button>
                                </div>
                                <div className="grid grid-cols-2 gap-4 bg-surface/50 rounded-xl p-4 border border-outline-variant/10">
                                    <div>
                                        <FieldLabel hint={t('payroll:night_start_hint')}>{t('settings:night_start')}</FieldLabel>
                                        <NumInput value={engineConfig.nightStartHour} onChange={(v: number) => setEngineConfig({ ...engineConfig, nightStartHour: v })} min={0} max={23} step={1} />
                                    </div>
                                    <div>
                                        <FieldLabel hint={t('payroll:night_end_hint')}>{t('settings:night_end')}</FieldLabel>
                                        <NumInput value={engineConfig.nightEndHour} onChange={(v: number) => setEngineConfig({ ...engineConfig, nightEndHour: v })} min={0} max={23} step={1} />
                                    </div>
                                    <div>
                                        <FieldLabel hint={t('payroll:std_hours_day_hint')}>{t('settings:standard_hours')}/Day</FieldLabel>
                                        <NumInput value={engineConfig.standardHoursPerDay} onChange={(v: number) => setEngineConfig({ ...engineConfig, standardHoursPerDay: v })} min={1} max={24} step={0.5} />
                                    </div>
                                    <div />
                                    <div>
                                        <FieldLabel hint={t('payroll:day_break_hint')}>Day Break (minutes)</FieldLabel>
                                        <NumInput value={engineConfig.dayBreakMins} onChange={(v: number) => setEngineConfig({ ...engineConfig, dayBreakMins: v })} min={0} max={120} step={5} />
                                    </div>
                                    <div>
                                        <FieldLabel hint={t('payroll:night_break_hint')}>Night Break (minutes)</FieldLabel>
                                        <NumInput value={engineConfig.nightBreakMins} onChange={(v: number) => setEngineConfig({ ...engineConfig, nightBreakMins: v })} min={0} max={120} step={5} />
                                    </div>
                                </div>
                            </div>

                            {/* Rate Config – collapsible */}
                            <div>
                                <button type="button" onClick={() => setShowAdvanced(!showAdvanced)}
                                    className="flex items-center gap-2 text-[10px] font-black text-secondary uppercase tracking-widest mb-3 hover:text-secondary-container transition-colors">
                                    <Settings size={12} />
                                    {t('payroll:multipliers')}
                                    {showAdvanced ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                                </button>

                                {showAdvanced && (
                                    <div className="space-y-4">
                                        {(['Normal', 'Weekend', 'Holiday'] as const).map(type => (
                                            <div key={type} className="bg-surface/50 rounded-xl p-4 border border-outline-variant/10">
                                                <p className="text-[10px] font-black uppercase tracking-widest mb-3 text-primary-container">{type} Day</p>
                                                <div className="grid grid-cols-2 gap-3">
                                                    {([
                                                        { key: 'day_normal', label: 'Day Normal (×)' },
                                                        { key: 'night_normal', label: 'Night Normal (×)' },
                                                        { key: 'day_ot', label: 'Day OT (×)' },
                                                        { key: 'night_ot', label: 'Night OT (×)' },
                                                    ] as const).map(({ key, label }) => (
                                                        <div key={key}>
                                                            <FieldLabel>{label}</FieldLabel>
                                                            <NumInput
                                                                value={engineConfig.rates[type][key]}
                                                                onChange={(v: number) => setRate(type, key, v)}
                                                                min={0.5} step={0.05}
                                                            />
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Statutory Deductions Checkbox */}
                            <div className="flex items-center gap-2.5 p-3 bg-surface/50 rounded-xl border border-outline-variant/10 text-xs">
                                <input
                                    type="checkbox"
                                    id="include_statutory_deductions"
                                    checked={form.include_statutory_deductions}
                                    onChange={(e) => setForm({ ...form, include_statutory_deductions: e.target.checked })}
                                    className="rounded border-outline-variant/30 text-secondary focus:ring-secondary cursor-pointer"
                                />
                                <label htmlFor="include_statutory_deductions" className="cursor-pointer font-bold text-primary-container text-xs">
                                    {t('payroll:statutory_auto_deduct_notice')}
                                </label>
                            </div>

                            {/* Result Preview */}
                            {resultRecord && (
                                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3">
                                    <p className="text-[10px] font-black text-emerald-700 uppercase tracking-widest">✓ {t('payroll:result')}</p>
                                    <div className="grid grid-cols-2 gap-2 text-xs">
                                        {[
                                            [t('payroll:basic_salary'), formatVND(resultRecord.basic_salary, dateLocale)],
                                            [t('payroll:allowance'), formatVND(resultRecord.allowance, dateLocale)],
                                            [t('payroll:ot_salary'), formatVND(resultRecord.overtime_salary, dateLocale)],
                                            ...(resultRecord.night_allowance ? [[t('payroll:night_allowance_rate'), formatVND(resultRecord.night_allowance, dateLocale)]] : []),
                                            ...(resultRecord.gross_salary ? [[t('payroll:gross_salary_item'), formatVND(resultRecord.gross_salary, dateLocale)]] : []),
                                            [t('common:deduction'), formatVND(resultRecord.deduction, dateLocale)],
                                            [t('payroll:net_salary'), formatVND(resultRecord.net_salary, dateLocale)],
                                            [t('common:status'), resultRecord.status],
                                        ].map(([label, val]) => (
                                            <div key={label} className="flex justify-between">
                                                <span className="text-emerald-700 font-bold">{label}:</span>
                                                <span className="font-extrabold text-emerald-900">{val}</span>
                                            </div>
                                        ))}
                                    </div>

                                    {/* Statutory Deductions Breakdown Preview */}
                                    {resultRecord.calculation_details?.statutory_insurance && (resultRecord.insurance_deduction > 0 || resultRecord.tax_deduction > 0) && (
                                        <div className="p-2.5 bg-white/70 rounded-lg border border-emerald-200/60 text-[11px] space-y-1">
                                            <div className="flex justify-between text-emerald-800 font-bold">
                                                <span>{isVi ? 'Trích nộp BHXH, BHYT, BHTN (10.5%):' : 'Statutory Insurance (10.5%):'}</span>
                                                <span>{formatVND(resultRecord.calculation_details.statutory_insurance.total_insurance, dateLocale)}</span>
                                            </div>
                                            {resultRecord.calculation_details?.pit_tax && (
                                                <div className="flex justify-between text-emerald-800 font-bold">
                                                    <span>{t('payroll:progressive_tax')}:</span>
                                                    <span>{formatVND(resultRecord.tax_deduction, dateLocale)}</span>
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    {/* Bank payout info */}
                                    {resultRecord.calculation_details?.bank_payout && (
                                        <div className="p-2.5 bg-blue-50/80 rounded-lg border border-blue-200 text-xs flex items-center justify-between">
                                            <div>
                                                <span className="font-bold text-blue-900 block text-[11px]">
                                                    {isVi ? 'Chuyển khoản: ' : 'Bank Transfer: '}{resultRecord.calculation_details.bank_payout.bank_name} ({resultRecord.calculation_details.bank_payout.account_number_masked})
                                                </span>
                                                <span className="text-[10px] text-blue-700">
                                                    {isVi ? 'Chủ TK: ' : 'Account Holder: '}{resultRecord.calculation_details.bank_payout.account_holder_name} • {resultRecord.calculation_details.bank_payout.encryption_algorithm}
                                                </span>
                                            </div>
                                            <span className="text-[10px] font-black text-blue-800 uppercase px-2 py-0.5 bg-blue-100 rounded">{t('payroll:ready_badge')}</span>
                                        </div>
                                    )}

                                    {resultRecord.calculation_details?.engine_breakdown?.length > 0 && (
                                        <div className="border-t border-emerald-200 pt-3">
                                            <p className="text-[10px] font-black text-emerald-700 uppercase tracking-widest mb-2">{t('payroll:breakdown')}</p>
                                            <div className="space-y-1">
                                                {resultRecord.calculation_details.engine_breakdown.map((b, i: number) => (
                                                    <div key={i} className="flex justify-between text-[11px]">
                                                        <span className="text-emerald-700">{b.description} ({b.hours}h × {b.multiplier}×)</span>
                                                        <span className="font-extrabold text-emerald-900">{formatVND(b.amount, dateLocale)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Actions */}
                            <div className="flex justify-end gap-3 pt-2 border-t border-outline-variant/10">
                                <button type="button" onClick={() => setShowModal(false)}
                                    className="px-4 py-2 border border-outline-variant/30 text-outline hover:bg-surface rounded-lg text-xs font-bold transition-colors">
                                    {t('common:cancel')}
                                </button>
                                <button type="submit" disabled={generatePayroll.isPending}
                                    className="px-6 py-2 bg-secondary text-white hover:bg-secondary-container rounded-lg text-xs font-bold flex items-center gap-2 transition-colors disabled:opacity-50">
                                    {generatePayroll.isPending ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
                                    {generatePayroll.isPending ? t('payroll:calculating') : t('payroll:generate_button')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Batch Payroll Modal */}
            {showBatchModal && (
                <BatchPayrollModal
                    onClose={() => setShowBatchModal(false)}
                    dateLocale={dateLocale}
                />
            )}

            {/* Detail Drawer */}
            {selectedItem && (
                <PayrollDetailDrawer
                    item={selectedItem}
                    onClose={() => setSelectedItem(null)}
                    dateLocale={dateLocale}
                    onFinalize={handleFinalize}
                    onDelete={handleDelete}
                    finalizing={finalizePayroll.isPending}
                    deleting={deletePayroll.isPending}
                />
            )}
        </div>
    );
}
