import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, X } from 'lucide-react';
import { apiGet, apiPost } from '../lib/api';

type Policy = {
    _id: string;
    document_name: string;
    document_code: string;
    version: string;
    effective_date: string;
    department: string;
    allowed_roles: string[];
    sections?: { section_id: string; section_title: string; content: string }[];
};

const inputStyle = 'mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal';
const primary = 'rounded-lg bg-secondary px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

function Summary({ policy }: { policy: Policy }) {
    return (
        <div className="min-w-0 break-words">
            <p className="font-bold text-slate-900">{policy.document_name}</p>
            <p className="mt-1 text-xs text-slate-600">
                {policy.document_code} · v{policy.version} · Hiệu lực từ {policy.effective_date}
            </p>
            <p className="mt-1 text-xs text-slate-600">{policy.department || 'Mọi phòng ban'} · {policy.allowed_roles.join(', ')}</p>
        </div>
    );
}

function LibraryDialog({ close }: { close: () => void }) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [policies, setPolicies] = useState<Policy[]>([]);
    const [preview, setPreview] = useState<Policy | null>(null);
    const [confirmId, setConfirmId] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [notice, setNotice] = useState('');
    const [loaded, setLoaded] = useState(false);
    const refresh = async () => {
        const response = await apiGet('/chatbot/policies');
        setPolicies(response.data);
        setLoaded(true);
    };

    useEffect(() => {
        dialog.current?.showModal();
        void refresh().catch(e => setError(e.message || 'Không tải được danh sách tài liệu.'));
    }, []);

    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setError('');
        setNotice('');
        try {
            await action();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Không thể xử lý tài liệu.');
        } finally {
            setBusy(false);
        }
    };

    const upload = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        if (!data.getAll('allowed_roles').length) {
            setError('Hãy chọn ít nhất một vai trò được đọc.');
            return;
        }
        void run(async () => {
            const result = await apiPost('/chatbot/policies/preview', data);
            setPreview(result.data);
            setConfirmId('');
        });
    };

    const change = (id: string, action: 'publish' | 'archive') => {
        void run(async () => {
            await apiPost('/chatbot/policies/' + id + '/' + action, {});
            setNotice(action === 'publish' ? 'Đã công bố tài liệu.' : 'Đã thu hồi tài liệu khỏi kho tra cứu.');
            setConfirmId('');
            setPreview(null);
            await refresh();
        });
    };

    return (
        <dialog ref={dialog} onCancel={event => { event.preventDefault(); if (!busy) close(); }}
            aria-labelledby="library-heading"
            className="fixed inset-0 m-auto max-h-[90vh] w-[min(94vw,720px)] overflow-y-auto rounded-2xl bg-white text-slate-800 shadow-2xl backdrop:bg-slate-950/40">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
                <h2 id="library-heading" className="text-lg font-extrabold">Kho quy định nội bộ</h2>
                <button type="button" aria-label="Đóng kho tài liệu" disabled={busy} onClick={close} className="rounded-lg p-2 hover:bg-slate-100"><X size={19} /></button>
            </div>
            <div className="space-y-5 p-6 text-sm">
                {error && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-rose-800">{error}</p>}
                {notice && <p role="status" className="rounded-lg bg-emerald-50 p-3 text-emerald-800">{notice}</p>}
                {preview ? (
                    <div className="space-y-4">
                        <Summary policy={preview} />
                        <p>Kiểm tra nội dung đã trích xuất và quyền đọc trước khi công bố. Bản xem trước có hiệu lực 15 phút.</p>
                        <div className="max-h-[38vh] space-y-3 overflow-y-auto rounded-lg bg-slate-50 p-4">
                            {preview.sections?.map(section => (
                                <section key={section.section_id}>
                                    <h3 className="font-bold">{section.section_title}</h3>
                                    <p className="mt-1 break-words leading-relaxed">{section.content}</p>
                                </section>
                            ))}
                        </div>
                        <div className="flex justify-end gap-4">
                            <button type="button" disabled={busy} onClick={() => setPreview(null)}>Quay lại</button>
                            <button type="button" disabled={busy} onClick={() => change(preview._id, 'publish')} className={primary}>Xác nhận công bố</button>
                        </div>
                    </div>
                ) : (
                    <form onSubmit={upload} className="grid gap-3 font-semibold sm:grid-cols-2">
                        <label className="sm:col-span-2">Tệp PDF có chữ, DOCX hoặc TXT · tối đa 5 MB
                            <input className={inputStyle} name="file" type="file" required accept=".pdf,.docx,.txt" />
                        </label>
                        <label>Tên tài liệu<input name="document_name" required maxLength={160} className={inputStyle} /></label>
                        <label>Mã tài liệu<input name="document_code" required maxLength={50} placeholder="VD. QTNP-2026" className={inputStyle} /></label>
                        <label>Phiên bản<input name="version" required defaultValue="1.0" maxLength={24} className={inputStyle} /></label>
                        <label>Ngày hiệu lực<input type="date" name="effective_date" required className={inputStyle} /></label>
                        <label className="sm:col-span-2">Phòng ban được đọc
                            <input name="department" maxLength={100} placeholder="Để trống cho mọi phòng ban" className={inputStyle} />
                        </label>
                        <fieldset className="sm:col-span-2">
                            <legend>Vai trò được đọc trong phạm vi trên</legend>
                            <div className="mt-2 flex flex-wrap gap-4">
                                {['Employee', 'Manager', 'HR', 'Admin'].map(role => (
                                    <label key={role} className="flex items-center gap-1.5 font-normal">
                                        <input type="checkbox" name="allowed_roles" value={role} defaultChecked={role === 'HR' || role === 'Admin'} /> {role}
                                    </label>
                                ))}
                            </div>
                        </fieldset>
                        <div className="mt-1 flex justify-end sm:col-span-2">
                            <button type="submit" className={primary} disabled={busy}>{busy ? 'Đang xử lý…' : 'Xem trước nội dung'}</button>
                        </div>
                    </form>
                )}
                <section className="border-t border-slate-200 pt-4">
                    <h3 className="mb-2 font-bold">Tài liệu đã công bố</h3>
                    {loaded && !policies.length && <p className="text-slate-500">Chưa có tài liệu.</p>}
                    {policies.map(policy => (
                        <div key={policy._id} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 py-3">
                            <Summary policy={policy} />
                            {!preview && (confirmId === policy._id ? (
                                <div className="flex gap-3">
                                    <button disabled={busy} onClick={() => setConfirmId('')}>Giữ lại</button>
                                    <button disabled={busy} onClick={() => change(policy._id, 'archive')} className="font-semibold text-red-700">Xác nhận thu hồi</button>
                                </div>
                            ) : <button disabled={busy} onClick={() => setConfirmId(policy._id)} className="text-red-700">Thu hồi</button>)}
                        </div>
                    ))}
                </section>
            </div>
        </dialog>
    );
}

export default function PolicyLibrary() {
    const [open, setOpen] = useState(false);
    return (
        <>
            <button type="button" onClick={() => setOpen(true)} aria-label="Kho quy định"
                className="inline-flex items-center gap-2 rounded-lg border border-secondary/30 p-2 text-xs font-bold text-secondary hover:bg-secondary/10">
                <BookOpen size={16} /><span className="hidden md:inline">Kho quy định</span>
            </button>
            {open && <LibraryDialog close={() => setOpen(false)} />}
        </>
    );
}
