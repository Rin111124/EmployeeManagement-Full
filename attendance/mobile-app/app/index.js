import React, { useState, useEffect, useRef, useCallback } from 'react';
import { StyleSheet, View, ScrollView, StatusBar, Text, TouchableOpacity, ActivityIndicator, useWindowDimensions, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { Camera as CameraIcon, Settings as SettingsIcon } from 'lucide-react-native';
import { attendanceApi, deviceApi, getDefaultApiConfig, updateApiConfig, probeHost, discoverServerHost } from '../src/services/api';
import { initSocket, disconnectSocket, getSocket, reconnectSocketWithToken } from '../src/services/socket';
import { capturePhotoFeatures, deletePhoto } from '../src/services/capturePhotoFeatures';
import { randomUUID } from 'expo-crypto';
import { offlineQueue } from '../src/services/offlineQueue';
import { requireScanReceipt } from '../src/services/queueStorage.mjs';

// Import các thành phần
import Header from '../src/components/ui/Header';
import Footer from '../src/components/ui/Footer';
import IdleState from '../src/components/terminal/IdleState';
import ScanningState from '../src/components/terminal/ScanningState';
import SuccessState from '../src/components/terminal/SuccessState';
import FailureState from '../src/components/terminal/FailureState';
import SettingsModal from '../src/components/terminal/SettingsModal';
import RegistrationState from '../src/components/terminal/RegistrationState';
import EmployeeRegistrationModal from '../src/components/terminal/EmployeeRegistrationModal';

const TerminalState = {
  IDLE: 'IDLE',
  SCANNING: 'SCANNING',
  SUCCESS: 'SUCCESS',
  FAILURE: 'FAILURE',
  REGISTRATION: 'REGISTRATION',
  WAITING_FOR_APPROVAL: 'WAITING_FOR_APPROVAL'
};

const SYSTEM_INFO = {
  id: 'CAM-042',
  ip: getDefaultApiConfig().adminUrl.replace(/^https?:\/\//, '').split(':')[0],
  port: '8080',
  status: 'OPERATIONAL',
  gate: '1'
};

const DEFAULT_CONFIG = {
  ...getDefaultApiConfig(),
  terminalId: 'CAM-042',
};

const CONFIG_STORAGE_KEY = 'terminal_runtime_config_v1';
const isDev = typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
const debugLog = (...args) => {
  if (isDev) console.log(...args);
};

const getPersistableConfig = (value) => {
  const { aiApiKey: _aiApiKey, ...safeConfig } = value || {};
  return safeConfig;
};

const mapErrorCode = (message = '') => {
  const normalized = String(message).toLowerCase();
  if (normalized.includes('ai service')) return '0x31';
  if (normalized.includes('attendance service')) return '0x32';
  if (normalized.includes('network error') || normalized.includes('khong the ket noi')) return '0x30';
  return '0x03';
};

export default function Index() {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const compactLayout = height < 620 || width > height;
  const cameraRef = useRef(null);
  const [permission, requestPermission] = useCameraPermissions();
  const [state, setState] = useState(TerminalState.IDLE);
  const [error, setError] = useState(null);
  const [scanPrompt, setScanPrompt] = useState('');
  const [cameraError, setCameraError] = useState(null);
  const [cameraReady, setCameraReady] = useState(false);
  const [permissionError, setPermissionError] = useState(null);
  const [queueStatus, setQueueStatus] = useState(null);
  const [recognizedEmployee, setRecognizedEmployee] = useState(null);
  const [isSettingsVisible, setIsSettingsVisible] = useState(false);
  const [isRegModalVisible, setIsRegModalVisible] = useState(false);
  const [registrationConfig, setRegistrationConfig] = useState(null);
  const [selectedEmployee, setSelectedEmployee] = useState(null);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [cameraFacing, setCameraFacing] = useState(config.cameraFacing || 'front');

  const toggleCameraFacing = useCallback(() => {
    setCameraFacing(prev => (prev === 'front' ? 'back' : 'front'));
    setCameraReady(false);
    setCameraError(null);
  }, []);

  const currentHost = config.adminUrl.replace(/^https?:\/\//, '').split(':')[0];
  const [systemInfo, setSystemInfo] = useState({ ...SYSTEM_INFO, ip: currentHost });
  const displaySystemInfo = { ...systemInfo, ip: currentHost };
  const [connectionStatus, setConnectionStatus] = useState('connecting'); // 'connected' | 'connecting' | 'disconnected'
  const [isDeviceAuthorized, setIsDeviceAuthorized] = useState(false);
  const [isLiveStreamRequested, setIsLiveStreamRequested] = useState(false);
  const isDiscoveringRef = useRef(false); // guard against concurrent discovery runs

  const checkDeviceAuth = useCallback(async () => {
    try {
      const token = await deviceApi.getToken();
      const authorized = Boolean(token);
      setIsDeviceAuthorized(authorized);
      if (authorized) {
        const sock = getSocket();
        if (!sock || !sock.connected) {
          reconnectSocketWithToken(config.adminUrl).catch(() => {});
        }
      }
      return authorized;
    } catch (_e) {
      setIsDeviceAuthorized(false);
      return false;
    }
  }, [config.adminUrl]);

  useEffect(() => {
    if (!permission?.granted || cameraReady || cameraError) return undefined;
    const timeoutId = setTimeout(() => {
      // Do not kill the camera immediately; provide an actionable error with camera switch options
      setCameraError('Camera preview mất nhiều thời gian để khởi động. Bạn có thể thử đổi camera trước/sau hoặc kiểm tra quyền.');
    }, 18000);
    return () => clearTimeout(timeoutId);
  }, [permission?.granted, cameraReady, cameraError]);

  // Shared auto-discovery helper — defined early so boot & heartbeat effects can both use it
  const runAutoDiscovery = useCallback(async (currentConfig, onDiscovered) => {
    if (isDiscoveringRef.current) return; // prevent concurrent scans
    isDiscoveringRef.current = true;
    setConnectionStatus('connecting');
    debugLog('[AUTO-DISCOVERY] Current host is offline, checking Expo host...');
    try {
      const discovered = await discoverServerHost();
      if (discovered.success && discovered.host) {
        const next = {
          ...currentConfig,
          adminUrl: discovered.adminUrl,
          aiServiceUrl: discovered.aiServiceUrl,
          attendanceUrl: discovered.attendanceUrl,
        };
        debugLog('[AUTO-DISCOVERY] Auto-connected to discovered server:', discovered.host);
        if (onDiscovered) onDiscovered(next);
        setConnectionStatus('connected');
      } else {
        setConnectionStatus('disconnected');
      }
    } catch (discoveryError) {
      debugLog('[AUTO-DISCOVERY] Discovery failed:', discoveryError?.message || discoveryError);
      setConnectionStatus('disconnected');
    } finally {
      isDiscoveringRef.current = false;
    }
  }, []);

  useEffect(() => {
    let isMounted = true;
    const loadSavedConfig = async () => {
      let activeConfig = { ...DEFAULT_CONFIG };
      try {
        const raw = await AsyncStorage.getItem(CONFIG_STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            activeConfig = {
              ...DEFAULT_CONFIG,
              ...parsed,
              aiApiKey: '',
            };
          }
        }
      } catch (_e) {
        // Ignore invalid config and keep defaults.
      }

      if (!isMounted) return;
      setConfig(activeConfig); // apply config first so API URLs update immediately

      // Probe the configured host; fall back to network discovery if unreachable
      const isLive = await probeHost(activeConfig.adminUrl, 1200);
      if (!isMounted) return;

      if (isLive) {
        setConnectionStatus('connected');
      } else {
        await runAutoDiscovery(activeConfig, (next) => {
          if (isMounted) setConfig(next);
        });
      }
      if (isMounted) await checkDeviceAuth();
    };

    loadSavedConfig();
    return () => { isMounted = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Request camera permission as soon as the hook has loaded the permission status.
  // useCameraPermissions starts as null while it reads the OS state asynchronously.
  useEffect(() => {
    if (!permission) return; // hook still loading – wait for next render
    if (!permission.granted && permission.canAskAgain) {
      requestPermission();
    }
  }, [permission, requestPermission]);

  // Đồng bộ cấu hình API và lưu trữ cục bộ khi config thay đổi
  useEffect(() => {
    updateApiConfig({
      adminUrl: config.adminUrl,
      aiServiceUrl: config.aiServiceUrl,
      attendanceUrl: config.attendanceUrl,
      aiApiKey: config.aiApiKey
    });

    AsyncStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(getPersistableConfig(config))).catch(() => { });
  }, [config]);

  // Khởi tạo socket và lắng nghe sự kiện kết nối
  useEffect(() => {
    let isMounted = true;
    let cleanupSocket = null;

    const setupSocket = async () => {
      try {
        const sock = await initSocket(config.adminUrl);
        if (!isMounted || !sock) return;

        const onConnect = () => {
          if (!isMounted) return;
          debugLog('[SOCKET] Connected to Admin Server');
          setConnectionStatus('connected');
          checkDeviceAuth();
        };

        const onDisconnect = (reason) => {
          if (!isMounted) return;
          debugLog('[SOCKET] Disconnected from Admin Server:', reason);
          setConnectionStatus('disconnected');
        };

        const onConnectError = () => {
          if (!isMounted) return;
          setConnectionStatus('disconnected');
        };

        const onStreamRequest = (payload) => {
          if (!isMounted) return;
          const targetTerminal = config.terminalId || 'CAM-042';
          const matches =
            !payload?.deviceId ||
            payload.deviceId === 'kiosk:all' ||
            payload.deviceId === targetTerminal ||
            payload.terminalId === targetTerminal;

          if (matches) {
            const active = Boolean(payload?.active);
            debugLog('[STREAM] Live stream request changed:', active);
            setIsLiveStreamRequested(active);
          }
        };

        sock.on('connect', onConnect);
        sock.on('disconnect', onDisconnect);
        sock.on('connect_error', onConnectError);
        sock.on('kiosk:request-stream', onStreamRequest);

        if (sock.connected) {
          setConnectionStatus('connected');
        }

        cleanupSocket = () => {
          sock.off('connect', onConnect);
          sock.off('disconnect', onDisconnect);
          sock.off('connect_error', onConnectError);
          sock.off('kiosk:request-stream', onStreamRequest);
        };
      } catch (_err) {
        if (isMounted) setConnectionStatus('disconnected');
      }
    };

    setupSocket();

    return () => {
      isMounted = false;
      if (cleanupSocket) cleanupSocket();
      disconnectSocket();
    };
  }, [config.adminUrl, config.terminalId, checkDeviceAuth]);

  // Heartbeat probe định kỳ kiểm tra backend (mỗi 8 giây)
  // When the current host is dead it automatically re-runs network discovery.
  useEffect(() => {
    let isMounted = true;
    // Keep a stable ref to config so the interval closure always reads the latest value
    const configRef = { current: config };
    configRef.current = config;

    const checkServer = async () => {
      // Tránh probe khi đang scanning nhận diện để giữ băng thông mượt
      if (state === TerminalState.SCANNING) return;

      const isLive = await probeHost(configRef.current.adminUrl, 1000);
      if (!isMounted) return;

      if (isLive) {
        setConnectionStatus('connected');
      } else {
        // Host unreachable — try to find server on the network
        await runAutoDiscovery(configRef.current, (next) => {
          if (isMounted) setConfig(next);
        });
      }
    };

    const intervalId = setInterval(checkServer, 8000);

    return () => {
      isMounted = false;
      clearInterval(intervalId);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.adminUrl, state]);

  // Background live camera streaming to Web HRMS Kiosk Monitor (On-Demand / Controlled)
  useEffect(() => {
    // Only capture frames when explicitly requested by an active Admin viewer (or configured to always stream)
    const isStreamAllowed = config?.streamMode === 'always' || (config?.streamMode !== 'off' && isLiveStreamRequested);
    if (!isStreamAllowed || !cameraReady || cameraError || state !== TerminalState.IDLE) return;

    let isStreaming = true;
    let streamTimer = null;

    const streamSnapshot = async () => {
      if (!isStreaming || !cameraRef.current || state !== TerminalState.IDLE) return;
      try {
        if (typeof cameraRef.current.takePictureAsync === 'function') {
          const photo = await cameraRef.current.takePictureAsync({
            quality: 0.25,
            base64: true,
            skipProcessing: true,
          });

          if (isStreaming && photo) {
            const terminalId = config?.terminalId || 'CAM-042';
            const sock = getSocket();
            const capturedAt = new Date().toISOString();

            if (sock && sock.connected && photo.base64) {
              sock.emit('kiosk:stream-frame', {
                terminalId,
                image: `data:image/jpeg;base64,${photo.base64}`,
                capturedAt,
              });
              debugLog('[STREAM] Frame emitted via socket for', terminalId);
              if (photo.uri) {
                deletePhoto(photo.uri).catch(() => {});
              }
            } else if (photo.uri) {
              try {
                await deviceApi.uploadStreamFrame({
                  imageUri: photo.uri,
                  terminalId,
                  capturedAt,
                }, config);
                debugLog('[STREAM] Frame uploaded via HTTP for', terminalId);
              } catch (e) {
                debugLog('[STREAM] HTTP stream error:', e?.message || e);
              } finally {
                deletePhoto(photo.uri).catch(() => {});
              }
            }
          }
        }
      } catch (streamErr) {
        debugLog('[STREAM] Snapshot error:', streamErr?.message || streamErr);
      } finally {
        if (isStreaming) {
          streamTimer = setTimeout(streamSnapshot, 3500);
        }
      }
    };

    streamTimer = setTimeout(streamSnapshot, 1500);

    return () => {
      isStreaming = false;
      if (streamTimer) clearTimeout(streamTimer);
    };
  }, [cameraReady, cameraError, state, config, isLiveStreamRequested]);

  // Xử lý thủ công nút kết nối lại khi người dùng bấm vào Header, Badge hoặc Footer
  const handleRetryConnection = async () => {
    setConnectionStatus('connecting');
    try {
      const isLive = await probeHost(config.adminUrl, 1200);

      if (isLive) {
        setConnectionStatus('connected');
        await reconnectSocketWithToken(config.adminUrl);
        await checkDeviceAuth();
        return;
      }

      // Quét tìm máy chủ trong mạng LAN nếu host cũ không phản hồi
      const discovered = await discoverServerHost();
      if (discovered && discovered.success && discovered.host) {
        const nextConfig = {
          ...config,
          adminUrl: discovered.adminUrl,
          aiServiceUrl: discovered.aiServiceUrl,
          attendanceUrl: discovered.attendanceUrl,
        };
        setConfig(nextConfig);
        setConnectionStatus('connected');
        await reconnectSocketWithToken(discovered.adminUrl);
        await checkDeviceAuth();
      } else {
        setConnectionStatus('disconnected');
      }
    } catch (err) {
      debugLog('[RETRY] Connection retry error:', err?.message || err);
      setConnectionStatus('disconnected');
    }
  };

  const captureEmbedding = async (challengeToken = null, actionRequired = null, onPrompt = null) => {
    const result = await capturePhotoFeatures(cameraRef, config, challengeToken, actionRequired, onPrompt);
    if (!Array.isArray(result?.embedding)) {
      throw new Error('AI service did not return an embedding');
    }
    return result;
  };

  useEffect(() => {
    let mounted = true;
    const sync = async () => {
      try {
        if (connectionStatus === 'connected' && isDeviceAuthorized) await offlineQueue.flushQueue(attendanceApi);
        const status = await offlineQueue.getStatus();
        if (mounted) setQueueStatus(status);
      } catch (err) {
        debugLog('[OFFLINE_QUEUE] Auto-flush background notice:', err.message);
        if (mounted) setQueueStatus({ unavailable: true });
      }
    };
    sync();
    const timer = setInterval(sync, 30000);
    return () => { mounted = false; clearInterval(timer); };
  }, [connectionStatus, isDeviceAuthorized]);

  const startScan = async () => {
    if (!isDeviceAuthorized) {
      setIsSettingsVisible(true);
      return;
    }

    setScanPrompt('Nhìn thẳng và giữ yên khuôn mặt');
    setState(TerminalState.SCANNING);
    setError(null);
    setRecognizedEmployee(null);
    setSystemInfo(prev => ({ ...prev, status: 'SCANNING' }));

    let featureResult = null;
    try {
      // Lấy Challenge Token dùng một lần từ server để chống replay attack
      const challengeRes = await attendanceApi.getChallenge(config.terminalId);
      const challengeToken = challengeRes?.challenge_token || null;
      const actionRequired = challengeRes?.action_required || 'none';

      featureResult = await captureEmbedding(challengeToken, actionRequired, setScanPrompt);
      const capturedAt = new Date().toISOString();
      const embedding = featureResult.embedding;
      const livenessPayload = {
        idempotency_key: randomUUID(),
        liveness_score: featureResult.liveness_score,
        is_live: featureResult.is_live,
        ai_attestation: featureResult.ai_attestation,
        challenge_token: challengeToken,
        action_required: actionRequired,
        action_verified: featureResult.action_challenge?.verified === true,
      };

      try {
        const result = requireScanReceipt(
          await attendanceApi.recognizeAndCheck(embedding, config.terminalId, livenessPayload)
        );
        setRecognizedEmployee({
          ...result.employee,
          statusLabel: result.duplicate ? 'LƯỢT QUÉT ĐÃ GHI NHẬN'
            : result.review_status === 'pending' ? 'CHỜ NHÂN SỰ KIỂM TRA'
            : result.action === 'check-out' ? 'ĐÃ GHI GIỜ RA'
            : result.action === 'check-in' ? 'ĐÃ GHI GIỜ VÀO' : 'ĐÃ HOÀN TẤT',
          message: result.message,
        });
        setState(TerminalState.SUCCESS);
        setSystemInfo(prev => ({ ...prev, status: 'OPERATIONAL' }));
      } catch (apiErr) {
        const status = apiErr?.response?.status;
        if (!apiErr?.response || status >= 500 || [408, 429].includes(status) ||
            ['SCAN_RETRY', 'NO_ENROLLED_FACE'].includes(apiErr?.response?.data?.code)) {
          // Lưu vào hàng đợi ngoại tuyến (Offline Queue) để chống mất dữ liệu giờ cao điểm
          await offlineQueue.enqueue({
            embedding,
            deviceId: config.terminalId,
            livenessPayload,
            capturedAt,
          });

          setRecognizedEmployee({
            full_name: 'Chờ đồng bộ với máy chủ',
            statusLabel: 'ĐÃ LƯU TRÊN THIẾT BỊ',
            employee_code: 'OFFLINE_SAVED',
            message: 'Đã lưu cục bộ an toàn, sẽ tự động đồng bộ khi có mạng',
          });
          setState(TerminalState.SUCCESS);
          setSystemInfo(prev => ({ ...prev, status: 'OFFLINE_SYNC' }));
          return;
        }
        throw apiErr;
      }
    } catch (err) {
      const isLivenessFailed = err?.response?.data?.code === 'LIVENESS_FAILED' ||
        err?.response?.data?.code === 'ACTIVE_CHALLENGE_FAILED' ||
        String(err?.message || '').toLowerCase().includes('spoof attempt') ||
        String(err?.message || '').toLowerCase().includes('phát hiện giả mạo') ||
        String(err?.message || '').toLowerCase().includes('active action challenge');
      const serverDetail = err?.response?.data?.message || err?.message || '';
      const message = isLivenessFailed
        ? (serverDetail || 'Phát hiện hình ảnh / màn hình không hợp lệ. Vui lòng đứng trước camera bằng người thật.')
        : !featureResult && !err?.response
          ? 'Chưa ghi nhận công. Kiểm tra mạng và camera, quét lại hoặc yêu cầu nhân sự chấm bù.'
          : (err?.message || 'Không nhận diện được khuôn mặt');
      setError({
        code: isLivenessFailed ? '0x33' : mapErrorCode(message),
        message,
        isSpoof: isLivenessFailed
      });
      setState(TerminalState.FAILURE);
      setSystemInfo(prev => ({ ...prev, status: 'ERROR' }));
    }
  };

  // Socket Listener cho việc phê duyệt thời gian thực.
  // Dùng getSocket() thay vì initSocket() để tránh ngắt kết nối và tạo socket mới
  // mỗi khi state/selectedEmployee thay đổi (BUG-8 fix).
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    const handler = (data) => {
      debugLog('[SOCKET] Received biometric-approved:', data);
      if (
        state === TerminalState.WAITING_FOR_APPROVAL &&
        selectedEmployee &&
        (selectedEmployee._id === data.employee_id || selectedEmployee.employee_id === data.employee_id)
      ) {
        debugLog('[SOCKET] Match found! Transitioning to REGISTRATION');
        setState(TerminalState.REGISTRATION);
      }
    };

    socket.on('biometric-approved', handler);
    return () => {
      socket.off('biometric-approved', handler);
    };
  }, [state, selectedEmployee]);

  const handleStartRegistration = (nextConfig) => {
    if (nextConfig) {
      setConfig(nextConfig);
      setRegistrationConfig(nextConfig);
      updateApiConfig(nextConfig);
    } else {
      setRegistrationConfig(config);
    }
    setIsSettingsVisible(false);
    setIsRegModalVisible(true);
  };

  const handleSelectEmployee = async (employee) => {
    setIsRegModalVisible(false);
    setState(TerminalState.WAITING_FOR_APPROVAL);
    setSelectedEmployee(employee);

    try {
      const statusCheck = await deviceApi.checkRegistrationStatus(employee._id);
      
      if (statusCheck.status === 'approved') {
        setState(TerminalState.REGISTRATION);
      } else if (statusCheck.status === 'pending') {
        // Stay in WAITING_FOR_APPROVAL
      } else {
        // Send request
        await deviceApi.requestRegistration(employee._id, config.terminalId);
        // Stay in WAITING_FOR_APPROVAL
      }
    } catch (err) {
      setError({ code: '0x05', message: 'Loi kiem tra phe duyet: ' + err.message });
      setState(TerminalState.FAILURE);
    }
  };

  const resetTerminal = () => {
    setState(TerminalState.IDLE);
    setError(null);
    setSelectedEmployee(null);
    setRecognizedEmployee(null);
    setSystemInfo(SYSTEM_INFO);
  };

  if (!permission) {
    return (
      <ScrollView contentContainerStyle={styles.permissionContainer}>
        <StatusBar barStyle="light-content" />
        <View style={styles.permissionCard}>
          <View style={styles.permissionIconBadge}>
            <CameraIcon color="#96C4FF" size={40} />
          </View>
          <Text style={styles.permissionTitle}>ĐANG KIỂM TRA CAMERA</Text>
          <Text style={styles.permissionSubtext}>
            Nếu trạng thái quyền không tải được, hãy yêu cầu lại hoặc mở cài đặt ứng dụng.
          </Text>
          {permissionError ? <Text style={styles.permissionErrorText}>{permissionError}</Text> : null}
          <ActivityIndicator size="small" color="#96C4FF" style={styles.permissionSpinner} />
          <TouchableOpacity
            style={styles.permissionBtn}
            onPress={() => {
              setPermissionError(null);
              requestPermission().catch((permissionRequestError) => {
                setPermissionError(permissionRequestError?.message || 'Không thể yêu cầu quyền camera.');
              });
            }}
            activeOpacity={0.8}
          >
            <Text style={styles.permissionBtnText}>THỬ CẤP QUYỀN CAMERA</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.permissionSettingsBtn}
            onPress={() => Linking.openSettings().catch(() => {})}
            activeOpacity={0.7}
          >
            <Text style={styles.permissionSettingsText}>Mở cài đặt ứng dụng</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.permissionSettingsBtn}
            onPress={() => setIsSettingsVisible(true)}
            activeOpacity={0.7}
          >
            <SettingsIcon color="#BED0E6" size={16} />
            <Text style={styles.permissionSettingsText}>Cấu hình máy chủ</Text>
          </TouchableOpacity>
        </View>
        <SettingsModal
          visible={isSettingsVisible}
          onClose={() => setIsSettingsVisible(false)}
          currentConfig={config}
          onStartRegistration={handleStartRegistration}
          onSave={(newConfig) => {
            setConfig(newConfig);
            setIsSettingsVisible(false);
          }}
        />
      </ScrollView>
    );
  }

  if (!permission.granted) {
    return (
      <ScrollView contentContainerStyle={styles.permissionContainer}>
        <StatusBar barStyle="light-content" />
        <View style={styles.permissionCard}>
          <View style={styles.permissionIconBadge}>
            <CameraIcon color="#96C4FF" size={40} />
          </View>
          <Text style={styles.permissionTitle}>YÊU CẦU QUYỀN CAMERA</Text>
          <Text style={styles.permissionSubtext}>
            Ứng dụng Kiosk cần quyền truy cập camera để thực hiện nhận diện khuôn mặt điểm danh tự động.
          </Text>
          <TouchableOpacity 
            style={styles.permissionBtn}
            onPress={requestPermission}
            activeOpacity={0.8}
          >
            <Text style={styles.permissionBtnText}>CẤP QUYỀN CAMERA</Text>
          </TouchableOpacity>
          <TouchableOpacity 
            style={styles.permissionSettingsBtn}
            onPress={() => setIsSettingsVisible(true)}
            activeOpacity={0.7}
          >
            <SettingsIcon color="#BED0E6" size={16} />
            <Text style={styles.permissionSettingsText}>Mở Cấu Hình Máy Chủ</Text>
          </TouchableOpacity>
        </View>

        <SettingsModal
          visible={isSettingsVisible}
          onClose={() => setIsSettingsVisible(false)}
          currentConfig={config}
          onStartRegistration={handleStartRegistration}
          onSave={(newConfig) => {
            setConfig(newConfig);
            setIsSettingsVisible(false);
          }}
        />
      </ScrollView>
    );
  }

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" hidden />

      {/* Layer 1 — Fullscreen camera, rendered first so all HUD sits above it */}
      {!cameraError ? (
        <CameraView
          ref={cameraRef}
          style={[StyleSheet.absoluteFillObject, styles.cameraPreview, { width: '100%', height: '100%' }]}
          facing={cameraFacing}
          animateShutter={false}
          onCameraReady={() => {
            setCameraReady(true);
            setCameraError(null);
          }}
          onMountError={(event) => setCameraError(event?.message || 'Không thể khởi tạo camera')}
        />
      ) : (
        <View style={styles.cameraError}>
          <CameraIcon color="#FFADBA" size={40} />
          <Text style={styles.cameraErrorTitle}>Không mở được camera</Text>
          <Text style={styles.cameraErrorText}>{cameraError}</Text>
          <View style={{ flexDirection: 'row', gap: 12, marginTop: 18, flexWrap: 'wrap', justifyContent: 'center' }}>
            <TouchableOpacity onPress={() => {
              setCameraReady(false);
              setCameraError(null);
            }} style={styles.cameraRetryButton}>
              <Text style={styles.cameraRetryText}>Thử mở lại</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={toggleCameraFacing} style={[styles.cameraRetryButton, { backgroundColor: '#215FE0' }]}>
              <Text style={[styles.cameraRetryText, { color: '#FFF' }]}>
                Đổi sang {cameraFacing === 'front' ? 'Camera Sau' : 'Camera Trước'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* Layer 2 — Soft dark vignette scrim for contrast */}
      <View style={styles.cameraScrim} pointerEvents="none" />

      {/* Layer 3 — Main HUD content */}
      <View 
        style={[styles.main, {
          width: '100%',
          height: '100%',
          paddingTop: Math.max(insets.top + 8, 16) + (compactLayout ? 54 : 68),
          paddingBottom: Math.max(insets.bottom + 8, 16) + (state === TerminalState.IDLE ? 40 : 16),
        }]}
      >
        <View style={styles.hudOverlay}>
          {state === TerminalState.IDLE && (
            <IdleState
              onStartScan={startScan}
              connectionStatus={connectionStatus}
              isDeviceAuthorized={isDeviceAuthorized}
              serverHost={config.adminUrl.replace(/^https?:\/\//, '').split(':')[0]}
              onRetryConnection={handleRetryConnection}
              onOpenSettings={() => setIsSettingsVisible(true)}
              availableHeight={height - Math.max(insets.top + 8, 16) - (compactLayout ? 54 : 64) - Math.max(insets.bottom + 8, 16) - (36)}
            />
          )}
          {state === TerminalState.SCANNING && <ScanningState prompt={scanPrompt} />}
          {state === TerminalState.SUCCESS && (
            <SuccessState
              employee={recognizedEmployee}
              onReset={resetTerminal}
            />
          )}
          {state === TerminalState.FAILURE && (
            <FailureState onRetry={resetTerminal} error={error} />
          )}
          {state === TerminalState.WAITING_FOR_APPROVAL && (
            <View style={styles.approvalCard}>
              <Text style={styles.approvalTitle}>CHỜ ADMIN PHÊ DUYỆT</Text>
              <Text style={styles.approvalSubtext}>
                Yêu cầu đăng ký khuôn mặt cho {selectedEmployee?.full_name} đã được gửi. Vui lòng nhờ Admin phê duyệt trên Web Dashboard.
              </Text>
              <TouchableOpacity
                onPress={async () => {
                  const check = await deviceApi.checkRegistrationStatus(selectedEmployee._id);
                  if (check.status === 'approved') setState(TerminalState.REGISTRATION);
                }}
                style={styles.approvalCheckBtn}
              >
                <Text style={styles.approvalCheckText}>KIỂM TRA LẠI TRẠNG THÁI</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={resetTerminal}>
                <Text style={styles.approvalCancelText}>HỦY BỎ</Text>
              </TouchableOpacity>
            </View>
          )}
          {state === TerminalState.REGISTRATION && (
            <RegistrationState
              employee={selectedEmployee}
              terminalId={config.terminalId}
              captureEmbedding={captureEmbedding}
              onCancel={resetTerminal}
              onComplete={resetTerminal}
            />
          )}
        </View>
      </View>

      {/* Layer 4 — Floating Footer */}
      <Footer
        info={displaySystemInfo}
        connectionStatus={connectionStatus}
        isDeviceAuthorized={isDeviceAuthorized}
        onRetryConnection={handleRetryConnection}
        onOpenSettings={() => setIsSettingsVisible(true)}
        terminalState={state}
      />

      {/* Layer 5 — Floating Header (last = topmost on Android) */}
      <Header
        status={state === TerminalState.SCANNING ? 'SCANNING...' : 'ONLINE'}
        connectionStatus={connectionStatus}
        isDeviceAuthorized={isDeviceAuthorized}
        onRetryConnection={handleRetryConnection}
        onOpenSettings={() => setIsSettingsVisible(true)}
        cameraFacing={cameraFacing}
        onToggleCameraFacing={toggleCameraFacing}
      />

      {state === TerminalState.IDLE && queueStatus && (queueStatus.unavailable || queueStatus.waiting > 0 || queueStatus.issues?.length > 0) && (
        <View style={styles.queueNotice} pointerEvents="none">
          <Text style={styles.queueText}>
            {queueStatus.unavailable ? 'Không đọc được hàng đợi. Báo quản lý thiết bị.' :
              [queueStatus.waiting && (queueStatus.waiting + ' lượt chờ đồng bộ'),
                queueStatus.expiring && (queueStatus.expiring + ' lượt sắp hết hạn'),
                queueStatus.issues.length && (queueStatus.issues.length + ' lượt cần đối soát • gần nhất ' +
                    new Date(queueStatus.issues.at(-1).capturedAt).toLocaleString('vi-VN'))].filter(Boolean).join('  ·  ')}
          </Text>
        </View>
      )}

      {/* Modals */}
      <SettingsModal
        visible={isSettingsVisible}
        onClose={() => {
          setIsSettingsVisible(false);
          checkDeviceAuth();
        }}
        currentConfig={{ ...config, cameraFacing }}
        onStartRegistration={handleStartRegistration}
        onSave={(newConfig) => {
          setConfig(newConfig);
          if (newConfig?.cameraFacing) {
            setCameraFacing(newConfig.cameraFacing);
          }
          setIsSettingsVisible(false);
          checkDeviceAuth();
        }}
      />

      <EmployeeRegistrationModal
        visible={isRegModalVisible}
        onClose={() => setIsRegModalVisible(false)}
        onSelectEmployee={handleSelectEmployee}
        currentConfig={registrationConfig || config}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  queueNotice: { position: 'absolute', top: '15%', alignSelf: 'center', maxWidth: '94%', backgroundColor: '#422006', padding: 9, borderRadius: 8, zIndex: 15 },
  queueText: { color: '#fef3c7', fontWeight: '600', textAlign: 'center' },
  container: {
    flex: 1,
    backgroundColor: '#0C1D36',
  },
  permissionContainer: {
    backgroundColor: '#0C1D36',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    flexGrow: 1,
  },
  permissionLoadingText: {
    color: '#BED0E6',
    fontSize: 14,
    marginTop: 16,
    fontWeight: '500',
  },
  permissionErrorText: {
    color: '#FCA5A5',
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 12,
  },
  permissionSpinner: {
    marginBottom: 16,
  },
  permissionCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#102B50',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.3)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
  },
  permissionIconBadge: {
    width: 66,
    height: 66,
    borderRadius: 18,
    backgroundColor: 'rgba(128, 183, 255, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    borderWidth: 1.5,
    borderColor: 'rgba(128, 183, 255, 0.35)',
  },
  permissionTitle: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.2,
    marginBottom: 10,
    textAlign: 'center',
  },
  permissionSubtext: {
    color: '#BED0E6',
    fontSize: 14,
    lineHeight: 22,
    textAlign: 'center',
    marginBottom: 24,
  },
  permissionBtn: {
    backgroundColor: '#215FE0',
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    shadowColor: '#102340',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 4,
  },
  permissionBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  permissionSettingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 16,
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  permissionSettingsText: {
    color: '#BED0E6',
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
    textAlign: 'center',
  },
  cameraBackground: {
    // kept for backward compat — no longer used in JSX but kept to avoid lint error
    ...StyleSheet.absoluteFillObject,
  },
  cameraScrim: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(6, 19, 42, 0.30)',
    zIndex: 1,
    elevation: 1,
  },
  cameraPreview: {
    zIndex: 0,
    elevation: 0,
  },
  cameraError: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    backgroundColor: '#0C1D36',
    zIndex: 15,
    elevation: 15,
  },
  cameraErrorTitle: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '700',
    marginTop: 14,
  },
  cameraErrorText: {
    color: '#CBD5E1',
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
  },
  cameraRetryButton: {
    marginTop: 16,
    paddingVertical: 10,
    paddingHorizontal: 18,
    borderRadius: 10,
    backgroundColor: '#19385E',
  },
  cameraRetryText: {
    color: '#96C4FF',
    fontWeight: '700',
  },
  main: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-start',
    zIndex: 10,
    elevation: 12,
  },
  hudOverlay: {
    flex: 1,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  approvalCard: {
    width: '85%',
    maxWidth: 400,
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    padding: 20,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.3)',
    alignItems: 'center',
    gap: 14,
  },
  approvalTitle: {
    color: '#96C4FF',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  approvalSubtext: {
    color: '#CBD5E1',
    textAlign: 'center',
    fontSize: 13,
    lineHeight: 20,
  },
  approvalCheckBtn: {
    backgroundColor: '#215FE0',
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 12,
    marginTop: 6,
    shadowColor: '#102340',
    shadowOpacity: 0.16,
  },
  approvalCheckText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
    textAlign: 'center',
  },
  approvalCancelText: {
    color: '#BED0E6',
    fontSize: 12,
    fontWeight: '600',
    marginTop: 4,
  },
});
