import React, { useState, useEffect } from 'react';
import { StyleSheet, View, Text, Animated, TouchableOpacity, useWindowDimensions } from 'react-native';
import { ScanFace, WifiOff, RefreshCw, Sparkles, ShieldAlert } from 'lucide-react-native';

export default function IdleState({ 
  onStartScan, 
  connectionStatus = 'connected', 
  isDeviceAuthorized = false,
  serverHost = '', 
  onRetryConnection,
  onOpenSettings,
  availableHeight,
}) {
  const { width, height } = useWindowDimensions();
  // Use availableHeight (after header/footer padding) if provided, else fall back to screen height
  const effectiveHeight = availableHeight && availableHeight > 0 ? availableHeight : height;
  const [time, setTime] = useState(new Date());
  const [pulseAnim] = useState(() => new Animated.Value(1));
  const [spinAnim] = useState(() => new Animated.Value(0));

  const isConnected = connectionStatus === 'connected';
  const isConnecting = connectionStatus === 'connecting';
  const isDisconnected = connectionStatus === 'disconnected';
  const isReady = isConnected && isDeviceAuthorized;
  const isUnauthorized = isConnected && !isDeviceAuthorized;

  // Responsive oval dimensions: cap at ~38% of AVAILABLE height (not full screen)
  // This leaves room for the clock section (~90px) and action card (~68px) + gaps
  const isLandscape = width > height;
  const minOvalHeight = effectiveHeight < 400 ? 110 : 140;
  const maxOvalHeight = effectiveHeight * (isLandscape ? 0.45 : 0.40);
  const targetOvalHeight = Math.min(Math.max(effectiveHeight * (isLandscape ? 0.30 : 0.34), minOvalHeight), maxOvalHeight, 240);
  const targetOvalWidth = Math.min(targetOvalHeight * 0.74, width * 0.70);

  useEffect(() => {
    const timer = setInterval(() => setTime(new Date()), 1000);

    // Soft breathing pulse animation for the face oval guide
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.03, duration: 1800, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 1800, useNativeDriver: true }),
      ])
    );
    pulseLoop.start();

    // Spin animation for connecting
    let spinLoop;
    if (isConnecting) {
      spinLoop = Animated.loop(
        Animated.timing(spinAnim, {
          toValue: 1,
          duration: 1200,
          useNativeDriver: true,
        })
      );
      spinLoop.start();
    } else {
      spinAnim.setValue(0);
    }

    return () => {
      clearInterval(timer);
      pulseLoop.stop();
      if (spinLoop) spinLoop.stop();
    };
  }, [pulseAnim, spinAnim, isConnecting]);

  const spin = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const handlePress = () => {
    if (isDisconnected) {
      if (onRetryConnection) onRetryConnection();
    } else if (isUnauthorized) {
      if (onOpenSettings) onOpenSettings();
    } else {
      if (onStartScan) onStartScan();
    }
  };

  const hours = String(time.getHours()).padStart(2, '0');
  const minutes = String(time.getMinutes()).padStart(2, '0');
  const timeString = `${hours}:${minutes}`;

  let formattedDate = '';
  try {
    formattedDate = new Intl.DateTimeFormat('vi-VN', {
      weekday: 'long',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    }).format(time);
  } catch (_e) {
    const days = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
    formattedDate = `${days[time.getDay()]}, ${time.getDate()}/${time.getMonth() + 1}/${time.getFullYear()}`;
  }

  const ovalBorderColor = isReady 
    ? 'rgba(56, 189, 248, 0.7)' // Sky blue
    : isUnauthorized
      ? 'rgba(245, 158, 11, 0.75)' // Amber
      : isConnecting 
        ? 'rgba(245, 158, 11, 0.7)' 
        : 'rgba(239, 68, 68, 0.7)'; // Red

  return (
    <View style={styles.container}>
      {/* Modern Oval Face Biometric Guide (Responsive clamping) */}
      <TouchableOpacity 
        style={styles.faceGuideArea} 
        onPress={handlePress}
        activeOpacity={0.9}
      >
        <Animated.View 
          style={[
            styles.ovalFrame, 
            { 
              width: targetOvalWidth,
              height: targetOvalHeight,
              borderRadius: targetOvalWidth / 2,
              borderColor: ovalBorderColor,
              transform: [{ scale: pulseAnim }]
            }
          ]}
        >
          {/* Subtle Corner Brackets for alignment */}
          <View style={[styles.cornerMark, styles.cornerTL, { top: targetOvalHeight * 0.1, left: targetOvalWidth * 0.05 }]} />
          <View style={[styles.cornerMark, styles.cornerTR, { top: targetOvalHeight * 0.1, right: targetOvalWidth * 0.05 }]} />
          <View style={[styles.cornerMark, styles.cornerBL, { bottom: targetOvalHeight * 0.1, left: targetOvalWidth * 0.05 }]} />
          <View style={[styles.cornerMark, styles.cornerBR, { bottom: targetOvalHeight * 0.1, right: targetOvalWidth * 0.05 }]} />

          {/* Guide Chip */}
          <View style={styles.guideChip}>
            {isUnauthorized ? (
              <ShieldAlert color="#F59E0B" size={12} />
            ) : (
              <Sparkles color="#38BDF8" size={12} />
            )}
            <Text style={[styles.guideChipText, isUnauthorized && { color: '#F59E0B' }]}>
              {isDisconnected 
                ? 'MẤT KẾT NỐI' 
                : isConnecting 
                  ? 'ĐANG ĐỒNG BỘ...' 
                  : isUnauthorized
                    ? 'KIOSK CHƯA KÍCH HOẠT'
                    : 'HƯỚNG MẶT VÀO KHUNG'}
            </Text>
          </View>
        </Animated.View>
      </TouchableOpacity>

      {/* Clock & Date Section */}
      <View style={styles.clockSection}>
        <Text style={[styles.clockTime, height < 700 && { fontSize: 36 }]}>
          {timeString}
        </Text>
        <Text style={styles.clockDate}>{formattedDate}</Text>
      </View>

      {/* Action Check-in Card (Responsive max width) */}
      <View style={styles.actionCardWrapper}>
        <TouchableOpacity 
          style={[
            styles.actionCard,
            { width: Math.min(width * 0.88, 380) },
            isDisconnected && styles.actionCardDanger,
            (isConnecting || isUnauthorized) && styles.actionCardWarning
          ]}
          onPress={handlePress}
          activeOpacity={0.8}
        >
          {isReady && (
            <>
              <View style={styles.actionIconBox}>
                <ScanFace color="#10B981" size={24} />
              </View>
              <View style={styles.actionTextBox}>
                <Text style={styles.actionTitle}>CHẠM ĐỂ ĐIỂM DANH</Text>
                <Text style={styles.actionSubtitle}>Nhận diện khuôn mặt tức thì</Text>
              </View>
            </>
          )}

          {isUnauthorized && (
            <>
              <View style={[styles.actionIconBox, { backgroundColor: 'rgba(245, 158, 11, 0.18)' }]}>
                <ShieldAlert color="#F59E0B" size={22} />
              </View>
              <View style={styles.actionTextBox}>
                <Text style={[styles.actionTitle, { color: '#F59E0B' }]}>KIOSK CHƯA KÍCH HOẠT</Text>
                <Text style={styles.actionSubtitle}>Chạm để mở Cài đặt & gửi phê duyệt</Text>
              </View>
            </>
          )}

          {isConnecting && (
            <>
              <View style={[styles.actionIconBox, { backgroundColor: 'rgba(245, 158, 11, 0.15)' }]}>
                <Animated.View style={{ transform: [{ rotate: spin }] }}>
                  <RefreshCw color="#F59E0B" size={22} />
                </Animated.View>
              </View>
              <View style={styles.actionTextBox}>
                <Text style={[styles.actionTitle, { color: '#F59E0B' }]}>ĐANG KẾT NỐI MÁY CHỦ</Text>
                <Text style={styles.actionSubtitle}>Vui lòng chờ trong giây lát...</Text>
              </View>
            </>
          )}

          {isDisconnected && (
            <>
              <View style={[styles.actionIconBox, { backgroundColor: 'rgba(239, 68, 68, 0.15)' }]}>
                <WifiOff color="#EF4444" size={22} />
              </View>
              <View style={styles.actionTextBox}>
                <Text style={[styles.actionTitle, { color: '#EF4444' }]}>MẤT KẾT NỐI MÁY CHỦ</Text>
                <Text style={styles.actionSubtitle}>Chạm vào đây để kết nối lại</Text>
              </View>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  faceGuideArea: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ovalFrame: {
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 16,
    shadowColor: '#38BDF8',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 4,
  },
  cornerMark: {
    position: 'absolute',
    width: 20,
    height: 20,
    borderColor: '#38BDF8',
  },
  cornerTL: {
    borderTopWidth: 3,
    borderLeftWidth: 3,
    borderTopLeftRadius: 6,
  },
  cornerTR: {
    borderTopWidth: 3,
    borderRightWidth: 3,
    borderTopRightRadius: 6,
  },
  cornerBL: {
    borderBottomWidth: 3,
    borderLeftWidth: 3,
    borderBottomLeftRadius: 6,
  },
  cornerBR: {
    borderBottomWidth: 3,
    borderRightWidth: 3,
    borderBottomRightRadius: 6,
  },
  guideChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.35)',
  },
  guideChipText: {
    color: '#E2E8F0',
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  clockSection: {
    alignItems: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    borderRadius: 16,
    paddingHorizontal: 20,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  clockTime: {
    color: '#FFFFFF',
    fontSize: 42,
    fontWeight: '800',
    letterSpacing: 1,
    textAlign: 'center',
  },
  clockDate: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '600',
    marginTop: 2,
    textAlign: 'center',
    textTransform: 'capitalize',
  },
  actionCardWrapper: {
    width: '100%',
    alignItems: 'center',
    paddingBottom: 8,
  },
  actionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: 'rgba(15, 23, 42, 0.92)',
    paddingVertical: 14,
    paddingHorizontal: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 14,
    elevation: 8,
  },
  actionCardWarning: {
    borderColor: 'rgba(245, 158, 11, 0.4)',
    shadowColor: '#F59E0B',
  },
  actionCardDanger: {
    borderColor: 'rgba(239, 68, 68, 0.4)',
    shadowColor: '#EF4444',
  },
  actionIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: 'rgba(16, 185, 129, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTextBox: {
    flexDirection: 'column',
    flex: 1,
  },
  actionTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  actionSubtitle: {
    color: '#94A3B8',
    fontSize: 12,
    fontWeight: '500',
    marginTop: 2,
  },
});
