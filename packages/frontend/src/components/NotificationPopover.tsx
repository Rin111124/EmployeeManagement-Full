import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Info,
  CalendarCheck,
  Check,
  Trash2,
  ExternalLink,
  ShieldAlert,
} from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';
import { apiGet } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

export interface NotificationItem {
  id: string;
  title: string;
  message: string;
  time: string;
  timestamp: number;
  read: boolean;
  type: 'info' | 'warning' | 'success' | 'security' | 'attendance';
  link: string;
}

export default function NotificationPopover() {
  const { user } = useAuth();
  if (!user?.roles.some(role => ['Admin', 'Manager', 'HR'].includes(role))) return null;
  const scope = [user._id, ...user.roles].join('-');
  return <ManagementNotifications key={scope} scope={scope} />;
}

function ManagementNotifications({ scope }: { scope: string }) {
  const navigate = useNavigate();
  const { i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'all' | 'unread'>('all');
  const [feed, setFeed] = useState<NotificationItem[]>([]);
  const [failed, setFailed] = useState(false);
  const storageKey = 'hrms-alerts-v2-' + scope;
  const [marks, setMarks] = useState<Record<string, 'read' | 'hidden'>>(() => {
    try { return JSON.parse(sessionStorage.getItem(storageKey) || '{}') || {}; } catch { return {}; }
  });
  const popoverRef = useRef<HTMLDivElement>(null);
  useClickOutside(popoverRef, () => setIsOpen(false));
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, JSON.stringify(marks)); } catch { /* optional */ }
  }, [marks, storageKey]);

  useEffect(() => {
    let mounted = true;
    let busy = false;
    const refresh = async () => {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const response = await apiGet('/chatbot/alerts');
        if (!mounted) return;
        const now = new Date();
        setFeed(response.data.map((item: NotificationItem) => ({
          ...item, timestamp: now.getTime(),
          time: now.toLocaleTimeString(isVi ? 'vi-VN' : 'en-US', { hour: '2-digit', minute: '2-digit' }),
        })));
        setFailed(false);
      } catch {
        if (mounted) { setFeed([]); setFailed(true); }
      } finally { busy = false; }
    };
    void refresh();
    const timer = window.setInterval(refresh, 300000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      mounted = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [isVi]);

  const notifications = feed.filter(n => marks[n.id] !== 'hidden').map(n => ({ ...n, read: marks[n.id] === 'read' }));
  const unreadCount = notifications.filter(n => !n.read).length;
  const markAsRead = (id: string) => setMarks(prev => ({ ...prev, [id]: 'read' }));
  const markAllAsRead = () => setMarks(prev => ({
    ...prev, ...Object.fromEntries(notifications.map(n => [n.id, 'read'])),
  }));
  const removeNotification = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setMarks(prev => ({ ...prev, [id]: 'hidden' }));
  };
  const clearAll = () => setMarks(prev => ({
    ...prev, ...Object.fromEntries(notifications.map(n => [n.id, 'hidden'])),
  }));

  const handleNotificationClick = (item: NotificationItem) => {
    markAsRead(item.id);
    setIsOpen(false);
    navigate(item.link);
  };

  const displayList = activeTab === 'all'
    ? notifications
    : notifications.filter((n) => !n.read);

  const getIcon = (type: NotificationItem['type']) => {
    switch (type) {
      case 'warning':
        return <AlertTriangle size={16} className="text-amber-600" />;
      case 'success':
        return <CheckCircle2 size={16} className="text-emerald-600" />;
      case 'attendance':
        return <CalendarCheck size={16} className="text-secondary" />;
      case 'security':
        return <ShieldAlert size={16} className="text-rose-600" />;
      default:
        return <Info size={16} className="text-indigo-600" />;
    }
  };

  const getIconBg = (type: NotificationItem['type']) => {
    switch (type) {
      case 'warning':
        return 'bg-amber-500/10 border-amber-500/20';
      case 'success':
        return 'bg-emerald-500/10 border-emerald-500/20';
      case 'attendance':
        return 'bg-secondary/10 border-secondary/20';
      case 'security':
        return 'bg-rose-500/10 border-rose-500/20';
      default:
        return 'bg-indigo-500/10 border-indigo-500/20';
    }
  };

  return (
    <div className="relative" ref={popoverRef}>
      {/* Bell Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={unreadCount > 0 ? (isVi ? `Có ${unreadCount} thông báo chưa đọc` : `${unreadCount} unread notifications`) : (isVi ? 'Thông báo' : 'Notifications')}
        className={`p-2 rounded-full transition-all relative ${
          isOpen
            ? 'bg-secondary/10 text-secondary'
            : 'text-outline hover:text-secondary hover:bg-surface'
        }`}
      >
        <Bell size={20} />
        {unreadCount > 0 && (
          <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 bg-rose-600 text-white rounded-full text-[10px] font-black flex items-center justify-center border-2 border-white shadow-sm animate-in zoom-in-50">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {/* Popover Dropdown */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 max-w-[90vw] bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          {/* Popover Header */}
          <div className="p-4 border-b border-outline-variant/20 bg-surface/40 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-base text-primary-container">{isVi ? 'Thông báo' : 'Notifications'}</h3>
              {unreadCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-secondary/10 text-secondary border border-secondary/20">
                  {unreadCount} {isVi ? 'mới' : 'new'}
                </span>
              )}
            </div>
            {unreadCount > 0 && (
              <button
                onClick={markAllAsRead}
                className="text-xs font-bold text-secondary hover:text-secondary-container flex items-center gap-1 transition-colors"
              >
                <Check size={13} />
                {isVi ? 'Đã đọc tất cả' : 'Mark all as read'}
              </button>
            )}
          </div>

          {/* Filter Tabs */}
          <div className="flex border-b border-outline-variant/20 px-4 bg-surface/20 text-xs font-bold">
            <button
              onClick={() => setActiveTab('all')}
              className={`py-2 px-3 border-b-2 transition-all ${
                activeTab === 'all'
                  ? 'border-secondary text-secondary'
                  : 'border-transparent text-outline hover:text-primary'
              }`}
            >
              {isVi ? 'Tất cả' : 'All'} ({notifications.length})
            </button>
            <button
              onClick={() => setActiveTab('unread')}
              className={`py-2 px-3 border-b-2 transition-all ${
                activeTab === 'unread'
                  ? 'border-secondary text-secondary'
                  : 'border-transparent text-outline hover:text-primary'
              }`}
            >
              {isVi ? 'Chưa đọc' : 'Unread'} ({unreadCount})
            </button>
          </div>

          {/* Notifications List */}
          <div className="max-h-[min(24rem,50dvh)] overflow-y-auto divide-y divide-outline-variant/15 custom-scrollbar">
            {displayList.length > 0 ? (
              displayList.map((item) => (
                <div
                  key={item.id}
                  onClick={() => handleNotificationClick(item)}
                  className={`p-3.5 flex items-start gap-3 hover:bg-surface/80 transition-colors cursor-pointer group ${
                    !item.read ? 'bg-secondary/[0.03]' : ''
                  }`}
                >
                  <div
                    className={`p-2 rounded-xl border shrink-0 mt-0.5 ${getIconBg(
                      item.type
                    )}`}
                  >
                    {getIcon(item.type)}
                  </div>

                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <h4
                        className={`text-[13px] truncate ${
                          !item.read
                            ? 'font-extrabold text-primary-container'
                            : 'font-semibold text-primary/80'
                        }`}
                      >
                        {item.title}
                      </h4>
                      {!item.read && (
                        <span className="w-2 h-2 rounded-full bg-secondary shrink-0" />
                      )}
                    </div>
                    <p className="text-[13px] text-outline mt-1 line-clamp-2 leading-relaxed">
                      {item.message}
                    </p>
                    <div className="flex items-center justify-between mt-2 text-[11px] text-outline">
                      <span className="flex items-center gap-1 font-medium">
                        <Clock size={11} /> {item.time}
                      </span>
                      <button
                        onClick={(e) => removeNotification(item.id, e)}
                        className="hover:text-rose-700 hover:bg-rose-50 transition-colors p-1.5 rounded-md"
                        title={isVi ? 'Xoá thông báo này' : 'Remove notification'}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            ) : (
              <div className="py-10 text-center text-outline">
                <CheckCircle2 size={32} className="mx-auto text-emerald-500/60 mb-2" />
                <p className="text-xs font-bold">{failed ? 'Không tải được cảnh báo' : isVi ? 'Không có thông báo mới nào' : 'No new notifications'}</p>
                <p className="text-[11px] text-outline/70 mt-0.5">{failed ? 'Kiểm tra kết nối và quyền truy cập.' : isVi ? 'Tự cập nhật mỗi 5 phút' : 'Refreshes every 5 minutes'}</p>
              </div>
            )}
          </div>

          {/* Popover Footer */}
          <div className="p-2.5 bg-surface/50 border-t border-outline-variant/20 flex items-center justify-between text-xs px-4">
            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/requests');
              }}
              className="text-secondary hover:text-secondary-container font-bold flex items-center gap-1.5 transition-colors text-[11px]"
            >
              <span>{isVi ? 'Xem trang Yêu cầu' : 'View Requests page'}</span>
              <ExternalLink size={12} />
            </button>
            {notifications.length > 0 && (
              <button
                onClick={clearAll}
                className="text-outline hover:text-rose-600 transition-colors text-[11px] font-medium"
              >
                {isVi ? 'Xoá tất cả' : 'Clear all'}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
