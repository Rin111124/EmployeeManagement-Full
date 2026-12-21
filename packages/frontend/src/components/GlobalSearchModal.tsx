import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Search,
  X,
  LayoutDashboard,
  Users,
  CalendarCheck,
  CalendarDays,
  FileText,
  Wallet,
  GraduationCap,
  Building2,
  Monitor,
  Briefcase,
  Bot,
  Settings,
  UserRound,
  ArrowRight,
  User,
  PlusCircle,
  ShieldCheck,
  Loader2,
  Clock,
} from 'lucide-react';
import { apiGet } from '../lib/api';
import { useDebounce } from '../hooks/useDebounce';
import { useAuth } from '../contexts/AuthContext';

interface GlobalSearchModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface NavItem {
  id: string;
  title: string;
  description: string;
  path: string;
  icon: React.ElementType;
  category: 'navigation' | 'action';
  roles?: string[];
}

interface EmployeeResult {
  _id: string;
  employee_code: string;
  full_name: string;
  avatar?: string;
  department?: { name: string } | string;
  position?: { title: string } | string;
  contact?: { email?: string; phone?: string };
}

export default function GlobalSearchModal({ isOpen, onClose }: GlobalSearchModalProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t, i18n } = useTranslation();
  const isVi = i18n.language === 'vi';
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebounce(query, 250);
  const [employees, setEmployees] = useState<EmployeeResult[]>([]);
  const [isSearchingEmp, setIsSearchingEmp] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const isEmployeeOnly =
    user?.roles?.includes('Employee') &&
    !user.roles.some((role) => ['Admin', 'HR', 'Manager'].includes(role));

  const allNavItems: NavItem[] = useMemo(() => [
    {
      id: 'dash',
      title: isVi ? 'Bảng điều khiển' : 'Dashboard',
      description: isVi ? 'Tổng quan chỉ số nhân sự, chuyên cần và biến động' : 'Workforce KPIs, attendance trends, and real-time operations',
      path: '/dashboard',
      icon: LayoutDashboard,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'emp',
      title: isVi ? 'Danh sách Nhân viên' : 'Employee Directory',
      description: isVi ? 'Quản lý thông tin hồ sơ, hợp đồng, sinh trắc học nhân viên' : 'Staff profiles, contracts, biometric registrations & details',
      path: '/employees',
      icon: Users,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'att',
      title: isVi ? 'Bảng Chấm công' : 'Attendance Timesheet',
      description: isVi ? 'Xem nhật ký chấm công, đi muộn, về sớm, duyệt công nhật' : 'Punch logs, shifts, lateness, overtime and live timestamps',
      path: '/attendance',
      icon: CalendarCheck,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'sch',
      title: isVi ? 'Xếp ca & Lịch làm việc' : 'Shift Scheduling & Roster',
      description: isVi ? 'Phân ca kíp tuần, lịch trực và quản lý ca làm việc' : 'Weekly shift matrix, roster allocation and schedule planning',
      path: '/scheduling',
      icon: CalendarDays,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'req',
      title: isVi ? 'Đơn từ & Phê duyệt' : 'Requests & Approvals',
      description: isVi ? 'Duyệt đơn nghỉ phép, xin làm thêm giờ, giải trình công' : 'Leave applications, overtime approvals and time requests',
      path: '/requests',
      icon: FileText,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'pay',
      title: isVi ? 'Bảng Lương & Phúc lợi' : 'Payroll & Benefits',
      description: isVi ? 'Tính toán lương, phiếu lương tự động, phụ cấp và khấu trừ' : 'Monthly salary computation, payslips, taxes & deductions',
      path: '/payroll',
      icon: Wallet,
      category: 'navigation',
      roles: ['Admin', 'HR'],
    },
    {
      id: 'dep',
      title: isVi ? 'Sơ đồ Phòng ban' : 'Department Structure',
      description: isVi ? 'Cơ cấu tổ chức, phòng ban, phân cấp và điều chuyển' : 'Organizational hierarchy, departments and assignments',
      path: '/departments',
      icon: Building2,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'dev',
      title: isVi ? 'Thiết bị & Kiosk' : 'Devices & Terminals',
      description: isVi ? 'Giám sát máy chấm công khuôn mặt, trạng thái online/offline' : 'Biometric kiosks, device statuses and camera connections',
      path: '/devices',
      icon: Monitor,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'bot',
      title: isVi ? 'Trợ lý AI Nhân sự' : 'AI HR Assistant',
      description: isVi ? 'Hỏi đáp chính sách công ty, quy chế lao động và hỗ trợ 24/7' : 'HR regulations, queries and 24/7 interactive support',
      path: '/chatbot',
      icon: Bot,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'tra',
      title: isVi ? 'Đào tạo & Phát triển' : 'Training & E-Learning',
      description: isVi ? 'Khóa học nội bộ, lộ trình phát triển và chứng chỉ nhân viên' : 'Internal courses, employee skill certifications and roadmap',
      path: '/training',
      icon: GraduationCap,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'con',
      title: isVi ? 'Hợp đồng lao động' : 'Employment Contracts',
      description: isVi ? 'Quản lý hợp đồng thử việc, chính thức, thời hạn và mẫu in' : 'Contract lifecycle, legal templates and digital signing',
      path: '/contracts',
      icon: Briefcase,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'me',
      title: isVi ? 'Cổng thông tin cá nhân (My Portal)' : 'My Employee Portal',
      description: isVi ? 'Xem bảng công cá nhân, đơn xin phép và phiếu lương của tôi' : 'Personal timesheet, leave requests and payslips',
      path: '/me',
      icon: UserRound,
      category: 'navigation',
    },
    {
      id: 'set',
      title: isVi ? 'Cài đặt hệ thống & Bảo mật' : 'Settings & Security',
      description: isVi ? 'Thời gian chuẩn, ngày lễ, xác thực 2 bước (2FA) và bảo mật' : 'Workday hours, holidays, 2-factor authentication & security',
      path: '/settings',
      icon: Settings,
      category: 'navigation',
      roles: ['Admin', 'HR', 'Manager'],
    },
    // Actions
    {
      id: 'act-add-emp',
      title: isVi ? 'Thêm nhân viên mới' : 'Add New Employee',
      description: isVi ? 'Khởi tạo hồ sơ nhân sự mới vào hệ thống' : 'Create new employee profile in directory',
      path: '/employees',
      icon: PlusCircle,
      category: 'action',
      roles: ['Admin', 'HR', 'Manager'],
    },
    {
      id: 'act-leave',
      title: isVi ? 'Tạo đơn xin nghỉ phép / làm thêm' : 'Submit Leave / Overtime Request',
      description: isVi ? 'Gửi yêu cầu nghỉ phép hoặc làm thêm giờ mới' : 'Submit new leave application or overtime request',
      path: '/requests',
      icon: Clock,
      category: 'action',
    },
    {
      id: 'act-2fa',
      title: isVi ? 'Kích hoạt xác thực 2 yếu tố (2FA)' : 'Enable 2-Factor Authentication (2FA)',
      description: isVi ? 'Bảo vệ tài khoản an toàn với Google Authenticator' : 'Secure account credentials with Google Authenticator',
      path: '/settings',
      icon: ShieldCheck,
      category: 'action',
    },
  ], [isVi]);

  // Filter allowed navigation items by role
  const accessibleNavItems = useMemo(() => {
    return allNavItems.filter((item) => {
      if (!item.roles) return true;
      if (isEmployeeOnly) return false;
      return item.roles.some((role) => user?.roles?.includes(role));
    });
  }, [allNavItems, isEmployeeOnly, user?.roles]);

  // Filtered navigation results
  const filteredNavItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accessibleNavItems.slice(0, 6);
    return accessibleNavItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
    );
  }, [accessibleNavItems, query]);

  // Live employee search via backend API
  useEffect(() => {
    const searchVal = debouncedQuery.trim();
    if (!searchVal || isEmployeeOnly) {
      setEmployees([]);
      setIsSearchingEmp(false);
      return;
    }

    let active = true;
    setIsSearchingEmp(true);

    apiGet(`/employees?search=${encodeURIComponent(searchVal)}&limit=5`)
      .then((res) => {
        if (!active) return;
        const list = res?.data?.items || res?.data || [];
        setEmployees(Array.isArray(list) ? list : []);
      })
      .catch(() => {
        if (!active) return;
        setEmployees([]);
      })
      .finally(() => {
        if (active) setIsSearchingEmp(false);
      });

    return () => {
      active = false;
    };
  }, [debouncedQuery, isEmployeeOnly]);

  // Reset index when query changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  // Focus input when opened
  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 50);
    } else {
      setQuery('');
      setEmployees([]);
    }
  }, [isOpen]);

  // Combined flat list for keyboard navigation
  const flatItems = useMemo(() => {
    const list: Array<{ type: 'nav'; data: NavItem } | { type: 'emp'; data: EmployeeResult }> = [];
    filteredNavItems.forEach((item) => list.push({ type: 'nav', data: item }));
    employees.forEach((emp) => list.push({ type: 'emp', data: emp }));
    return list;
  }, [filteredNavItems, employees]);

  // Handle keyboard events
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev + 1 < flatItems.length ? prev + 1 : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIndex((prev) => (prev > 0 ? prev - 1 : Math.max(0, flatItems.length - 1)));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const selected = flatItems[selectedIndex];
        if (selected) {
          if (selected.type === 'nav') {
            navigate(selected.data.path);
          } else if (selected.type === 'emp') {
            navigate(`/employees/${selected.data._id}`);
          }
          onClose();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, flatItems, selectedIndex, navigate, onClose]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[200] flex items-start justify-center pt-16 sm:pt-24 px-4 bg-primary/40 backdrop-blur-sm animate-in fade-in duration-150">
      <div
        className="w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-outline-variant/30 overflow-hidden flex flex-col max-h-[80vh] animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search Input Bar */}
        <div className="flex items-center px-4 py-3.5 border-b border-outline-variant/20 bg-surface/30">
          <Search className="text-secondary mr-3 shrink-0" size={20} />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('common:search_command_placeholder')}
            className="w-full bg-transparent text-sm md:text-base font-semibold text-primary outline-none placeholder:text-outline/60"
          />
          {query ? (
            <button
              onClick={() => setQuery('')}
              className="p-1 hover:bg-outline-variant/20 rounded-md text-outline hover:text-primary transition-colors mr-2"
              title={isVi ? 'Xoá tìm kiếm' : 'Clear search'}
            >
              <X size={16} />
            </button>
          ) : (
            <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-bold text-outline bg-surface border border-outline-variant/30 rounded mr-2">
              ESC {isVi ? 'để đóng' : 'to close'}
            </span>
          )}
          <button
            onClick={onClose}
            className="p-1.5 hover:bg-outline-variant/20 rounded-lg text-outline hover:text-primary transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        {/* Search Results Area */}
        <div className="flex-1 overflow-y-auto p-3 space-y-4 custom-scrollbar">
          {/* Employee Results */}
          {!isEmployeeOnly && (debouncedQuery.trim() || isSearchingEmp || employees.length > 0) && (
            <div>
              <div className="flex items-center justify-between px-3 py-1 mb-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-outline flex items-center gap-1.5">
                  <User size={13} className="text-secondary" />
                  {isVi ? 'Nhân viên tìm thấy' : 'Matching Employees'} ({employees.length})
                </span>
                {isSearchingEmp && (
                  <span className="flex items-center gap-1 text-[11px] text-secondary font-medium">
                    <Loader2 size={12} className="animate-spin" /> {isVi ? 'Đang tìm...' : 'Searching...'}
                  </span>
                )}
              </div>

              {employees.length > 0 ? (
                <div className="space-y-1">
                  {employees.map((emp, idx) => {
                    const globalIdx = filteredNavItems.length + idx;
                    const isSelected = selectedIndex === globalIdx;
                    const deptName =
                      typeof emp.department === 'object' && emp.department && 'name' in emp.department
                        ? String(emp.department.name || (isVi ? 'Chưa xếp phòng' : 'Unassigned'))
                        : typeof emp.department === 'string' && emp.department
                        ? emp.department
                        : (isVi ? 'Chưa xếp phòng' : 'Unassigned');

                    return (
                      <div
                        key={emp._id}
                        onClick={() => {
                          navigate(`/employees/${emp._id}`);
                          onClose();
                        }}
                        onMouseEnter={() => setSelectedIndex(globalIdx)}
                        className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-all border ${
                          isSelected
                            ? 'bg-secondary/10 border-secondary/30 text-secondary'
                            : 'hover:bg-surface border-transparent text-primary'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-9 h-9 rounded-xl bg-gradient-to-tr from-secondary to-indigo-600 flex items-center justify-center text-white font-bold text-xs shrink-0 overflow-hidden shadow-sm">
                            {emp.avatar ? (
                              <img src={emp.avatar} alt={emp.full_name} className="w-full h-full object-cover" />
                            ) : (
                              emp.full_name?.slice(0, 2).toUpperCase() || 'NV'
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-sm text-primary-container truncate">
                                {emp.full_name}
                              </span>
                              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-surface border border-outline-variant/30 text-outline shrink-0 font-bold">
                                {emp.employee_code}
                              </span>
                            </div>
                            <p className="text-xs text-outline truncate">
                              {deptName} • {emp.contact?.email || (isVi ? 'Chưa cập nhật email' : 'No email updated')}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 text-xs font-bold shrink-0 ml-2">
                          <span className="hidden sm:inline text-secondary text-[11px]">{isVi ? 'Xem hồ sơ' : 'View Profile'}</span>
                          <ArrowRight size={14} className="text-secondary" />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                !isSearchingEmp && debouncedQuery.trim() && (
                  <p className="text-xs text-outline px-3 py-2 italic">
                    {isVi ? `Không tìm thấy nhân viên nào khớp với "${debouncedQuery}"` : `No employees found matching "${debouncedQuery}"`}
                  </p>
                )
              )}
            </div>
          )}

          {/* Navigation / Pages Results */}
          <div>
            <div className="px-3 py-1 mb-1">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-outline">
                {query.trim() ? (isVi ? `Trang & Tính năng (${filteredNavItems.length})` : `Pages & Features (${filteredNavItems.length})`) : (isVi ? 'Truy cập nhanh' : 'Quick Access')}
              </span>
            </div>

            {filteredNavItems.length > 0 ? (
              <div className="space-y-1">
                {filteredNavItems.map((item, idx) => {
                  const isSelected = selectedIndex === idx;
                  const Icon = item.icon;

                  return (
                    <div
                      key={item.id}
                      onClick={() => {
                        navigate(item.path);
                        onClose();
                      }}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      className={`flex items-center justify-between p-2.5 rounded-xl cursor-pointer transition-all border ${
                        isSelected
                          ? 'bg-secondary/10 border-secondary/30 text-secondary'
                          : 'hover:bg-surface border-transparent text-primary'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border transition-all ${
                            isSelected
                              ? 'bg-secondary text-white border-secondary shadow-sm'
                              : 'bg-surface text-secondary border-outline-variant/30'
                          }`}
                        >
                          <Icon size={18} />
                        </div>
                        <div className="min-w-0">
                          <p className="font-bold text-sm text-primary-container truncate">{item.title}</p>
                          <p className="text-xs text-outline truncate">{item.description}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 text-xs font-bold shrink-0 ml-2">
                        <ArrowRight size={14} className={isSelected ? 'text-secondary' : 'text-outline/40'} />
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-6">
                <p className="text-sm font-semibold text-outline">{t('common:no_results_found')}</p>
                <p className="text-xs text-outline/70 mt-1">{t('common:try_another_keyword')}</p>
              </div>
            )}
          </div>
        </div>

        {/* Modal Footer with Shortcuts */}
        <div className="px-4 py-2.5 bg-surface border-t border-outline-variant/20 flex items-center justify-between text-[11px] text-outline">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1.5 py-0.5 bg-white border border-outline-variant/30 rounded font-semibold text-primary">↑</kbd>{' '}
              <kbd className="px-1.5 py-0.5 bg-white border border-outline-variant/30 rounded font-semibold text-primary">↓</kbd>{' '}
              {isVi ? 'di chuyển' : 'navigate'}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 bg-white border border-outline-variant/30 rounded font-semibold text-primary">↵</kbd>{' '}
              {isVi ? 'chọn' : 'select'}
            </span>
          </div>
          <div>
            <kbd className="px-1.5 py-0.5 bg-white border border-outline-variant/30 rounded font-semibold text-primary">Esc</kbd>{' '}
            {isVi ? 'để đóng' : 'to close'}
          </div>
        </div>
      </div>
    </div>
  );
}
