import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const STORAGE_KEYS = {
  accessToken: 'employee_access_token',
  refreshToken: 'employee_refresh_token',
  user: 'employee_user',
  adminUrl: 'employee_admin_url',
};

function getExpoHost() {
  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.manifest2?.extra?.expoClient?.hostUri ||
    Constants.manifest?.debuggerHost ||
    Constants.manifest?.hostUri;

  return hostUri ? hostUri.split(':')[0] : null;
}

function readPublicEnv(key) {
  const value = typeof process !== 'undefined' ? process.env?.[key] : '';
  return typeof value === 'string' ? value.trim() : '';
}

export function isProduction() {
  return typeof __DEV__ !== 'undefined' ? !__DEV__ : process.env.NODE_ENV === 'production';
}

export function getDefaultAdminUrl() {
  const configuredUrl = readPublicEnv('EXPO_PUBLIC_ADMIN_URL');
  if (configuredUrl) {
    return normalizeAdminUrl(configuredUrl);
  }

  // Trên môi trường production, chỉ sử dụng HTTPS và biến môi trường cấu hình, không fallback HTTP cục bộ
  if (isProduction()) {
    const prodHost = readPublicEnv('EXPO_PUBLIC_API_HOST');
    if (prodHost) {
      return normalizeAdminUrl(`https://${prodHost}/api/v1`);
    }
    return '';
  }

  const expoHost = getExpoHost();
  if (expoHost && expoHost !== 'localhost' && expoHost !== '127.0.0.1') {
    return `http://${expoHost}:5000/api/v1`;
  }

  const envHost = readPublicEnv('EXPO_PUBLIC_API_HOST');
  if (envHost && envHost !== 'localhost' && envHost !== '127.0.0.1') {
    return `http://${envHost}:5000/api/v1`;
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:5000/api/v1';
  }

  return 'http://localhost:5000/api/v1';
}

function hasConfiguredAdminUrl() {
  const url = readPublicEnv('EXPO_PUBLIC_ADMIN_URL');
  return Boolean(url && !url.includes('localhost') && !url.includes('127.0.0.1'));
}

export function normalizeAdminUrl(value) {
  const trimmed = String(value || '').trim().replace(/\/+$/, '');
  if (!trimmed) return getDefaultAdminUrl();
  const result = trimmed.includes('/api/v1') ? trimmed : `${trimmed}/api/v1`;
  if (isProduction() && !result.toLowerCase().startsWith('https://')) {
    throw new Error('Chỉ chấp nhận giao thức bảo mật HTTPS (https://) trên môi trường phát hành Production.');
  }
  return result;
}

export function getCandidateAdminUrls() {
  const defaultUrl = getDefaultAdminUrl();
  const list = [];
  if (defaultUrl) {
    list.push({ label: `Cấu hình chính (${defaultUrl})`, url: defaultUrl });
  }

  // Bỏ toàn bộ danh sách URL HTTP nội bộ / dev / emulator khi ở chế độ phát hành (Production)
  if (isProduction()) {
    return list.filter(item => item.url.startsWith('https://'));
  }

  const expoHost = getExpoHost();
  if (expoHost && expoHost !== 'localhost' && expoHost !== '127.0.0.1' && !list.some((x) => x.url.includes(expoHost))) {
    list.push({ label: `Direct :5000 (${expoHost})`, url: `http://${expoHost}:5000/api/v1` });
    list.push({ label: `Nginx Port 80 (${expoHost})`, url: `http://${expoHost}/api/v1` });
  }
  if (Platform.OS === 'android') {
    list.push({ label: 'Emulator :5000 (10.0.2.2)', url: 'http://10.0.2.2:5000/api/v1' });
    list.push({ label: 'Emulator Nginx (10.0.2.2)', url: 'http://10.0.2.2/api/v1' });
  }
  list.push({ label: 'Localhost:5000', url: 'http://localhost:5000/api/v1' });
  return list;
}

