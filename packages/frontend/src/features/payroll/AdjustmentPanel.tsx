import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';

type Adjustment = {
    _id: string;
    employee_id: string;
    created_by: string;
    step1_approved_by?: string;
    reason: string;
    amount: number;
    status: 'Pending' | 'Approved_Step1' | 'Applying' | 'Approved' | 'Rejected';
    rejection_reason?: string;
};

type Action = { type: 'request'; amount: number; reason: string }
    | { type: 'approve' | 'reject'; id: string; reason?: string };

export default function AdjustmentPanel({ payrollId }: { payrollId: string }) {
    const { t, i18n } = useTranslation();
    const { user } = useAuth();
    const cache = useQueryClient();
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const path = '/payroll/' + payrollId + '/adjustments';
    const history = useQuery<Adjustment[]>({
        queryKey: ['payroll', payrollId, 'adjustments'],
        queryFn: async () => (await api.apiGet(path)).data,
    });
    const mutation = useMutation({
        mutationFn: (action: Action) => action.type === 'request'
            ? api.apiPost(path, { amount: action.amount, reason: action.reason })
            : api.apiPost('/payroll/adjustments/' + action.id + '/' + action.type, { reason: action.reason }),
        onSuccess: async (_, action) => {
            if (action.type === 'request') {
                setAmount('');
                setReason('');
            }
            await cache.invalidateQueries({ queryKey: ['payroll'] });
        },
    });
    const currency = new Intl.NumberFormat(i18n.language, { style: 'currency', currency: 'VND', signDisplay: 'always' });
    const input = 'w-full rounded-lg border border-slate-200 px-3 py-2 text-sm';
    const submit = 'rounded-lg bg-slate-800 px-3 py-2 font-bold text-white disabled:opacity-50';
    return (
        <section className="space-y-3 rounded-xl border border-slate-200 p-4 text-xs text-slate-700">
            <h4 className="font-bold">{t('payroll:adjust_title')}</h4>
            <p>{t('payroll:adjust_help')}</p>
            <form className="space-y-2" onSubmit={event => {
                event.preventDefault();
                if (reason.trim() && Number(amount)) mutation.mutate({ type: 'request', amount: Number(amount), reason: reason.trim() });
            }}>
                <label className="block">{t('payroll:adjust_amount')}
                    <input className={input} type="number" required step="1" value={amount} onChange={e => setAmount(e.target.value)} />
                </label>
                <label className="block">{t('payroll:adjust_reason')}
                    <input className={input} maxLength={1000} required value={reason} onChange={e => setReason(e.target.value)} />
                </label>
                <button type="submit" className={submit} disabled={!Number(amount) || !reason.trim() || mutation.isPending}>
                    {t('payroll:adjust_request')}
                </button>
            </form>
            {(mutation.isError || history.isError) && (
                <p role="alert" className="text-red-700">{mutation.error?.message || history.error?.message}</p>
            )}
            {history.data?.map(row => {
                const canReview = ['Pending', 'Approved_Step1'].includes(row.status)
                    && user && row.created_by !== user._id && row.step1_approved_by !== user._id && row.employee_id !== user.employee_id;
                return (
                    <article key={row._id} className="space-y-2 border-t border-slate-200 pt-3">
                        <div className="flex justify-between gap-2">
                            <strong>{currency.format(row.amount)}</strong>
                            <span>{t('payroll:adjust_' + row.status)}</span>
                        </div>
                        <p className="break-words">{row.reason}</p>
                        {row.rejection_reason && <p className="break-words text-red-700">{row.rejection_reason}</p>}
                        {canReview && (
                            <div className="flex gap-3">
                                <button type="button" className={submit} disabled={mutation.isPending} onClick={() => {
                                    if (window.confirm(t('payroll:adjust_confirm', { amount: currency.format(row.amount) }))) {
                                        mutation.mutate({ type: 'approve', id: row._id });
                                    }
                                }}>{t('payroll:adjust_approve')}</button>
                                <button type="button" disabled={mutation.isPending} className="font-bold text-red-700" onClick={() => {
                                    const note = window.prompt(t('payroll:adjust_reject_note'))?.trim();
                                    if (note) mutation.mutate({ type: 'reject', id: row._id, reason: note });
                                }}>{t('payroll:adjust_reject')}</button>
                            </div>
                        )}
                    </article>
                );
            })}
        </section>
    );
}
