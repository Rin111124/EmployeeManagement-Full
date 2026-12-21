import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle, RefreshCw, Search, XCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../contexts/AuthContext';
import Pagination from '../../components/ui/Pagination';
import api from '../../lib/api';
import toast from '../../lib/toast';

type Times = { check_in: string | null; check_out: string | null };
type Decision = 'approve' | 'reject';
type Status = 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
type Dispute = {
    _id: string;
    employee_id: { _id: string; full_name: string; employee_code: string; department?: string } | null;
    attendance_id: (Times & { _id: string; updatedAt: string }) | null;
    original_times?: Times;
    work_date: string;
    proposed_check_in: string | null;
    proposed_check_out: string | null;
    dispute_type: string;
    reason: string;
    evidence?: string;
    status: Status;
    reviewed_by?: { username: string };
    review_note?: string;
};
type List = { data: Dispute[]; pagination: { total: number; total_pages: number } };

const labels = {
    Pending: ['Chờ duyệt', 'Pending'], Approved: ['Đã duyệt', 'Approved'],
    Rejected: ['Từ chối', 'Rejected'], Cancelled: ['Đã hủy', 'Cancelled'],
};
const types: Record<string, string[]> = {
    wrong_time: ['Sai giờ', 'Incorrect time'], missing_check_in: ['Thiếu giờ vào', 'Missing entry'],
    missing_check_out: ['Thiếu giờ ra', 'Missing exit'], wrong_shift: ['Sai ca', 'Wrong shift'],
    device_error: ['Lỗi thiết bị', 'Device error'], other: ['Khác', 'Other'],
};

