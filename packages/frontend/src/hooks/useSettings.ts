import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { apiGet, apiPut } from '../lib/api';

export function useCompanyInfo() {
    return useQuery({
        queryKey: ['settings', 'company_info'],
        queryFn: async () => {
            const res = await apiGet('/settings/company_info');
            return res?.data || {};
        },
    });
}

export function useUpdateCompanyInfo() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (payload: object) => {
            const res = await apiPut('/settings/company_info', payload);
            return res?.data;
        },
        onSuccess: () => qc.invalidateQueries({ queryKey: ['settings', 'company_info'] }),
    });
}

export function useTimeConfig() {
    return useQuery({
        queryKey: ['settings', 'time_config'],
        queryFn: async () => {
            const res = await apiGet('/settings/time_config');
            return res?.data || null;
        },
    });
}

export function useUpdateTimeConfig() {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (payload: object) => {
            const res = await apiPut('/settings/time_config', payload);
            return res?.data;
        },
        onSuccess: () => {
            qc.invalidateQueries({ queryKey: ['settings', 'time_config'] });
        },
    });
}
