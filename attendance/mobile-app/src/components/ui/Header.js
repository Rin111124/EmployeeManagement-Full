import React, { useEffect, useState } from 'react';
import { StyleSheet, View, Text, Animated, TouchableOpacity } from 'react-native';
import { ScanFace, Settings, Wifi, WifiOff, RefreshCw, Camera, ShieldAlert } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function Header({ 
  status, 
  connectionStatus = 'connected',
  isDeviceAuthorized = false,
  onRetryConnection,
  onOpenSettings,
  cameraFacing = 'front',
  onToggleCameraFacing,
}) {
  const insets = useSafeAreaInsets();
  const [pulseAnim] = useState(() => new Animated.Value(0.6));
  const [spinAnim] = useState(() => new Animated.Value(0));

  const isConnected = connectionStatus === 'connected';
  const isConnecting = connectionStatus === 'connecting';
  const isDisconnected = connectionStatus === 'disconnected';
  const isReady = isConnected && isDeviceAuthorized;
  const isUnauthorized = isConnected && !isDeviceAuthorized;

  useEffect(() => {
    // Soft pulsing animation for connection indicator
    const pulseDuration = isDisconnected ? 600 : (isConnecting || isUnauthorized) ? 900 : 1800;
    const pulseLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1, duration: pulseDuration, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: isDisconnected ? 0.2 : 0.5, duration: pulseDuration, useNativeDriver: true }),
      ])
    );
    pulseLoop.start();

    // Spinner animation for connecting status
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
      pulseLoop.stop();
      if (spinLoop) spinLoop.stop();
    };
  }, [pulseAnim, spinAnim, connectionStatus, isDisconnected, isConnecting, isUnauthorized]);

  const spin = spinAnim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '360deg'],
  });

  const statusColor = isReady 
    ? '#6EE7B7' // Emerald
    : (isConnecting || isUnauthorized)
      ? '#FFD280' // Amber
      : '#FFABB6'; // Rose

  const statusBg = isReady
    ? 'rgba(16, 185, 129, 0.12)'
    : (isConnecting || isUnauthorized)
      ? 'rgba(245, 158, 11, 0.15)'
      : 'rgba(239, 68, 68, 0.15)';

  const statusBorder = isReady
    ? 'rgba(16, 185, 129, 0.25)'
    : (isConnecting || isUnauthorized)
      ? 'rgba(245, 158, 11, 0.3)'
      : 'rgba(239, 68, 68, 0.3)';

  const displayLabel = !isConnected 
    ? (isConnecting ? 'ĐANG KẾT NỐI' : 'MẤT KẾT NỐI')
    : (!isDeviceAuthorized 
      ? 'CHƯA KÍCH HOẠT'
      : (status === 'SCANNING...' ? 'ĐANG QUÉT' : 'TRỰC TUYẾN'));

  const handleBadgePress = () => {
    if (isUnauthorized && onOpenSettings) {
      onOpenSettings();
    } else if (onRetryConnection) {
      onRetryConnection();
    }
  };

  return (
    <View style={[styles.headerContainer, { paddingTop: Math.max(insets.top + 8, 16) }]}>
      <View style={styles.header}>
        {/* Brand / Title */}
        <View style={styles.leftSection}>
          <View style={styles.logoBadge}>
            <ScanFace color="#FFFFFF" size={21} />
          </View>
          <View style={styles.titleWrapper}>
            <Text style={styles.brandTitle} numberOfLines={1}>SECURE KIOSK</Text>
            <Text style={styles.brandSubtitle} numberOfLines={1}>Điểm danh AI</Text>
          </View>
        </View>

        {/* Status & Actions */}
        <View style={styles.rightSection}>
          {/* Status Pill Badge */}
          <TouchableOpacity 
            style={[
              styles.statusBadge, 
              { backgroundColor: statusBg, borderColor: statusBorder }
            ]}
            onPress={handleBadgePress}
            activeOpacity={0.7}
          >
            {isReady && <Wifi size={13} color={statusColor} />}
            {isUnauthorized && <ShieldAlert size={13} color={statusColor} />}
            {isConnecting && (
              <Animated.View style={{ transform: [{ rotate: spin }] }}>
                <RefreshCw size={13} color={statusColor} />
              </Animated.View>
            )}
            {isDisconnected && <WifiOff size={13} color={statusColor} />}

            <Animated.View 
              style={[
                styles.statusDot, 
                { backgroundColor: statusColor, opacity: pulseAnim }
              ]} 
            />
            <Text style={[styles.statusLabel, { color: statusColor }]}>{displayLabel}</Text>
          </TouchableOpacity>

          {/* Camera Flip Button (Front <-> Back) */}
          {onToggleCameraFacing && (
            <TouchableOpacity 
              onPress={onToggleCameraFacing} 
              style={styles.cameraToggleBtn}
              activeOpacity={0.7}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
            >
              <Camera color="#96C4FF" size={18} />
            </TouchableOpacity>
          )}

          {/* Settings Button - High Contrast & Guaranteed Visible */}
          <TouchableOpacity 
            onPress={onOpenSettings} 
            style={styles.settingsBtn}
            activeOpacity={0.7}
            hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          >
            <Settings color="#96C4FF" size={20} />
          </TouchableOpacity>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  headerContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 999,
    elevation: 40,
    paddingHorizontal: 8,
    paddingBottom: 0,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(10, 30, 55, 0.97)',
    borderRadius: 16,
    paddingVertical: 6,
    paddingHorizontal: 6,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
    width: '100%',
    maxWidth: 940,
    alignSelf: 'center',
  },
  leftSection: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginRight: 4,
    flexGrow: 1,
  },
  titleWrapper: {
    justifyContent: 'center',
  },
  logoBadge: {
    width: 30,
    height: 34,
    borderRadius: 10,
    backgroundColor: '#215FE0',
    borderWidth: 0,
    borderColor: 'rgba(128, 183, 255, 0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandTitle: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0,
  },
  brandSubtitle: {
    color: '#BED0E6',
    fontSize: 11,
    fontWeight: '500',
    marginTop: 1,
  },
  rightSection: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: 4,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    flexShrink: 1,
    minHeight: 36,
    justifyContent: 'center',
  },
  statusDot: {
    width: 4,
    height: 4,
    borderRadius: 3,
  },
  statusLabel: {
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 0,
    flexShrink: 1,
    textAlign: 'center',
    lineHeight: 13,
  },
  settingsBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#1C3A60',
    borderWidth: 1,
    borderColor: '#35557D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cameraToggleBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: '#1C3A60',
    borderWidth: 1,
    borderColor: '#35557D',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
