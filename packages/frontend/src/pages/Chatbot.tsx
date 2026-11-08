import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
    AlertCircle,
    BookOpen,
    Bot,
    Check,
    CheckCircle2,
    Copy,
    Database,
    FileCheck,
    FileText,
    History,
    Loader2,
    MessageSquare,
    MessageSquareText,
    Plus,
    RotateCcw,
    Search,
    Send,
    ShieldCheck,
    Sparkles,
    Square,
    Trash2,
    UserRound,
    Wand2,
} from 'lucide-react';
import { API_BASE, apiGet, apiPost } from '../lib/api';
import { cn } from '../lib/utils';

export type ChatMessage = {
    id: string;
    role: 'user' | 'assistant';
    content: string;
    intent?: string;
    provider?: string;
    timings?: {
        db_ms: number;
        llm_ms: number;
        total_ms: number;
    };
    citations?: Array<{
        document_name: string;
        document_code: string;
        version: string;
        effective_date: string;
        section_title: string;
        content: string;
    }>;
    actionDraft?: {
        action_type: string;
        action_title: string;
        status: string;
        summary: string;
        recipient: string;
        confirmation_token: string;
        expires_in_minutes: number;
    };
    actionConfirmed?: boolean;
    actionSubmitting?: boolean;
    isStreaming?: boolean;
    timestamp?: string;
};

export type ChatSession = {
    id: string;
    title: string;
    updatedAt: string;
    messages: ChatMessage[];
};

export type OperationalStatus = {
    status: 'ready' | 'degraded' | 'loading' | 'offline';
    configured_provider?: string;
    active_provider?: string;
    active_model?: string;
    mode?: string;
    message?: string;
};

const PROMPT_CATEGORIES = [
    {
        name: '👤 Cá nhân',
        prompts: [
            'Hôm nay tôi đã chấm công lúc mấy giờ?',
            'Tôi còn bao nhiêu ngày phép năm, có đủ nghỉ 3 ngày không?',
            'Phiếu lương của tôi tháng gần nhất',
            'Lịch làm việc và ca trực của tôi tuần này',
            'Thiết bị công ty đang bàn giao cho tôi',
        ],
    },
    {
        name: '✍️ Soạn đơn 1 chạm',
        prompts: [
            'Tôi muốn xin nghỉ phép từ 15/11 đến 16/11 vì việc gia đình',
            'Đăng ký tăng ca 2 tiếng hôm nay',
            'Tạo đơn giải trình quên chấm công hôm qua',
            'Trạng thái các đơn từ của tôi',
        ],
    },
    {
        name: '🏢 Quản trị (Admin/HR)',
        prompts: [
            'Hãy tìm ra những nhân viên xuất sắc của tháng',
            'Thống kê những người đi làm muộn trong 10 ngày qua',
            'So sánh tỷ lệ đi muộn giữa các phòng ban',
            'Hôm nay có ai đi làm muộn không?',
            'Nhân viên nào chưa check-out hôm nay?',
            'Cảnh báo chuyên cần và hợp đồng sắp hết hạn',
            'Tìm kiếm những nhân viên lương trên 20 triệu',
        ],
    },
    {
        name: '📜 Quy định & Tư vấn',
        prompts: [
            'Quy định xin nghỉ phép năm theo quy chế công ty',
            'Quy định làm thêm giờ OT tính hệ số như thế nào?',
            'Tiêu chuẩn đồng phục và thời gian làm việc',
            'Viết giúp tôi một email xin nghỉ phép gửi quản lý chuyên nghiệp',
        ],
    },
];