export async function testAdminUrl(url) {
  const target = normalizeAdminUrl(url);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${target}/ping`, { signal: controller.signal });
    clearTimeout(timer);
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err.message || 'Khong the ket noi' };
  }
}

async function readJson(response) {
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function secureGetItem(key) {
  try {
    if (await SecureStore.isAvailableAsync()) {
      const value = await SecureStore.getItemAsync(key);
      if (value) return value;
    }
  } catch {
    // Fall through to AsyncStorage for unsupported runtimes such as web preview.
  }

  return AsyncStorage.getItem(key);
}

async function secureSetItem(key, value) {
  try {
    if (await SecureStore.isAvailableAsync()) {
      await SecureStore.setItemAsync(key, value);
      await AsyncStorage.removeItem(key);
      return;
    }
  } catch {
    // Fall through to AsyncStorage for unsupported runtimes such as web preview.
  }

  await AsyncStorage.setItem(key, value);
}

async function secureRemoveItem(key) {
  try {
    if (await SecureStore.isAvailableAsync()) {
      await SecureStore.deleteItemAsync(key);
    }
  } catch {
    // Ignore and still clear the fallback store.
  }

  await AsyncStorage.removeItem(key);
}

async function fetchWithTimeout(url, init, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    return res;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Quá thời gian kết nối (${timeoutMs / 1000}s) tới ${url}. Vui lòng kiểm tra lại URL API hoặc kết nối Tailscale.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function loadStoredSession() {
  const [accessToken, refreshToken, userRaw, adminUrl] = await Promise.all([
    secureGetItem(STORAGE_KEYS.accessToken),
    secureGetItem(STORAGE_KEYS.refreshToken),
    AsyncStorage.getItem(STORAGE_KEYS.user),
    AsyncStorage.getItem(STORAGE_KEYS.adminUrl),
  ]);

  const defaultUrl = getDefaultAdminUrl();
  const effectiveUrl = hasConfiguredAdminUrl()
    ? defaultUrl
    : (adminUrl ? normalizeAdminUrl(adminUrl) : defaultUrl);

  return {
    accessToken,
    refreshToken,
    user: userRaw ? JSON.parse(userRaw) : null,
    adminUrl: effectiveUrl,
  };
}

export async function saveAdminUrl(adminUrl) {
  const normalized = normalizeAdminUrl(adminUrl);
  if (isProduction() && !normalized.toLowerCase().startsWith('https://')) {
    throw new Error('Chỉ chấp nhận URL an toàn HTTPS trên môi trường Production.');
  }
  await AsyncStorage.setItem(STORAGE_KEYS.adminUrl, normalized);
}

async function saveSession(payload) {
  const data = payload?.data || payload || {};
  const user = data.user || null;
  const accessToken = data.access_token || data.token || null;
  const refreshToken = data.refresh_token || null;

  if (accessToken) await secureSetItem(STORAGE_KEYS.accessToken, accessToken);
  if (refreshToken) await secureSetItem(STORAGE_KEYS.refreshToken, refreshToken);
  if (user) await AsyncStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));

  return { user, accessToken, refreshToken };
}

export async function clearSession() {
  await Promise.all([
    secureRemoveItem(STORAGE_KEYS.accessToken),
    secureRemoveItem(STORAGE_KEYS.refreshToken),
    AsyncStorage.removeItem(STORAGE_KEYS.user),
  ]);
}

export function createAdminClient(getState, setState) {
  async function expireLocalSession() {
    await clearSession();
    setState((prev) => ({
      ...prev,
      accessToken: null,
      refreshToken: null,
      user: null,
      adminUrl: normalizeAdminUrl(prev.adminUrl || getDefaultAdminUrl()),
    }));
  }

  async function request(path, options = {}, retry = true) {
    const state = getState();
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    };

    if (state.accessToken) {
      headers.Authorization = `Bearer ${state.accessToken}`;
    }

    const init = {
      ...options,
      headers,
    };

    if (init.body && typeof init.body !== 'string') {
      init.body = JSON.stringify(init.body);
    }

    let response;
    try {
      response = await fetchWithTimeout(`${state.adminUrl}${path}`, init, 8000);
    } catch (networkError) {
      // Auto-fallback: If port 5000 fails, try port 80 (Nginx), or vice versa
      const currentUrl = state.adminUrl;
      let alternateUrl = null;
      if (currentUrl.includes(':5000')) {
        alternateUrl = currentUrl.replace(':5000', '');
      } else {
        alternateUrl = currentUrl.replace(/^(https?:\/\/[^/:]+)/, '$1:5000');
      }

      if (alternateUrl && alternateUrl !== currentUrl) {
        try {
          response = await fetchWithTimeout(`${alternateUrl}${path}`, init, 8000);
          await saveAdminUrl(alternateUrl);
          setState((prev) => ({ ...prev, adminUrl: alternateUrl }));
        } catch {
          throw networkError;
        }
      } else {
        throw networkError;
      }
    }

    if (response.status === 401 && retry && state.refreshToken && path !== '/auth/login') {
      const refreshed = await refreshToken();
      if (refreshed) {
        return request(path, options, false);
      }

      await expireLocalSession();
      const error = new Error('Phien dang nhap da het han. Vui long dang nhap lai.');
      error.status = 401;
      error.path = path;
      throw error;
    }

    const data = await readJson(response);
    if (!response.ok) {
      const message = data?.message || response.statusText || 'Request failed';
      if (/jwt expired|token.*expired|expired.*token|invalid token|revoked/i.test(message)) {
        await expireLocalSession();
        const error = new Error('Phien dang nhap da het han. Vui long dang nhap lai.');
        error.status = 401;
        error.path = path;
        error.response = data;
        throw error;
      }

      const error = new Error(`${message} (${response.status} ${path})`);
      error.status = response.status;
      error.path = path;
      error.response = data;
      throw error;
    }

    return data;
  }

  async function refreshToken() {
    const state = getState();
    try {
      const response = await fetchWithTimeout(`${state.adminUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: state.refreshToken }),
      }, 8000);

      if (!response.ok) return false;
      const data = await readJson(response);
      const session = await saveSession(data);
      setState((prev) => ({ ...prev, ...session }));
      return true;
    } catch {
      return false;
    }
  }

  return {
    login: async (username, password) => {
      const data = await request('/auth/login', {
        method: 'POST',
        body: { username, password },
      }, false);
      const session = await saveSession(data);
      setState((prev) => ({ ...prev, ...session }));
      return session;
    },
    logout: async () => {
      try {
        await request('/auth/logout', { method: 'POST', body: {} }, false);
      } catch {
        // Local logout still succeeds if the server is unreachable.
      }
      await clearSession();
      setState((prev) => ({ ...prev, accessToken: null, refreshToken: null, user: null }));
    },
    clearLocalSession: expireLocalSession,
    getState: () => getState(),
    getAdminUrl: () => getState().adminUrl,
    getAccessToken: () => getState().accessToken,
    getMe: () => request('/auth/me'),
    getEmployee: (id) => request(`/employees/${id}`),
    getAttendance: (params) => request(`/attendance/history?${new URLSearchParams(params).toString()}`),
    getPayroll: (params) => request(`/payroll?${new URLSearchParams(params).toString()}`),
    getContracts: (params) => request(`/contracts?${new URLSearchParams(params).toString()}`),
    getAssets: (params) => request(`/assets?${new URLSearchParams(params).toString()}`),
    getShiftAssignments: (params) => request(`/shift-assignments?${new URLSearchParams(params).toString()}`),
    getLeaveRequests: (params) => request(`/leave-requests?${new URLSearchParams(params).toString()}`),
    getOvertimeRequests: (params) => request(`/overtime?${new URLSearchParams(params).toString()}`),
    createLeaveRequest: (payload) => request('/leave-requests/mine', { method: 'POST', body: payload }),
    updateLeaveRequest: (id, payload) => request(`/leave-requests/${id}/mine`, { method: 'PATCH', body: payload }),
    cancelLeaveRequest: (id) => request(`/leave-requests/${id}/cancel`, { method: 'POST', body: {} }),
    createOvertimeRequest: (payload) => request('/overtime/mine', { method: 'POST', body: payload }),
    updateOwnProfile: (payload) => request('/employees/me/profile', { method: 'PATCH', body: payload }),
    getAttendanceDisputes: (params = {}) => request(`/attendance-disputes?${new URLSearchParams(params).toString()}`),
    createAttendanceDispute: (payload) => request('/attendance-disputes', { method: 'POST', body: payload }),
    cancelAttendanceDispute: (id) => request(`/attendance-disputes/${id}/cancel`, { method: 'POST', body: {} }),
    getGrievances: (params = {}) => request(`/grievances?${new URLSearchParams(params).toString()}`),
    getGrievance: (id) => request(`/grievances/${id}`),
    createGrievance: (payload) => request('/grievances', { method: 'POST', body: payload }),
    addGrievanceComment: (id, payload) => request(`/grievances/${id}/comments`, { method: 'POST', body: payload }),
    getConversations: () => request('/conversations'),
    getConversation: (id) => request(`/conversations/${id}`),
    syncOrgChatGroups: () => request('/conversations/sync-org-groups', { method: 'POST' }),
    createDirectConversation: (recipientEmployeeId) => request('/conversations/direct', { method: 'POST', body: { recipient_employee_id: recipientEmployeeId } }),
    createGroupConversation: (payload) => request('/conversations/group', { method: 'POST', body: payload }),
    getMessages: (conversationId, params = {}) => request(`/conversations/${conversationId}/messages?${new URLSearchParams(params).toString()}`),
    searchMessages: (conversationId, params = {}) => request(`/conversations/${conversationId}/messages/search?${new URLSearchParams(params).toString()}`),
    sendMessage: (conversationId, payload) => request(`/conversations/${conversationId}/messages`, { method: 'POST', body: payload }),
    markConversationAsRead: (conversationId) => request(`/conversations/${conversationId}/read`, { method: 'POST', body: {} }),
    markMessagesAsDelivered: (conversationId, messageIds) => request(`/conversations/${conversationId}/delivered`, { method: 'POST', body: { message_ids: messageIds } }),
    addGroupMembers: (conversationId, memberEmployeeIds) => request(`/conversations/${conversationId}/members`, { method: 'POST', body: { member_employee_ids: memberEmployeeIds } }),
    removeGroupMember: (conversationId, memberId) => request(`/conversations/${conversationId}/members/${memberId}`, { method: 'DELETE' }),
    updateGroupInfo: (conversationId, payload) => request(`/conversations/${conversationId}`, { method: 'PATCH', body: payload }),
    toggleReaction: (conversationId, messageId, emoji) => request(`/conversations/${conversationId}/messages/${messageId}/reactions`, { method: 'POST', body: { emoji } }),
    getColleagues: () => request('/conversations/colleagues'),
    askChatbot: (question, history = []) => request('/chatbot/ask', { method: 'POST', body: { question, history } }),
    confirmChatbotAction: (token) => request('/chatbot/action/confirm', { method: 'POST', body: { confirmation_token: token } }),
  };
}
