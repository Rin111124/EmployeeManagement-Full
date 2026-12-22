import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useTranslation } from 'react-i18next';
import {
  UserRound,
  Shield,
  LogOut,
  ChevronDown,
  Sparkles,
} from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';

export default function UserProfileMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, () => setIsOpen(false));

  const handleLogout = async () => {
    setIsOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  if (!user) return null;

  const roleName = user.roles?.[0] || t('common:member');
  const avatarUrl = typeof user.employee_id === 'object' && user.employee_id?.avatar;
  const initials = user.username ? user.username.slice(0, 2).toUpperCase() : 'US';

  return (
    <div className="relative" ref={menuRef}>
      {/* Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-2.5 p-1 2xl:px-2 2xl:py-1.5 rounded-xl hover:bg-surface border border-transparent hover:border-outline-variant/30 transition-all cursor-pointer group"
      >
        <div className="relative">
          <div className="w-8 h-8 rounded-lg bg-secondary text-white text-xs font-black flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
            {avatarUrl ? (
              <img src={avatarUrl} alt={user.username} className="w-full h-full object-cover" />
            ) : (
              initials
            )}
          </div>
          <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 rounded-full border-2 border-white"></span>
        </div>

        <div className="hidden 2xl:block max-w-28 truncate text-left">
          <p className="text-xs font-black text-primary-container leading-none group-hover:text-secondary transition-colors">
            {user.username}
          </p>
          <span className="text-[10px] font-bold text-outline uppercase tracking-wider">
            {roleName}
          </span>
        </div>

        <ChevronDown
          size={14}
          className={`hidden 2xl:block text-outline/60 group-hover:text-secondary transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-64 bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          {/* User Info Header */}
          <div className="p-4 bg-surface/40 border-b border-outline-variant/20 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-secondary text-white text-sm font-black flex items-center justify-center shrink-0 shadow-sm overflow-hidden">
              {avatarUrl ? (
                <img src={avatarUrl} alt={user.username} className="w-full h-full object-cover" />
              ) : (
                initials
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold text-primary-container truncate">
                {user.username}
              </p>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-secondary/10 text-secondary border border-secondary/20">
                  {roleName}
                </span>
                {user.two_factor_enabled && (
                  <span className="flex items-center gap-0.5 text-[10px] font-bold text-emerald-600">
                    <Sparkles size={11} /> 2FA
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Links */}
          <div className="p-2 space-y-0.5 text-xs font-bold">
            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/me');
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-primary/80 hover:text-secondary hover:bg-surface transition-colors text-left"
            >
              <UserRound size={16} className="text-secondary" />
              <span>{t('common:my_profile')}</span>
            </button>

            <button
              onClick={() => {
                setIsOpen(false);
                navigate('/settings');
              }}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-primary/80 hover:text-secondary hover:bg-surface transition-colors text-left"
            >
              <Shield size={16} className="text-secondary" />
              <span>{t('common:security_settings')}</span>
            </button>
          </div>

          {/* Logout Section */}
          <div className="p-2 border-t border-outline-variant/20 bg-surface/30">
            <button
              onClick={handleLogout}
              className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-rose-600 hover:bg-rose-50 transition-colors font-bold text-xs text-left"
            >
              <LogOut size={16} />
              <span>{t('common:logout')}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
