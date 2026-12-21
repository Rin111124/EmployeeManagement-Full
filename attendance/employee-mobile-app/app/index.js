import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  AlertCircle,
  Bell,
  Bot,
  Briefcase,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Clock3,
  CreditCard,
  Edit3,
  FileText,
  Home,
  Laptop,
  LogOut,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Phone,
  Plane,
  Plus,
  QrCode,
  RefreshCcw,
  Send,
  Sparkles,
  UserCheck,
  UserRound,
  Users,
  Wallet,
  X,
} from 'lucide-react-native';
import {
  createAdminClient,
  getDefaultAdminUrl,
  loadStoredSession,
  saveAdminUrl,
} from '../src/services/adminApi';
import { initChatSocket } from '../src/services/chatSocket';
import { attendanceSummary, loadPayslips } from '../src/utils/employeeRecords.mjs';
import { displayDisputeTime, vietnamDay, vietnamClock } from '../src/utils/disputeTimes.mjs';
import AttendanceDisputeModal from '../src/components/AttendanceDisputeModal';
import AiAssistantModal from '../src/components/AiAssistantModal';
import EditLeaveModal from '../src/components/EditLeaveModal';
import EditProfileModal from '../src/components/EditProfileModal';
import GrievanceModal from '../src/components/GrievanceModal';
import GrievanceDetailModal from '../src/components/GrievanceDetailModal';
import ChatRoomModal from '../src/components/ChatRoomModal';
import NewChatModal from '../src/components/NewChatModal';
import { colors } from '../src/theme';
import EmployeeLogin from '../src/components/EmployeeLogin';

function getEmployeeId(user) {
  return user?.employee_id?._id || user?.employee_id || '';
}

