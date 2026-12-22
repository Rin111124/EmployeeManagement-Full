import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

// Params được whitelist bởi payroll.listQuery: page, limit, search, employee_id, month, year, status
const LIST_ALLOWED = ['page', 'limit', 'search', 'employee_id', 'month', 'year', 'status'];

function filterParams(params: Record<string, unknown>, allowed: string[]) {
    const filtered = Object.fromEntries(
        Object.entries(params).filter(([k, v]) => allowed.includes(k) && v !== undefined && v !== null)
    );
    if (filtered.limit) filtered.limit = Math.min(Number(filtered.limit), 100);
    return filtered;
}

// List payroll records
export const usePayrollList = (params?: Record<string, unknown>) => {
    return useQuery({
        queryKey: ['payroll', 'list', params],
        queryFn: async () => {
            try {
                const safe = filterParams(params || {}, LIST_ALLOWED);
                const query = new URLSearchParams(safe as Record<string, string>).toString();
                const url = `/payroll${query ? '?' + query : ''}`;
                const res = await api.apiGet(url);
                const payload = res?.data || res || {};
                const items = payload.items || payload.data || payload;
                return {
                    items: Array.isArray(items) ? items : [],
                    pagination: payload.pagination
                };
            } catch (err) {
                console.error('Failed to fetch payroll list', err);
                return { items: [], pagination: null };
            }
        },
    });
};

// Generate single payroll
export const useGeneratePayroll = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (payload: { employee_id?: string; month: number; year: number; engineConfig?: object }) => {
            const res = await api.apiPost('/payroll/generate', payload);
            return res?.data;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
};

// Batch summary for payroll period (distinguishes already calculated vs pending)
export const useBatchPayrollSummary = (month: number, year: number, enabled = true) => {
    return useQuery({
        queryKey: ['payroll', 'batch-summary', month, year],
        queryFn: async () => {
            const res = await api.apiGet(`/payroll/batch-summary?month=${month}&year=${year}`);
            return res?.data || null;
        },
        enabled: enabled && !!month && !!year,
    });
};

// Generate payroll for all employees (with duplicate filtering)
export const useGenerateAllPayroll = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (payload: {
            month: number;
            year: number;
            skipExisting?: boolean;
            finalize?: boolean;
            deduction?: number;
            standard_month_hours?: number;
            overtime_rate?: number;
            include_statutory_deductions?: boolean;
            engineConfig?: object;
        }) => {
            const res = await api.apiPost('/payroll/generate-all', payload);
            return res?.data || res;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
};

// Get single payroll
export const usePayrollDetail = (id: string) => {
    return useQuery({
        queryKey: ['payroll', id],
        queryFn: async () => {
            const res = await api.apiGet(`/payroll/${id}`);
            return res?.data || null;
        },
        enabled: !!id,
    });
};

// Update payroll (e.g. finalize status or edit fields)
export const useUpdatePayroll = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async ({ id, payload }: { id: string; payload: object }) => {
            const res = await api.apiPatch(`/payroll/${id}`, payload);
            return res?.data;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
};

// Finalize (chốt) một bảng lương Draft → Finalized
export const useFinalizePayroll = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (id: string) => {
            const res = await api.apiPost(`/payroll/${id}/finalize`, {});
            return res?.data;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
};

// Delete a Draft payroll record
export const useDeletePayroll = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (id: string) => {
            const res = await api.apiDelete(`/payroll/${id}`);
            return res?.data;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
};