function formatTimeNow(): string {
    const d = new Date();
    return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatIntent(intent?: string) {
    const labels: Record<string, string> = {
        advanced_filter: 'Lọc nâng cao',
        outstanding_employees: 'Nhân viên xuất sắc',
        department_comparison: 'So sánh phòng ban',
        simulate_benefit: 'Tư vấn quyền lợi',
        proactive_alerts: 'Cảnh báo quản trị',
        asset_stats: 'Tài sản',
        attendance_stats: 'Chấm công',
        contract_stats: 'Hợp đồng',
        department_stats: 'Bộ phận',
        employee_search: 'Nhân viên',
        help: 'Trợ giúp',
        leave_stats: 'Nghỉ phép',
        overtime_stats: 'Tăng ca',
        payroll_stats: 'Lương',
        training_stats: 'Đào tạo',
        schedule_stats: 'Lịch ca',
        request_status: 'Đơn từ',
        kpi_stats: 'KPI',
        policy_query: 'Quy định',
        action_draft: 'Soạn đơn',
        overview: 'Tổng quan',
        general_chat: 'Trò chuyện',
        assistant_advisory: 'Tư vấn HR',
        error: 'Lỗi',
    };
    return intent ? labels[intent] || intent : 'Trợ lý AI';
}

function formatProvider(provider?: string) {
    if (!provider) return 'Dữ liệu nội bộ';
    if (provider.startsWith('ollama')) return `Ollama (${provider.replace('ollama:', '')})`;
    if (provider === 'database' || provider === 'offline:database' || provider === 'local:database') {
        return 'CSDL nội bộ (Air-Gapped)';
    }
    if (provider === 'fallback') return 'CSDL nội bộ (Dự phòng)';
    if (provider === 'policy:protected') return 'Bảo vệ quyền riêng tư (RBAC)';
    return provider;
}

const DEFAULT_INTRO_MESSAGE: ChatMessage = {
    id: 'intro-msg',
    role: 'assistant',
    content:
        'Dạ em chào anh/chị! 👋 Em là **Trợ lý Ảo Nhân sự AI (Virtual HR Assistant)**.\n\nEm có thể trò chuyện tự nhiên, giải thích quy chế và tra cứu tức thì dữ liệu nhân sự nội bộ theo đúng phân quyền của anh/chị:\n- ⏰ **Chấm công & Ca làm:** Giờ check-in/out, phân ca tuần, số lần đi muộn\n- 🏖️ **Nghỉ phép & Tăng ca:** Số ngày phép còn lại, đăng ký OT, soạn đơn 1 chạm\n- 💵 **Lương & Hợp đồng:** Bảng lương thực lĩnh, chi tiết phụ cấp, hợp đồng\n- 📖 **Quy định công ty:** Tra cứu quy chế kèm trích dẫn văn bản chính thức\n- ✍️ **Soạn thảo văn bản:** Viết email xin phép, thư bàn giao công việc\n\nAnh/chị cần em hỗ trợ điều gì hôm nay ạ? ✨',
    intent: 'overview',
    provider: 'database',
    timestamp: formatTimeNow(),
};

const SESSIONS_STORAGE_KEY = 'hrms_ai_chat_sessions_v1';
const CURRENT_SESSION_ID_KEY = 'hrms_ai_current_session_id';

export default function Chatbot() {
    const [sessions, setSessions] = useState<ChatSession[]>(() => {
        try {
            const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch {}
        return [
            {
                id: 'default-session',
                title: 'Cuộc trò chuyện mới',
                updatedAt: new Date().toISOString(),
                messages: [DEFAULT_INTRO_MESSAGE],
            },
        ];
    });

    const [currentSessionId, setCurrentSessionId] = useState<string>(() => {
        try {
            return localStorage.getItem(CURRENT_SESSION_ID_KEY) || 'default-session';
        } catch {
            return 'default-session';
        }
    });

    const currentSession = useMemo(() => {
        return (
            sessions.find((s) => s.id === currentSessionId) ||
            sessions[0] || {
                id: 'default-session',
                title: 'Cuộc trò chuyện mới',
                updatedAt: new Date().toISOString(),
                messages: [DEFAULT_INTRO_MESSAGE],
            }
        );
    }, [sessions, currentSessionId]);

    const messages = currentSession.messages;

    const [question, setQuestion] = useState('');
    const [isSending, setIsSending] = useState(false);
    const [serviceStatus, setServiceStatus] = useState<OperationalStatus>({ status: 'loading' });
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    const [activeCategoryIndex, setActiveCategoryIndex] = useState(0);

    const abortControllerRef = useRef<AbortController | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);

    const canSend = useMemo(() => question.trim().length > 0 && !isSending, [question, isSending]);

    // Save sessions to localStorage
    useEffect(() => {
        try {
            localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions));
            localStorage.setItem(CURRENT_SESSION_ID_KEY, currentSessionId);
        } catch {}
    }, [sessions, currentSessionId]);

    // Check operational status
    useEffect(() => {
        let isMounted = true;
        apiGet('/chatbot/status')
            .then((res: any) => {
                if (isMounted && res?.data) {
                    setServiceStatus(res.data);
                }
            })
            .catch(() => {
                if (isMounted) {
                    setServiceStatus({ status: 'degraded', active_model: 'CSDL nội bộ (Offline)' });
                }
            });
        return () => {
            isMounted = false;
        };
    }, []);

    // Auto-scroll on messages change
    useEffect(() => {
        scrollRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, [messages, isSending]);

    const updateCurrentSessionMessages = (updater: (prev: ChatMessage[]) => ChatMessage[]) => {
        setSessions((prevSessions) =>
            prevSessions.map((sess) => {
                if (sess.id !== currentSession.id) return sess;
                const nextMessages = updater(sess.messages);
                let title = sess.title;
                if (title === 'Cuộc trò chuyện mới') {
                    const firstUserMsg = nextMessages.find((m) => m.role === 'user');
                    if (firstUserMsg) {
                        title = firstUserMsg.content.slice(0, 36) + (firstUserMsg.content.length > 36 ? '...' : '');
                    }
                }
                return {
                    ...sess,
                    title,
                    updatedAt: new Date().toISOString(),
                    messages: nextMessages,
                };
            })
        );
    };

    const handleNewChat = () => {
        if (isSending) handleStopGenerating();
        const newId = `session-${Date.now()}`;
        const newSession: ChatSession = {
            id: newId,
            title: 'Cuộc trò chuyện mới',
            updatedAt: new Date().toISOString(),
            messages: [
                {
                    ...DEFAULT_INTRO_MESSAGE,
                    id: `intro-${Date.now()}`,
                    timestamp: formatTimeNow(),
                },
            ],
        };
        setSessions((prev) => [newSession, ...prev]);
        setCurrentSessionId(newId);
        setQuestion('');
    };

    const handleDeleteSession = (sessionId: string, e: React.MouseEvent) => {
        e.stopPropagation();
        if (sessions.length <= 1) {
            handleNewChat();
            return;
        }
        setSessions((prev) => prev.filter((s) => s.id !== sessionId));
        if (currentSessionId === sessionId) {
            const remaining = sessions.filter((s) => s.id !== sessionId);
            if (remaining.length > 0) setCurrentSessionId(remaining[0].id);
        }
    };

    const handleStopGenerating = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        setIsSending(false);
        updateCurrentSessionMessages((prev) =>
            prev.map((m) => (m.isStreaming ? { ...m, isStreaming: false } : m))
        );
    };

    const handleCopy = (text: string, index: number) => {
        navigator.clipboard.writeText(text);
        setCopiedIndex(index);
        setTimeout(() => setCopiedIndex(null), 2000);
    };

    const ask = async (value?: string) => {
        const text = String(value ?? question).trim();
        if (!text || isSending) return;

        const userMsgId = `u-${Date.now()}`;
        const botMsgId = `b-${Date.now()}`;

        const newUserMsg: ChatMessage = {
            id: userMsgId,
            role: 'user',
            content: text,
            timestamp: formatTimeNow(),
        };

        const newBotMsg: ChatMessage = {
            id: botMsgId,
            role: 'assistant',
            content: '',
            isStreaming: true,
            provider: 'Đang kết nối...',
            timestamp: formatTimeNow(),
        };

        updateCurrentSessionMessages((prev) => [...prev, newUserMsg, newBotMsg]);
        setQuestion('');
        setIsSending(true);

        const recentHistory = messages
            .filter((m) => m.role === 'user' || m.role === 'assistant')
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.content }));

        const abortController = new AbortController();
        abortControllerRef.current = abortController;

        try {
            // Thử truyền phát dữ liệu thời gian thực (SSE Stream)
            const streamUrl = `${API_BASE}/chatbot/stream`;
            const response = await fetch(streamUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ question: text, history: recentHistory }),
                signal: abortController.signal,
            });

            if (!response.ok || !response.body) {
                // Fallback về API POST truyền thống nếu stream không được hỗ trợ
                const fallbackRes: any = await apiPost('/chatbot/ask', {
                    question: text,
                    history: recentHistory,
                });
                const resData = fallbackRes?.data || {};
                const payload = resData.data || {};
                updateCurrentSessionMessages((prev) =>
                    prev.map((m) =>
                        m.id === botMsgId
                            ? {
                                  ...m,
                                  content: resData.answer || 'Không có phản hồi.',
                                  intent: resData.intent,
                                  provider: resData.provider,
                                  timings: resData.timings,
                                  citations: payload.citations,
                                  actionDraft: payload.actionDraft,
                                  isStreaming: false,
                              }
                            : m
                    )
                );
                return;
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder('utf-8');
            let buffer = '';
            let accumulatedContent = '';

            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const events = buffer.split('\n\n');
                buffer = events.pop() || '';

                for (const rawEvent of events) {
                    const lines = rawEvent.split('\n');
                    let eventName = '';
                    let eventDataStr = '';

                    for (const line of lines) {
                        if (line.startsWith('event:')) {
                            eventName = line.slice(6).trim();
                        } else if (line.startsWith('data:')) {
                            eventDataStr = line.slice(5).trim();
                        }
                    }

                    if (!eventDataStr) continue;

                    try {
                        const parsedData = JSON.parse(eventDataStr);

                        if (eventName === 'metadata') {
                            updateCurrentSessionMessages((prev) =>
                                prev.map((m) =>
                                    m.id === botMsgId
                                        ? {
                                              ...m,
                                              intent: parsedData.intent,
                                              provider: parsedData.provider,
                                              timings: parsedData.timings,
                                              citations: parsedData.data?.citations,
                                              actionDraft: parsedData.data?.actionDraft,
                                          }
                                        : m
                                )
                            );
                        } else if (eventName === 'token') {
                            if (parsedData.text) {
                                accumulatedContent += parsedData.text;
                                updateCurrentSessionMessages((prev) =>
                                    prev.map((m) =>
                                        m.id === botMsgId
                                            ? {
                                                  ...m,
                                                  content: accumulatedContent,
                                              }
                                            : m
                                    )
                                );
                            }
                        } else if (eventName === 'done') {
                            updateCurrentSessionMessages((prev) =>
                                prev.map((m) =>
                                    m.id === botMsgId
                                        ? {
                                              ...m,
                                              content: parsedData.answer || accumulatedContent,
                                              intent: parsedData.intent,
                                              provider: parsedData.provider,
                                              timings: parsedData.timings,
                                              citations: parsedData.data?.citations,
                                              actionDraft: parsedData.data?.actionDraft,
                                              isStreaming: false,
                                          }
                                        : m
                                )
                            );
                        } else if (eventName === 'error') {
                            updateCurrentSessionMessages((prev) =>
                                prev.map((m) =>
                                    m.id === botMsgId
                                        ? {
                                              ...m,
                                              content: `⚠️ ${parsedData.message || 'Lỗi xử lý luồng AI'}`,
                                              intent: 'error',
                                              provider: 'error',
                                              isStreaming: false,
                                          }
                                        : m
                                )
                            );
                        }
                    } catch {}
                }
            }
        } catch (error: any) {
            if (error.name === 'AbortError') {
                updateCurrentSessionMessages((prev) =>
                    prev.map((m) =>
                        m.id === botMsgId ? { ...m, isStreaming: false } : m
                    )
                );
            } else {
                updateCurrentSessionMessages((prev) =>
                    prev.map((m) =>
                        m.id === botMsgId
                            ? {
                                  ...m,
                                  content:
                                      m.content ||
                                      `⚠️ Không thể kết nối với dịch vụ AI (${error?.message || 'Lỗi mạng'}).`,
                                  intent: 'error',
                                  provider: 'error',
                                  isStreaming: false,
                              }
                            : m
                    )
                );
            }
        } finally {
            setIsSending(false);
            abortControllerRef.current = null;
        }
    };

    const handleConfirmAction = async (messageId: string, token: string) => {
        updateCurrentSessionMessages((prev) =>
            prev.map((m) => (m.id === messageId ? { ...m, actionSubmitting: true } : m))
        );
        try {
            const res: any = await apiPost('/chatbot/action/confirm', { confirmation_token: token });
            updateCurrentSessionMessages((prev) =>
                prev.map((m) =>
                    m.id === messageId
                        ? { ...m, actionSubmitting: false, actionConfirmed: true }
                        : m
                )
            );
            const confirmationMsg: ChatMessage = {
                id: `confirm-res-${Date.now()}`,
                role: 'assistant',
                content:
                    res?.message ||
                    '🎉 **Yêu cầu của bạn đã được gửi thành công lên hệ thống với trạng thái Chờ duyệt!** Quản lý phụ trách và phòng Nhân sự sẽ nhận được thông báo để xử lý theo đúng quy trình.',
                intent: 'action_draft',
                provider: 'database',
                timestamp: formatTimeNow(),
            };
            updateCurrentSessionMessages((prev) => [...prev, confirmationMsg]);
        } catch (err: any) {
            updateCurrentSessionMessages((prev) =>
                prev.map((m) =>
                    m.id === messageId ? { ...m, actionSubmitting: false } : m
                )
            );
            alert(err?.message || 'Không thể xác nhận gửi đơn. Vui lòng thử lại.');
        }
    };

    const handleSubmit = (event: FormEvent) => {
        event.preventDefault();
        void ask();
    };

    return (
        <div className="h-[calc(100vh-8rem)] overflow-hidden flex flex-col gap-2.5">
            {/* Top Compact Header */}
            <header className="shrink-0 flex flex-col gap-2 md:flex-row md:items-center md:justify-between bg-white border border-outline-variant/30 rounded-xl px-4 py-2.5 shadow-sm">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-secondary/20 to-secondary/10 border border-secondary/30 text-secondary flex items-center justify-center shrink-0 shadow-sm">
                        <Bot size={22} className="text-secondary" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <h1 className="text-base font-extrabold text-primary-container tracking-tight truncate">
                                Trợ Lý Ảo Nhân Sự AI
                            </h1>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-secondary/10 text-secondary border border-secondary/20">
                                <ShieldCheck size={11} />
                                Ollama AI (Air-Gapped)
                            </span>
                        </div>
                        <p className="text-xs text-outline font-medium truncate mt-0.5">
                            Hỏi đáp tự nhiên • 100% On-Premises bảo mật nội bộ • Căn cứ dữ liệu MongoDB • Phân quyền Zero-Trust
                        </p>
                    </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface/60 border border-outline-variant/30 text-xs">
                        <Bot size={13} className="text-secondary" />
                        <span className="font-semibold text-primary-container truncate max-w-[150px]">
                            {serviceStatus.active_model || 'CSDL nội bộ'}
                        </span>
                        {serviceStatus.status === 'ready' && (
                            <span className="w-2 h-2 rounded-full bg-emerald-500" title="Sẵn sàng" />
                        )}
                        {serviceStatus.status === 'degraded' && (
                            <span className="w-2 h-2 rounded-full bg-amber-500" title="Dự phòng CSDL" />
                        )}
                        {serviceStatus.status === 'offline' && (
                            <span className="w-2 h-2 rounded-full bg-rose-500" title="Mất kết nối" />
                        )}
                    </div>

                    <button
                        type="button"
                        onClick={handleNewChat}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-secondary text-white text-xs font-bold hover:bg-secondary/90 transition shadow-sm active:scale-95"
                    >
                        <Plus size={15} />
                        <span>Cuộc trò chuyện mới</span>
                    </button>
                </div>
            </header>

            {/* Main Content: Sidebar + Chat Feed */}
            <div className="grid grid-cols-1 lg:grid-cols-[280px_minmax(0,1fr)] gap-2.5 flex-1 min-h-0 overflow-hidden">
                {/* Left Sidebar: Recent Sessions & Quick Prompt Library */}
                <aside className="hidden lg:flex flex-col gap-2.5 min-h-0 overflow-hidden">
                    {/* Sessions List */}
                    <div className="bg-white border border-outline-variant/30 rounded-xl p-3 shadow-sm flex flex-col max-h-[40%] min-h-[140px]">
                        <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-primary-container">
                                <History size={14} className="text-secondary" />
                                <span>Lịch sử hội thoại</span>
                            </div>
                            <span className="text-[10px] text-outline font-semibold">
                                {sessions.length} phiên
                            </span>
                        </div>

                        <div className="space-y-1 overflow-y-auto pr-1 flex-1">
                            {sessions.map((sess) => (
                                <div
                                    key={sess.id}
                                    onClick={() => setCurrentSessionId(sess.id)}
                                    className={cn(
                                        'group flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg text-xs font-medium cursor-pointer transition border',
                                        sess.id === currentSessionId
                                            ? 'bg-secondary/10 border-secondary/40 text-secondary font-bold shadow-xs'
                                            : 'hover:bg-surface/70 border-transparent text-primary-container'
                                    )}
                                >
                                    <div className="flex items-center gap-2 min-w-0">
                                        <MessageSquare size={13} className="shrink-0 text-outline group-hover:text-secondary" />
                                        <span className="truncate">{sess.title}</span>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={(e) => handleDeleteSession(sess.id, e)}
                                        title="Xóa phiên này"
                                        className="opacity-0 group-hover:opacity-100 hover:text-rose-600 transition p-0.5 rounded"
                                    >
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Quick Suggestion Tabs */}
                    <div className="bg-white border border-outline-variant/30 rounded-xl p-3 shadow-sm flex flex-col flex-1 min-h-0">
                        <div className="flex items-center gap-1.5 mb-2.5 shrink-0">
                            <Wand2 size={14} className="text-secondary" />
                            <h2 className="text-xs font-bold text-primary-container">Gợi ý thông minh</h2>
                        </div>

                        {/* Category selector pills */}
                        <div className="flex flex-wrap gap-1 mb-2.5 shrink-0">
                            {PROMPT_CATEGORIES.map((cat, idx) => (
                                <button
                                    key={cat.name}
                                    type="button"
                                    onClick={() => setActiveCategoryIndex(idx)}
                                    className={cn(
                                        'px-2 py-1 rounded-md text-[10px] font-bold transition',
                                        activeCategoryIndex === idx
                                            ? 'bg-secondary text-white shadow-xs'
                                            : 'bg-surface text-outline hover:bg-surface-variant/40'
                                    )}
                                >
                                    {cat.name}
                                </button>
                            ))}
                        </div>

                        {/* List of prompts in selected category */}
                        <div className="space-y-1.5 overflow-y-auto pr-1 flex-1">
                            {PROMPT_CATEGORIES[activeCategoryIndex].prompts.map((prompt) => (
                                <button
                                    key={prompt}
                                    type="button"
                                    onClick={() => void ask(prompt)}
                                    disabled={isSending}
                                    className="group w-full text-left px-2.5 py-2 rounded-lg border border-outline-variant/25 text-[11px] font-medium text-primary-container hover:border-secondary/40 hover:bg-secondary/5 transition-colors disabled:opacity-60 flex items-start gap-2"
                                >
                                    <MessageSquareText size={13} className="mt-0.5 text-outline group-hover:text-secondary shrink-0" />
                                    <span className="leading-snug">{prompt}</span>
                                </button>
                            ))}
                        </div>
                    </div>
                </aside>

                {/* Right Area: Chat Feed & Floating Input */}
                <section className="bg-white border border-outline-variant/30 rounded-xl shadow-sm flex flex-col h-full min-h-0 overflow-hidden">
                    {/* Chat Messages Feed */}
                    <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4 bg-slate-50/50">
                        {messages.map((message, index) => {
                            const isUser = message.role === 'user';
                            return (
                                <div
                                    key={message.id || `${message.role}-${index}`}
                                    className={cn('flex gap-3', isUser && 'justify-end')}
                                >
                                    {!isUser && (
                                        <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-secondary to-secondary-container text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                                            <Bot size={17} />
                                        </div>
                                    )}

                                    <div
                                        className={cn(
                                            'max-w-[92%] md:max-w-[82%] rounded-2xl px-4 py-3.5 border text-sm leading-relaxed break-words shadow-xs',
                                            isUser
                                                ? 'bg-primary-container text-white border-primary-container rounded-tr-xs'
                                                : 'bg-white text-primary-container border-outline-variant/30 rounded-tl-xs'
                                        )}
                                    >
                                        {!isUser && (
                                            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 pb-2 border-b border-outline-variant/20">
                                                <div className="flex items-center gap-1.5">
                                                    <span className="px-2 py-0.5 rounded-md bg-secondary/10 text-secondary text-[10px] font-black uppercase tracking-wider">
                                                        {formatIntent(message.intent)}
                                                    </span>
                                                    <span className="px-2 py-0.5 rounded-md bg-surface text-outline text-[10px] font-semibold">
                                                        {formatProvider(message.provider)}
                                                    </span>
                                                </div>

                                                <div className="flex items-center gap-2 text-[10px] text-outline font-mono">
                                                    {message.timings && (
                                                        <span>
                                                            DB: {message.timings.db_ms}ms
                                                            {message.timings.llm_ms > 0 ? ` • AI: ${message.timings.llm_ms}ms` : ''}
                                                        </span>
                                                    )}
                                                    {message.timestamp && <span>{message.timestamp}</span>}
                                                </div>
                                            </div>
                                        )}

                                        {/* Rich Markdown Rendering */}
                                        <div className={cn('prose prose-sm max-w-none', isUser ? 'text-white' : 'text-slate-800')}>
                                            {isUser ? (
                                                <p className="whitespace-pre-wrap font-medium m-0">{message.content}</p>
                                            ) : (
                                                <ReactMarkdown
                                                    remarkPlugins={[remarkGfm]}
                                                    components={{
                                                        p: ({ children }) => <p className="mb-2.5 last:mb-0 leading-relaxed">{children}</p>,
                                                        strong: ({ children }) => <strong className="font-extrabold text-primary-container">{children}</strong>,
                                                        ul: ({ children }) => <ul className="list-disc pl-5 my-2 space-y-1">{children}</ul>,
                                                        ol: ({ children }) => <ol className="list-decimal pl-5 my-2 space-y-1">{children}</ol>,
                                                        li: ({ children }) => <li className="leading-snug">{children}</li>,
                                                        h1: ({ children }) => <h1 className="text-base font-extrabold text-primary-container mt-3 mb-1.5">{children}</h1>,
                                                        h2: ({ children }) => <h2 className="text-sm font-extrabold text-primary-container mt-2.5 mb-1.5">{children}</h2>,
                                                        h3: ({ children }) => <h3 className="text-xs font-bold text-primary-container mt-2 mb-1">{children}</h3>,
                                                        blockquote: ({ children }) => (
                                                            <blockquote className="border-l-4 border-secondary/60 bg-secondary/5 pl-3 py-1 my-2 rounded-r italic text-outline">
                                                                {children}
                                                            </blockquote>
                                                        ),
                                                        table: ({ children }) => (
                                                            <div className="overflow-x-auto my-3 rounded-lg border border-outline-variant/30">
                                                                <table className="min-w-full text-xs divide-y divide-outline-variant/30">
                                                                    {children}
                                                                </table>
                                                            </div>
                                                        ),
                                                        thead: ({ children }) => <thead className="bg-surface/70 font-bold">{children}</thead>,
                                                        th: ({ children }) => <th className="px-3 py-2 text-left font-bold text-primary-container">{children}</th>,
                                                        td: ({ children }) => <td className="px-3 py-2 border-t border-outline-variant/20">{children}</td>,
                                                        code: ({ children }) => (
                                                            <code className="bg-surface/80 border border-outline-variant/20 px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold text-secondary">
                                                                {children}
                                                            </code>
                                                        ),
                                                    }}
                                                >
                                                    {message.content}
                                                </ReactMarkdown>
                                            )}

                                            {/* Blinking Cursor while streaming */}
                                            {message.isStreaming && (
                                                <span className="inline-block w-2 h-4 ml-1 bg-secondary align-middle animate-pulse" />
                                            )}
                                        </div>

                                        {/* Citations Card */}
                                        {message.citations && message.citations.length > 0 && (
                                            <div className="mt-3 pt-3 border-t border-outline-variant/30 space-y-2">
                                                <div className="flex items-center gap-1.5 text-xs font-bold text-secondary">
                                                    <BookOpen size={14} />
                                                    <span>Tài liệu tham chiếu nội bộ đã phê duyệt:</span>
                                                </div>
                                                <div className="grid grid-cols-1 gap-2">
                                                    {message.citations.map((c, cIdx) => (
                                                        <div key={cIdx} className="bg-surface/60 border border-outline-variant/20 rounded-lg p-2.5 text-xs">
                                                            <div className="flex items-center justify-between font-bold text-primary-container">
                                                                <span>{c.document_name} ({c.document_code})</span>
                                                                <span className="text-[10px] text-outline font-medium">
                                                                    v{c.version} • HL: {c.effective_date}
                                                                </span>
                                                            </div>
                                                            <div className="text-secondary font-semibold mt-1">{c.section_title}</div>
                                                            <div className="text-outline mt-0.5 line-clamp-3 italic">"{c.content}"</div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {/* Action Draft Card */}
                                        {message.actionDraft && (
                                            <div className="mt-3.5 pt-3 border-t border-outline-variant/30">
                                                <div className="bg-secondary/5 border border-secondary/30 rounded-xl p-3.5 shadow-xs">
                                                    <div className="flex items-center justify-between gap-2 mb-2">
                                                        <div className="flex items-center gap-1.5 text-xs font-bold text-secondary">
                                                            <FileCheck size={16} />
                                                            <span>{message.actionDraft.action_title}</span>
                                                        </div>
                                                        {message.actionConfirmed ? (
                                                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-emerald-100 text-emerald-800 flex items-center gap-1">
                                                                <Check size={12} /> Đã gửi thành công
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 flex items-center gap-1">
                                                                Chờ xác nhận
                                                            </span>
                                                        )}
                                                    </div>

                                                    <p className="text-xs text-primary-container font-medium mb-3 leading-relaxed">
                                                        {message.actionDraft.summary}
                                                    </p>

                                                    <div className="flex items-center justify-between text-[11px] text-outline mb-3 pt-2 border-t border-outline-variant/20">
                                                        <span>Cấp phê duyệt: <strong className="text-primary-container">{message.actionDraft.recipient}</strong></span>
                                                        <span>Hạn xác nhận: <strong className="text-primary-container">{message.actionDraft.expires_in_minutes} phút</strong></span>
                                                    </div>

                                                    {!message.actionConfirmed && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleConfirmAction(message.id, message.actionDraft!.confirmation_token)}
                                                            disabled={message.actionSubmitting}
                                                            className="w-full py-2.5 px-4 rounded-lg bg-secondary hover:bg-secondary/90 text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 active:scale-98"
                                                        >
                                                            {message.actionSubmitting ? (
                                                                <>
                                                                    <Loader2 size={14} className="animate-spin" />
                                                                    Đang gửi đơn lên hệ thống...
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Send size={14} />
                                                                    Xác nhận gửi đơn chính thức
                                                                </>
                                                            )}
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {/* Bottom Action Utilities for Assistant Message */}
                                        {!isUser && !message.isStreaming && (
                                            <div className="flex items-center gap-2 mt-2 pt-2 border-t border-outline-variant/15 text-[11px] text-outline">
                                                <button
                                                    type="button"
                                                    onClick={() => handleCopy(message.content, index)}
                                                    className="inline-flex items-center gap-1 hover:text-primary-container transition py-0.5 px-1.5 rounded hover:bg-surface"
                                                    title="Sao chép nội dung"
                                                >
                                                    {copiedIndex === index ? (
                                                        <>
                                                            <Check size={12} className="text-emerald-600" />
                                                            <span className="text-emerald-600 font-semibold">Đã sao chép!</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Copy size={12} />
                                                            <span>Sao chép</span>
                                                        </>
                                                    )}
                                                </button>

                                                {index === messages.length - 1 && index > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            const prevUser = messages[index - 1];
                                                            if (prevUser?.role === 'user') {
                                                                void ask(prevUser.content);
                                                            }
                                                        }}
                                                        className="inline-flex items-center gap-1 hover:text-primary-container transition py-0.5 px-1.5 rounded hover:bg-surface"
                                                        title="Tạo lại phản hồi"
                                                    >
                                                        <RotateCcw size={12} />
                                                        <span>Thử lại</span>
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                    {isUser && (
                                        <div className="w-8 h-8 rounded-xl bg-primary-container text-white flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                                            <UserRound size={17} />
                                        </div>
                                    )}
                                </div>
                            );
                        })}

                        <div ref={scrollRef} />
                    </div>

                    {/* Chat Input Bar */}
                    <form onSubmit={handleSubmit} className="p-3 border-t border-outline-variant/20 bg-white shrink-0">
                        <div className="flex items-end gap-2 bg-slate-50/80 border border-outline-variant/40 rounded-xl p-1.5 focus-within:ring-2 focus-within:ring-secondary/20 focus-within:border-secondary transition">
                            <textarea
                                value={question}
                                onChange={(event) => setQuestion(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.shiftKey) {
                                        event.preventDefault();
                                        void ask();
                                    }
                                }}
                                placeholder="Hỏi bất kỳ điều gì: tra cứu chấm công, ngày phép, tính lương OT, soạn đơn nghỉ phép, quy chế công ty..."
                                className="flex-1 min-h-[44px] max-h-28 bg-transparent px-3 py-2 text-sm font-medium text-primary-container resize-none focus:outline-none"
                                maxLength={1000}
                                rows={1}
                            />

                            {isSending ? (
                                <button
                                    type="button"
                                    onClick={handleStopGenerating}
                                    title="Dừng sinh phản hồi"
                                    className="h-10 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition shrink-0 shadow-sm"
                                >
                                    <Square size={14} className="fill-current" />
                                    <span>Dừng</span>
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={!canSend}
                                    title="Gửi câu hỏi (Enter)"
                                    className="h-10 w-10 rounded-lg bg-secondary text-white flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed hover:bg-secondary/90 transition shrink-0 shadow-sm active:scale-95"
                                >
                                    <Send size={18} />
                                </button>
                            )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-outline mt-2 px-1">
                            <span className="flex items-center gap-1">
                                <ShieldCheck size={12} className="text-secondary" />
                                Bảo mật On-Premises • Ràng buộc nghiêm ngặt RBAC
                            </span>
                            <span>{question.length}/1000 ký tự</span>
                        </div>
                    </form>
                </section>
            </div>
        </div>
    );
}