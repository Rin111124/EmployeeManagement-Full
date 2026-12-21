import type { Contract } from '@/types/records';
import { asApiError } from '@/lib/apiError';
import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
    Briefcase, FileText, Search, Plus,
    AlertCircle, Clock,
    Loader2,
    Download,
    ChevronRight, X, Edit2, Trash2,
    FileCheck, PenTool, History, Printer, Layout,
    Eye, XCircle
} from 'lucide-react';
import {
    useContracts, useCreateContract,
    useUpdateContract, useUpdateContractStatus, useDeleteContract, useGenerateHtmlContract,
    downloadContractMarkdown, fetchContractHtml
} from '../hooks/useContracts';
import { useContractTemplates } from '../hooks/useContractTemplates';
import { cn } from '../lib/utils';
import toast from '../lib/toast';
import { useEmployees } from '../features/employees/hooks/useEmployees';
import { useTranslation } from 'react-i18next';
import Pagination from '../components/ui/Pagination';
import SearchableSelect from '../components/ui/SearchableSelect';

export default function Contracts() {
    const navigate = useNavigate();
    const { t, i18n } = useTranslation();
    const isVi = i18n.language === 'vi';
    const dateLocale = isVi ? 'vi-VN' : 'en-US';
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [page, setPage] = useState(1);
    const limit = 20;

    const { data: contractsRes, isLoading } = useContracts({
        search,
        status: statusFilter || undefined,
        type: typeFilter || undefined,
        page,
        limit
    });
    const contracts: Contract[] = contractsRes?.items || [];
    const pagination = contractsRes?.pagination;

    const { data: allContractsRes } = useContracts({ limit: 1000 }); // Dùng để tính stats & export toàn bộ
    const allContracts: Contract[] = allContractsRes?.items || [];
    const { generateUrl } = useGenerateHtmlContract();
    const createContract = useCreateContract();
    const updateContract = useUpdateContract();
    const updateStatus = useUpdateContractStatus();
    const deleteContract = useDeleteContract();
    const { data: employeesData } = useEmployees({ limit: 1000 });
    const employees = Array.isArray(employeesData) ? employeesData : employeesData?.items || [];

    const [downloadingId, setDownloadingId] = useState<string | null>(null);
    const [previewModal, setPreviewModal] = useState<{ id: string; html: string; loading: boolean } | null>(null);
    const [viewingContract, setViewingContract] = useState<Contract | null>(null);
    const viewedEmployee = typeof viewingContract?.employee_id === 'object' ? viewingContract.employee_id : null;
    const { data: templates = [] } = useContractTemplates();
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingContract, setEditingContract] = useState<Contract | null>(null);
    const [formData, setFormData] = useState({
        employee_id: '',
        type: 'Probation',
        template_id: '',
        start_date: '',
        end_date: '',
        base_salary: '',
        allowances: [] as { name: string, amount: string }[]
    });
    const printRef = React.useRef<HTMLIFrameElement>(null);

    const contractTypeLabels: Record<string, string> = {
        Probation: t('contractsPage:type_probation') || 'Thử việc',
        'Fixed-term': t('contractsPage:type_fixed_term') || 'Xác định thời hạn',
        Indefinite: t('contractsPage:type_indefinite') || 'Không xác định thời hạn',
        Freelance: t('contractsPage:type_freelance') || 'Tự do / Khoán việc',
    };

    const contractStatusLabels: Record<string, string> = {
        Draft: t('contractsPage:status_draft') || 'Bản nháp',
        Pending: t('common:pending') || 'Chờ duyệt',
        Approved: t('common:approved') || 'Đã duyệt',
        Signed: t('contractsPage:status_signed') || 'Đã ký kết',
        Terminated: t('employees:terminated') || 'Đã chấm dứt',
    };

    const handleGenerate = async (id: string) => {
        setPreviewModal({ id, html: '', loading: true });
        try {
            const html = await fetchContractHtml(id);
            setPreviewModal({ id, html, loading: false });
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.data?.message || err?.message || t('common:error_occurred'));
            setPreviewModal(null);
        }
    };

    const handleDownloadMarkdown = async (id?: string) => {
        const targetId = id || previewModal?.id;
        if (!targetId) return;
        setDownloadingId(targetId);
        try {
            const filename = await downloadContractMarkdown(targetId);
            toast(t('contractsPage:download_md_success').replace('{name}', filename));
        } catch (cause) {
            const err = asApiError(cause);
            toast(err?.response?.data?.message || err?.message || t('common:error_occurred'));
        } finally {
            setDownloadingId(null);
        }
    };

    const resetForm = () => {
        setFormData({
            employee_id: '',
            type: 'Probation',
            template_id: '',
            start_date: '',
            end_date: '',
            base_salary: '',
            allowances: []
        });
        setEditingContract(null);
    };

    const handleOpenModal = (contract?: Contract) => {
        if (contract) {
            setEditingContract(contract);
            setFormData({
                employee_id: typeof contract.employee_id === 'string' ? contract.employee_id : contract.employee_id?._id,
                type: contract.type,
                template_id: typeof contract.template_id === 'string' ? contract.template_id : contract.template_id?._id || '',
                start_date: contract.start_date ? new Date(contract.start_date).toISOString().split('T')[0] : '',
                end_date: contract.end_date ? new Date(contract.end_date).toISOString().split('T')[0] : '',
                base_salary: contract.base_salary?.toString() || '',
                allowances: (contract.allowances || []).map((a) => ({
                    name: a.name,
                    amount: a.amount?.toString() || '0'
                }))
            });
        } else {
            resetForm();
        }
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!formData.employee_id) {
            toast(t('contractsPage:select_employee') || 'Please select an employee');
            return;
        }

        // Normalize payload
        const payload = {
            ...formData,
            template_id: formData.template_id || null,
            end_date: formData.end_date || null,
            base_salary: Number(formData.base_salary),
            allowances: formData.allowances.map(a => ({ ...a, amount: Number(a.amount) }))
        };

        try {
            if (editingContract) {
                await updateContract.mutateAsync({ id: editingContract._id, payload });
            } else {
                await createContract.mutateAsync(payload);
            }
            setIsModalOpen(false);
            resetForm();
        } catch (cause) {
            const err = asApiError(cause);
            const data = err.response?.data || err.response || err.data;
            if (data?.details && Array.isArray(data.details)) {
                const messages = data.details.map((d) => `${d.field ? d.field + ': ' : ''}${d.message}`).join('\n');
                toast(`${data.message || 'Validation failed'}:\n${messages}`);
            } else if (data?.message || err?.message) {
                toast(data?.message || err?.message);
            } else {
                toast(t('common:error_occurred'));
            }
        }
    };

    const handleDeleteContract = async (c: Contract) => {
        if (['Signed', 'Terminated'].includes(c.status)) {
            toast(t('contractsPage:cannot_delete_signed'));
            return;
        }
        const empName = (typeof c.employee_id === 'object' && c.employee_id?.full_name) || (isVi ? 'nhân viên' : 'employee');
        if (window.confirm(t('contractsPage:delete_confirm_single').replace('{name}', empName))) {
            try {
                await deleteContract.mutateAsync(c._id);
                if (viewingContract?._id === c._id) setViewingContract(null);
                toast(t('contractsPage:deleted_success'));
            } catch (cause) {
                const err = asApiError(cause);
                toast(err?.response?.data?.message || t('common:error_occurred'));
            }
        }
    };

    const handleTerminateContract = async (c: Contract) => {
        const empName = (typeof c.employee_id === 'object' && c.employee_id?.full_name) || (isVi ? 'nhân viên' : 'employee');
        if (window.confirm(t('contractsPage:terminate_confirm_single').replace('{name}', empName))) {
            try {
                await updateStatus.mutateAsync({ id: c._id, status: 'Terminated' });
                if (viewingContract?._id === c._id) {
                    setViewingContract({ ...viewingContract, status: 'Terminated' });
                }
                toast(t('contractsPage:terminated_success'));
            } catch (cause) {
                const err = asApiError(cause);
                toast(err?.response?.data?.message || t('common:error_occurred'));
            }
        }
    };

    const handleExportCSV = () => {
        const listToExport = allContracts.length > 0 ? allContracts : contracts;
        if (listToExport.length === 0) {
            toast(t('common:no_data') || t('common:no_export_data'));
            return;
        }

        const headers = isVi ? [
            'Mã nhân viên',
            'Họ và tên',
            'Phòng ban',
            'Chức vụ',
            'Loại hợp đồng',
            'Ngày bắt đầu',
            'Ngày kết thúc',
            'Lương cơ bản (VND)',
            'Tổng phụ cấp (VND)',
            'Trạng thái',
            'Mẫu văn bản',
            'Ngày tạo'
        ] : [
            'Employee Code',
            'Full Name',
            'Department',
            'Position',
            'Contract Type',
            'Start Date',
            'End Date',
            'Base Salary (VND)',
            'Total Allowances (VND)',
            'Status',
            'Template',
            'Created Date'
        ];

        const escapeCsv = (val: unknown) => {
            if (val === undefined || val === null) return '""';
            const str = String(val).replace(/"/g, '""');
            return `"${str}"`;
        };

        const rows = listToExport.map((c) => {
            const emp = typeof c.employee_id === 'object' ? c.employee_id : null;
            const totalAllowance = (c.allowances || []).reduce((sum: number, a) => sum + (Number(a.amount) || 0), 0);
            return [
                escapeCsv(emp?.employee_code || ''),
                escapeCsv(emp?.full_name || ''),
                escapeCsv(emp?.department || ''),
                escapeCsv(emp?.position || ''),
                escapeCsv(contractTypeLabels[c.type] || c.type || ''),
                escapeCsv(c.start_date ? new Date(c.start_date).toLocaleDateString(dateLocale) : ''),
                escapeCsv(c.end_date ? new Date(c.end_date).toLocaleDateString(dateLocale) : (isVi ? 'Không thời hạn' : 'Indefinite')),
                escapeCsv(c.base_salary || 0),
                escapeCsv(totalAllowance),
                escapeCsv(contractStatusLabels[c.status] || c.status || ''),
                escapeCsv((typeof c.template_id === 'object' && c.template_id?.name) || (isVi ? 'Mặc định song ngữ' : 'Default bilingual')),
                escapeCsv(c.createdAt ? new Date(c.createdAt).toLocaleDateString(dateLocale) : '')
            ].join(',');
        });

        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.setAttribute('download', `contracts_${new Date().toISOString().slice(0, 10)}.csv`);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        toast(t('common:export_csv_success'));
    };

    const addAllowance = () => {
        setFormData(prev => ({
            ...prev,
            allowances: [...prev.allowances, { name: 'Other', amount: '0' }]
        }));
    };

    const removeAllowance = (index: number) => {
        setFormData(prev => ({
            ...prev,
            allowances: prev.allowances.filter((_, i) => i !== index)
        }));
    };

    // Tính stats trên toàn bộ danh sách (allContracts) để đảm bảo độ chính xác
    const sourceForStats = allContracts.length > 0 ? allContracts : contracts;

    const expiringSoon = sourceForStats.filter((c) => {
        if (!c.end_date || c.status === 'Terminated') return false;
        const diff = new Date(c.end_date).getTime() - new Date().getTime();
        return diff > 0 && diff < 30 * 24 * 60 * 60 * 1000; // 30 days
    });

    const expired = sourceForStats.filter((c) => {
        if (c.status === 'Terminated') return true;
        if (!c.end_date) return false;
        return new Date(c.end_date) < new Date();
    });

    const activeCount = sourceForStats.filter((c) => {
        if (c.status === 'Terminated') return false;
        if (c.end_date && new Date(c.end_date) < new Date()) return false;
        return ['Approved', 'Signed'].includes(c.status);
    }).length;

    return (
        <div className="space-y-7 animate-in fade-in duration-500">
            {/* Header */}
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-extrabold text-primary-container tracking-tight">{t('contractsPage:title')}</h1>
                    <p className="text-sm text-outline font-medium mt-0.5">{t('contractsPage:description')}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        onClick={() => navigate('/contract-templates')}
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-outline-variant/40 rounded-xl text-xs font-bold text-secondary hover:bg-surface transition-colors shadow-sm"
                    >
                        <Layout size={14} /> {t('contractsPage:manage_templates')}
                    </button>
                    <button
                        onClick={handleExportCSV}
                        title="Xuất dữ liệu toàn bộ hợp đồng ra định dạng CSV"
                        className="flex items-center gap-2 px-4 py-2 bg-white border border-outline-variant/40 rounded-xl text-xs font-bold text-primary-container hover:bg-surface transition-colors shadow-sm active:scale-95"
                    >
                        <Download size={14} /> {t('employees:export_csv')}
                    </button>
                    <button
                        onClick={() => handleOpenModal()}
                        className="flex items-center gap-2 px-4 h-10 bg-secondary text-white rounded-lg text-[13px] font-bold hover:bg-secondary-container transition-all shadow-sm active:scale-95"
                    >
                        <Plus size={14} /> {t('contractsPage:new_contract')}
                    </button>
                </div>
            </div>

            {/* Stats Row */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-white p-5 rounded-2xl border border-outline-variant/30 shadow-sm flex items-center gap-4 border-l-4 border-l-indigo-500">
                    <div className="p-3 bg-indigo-50 text-indigo-600 rounded-xl">
                        <Briefcase size={22} />
                    </div>
                    <div>
                        <p className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:total_active')}</p>
                        <h3 className="text-xl font-black text-primary-container">{activeCount}</h3>
                        <span className="text-[10px] text-outline font-semibold">Hợp đồng đã duyệt / có hiệu lực</span>
                    </div>
                </div>
                <div className="bg-white p-5 rounded-2xl border border-outline-variant/30 shadow-sm flex items-center gap-4 border-l-4 border-l-amber-400">
                    <div className="p-3 bg-amber-50 text-amber-600 rounded-xl">
                        <Clock size={22} />
                    </div>
                    <div>
                        <p className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:expiring_soon')}</p>
                        <h3 className="text-xl font-black text-amber-600">{expiringSoon.length}</h3>
                        <span className="text-[10px] text-outline font-semibold">Hết hạn trong vòng 30 ngày tới</span>
                    </div>
                </div>
                <div className="bg-white p-5 rounded-2xl border border-outline-variant/30 shadow-sm flex items-center gap-4 border-l-4 border-l-rose-400">
                    <div className="p-3 bg-rose-50 text-rose-600 rounded-xl">
                        <AlertCircle size={22} />
                    </div>
                    <div>
                        <p className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:expired')}</p>
                        <h3 className="text-xl font-black text-rose-600">{expired.length}</h3>
                        <span className="text-[10px] text-outline font-semibold">Đã quá hạn hoặc đã chấm dứt</span>
                    </div>
                </div>
            </div>

            {/* Main Content */}
            <div className="bg-white rounded-3xl border border-outline-variant/30 shadow-sm overflow-hidden flex flex-col">
                <div className="px-6 py-5 border-b border-outline-variant/10 flex flex-col sm:flex-row justify-between items-center gap-4">
                    <div className="relative w-full sm:w-80">
                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-outline" size={16} />
                        <input
                            type="text"
                            placeholder={t('contractsPage:search_placeholder')}
                            className="w-full pl-10 pr-4 py-2 bg-surface rounded-xl border border-outline-variant/20 text-xs font-medium focus:outline-none focus:border-secondary/50 transition-colors"
                            value={search}
                            onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                        />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        {/* Status Filter */}
                        <select
                            className="h-9 px-3 bg-surface border border-outline-variant/20 rounded-xl text-[10px] font-black text-outline uppercase tracking-widest focus:outline-none focus:border-secondary/50"
                            value={statusFilter}
                            onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                        >
                            <option value="">{t('employees:all_status')}</option>
                            <option value="Draft">{t('contractsPage:status_draft')}</option>
                            <option value="Pending">{t('common:pending')}</option>
                            <option value="Approved">{t('common:approved')}</option>
                            <option value="Signed">{t('contractsPage:status_signed')}</option>
                            <option value="Terminated">{t('employees:terminated')}</option>
                        </select>

                        {/* Contract Type Filter */}
                        <select
                            className="h-9 px-3 bg-surface border border-outline-variant/20 rounded-xl text-[10px] font-black text-outline uppercase tracking-widest focus:outline-none focus:border-secondary/50"
                            value={typeFilter}
                            onChange={(e) => { setTypeFilter(e.target.value); setPage(1); }}
                        >
                            <option value="">Tất cả loại HĐ</option>
                            <option value="Probation">{t('contractsPage:type_probation')}</option>
                            <option value="Fixed-term">{t('contractsPage:type_fixed_term')}</option>
                            <option value="Indefinite">{t('contractsPage:type_indefinite')}</option>
                            <option value="Freelance">{t('contractsPage:type_freelance')}</option>
                        </select>

                        <span className="px-3 py-1 bg-surface text-[10px] font-black text-outline uppercase tracking-widest rounded-lg border border-outline-variant/20">
                            {t('contractsPage:sort_newest_first')}
                        </span>
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="records-table w-full min-w-[58rem] text-left text-[13px]">
                        <thead>
                            <tr className="bg-surface/40 border-b border-outline-variant/10 text-outline">
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider">{t('common:employee')}</th>
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider">{t('contractsPage:contract_type')}</th>
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider">{t('contractsPage:duration')}</th>
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider">{t('contractsPage:gross_salary')}</th>
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider">{t('common:status')}</th>
                                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-wider text-right">Thao tác</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-outline-variant/10 font-semibold">
                            {isLoading ? (
                                <tr>
                                    <td colSpan={6} className="px-6 py-20 text-center">
                                        <Loader2 className="animate-spin text-secondary mx-auto" size={24} />
                                    </td>
                                </tr>
                            ) : contracts.length === 0 ? (
                                <tr>
                                    <td colSpan={6} className="px-6 py-20 text-center text-outline">{t('employees:no_contracts')}</td>
                                </tr>
                            ) : contracts.map((c) => {
                                const rowEmployee = typeof c.employee_id === 'object' ? c.employee_id : null;
                                const isExpiring = expiringSoon.some(ec => ec._id === c._id);
                                const isExpired = c.status === 'Terminated' || (c.end_date && new Date(c.end_date) < new Date());

                                return (
                                    <tr
                                        key={c._id}
                                        onClick={() => setViewingContract(c)}
                                        className="hover:bg-surface/60 transition-colors group cursor-pointer"
                                    >
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-full bg-indigo-50 flex items-center justify-center text-[10px] text-indigo-600 font-black shrink-0">
                                                    {rowEmployee?.full_name?.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?'}
                                                </div>
                                                <div>
                                                    <p className="font-extrabold text-primary-container">{rowEmployee?.full_name || '—'}</p>
                                                    <p className="text-[10px] text-outline font-mono uppercase tracking-tighter">{rowEmployee?.employee_code || '—'}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className="px-2.5 py-1 bg-violet-50 text-violet-700 rounded-lg text-[9px] font-black uppercase tracking-widest border border-violet-100">
                                                {contractTypeLabels[c.type] || c.type}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-2">
                                                <div className="text-primary-container">
                                                    <p className="font-black tracking-tight">{new Date(c.start_date).toLocaleDateString('vi-VN')}</p>
                                                    <p className="text-[9px] text-outline uppercase font-bold">{t('contractsPage:start')}</p>
                                                </div>
                                                <ChevronRight size={12} className="text-outline/30" />
                                                <div className={cn(isExpired ? 'text-rose-500' : isExpiring ? 'text-amber-600' : 'text-primary-container')}>
                                                    <p className="font-black tracking-tight">{c.end_date ? new Date(c.end_date).toLocaleDateString('vi-VN') : t('employees:open_ended')}</p>
                                                    <p className="text-[9px] text-outline uppercase font-bold">{t('contractsPage:end')}</p>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 font-black text-primary-container">
                                            {new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(c.base_salary || 0)}
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className={cn(
                                                'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black border',
                                                c.status === 'Draft' ? 'bg-slate-50 text-slate-500 border-slate-100' :
                                                c.status === 'Pending' ? 'bg-amber-50 text-amber-600 border-amber-100' :
                                                c.status === 'Approved' ? 'bg-indigo-50 text-indigo-600 border-indigo-100' :
                                                c.status === 'Signed' ? 'bg-emerald-50 text-emerald-600 border-emerald-100' :
                                                'bg-rose-50 text-rose-600 border-rose-100'
                                            )}>
                                                {contractStatusLabels[c.status || 'Draft'] || c.status || t('contractsPage:status_draft')}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                                            <div className="flex justify-end items-center gap-1">
                                                {/* Status transition actions */}
                                                {c.status === 'Draft' && (
                                                    <button
                                                        onClick={() => updateStatus.mutate({ id: c._id, status: 'Pending' })}
                                                        title={t('contractsPage:submit_for_approval')}
                                                        className="p-1.5 text-outline hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all"
                                                    >
                                                        <History size={16} />
                                                    </button>
                                                )}
                                                {c.status === 'Pending' && (
                                                    <button
                                                        onClick={() => updateStatus.mutate({ id: c._id, status: 'Approved' })}
                                                        title={t('contractsPage:approve_contract')}
                                                        className="p-1.5 text-outline hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                                                    >
                                                        <FileCheck size={16} />
                                                    </button>
                                                )}
                                                {c.status === 'Approved' && (
                                                    <button
                                                        onClick={() => updateStatus.mutate({ id: c._id, status: 'Signed' })}
                                                        title={t('contractsPage:mark_as_signed')}
                                                        className="p-1.5 text-outline hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                                    >
                                                        <PenTool size={16} />
                                                    </button>
                                                )}
                                                {c.status === 'Signed' && (
                                                    <button
                                                        onClick={() => handleTerminateContract(c)}
                                                        title="Chấm dứt hiệu lực hợp đồng"
                                                        className="p-1.5 text-outline hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                                                    >
                                                        <XCircle size={16} />
                                                    </button>
                                                )}

                                                {/* Edit Contract */}
                                                {['Draft', 'Pending', 'Approved'].includes(c.status) && (
                                                    <button
                                                        onClick={() => handleOpenModal(c)}
                                                        title={t('contractsPage:edit_contract')}
                                                        className="p-1.5 text-outline hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-all"
                                                    >
                                                        <Edit2 size={16} />
                                                    </button>
                                                )}

                                                {/* Download Markdown */}
                                                <button
                                                    onClick={() => handleDownloadMarkdown(c._id)}
                                                    disabled={downloadingId === c._id}
                                                    title="Tải văn bản hợp đồng Markdown (.md)"
                                                    className="p-1.5 text-outline hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all disabled:opacity-50"
                                                >
                                                    {downloadingId === c._id ? <Loader2 size={16} className="animate-spin text-indigo-600" /> : <Download size={16} />}
                                                </button>

                                                {/* Preview Document */}
                                                <button
                                                    onClick={() => handleGenerate(c._id)}
                                                    title={t('contractsPage:generate_legal_document')}
                                                    className="p-1.5 text-outline hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-all"
                                                >
                                                    <FileText size={16} />
                                                </button>

                                                {/* Print Document in new tab */}
                                                <button
                                                    onClick={() => window.open(generateUrl(c._id), '_blank')}
                                                    title={t('contractsPage:professional_print')}
                                                    className="p-1.5 text-outline hover:text-emerald-600 hover:bg-emerald-50 rounded-lg transition-all"
                                                >
                                                    <Printer size={16} />
                                                </button>

                                                {/* View Detail Modal */}
                                                <button
                                                    onClick={() => setViewingContract(c)}
                                                    title="Xem chi tiết hợp đồng"
                                                    className="p-1.5 text-outline hover:text-secondary hover:bg-secondary/10 rounded-lg transition-all"
                                                >
                                                    <Eye size={16} />
                                                </button>

                                                {/* Delete Contract (Only Draft or Pending) */}
                                                {['Draft', 'Pending'].includes(c.status) && (
                                                    <button
                                                        onClick={() => handleDeleteContract(c)}
                                                        title="Xóa hợp đồng (Chỉ áp dụng cho bản nháp/chờ duyệt)"
                                                        className="p-1.5 text-outline hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all"
                                                    >
                                                        <Trash2 size={16} />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>

                {pagination && (
                    <Pagination
                        page={pagination.page}
                        limit={pagination.limit}
                        total={pagination.total}
                        totalPages={pagination.total_pages}
                        onPageChange={(p) => setPage(p)}
                    />
                )}
            </div>

            {/* Contract Detail Modal */}
            {viewingContract && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-in fade-in duration-200">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col">
                        <div className="px-6 py-4 border-b border-outline-variant/10 flex items-center justify-between bg-surface/30">
                            <div className="flex items-center gap-3">
                                <div className="p-2.5 bg-primary-container text-white rounded-xl">
                                    <Briefcase size={20} />
                                </div>
                                <div>
                                    <h2 className="text-lg font-black text-primary-container tracking-tight">{t('contractsPage:contract_details')}</h2>
                                    <p className="text-xs text-outline font-mono">
                                        Mã NV: {viewedEmployee?.employee_code || '—'}
                                    </p>
                                </div>
                            </div>
                            <button onClick={() => setViewingContract(null)} className="p-2 hover:bg-surface rounded-lg text-outline">
                                <X size={20} />
                            </button>
                        </div>

                        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
                            {/* Employee header strip */}
                            <div className="p-4 rounded-2xl bg-surface/50 border border-outline-variant/15 flex items-center justify-between">
                                <div className="flex items-center gap-3">
                                    <div className="w-12 h-12 rounded-2xl bg-secondary/15 text-secondary flex items-center justify-center text-base font-black">
                                        {viewedEmployee?.full_name?.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase() || 'NV'}
                                    </div>
                                    <div>
                                        <h3 className="font-extrabold text-base text-primary-container">{viewedEmployee?.full_name || '—'}</h3>
                                        <p className="text-xs text-outline font-medium mt-0.5">
                                            {viewedEmployee?.department || 'Chưa phân bổ'} • {viewedEmployee?.position || 'Nhân viên'}
                                        </p>
                                    </div>
                                </div>
                                <span className={cn(
                                    'px-3 py-1 rounded-full text-xs font-black border',
                                    viewingContract.status === 'Draft' ? 'bg-slate-50 text-slate-600 border-slate-200' :
                                    viewingContract.status === 'Pending' ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                    viewingContract.status === 'Approved' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                                    viewingContract.status === 'Signed' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                    'bg-rose-50 text-rose-700 border-rose-200'
                                )}>
                                    {contractStatusLabels[viewingContract.status] || viewingContract.status}
                                </span>
                            </div>

                            {/* Terms Grid */}
                            <div className="grid grid-cols-2 gap-4">
                                <div className="p-3.5 bg-surface/30 rounded-xl border border-outline-variant/10">
                                    <p className="text-[10px] font-black text-outline uppercase tracking-wider">{t('contractsPage:contract_type')}</p>
                                    <p className="text-sm font-black text-primary-container mt-1">
                                        {contractTypeLabels[viewingContract.type] || viewingContract.type}
                                    </p>
                                </div>
                                <div className="p-3.5 bg-surface/30 rounded-xl border border-outline-variant/10">
                                    <p className="text-[10px] font-black text-outline uppercase tracking-wider">{t('contractsPage:applicable_template')}</p>
                                    <p className="text-sm font-bold text-primary-container mt-1">
                                        {(typeof viewingContract.template_id === 'object' && viewingContract.template_id?.name) || t('contractsPage:default_template')}
                                    </p>
                                </div>
                                <div className="p-3.5 bg-surface/30 rounded-xl border border-outline-variant/10">
                                    <p className="text-[10px] font-black text-outline uppercase tracking-wider">{t('contractsPage:start_effective_date')}</p>
                                    <p className="text-sm font-black text-primary-container mt-1">
                                        {viewingContract.start_date ? new Date(viewingContract.start_date).toLocaleDateString('vi-VN') : '—'}
                                    </p>
                                </div>
                                <div className="p-3.5 bg-surface/30 rounded-xl border border-outline-variant/10">
                                    <p className="text-[10px] font-black text-outline uppercase tracking-wider">{t('contractsPage:end_effective_date')}</p>
                                    <p className="text-sm font-black text-primary-container mt-1">
                                        {viewingContract.end_date ? new Date(viewingContract.end_date).toLocaleDateString('vi-VN') : t('contractsPage:indefinite_duration')}
                                    </p>
                                </div>
                            </div>

                            {/* Salary & Allowances */}
                            <div className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-2xl space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-black text-emerald-900 uppercase tracking-wider">{t('contractsPage:base_salary')}</span>
                                    <span className="text-lg font-black text-emerald-700">
                                        {new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(viewingContract.base_salary || 0)}
                                    </span>
                                </div>

                                {viewingContract.allowances && viewingContract.allowances.length > 0 && (
                                    <div className="pt-2 border-t border-emerald-200 space-y-2">
                                        <p className="text-[10px] font-black text-emerald-800 uppercase tracking-widest">{t('contractsPage:attached_allowances')}</p>
                                        <div className="grid grid-cols-2 gap-2">
                                            {viewingContract.allowances.map((a, i: number) => (
                                                <div key={i} className="flex justify-between items-center bg-white/80 p-2 rounded-lg border border-emerald-100 text-xs">
                                                    <span className="text-emerald-950 font-bold">{a.name}</span>
                                                    <span className="font-extrabold text-emerald-700">
                                                        {new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(a.amount || 0)}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Status transitions control */}
                            <div className="p-4 rounded-xl border border-outline-variant/20 bg-surface/20 space-y-3">
                                <p className="text-[10px] font-black text-outline uppercase tracking-wider">{t('contractsPage:approval_workflow')}</p>
                                <div className="flex flex-wrap gap-2">
                                    {viewingContract.status === 'Draft' && (
                                        <button
                                            onClick={async () => {
                                                await updateStatus.mutateAsync({ id: viewingContract._id, status: 'Pending' });
                                                setViewingContract({ ...viewingContract, status: 'Pending' });
                                                toast(t('contractsPage:sent_approval_success'));
                                            }}
                                            className="flex items-center gap-2 px-3 py-1.5 bg-amber-500 text-white rounded-lg text-xs font-bold hover:bg-amber-600 transition-colors"
                                        >
                                            <History size={14} /> {t('contractsPage:send_for_approval')}
                                        </button>
                                    )}
                                    {viewingContract.status === 'Pending' && (
                                        <button
                                            onClick={async () => {
                                                await updateStatus.mutateAsync({ id: viewingContract._id, status: 'Approved' });
                                                setViewingContract({ ...viewingContract, status: 'Approved' });
                                                toast(t('contractsPage:approved_success'));
                                            }}
                                            className="flex items-center gap-2 px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold hover:bg-indigo-700 transition-colors"
                                        >
                                            <FileCheck size={14} /> {t('contractsPage:approve')}
                                        </button>
                                    )}
                                    {viewingContract.status === 'Approved' && (
                                        <button
                                            onClick={async () => {
                                                await updateStatus.mutateAsync({ id: viewingContract._id, status: 'Signed' });
                                                setViewingContract({ ...viewingContract, status: 'Signed' });
                                                toast(t('contractsPage:signed_success'));
                                            }}
                                            className="flex items-center gap-2 px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold hover:bg-emerald-700 transition-colors"
                                        >
                                            <PenTool size={14} /> {t('contractsPage:mark_signed')}
                                        </button>
                                    )}
                                    {viewingContract.status === 'Signed' && (
                                        <button
                                            onClick={() => handleTerminateContract(viewingContract)}
                                            className="flex items-center gap-2 px-3 py-1.5 bg-rose-600 text-white rounded-lg text-xs font-bold hover:bg-rose-700 transition-colors"
                                        >
                                            <XCircle size={14} /> {t('contractsPage:terminate')}
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>

                        {/* Modal Footer Actions */}
                        <div className="px-6 py-4 bg-surface/30 border-t border-outline-variant/10 flex items-center justify-between">
                            <div className="flex gap-2">
                                {['Draft', 'Pending'].includes(viewingContract.status) && (
                                    <button
                                        onClick={() => handleDeleteContract(viewingContract)}
                                        className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl transition-colors"
                                    >
                                        <Trash2 size={14} /> {t('contractsPage:delete_contract')}
                                    </button>
                                )}
                            </div>
                            <div className="flex gap-2">
                                <button
                                    onClick={() => handleDownloadMarkdown(viewingContract._id)}
                                    disabled={downloadingId === viewingContract._id}
                                    className="flex items-center gap-1.5 px-4 py-2 bg-white border border-outline-variant/30 text-primary-container rounded-xl text-xs font-bold hover:bg-surface transition-all disabled:opacity-50"
                                >
                                    {downloadingId === viewingContract._id ? <Loader2 size={14} className="animate-spin text-indigo-600" /> : <Download size={14} />}
                                    {t('contractsPage:download_md')}
                                </button>
                                <button
                                    onClick={() => handleGenerate(viewingContract._id)}
                                    className="flex items-center gap-1.5 px-4 py-2 bg-white border border-outline-variant/30 text-primary-container rounded-xl text-xs font-bold hover:bg-surface transition-all"
                                >
                                    <FileText size={14} /> {t('contractsPage:view_preview')}
                                </button>
                                <button
                                    onClick={() => window.open(generateUrl(viewingContract._id), '_blank')}
                                    className="flex items-center gap-1.5 px-4 py-2 bg-indigo-600 text-white rounded-xl text-xs font-bold hover:bg-indigo-700 transition-all shadow-sm"
                                >
                                    <Printer size={14} /> {t('contractsPage:print_preview')}
                                </button>
                                {['Draft', 'Pending', 'Approved'].includes(viewingContract.status) && (
                                    <button
                                        onClick={() => {
                                            const c = viewingContract;
                                            setViewingContract(null);
                                            handleOpenModal(c);
                                        }}
                                        className="flex items-center gap-1.5 px-4 py-2 bg-secondary text-white rounded-xl text-xs font-bold hover:bg-secondary-container transition-all"
                                    >
                                        <Edit2 size={14} /> {t('contractsPage:edit_btn')}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Preview Modal */}
            {previewModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-4xl max-h-[95vh] h-[95vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-300">
                        <div className="px-8 py-4 border-b border-outline-variant/10 flex items-center justify-between bg-surface/30">
                            <div>
                                <h2 className="text-xl font-black text-primary-container uppercase tracking-tight">{t('contractsPage:document_preview')}</h2>
                                <p className="text-[10px] font-bold text-outline uppercase tracking-widest mt-1">{t('contractsPage:professional_rendering')}</p>
                            </div>
                            <div className="flex items-center gap-3">
                                <button
                                    onClick={() => handleDownloadMarkdown(previewModal.id)}
                                    disabled={downloadingId === previewModal.id}
                                    className="flex items-center gap-2 px-5 py-2.5 bg-indigo-600 text-white rounded-xl text-xs font-black hover:bg-indigo-700 transition-all shadow-lg shadow-indigo-200 disabled:opacity-60"
                                >
                                    {downloadingId === previewModal.id ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
                                    {t('contractsPage:download_markdown')}
                                </button>
                                <button
                                    onClick={() => {
                                        if (printRef.current?.contentWindow) {
                                            printRef.current.contentWindow.print();
                                        } else {
                                            window.open(generateUrl(previewModal.id), '_blank');
                                        }
                                    }}
                                    className="flex items-center gap-2 px-4 py-2.5 bg-emerald-600 text-white rounded-xl text-xs font-black hover:bg-emerald-700 transition-all shadow-md"
                                    title={t('contractsPage:print_btn')}
                                >
                                    <Printer size={16} /> {t('contractsPage:print_btn')}
                                </button>
                                <button
                                    onClick={() => setPreviewModal(null)}
                                    className="p-2 hover:bg-surface rounded-lg text-outline transition-colors"
                                >
                                    <X size={20} />
                                </button>
                            </div>
                        </div>
                        <div className="flex-1 w-full h-full bg-surface/10 overflow-hidden relative">
                            <div className="absolute inset-0 p-4">
                                <div className="w-full h-full bg-white shadow-md rounded-lg overflow-hidden border border-outline-variant/20 flex items-center justify-center">
                                    {previewModal.loading ? (
                                        <div className="flex flex-col items-center gap-3 text-outline">
                                            <Loader2 size={36} className="animate-spin text-secondary" />
                                            <p className="text-sm font-medium">{t('contractsPage:generating_preview')}</p>
                                        </div>
                                    ) : (
                                        <iframe
                                            ref={printRef}
                                            srcDoc={previewModal.html}
                                            sandbox="allow-same-origin allow-modals"
                                            className="w-full h-full border-none"
                                            title={t('contractsPage:contract_preview')}
                                        />
                                    )}
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* Contract Form Modal */}
            {isModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4">
                    <div className="bg-white rounded-3xl shadow-2xl w-full max-w-2xl overflow-hidden animate-in zoom-in-95 duration-300">
                        <form onSubmit={handleSubmit}>
                            <div className="px-8 py-6 border-b border-outline-variant/10 flex items-center justify-between">
                                <h2 className="text-xl font-black text-primary-container uppercase tracking-tight">
                                    {editingContract ? t('contractsPage:edit_contract') : t('contractsPage:new_employment_contract')}
                                </h2>
                                <button type="button" onClick={() => setIsModalOpen(false)} className="p-2 hover:bg-surface rounded-lg text-outline">
                                    <X size={20} />
                                </button>
                            </div>

                            <div className="p-8 space-y-5 max-h-[70vh] overflow-y-auto">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('common:employee')}</label>
                                        <SearchableSelect
                                            options={employees
                                                .filter((emp) => {
                                                    if (editingContract && ((typeof editingContract.employee_id === 'string' ? editingContract.employee_id : editingContract.employee_id?._id) === emp._id)) {
                                                        return true;
                                                    }
                                                    return !allContracts.some((c) => (typeof c.employee_id === 'string' ? c.employee_id : c.employee_id?._id) === emp._id);
                                                })
                                                .map((emp) => ({
                                                    value: emp._id,
                                                    label: `${emp.full_name} (${emp.employee_code})`
                                                }))}
                                            value={formData.employee_id}
                                            onChange={val => setFormData({ ...formData, employee_id: val })}
                                            placeholder={t('contractsPage:select_employee')}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:contract_type')}</label>
                                        <select
                                            required
                                            className="w-full h-11 px-4 bg-surface rounded-xl border border-outline-variant/30 text-xs font-bold focus:outline-none focus:border-secondary transition-all"
                                            value={formData.type}
                                            onChange={e => setFormData({ ...formData, type: e.target.value })}
                                        >
                                            <option value="Probation">{t('contractsPage:type_probation')}</option>
                                            <option value="Fixed-term">{t('contractsPage:type_fixed_term')}</option>
                                            <option value="Indefinite">{t('contractsPage:type_indefinite')}</option>
                                            <option value="Freelance">{t('contractsPage:type_freelance')}</option>
                                        </select>
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:document_template_optional')}</label>
                                    <SearchableSelect
                                        options={templates.map((t) => ({
                                            value: t._id,
                                            label: `${t.name} (${t.contract_type_match})`
                                        }))}
                                        value={formData.template_id}
                                        onChange={val => setFormData({ ...formData, template_id: val })}
                                        placeholder={t('contractsPage:default_bilingual_standard')}
                                    />
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:start_date')}</label>
                                        <input
                                            type="date"
                                            required
                                            className="w-full h-11 px-4 bg-surface rounded-xl border border-outline-variant/30 text-xs font-bold focus:outline-none focus:border-secondary transition-all"
                                            value={formData.start_date}
                                            onChange={e => setFormData({ ...formData, start_date: e.target.value })}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:end_date_optional')}</label>
                                        <input
                                            type="date"
                                            className="w-full h-11 px-4 bg-surface rounded-xl border border-outline-variant/30 text-xs font-bold focus:outline-none focus:border-secondary transition-all"
                                            value={formData.end_date}
                                            onChange={e => setFormData({ ...formData, end_date: e.target.value })}
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('contractsPage:base_salary_vnd')}</label>
                                    <input
                                        type="number"
                                        required
                                        placeholder={t('contractsPage:salary_placeholder')}
                                        className="w-full h-11 px-4 bg-surface rounded-xl border border-outline-variant/30 text-xs font-bold focus:outline-none focus:border-secondary transition-all"
                                        value={formData.base_salary}
                                        onChange={e => setFormData({ ...formData, base_salary: e.target.value })}
                                    />
                                </div>

                                <div className="space-y-3">
                                    <div className="flex items-center justify-between">
                                        <label className="text-[10px] font-black text-outline uppercase tracking-widest">{t('employees:allowances')}</label>
                                        <button type="button" onClick={addAllowance} className="text-[10px] font-black text-secondary uppercase hover:underline">
                                            + {t('contractsPage:add_allowance')}
                                        </button>
                                    </div>
                                    {formData.allowances.map((allowance, idx) => (
                                        <div key={idx} className="flex gap-3 animate-in fade-in slide-in-from-top-1 duration-200">
                                            <select
                                                className="flex-1 h-10 px-3 bg-surface rounded-lg border border-outline-variant/30 text-xs font-bold"
                                                value={allowance.name}
                                                onChange={e => {
                                                    const newAllowances = [...formData.allowances];
                                                    newAllowances[idx].name = e.target.value;
                                                    setFormData({ ...formData, allowances: newAllowances });
                                                }}
                                            >
                                                <option value="Meal">{t('contractsPage:allowance_meal')}</option>
                                                <option value="Transport">{t('contractsPage:allowance_transport')}</option>
                                                <option value="Position">{t('contractsPage:allowance_position')}</option>
                                                <option value="Other">{t('contractsPage:allowance_other')}</option>
                                            </select>
                                            <input
                                                type="number"
                                                className="w-32 h-10 px-3 bg-surface rounded-lg border border-outline-variant/30 text-xs font-bold"
                                                placeholder={t('contractsPage:amount')}
                                                value={allowance.amount}
                                                onChange={e => {
                                                    const newAllowances = [...formData.allowances];
                                                    newAllowances[idx].amount = e.target.value;
                                                    setFormData({ ...formData, allowances: newAllowances });
                                                }}
                                            />
                                            <button type="button" onClick={() => removeAllowance(idx)} className="p-2 text-rose-500 hover:bg-rose-50 rounded-lg">
                                                <Trash2 size={16} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="px-8 py-6 bg-surface/30 border-t border-outline-variant/10 flex justify-end gap-3">
                                <button
                                    type="button"
                                    onClick={() => setIsModalOpen(false)}
                                    className="px-6 py-2.5 bg-white border border-outline-variant/30 text-outline rounded-xl text-xs font-black hover:bg-surface transition-all"
                                >
                                    {t('common:cancel')}
                                </button>
                                <button
                                    type="submit"
                                    disabled={createContract.isPending || updateContract.isPending}
                                    className="px-8 py-2.5 bg-secondary text-white rounded-lg text-sm font-bold hover:bg-secondary-container transition-all shadow-sm disabled:opacity-50"
                                >
                                    {createContract.isPending || updateContract.isPending ? t('employees:saving') : editingContract ? t('contractsPage:update_contract') : t('contractsPage:create_contract')}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
