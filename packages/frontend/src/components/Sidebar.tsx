import { NavLink, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  Users,
  CalendarCheck,
  Wallet,
  GraduationCap,
  CalendarDays,
  Settings,
  LogOut,
  Plus,
  Factory,
  FileText,
  Building2,
  Monitor,
  Briefcase,
  UserRound,
  Bot,
} from 'lucide-react';
import { cn } from '../lib/utils';
import { useAuth } from '../contexts/AuthContext';
import { useTranslation } from 'react-i18next';

export default function Sidebar() {
  const { logout, user } = useAuth();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const managementRoles = ['Admin', 'HR', 'Manager'];
  const isEmployeeOnly = user?.roles?.includes('Employee')
    && !user.roles.some((role) => managementRoles.includes(role));

  const adminNavGroups = [
    {
      label: t('common:overview'),
      items: [
        { icon: LayoutDashboard, label: t('common:dashboard'), path: '/dashboard' },
        { icon: Bot, label: t('common:chatbot'), path: '/chatbot' },
      ]
    },
    {
      label: t('common:organization'),
      items: [
        { icon: Building2, label: t('common:departments'), path: '/departments' },
        { icon: Users, label: t('common:employees'), path: '/employees' },
        { icon: Briefcase, label: t('common:contracts'), path: '/contracts' },
      ]
    },
    {
      label: t('common:operations'),
      items: [
        { icon: CalendarCheck, label: t('common:attendance'), path: '/attendance' },
        { icon: CalendarDays, label: t('common:scheduling'), path: '/scheduling' },
        { icon: FileText, label: t('common:requests'), path: '/requests' },
        { icon: Monitor, label: t('common:assets'), path: '/assets' },
        { icon: Monitor, label: t('common:devices'), path: '/devices' },
      ]
    },
    {
      label: t('common:development'),
      items: [
        ...(user?.roles?.some(role => ['Admin', 'HR'].includes(role))
          ? [{ icon: Wallet, label: t('common:payroll'), path: '/payroll' }] : []),
        { icon: GraduationCap, label: t('common:training'), path: '/training' },
      ]
    },
  ];
  const employeeNavGroups = [
    {
      label: t('common:overview'),
      items: [
        { icon: UserRound, label: t('common:my_portal'), path: '/me' },
        { icon: Bot, label: t('common:chatbot'), path: '/chatbot' },
      ],
    },
  ];
  const navGroups = isEmployeeOnly ? employeeNavGroups : adminNavGroups;

  const handleSignOut = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <aside
      className={cn(
        "portal-rail fixed inset-y-0 left-0 z-40 flex flex-col overflow-hidden bg-primary-container text-white",
        "w-[var(--rail-width)] motion-safe:transition-[width] duration-200"
      )}
    >
      {/* Brand / Logo */}
      <div className="h-16 [@media(max-height:800px)]:h-14 flex items-center px-4 gap-3 overflow-hidden shrink-0">
        <div className="size-9 bg-secondary rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm shadow-primary/20">
          <Factory size={18} />
        </div>
        <div className="rail-label whitespace-nowrap">
          <h1 className="font-extrabold text-white text-base leading-tight">IndustrialHR</h1>
          <p className="text-[10px] text-blue-200 font-bold uppercase tracking-[0.18em]">Portal</p>
        </div>
      </div>

      {/* Quick Action Button (Add) */}
      {!isEmployeeOnly && (
        <div className="px-3.5 my-2 [@media(max-height:800px)]:my-1 overflow-hidden shrink-0">
          <NavLink
            to="/employees"
            className="flex items-center justify-center w-full h-10 bg-secondary hover:bg-secondary-container text-white rounded-lg transition-colors"
          >
            <div className="w-8 h-8 flex items-center justify-center shrink-0">
              <Plus size={20} />
            </div>
            <span className="rail-label text-[13px] font-semibold whitespace-nowrap pr-2">
              {t('common:add_employee')}
            </span>
          </NavLink>
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 px-3.5 space-y-3 overflow-y-auto overflow-x-hidden py-2">
        {navGroups.map((group, gIdx) => (
          <div key={group.label} className="space-y-1">
            {/* Divider/Label */}
            <div className="rail-caption flex items-center h-5 px-2">
              <div className="rail-rule w-6 h-px bg-white/20 shrink-0" />
              <p className="rail-label text-[10px] font-bold text-slate-400 uppercase tracking-[.12em] whitespace-nowrap">
                {group.label}
              </p>
            </div>

            <div className="space-y-0.5">
              {navGroups[gIdx].items.map((item) => (
                <NavLink
                  key={item.path}
                  to={item.path}
                  className={({ isActive }) => cn(
                    "rail-link group/item",
                    isActive
                      ? "bg-blue-400/20 text-white"
                      : "text-slate-300 hover:bg-white/10 hover:text-white"
                  )}
                >
                  {({ isActive }) => (
                    <>
                      <div className={cn(
                        "size-8 flex items-center justify-center shrink-0",
                        isActive ? "text-blue-300" : "text-slate-400"
                      )}>
                        <item.icon size={18} className={cn("transition-colors", isActive ? "text-blue-300" : "group-hover/item:text-white")} strokeWidth={isActive ? 2.5 : 2} />
                      </div>
                      <span className="rail-label whitespace-nowrap">
                        {item.label}
                      </span>
                    </>
                  )}
                </NavLink>
              ))}
            </div>
          </div>
        ))}
      </nav>

      {/* User / Settings Footer */}
      <div className="px-3.5 py-2 [@media(max-height:800px)]:py-1 border-t border-white/10 overflow-hidden shrink-0">
        {user && (
          <div className="flex items-center h-11 [@media(max-height:800px)]:h-9 px-1 mb-1 gap-2">
            <div className="w-8 h-8 rounded-full bg-blue-400/30 flex items-center justify-center text-white text-[10px] font-black shrink-0 shadow-md overflow-hidden">
              {typeof user.employee_id === 'object' && user.employee_id?.avatar ? (
                <img src={user.employee_id.avatar} className="w-full h-full object-cover" alt={user.username} />
              ) : (
                user.username.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="rail-label whitespace-nowrap min-w-0">
              <p className="text-[13px] font-bold text-white truncate">{user.username}</p>
              <p className="text-[11px] text-slate-300 truncate font-medium">
                {user.roles?.[0] || t('common:member')}
              </p>
            </div>
          </div>
        )}

        {!isEmployeeOnly && (
          <NavLink to="/settings" className="rail-link text-slate-300 hover:bg-white/10 hover:text-white aria-[current=page]:bg-blue-400/20">
            <div className="size-8 flex items-center justify-center shrink-0">
              <Settings size={18} />
            </div>
            <span className="rail-label whitespace-nowrap">
              {t('common:settings')}
            </span>
          </NavLink>
        )}

        <button
          onClick={handleSignOut}
          className="w-full rail-link text-slate-300 hover:bg-white/10 hover:text-rose-300"
        >
          <div className="size-8 flex items-center justify-center shrink-0">
            <LogOut size={18} />
          </div>
          <span className="rail-label whitespace-nowrap">
            {t('common:logout')}
          </span>
        </button>
      </div>
    </aside>
  );
}
