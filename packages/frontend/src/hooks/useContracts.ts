import type { Contract } from '@/types/records';
import { type ApiError } from '@/lib/apiError';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import toast from '../lib/toast';

// Params được whitelist bởi contract.listQuery: page, limit, search, employee_id, from, to, status, type
const LIST_ALLOWED = ['page', 'limit', 'search', 'employee_id', 'from', 'to', 'status', 'type'];

function filterParams(params: Record<string, unknown>, allowed: string[]) {
    const filtered = Object.fromEntries(
        Object.entries(params).filter(([k, v]) => allowed.includes(k) && v !== undefined && v !== null)
    );
    if (filtered.limit) filtered.limit = Math.min(Number(filtered.limit), 100);
    return filtered;
}

// Danh sách hợp đồng (có thể lọc theo employee_id)
export function useContracts(params?: Record<string, unknown>) {
    return useQuery({
        queryKey: ['contracts', params],
        queryFn: async () => {
            const safe = filterParams(params || {}, LIST_ALLOWED);
            const query = new URLSearchParams(safe as Record<string, string>).toString();
            const res = await api.apiGet(`/contracts${query ? '?' + query : ''}`);
            const data = res?.data || res || {};
            const items = data?.items || data?.data || data;
            return {
                items: Array.isArray(items) ? items : [],
                pagination: data?.pagination
            };
        },
        staleTime: 60_000,
    });
}

// Hợp đồng của một nhân viên cụ thể
export function useEmployeeContracts(employeeId: string | undefined) {
    return useQuery<Contract[]>({
        queryKey: ['contracts', 'employee', employeeId],
        queryFn: async () => {
            const res = await api.apiGet(`/contracts?employee_id=${employeeId}&limit=20`);
            const data = res?.data || res || {};
            const items = data?.items || data?.data || data;
            return Array.isArray(items) ? items : [];
        },
        enabled: !!employeeId,
        staleTime: 60_000,
    });
}

// Tạo tài liệu hợp đồng (Markdown)
export function useGenerateContract() {
    return {
        generate: async (id: string) => {
            const res = await api.apiGet(`/contracts/${id}/generate-document`);
            return res?.data?.markdown || res?.markdown;
        }
    };
}

// Tải xuống file Markdown hợp đồng
export async function downloadContractMarkdown(id: string): Promise<string> {
    const res = await api.apiGet(`/contracts/${id}/generate-document`);
    const data = res?.data || res || {};
    const markdown = data.markdown;
    if (!markdown) {
        throw new Error('Dữ liệu hợp đồng Markdown rỗng hoặc không hợp lệ');
    }

    const rawFilename = data.filename || `Contract_${id}.md`;
    const safeFilename = rawFilename.replace(/[\/\\]/g, '_');

    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = safeFilename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return safeFilename;
}

// Lấy nội dung HTML hợp đồng để hiển thị an toàn bằng srcDoc trong iframe
export async function fetchContractHtml(id: string): Promise<string> {
    const res = await api.apiGet(`/contracts/${id}/generate-html`);
    if (typeof res === 'string') return res;
    return res?.data?.html || res?.html || String(res || '');
}

export function useCreateContract() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (payload: object) => {
            return await api.apiPost('/contracts', payload);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['contracts'] });
            toast('Contract created successfully');
        },
        onError: (err: ApiError) => {
            toast('Failed to create contract: ' + (err?.message || 'Error'));
        }
    });
}

export function useUpdateContract() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ id, payload }: { id: string, payload: object }) => {
            return await api.apiPatch(`/contracts/${id}`, payload);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['contracts'] });
            toast('Contract updated successfully');
        },
        onError: (err: ApiError) => {
            toast('Failed to update contract: ' + (err?.message || 'Error'));
        }
    });
}

export function useUpdateContractStatus() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async ({ id, status }: { id: string, status: string }) => {
            return await api.apiPatch(`/contracts/${id}/status`, { status });
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['contracts'] });
            toast('Contract status updated');
        },
        onError: (err: ApiError) => {
            toast('Failed to update status: ' + (err?.message || 'Error'));
        }
    });
}

export function useDeleteContract() {
    const queryClient = useQueryClient();
    return useMutation({
        mutationFn: async (id: string) => {
            return await api.apiDelete(`/contracts/${id}`);
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['contracts'] });
            toast('Contract deleted successfully');
        },
        onError: (err: ApiError) => {
            toast('Failed to delete contract: ' + (err?.response?.data?.message || err?.message || 'Error'));
        }
    });
}

export function useGenerateHtmlContract() {
    return {
        generateUrl: (id: string) => {
            return `${api.API_BASE}/contracts/${id}/generate-html`;
        }
    };
}
