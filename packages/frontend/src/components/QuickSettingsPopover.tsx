import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Settings,
  Shield,
  Clock,
  Monitor,
  Moon,
  Sun,
  Globe,
  ArrowRight,
  Sliders,
} from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';
import { useTranslation } from 'react-i18next';

export default function QuickSettingsPopover() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [isOpen, setIsOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => {
    return localStorage.getItem('theme') === 'dark';
  });

  const popoverRef = useRef<HTMLDivElement>(null);
  useClickOutside(popoverRef, () => setIsOpen(false));

  const toggleTheme = () => {
    const nextDark = !isDark;
    setIsDark(nextDark);
    if (nextDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('theme', 'light');
    }
  };

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  const toggleLanguage = () => {
    const nextLang = i18n.language === 'vi' ? 'en' : 'vi';
    i18n.changeLanguage(nextLang);
  };

  const menuItems = [
    {
      icon: Sliders,
      title: isVi ? 'Cài đặt ca & Thời gian chuẩn' : 'Shift & Standard Time Settings',
      desc: isVi ? 'Giờ làm việc 8h, giờ nghỉ trưa, làm đêm & ngày lễ' : '8h standard workday, lunch breaks, night shift & holidays',
      path: '/settings',
    },
    {
      icon: Shield,
      title: isVi ? 'Bảo mật tài khoản & 2FA' : 'Account Security & 2FA',
      desc: isVi ? 'Quản lý phiên đăng nhập, đổi mật khẩu và xác thực 2 bước' : 'Session management, password update & 2-factor authentication',
      path: '/settings',
    },
    {
      icon: Clock,
      title: isVi ? 'Quản lý ca kíp & Phân lịch' : 'Shifts & Roster Management',
      desc: isVi ? 'Cấu hình khung giờ ca sáng, chiều, đêm và phân công' : 'Configure morning, afternoon, night slots & assignments',
      path: '/scheduling',
    },
    {
      icon: Monitor,
      title: isVi ? 'Thiết bị & Kiosk điểm danh' : 'Devices & Attendance Kiosk',
      desc: isVi ? 'Kết nối máy chấm công khuôn mặt, token và IP' : 'Connect facial recognition kiosks, tokens & IP addresses',
      path: '/devices',
    },
  ];

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={t('common:system_preferences')}
        className={`p-2 rounded-full transition-all ${
          isOpen
            ? 'bg-secondary/10 text-secondary'
            : 'text-outline hover:text-secondary hover:bg-surface'
        }`}
      >
        <Settings size={20} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-88 bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          {/* Header */}
          <div className="p-4 border-b border-outline-variant/20 bg-surface/40 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-lg bg-secondary/10 text-secondary">
                <Settings size={18} />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-primary-container leading-tight">
                  {t('common:system_preferences')}
                </h3>
                <p className="text-[11px] text-outline font-medium">{t('common:system_preferences_desc')}</p>
              </div>
            </div>
          </div>

          {/* Preferences Quick Toggles */}
          <div className="p-3 bg-surface/30 border-b border-outline-variant/15 grid grid-cols-2 gap-2 text-xs font-bold">
            {/* Theme Toggle */}
            <button
              onClick={toggleTheme}
              className="flex items-center justify-between p-2 rounded-xl bg-white border border-outline-variant/30 hover:border-secondary transition-all"
            >
              <div className="flex items-center gap-2 text-primary-container">
                {isDark ? <Moon size={15} className="text-indigo-600" /> : <Sun size={15} className="text-amber-500" />}
                <span className="text-[11px]">{isDark ? t('common:theme_dark') : t('common:theme_light')}</span>
              </div>
              <span className="text-[10px] text-outline uppercase">{isDark ? 'Dark' : 'Light'}</span>
            </button>

            {/* Language Switch */}
            <button
              onClick={toggleLanguage}
              className="flex items-center justify-between p-2 rounded-xl bg-white border border-outline-variant/30 hover:border-secondary transition-all"
            >
              <div className="flex items-center gap-2 text-primary-container">
                <Globe size={15} className="text-secondary" />
                <span className="text-[11px]">{i18n.language === 'vi' ? 'Tiếng Việt' : 'English'}</span>
              </div>
              <span className="text-[10px] font-mono text-outline uppercase font-extrabold">{i18n.language}</span>
            </button>
          </div>

          {/* Quick Links List */}
          <div className="p-2 space-y-1">
            {menuItems.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  onClick={() => {
                    setIsOpen(false);
                    navigate(item.path);
                  }}
                  className="flex items-center justify-between p-2.5 rounded-xl hover:bg-surface transition-all cursor-pointer border border-transparent hover:border-outline-variant/20 group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2 rounded-xl bg-surface group-hover:bg-secondary/10 group-hover:text-secondary text-outline transition-colors shrink-0 border border-outline-variant/20">
                      <Icon size={16} />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-primary-container truncate group-hover:text-secondary transition-colors">
                        {item.title}
                      </p>
                      <p className="text-[11px] text-outline truncate">{item.desc}</p>
                    </div>
                  </div>
                  <ArrowRight size={13} className="text-outline/40 group-hover:text-secondary group-hover:translate-x-0.5 transition-all shrink-0 ml-2" />
                </div>
              );
            })}
          </div>

          {/* Action Footer */}
          <div className="p-3 bg-surface/50 border-t border-outline-variant/20">
            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/settings');
              }}
              className="w-full py-2 px-3 bg-secondary hover:bg-secondary-container text-white text-xs font-extrabold rounded-xl shadow-sm transition-all flex items-center justify-center gap-1.5"
            >
              <span>{isVi ? 'Xem toàn bộ Cài đặt' : 'View All Settings'}</span>
              <ArrowRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
