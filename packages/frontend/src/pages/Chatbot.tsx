import { asApiError } from '@/lib/apiError';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import { useLocation } from 'react-router-dom';
import PolicyLibrary from '../components/PolicyLibrary';
import remarkGfm from 'remark-gfm';
import {
    BookOpen,
    Bot,
    Check,
    Copy,
    FileCheck,
    History,
    Loader2,
    MessageSquare,
    MessageSquareText,
    Plus,
    RotateCcw,
    Send,
    ShieldCheck,
    Square,
    Trash2,
    UserRound,
    Wand2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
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
    toolLabels?: string[];
    suggestions?: string[];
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
            'Tổng hợp công, phép và tăng ca của tôi tháng này',
            'So sánh công, phép và tăng ca của tôi tháng này với tháng trước',
            'Tôi cần xử lý gì tháng này?',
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
            'Tôi muốn xin nghỉ phép buổi sáng ngày mai vì việc gia đình',
            'Đăng ký tăng ca 2 tiếng hôm nay',
            'Tạo đơn giải trình quên chấm công hôm qua',
            'Trạng thái các đơn từ của tôi',
        ],
    },
    {
        name: '📊 Báo cáo quản lý',
        reports: true,
        prompts: ['Báo cáo quản trị tháng này', 'Cảnh báo quản trị', 'Phân tích chấm công tháng trước'],
    },
    {
        name: '🏢 Quản trị (Admin/HR)',
        management: true,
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
            'Thủ tục xin nghỉ phép gồm những bước nào?',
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
        personal_report: 'Tổng hợp cá nhân',
        management_trends: 'So sánh theo tháng',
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
        return 'Dữ liệu nội bộ';
    }
    if (provider === 'fallback') return 'CSDL nội bộ (Dự phòng)';
    if (provider === 'policy:protected') return 'Bảo vệ quyền riêng tư (RBAC)';
    return provider;
}

const DEFAULT_INTRO_MESSAGE: ChatMessage = {
    id: 'intro-msg',
    role: 'assistant',
    content: 'Mình là **trợ lý nhân sự HRMS**. Bạn có thể hỏi về bảng công, phép, tăng ca, lương và quy định nội bộ.\n\n' +
        'Thử hỏi **“Tổng hợp công, phép và tăng ca của tôi tháng này”**, sau đó hỏi **“Còn tháng trước?”**\n\n' +
        'Nếu cần gửi đơn, bạn có thể bổ sung thông tin qua nhiều tin nhắn. Mình chỉ gửi sau khi bạn xác nhận.',
    intent: 'overview',
    provider: 'database',
    timestamp: formatTimeNow(),
};

export default function Chatbot() {
    const { user } = useAuth();
    if (!user) return null;
    const scope = [user._id, user.employee_id, ...user.roles].join('-');
    const management = user.roles.some(role => ['Admin', 'HR'].includes(role));
    return <AgentChat key={scope} scope={scope} management={management} reports={management || user.roles.includes('Manager')} />;
}