export default function DisputeReview() {
    const { user } = useAuth();
    const { i18n } = useTranslation();
    const vi = i18n.language.startsWith('vi');
    const language = vi ? 0 : 1;
    const locale = vi ? 'vi-VN' : 'en-GB';
    const dateFormat = new Intl.DateTimeFormat(locale, { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short' });
    const timeFormat = new Intl.DateTimeFormat(locale, {
        timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const cache = useQueryClient();
    const [status, setStatus] = useState<Status>('Pending');
    const [page, setPage] = useState(1);
    const [term, setTerm] = useState('');
    const [search, setSearch] = useState('');
    const [selected, setSelected] = useState<Dispute | null>(null);
    const [note, setNote] = useState('');
    const limit = 10;
    const query = useQuery<List>({
        queryKey: ['attendance-disputes', user?._id, status, page, search],
        queryFn: () => {
            const params = new URLSearchParams({ status, page: String(page), limit: String(limit) });
            if (search) params.set('search', search);
            return api.apiGet('/attendance-disputes?' + params);
        },
    });
    const decision = useMutation({
        mutationFn: ({ row, action }: { row: Dispute; action: Decision }) => {
            const current = row.attendance_id;
            return api.apiPost('/attendance-disputes/' + row._id + '/' + action, {
                review_note: note.trim(),
                ...(action === 'approve' && {
                    expected_attendance: current ? { id: current._id, updated_at: current.updatedAt } : null,
                }),
            });
        },
        onSuccess: async (_, { action }) => {
            setSelected(null);
            setNote('');
            if (page > 1 && query.data?.data.length === 1) setPage(page - 1);
            toast(action === 'approve' ? (vi ? 'Đã duyệt và cập nhật công' : 'Approved and updated attendance')
                : (vi ? 'Đã từ chối đơn' : 'Request rejected'));
            await Promise.all(['attendance-disputes', 'attendance', 'payroll'].map(key =>
                cache.invalidateQueries({ queryKey: [key] })));
        },
        onError: (error: Error & { details?: { code?: string } }) => {
            if (error.details?.code === 'DISPUTE_STALE') {
                setSelected(null);
                toast(vi ? 'Bản công vừa thay đổi. Hãy đối chiếu lại giờ mới.' : 'Attendance changed. Review the refreshed times.');
                void query.refetch();
            } else toast(error.message);
        },
    });
    const controls = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm';
    const profile = user?.employee_id as string | { _id: string } | undefined;
    const ownId = typeof profile === 'string' ? profile : profile?._id;
    return (
        <section className="overflow-hidden rounded-xl border border-outline-variant/30 bg-white text-sm shadow-sm">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-surface/30 p-4">
                <form className="flex min-w-0 flex-1 gap-2" onSubmit={e => {
                    e.preventDefault(); setPage(1); setSelected(null); setSearch(term.trim());
                }}>
                    <input type="search" maxLength={100} value={term} className={controls + ' min-w-0 flex-1'}
                        placeholder={vi ? 'Tên hoặc mã nhân viên' : 'Name or employee code'}
                        onChange={e => setTerm(e.target.value)} />
                    <button className={controls} aria-label={vi ? 'Tìm kiếm' : 'Search'}><Search size={16} /></button>
                </form>
                <select className={controls} aria-label={vi ? 'Trạng thái giải trình' : 'Correction status'}
                    value={status} onChange={e => {
                        setPage(1); setSelected(null); setStatus(e.target.value as Status);
                    }}>
                    {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label[language]}</option>)}
                </select>
                <button className={controls} disabled={query.isFetching || decision.isPending}
                    aria-label={vi ? 'Tải lại' : 'Refresh'} onClick={() => { setSelected(null); void query.refetch(); }}>
                    <RefreshCw size={16} className={query.isFetching ? 'animate-spin' : ''} />
                </button>
            </div>
            {query.isLoading && <p className="p-6">{vi ? 'Đang tải đơn…' : 'Loading…'}</p>}
            {query.error && <p role="alert" className="p-6 text-rose-700">{query.error.message}</p>}
            {query.data?.data.length === 0 && <p className="p-8 text-center text-outline">
                {vi ? 'Không có đơn giải trình phù hợp.' : 'No matching corrections.'}
            </p>}
            {query.data?.data.map(item => {
                // Keep the reviewed revision fixed even if the query refetches on focus.
                const expanded = selected?._id === item._id;
                const row = expanded ? selected : item;
                const original = row.original_times || row.attendance_id;
                const workDay = dateFormat.format(new Date(row.work_date));
                const time = (value?: string | null) => {
                    if (!value) return '—';
                    const date = new Date(value);
                    const day = dateFormat.format(date);
                    return timeFormat.format(date) + (day === workDay ? '' : ' (' + day + ')');
                };
                const start = row.proposed_check_in || original?.check_in;
                const end = row.proposed_check_out || original?.check_out;
                const complete = start && end && (row.proposed_check_in || row.proposed_check_out)
                    && new Date(start) < new Date(end);
                const canReview = row.status === 'Pending' && row.employee_id && row.employee_id._id !== ownId;
                return (
                    <article key={row._id} className="space-y-3 border-b border-slate-100 p-5 last:border-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h3 className="font-bold text-primary-container">{row.employee_id?.full_name || '—'} · {workDay}</h3>
                                <p className="mt-1 text-xs text-outline">
                                    {[row.employee_id?.employee_code, row.employee_id?.department, types[row.dispute_type]?.[language]].filter(Boolean).join(' · ')}
                                </p>
                            </div>
                            {canReview && <button type="button" className={controls + ' font-bold text-secondary'}
                                disabled={decision.isPending} aria-expanded={expanded}
                                onClick={() => { setSelected(expanded ? null : item); setNote(''); }}>
                                {expanded ? (vi ? 'Đóng' : 'Close') : (vi ? 'Đối chiếu' : 'Review')}
                            </button>}
                        </div>
                        <div className="grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-2">
                            <div>
                                <p className="mb-1 text-xs text-outline">{vi ? 'Công gốc · giờ Việt Nam' : 'Recorded · Vietnam time'}</p>
                                <strong className="tabular-nums">{time(original?.check_in)} → {time(original?.check_out)}</strong>
                            </div>
                            <div>
                                <p className="mb-1 text-xs text-outline">{vi ? 'Sau điều chỉnh' : 'With correction'}</p>
                                <strong className="tabular-nums text-secondary">{time(start)} → {time(end)}</strong>
                            </div>
                        </div>
                        <p className="whitespace-pre-wrap break-words">{row.reason}</p>
                        {row.evidence && <p className="break-words text-xs text-outline">{vi ? 'Minh chứng' : 'Evidence'} · {row.evidence}</p>}
                        {row.review_note && <p className="break-words rounded-lg bg-slate-50 p-3 text-xs">
                            {row.reviewed_by?.username || labels[row.status][language]} · {row.review_note}
                        </p>}
                        {expanded && canReview && (
                            <div className="space-y-3">
                                {!complete && <p className="text-amber-800">{vi
                                    ? 'Chưa đủ giờ vào và ra hợp lệ. Kiểm tra bản công hoặc từ chối kèm hướng dẫn bổ sung.'
                                    : 'Incomplete times. Check the record or reject with instructions to resubmit.'}</p>}
                                <textarea className={controls + ' w-full'} maxLength={1000} rows={2} value={note}
                                    placeholder={vi ? 'Phản hồi cho nhân viên, bắt buộc khi từ chối' : 'Feedback, required when rejecting'}
                                    onChange={e => setNote(e.target.value)} />
                                <div className="flex flex-wrap justify-end gap-3">
                                    <button type="button" disabled={decision.isPending || !note.trim()}
                                        className="flex items-center gap-2 rounded-lg border border-rose-200 px-4 py-2 font-bold text-rose-700 disabled:opacity-40"
                                        onClick={() => decision.mutate({ row, action: 'reject' })}>
                                        <XCircle size={16} />{vi ? 'Từ chối đơn' : 'Reject request'}
                                    </button>
                                    <button type="button" disabled={decision.isPending || !complete}
                                        className="flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 font-bold text-white disabled:opacity-40"
                                        onClick={() => decision.mutate({ row, action: 'approve' })}>
                                        <CheckCircle size={16} />{vi ? 'Duyệt và cập nhật công' : 'Approve and update attendance'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </article>
                );
            })}
            {query.data && <Pagination page={page} limit={limit} total={query.data.pagination.total}
                totalPages={query.data.pagination.total_pages} onPageChange={next => { setSelected(null); setPage(next); }} />}
        </section>
    );
}
