import { useState, useEffect } from 'react';
import {
  Search,
  Wifi,
  WifiOff,
  RefreshCw,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from './LanguageSwitcher';
import { API_BASE } from '../lib/api';
import HeaderLiveClock from './HeaderLiveClock';
import GlobalSearchModal from './GlobalSearchModal';
import NotificationPopover from './NotificationPopover';
import HelpSupportModal from './HelpSupportModal';
import QuickSettingsPopover from './QuickSettingsPopover';
import QuickActionsMenu from './QuickActionsMenu';
import UserProfileMenu from './UserProfileMenu';

export default function Topbar() {
  const { t, i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [serverStatus, setServerStatus] = useState<'connected' | 'connecting' | 'disconnected'>('connecting');
  const [isRetrying, setIsRetrying] = useState(false);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  // Monitor server health
  const checkServerHealth = async () => {
    try {
      const healthUrl = API_BASE.replace(/\/api\/v1\/?$/, '') + '/health';
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
      clearTimeout(timeoutId);
      if (res.ok) {
        setServerStatus('connected');
      } else {
        setServerStatus('disconnected');
      }
    } catch {
      setServerStatus('disconnected');
    }
  };

  useEffect(() => {
    checkServerHealth();
    const interval = setInterval(checkServerHealth, 15000);
    return () => clearInterval(interval);
  }, []);

  const handleRetry = async () => {
    setIsRetrying(true);
    setServerStatus('connecting');
    await checkServerHealth();
    setIsRetrying(false);
  };

  // Keyboard shortcut Ctrl+K or Cmd+K to open global search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Fullscreen toggle
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  };

  return (
    <>
      <header className="h-16 border-b bg-white relative z-30 flex items-center justify-between px-3 lg:px-5 shrink-0 gap-2 lg:gap-4">
        {/* Left Section: Global Search Bar */}
        <div className="flex items-center flex-1 min-w-0 max-w-md">
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className="w-full min-w-0 h-10 px-3 gap-2 bg-surface hover:bg-surface-container-low border border-outline-variant/30 hover:border-secondary/40 rounded-xl text-left flex items-center justify-between transition-all group shadow-2xs cursor-pointer"
            title={t('common:smart_search_hint')}
          >
            <div className="flex items-center gap-2.5 text-outline group-hover:text-primary transition-colors min-w-0">
              <Search size={16} className="text-outline group-hover:text-secondary shrink-0 transition-colors" />
              <span className="text-[13px] font-medium truncate text-outline group-hover:text-primary">
                {t('common:global_search_placeholder') || (isVi ? 'Tìm kiếm nhanh...' : 'Quick search...')}
              </span>
            </div>
            <div className="hidden min-[1360px]:flex items-center gap-1 shrink-0">
              <kbd className="px-1.5 py-0.5 text-[10px] font-mono font-bold text-outline/80 bg-white border border-outline-variant/30 rounded shadow-2xs group-hover:border-secondary/30 transition-colors">
                Ctrl K
              </kbd>
            </div>
          </button>
        </div>

        {/* Center Section: Live Realtime Clock & Workday Status */}
        <div className="hidden lg:flex items-center justify-center shrink-0">
          <HeaderLiveClock />
        </div>

        {/* Right Section: Actions & Utilities */}
        <div className="flex items-center gap-1.5 lg:gap-2 2xl:gap-3 shrink-0">
          {/* Quick Action Button (+ Tạo nhanh) */}
          <QuickActionsMenu />

          {/* Server Connection Status Indicator */}
          <button
            onClick={handleRetry}
            disabled={isRetrying}
            type="button"
            title={
              serverStatus === 'connected'
                ? t('common:server_online')
                : serverStatus === 'connecting'
                ? t('common:server_checking')
                : t('common:server_offline')
            }
            className={`hidden md:flex items-center gap-2 px-2.5 py-1.5 rounded-full text-xs font-semibold border transition-all cursor-pointer ${
              serverStatus === 'connected'
                ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/25 hover:bg-emerald-500/20'
                : serverStatus === 'connecting'
                ? 'bg-amber-500/10 text-amber-700 border-amber-500/25 animate-pulse'
                : 'bg-rose-500/10 text-rose-700 border-rose-500/30 hover:bg-rose-500/20 shadow-sm'
            }`}
          >
            {serverStatus === 'connected' ? (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
                </span>
                <Wifi size={13} className="text-emerald-600" />
                <span className="hidden min-[1450px]:inline text-xs font-bold">{isVi ? 'Máy chủ: Trực tuyến' : 'Server: Online'}</span>
              </>
            ) : serverStatus === 'connecting' ? (
              <>
                <RefreshCw size={13} className="animate-spin text-amber-600" />
                <span className="hidden min-[1450px]:inline text-xs font-bold">{isVi ? 'Đang kết nối...' : 'Connecting...'}</span>
              </>
            ) : (
              <>
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-rose-500"></span>
                </span>
                <WifiOff size={13} className="text-rose-600" />
                <span className="hidden min-[1450px]:inline text-xs font-bold">{isVi ? 'Mất kết nối (Thử lại)' : 'Offline (Retry)'}</span>
              </>
            )}
          </button>

          {/* Functional Icons Group */}
          <div className="flex items-center lg:gap-1 border-x px-1 lg:px-2">
            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={toggleFullscreen}
              title={isFullscreen ? (isVi ? 'Thu nhỏ màn hình (Esc)' : 'Exit Fullscreen (Esc)') : (isVi ? 'Toàn màn hình' : 'Fullscreen')}
              className="p-2 text-outline hover:text-secondary hover:bg-surface rounded-full transition-all hidden sm:flex items-center justify-center cursor-pointer"
            >
              {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
            </button>

            {/* Notification Bell */}
            <NotificationPopover />

            {/* Help & Support */}
            <HelpSupportModal />

            {/* Quick Settings */}
            <QuickSettingsPopover />
          </div>

          {/* Language Switcher */}
          <div className="hidden sm:block">
            <LanguageSwitcher />
          </div>

          {/* User Profile Pill & Dropdown */}
          <UserProfileMenu />
        </div>
      </header>

      {/* Global Search & Command Palette Modal */}
      <GlobalSearchModal isOpen={isSearchOpen} onClose={() => setIsSearchOpen(false)} />
    </>
  );
}
