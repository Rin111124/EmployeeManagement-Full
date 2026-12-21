import React, { useEffect, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  Modal,
  ScrollView,
  ActivityIndicator,
  Platform,
  Alert,
} from 'react-native';
import {
  Settings,
  Server,
  Fingerprint,
  Save,
  X,
  Camera,
  ShieldCheck,
  RefreshCw,
  Wifi,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  Globe,
  ChevronDown,
  ChevronUp,
  Sliders,
  Check,
} from 'lucide-react-native';
import * as Network from 'expo-network';
import { Theme, Glows } from '../../theme/theme';
import { deviceApi, getDefaultApiConfig, updateApiConfig } from '../../services/api';
import { discoverServerHost, probeHost } from '../../services/discovery';
import { offlineQueue } from '../../services/offlineQueue';
import { reconnectSocketWithToken } from '../../services/socket';

export default function SettingsModal({
  visible,
  onClose,
  onSave,
  onStartRegistration,
  currentConfig,
}) {
  const [config, setConfig] = useState(
    currentConfig || {
      ...getDefaultApiConfig(),
      terminalId: 'CAM-042',
      location: 'Cổng chính - Tòa nhà A',
      cameraFacing: 'front',
    }
  );

  const [isRequesting, setIsRequesting] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState('');
  const [scanResult, setScanResult] = useState(null);

  const isProduction = typeof __DEV__ !== 'undefined' ? !__DEV__ : process.env.NODE_ENV === 'production';

  const handleSave = () => {
    if (isProduction) {
      const urls = [
        { label: 'Admin Server URL', val: config.adminUrl },
        { label: 'AI Service URL', val: config.aiServiceUrl },
        { label: 'Attendance URL', val: config.attendanceUrl },
      ];
      for (const u of urls) {
        if (u.val && !u.val.trim().toLowerCase().startsWith('https://')) {
          alert(`Lỗi bảo mật: Trong môi trường Production, ${u.label} bắt buộc phải sử dụng giao thức bảo mật HTTPS (https://). Giao thức HTTP không an toàn bị từ chối.`);
          return;
        }
      }
    }
    onSave(config);
  };

  const [isTestingPing, setIsTestingPing] = useState(false);
  const [pingResult, setPingResult] = useState(null);

  const [hasToken, setHasToken] = useState(false);
  const [deviceIp, setDeviceIp] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Lấy IP thật của thiết bị và kiểm tra token khi mở modal
  useEffect(() => {
    Network.getIpAddressAsync()
      .then((ip) => setDeviceIp(ip || '127.0.0.1'))
      .catch(() => setDeviceIp('127.0.0.1'));
  }, []);

  const [issues, setIssues] = useState([]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    offlineQueue.getStatus().then(status => {
      if (active) setIssues(status.issues);
    }).catch(() => Alert.alert('Không đọc được các lượt cần đối soát'));
    return () => { active = false; };
  }, [visible]);

  const acknowledge = item => Alert.alert('Xác nhận đã đối soát',
    'Chỉ xác nhận sau khi đã kiểm tra và xử lý với nhân sự. Thao tác này không tạo bản công.', [
      { text: 'Quay lại', style: 'cancel' },
      { text: 'Đã đối soát', onPress: () => offlineQueue.markReviewed(item.key).then(setIssues)
        .catch(() => Alert.alert('Chưa lưu được xác nhận')) },
    ]);

  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      if (currentConfig) {
        setConfig({
          cameraFacing: 'front',
          location: 'Cổng chính - Tòa nhà A',
          ...currentConfig,
        });
      }
      setScanResult(null);
      setScanProgress('');
      setPingResult(null);

      // Kiểm tra trạng thái xác thực token hiện tại của kiosk
      deviceApi
        .getToken()
        .then((token) => setHasToken(Boolean(token)))
        .catch(() => setHasToken(false));
    }
  }

  // Tự động dò tìm IP máy chủ trong mạng LAN / Wi-Fi
  const handleAutoDiscover = async () => {
    setIsScanning(true);
    setScanResult(null);
    setPingResult(null);
    setScanProgress('Đang quét dải mạng Wi-Fi / LAN...');

    try {
      const result = await discoverServerHost((msg) => setScanProgress(msg));
      if (result.success && result.host) {
        const updated = {
          ...config,
          adminUrl: result.adminUrl,
          aiServiceUrl: result.aiServiceUrl,
          attendanceUrl: result.attendanceUrl,
        };
        setConfig(updated);
        updateApiConfig(updated);
        setScanResult({
          success: true,
          message: `Đã kết nối thành công tới máy chủ: ${result.host}`,
          host: result.host,
        });
      } else {
        setScanResult({
          success: false,
          message:
            result.message ||
            'Không tìm thấy máy chủ trong mạng LAN. Hãy kiểm tra máy tính và thiết bị này cùng chung một mạng Wi-Fi.',
        });
      }
    } catch (err) {
      setScanResult({
        success: false,
        message: 'Lỗi trong quá trình quét mạng: ' + err.message,
      });
    } finally {
      setIsScanning(false);
      setScanProgress('');
    }
  };

  // Kiểm tra Ping tới URL máy chủ hiện tại
  const handleTestConnection = async () => {
    setIsTestingPing(true);
    setPingResult(null);
    try {
      const isAlive = await probeHost(config.adminUrl, 2500);
      if (isAlive) {
        setPingResult({
          success: true,
          message: `Máy chủ phản hồi tốt tại ${config.adminUrl} (HTTP 200 OK)`,
        });
      } else {
        setPingResult({
          success: false,
          message: `Không có phản hồi từ ${config.adminUrl}. Vui lòng kiểm tra lại địa chỉ IP hoặc Wi-Fi.`,
        });
      }
    } catch (err) {
      setPingResult({
        success: false,
        message: 'Không thể kết nối: ' + err.message,
      });
    } finally {
      setIsTestingPing(false);
    }
  };

  const handleUseExpoHost = () => {
    const updated = { ...config, ...getDefaultApiConfig() };
    setConfig(updated);
    updateApiConfig(updated);
    setScanResult({ success: true, message: 'Đã khôi phục cấu hình Expo Go', host: updated.adminUrl });
  };

  // Yêu cầu truy cập & Claim Token thiết bị Kiosk
  const handleRequestAccess = async () => {
    setIsRequesting(true);
    try {
      updateApiConfig(config);

      const deviceInfo = {
        device_name: config.terminalId || 'Mobile Terminal',
        ip_address: deviceIp,
        port: 8080,
        location: config.location || 'Khu vực chưa xác định',
        device_type: 'face',
      };

      const result = await deviceApi.requestAccess(deviceInfo);
      const deviceStatus = result?.device?.status;

      if (deviceStatus === 'approved') {
        const deviceId = result?.device?.id;
        if (deviceId) {
          const token = await deviceApi.claimToken(deviceId, deviceInfo.device_name);
          if (token) {
            setHasToken(true);
            await reconnectSocketWithToken(config.adminUrl);
            alert('🎉 Thiết bị đã được xác thực thành công! Kiosk sẵn sàng điểm danh.');
            return;
          }
        }
        alert(
          'Thiết bị đã được duyệt nhưng thiếu thông tin claim cũ. Trong Admin Portal, hãy bấm "Revoke" thiết bị; sau đó bấm lại nút này để gửi yêu cầu mới.'
        );
      } else if (deviceStatus === 'pending') {
        alert(`✅ Yêu cầu kết nối đã được gửi tới Server!

Trạng thái: ĐANG CHỜ PHÊ DUYỆT (PENDING)
Các bước tiếp theo:
1. Mở Admin Portal (http://localhost:3000 hoặc trên máy tính quản trị)
2. Vào mục "Quản lý Thiết bị" (Devices)
3. Tìm thiết bị "${deviceInfo.device_name}" và bấm "Phê duyệt" (Approve)
4. Quay lại đây bấm nút "XÁC THỰC THIẾT BỊ" lần nữa để kích hoạt.`);
      } else {
        alert(result.message || 'Yêu cầu kết nối đã được gửi thành công!');
      }
    } catch (error) {
      alert('Lỗi kết nối: ' + (error.message || 'Không thể kết nối tới Admin Portal'));
    } finally {
      setIsRequesting(false);
    }
  };

  return (
    <Modal animationType="slide" transparent={true} visible={visible} onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <View style={styles.modalContent}>
          {/* Header Modal */}
          <View style={styles.header}>
            <View style={styles.headerTitle}>
              <View style={styles.headerIconBadge}>
                <Settings color="#96C4FF" size={20} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.headerText}>CẤU HÌNH & KẾT NỐI KIOSK</Text>
                <Text style={styles.headerSubtext}>Thiết lập máy chủ và định danh thiết bị</Text>
              </View>
            </View>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X color={Theme.colors.onSurfaceVariant} size={22} />
            </TouchableOpacity>
          </View>

          {/* Device & Network Status Bar */}
          <View style={styles.deviceStatusBar}>
            <View style={styles.statusCol}>
              <Text style={styles.statusLabel}>THIẾT BỊ NÀY</Text>
              <Text style={styles.statusValue}>
                {Platform.OS === 'android' ? 'Android Terminal' : Platform.OS === 'ios' ? 'iOS Device' : 'Kiosk Web'}
              </Text>
            </View>
            <View style={styles.statusDivider} />
            <View style={styles.statusCol}>
              <Text style={styles.statusLabel}>IP CỤC BỘ</Text>
              <Text style={styles.statusValue}>{deviceIp || 'Đang nhận IP...'}</Text>
            </View>
            <View style={styles.statusDivider} />
            <View style={styles.statusCol}>
              <Text style={styles.statusLabel}>XÁC THỰC ADMIN</Text>
              <View style={styles.tokenStatusBadge}>
                <View
                  style={[
                    styles.tokenStatusDot,
                    { backgroundColor: hasToken ? '#10B981' : '#F59E0B' },
                  ]}
                />
                <Text
                  style={[
                    styles.tokenStatusText,
                    { color: hasToken ? '#10B981' : '#F59E0B' },
                  ]}
                >
                  {hasToken ? 'ĐÃ CẤP QUYỀN' : 'CHỜ DUYỆT'}
                </Text>
              </View>
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {issues.length > 0 && (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>LƯỢT QUÉT CẦN ĐỐI SOÁT ({issues.length})</Text>
                <Text style={styles.sectionDescription}>Đối chiếu giờ quét với nhân sự để chấm bù khi cần.</Text>
                {issues.map(item => (
                  <TouchableOpacity accessibilityRole="button" key={item.key} onPress={() => acknowledge(item)}>
                    <Text style={styles.sectionDescription}>
                      {new Date(item.capturedAt).toLocaleString('vi-VN')} • {item.code} • {item.key.slice(-8)}
                    </Text>
                    <Text style={[styles.sectionTitle, { color: '#96C4FF', marginBottom: 12 }]}>Xác nhận đã đối soát</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {/* ── MỤC 1: DÒ TÌM MÁY CHỦ TỰ ĐỘNG (TOÀN BỘ MẠNG LAN / WI-FI) ── */}
            <View style={[styles.section, styles.primaryDiscoveryCard]}>
              <View style={styles.sectionHeader}>
                <Wifi color="#96C4FF" size={18} />
                <Text style={[styles.sectionTitle, { color: '#96C4FF' }]}>
                  DÒ TÌM MÁY CHỦ TỰ ĐỘNG (TOÀN BỘ MẠNG LAN)
                </Text>
              </View>

              <Text style={styles.sectionDescription}>
                Áp dụng cho mọi thiết bị vật lý (máy tính bảng, điện thoại, máy kiosk gắn tường). Tự động quét dải mạng Wi-Fi để nhận diện máy chủ Admin mà không cần nhập thủ công.
              </Text>

              {/* Nút hành động chính: Dò tìm toàn mạng */}
              <TouchableOpacity
                style={[styles.bigScanButton, { opacity: isScanning ? 0.75 : 1 }]}
                onPress={handleAutoDiscover}
                disabled={isScanning}
                activeOpacity={0.85}
              >
                {isScanning ? (
                  <ActivityIndicator color="#091A30" size="small" />
                ) : (
                  <Sparkles color="#091A30" size={20} />
                )}
                <Text style={styles.bigScanButtonText}>
                  {isScanning ? 'ĐANG DÒ TÌM MÁY CHỦ TRONG MẠNG...' : 'DÒ TÌM & KẾT NỐI TỰ ĐỘNG (LAN / WI-FI)'}
                </Text>
              </TouchableOpacity>

              {/* Tiến trình quét */}
              {isScanning && scanProgress ? (
                <View style={styles.progressContainer}>
                  <ActivityIndicator color="#96C4FF" size="small" />
                  <Text style={styles.progressLabel}>{scanProgress}</Text>
                </View>
              ) : null}

              {/* Kết quả quét */}
              {scanResult ? (
                <View
                  style={[
                    styles.resultContainer,
                    scanResult.success ? styles.resultSuccess : styles.resultError,
                  ]}
                >
                  {scanResult.success ? (
                    <CheckCircle2 color="#10B981" size={18} />
                  ) : (
                    <AlertCircle color="#EF4444" size={18} />
                  )}
                  <Text
                    style={[
                      styles.resultLabel,
                      { color: scanResult.success ? '#10B981' : '#EF4444' },
                    ]}
                  >
                    {scanResult.message}
                  </Text>
                </View>
              ) : null}

              {/* Nhóm phím tắt kiểm thử / Nhà phát triển (chỉ hiển thị khi debug/development) */}
              {!isProduction && (
                <View style={styles.debugPresetWrapper}>
                  <Text style={styles.debugPresetTitle}>KẾT NỐI EXPO GO</Text>
                  <View style={styles.presetRow}>
                    <TouchableOpacity style={styles.presetButton} onPress={handleUseExpoHost} disabled={isScanning}>
                      <Globe color={Theme.colors.onSurfaceVariant} size={14} />
                      <Text style={styles.presetButtonText}>Dùng cấu hình Expo Go</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              )}
            </View>

            {/* ── MỤC 2: THIẾT LẬP KẾT NỐI SERVER & PING ── */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Server color="#96C4FF" size={18} />
                <Text style={styles.sectionTitle}>ĐỊA CHỈ MÁY CHỦ (ADMIN SERVER)</Text>
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>SERVER URL (PORT 5000 HOẶC PORT 80)</Text>
                <View style={styles.inputWithActionRow}>
                  <TextInput
                    style={[styles.input, { flex: 1 }]}
                    value={config.adminUrl}
                    onChangeText={(text) => setConfig({ ...config, adminUrl: text })}
                    placeholder="http://192.168.1.x:5000"
                    placeholderTextColor="#4A4A5F"
                    autoCapitalize="none"
                    autoCorrect={false}
                  />
                  <TouchableOpacity
                    style={[styles.pingButton, { opacity: isTestingPing ? 0.6 : 1 }]}
                    onPress={handleTestConnection}
                    disabled={isTestingPing}
                  >
                    {isTestingPing ? (
                      <ActivityIndicator color="#091A30" size="small" />
                    ) : (
                      <RefreshCw color="#091A30" size={14} />
                    )}
                    <Text style={styles.pingButtonText}>KIỂM TRA</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {/* Thông báo Ping Result */}
              {pingResult ? (
                <View
                  style={[
                    styles.resultContainer,
                    pingResult.success ? styles.resultSuccess : styles.resultError,
                  ]}
                >
                  {pingResult.success ? (
                    <CheckCircle2 color="#10B981" size={16} />
                  ) : (
                    <AlertCircle color="#EF4444" size={16} />
                  )}
                  <Text
                    style={[
                      styles.resultLabel,
                      { color: pingResult.success ? '#10B981' : '#EF4444', fontSize: 12 },
                    ]}
                  >
                    {pingResult.message}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* ── MỤC 3: ĐỊNH DANH & XÁC THỰC THIẾT BỊ ── */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <ShieldCheck color="#10B981" size={18} />
                <Text style={[styles.sectionTitle, { color: '#10B981' }]}>
                  ĐỊNH DANH & XÁC THỰC KIOSK
                </Text>
              </View>

              <View style={styles.inputRow}>
                <View style={[styles.inputGroup, styles.column]}>
                  <Text style={styles.inputLabel}>MÃ KIOSK (TERMINAL ID)</Text>
                  <TextInput
                    style={styles.input}
                    value={config.terminalId}
                    onChangeText={(text) => setConfig({ ...config, terminalId: text })}
                    placeholder="CAM-042"
                    placeholderTextColor="#4A4A5F"
                  />
                </View>

                <View style={[styles.inputGroup, styles.column]}>
                  <Text style={styles.inputLabel}>VỊ TRÍ LẮP ĐẶT</Text>
                  <TextInput
                    style={styles.input}
                    value={config.location || ''}
                    onChangeText={(text) => setConfig({ ...config, location: text })}
                    placeholder="Cổng 1, Sảnh chính..."
                    placeholderTextColor="#4A4A5F"
                  />
                </View>
              </View>

              <Text style={styles.sectionDescription}>
                Gửi định danh an toàn đến Admin Portal để được phê duyệt truy cập vào hệ thống chấm công.
              </Text>

              {/* Nút yêu cầu truy cập & nhận Token */}
              <TouchableOpacity
                style={[
                  styles.authActionButton,
                  hasToken && styles.authActionButtonSuccess,
                  { opacity: isRequesting ? 0.6 : 1 },
                ]}
                onPress={handleRequestAccess}
                disabled={isRequesting}
                activeOpacity={0.85}
              >
                {isRequesting ? (
                  <ActivityIndicator color="#091A30" size="small" />
                ) : hasToken ? (
                  <Check color="#091A30" size={18} strokeWidth={3} />
                ) : (
                  <ShieldCheck color="#091A30" size={18} />
                )}
                <Text style={styles.authActionButtonText}>
                  {isRequesting
                    ? 'ĐANG GỬI XÁC THỰC...'
                    : hasToken
                    ? 'THIẾT BỊ ĐÃ XÁC THỰC (BẤM ĐỂ LẤY LẠI TOKEN)'
                    : 'GỬI YÊU CẦU & XÁC THỰC KIOSK'}
                </Text>
              </TouchableOpacity>
            </View>

            {/* ── MỤC 4: CẤU HÌNH CAMERA ĐIỂM DANH ── */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Camera color="#96C4FF" size={18} />
                <Text style={styles.sectionTitle}>CAMERA ĐIỂM DANH</Text>
              </View>

              <Text style={styles.sectionDescription}>
                Chọn camera trước (selfie) hoặc camera sau phù hợp với vị trí và hướng lắp đặt máy Kiosk.
              </Text>

              <View style={styles.cameraSwitchRow}>
                <TouchableOpacity
                  style={[
                    styles.cameraSwitchOption,
                    config.cameraFacing !== 'back' && styles.cameraSwitchActive,
                  ]}
                  onPress={() => setConfig({ ...config, cameraFacing: 'front' })}
                >
                  <Text
                    style={[
                      styles.cameraSwitchText,
                      config.cameraFacing !== 'back' && styles.cameraSwitchTextActive,
                    ]}
                  >
                    CAMERA TRƯỚC (SELFIE)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.cameraSwitchOption,
                    config.cameraFacing === 'back' && styles.cameraSwitchActive,
                  ]}
                  onPress={() => setConfig({ ...config, cameraFacing: 'back' })}
                >
                  <Text
                    style={[
                      styles.cameraSwitchText,
                      config.cameraFacing === 'back' && styles.cameraSwitchTextActive,
                    ]}
                  >
                    CAMERA SAU
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* ── MỤC 4.2: CHẾ ĐỘ STREAM VIDEO (GIÁM SÁT TỪ XA) ── */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Camera color="#06B6D4" size={18} />
                <Text style={styles.sectionTitle}>CHẾ ĐỘ STREAM GIÁM SÁT TỪ XA</Text>
              </View>
              <Text style={styles.sectionDescription}>
                Kiểm soát truyền luồng hình ảnh về Admin Portal. Mặc định “Tự động” giúp màn hình Kiosk mượt mà, hoàn toàn không bị chớp nháy.
              </Text>
              <View style={styles.cameraSwitchContainer}>
                <TouchableOpacity
                  style={[
                    styles.cameraSwitchOption,
                    (config.streamMode || 'auto') === 'auto' && styles.cameraSwitchActive,
                  ]}
                  onPress={() => setConfig({ ...config, streamMode: 'auto' })}
                >
                  <Text
                    style={[
                      styles.cameraSwitchText,
                      (config.streamMode || 'auto') === 'auto' && styles.cameraSwitchTextActive,
                    ]}
                  >
                    TỰ ĐỘNG (KHI ADMIN XEM)
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.cameraSwitchOption,
                    config.streamMode === 'off' && styles.cameraSwitchActive,
                  ]}
                  onPress={() => setConfig({ ...config, streamMode: 'off' })}
                >
                  <Text
                    style={[
                      styles.cameraSwitchText,
                      config.streamMode === 'off' && styles.cameraSwitchTextActive,
                    ]}
                  >
                    TẮT HẲN STREAM
                  </Text>
                </TouchableOpacity>
              </View>
            </View>

            {/* ── MỤC 5: ĐĂNG KÝ KHUÔN MẶT NHÂN VIÊN MỚI ── */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <Fingerprint color="#10B981" size={18} />
                <Text style={[styles.sectionTitle, { color: '#10B981' }]}>
                  ĐĂNG KÝ SINH TRẮC HỌC (BIOMETRIC)
                </Text>
              </View>

              <Text style={styles.sectionDescription}>
                Chụp ảnh mẫu khuôn mặt để bổ sung dữ liệu sinh trắc học cho nhân viên mới chưa có mặt trong hệ thống.
              </Text>

              <TouchableOpacity
                style={styles.enrollButton}
                onPress={() => onStartRegistration(config)}
                activeOpacity={0.85}
              >
                <Fingerprint color="#091A30" size={20} />
                <Text style={styles.enrollButtonText}>BẮT ĐẦU ĐĂNG KÝ NHÂN VIÊN MỚI</Text>
              </TouchableOpacity>
            </View>

            {/* ── MỤC 6: CẤU HÌNH NÂNG CAO (ADVANCED TOGGLE) ── */}
            <View style={styles.section}>
              <TouchableOpacity
                style={styles.advancedToggleHeader}
                onPress={() => setShowAdvanced(!showAdvanced)}
              >
                <View style={styles.advancedToggleLeft}>
                  <Sliders color={Theme.colors.onSurfaceVariant} size={16} />
                  <Text style={styles.advancedToggleTitle}>CẤU HÌNH DỊCH VỤ NÂNG CAO</Text>
                </View>
                {showAdvanced ? (
                  <ChevronUp color={Theme.colors.onSurfaceVariant} size={18} />
                ) : (
                  <ChevronDown color={Theme.colors.onSurfaceVariant} size={18} />
                )}
              </TouchableOpacity>

              {showAdvanced && (
                <View style={styles.advancedContent}>
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>AI SERVICE URL (PORT 8000)</Text>
                    <TextInput
                      style={styles.input}
                      value={config.aiServiceUrl}
                      onChangeText={(text) => setConfig({ ...config, aiServiceUrl: text })}
                      placeholder="http://192.168.1.x:8000"
                      placeholderTextColor="#4A4A5F"
                      autoCapitalize="none"
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>ATTENDANCE SERVICE URL (PORT 5001)</Text>
                    <TextInput
                      style={styles.input}
                      value={config.attendanceUrl}
                      onChangeText={(text) => setConfig({ ...config, attendanceUrl: text })}
                      placeholder="http://192.168.1.x:5001/api"
                      placeholderTextColor="#4A4A5F"
                      autoCapitalize="none"
                    />
                  </View>

                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>AI API KEY (NẾU CÓ)</Text>
                    <TextInput
                      style={styles.input}
                      value={config.aiApiKey || ''}
                      onChangeText={(text) => setConfig({ ...config, aiApiKey: text })}
                      placeholder="Tùy chọn"
                      placeholderTextColor="#4A4A5F"
                      secureTextEntry
                    />
                  </View>
                </View>
              )}
            </View>
          </ScrollView>

          {/* Footer Action */}
          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.saveBtn}
              onPress={handleSave}
              activeOpacity={0.85}
            >
              <Save color="#FFFFFF" size={20} />
              <Text style={styles.saveBtnText}>LƯU CẤU HÌNH & ÁP DỤNG</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(2, 11, 29, 0.76)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 10,
  },
  modalContent: {
    width: '100%',
    maxWidth: 620,
    maxHeight: '94%',
    backgroundColor: '#0D203B',
    borderWidth: 1,
    borderColor: '#3B587D',
    borderRadius: 18,
    overflow: 'hidden',
    ...Glows.cyan,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.08)',
    backgroundColor: '#102B50',
    gap: 8,
  },
  headerTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    flex: 1,
  },
  headerIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(128, 183, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: 0,
  },
  headerSubtext: {
    color: '#BED0E6',
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  closeBtn: {
    padding: 9,
    borderRadius: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
  },
  deviceStatusBar: {
    flexDirection: 'row',
    backgroundColor: '#162F50',
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.06)',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  statusCol: {
    flex: 1,
    alignItems: 'flex-start',
  },
  statusDivider: {
    width: 1,
    height: 24,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    marginHorizontal: 6,
  },
  statusLabel: {
    fontSize: 10,
    color: '#AFC3DE',
    fontWeight: '600',
    marginBottom: 5,
    letterSpacing: 0.1,
  },
  statusValue: {
    fontSize: 12,
    color: '#F1F5F9',
    fontWeight: '700',
  },
  tokenStatusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  tokenStatusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  tokenStatusText: {
    fontSize: 11,
    fontWeight: '700',
    flexShrink: 1,
  },
  scrollContent: {
    padding: 14,
    gap: 20,
  },
  section: {
    gap: 12,
  },
  primaryDiscoveryCard: {
    backgroundColor: 'rgba(128, 183, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.35)',
    borderRadius: 14,
    padding: 12,
    gap: 12,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 0,
  },
  sectionTitle: {
    color: '#F1F5F9',
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.15,
    flexShrink: 1,
    lineHeight: 20,
  },
  sectionDescription: {
    color: '#BED0E6',
    fontSize: 13,
    lineHeight: 19,
  },
  bigScanButton: {
    backgroundColor: '#96C4FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 11,
    gap: 8,
    ...Glows.cyan,
    minHeight: 46,
  },
  bigScanButtonText: {
    color: '#091A30',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 0.1,
    flexShrink: 1,
    textAlign: 'center',
    lineHeight: 18,
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#162F50',
    padding: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.3)',
  },
  progressLabel: {
    color: '#96C4FF',
    fontSize: 12,
    fontFamily: 'monospace',
    flex: 1,
  },
  resultContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 6,
    borderWidth: 1,
  },
  resultSuccess: {
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    borderColor: 'rgba(16, 185, 129, 0.35)',
  },
  resultError: {
    backgroundColor: 'rgba(239, 68, 68, 0.12)',
    borderColor: 'rgba(239, 68, 68, 0.35)',
  },
  resultLabel: {
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
    lineHeight: 16,
  },
  debugPresetWrapper: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    paddingTop: 12,
    gap: 8,
  },
  debugPresetTitle: {
    fontSize: 12,
    color: '#AFC3DE',
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: '#162F50',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: 42,
  },
  presetButtonText: {
    color: '#E0EDFF',
    fontSize: 13,
    fontWeight: '600',
  },
  column: {
    flexGrow: 1,
    flexBasis: 170,
  },
  inputGroup: {
    gap: 6,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
    alignItems: 'flex-end',
  },
  inputLabel: {
    color: '#BED0E6',
    fontSize: 12,
    fontWeight: '600',
    letterSpacing: 0.1,
  },
  input: {
    backgroundColor: '#162F50',
    borderWidth: 1,
    borderColor: '#426081',
    borderRadius: 10,
    color: '#FFF',
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    minHeight: 46,
  },
  inputWithActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  pingButton: {
    backgroundColor: '#96C4FF',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: 10,
    gap: 6,
  },
  pingButtonText: {
    color: '#091A30',
    fontWeight: '800',
    fontSize: 11,
    letterSpacing: 0.5,
  },
  authActionButton: {
    backgroundColor: '#F59E0B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 11,
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  authActionButtonSuccess: {
    backgroundColor: '#10B981',
  },
  authActionButtonText: {
    color: '#091A30',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 0.1,
    flexShrink: 1,
    textAlign: 'center',
    lineHeight: 18,
  },
  cameraSwitchRow: {
    flexDirection: 'row',
    backgroundColor: '#162F50',
    borderRadius: 11,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    overflow: 'hidden',
  },
  cameraSwitchOption: {
    flex: 1,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraSwitchActive: {
    backgroundColor: 'rgba(128, 183, 255, 0.18)',
    borderWidth: 1,
    borderColor: '#96C4FF',
  },
  cameraSwitchText: {
    color: '#AFC3DE',
    fontSize: 12,
    fontWeight: '700',
    textAlign: 'center',
  },
  cameraSwitchTextActive: {
    color: '#96C4FF',
    fontWeight: '700',
  },
  enrollButton: {
    backgroundColor: '#10B981',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 11,
    gap: 8,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  enrollButtonText: {
    color: '#091A30',
    fontWeight: '700',
    fontSize: 13,
    letterSpacing: 0.1,
    flexShrink: 1,
    textAlign: 'center',
    lineHeight: 18,
  },
  advancedToggleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#162F50',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  advancedToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  advancedToggleTitle: {
    color: '#BED0E6',
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.1,
    flexShrink: 1,
  },
  advancedContent: {
    backgroundColor: '#0B1D37',
    padding: 14,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
    gap: 12,
    marginTop: 6,
  },
  footer: {
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.08)',
    backgroundColor: '#102B50',
  },
  saveBtn: {
    backgroundColor: '#215FE0',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 11,
    gap: 8,
    ...Glows.cyan,
    paddingHorizontal: 12,
    minHeight: 46,
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
    letterSpacing: 0.1,
    flexShrink: 1,
    textAlign: 'center',
    lineHeight: 18,
  },
});