function AgentChat({ scope, management, reports }: { scope: string; management: boolean; reports: boolean }) {
    const location = useLocation();
    const categories = PROMPT_CATEGORIES.filter(category => (!category.management || management) && (!category.reports || reports));
    const SESSIONS_STORAGE_KEY = 'hrms_agent_sessions_v2_' + scope;
    const CURRENT_SESSION_ID_KEY = 'hrms_agent_current_v2_' + scope;
    const { t } = useTranslation();
    const [sessions, setSessions] = useState<ChatSession[]>(() => {
        try {
            const raw = sessionStorage.getItem(SESSIONS_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch {}
        return [
            {
                id: 'web-' + Date.now(),
                title: 'Cuộc trò chuyện mới',
                updatedAt: new Date().toISOString(),
                messages: [DEFAULT_INTRO_MESSAGE],
            },
        ];
    });

    const [currentSessionId, setCurrentSessionId] = useState<string>(() => {
        try {
            return sessionStorage.getItem(CURRENT_SESSION_ID_KEY) || sessions[0].id;
        } catch {
            return sessions[0].id;
        }
    });

    const currentSession = useMemo(() => {
        return (
            sessions.find((s) => s.id === currentSessionId) ||
            sessions[0] || {
                id: 'default-session',
                title: t('chatbot:default_session_title'),
                updatedAt: new Date().toISOString(),
                messages: [DEFAULT_INTRO_MESSAGE],
            }
        );
    }, [sessions, currentSessionId, t]);

    const messages = currentSession.messages;

    const [question, setQuestion] = useState('');
    useEffect(() => {
        if (reports && new URLSearchParams(location.search).get('report') === 'alerts') {
            setQuestion('Cảnh báo quản trị');
        }
    }, [location, reports]);

    const [isSending, setIsSending] = useState(false);
    const [serviceStatus, setServiceStatus] = useState<OperationalStatus>({ status: 'loading' });
    const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
    const [activeCategoryIndex, setActiveCategoryIndex] = useState(0);

    const inputRef = useRef<HTMLTextAreaElement | null>(null);
    const abortControllerRef = useRef<AbortController | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);

    const canSend = useMemo(() => question.trim().length > 0 && !isSending, [question, isSending]);

    // Scope transcripts to the signed-in user and keep draft tokens in memory only.
    useEffect(() => {
        try {
            sessionStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(sessions, (key, value) =>
                key === 'actionDraft' ? undefined : value));
            sessionStorage.setItem(CURRENT_SESSION_ID_KEY, currentSessionId);
        } catch {}
    }, [sessions, currentSessionId, SESSIONS_STORAGE_KEY, CURRENT_SESSION_ID_KEY]);

    // Check operational status
    useEffect(() => {
        let isMounted = true;
        apiGet('/chatbot/status')
            .then((res) => {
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
            setSessions(prev => prev.filter(s => s.id !== sessionId));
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
        if (!text || isSending || messages.some(m => m.actionSubmitting)) return;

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

        updateCurrentSessionMessages((prev) => [
            ...prev.map(m => m.actionDraft && !m.actionConfirmed ? { ...m, actionDraft: undefined } : m),
            newUserMsg, newBotMsg,
        ]);
        setQuestion('');
        setIsSending(true);

        const recentHistory = messages
            .filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.citations?.length && !m.actionDraft))
            .slice(-6)
            .map((m) => ({ role: m.role, content: m.content.slice(0, 480) }));

        const abortController = new AbortController();
        abortControllerRef.current = abortController;

        try {
            // Thử truyền phát dữ liệu thời gian thực (SSE Stream)
            const streamUrl = `${API_BASE}/chatbot/stream`;
            const response = await fetch(streamUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ question: text, history: recentHistory, session_id: currentSession.id }),
                signal: abortController.signal,
            });

            if (!response.ok || !response.body) {
                // Fallback về API POST truyền thống nếu stream không được hỗ trợ
                const fallbackRes = await apiPost('/chatbot/ask', {
                    question: text,
                    history: recentHistory,
                    session_id: currentSession.id,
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
                                  suggestions: payload.suggestions,
                                  toolLabels: payload.items?.map((item: { label: string }) => item.label),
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
                                              suggestions: parsedData.data?.suggestions,
                                              toolLabels: parsedData.data?.items?.map((item: { label: string }) => item.label),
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
                                              suggestions: parsedData.data?.suggestions,
                                              toolLabels: parsedData.data?.items?.map((item: { label: string }) => item.label),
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
        } catch (cause) {
            const error = asApiError(cause);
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
            const res = await apiPost('/chatbot/action/confirm', { confirmation_token: token });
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
        } catch (cause) {
            const err = asApiError(cause);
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
        <div className="h-full min-h-[32rem] overflow-hidden flex flex-col gap-4">
            {/* Top Compact Header */}
            <header className="shrink-0 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between bg-white border border-outline-variant/30 rounded-xl px-4 py-2.5 shadow-sm">
                <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-secondary/20 to-secondary/10 border border-secondary/30 text-secondary flex items-center justify-center shrink-0 shadow-sm">
                        <Bot size={22} className="text-secondary" />
                    </div>
                    <div className="min-w-0">
                        <div className="flex items-center gap-2">
                            <h1 className="text-lg font-extrabold text-primary-container tracking-tight">
                                {t('chatbot:title')}
                            </h1>
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap bg-secondary/10 text-secondary border border-secondary/20">
                                <ShieldCheck size={11} />
                                HRMS Agent
                            </span>
                        </div>
                        <p className="text-xs text-outline font-medium mt-0.5">
                            {t('chatbot:subtitle')}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {management && <PolicyLibrary />}
                    <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-surface/60 border border-outline-variant/30 text-xs">
                        <Bot size={13} className="text-secondary" />
                        <span className="font-semibold text-primary-container truncate max-w-[150px]">
                            {serviceStatus.active_model || t('chatbot:internal_database')}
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
                        className="inline-flex items-center gap-1.5 px-3 h-9 rounded-lg bg-secondary text-white text-xs font-bold hover:bg-secondary/90 transition shadow-sm active:scale-95"
                    >
                        <Plus size={15} />
                        <span>{t('chatbot:new_chat')}</span>
                    </button>
                </div>
            </header>

            {/* Main Content: Sidebar + Chat Feed */}
            <div className="grid grid-cols-1 lg:grid-cols-[16rem_minmax(0,1fr)] gap-4 flex-1 min-h-0 overflow-hidden">
                {/* Left Sidebar: Recent Sessions & Quick Prompt Library */}
                <aside className="hidden lg:flex flex-col gap-2.5 min-h-0 overflow-hidden">
                    {/* Sessions List */}
                    <div className="bg-white border border-outline-variant/30 rounded-xl p-3 shadow-sm flex flex-col max-h-[40%] min-h-[140px]">
                        <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                            <div className="flex items-center gap-1.5 text-xs font-bold text-primary-container">
                                <History size={14} className="text-secondary" />
                                <span>{t('chatbot:chat_history')}</span>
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
                            {categories.map((cat, idx) => (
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
                            {categories[activeCategoryIndex].prompts.map((prompt) => (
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
                                                    disallowedElements={['img', 'a']}
                                                    unwrapDisallowed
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
                                                    <span>{t('chatbot:approved_citations')}</span>
                                                </div>
                                                <div className="grid grid-cols-1 gap-2">
                                                    {message.citations.map((c, cIdx) => (
                                                        <div key={cIdx} className="bg-surface/60 border border-outline-variant/20 rounded-lg p-2.5 text-xs">
                                                            <div className="flex items-center justify-between font-bold text-primary-container">
                                                                <span>{c.document_name} ({c.document_code})</span>
                                                                <span className="text-[10px] text-outline font-medium">
                                                                    v{c.version} • {t('chatbot:effective_date_short')}: {c.effective_date}
                                                                </span>
                                                            </div>
                                                            <div className="text-secondary font-semibold mt-1">{c.section_title}</div>
                                                            <div className="text-outline mt-0.5 line-clamp-3 italic">"{c.content}"</div>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}

                                        {message.suggestions?.length && message === messages.at(-1) ? (
                                            <div className="mt-3 flex flex-wrap gap-2">
                                                {message.suggestions.map(suggestion => (
                                                    <button key={suggestion} type="button" disabled={isSending}
                                                        className="rounded-lg border border-secondary/30 px-3 py-2 text-xs font-semibold text-secondary hover:bg-secondary/10"
                                                        onClick={() => void ask(suggestion)}>{suggestion}</button>
                                                ))}
                                            </div>
                                        ) : null}
                                        {message.toolLabels?.length && message.intent === 'personal_report' ? (
                                            <div className="mt-3 flex flex-wrap gap-1.5 text-xs text-secondary">
                                                {message.toolLabels.map(label => (
                                                    <span key={label} className="rounded-full bg-secondary/10 px-2.5 py-1">✓ {label}</span>
                                                ))}
                                            </div>
                                        ) : null}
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
                                                                <Check size={12} /> {t('chatbot:submitted_success')}
                                                            </span>
                                                        ) : (
                                                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-amber-100 text-amber-800 flex items-center gap-1">
                                                                {t('chatbot:waiting_confirmation')}
                                                            </span>
                                                        )}
                                                    </div>

                                                    <p className="text-xs text-primary-container font-medium mb-3 leading-relaxed">
                                                        {message.actionDraft.summary}
                                                    </p>

                                                    <div className="flex items-center justify-between text-[11px] text-outline mb-3 pt-2 border-t border-outline-variant/20">
                                                        <span>{t('chatbot:approver')} <strong className="text-primary-container">{message.actionDraft.recipient}</strong></span>
                                                        <span>{t('chatbot:confirmation_deadline')} <strong className="text-primary-container">{message.actionDraft.expires_in_minutes} {t('chatbot:minutes')}</strong></span>
                                                    </div>

                                                    {!message.actionConfirmed && (
                                                        <div className="mb-2 flex gap-4 text-xs font-semibold">
                                                            <button type="button" disabled={isSending || message.actionSubmitting}
                                                                onClick={() => { setQuestion('Đổi sang '); inputRef.current?.focus(); }}>Chỉnh sửa</button>
                                                            <button type="button" className="text-red-600" disabled={isSending || message.actionSubmitting}
                                                                onClick={() => void ask('Hủy bản nháp')}>Hủy bản nháp</button>
                                                        </div>
                                                    )}
                                                    {!message.actionConfirmed && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleConfirmAction(message.id, message.actionDraft?.confirmation_token)}
                                                            disabled={isSending || message.actionSubmitting}
                                                            className="w-full py-2.5 px-4 rounded-lg bg-secondary hover:bg-secondary/90 text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-60 active:scale-98"
                                                        >
                                                            {message.actionSubmitting ? (
                                                                <>
                                                                    <Loader2 size={14} className="animate-spin" />
                                                                    {t('chatbot:submitting_request')}
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Send size={14} />
                                                                    {t('chatbot:confirm_send_request')}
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
                                                    title={t('chatbot:copy_content')}
                                                >
                                                    {copiedIndex === index ? (
                                                        <>
                                                            <Check size={12} className="text-emerald-600" />
                                                            <span className="text-emerald-600 font-semibold">{t('chatbot:copied')}</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Copy size={12} />
                                                            <span>{t('chatbot:copy')}</span>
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
                                                        title={t('chatbot:regenerate_response')}
                                                    >
                                                        <RotateCcw size={12} />
                                                        <span>{t('chatbot:retry')}</span>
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
                                ref={inputRef}
                                value={question}
                                onChange={(event) => setQuestion(event.target.value)}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' && !event.shiftKey) {
                                        event.preventDefault();
                                        void ask();
                                    }
                                }}
                                placeholder={t('chatbot:input_placeholder')}
                                className="flex-1 min-h-[44px] max-h-28 bg-transparent px-3 py-2 text-sm font-medium text-primary-container resize-none focus:outline-none"
                                maxLength={1000}
                                rows={1}
                            />

                            {isSending ? (
                                <button
                                    type="button"
                                    onClick={handleStopGenerating}
                                    title={t('chatbot:stop_generating')}
                                    className="h-10 px-3 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition shrink-0 shadow-sm"
                                >
                                    <Square size={14} className="fill-current" />
                                    <span>{t('chatbot:stop_generating')}</span>
                                </button>
                            ) : (
                                <button
                                    type="submit"
                                    disabled={!canSend}
                                    title={t('chatbot:send_question')}
                                    className="h-10 w-10 rounded-lg bg-secondary text-white flex items-center justify-center disabled:opacity-40 disabled:cursor-not-allowed hover:bg-secondary/90 transition shrink-0 shadow-sm active:scale-95"
                                >
                                    <Send size={18} />
                                </button>
                            )}
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-outline mt-2 px-1">
                            <span className="flex items-center gap-1">
                                <ShieldCheck size={12} className="text-secondary" />
                                {t('chatbot:security_disclaimer')}
                            </span>
                            <span>{t('chatbot:chars_count', { count: question.length })}</span>
                        </div>
                    </form>
                </section>
            </div>
        </div>
    );
}
