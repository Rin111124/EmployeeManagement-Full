import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Plus,
  UserPlus,
  FilePlus,
  MonitorPlay,
  Bot,
  CalendarCheck,
  ChevronDown,
} from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';
import { useAuth } from '../contexts/AuthContext';

export default function QuickActionsMenu() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [isOpen, setIsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useClickOutside(menuRef, () => setIsOpen(false));

  const isEmployeeOnly =
    user?.roles?.includes('Employee') &&
    !user.roles.some((role) => ['Admin', 'HR', 'Manager'].includes(role));

  const actions = [
    ...(!isEmployeeOnly
      ? [
          {
            icon: UserPlus,
            label: isVi ? 'Thêm nhân viên mới' : 'Add New Employee',
            desc: isVi ? 'Tạo hồ sơ và gán vị trí làm việc' : 'Create profile & assign workplace position',
            path: '/employees',
            color: 'text-secondary bg-secondary/10',
          },
        ]
      : []),
    {
      icon: FilePlus,
      label: isVi ? 'Tạo đơn xin nghỉ phép / OT' : 'Submit Leave / OT Request',
      desc: isVi ? 'Nộp yêu cầu nghỉ phép hoặc làm thêm giờ' : 'Submit leave application or overtime request',
      path: '/requests',
      color: 'text-emerald-600 bg-emerald-500/10',
    },
    ...(!isEmployeeOnly
      ? [
          {
            icon: CalendarCheck,
            label: isVi ? 'Bảng chấm công hôm nay' : 'Today Attendance Sheet',
            desc: isVi ? 'Kiểm tra điểm danh và thời gian thực' : 'Monitor live check-in & punch records',
            path: '/attendance',
            color: 'text-indigo-600 bg-indigo-500/10',
          },
          {
            icon: MonitorPlay,
            label: isVi ? 'Giám sát Kiosk điểm danh' : 'Kiosk Terminal Monitor',
            desc: isVi ? 'Mở màn hình nhận diện khuôn mặt' : 'Open live face recognition kiosk stream',
            path: '/devices',
            color: 'text-amber-600 bg-amber-500/10',
          },
        ]
      : []),
    {
      icon: Bot,
      label: isVi ? 'Hỏi nhanh Trợ lý AI' : 'Ask AI Assistant',
      desc: isVi ? 'Tra cứu quy định, thủ tục nhân sự 24/7' : 'Consult HR policies & procedures 24/7',
      path: '/chatbot',
      color: 'text-purple-600 bg-purple-500/10',
    },
  ];

  return (
    <div className="relative" ref={menuRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        className="flex items-center gap-1.5 px-3 h-9 bg-secondary hover:bg-secondary-container text-white text-[13px] font-bold rounded-lg shadow-sm transition-all cursor-pointer"
        title={t('common:quick_actions_btn')}
      >
        <Plus size={15} className={`transition-transform duration-200 ${isOpen ? 'rotate-45' : ''}`} />
        <span className="hidden sm:inline">{t('common:quick_actions_btn')}</span>
        <ChevronDown size={13} className={`hidden sm:inline transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div className="absolute left-0 lg:left-auto lg:right-0 mt-2 w-72 sm:w-80 bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          <div className="p-3 bg-surface/40 border-b border-outline-variant/20">
            <p className="text-[11px] font-extrabold uppercase tracking-wider text-outline">
              {t('common:quick_actions_title')}
            </p>
          </div>

          <div className="p-2 space-y-1">
            {actions.map((act) => {
              const Icon = act.icon;
              return (
                <div
                  key={act.label}
                  onClick={() => {
                    setIsOpen(false);
                    navigate(act.path);
                  }}
                  className="flex items-center gap-3 p-2.5 rounded-xl hover:bg-surface transition-all cursor-pointer border border-transparent hover:border-outline-variant/20 group"
                >
                  <div className={`p-2 rounded-xl shrink-0 ${act.color}`}>
                    <Icon size={16} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-primary-container group-hover:text-secondary transition-colors truncate">
                      {act.label}
                    </p>
                    <p className="text-[11px] text-outline truncate">{act.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
