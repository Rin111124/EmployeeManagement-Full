import { useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  HelpCircle,
  Keyboard,
  BookOpen,
  PhoneCall,
  Bot,
  ExternalLink,
  Info,
  CalendarCheck,
  Users,
  Wallet,
  ShieldCheck,
} from 'lucide-react';
import { useClickOutside } from '../hooks/useClickOutside';

export default function HelpSupportModal() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'shortcuts' | 'guide' | 'contact'>('shortcuts');
  const popoverRef = useRef<HTMLDivElement>(null);

  useClickOutside(popoverRef, () => setIsOpen(false));

  const shortcuts = [
    { key: 'Ctrl + K', desc: isVi ? 'Mở thanh tìm kiếm thông minh & lệnh tắt toàn hệ thống' : 'Open smart global search bar & commands' },
    { key: 'Esc', desc: isVi ? 'Đóng nhanh hộp thoại, cửa sổ tìm kiếm hoặc bảng menu' : 'Close active modal, search popover, or dropdown menu' },
    { key: 'F11', desc: isVi ? 'Bật / tắt chế độ toàn màn hình cho bảng điều khiển' : 'Toggle full screen mode for dashboard' },
  ];

  const guideItems = [
    {
      icon: CalendarCheck,
      title: isVi ? 'Chấm công sinh trắc học' : 'Biometric Attendance',
      desc: isVi ? 'Nhận diện khuôn mặt thời gian thực qua Kiosk, kiểm tra giả mạo và đồng bộ tức thì.' : 'Real-time face recognition at kiosks, anti-spoofing verification & instant sync.',
      link: '/attendance',
    },
    {
      icon: Users,
      title: isVi ? 'Quản lý Nhân sự & Hợp đồng' : 'Personnel & Contract Lifecycle',
      desc: isVi ? 'Theo dõi hồ sơ công nhân viên, phòng ban, chức vụ và vòng đời hợp đồng lao động.' : 'Track employee records, departments, positions, and contract lifecycles.',
      link: '/employees',
    },
    {
      icon: Wallet,
      title: isVi ? 'Tính lương & Phúc lợi' : 'Payroll & Benefits Engine',
      desc: isVi ? 'Tổng hợp ngày công, tăng ca OT, các khoản phụ cấp và tự động tạo bảng lương định kỳ.' : 'Aggregate work shifts, overtime, allowances, and automate payroll periods.',
      link: '/payroll',
    },
    {
      icon: ShieldCheck,
      title: isVi ? 'Bảo mật tài khoản 2FA' : '2FA Account Security',
      desc: isVi ? 'Cài đặt mã xác thực 2 lớp qua Google Authenticator để ngăn chặn truy cập trái phép.' : 'Set up two-factor authentication via Google Authenticator to secure admin access.',
      link: '/settings',
    },
  ];

  return (
    <div className="relative" ref={popoverRef}>
      <button
        type="button"
        onClick={() => setIsOpen(!isOpen)}
        title={isVi ? 'Trợ giúp & Hướng dẫn sử dụng' : 'Help & User Guide'}
        className={`p-2 rounded-full transition-all ${
          isOpen
            ? 'bg-secondary/10 text-secondary'
            : 'text-outline hover:text-secondary hover:bg-surface'
        }`}
      >
        <HelpCircle size={20} />
      </button>

      {isOpen && (
        <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden z-50 animate-in fade-in slide-in-from-top-2 duration-150">
          {/* Header */}
          <div className="p-4 border-b border-outline-variant/20 bg-surface/40 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded-lg bg-secondary/10 text-secondary">
                <HelpCircle size={18} />
              </div>
              <div>
                <h3 className="font-extrabold text-sm text-primary-container leading-tight">
                  {isVi ? 'Trung tâm Trợ giúp' : 'Help & Support Center'}
                </h3>
                <p className="text-[11px] text-outline font-medium">{isVi ? 'Hướng dẫn & Hỗ trợ kỹ thuật' : 'Guidelines & technical assistance'}</p>
              </div>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-surface border border-outline-variant/30 text-outline">
              v2.5.0
            </span>
          </div>

          {/* Navigation Tabs */}
          <div className="flex border-b border-outline-variant/20 px-3 bg-surface/20 text-xs font-bold">
            <button
              onClick={() => setActiveTab('shortcuts')}
              className={`py-2 px-3 border-b-2 transition-all flex items-center gap-1.5 ${
                activeTab === 'shortcuts'
                  ? 'border-secondary text-secondary'
                  : 'border-transparent text-outline hover:text-primary'
              }`}
            >
              <Keyboard size={13} />
              {t('common:shortcuts')}
            </button>
            <button
              onClick={() => setActiveTab('guide')}
              className={`py-2 px-3 border-b-2 transition-all flex items-center gap-1.5 ${
                activeTab === 'guide'
                  ? 'border-secondary text-secondary'
                  : 'border-transparent text-outline hover:text-primary'
              }`}
            >
              <BookOpen size={13} />
              {t('common:guides')}
            </button>
            <button
              onClick={() => setActiveTab('contact')}
              className={`py-2 px-3 border-b-2 transition-all flex items-center gap-1.5 ${
                activeTab === 'contact'
                  ? 'border-secondary text-secondary'
                  : 'border-transparent text-outline hover:text-primary'
              }`}
            >
              <PhoneCall size={13} />
              {t('common:support')}
            </button>
          </div>

          {/* Content Area */}
          <div className="p-4 max-h-80 overflow-y-auto custom-scrollbar">
            {activeTab === 'shortcuts' && (
              <div className="space-y-3">
                <p className="text-xs text-outline font-medium">
                  {isVi ? 'Sử dụng các phím tắt sau để thao tác trên hệ thống nhanh hơn:' : 'Use the following shortcut keys for faster system navigation:'}
                </p>
                <div className="space-y-2">
                  {shortcuts.map((s) => (
                    <div
                      key={s.key}
                      className="p-2.5 rounded-xl bg-surface/60 border border-outline-variant/20 flex items-start gap-3"
                    >
                      <kbd className="px-2 py-1 bg-white border border-outline-variant/30 rounded-lg text-xs font-bold text-secondary shadow-2xs shrink-0 font-mono">
                        {s.key}
                      </kbd>
                      <p className="text-xs text-primary/80 font-medium leading-relaxed">{s.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {activeTab === 'guide' && (
              <div className="space-y-2">
                {guideItems.map((g) => {
                  const Icon = g.icon;
                  return (
                    <div
                      key={g.title}
                      onClick={() => {
                        setIsOpen(false);
                        navigate(g.link);
                      }}
                      className="p-2.5 rounded-xl hover:bg-surface transition-all cursor-pointer border border-transparent hover:border-outline-variant/30 group"
                    >
                      <div className="flex items-center gap-2.5 mb-1">
                        <Icon size={15} className="text-secondary shrink-0" />
                        <h4 className="text-xs font-extrabold text-primary-container group-hover:text-secondary transition-colors">
                          {g.title}
                        </h4>
                      </div>
                      <p className="text-[11px] text-outline line-clamp-2 leading-relaxed ml-6">
                        {g.desc}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}

            {activeTab === 'contact' && (
              <div className="space-y-3 text-xs">
                <div className="p-3 rounded-xl bg-secondary/5 border border-secondary/20">
                  <div className="flex items-center gap-2 text-secondary font-bold mb-1">
                    <PhoneCall size={14} />
                    <span>{isVi ? 'Hỗ trợ kỹ thuật & IT' : 'IT & Technical Support'}</span>
                  </div>
                  <p className="text-outline text-[11px] mb-2 leading-relaxed">
                    {isVi ? 'Đội ngũ IT sẵn sàng xử lý lỗi máy chấm công, sự cố mạng hoặc phân quyền:' : 'IT support is ready to troubleshoot kiosks, network issues & access permissions:'}
                  </p>
                  <div className="font-mono font-bold text-primary-container text-xs space-y-0.5">
                    <p>Hotline: 028.7300.6868 (ext 102)</p>
                    <p>Email: it-support@industrialhr.local</p>
                  </div>
                </div>

                <div
                  onClick={() => {
                    setIsOpen(false);
                    navigate('/chatbot');
                  }}
                  className="p-3 rounded-xl bg-gradient-to-r from-indigo-500/10 to-secondary/10 border border-secondary/20 flex items-center justify-between cursor-pointer hover:shadow-sm transition-all group"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 bg-secondary text-white rounded-lg shadow-sm">
                      <Bot size={16} />
                    </div>
                    <div>
                      <h5 className="font-bold text-primary-container group-hover:text-secondary transition-colors">
                        {isVi ? 'Trợ lý AI Trực tuyến' : 'Live AI Assistant'}
                      </h5>
                      <p className="text-[11px] text-outline">{isVi ? 'Hỏi đáp chính sách & thủ tục 24/7' : 'HR policies and workflow answers 24/7'}</p>
                    </div>
                  </div>
                  <ExternalLink size={14} className="text-secondary" />
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="p-3 bg-surface/50 border-t border-outline-variant/20 flex items-center justify-between text-[11px] text-outline">
            <span className="flex items-center gap-1 font-medium">
              <Info size={12} className="text-secondary" /> IndustrialHR System v2.5
            </span>
            <button
              onClick={() => setIsOpen(false)}
              className="text-secondary hover:text-secondary-container font-bold"
            >
              {t('common:close')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