function toDateInput(value = new Date()) {
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMonthRange(value = new Date()) {
  const date = new Date(value);
  return {
    from: toDateInput(new Date(date.getFullYear(), date.getMonth(), 1)),
    to: toDateInput(new Date(date.getFullYear(), date.getMonth() + 1, 0)),
  };
}

function sortByDateDesc(items, key) {
  return [...items].sort((a, b) => new Date(b?.[key] || 0) - new Date(a?.[key] || 0));
}

function addMonths(value, months) {
  return new Date(value.getFullYear(), value.getMonth() + months, 1);
}

function getMonthTitle(value) {
  return value.toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' });
}

function formatDayOfWeek(value) {
  if (!value) return '';
  const d = new Date(vietnamDay(value));
  const days = ['Chủ Nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  return days[d.getUTCDay()] || '';
}

function isCurrentOrFutureMonth(value) {
  const now = new Date();
  return value.getFullYear() > now.getFullYear() ||
    (value.getFullYear() === now.getFullYear() && value.getMonth() >= now.getMonth());
}

function formatDate(value) {
  if (!value) return '-';
  return new Date(value).toLocaleDateString('vi-VN');
}

function formatTime(value) {
  if (!value) return '--:--';
  return new Date(value).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function formatDateTime(value) {
  if (!value) return '-';
  return new Date(value).toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatMoney(value) {
  return `${Number(value || 0).toLocaleString('vi-VN')} VND`;
}

function requestDate(item) {
  return item.work_date || item.start_date || item.createdAt || item.updatedAt;
}

const disputeStatus = { Pending: 'Chờ duyệt', Approved: 'Đã duyệt', Rejected: 'Từ chối', Cancelled: 'Đã hủy' };

function statusTone(status) {
  if (status === 'Approved' || status === 'Finalized' || status === 'Signed' || status === 'Resolved') return 'green';
  if (status === 'Rejected' || status === 'Cancelled' || status === 'Terminated' || status === 'Closed') return 'rose';
  if (status === 'Pending' || status === 'Draft' || status === 'Submitted' || status === 'Assigned') return 'amber';
  if (status === 'InProgress' || status === 'WaitingForEmployee') return 'purple';
  return 'neutral';
}

function extractItems(response) {
  const payload = response?.data || response || {};
  const items = payload.items || payload.data || payload;
  return Array.isArray(items) ? items : [];
}

async function loadSection(label, request, fallback) {
  try {
    return { label, value: await request(), error: null };
  } catch (error) {
    return { label, value: fallback, error };
  }
}

export default function EmployeeApp() {
  const [session, setSession] = useState({
    accessToken: null,
    refreshToken: null,
    user: null,
    adminUrl: getDefaultAdminUrl(),
  });
  const sessionRef = useRef(session);
  const [booting, setBooting] = useState(true);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [dashboardWarning, setDashboardWarning] = useState('');
  const [detailModal, setDetailModal] = useState({ visible: false, title: '', rows: [] });
  const [aiAssistantOpen, setAiAssistantOpen] = useState(false);
  const [disputeModal, setDisputeModal] = useState({ visible: false, initialAttendance: null });
  const [editLeaveModal, setEditLeaveModal] = useState({ visible: false, item: null });
  const [editProfileModal, setEditProfileModal] = useState(false);
  const [grievanceModal, setGrievanceModal] = useState(false);
  const [grievanceDetailModal, setGrievanceDetailModal] = useState({ visible: false, item: null });
  const [chatRoomModal, setChatRoomModal] = useState({ visible: false, conversation: null });
  const [newChatModal, setNewChatModal] = useState(false);
  const [leaveSubTab, setLeaveSubTab] = useState('requests'); // 'requests' | 'grievances'

  const [selectedMonth, setSelectedMonth] = useState(() => new Date(vietnamDay(new Date()) + 'T12:00:00'));
  const [activeTab, setActiveTab] = useState('home'); // 'home' | 'attendance' | 'leave' | 'messages' | 'profile' | 'salary'
  const [loginForm, setLoginForm] = useState({ username: '', password: '' });

  const [dashboard, setData] = useState(null);
  const initialData = {
    employee: null,
    attendance: [],
    payroll: [],
    contracts: [],
    assets: [],
    assignments: [],
    leaveRequests: [],
    overtimeRequests: [],
    disputes: [],
    grievances: [],
    conversations: [],
  };

  const [leaveForm, setLeaveForm] = useState({
    type: 'Annual',
    start_date: toDateInput(),
    end_date: toDateInput(),
    total_days: '1',
    leave_period: 'morning',
    reason: '',
  });
  const [otForm, setOtForm] = useState({
    work_date: toDateInput(),
    hours: '1',
    type: 'Weekday',
    reason: '',
  });

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const api = useMemo(() => createAdminClient(() => sessionRef.current, setSession), []);
  const employeeId = getEmployeeId(session.user);

  const data = dashboard?.owner === employeeId ? dashboard : initialData;
  useEffect(() => {
    if (activeTab === 'home') {
      const today = new Date(vietnamDay(new Date()) + 'T12:00:00');
      setSelectedMonth(prev => getMonthTitle(prev) === getMonthTitle(today) ? prev : today);
    }
  }, [activeTab]);
  const latestRequest = useRef(0);
  const loadDashboard = async () => {
    if (!employeeId) return;

    const requestId = ++latestRequest.current;
    const { from, to } = getMonthRange(selectedMonth);
    const common = { employee_id: employeeId, limit: '100' };

    const results = await Promise.all([
      loadSection('Thong tin nhan vien', () => api.getEmployee(employeeId), null),
      loadSection('Cham cong', () => api.getAttendance({ ...common, from, to }), []),
      loadSection('Phiếu lương', () => loadPayslips(api, employeeId), []),
      loadSection('Hop dong', () => api.getContracts({ employee_id: employeeId, limit: '20' }), []),
      loadSection('Tai san', () => api.getAssets({ employee_id: employeeId, limit: '20' }), []),
      loadSection('Ca lam', () => api.getShiftAssignments({ ...common, from, to }), []),
      loadSection('Nghi phep', () => api.getLeaveRequests({ employee_id: employeeId, limit: '20' }), []),
      loadSection('Tang ca', () => api.getOvertimeRequests({ employee_id: employeeId, limit: '20' }), []),
      loadSection('Giải trình công', () => api.getAttendanceDisputes({ ...common, from, to }), []),
      loadSection('Khieu nai HR', () => api.getGrievances({ employee_id: employeeId }), []),
      loadSection('Tin nhan', () => api.getConversations(), []),
    ]);

    const [
      employee,
      attendance,
      payroll,
      contracts,
      assets,
      assignments,
      leaveRequests,
      overtimeRequests,
      disputes,
      grievances,
      conversations,
    ] = results;

    if (latestRequest.current !== requestId || getEmployeeId(sessionRef.current.user) !== employeeId) return;
    const failed = results.filter((result) => result.error);
    if (employee.error) {
      throw employee.error;
    }

    setData({
      owner: employeeId,
      employee: employee.value?.data || employee.value,
      attendance: sortByDateDesc(extractItems(attendance.value), 'work_date'),
      payroll: payroll.value,
      payrollError: Boolean(payroll.error),
      contracts: extractItems(contracts.value),
      assets: extractItems(assets.value),
      assignments: sortByDateDesc(extractItems(assignments.value), 'work_date'),
      leaveRequests: sortByDateDesc(extractItems(leaveRequests.value), 'start_date'),
      overtimeRequests: sortByDateDesc(extractItems(overtimeRequests.value), 'work_date'),
      disputes: extractItems(disputes.value),
      grievances: extractItems(grievances.value),
      conversations: extractItems(conversations.value),
    });

    if (failed.length) {
      const details = failed
        .map((result) => `${result.label}: ${result.error.message}`)
        .join('\n');
      setDashboardWarning(details);
    } else {
      setDashboardWarning('');
    }
  };

  useEffect(() => {
    const boot = async () => {
      try {
        const stored = await loadStoredSession();
        setSession(stored);
      } finally {
        setBooting(false);
      }
    };

    boot();
  }, []);

  useEffect(() => {
    if (!session.accessToken) {
      latestRequest.current++;
      setData(null);
      setDetailModal({ visible: false, title: '', rows: [] });
      setDisputeModal({ visible: false, initialAttendance: null });
      setDashboardWarning('');
      setActiveTab('home');
    }
    if (!booting && employeeId && session.accessToken) {
      setLoading(true);
      loadDashboard()
        .catch((error) => {
          if (error.status === 401) {
            Alert.alert('Phiên đăng nhập hết hạn', error.message || 'Vui lòng đăng nhập lại.');
            return;
          }
          Alert.alert('Không tải được dữ liệu', error.message);
        })
        .finally(() => setLoading(false));
    }
  }, [booting, employeeId, session.accessToken, selectedMonth]);

  useEffect(() => {
    if (!booting && employeeId && session.accessToken && session.adminUrl) {
      const socket = initChatSocket(session.adminUrl, session.accessToken);
      if (socket) {
        const handleConvUpdated = () => {
          api.getConversations().then((res) => {
            const list = extractItems(res);
            setData(prev => prev?.owner === employeeId ? { ...prev, conversations: list } : prev);
          }).catch(() => {});
        };

        socket.on('conversation:updated', handleConvUpdated);
        return () => {
          socket.off('conversation:updated', handleConvUpdated);
        };
      }
    }
  }, [booting, employeeId, session.accessToken, session.adminUrl]);

  const handleLogin = async () => {
    if (!loginForm.username || !loginForm.password) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập tên đăng nhập và mật khẩu.');
      return;
    }

    setLoading(true);
    try {
      await saveAdminUrl(session.adminUrl);
      const result = await api.login(loginForm.username.trim(), loginForm.password);
      const roles = result.user?.roles || [];
      if (!roles.includes('Employee')) {
        Alert.alert('Tài khoản không phù hợp', 'Ứng dụng này chỉ dành cho tài khoản nhân viên.');
        await api.logout();
        return;
      }
      setLoginForm({ username: '', password: '' });
    } catch (error) {
      Alert.alert('Đăng nhập thất bại', error.message);
    } finally {
      setLoading(false);
    }
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await loadDashboard();
    } catch (error) {
      if (error.status === 401) {
        Alert.alert('Phiên đăng nhập hết hạn', error.message || 'Vui lòng đăng nhập lại.');
        return;
      }
      Alert.alert('Không tải được dữ liệu', error.message);
    } finally {
      setRefreshing(false);
    }
  };

  const submitLeave = async () => {
    if (!leaveForm.start_date || !leaveForm.end_date || !leaveForm.reason.trim()) {
      Alert.alert('Thiếu thông tin', 'Nhập ngày nghỉ và lý do nghỉ phép.');
      return;
    }
    if (new Date(leaveForm.end_date) < new Date(leaveForm.start_date)) {
      Alert.alert('Ngày không hợp lệ', 'Ngày kết thúc phải sau hoặc bằng ngày bắt đầu.');
      return;
    }
    const days = Number(leaveForm.total_days.replace(',', '.'));
    if (days === 0.5 && leaveForm.start_date !== leaveForm.end_date) {
      Alert.alert('Nghỉ nửa ngày', 'Ngày bắt đầu và kết thúc phải trùng nhau.');
      return;
    }
    if (!(days > 0 && Number.isInteger(days * 2))) {
      Alert.alert('Số ngày không hợp lệ', 'Nhập số ngày theo từng nửa ngày, tối thiểu 0,5 ngày.');
      return;
    }

    setLoading(true);
    try {
      await api.createLeaveRequest({
        ...leaveForm,
        total_days: days,
        leave_period: days === 0.5 ? leaveForm.leave_period : undefined,
      });
      setLeaveForm((prev) => ({ ...prev, reason: '' }));
      await loadDashboard();
      Alert.alert('Đã gửi', 'Đơn xin nghỉ phép đã được gửi.');
    } catch (error) {
      Alert.alert('Gửi thất bại', error.message);
    } finally {
      setLoading(false);
    }
  };

  const submitOvertime = async () => {
    if (!otForm.work_date || !otForm.reason.trim()) {
      Alert.alert('Thiếu thông tin', 'Nhập ngày OT và lý do tăng ca.');
      return;
    }
    if (Number(otForm.hours) <= 0) {
      Alert.alert('Số giờ không hợp lệ', 'Số giờ OT phải lớn hơn 0.');
      return;
    }

    setLoading(true);
    try {
      await api.createOvertimeRequest({
        ...otForm,
        hours: Number(otForm.hours || 1),
      });
      setOtForm((prev) => ({ ...prev, reason: '' }));
      await loadDashboard();
      Alert.alert('Đã gửi', 'Yêu cầu làm thêm giờ đã được gửi.');
    } catch (error) {
      Alert.alert('Gửi thất bại', error.message);
    } finally {
      setLoading(false);
    }
  };

  if (booting) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator color={colors.primary} size="large" />
      </SafeAreaView>
    );
  }

  if (!session.accessToken || !session.user) {
    return (
      <EmployeeLogin
        loginForm={loginForm}
        setLoginForm={setLoginForm}
        handleLogin={handleLogin}
        loading={loading}
      />
    );
  }

  const employee = data.employee || session.user?.employee_id || {};
  const lateMinutes = data.attendance.reduce((sum, item) => sum + Number(item.late_minutes || 0), 0);
  const lateCount = data.attendance.filter((item) => Number(item.late_minutes || 0) > 0).length;
  const latestPayroll = data.payroll[0];
  const activeContract = data.contracts[0];
  const pendingRequests =
    data.leaveRequests.filter((item) => item.status === 'Pending').length +
    data.overtimeRequests.filter((item) => item.status === 'Pending').length;
  const unreadMessagesCount = (data.conversations || []).reduce(
    (sum, c) => sum + Number(c.unread_count || 0),
    0
  );
  const approvedAnnualLeaveDays = data.leaveRequests
    .filter((item) => item.status === 'Approved' && item.type === 'Annual')
    .reduce((sum, item) => sum + Number(item.total_days || 0), 0);
  const annualLeaveTotal = activeContract?.annual_leave_days || 12;
  const annualLeaveLeft = Math.max(0, annualLeaveTotal - approvedAnnualLeaveDays);
  const allRequests = [...data.leaveRequests, ...data.overtimeRequests]
    .sort((a, b) => new Date(requestDate(b) || 0) - new Date(requestDate(a) || 0));
  const displayName = employee.full_name || session.user.username || 'Nhân viên';
  const firstName = displayName.split(' ').slice(-1)[0] || displayName;
  const initials = displayName
    .split(' ')
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const todayKey = vietnamDay(new Date());
  const todayAttendance = data.attendance.find(item => vietnamDay(item.work_date) === todayKey);
  const currentAssignment = data.assignments.find(item => vietnamDay(item.work_date) === todayKey);
  const confirmedDays = data.attendance.filter(item => attendanceSummary(item).confirmed).length;
  const currentMonth = getMonthTitle(selectedMonth);

  const openDetails = (title, rows, cancelId) => {
    setDetailModal({ visible: true, title, cancelId, rows: rows.filter((row) => row.value !== undefined && row.value !== null) });
  };

  const showDisputeDetails = item => openDetails('Chi tiết giải trình công', [
    { label: 'Ngày làm việc', value: vietnamDay(item.work_date) },
    { label: 'Giờ vào đề nghị', value: displayDisputeTime(item.proposed_check_in) },
    { label: 'Giờ ra đề nghị', value: displayDisputeTime(item.proposed_check_out) },
    { label: 'Lý do', value: item.reason },
    { label: 'Minh chứng', value: item.evidence || '—' },
    { label: 'Trạng thái', value: disputeStatus[item.status] || item.status },
    ...(['Approved', 'Rejected'].includes(item.status) ? [
      { label: 'Phản hồi quản lý', value: item.review_note || '—' },
    ] : []),
    ...(item.status === 'Approved' ? [
      { label: 'Giờ vào đã ghi', value: displayDisputeTime(item.attendance_id?.check_in) },
      { label: 'Giờ ra đã ghi', value: displayDisputeTime(item.attendance_id?.check_out) },
    ] : []),
  ], item.status === 'Pending' ? item._id : undefined);

  const showAttendanceDetails = item => {
    const { status, hours } = attendanceSummary(item);
    openDetails('Chi tiết chấm công', [
      { label: 'Ngày', value: vietnamDay(item.work_date) },
      { label: 'Giờ vào', value: displayDisputeTime(item.check_in) },
      { label: 'Giờ ra', value: displayDisputeTime(item.check_out) },
      { label: 'Trạng thái', value: status },
      { label: 'Đi muộn', value: Number(item.late_minutes || 0) + ' phút' },
      { label: 'Giờ công xác nhận', value: hours == null ? '—' : hours + ' giờ' },
      { label: 'Nguồn', value: item.is_offline ? 'Kiosk gửi bù' : item.method === 'manual' ? 'Nhập thủ công' : 'Kiosk' },
    ]);
  };

  const formatLeaveDuration = (item) => {
    const period = item.total_days === 0.5 && { morning: 'buổi sáng', afternoon: 'buổi chiều' }[item.leave_period];
    return `${item.total_days} ngày${period ? ' · ' + period : ''}`;
  };

  const showRequestDetails = (item) => {
    if (item.status === 'Pending' && item.total_days !== undefined) {
      Alert.alert(
        'Tùy chọn yêu cầu',
        `Đơn nghỉ phép ngày ${formatDate(item.start_date)} đang chờ phê duyệt.`,
        [
          { text: 'Chỉnh sửa đơn', onPress: () => setEditLeaveModal({ visible: true, item }) },
          {
            text: 'Hủy đơn',
            style: 'destructive',
            onPress: async () => {
              try {
                setLoading(true);
                await api.cancelLeaveRequest(item._id);
                await loadDashboard();
                Alert.alert('Đã hủy', 'Đơn xin nghỉ phép đã được hủy thành công.');
              } catch (err) {
                Alert.alert('Lỗi', err.message);
              } finally {
                setLoading(false);
              }
            },
          },
          { text: 'Xem chi tiết', onPress: () => openDetails('Chi tiết nghỉ phép', [
            { label: 'Loại phép', value: item.type },
            { label: 'Từ ngày', value: formatDate(item.start_date) },
            { label: 'Đến ngày', value: formatDate(item.end_date) },
            { label: 'Số ngày', value: formatLeaveDuration(item) },
            { label: 'Trạng thái', value: item.status },
            { label: 'Lý do', value: item.reason },
          ]) },
          { text: 'Đóng', style: 'cancel' },
        ]
      );
      return;
    }

    openDetails(item.work_date ? 'Chi tiết tăng ca' : 'Chi tiết nghỉ phép', [
      { label: 'Loại', value: item.type },
      { label: 'Ngày', value: item.work_date ? formatDate(item.work_date) : `${formatDate(item.start_date)} - ${formatDate(item.end_date)}` },
      { label: 'Số ngày/giờ', value: item.work_date ? `${item.hours}h` : formatLeaveDuration(item) },
      { label: 'Trạng thái', value: item.status },
      { label: 'Lý do', value: item.reason },
      { label: 'Ghi chú duyệt', value: item.review_note },
    ]);
  };

  const showContractDetails = (item) => openDetails('Chi tiết hợp đồng', [
    { label: 'Loại hợp đồng', value: item.type },
    { label: 'Trạng thái', value: item.status },
    { label: 'Ngày bắt đầu', value: formatDate(item.start_date) },
    { label: 'Ngày kết thúc', value: formatDate(item.end_date) },
    { label: 'Lương cơ bản', value: formatMoney(item.base_salary) },
    { label: 'Phụ cấp', value: item.allowances?.length ? item.allowances.map((allowance) => `${allowance.name}: ${formatMoney(allowance.amount)}`).join('\n') : '-' },
  ]);

  const showAssetDetails = (item) => openDetails('Chi tiết tài sản', [
    { label: 'Tên tài sản', value: item.asset_name },
    { label: 'Loại', value: item.category },
    { label: 'Số Serial', value: item.serial_number },
    { label: 'Trạng thái', value: item.status },
    { label: 'Ngày bàn giao', value: formatDate(item.assigned_date) },
    { label: 'Bảo hành đến', value: formatDate(item.warranty_until) },
    { label: 'Vị trí', value: item.location },
    { label: 'Ghi chú', value: item.notes },
  ]);

  // 1. TAB TRANG CHỦ & THẺ NHÂN VIÊN SỐ (Khớp Hình 3.15)
  const renderHome = () => {
    const shiftName = currentAssignment?.shift_id?.shift_name || 'Chưa có phân ca';
    const shiftStartTime = currentAssignment?.shift_id?.start_time;
    const shiftEndTime = currentAssignment?.shift_id?.end_time;
    const checkInTimeStr = vietnamClock(todayAttendance?.check_in);
    const todayStatus = todayAttendance && attendanceSummary(todayAttendance);

    return (
      <>
        {/* Header người dùng */}
        <View style={styles.homeUserHeader}>
          <View style={styles.homeUserAvatar}>
            <Text style={styles.homeUserAvatarText}>{initials}</Text>
          </View>
          <View style={styles.homeUserInfo}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.homeUserName} numberOfLines={2}>
                {displayName.toUpperCase()}
              </Text>
              <View style={styles.homeCodeBadge}>
                <Text style={styles.homeCodeBadgeText}>{employee.employee_code || '—'}</Text>
              </View>
            </View>
            <Text style={styles.homeUserRole} numberOfLines={2}>
              {employee.position || 'Kỹ sư phần mềm cao cấp'} - {employee.department || 'Khối Kỹ thuật'}
            </Text>
          </View>
          <TouchableOpacity
            style={styles.homeNotificationBtn}
            activeOpacity={0.8}
            onPress={() => setActiveTab('leave')}
            accessibilityLabel="Chuông thông báo"
          >
            <Bell size={20} color={colors.primary} />
            {pendingRequests > 0 && (
              <View style={styles.homeNotificationBadge}>
                <Text style={styles.homeNotificationBadgeText}>
                  {pendingRequests > 9 ? '9+' : pendingRequests}
                </Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Thẻ định danh số (Digital ID Card) */}
        <View style={styles.idCard}>
          <View style={styles.idCardHeader}>
            <View style={styles.idCardChipRow}>
              <CreditCard size={13} color="#B7D6FF" />
              <Text style={styles.idCardTag}>THẺ NHÂN VIÊN SỐ</Text>
            </View>
            <Text style={styles.idCardCompany}>CÔNG TY HRMS TECH</Text>
          </View>

          <View style={styles.idCardBody}>
            <View style={styles.idCardAvatarWrap}>
              {employee.photo_url || employee.avatar_url ? (
                <Image
                  source={{ uri: employee.photo_url || employee.avatar_url }}
                  style={styles.idCardAvatarImg}
                />
              ) : (
                <View style={styles.idCardAvatarFallback}>
                  <Text style={styles.idCardAvatarFallbackText}>{initials}</Text>
                </View>
              )}
            </View>

            <View style={styles.idCardInfoWrap}>
              <View style={styles.idCardField}>
                <Text style={styles.idCardFieldLabel}>Họ và tên:</Text>
                <Text style={styles.idCardName} numberOfLines={2}>
                  {displayName.toUpperCase()}
                </Text>
              </View>
              <View style={styles.idCardRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.idCardFieldLabel}>Mã NV:</Text>
                  <Text style={styles.idCardValueCode}>{employee.employee_code || '—'}</Text>
                </View>
                <View style={{ flex: 1.3 }}>
                  <Text style={styles.idCardFieldLabel}>Phòng ban:</Text>
                  <Text style={styles.idCardValue} numberOfLines={2}>
                    {employee.department || 'Khối Kỹ thuật'}
                  </Text>
                </View>
              </View>
              <View style={styles.idCardField}>
                <Text style={styles.idCardFieldLabel}>Chức danh:</Text>
                <Text style={styles.idCardValue} numberOfLines={2}>
                  {employee.position || 'Kỹ sư phần mềm'}
                </Text>
              </View>
            </View>

            <View style={styles.idCardQrCol}>
              <View style={styles.idCardQrBox}>
                <QrCode size={44} color="#102B50" />
              </View>
              <Text style={styles.idCardQrCaption}>MÃ QR ĐỊNH DANH</Text>
            </View>
          </View>

          <View style={styles.idCardFooter}>
            <View style={styles.idCardStatusBadge}>
              <View style={styles.idCardStatusDot} />
              <Text style={styles.idCardStatusText}>Đang hiệu lực • Xác thực ArcFace</Text>
            </View>
            <Text style={styles.idCardSecurityCode}>
              RFID: {employee._id ? String(employee._id).slice(-6).toUpperCase() : 'ACTIVE'}
            </Text>
          </View>
        </View>

        {/* Widget Ca làm việc hôm nay */}
        <View style={styles.shiftCard}>
          <View style={styles.cardHeader}>
            <View style={styles.cardTitleRow}>
              <Briefcase size={18} color={colors.primary} />
              <Text style={styles.sectionTitle}>
                HÔM NAY · {todayKey.split('-').reverse().join('/')}
              </Text>
            </View>
            <Pill text={shiftName} tone="purple" />
          </View>

          <View style={styles.shiftInfoLine}>
            <Text style={styles.shiftInfoBullet}>•</Text>
            <Text style={styles.shiftInfoLabel}>Phân ca:</Text>
            <Text style={styles.shiftInfoValue}>
              {shiftStartTime && shiftEndTime ? shiftStartTime + ' – ' + shiftEndTime : '—'}
            </Text>
          </View>

          <View
            style={[
              styles.attendanceStatusBanner,
              todayStatus?.confirmed
                ? styles.attendanceStatusSuccess
                : styles.attendanceStatusPending,
            ]}
          >
            <CalendarCheck
              size={18}
              color={todayStatus?.confirmed ? colors.green : colors.amber}
            />
            <View style={{ flex: 1, marginLeft: 8 }}>
              <Text
                style={[
                  styles.attendanceStatusText,
                  { color: todayStatus?.confirmed ? colors.green : colors.amber },
                ]}
              >
                {todayAttendance?.check_in
                  ? 'Giờ vào ' + checkInTimeStr + ' · ' + todayStatus.status
                  : '[ CHƯA CÓ GHI NHẬN CHECK-IN HÔM NAY ]'}
              </Text>
              {todayAttendance?.check_out && (
                <Text style={styles.attendanceCheckOutSub}>
                  Giờ ra {displayDisputeTime(todayAttendance.check_out)}
                </Text>
              )}
            </View>
          </View>
        </View>

        {/* Cụm phím tắt tiện ích nhanh (TRUY CẬP NHANH) */}
        <View style={styles.quickAccessWrap}>
          <Text style={styles.quickAccessTitle}>TRUY CẬP NHANH</Text>
          <View style={styles.quickAccessGrid}>
            <TouchableOpacity
              style={styles.quickAccessItem}
              activeOpacity={0.8}
              onPress={() => setActiveTab('salary')}
            >
              <View style={[styles.quickAccessIconBg, { backgroundColor: '#EAF2FF' }]}>
                <Wallet size={20} color="#215FE0" />
              </View>
              <Text style={styles.quickAccessItemLabel}>Xem Bảng Lương</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.quickAccessItem}
              activeOpacity={0.8}
              onPress={() => setActiveTab('leave')}
            >
              <View style={[styles.quickAccessIconBg, { backgroundColor: '#EAF2FF' }]}>
                <Plus size={20} color="#215FE0" />
              </View>
              <Text style={styles.quickAccessItemLabel}>Xin Nghỉ Phép</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.quickAccessItem}
              activeOpacity={0.8}
              onPress={() =>
                setDisputeModal({ visible: true, initialAttendance: todayAttendance || null })
              }
            >
              <View style={[styles.quickAccessIconBg, { backgroundColor: '#FDEDEC' }]}>
                <AlertCircle size={20} color="#C0392B" />
              </View>
              <Text style={styles.quickAccessItemLabel}>Báo Sai Công</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.quickAccessItem, styles.quickAccessItemAi]}
              activeOpacity={0.8}
              onPress={() => setAiAssistantOpen(true)}
            >
              <View style={[styles.quickAccessIconBg, { backgroundColor: '#DDEBFF' }]}>
                <Bot size={20} color={colors.primary} />
              </View>
              <Text
                style={[
                  styles.quickAccessItemLabel,
                  { color: colors.primary, fontWeight: '800' },
                ]}
              >
                Hỏi Trợ Lý AI
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Hoạt động gần đây */}
        <Section title="Hoạt động gần đây" icon={FileText}>
          {allRequests.slice(0, 3).map((item) => (
            <ListItem
              key={item._id}
              title={
                item.work_date
                  ? `Đăng ký tăng ca ${formatDate(item.work_date)}`
                  : `Đơn nghỉ phép ${formatDate(item.start_date)}`
              }
              subtitle={item.reason || item.type}
              meta={item.status}
              tone={statusTone(item.status)}
              onPress={() => showRequestDetails(item)}
            />
          ))}
          {!allRequests.length && <Empty text="Chưa có hoạt động nào gần đây." />}
        </Section>
      </>
    );
  };

  // 2. TAB CHẤM CÔNG & CỬA SỔ GIẢI TRÌNH CÔNG (Khớp Hình 3.16)
  const renderAttendance = () => (
    <>
      <View style={styles.pageTitleRow}>
        <Text style={styles.pageTitle}>Lịch sử chấm công</Text>
        <MonthSwitch
          label={currentMonth}
          onPrev={() => setSelectedMonth((prev) => addMonths(prev, -1))}
          onNext={() => setSelectedMonth((prev) => addMonths(prev, 1))}
          disableNext={isCurrentOrFutureMonth(selectedMonth)}
        />
      </View>

      {/* Banner tóm tắt chuẩn Hình 3.16 */}
      <View style={styles.attendanceReportBanner}>
        <Text style={styles.attendanceReportTitle}>
          LỊCH SỬ CHẤM CÔNG {currentMonth.toUpperCase()}
        </Text>
        <View style={styles.attendanceReportStatsRow}>
          <Text style={styles.attendanceReportStatText}>
            Đã xác nhận: <Text style={{ fontWeight: '900', color: colors.primary }}>{confirmedDays} ngày</Text>
          </Text>
          <Text style={styles.attendanceReportStatDivider}>|</Text>
          <Text style={styles.attendanceReportStatText}>
            Đi muộn: <Text style={{ fontWeight: '900', color: lateCount > 0 ? colors.rose : colors.green }}>
              {lateCount} lần ({lateMinutes} phút)
            </Text>
          </Text>
        </View>
      </View>

      {/* Thống kê 4 ô chỉ số */}
      <View style={styles.statsGrid}>
        <Stat icon={CalendarCheck} label="Bản công" value={`${data.attendance.length}`} color={colors.green} />
        <Stat icon={Clock3} label="Đi muộn" value={`${lateMinutes}p`} color={lateMinutes > 0 ? colors.amber : colors.green} />
        <Stat icon={AlertCircle} label="Công chờ duyệt" value={data.attendance.filter(item => item.review_status === 'pending_review').length} color={colors.amber} />
        <Stat icon={FileText} label="Đơn giải trình" value={data.disputes.length} color={colors.primary} featured />
      </View>

      {/* Danh sách nhật ký chấm công chi tiết theo dòng (Hình 3.16) */}
      <Section title="Chi tiết ngày công" icon={CalendarCheck}>
        {data.attendance.map((item) => {
          const day = vietnamDay(item.work_date);
          const dayStr = formatDayOfWeek(day) + ', ' + day.slice(5).split('-').reverse().join('/');
          const checkInStr = vietnamClock(item.check_in) || '--:--';
          const checkOutStr = item.check_out && vietnamDay(item.check_out) !== day
            ? displayDisputeTime(item.check_out) : vietnamClock(item.check_out) || '--:--';
          const { status, hours } = attendanceSummary(item);
          const late = Number(item.late_minutes || 0);
          return (
            <View key={item._id} style={styles.attendanceDetailRow}>
              <TouchableOpacity style={{ flex: 1 }} onPress={() => showAttendanceDetails(item)}>
                <Text style={styles.attendanceRowDayText}>
                  {dayStr} · <Text style={styles.attendanceRowTimeText}>{checkInStr} – {checkOutStr}</Text>
                </Text>
                <Text style={styles.attendanceRowDayText}>
                  {[status, hours != null && hours + ' giờ', late > 0 && 'Trễ ' + late + ' phút'].filter(Boolean).join(' · ')}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.disputeActionBtn}
                activeOpacity={0.8}
                onPress={() => setDisputeModal({ visible: true, initialAttendance: item })}
              >
                <AlertCircle size={15} color={colors.rose} />
                <Text style={styles.disputeActionBtnText}>Giải trình</Text>
              </TouchableOpacity>
            </View>
          );
        })}
        {!data.attendance.length && <Empty text="Chưa có dữ liệu chấm công trong tháng." />}
      </Section>

      {/* Danh sách giải trình công đã nộp */}
      <Section title="Đơn giải trình chấm công của bạn" icon={AlertCircle}>
        {data.disputes.map((item) => (
          <ListItem
            key={item._id}
            title={`Giải trình ngày ${vietnamDay(item.work_date)}`}
            subtitle={item.reason || item.dispute_type}
            meta={disputeStatus[item.status] || item.status}
            tone={statusTone(item.status)}
            onPress={() => showDisputeDetails(item)}
          />
        ))}
        {!data.disputes.length && <Empty text="Chưa có đơn giải trình công trong tháng." />}
      </Section>

      <Section title="Lịch phân ca làm việc" icon={Clock3}>
        {data.assignments.slice(0, 8).map((item) => (
          <ListItem
            key={item._id}
            title={formatDate(item.work_date)}
            subtitle={item.shift_id?.shift_name || 'Chưa rõ ca'}
            meta={`${item.shift_id?.start_time || '—'} - ${item.shift_id?.end_time || '—'}`}
            onPress={() => openDetails('Chi tiết ca làm', [
              { label: 'Ngày', value: formatDate(item.work_date) },
              { label: 'Ca', value: item.shift_id?.shift_name || 'Chưa rõ ca' },
              { label: 'Bắt đầu', value: item.shift_id?.start_time },
              { label: 'Kết thúc', value: item.shift_id?.end_time },
              { label: 'Giờ tiêu chuẩn', value: item.shift_id?.standard_hours ? `${item.shift_id.standard_hours}h` : '-' },
            ])}
          />
        ))}
        {!data.assignments.length && <Empty text="Chưa có ca làm trong tháng." />}
      </Section>
    </>
  );

  const renderSalary = () => {
    const money = value => value == null ? '—' : formatMoney(value);
    const hours = value => value == null ? '—' : value + ' giờ';
    const sections = item => [
      { title: 'Giờ công', rows: [
        ['Tổng giờ làm', hours(item.workHours)],
        ['Giờ tăng ca', hours(item.overtimeHours)],
      ] },
      { title: 'Thu nhập', rows: [
        ['Lương cơ bản theo công', money(item.basic)],
        ['Lương tăng ca', money(item.overtime)],
        ['Phụ cấp ca đêm', money(item.night)],
        ['Phụ cấp khác', money(item.allowance)],
        ['Tổng thu nhập', money(item.gross), true],
      ] },
      { title: 'Khấu trừ', rows: [
        ['Bảo hiểm', money(item.insurance)],
        ['Thuế thu nhập cá nhân', money(item.tax)],
        ['Tổng khấu trừ', money(item.deduction), true],
      ] },
    ];
    const showDetails = item => openDetails('Phiếu lương ' + item.month + '/' + item.year, [
      ...sections(item).flatMap(section => section.rows.map(([label, value]) => ({ label, value }))),
      { label: 'Thực nhận', value: money(item.net) },
    ]);
    return (
      <>
        <TouchableOpacity style={styles.salaryBackButton} onPress={() => setActiveTab('home')}>
          <ChevronLeft size={20} color={colors.primary} />
          <Text style={styles.salaryBackButtonText}>Quay lại trang chủ</Text>
        </TouchableOpacity>
        {latestPayroll ? (
          <View style={styles.payslipContainer}>
            <View style={styles.payslipHeader}>
              <View style={{ flex: 1 }}>
                <Text style={styles.payslipMainTitle}>Phiếu lương tháng {latestPayroll.month}/{latestPayroll.year}</Text>
                <Text style={styles.payslipEmployeeInfo}>
                  {[displayName, employee.employee_code, employee.department].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Pill text="Đã chốt" tone="green" />
            </View>
            {sections(latestPayroll).map(section => (
              <View key={section.title} style={styles.payslipSection}>
                <Text style={styles.payslipSectionHeader}>{section.title}</Text>
                {section.rows.map(([label, value, total]) => (
                  <View key={label} style={[styles.payslipLine, total && styles.payslipSubtotalLine]}>
                    <Text style={total ? styles.payslipSubtotalLabel : styles.payslipLineLabel}>{label}</Text>
                    <Text style={total ? styles.payslipSubtotalValue : styles.payslipLineValue}>{value}</Text>
                  </View>
                ))}
              </View>
            ))}
            <View style={styles.payslipNetBox}>
              <Text style={styles.payslipNetLabel}>THỰC NHẬN</Text>
              <Text style={styles.payslipNetValue}>{money(latestPayroll.net)}</Text>
            </View>
          </View>
        ) : (
          <Empty text={loading ? 'Đang tải phiếu lương…' : data.payrollError
            ? 'Không tải được phiếu lương. Kéo xuống để thử lại.' : 'Chưa có phiếu lương đã chốt.'} />
        )}
        {data.payroll.length > 1 && (
          <Section title="Các kỳ đã chốt trước đó" icon={Wallet}>
            {data.payroll.slice(1).map(item => (
              <ListItem key={item._id} title={'Tháng ' + item.month + '/' + item.year}
                subtitle={'Thực nhận ' + money(item.net)} meta="Đã chốt" tone="green" onPress={() => showDetails(item)} />
            ))}
          </Section>
        )}
      </>
    );
  };

  // 4. TAB QUẢN LÝ YÊU CẦU & KHIẾU NẠI HR (Khớp Hình 3.14)
  const renderLeave = () => (
    <>
      <Text style={styles.pageTitle}>Yêu cầu & Khiếu nại</Text>

      {/* Sub-tab chuyển đổi giữa Nghỉ phép/OT và Khiếu nại HR */}
      <View style={styles.subTabWrap}>
        <TouchableOpacity
          style={[styles.subTabButton, leaveSubTab === 'requests' && styles.subTabButtonActive]}
          onPress={() => setLeaveSubTab('requests')}
        >
          <Text style={[styles.subTabText, leaveSubTab === 'requests' && styles.subTabTextActive]}>
            Đơn Nghỉ Phép & OT ({allRequests.length})
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.subTabButton, leaveSubTab === 'grievances' && styles.subTabButtonActive]}
          onPress={() => setLeaveSubTab('grievances')}
        >
          <Text style={[styles.subTabText, leaveSubTab === 'grievances' && styles.subTabTextActive]}>
            Khiếu Nại HR ({data.grievances.length})
          </Text>
        </TouchableOpacity>
      </View>

      {leaveSubTab === 'requests' ? (
        <>
          <View style={styles.leaveBalanceCard}>
            <View style={styles.leaveIcon}>
              <Plane size={20} color={colors.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.listTitle}>Hạn mức Nghỉ Phép Năm</Text>
              <Text style={styles.listSubtitle}>{approvedAnnualLeaveDays} / {annualLeaveTotal} ngày đã duyệt trong năm.</Text>
              <Text style={styles.leaveDays}>{annualLeaveLeft} ngày còn lại</Text>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${Math.min(100, (approvedAnnualLeaveDays / annualLeaveTotal) * 100)}%` }]} />
              </View>
            </View>
          </View>

          <Section title="Tạo đơn xin nghỉ phép" icon={Send}>
            <Segmented
              value={leaveForm.type}
              options={['Annual', 'Sick', 'Unpaid']}
              onChange={(type) => setLeaveForm({ ...leaveForm, type })}
            />
            <View style={styles.twoCols}>
              <View style={styles.formColumn}>
                <Input label="Từ ngày" value={leaveForm.start_date} onChangeText={(start_date) => setLeaveForm({ ...leaveForm, start_date })} />
              </View>
              <View style={styles.formColumn}>
                <Input label="Đến ngày" value={leaveForm.end_date} onChangeText={(end_date) => setLeaveForm({ ...leaveForm, end_date })} />
              </View>
            </View>
            <Input label="Số ngày nghỉ" value={leaveForm.total_days} onChangeText={(total_days) => setLeaveForm({ ...leaveForm, total_days })} keyboardType="decimal-pad" />
            {Number(leaveForm.total_days.replace(',', '.')) === 0.5 && (
              <Segmented value={leaveForm.leave_period === 'morning' ? 'Buổi sáng' : 'Buổi chiều'}
                options={['Buổi sáng', 'Buổi chiều']}
                onChange={(value) => setLeaveForm({ ...leaveForm, leave_period: value === 'Buổi sáng' ? 'morning' : 'afternoon' })}
              />
            )}
            <Input label="Lý do xin nghỉ" value={leaveForm.reason} onChangeText={(reason) => setLeaveForm({ ...leaveForm, reason })} />
            <TouchableOpacity style={styles.primaryButton} onPress={submitLeave} disabled={loading}>
              <Text style={styles.primaryButtonText}>Nộp đơn xin nghỉ</Text>
            </TouchableOpacity>
          </Section>

          <Section title="Đăng ký làm thêm giờ (OT)" icon={Clock3}>
            <View style={styles.twoCols}>
              <View style={styles.formColumn}>
                <Input label="Ngày làm OT" value={otForm.work_date} onChangeText={(work_date) => setOtForm({ ...otForm, work_date })} />
              </View>
              <View style={styles.formColumn}>
                <Input label="Số giờ" value={otForm.hours} onChangeText={(hours) => setOtForm({ ...otForm, hours })} keyboardType="decimal-pad" />
              </View>
            </View>
            <Segmented
              value={otForm.type}
              options={['Weekday', 'Weekend', 'Holiday']}
              onChange={(type) => setOtForm({ ...otForm, type })}
            />
            <Input label="Lý do tăng ca" value={otForm.reason} onChangeText={(reason) => setOtForm({ ...otForm, reason })} />
            <TouchableOpacity style={styles.secondaryButton} onPress={submitOvertime} disabled={loading}>
              <Text style={styles.secondaryButtonText}>Gửi yêu cầu OT</Text>
            </TouchableOpacity>
          </Section>

          <Section title="Danh sách yêu cầu đã gửi" icon={FileText}>
            {allRequests.map((item) => (
              <ListItem
                key={item._id}
                title={item.work_date ? `Tăng ca ${formatDate(item.work_date)}` : `Nghỉ ${item.type} (${formatLeaveDuration(item)})`}
                subtitle={item.reason || formatDate(item.start_date || item.work_date)}
                meta={item.status}
                tone={statusTone(item.status)}
                onPress={() => showRequestDetails(item)}
              />
            ))}
            {!allRequests.length && <Empty text="Chưa có yêu cầu nào." />}
          </Section>
        </>
      ) : (
        <>
          <View style={styles.grievanceHeaderRow}>
            <Text style={styles.subtitle}>Phản ánh các khúc mắc về lương, công hoặc an toàn lao động tới HR.</Text>
            <TouchableOpacity
              style={styles.grievanceCreateBtn}
              onPress={() => setGrievanceModal(true)}
            >
              <Plus size={16} color="#FFFFFF" />
              <Text style={styles.grievanceCreateBtnText}>Tạo khiếu nại</Text>
            </TouchableOpacity>
          </View>

          <Section title="Hồ sơ khiếu nại hai chiều" icon={AlertCircle}>
            {data.grievances.map((item) => (
              <ListItem
                key={item._id}
                title={item.title}
                subtitle={`Danh mục: ${item.category} • ${formatDate(item.createdAt)}`}
                meta={item.status}
                tone={statusTone(item.status)}
                onPress={() => setGrievanceDetailModal({ visible: true, item })}
              />
            ))}
            {!data.grievances.length && <Empty text="Bạn chưa gửi khiếu nại nào." />}
          </Section>
        </>
      )}
    </>
  );

  // 5. TAB TIN NHẮN NỘI BỘ THỜI GIAN THỰC (Khớp Hình 3.14)
  const renderMessages = () => (
    <>
      <View style={styles.pageTitleRow}>
        <View style={{ flex: 1 }}>
          <Text style={styles.pageTitle}>Tin nhắn nội bộ</Text>
          <Text style={styles.subtitle}>Trò chuyện 1-1 và thảo luận nhóm phòng ban.</Text>
        </View>
        <TouchableOpacity
          style={styles.newChatBtn}
          onPress={() => setNewChatModal(true)}
        >
          <Plus size={16} color="#FFFFFF" />
          <Text style={styles.newChatBtnText}>Tạo chat</Text>
        </TouchableOpacity>
      </View>

      <Section title="Cuộc trò chuyện của bạn" icon={MessageSquare}>
        {(data.conversations || []).map((conv) => {
          const isGroup = conv.type === 'group';
          const title = conv.title || (conv.members?.find((m) => m._id !== employeeId)?.full_name || 'Đồng nghiệp');
          const lastMsg = conv.last_message?.content || 'Chưa có tin nhắn mới';
          const lastTime = conv.last_message?.createdAt ? formatTime(conv.last_message.createdAt) : '';
          const unread = Number(conv.unread_count || 0);

          return (
            <TouchableOpacity
              key={conv._id}
              style={styles.conversationItem}
              activeOpacity={0.8}
              onPress={() => setChatRoomModal({ visible: true, conversation: conv })}
            >
              <View style={[styles.conversationAvatar, isGroup && styles.conversationAvatarGroup]}>
                {isGroup ? <Users size={18} color="#FFFFFF" /> : <UserRound size={18} color="#FFFFFF" />}
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={styles.conversationTitle} numberOfLines={1}>{title}</Text>
                  {!!lastTime && <Text style={styles.conversationTime}>{lastTime}</Text>}
                </View>
                <Text style={styles.conversationLastMsg} numberOfLines={1}>{lastMsg}</Text>
              </View>
              {unread > 0 && (
                <View style={styles.conversationBadge}>
                  <Text style={styles.conversationBadgeText}>{unread > 9 ? '9+' : unread}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
        {!(data.conversations || []).length && (
          <Empty text="Chưa có cuộc trò chuyện nào. Hãy tạo trò chuyện mới cùng đồng nghiệp." />
        )}
      </Section>
    </>
  );

  // 6. TAB HỒ SƠ CÁ NHÂN & CẬP NHẬT DỮ LIỆU (Khớp Hình 3.14)
  const renderProfile = () => (
    <>
      <View style={styles.profileCard}>
        <View style={styles.avatarLarge}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <Text style={styles.profileName}>{displayName}</Text>
        <Text style={styles.profileRole}>{employee.position || 'Kỹ sư phần mềm cao cấp'}</Text>
        <Pill text={employee.department || 'Khối Kỹ thuật'} tone="purple" />
      </View>

      <View style={styles.menuCard}>
        <ProfileMenu
          icon={Edit3}
          label="Chỉnh sửa hồ sơ cá nhân"
          onPress={() => setEditProfileModal(true)}
        />
        <ProfileMenu
          icon={Wallet}
          label="Phiếu lương & Thu nhập của tôi"
          onPress={() => setActiveTab('salary')}
        />
        <ProfileMenu
          icon={UserRound}
          label="Xem thông tin chi tiết"
          onPress={() => openDetails('Thông tin nhân sự', [
            { label: 'Mã nhân viên', value: employee.employee_code },
            { label: 'Họ và tên', value: displayName },
            { label: 'Email công ty', value: employee.contact?.email || employee.email },
            { label: 'Số điện thoại', value: employee.contact?.phone || employee.phone },
            { label: 'Địa chỉ tạm trú', value: employee.contact?.current_address || 'Chưa cập nhật' },
            { label: 'Địa chỉ thường trú', value: employee.contact?.permanent_address || 'Chưa cập nhật' },
            { label: 'Ngày vào làm', value: formatDate(employee.hire_date) },
            { label: 'Phòng ban', value: employee.department },
            { label: 'Chức danh', value: employee.position },
          ])}
        />
        <ProfileMenu icon={Briefcase} label="Hợp đồng lao động" onPress={() => activeContract && showContractDetails(activeContract)} />
        <ProfileMenu icon={Laptop} label="Tài sản bàn giao" onPress={() => data.assets[0] && showAssetDetails(data.assets[0])} />
        <ProfileMenu icon={LogOut} label="Đăng xuất khỏi thiết bị" danger onPress={api.logout} />
      </View>

      <Section title="Hợp đồng lao động" icon={Briefcase}>
        {data.contracts.slice(0, 4).map((item) => (
          <ListItem
            key={item._id}
            title={item.type}
            subtitle={`${formatDate(item.start_date)} - ${formatDate(item.end_date)}`}
            meta={item.status}
            tone={statusTone(item.status)}
            onPress={() => showContractDetails(item)}
          />
        ))}
        {!data.contracts.length && <Empty text="Chưa có hợp đồng." />}
      </Section>

      <Section title="Tài sản được giao" icon={Laptop}>
        {data.assets.slice(0, 6).map((item) => (
          <ListItem
            key={item._id}
            title={item.asset_name}
            subtitle={item.serial_number || item.category}
            meta={item.status}
            tone={statusTone(item.status)}
            onPress={() => showAssetDetails(item)}
          />
        ))}
        {!data.assets.length && <Empty text="Chưa có tài sản được giao." />}
      </Section>
    </>
  );

  const renderActiveTab = () => {
    if (activeTab === 'attendance') return renderAttendance();
    if (activeTab === 'salary') return renderSalary();
    if (activeTab === 'leave') return renderLeave();
    if (activeTab === 'messages') return renderMessages();
    if (activeTab === 'profile') return renderProfile();
    return renderHome();
  };

  return (
    <SafeAreaView style={styles.screen}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.appHeader}>
        <TouchableOpacity style={styles.headerIconButton} onPress={refresh}>
          <RefreshCcw size={20} color={colors.primary} />
        </TouchableOpacity>
        <Text style={styles.brandTitle}>EmployeePortal</Text>
        <TouchableOpacity style={styles.avatarSmall} onPress={() => setActiveTab('profile')}>
          <Text style={styles.avatarSmallText}>{initials}</Text>
        </TouchableOpacity>
      </View>

      {loading && (
        <View style={styles.loadingBar}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.loadingText}>Đang đồng bộ dữ liệu...</Text>
        </View>
      )}

      {!!dashboardWarning && (
        <View style={styles.warningBar}>
          <Text style={styles.warningTitle}>Cần kiểm tra lại dữ liệu</Text>
          <Text style={styles.warningText}>{dashboardWarning}</Text>
        </View>
      )}

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
      >
        {renderActiveTab()}
      </ScrollView>

      {/* Điều Hướng Cạnh Đáy: Chuẩn 5 Tab theo Hình 3.14 & Hình 3.15 */}
      <View style={styles.bottomNav}>
        <TabButton icon={Home} label="Trang chủ" active={activeTab === 'home'} onPress={() => setActiveTab('home')} />
        <TabButton icon={CalendarCheck} label="Chấm công" active={activeTab === 'attendance'} onPress={() => setActiveTab('attendance')} />
        <TabButton icon={FileText} label="Yêu cầu" active={activeTab === 'leave'} onPress={() => setActiveTab('leave')} badge={pendingRequests} />
        <TabButton icon={MessageSquare} label="Tin nhắn" active={activeTab === 'messages'} onPress={() => setActiveTab('messages')} badge={unreadMessagesCount} />
        <TabButton icon={UserRound} label="Cá nhân" active={activeTab === 'profile'} onPress={() => setActiveTab('profile')} />
      </View>

      {/* MODAL 1: Đối Soát & Báo Sai Công */}
      <AttendanceDisputeModal
        visible={disputeModal.visible}
        initialAttendance={disputeModal.initialAttendance}
        onClose={() => setDisputeModal({ visible: false, initialAttendance: null })}
        onSave={async (payload) => {
          try {
            setLoading(true);
            await api.createAttendanceDispute(payload);
            Alert.alert('Đã gửi', 'Yêu cầu báo sai công đã được chuyển đến phòng nhân sự.');
            const month = new Date(payload.work_date + 'T12:00:00');
            setActiveTab('attendance');
            if (getMonthTitle(month) !== currentMonth) setSelectedMonth(month);
            else loadDashboard().catch(() => setDashboardWarning('Đã gửi đơn. Kéo xuống để tải lại danh sách.'));
          } finally {
            setLoading(false);
          }
        }}
      />

      {/* MODAL 2: Trợ Lý AI Cá Nhân (Ollama Local LLM) */}
      <AiAssistantModal
        key={employeeId}
        visible={aiAssistantOpen}
        onClose={() => setAiAssistantOpen(false)}
        onSubmitted={() => loadDashboard().catch(() => Alert.alert('Đã gửi đơn', 'Hãy tải lại để xem dữ liệu mới.'))}
        api={api}
        employeeName={displayName}
      />

      {/* MODAL 3: Sửa Đơn Nghỉ Phép Đang Chờ Duyệt */}
      <EditLeaveModal
        visible={editLeaveModal.visible}
        item={editLeaveModal.item}
        onClose={() => setEditLeaveModal({ visible: false, item: null })}
        onSave={async (payload) => {
          try {
            setLoading(true);
            await api.updateLeaveRequest(editLeaveModal.item._id, payload);
            setEditLeaveModal({ visible: false, item: null });
            await loadDashboard();
            Alert.alert('Cập nhật thành công', 'Đơn xin nghỉ phép đã được cập nhật.');
          } catch (err) {
            Alert.alert('Cập nhật thất bại', err.message);
          } finally {
            setLoading(false);
          }
        }}
      />

      {/* MODAL 4: Cập Nhật Hồ Sơ Cá Nhân */}
      <EditProfileModal
        visible={editProfileModal}
        employee={employee}
        onClose={() => setEditProfileModal(false)}
        onSave={async (payload) => {
          try {
            setLoading(true);
            await api.updateOwnProfile(payload);
            setEditProfileModal(false);
            await loadDashboard();
            Alert.alert('Cập nhật thành công', 'Thông tin hồ sơ cá nhân đã được đồng bộ.');
          } catch (err) {
            Alert.alert('Cập nhật thất bại', err.message);
          } finally {
            setLoading(false);
          }
        }}
      />

      {/* MODAL 5: Gửi Khiếu Nại Nội Bộ (HR Grievance) */}
      <GrievanceModal
        visible={grievanceModal}
        onClose={() => setGrievanceModal(false)}
        onSave={async (payload) => {
          try {
            setLoading(true);
            await api.createGrievance(payload);
            setGrievanceModal(false);
            await loadDashboard();
            Alert.alert('Đã gửi', 'Khiếu nại của bạn đã được chuyển đến bộ phận HR.');
          } catch (err) {
            Alert.alert('Gửi thất bại', err.message);
          } finally {
            setLoading(false);
          }
        }}
      />

      {/* MODAL 6: Thảo Luận Khiếu Nại Hai Chiều */}
      <GrievanceDetailModal
        visible={grievanceDetailModal.visible}
        item={grievanceDetailModal.item}
        onClose={() => setGrievanceDetailModal({ visible: false, item: null })}
        onAddComment={async (comment) => {
          try {
            setLoading(true);
            await api.addGrievanceComment(grievanceDetailModal.item._id, { comment });
            const updated = await api.getGrievance(grievanceDetailModal.item._id);
            setGrievanceDetailModal({ visible: true, item: updated.data || updated });
            await loadDashboard();
          } catch (err) {
            Alert.alert('Gửi bình luận thất bại', err.message);
          } finally {
            setLoading(false);
          }
        }}
      />

      {/* MODAL 7: Phòng Chat Trực Tuyến 1-1 / Nhóm */}
      <ChatRoomModal
        visible={chatRoomModal.visible}
        conversation={chatRoomModal.conversation}
        currentEmployeeId={employeeId}
        api={api}
        onClose={() => {
          setChatRoomModal({ visible: false, conversation: null });
          loadDashboard();
        }}
      />

      {/* MODAL 8: Tạo Cuộc Trò Chuyện Mới */}
      <NewChatModal
        visible={newChatModal}
        api={api}
        onClose={() => setNewChatModal(false)}
        onConversationCreated={(conv) => {
          setNewChatModal(false);
          setChatRoomModal({ visible: true, conversation: conv });
          loadDashboard();
        }}
      />

      <DetailModal
        visible={detailModal.visible}
        title={detailModal.title}
        rows={detailModal.rows}
        onCancel={detailModal.cancelId ? async () => {
          await api.cancelAttendanceDispute(detailModal.cancelId);
          loadDashboard().catch(() => setDashboardWarning('Đã hủy đơn. Kéo xuống để tải lại danh sách.'));
        } : undefined}
        onClose={() => setDetailModal({ visible: false, title: '', rows: [] })}
      />
    </SafeAreaView>
  );
}

function DetailModal({ visible, title, rows, onClose, onCancel }) {
  const [confirm, setConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setConfirm(false);
    setError('');
  }, [visible]);

  const cancel = async () => {
    if (saving) return;
    if (!confirm) {
      setConfirm(true);
      return;
    }
    setSaving(true);
    try {
      await onCancel();
      onClose();
    } catch (err) {
      setError(err.status === 409 ? 'Đơn đã được xử lý. Đóng và tải lại danh sách.' : 'Chưa hủy được đơn. Hãy kiểm tra kết nối và thử lại.');
      setConfirm(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!saving) onClose(); }}>
      <View style={styles.modalBackdrop}>
        <View style={[styles.modalCard, { maxHeight: '92%' }]}>
          <View style={styles.cardHeader}>
            <Text style={styles.sectionTitle}>{title}</Text>
            <TouchableOpacity style={styles.headerIconButton} disabled={saving} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={styles.detailRows}>
            {rows.map((row) => (
              <Info key={row.label} label={row.label} value={row.value} />
            ))}
          </ScrollView>
          {!!error && <Text accessibilityRole="alert" style={{ color: colors.rose }}>{error}</Text>}
          {!!onCancel && (
            <TouchableOpacity style={styles.secondaryButton} onPress={cancel} disabled={saving}>
              <Text style={[styles.secondaryButtonText, { color: colors.rose }]}>
                {saving ? 'Đang hủy…' : confirm ? 'Xác nhận hủy đơn' : 'Hủy đơn'}
              </Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity style={styles.primaryButton} disabled={saving} onPress={onClose}>
            <Text style={styles.primaryButtonText}>{confirm ? 'Giữ lại đơn' : 'Đóng'}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function MonthSwitch({ label, onPrev, onNext, disableNext }) {
  return (
    <View style={styles.monthSwitch}>
      <TouchableOpacity style={styles.monthButton} onPress={onPrev}>
        <ChevronLeft size={16} color={colors.primary} />
      </TouchableOpacity>
      <Text style={styles.monthLabel}>{label}</Text>
      <TouchableOpacity style={[styles.monthButton, disableNext && styles.monthButtonDisabled]} onPress={onNext} disabled={disableNext}>
        <ChevronRight size={16} color={disableNext ? '#637692' : colors.primary} />
      </TouchableOpacity>
    </View>
  );
}

function Stat({ icon: Icon, label, value, color, featured }) {
  return (
    <View style={[styles.statCard, featured && styles.statCardFeatured]}>
      <View style={[styles.statIcon, { backgroundColor: featured ? 'rgba(255,255,255,0.18)' : `${color}18` }]}>
        <Icon size={18} color={featured ? '#FFFFFF' : color} />
      </View>
      <Text style={[styles.statValue, featured && styles.statValueFeatured]}>{value}</Text>
      <Text style={[styles.statLabel, featured && styles.statLabelFeatured]}>{label}</Text>
    </View>
  );
}

function Section({ title, icon: Icon, children }) {
  return (
    <View style={styles.card}>
      <View style={styles.sectionHeader}>
        <Icon size={18} color={colors.primary} />
        <Text style={styles.sectionTitle}>{title}</Text>
      </View>
      {children}
    </View>
  );
}

function Input({ label, ...props }) {
  return (
    <View style={styles.inputWrap}>
      <Text style={styles.inputLabel}>{label}</Text>
      <TextInput {...props} style={styles.input} placeholderTextColor="#64748B" />
    </View>
  );
}

function Info({ label, value }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value || '-'}</Text>
    </View>
  );
}

function Row({ left, right, danger }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLeft}>{left}</Text>
      <Text style={[styles.rowRight, danger && styles.dangerText]}>{right || '-'}</Text>
    </View>
  );
}

function Segmented({ value, options, onChange }) {
  return (
    <View style={styles.segmented}>
      {options.map((option) => {
        const active = value === option;
        return (
          <TouchableOpacity
            key={option}
            style={[styles.segmentButton, active && styles.segmentButtonActive]}
            onPress={() => onChange(option)}
          >
            <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{option}</Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function ListItem({ title, subtitle, meta, tone, onPress }) {
  return (
    <TouchableOpacity style={styles.listItem} onPress={onPress} activeOpacity={0.75} disabled={!onPress}>
      <View style={{ flex: 1 }}>
        <Text style={styles.listTitle}>{title}</Text>
        <Text style={styles.listSubtitle}>{subtitle || '-'}</Text>
      </View>
      <View style={styles.listMetaWrap}>
        <Pill text={meta || '-'} tone={tone} />
        {onPress && <ChevronRight size={15} color="#637692" />}
      </View>
    </TouchableOpacity>
  );
}

function Empty({ text }) {
  return <Text style={styles.empty}>{text}</Text>;
}

function Pill({ text, tone = 'neutral' }) {
  return (
    <View style={[
      styles.pill,
      tone === 'purple' && styles.pillPurple,
      tone === 'green' && styles.pillGreen,
      tone === 'amber' && styles.pillAmber,
      tone === 'rose' && styles.pillRose,
    ]}>
      <Text style={[
        styles.pillText,
        tone === 'purple' && styles.pillPurpleText,
        tone === 'green' && styles.pillGreenText,
        tone === 'amber' && styles.pillAmberText,
        tone === 'rose' && styles.pillRoseText,
      ]}>{text || '-'}</Text>
    </View>
  );
}

function ProfileMenu({ icon: Icon, label, onPress, danger }) {
  return (
    <TouchableOpacity style={styles.profileMenuItem} onPress={onPress}>
      <View style={[styles.profileMenuIcon, danger && styles.profileMenuIconDanger]}>
        <Icon size={18} color={danger ? colors.rose : colors.primary} />
      </View>
      <Text style={[styles.profileMenuText, danger && styles.dangerText]}>{label}</Text>
      <ChevronRight size={18} color={danger ? colors.rose : '#637692'} />
    </TouchableOpacity>
  );
}

function TabButton({ icon: Icon, label, active, onPress, badge }) {
  return (
    <TouchableOpacity style={[styles.tabButton, active && styles.tabButtonActive]} onPress={onPress}>
      <View style={{ position: 'relative' }}>
        <Icon size={21} color={active ? colors.primary : colors.muted} />
        {badge > 0 && (
          <View style={styles.tabBadge}>
            <Text style={styles.tabBadgeText}>{badge > 9 ? '9+' : badge}</Text>
          </View>
        )}
      </View>
      <Text style={[styles.tabLabel, active && styles.tabLabelActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 26,
    gap: 16,
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
  },
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerIconButton: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeText: {
    color: colors.muted,
    fontSize: 18,
    fontWeight: 'bold',
  },
  brandTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.3,
  },
  avatarSmall: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: colors.text,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarSmallText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
  pageTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    flexWrap: 'wrap',
  },
  pageTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.4,
  },
  subtitle: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 18,
  },
  loadingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 8,
    backgroundColor: colors.purpleSoft,
  },
  loadingText: {
    color: colors.primary,
    fontWeight: '700',
    fontSize: 12,
  },
  warningBar: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#FDE68A',
  },
  warningTitle: {
    color: '#92400E',
    fontWeight: '600',
    fontSize: 12,
  },
  warningText: {
    color: '#B45309',
    fontSize: 13,
    marginTop: 2,
    lineHeight: 18,
  },
  monthSwitch: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 12,
    paddingHorizontal: 4,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  monthButton: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  monthButtonDisabled: {
    opacity: 0.4,
  },
  monthLabel: {
    color: colors.text,
    fontWeight: '600',
    fontSize: 14,
    paddingHorizontal: 4,
  },
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statCard: {
    flex: 1,
    minWidth: 126,
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 6,
    flexBasis: 138,
  },
  statCardFeatured: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  statIcon: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  statLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
  },
  statValueFeatured: {
    color: '#FFFFFF',
  },
  statLabelFeatured: {
    color: 'rgba(255,255,255,0.85)',
  },
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 14,
    shadowColor: '#102340',
    shadowOpacity: 0.05,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
  },
  cardTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  inputWrap: {
    gap: 7,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  input: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#C6D3E4',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: colors.text,
    minHeight: 48,
    width: '100%',
  },
  primaryButton: {
    backgroundColor: colors.primary,
    borderRadius: 11,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 16,
  },
  secondaryButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
    borderRadius: 11,
    paddingVertical: 12,
    gap: 8,
    minHeight: 46,
    borderWidth: 1,
    borderColor: '#C6D3E4',
  },
  secondaryButtonText: {
    color: colors.primary,
    fontWeight: '600',
    fontSize: 14,
  },
  infoRow: {
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  infoLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    marginTop: 2,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 7,
    gap: 12,
  },
  rowLeft: {
    color: colors.muted,
    fontSize: 13,
    fontWeight: '700',
    flexShrink: 1,
  },
  rowRight: {
    color: colors.text,
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'right',
  },
  dangerText: {
    color: colors.rose,
  },
  listItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  listTitle: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  listSubtitle: {
    fontSize: 13,
    color: colors.muted,
    marginTop: 4,
    lineHeight: 18,
  },
  listMetaWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  empty: {
    textAlign: 'center',
    color: colors.muted,
    fontSize: 13,
    paddingVertical: 16,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 20,
    backgroundColor: '#F1F5F9',
  },
  pillPurple: {
    backgroundColor: '#EAF2FF',
  },
  pillGreen: {
    backgroundColor: '#DCFCE7',
  },
  pillAmber: {
    backgroundColor: '#FEF3C7',
  },
  pillRose: {
    backgroundColor: '#FFE4E6',
  },
  pillText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.slate,
  },
  pillPurpleText: {
    color: '#1749B6',
  },
  pillGreenText: {
    color: '#15803D',
  },
  pillAmberText: {
    color: '#B45309',
  },
  pillRoseText: {
    color: '#BE123C',
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 3,
    gap: 4,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segmentButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 8,
    minHeight: 42,
    justifyContent: 'center',
  },
  segmentButtonActive: {
    backgroundColor: colors.primary,
  },
  segmentText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
    textAlign: 'center',
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  leaveBalanceCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 14,
  },
  leaveIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  leaveDays: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.primary,
    marginTop: 4,
  },
  progressTrack: {
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.purpleSoft,
    marginTop: 8,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  formColumn: {
    flexGrow: 1,
    flexBasis: 136,
  },
  twoCols: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  profileCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  avatarLarge: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  avatarText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 26,
  },
  profileName: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  profileRole: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.muted,
    textAlign: 'center',
  },
  menuCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  profileMenuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  profileMenuIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileMenuIconDanger: {
    backgroundColor: '#FFE4E6',
  },
  profileMenuText: {
    flex: 1,
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  bottomNav: {
    flexDirection: 'row',
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: 6,
    paddingBottom: 6,
    paddingHorizontal: 4,
    shadowColor: '#000',
    shadowOpacity: 0.03,
    shadowRadius: 10,
    elevation: 3,
    justifyContent: 'center',
  },
  tabButton: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    gap: 4,
    minHeight: 54,
    maxWidth: 152,
    justifyContent: 'center',
    borderRadius: 12,
  },
  tabButtonActive: {
    backgroundColor: colors.purpleSoft,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
    textAlign: 'center',
  },
  tabLabelActive: {
    color: colors.primary,
    fontWeight: '700',
  },
  tabBadge: {
    position: 'absolute',
    top: -5,
    right: -13,
    backgroundColor: colors.rose,
    borderRadius: 8,
    minWidth: 17,
    height: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  tabBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'center',
    padding: 20,
  },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 20,
    gap: 14,
    width: '100%',
    maxWidth: 540,
    alignSelf: 'center',
  },
  detailRows: {
    gap: 6,
  },

  // 1. STYLES CHO TAB TRANG CHỦ (Khớp Hình 3.15)
  homeUserHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'transparent',
    borderRadius: 16,
    padding: 0,
    borderWidth: 0,
    borderColor: colors.border,
    gap: 10,
  },
  homeUserAvatar: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 0,
    borderColor: colors.purpleSoft,
  },
  homeUserAvatarText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 17,
  },
  homeUserInfo: {
    flex: 1,
    gap: 3,
  },
  homeUserName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  homeCodeBadge: {
    backgroundColor: colors.purpleSoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  homeCodeBadgeText: {
    color: colors.primaryDark,
    fontSize: 11,
    fontWeight: '700',
  },
  homeUserRole: {
    fontSize: 13,
    color: colors.muted,
    fontWeight: '500',
  },
  homeNotificationBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
    borderWidth: 1,
    borderColor: colors.border,
  },
  homeNotificationBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    backgroundColor: colors.rose,
    borderRadius: 9,
    minWidth: 17,
    height: 17,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: colors.card,
  },
  homeNotificationBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '700',
  },
  idCard: {
    backgroundColor: '#102B50',
    borderRadius: 18,
    padding: 14,
    gap: 14,
    shadowColor: '#102B50',
    shadowOpacity: 0.14,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 5 },
    elevation: 4,
    borderWidth: 1,
    borderColor: '#193E6A',
  },
  idCardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.12)',
    paddingBottom: 11,
    flexWrap: 'wrap',
    gap: 6,
  },
  idCardChipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  idCardTag: {
    color: '#B7D6FF',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.25,
  },
  idCardCompany: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  idCardBody: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  idCardAvatarWrap: {
    width: 54,
    height: 70,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.1)',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.3)',
  },
  idCardAvatarImg: {
    width: '100%',
    height: '100%',
  },
  idCardAvatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#214C83',
  },
  idCardAvatarFallbackText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 22,
  },
  idCardInfoWrap: {
    flex: 1,
    gap: 6,
  },
  idCardField: {
    gap: 1,
  },
  idCardFieldLabel: {
    color: '#C3D6EE',
    fontSize: 11,
    fontWeight: '500',
  },
  idCardName: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0,
  },
  idCardRow: {
    flexDirection: 'row',
    gap: 6,
  },
  idCardValueCode: {
    color: '#B7D6FF',
    fontSize: 12,
    fontWeight: '700',
  },
  idCardValue: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  idCardQrCol: {
    alignItems: 'center',
    gap: 4,
  },
  idCardQrBox: {
    backgroundColor: '#FFFFFF',
    padding: 5,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.5)',
  },
  idCardQrCaption: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 10,
    fontWeight: '600',
    letterSpacing: 0.3,
    maxWidth: 60,
    textAlign: 'center',
    lineHeight: 12,
  },
  idCardFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.12)',
    paddingTop: 10,
    flexWrap: 'wrap',
    gap: 6,
  },
  idCardStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  idCardStatusDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#34D399',
  },
  idCardStatusText: {
    color: '#78F1BE',
    fontSize: 11,
    fontWeight: '600',
  },
  idCardSecurityCode: {
    color: '#C3D6EE',
    fontSize: 10,
    fontWeight: '700',
    fontFamily: 'monospace',
  },
  shiftCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 10,
    shadowColor: '#102340',
    shadowOpacity: 0.05,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  shiftInfoLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 2,
  },
  shiftInfoBullet: {
    color: colors.primary,
    fontSize: 16,
    fontWeight: '700',
  },
  shiftInfoLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  shiftInfoValue: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  attendanceStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    padding: 12,
    borderWidth: 1,
  },
  attendanceStatusSuccess: {
    backgroundColor: '#ECFDF5',
    borderColor: '#A7F3D0',
  },
  attendanceStatusPending: {
    backgroundColor: '#FFFBEB',
    borderColor: '#FDE68A',
  },
  attendanceStatusText: {
    fontSize: 13,
    fontWeight: '600',
    letterSpacing: 0,
    lineHeight: 19,
  },
  attendanceCheckOutSub: {
    fontSize: 11,
    color: colors.slate,
    fontWeight: '700',
    marginTop: 2,
  },
  quickAccessWrap: {
    gap: 8,
  },
  quickAccessTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.slate,
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  quickAccessGrid: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  quickAccessItem: {
    flex: 1,
    minHeight: 92,
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 6,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#102340',
    shadowOpacity: 0.05,
    shadowRadius: 7,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
    minWidth: 66,
    flexBasis: '22%',
  },
  quickAccessItemAi: {
    borderColor: '#C5D9FB',
    backgroundColor: '#EFF5FF',
  },
  quickAccessIconBg: {
    width: 36,
    height: 36,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  quickAccessItemLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
    lineHeight: 16,
  },

  // 2. STYLES CHO TAB CHẤM CÔNG (Hình 3.16)
  attendanceReportBanner: {
    backgroundColor: colors.card,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 8,
  },
  attendanceReportTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: 0.3,
  },
  attendanceReportStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexWrap: 'wrap',
  },
  attendanceReportStatText: {
    fontSize: 13,
    color: colors.muted,
    fontWeight: '700',
  },
  attendanceReportStatDivider: {
    color: colors.border,
    fontSize: 14,
  },
  attendanceDetailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 8,
  },
  attendanceRowDayText: {
    fontSize: 13,
    color: colors.text,
    fontWeight: '600',
  },
  attendanceRowTimeText: {
    color: colors.primary,
    fontWeight: '700',
  },
  disputeActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF1F3',
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    gap: 4,
    minHeight: 40,
    borderWidth: 1,
    borderColor: '#FECBD3',
  },
  disputeActionBtnText: {
    color: colors.rose,
    fontSize: 12,
    fontWeight: '700',
  },
  onTimeBadge: {
    backgroundColor: '#DCFCE7',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  onTimeBadgeText: {
    color: '#15803D',
    fontSize: 11,
    fontWeight: '700',
  },

  // 3. STYLES CHO MÀN HÌNH TRA CỨU BẢNG LƯƠNG (Hình 3.17)
  salaryBackButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
  },
  salaryBackButtonText: {
    color: colors.primary,
    fontSize: 13,
    fontWeight: '600',
  },
  payslipContainer: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#C7D2FE',
    gap: 16,
    shadowColor: '#4338CA',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    elevation: 4,
  },
  payslipHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: 12,
    gap: 10,
  },
  payslipMainTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: 0.2,
  },
  payslipEmployeeInfo: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '700',
    marginTop: 4,
  },
  payslipSection: {
    gap: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: 12,
  },
  payslipSectionHeader: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  payslipLine: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 2,
  },
  payslipLineLabel: {
    flex: 1,
    marginRight: 8,
    fontSize: 12.5,
    color: colors.muted,
    fontWeight: '700',
  },
  payslipLineValue: {
    fontSize: 12.5,
    color: colors.text,
    fontWeight: '600',
  },
  payslipSubtotalLine: {
    marginTop: 4,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  payslipSubtotalLabel: {
    flex: 1,
    marginRight: 8,
    fontSize: 12,
    fontWeight: '700',
    color: colors.text,
  },
  payslipSubtotalValue: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  payslipNetBox: {
    backgroundColor: '#EEF2FF',
    borderRadius: 14,
    padding: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#C7D2FE',
    gap: 4,
  },
  payslipNetLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#214C83',
    letterSpacing: 0.5,
  },
  payslipNetValue: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.primary,
  },
  // 4. STYLES CHO TAB YÊU CẦU & KHIẾU NẠI
  subTabWrap: {
    flexDirection: 'row',
    backgroundColor: colors.surface,
    borderRadius: 12,
    padding: 3,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 4,
  },
  subTabButton: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 10,
    minHeight: 42,
    justifyContent: 'center',
  },
  subTabButtonActive: {
    backgroundColor: colors.primary,
  },
  subTabText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
    textAlign: 'center',
  },
  subTabTextActive: {
    color: '#FFFFFF',
  },
  grievanceHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  grievanceCreateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 4,
  },
  grievanceCreateBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },

  // 5. STYLES CHO TAB TIN NHẮN
  newChatBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    gap: 4,
    minHeight: 44,
  },
  newChatBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  conversationItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  conversationAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  conversationAvatarGroup: {
    backgroundColor: '#7C3AED',
  },
  conversationTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  conversationTime: {
    fontSize: 11,
    color: colors.muted,
  },
  conversationLastMsg: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 2,
  },
  conversationBadge: {
    backgroundColor: colors.rose,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  conversationBadgeText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '700',
  },
});
