import React from 'react';
import { StyleSheet, View, Text, TouchableOpacity } from 'react-native';
import { AlertCircle, ShieldAlert } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

export default function Footer({ 
  info, 
  connectionStatus = 'connected', 
  isDeviceAuthorized = false,
  onRetryConnection, 
  onOpenSettings,
  terminalState = 'IDLE' 
}) {
  const insets = useSafeAreaInsets();
  const isDisconnected = connectionStatus === 'disconnected';
  const isUnauthorized = connectionStatus === 'connected' && !isDeviceAuthorized;

  // Always show high-priority reconnection alert if disconnected
  if (isDisconnected) {
    return (
      <View 
        style={[styles.footerContainer, { bottom: Math.max(insets.bottom + 8, 14) }]}
        pointerEvents="box-none"
      >
        <TouchableOpacity 
          style={styles.alertPill}
          onPress={onRetryConnection}
          activeOpacity={0.8}
        >
          <AlertCircle color="#EF4444" size={14} />
          <Text style={styles.alertText}>
            Máy chủ mất kết nối • Chạm vào đây để kết nối lại
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  // Show authorization reminder if connected to network but kiosk is not approved yet
  if (isUnauthorized && terminalState === 'IDLE') {
    return (
      <View 
        style={[styles.footerContainer, { bottom: Math.max(insets.bottom + 8, 14) }]}
        pointerEvents="box-none"
      >
        <TouchableOpacity 
          style={[styles.alertPill, styles.unauthPill]}
          onPress={onOpenSettings}
          activeOpacity={0.8}
        >
          <ShieldAlert color="#F59E0B" size={14} />
          <Text style={[styles.alertText, { color: '#FCD34D' }]}>
            Kiosk chưa kích hoạt • Chạm để mở Cài đặt & gửi phê duyệt
          </Text>
        </TouchableOpacity>
      </View>
    );
  }

  // During active states (scanning, result, registration), hide the generic hint to never block buttons or cards
  if (terminalState !== 'IDLE') {
    return null;
  }

  return (
    <View 
      style={[styles.footerContainer, { bottom: Math.max(insets.bottom + 6, 12) }]}
      pointerEvents="box-none"
    >
      <View style={styles.hintPill}>
        <Text style={styles.hintText}>
          {info?.id ? `Thiết bị ${info.id} • Cổng ${info?.gate || '1'}` : 'Hệ thống điểm danh sinh trắc học AI'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  footerContainer: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 900,
    elevation: 30,
  },
  hintPill: {
    backgroundColor: 'rgba(15, 23, 42, 0.75)',
    paddingHorizontal: 18,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.12)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  hintText: {
    color: '#CBD5E1',
    fontSize: 12,
    fontWeight: '500',
    letterSpacing: 0.3,
  },
  alertPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.18)',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(239, 68, 68, 0.4)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  alertText: {
    color: '#F87171',
    fontSize: 12,
    fontWeight: '600',
  },
  unauthPill: {
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
});
