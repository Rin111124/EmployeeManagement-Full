import Constants from 'expo-constants';

const isDev = typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
const debugLog = (...args) => {
  if (isDev) console.log(...args);
};

/**
 * Lấy IP host từ Expo Manifest hoặc window.location
 */
export const getExpoHost = () => {
  if (typeof window !== 'undefined' && window.location?.hostname) {
    const webHost = window.location.hostname;
    if (webHost && webHost !== 'localhost' && webHost !== '127.0.0.1') {
      return webHost;
    }
  }

  const hostUri =
    Constants.expoConfig?.hostUri ||
    Constants.manifest2?.extra?.expoClient?.hostUri ||
    Constants.manifest?.debuggerHost ||
    Constants.manifest?.hostUri;

  return hostUri ? hostUri.split(':')[0] : null;
};

/**
 * Kiểm tra xem 1 host IP có backend admin server (port 5000) đang phản hồi không
 */
export const probeHost = async (target, timeoutMs = 1200) => {
  if (!target || typeof target !== 'string') return false;
  let healthUrl;
  try {
    const value = target.trim();
    const hasProtocol = /^https?:\/\//i.test(value);
    const hasPort = /^https?:\/\/[^/]+:\d+/i.test(value);
    const parsed = new URL(hasProtocol ? value : `http://${value}${hasPort || value.includes(':') ? '' : ':5000'}`);
    healthUrl = `${parsed.origin}/health`;
  } catch (_err) {
    return false;
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(healthUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const health = await res.json();
        if (health?.success !== true) return false;
        debugLog(`[DISCOVERY] Probe SUCCESS on ${healthUrl}`);
        return true;
      }
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (_err) {
    // Host không phản hồi hoặc timeout
  }
  return false;
};

const getDiscoveredConfig = (host, port) => {
  const origin = port === 80 ? `http://${host}`
    : port === 443 ? `https://${host}`
      : `http://${host}:${port}`;
  const isDirectBackend = port === 5000;
  return {
    success: true,
    host,
    adminUrl: origin,
    aiServiceUrl: isDirectBackend ? `http://${host}:8000` : origin,
    attendanceUrl: isDirectBackend ? `http://${host}:5001/api` : `${origin}/attendance/api`,
  };
};

const probeServerOnHost = async (host, timeoutMs = 1000) => {
  if (!host) return null;
  // Ưu tiên kiểm tra trực tiếp port 5000 (Backend API), sau đó port 80 (Reverse Proxy Nginx)
  const ports = [5000, 80];
  for (const port of ports) {
    const origin = port === 80 ? `http://${host}` : `http://${host}:${port}`;
    try {
      const isLive = await probeHost(origin, timeoutMs);
      if (isLive) {
        return getDiscoveredConfig(host, port);
      }
    } catch (_err) {
      // Bỏ qua lỗi kết nối
    }
  }
  return null;
};

/**
 * Chỉ kiểm tra máy chủ đã cấu hình và máy chạy Expo Go
 */
export const discoverServerHost = async (onProgress) => {
  debugLog('[DISCOVERY] Starting server auto-discovery...');
  if (onProgress) onProgress('Đang kiểm tra kết nối cục bộ...');

  const testedSet = new Set();
  const candidatesPriority = [];

  // 1. Host từ biến môi trường cấu hình sẵn
  const envHost = process.env.EXPO_PUBLIC_API_HOST?.trim();
  if (envHost && !testedSet.has(envHost)) {
    candidatesPriority.push(envHost);
    testedSet.add(envHost);
  }

  const envAdminUrl = process.env.EXPO_PUBLIC_ADMIN_URL?.trim();
  if (envAdminUrl) {
    try {
      const parsed = new URL(/^https?:\/\//i.test(envAdminUrl) ? envAdminUrl : `http://${envAdminUrl}`);
      if (parsed.hostname && !testedSet.has(parsed.hostname)) {
        candidatesPriority.push(parsed.hostname);
        testedSet.add(parsed.hostname);
      }
    } catch (_e) {}
  }

  // 2. Host từ Expo Bundler / Developer machine
  const expoHost = getExpoHost();
  if (expoHost && !testedSet.has(expoHost)) {
    candidatesPriority.push(expoHost);
    testedSet.add(expoHost);
  }

  // Kiểm tra các candidate ưu tiên trước (timeout 1000ms mỗi host)
  for (const host of candidatesPriority) {
    if (onProgress) onProgress(`Kiểm tra ${host}...`);
    const found = await probeServerOnHost(host, 1000);
    if (found) return found;
  }

  debugLog('[DISCOVERY] No server found on local network.');
  return {
    success: false,
    message: 'Không tìm thấy máy chủ đang mở ở cổng 5000 trong mạng nội bộ. Hãy kiểm tra máy tính và điện thoại cùng kết nối 1 mạng Wi-Fi và backend đang chạy.',
  };
};
