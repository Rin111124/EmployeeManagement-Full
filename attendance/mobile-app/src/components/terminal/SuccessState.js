import React, { useEffect, useState } from 'react';
import { StyleSheet, View, Text, Animated, TouchableOpacity, useWindowDimensions } from 'react-native';
import { Check, CheckCircle2, User, Clock, ShieldCheck } from 'lucide-react-native';

export default function SuccessState({ employee, onReset }) {
  const { width, height } = useWindowDimensions();
  const [scaleAnim] = useState(() => new Animated.Value(0.7));
  const [opacityAnim] = useState(() => new Animated.Value(0));

  const isLandscape = width > height;
  const minOvalHeight = height < 500 ? 130 : 170;
  const targetOvalHeight = Math.min(Math.max(height * (isLandscape ? 0.30 : 0.34), minOvalHeight), 270);
  const targetOvalWidth = Math.min(targetOvalHeight * 0.74, width * 0.70);

  useEffect(() => {
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 65,
        friction: 8,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 300,
        useNativeDriver: true,
      }),
    ]).start();

    // Auto reset to idle screen after 2.8 seconds
    const timer = setTimeout(() => {
      onReset();
    }, 2800);

    return () => clearTimeout(timer);
  }, [onReset, scaleAnim, opacityAnim]);

  const now = new Date();
  const timeString = now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const dateString = now.toLocaleDateString('vi-VN', { weekday: 'short', day: '2-digit', month: '2-digit' });

  return (
    <TouchableOpacity style={styles.container} activeOpacity={1} onPress={onReset}>
      {/* Success Oval Target Guide */}
      <View style={styles.faceGuideArea}>
        <View 
          style={[
            styles.ovalFrame,
            {
              width: targetOvalWidth,
              height: targetOvalHeight,
              borderRadius: targetOvalWidth / 2,
            }
          ]}
        >
          <Animated.View style={[styles.checkCircleLarge, { transform: [{ scale: scaleAnim }] }]}>
            <Check color="#FFFFFF" size={42} strokeWidth={3.5} />
          </Animated.View>
        </View>
      </View>

      {/* Modern Glassmorphic Result Card (Clamped max-width) */}
      <View style={styles.resultCardWrapper}>
        <Animated.View 
          style={[
            styles.resultCard,
            { 
              width: Math.min(width * 0.88, 400),
              opacity: opacityAnim,
              transform: [{ scale: scaleAnim }]
            }
          ]}
        >
          <View style={styles.statusHeader}>
            <ShieldCheck color="#10B981" size={17} />
            <Text style={styles.statusHeaderText}>{employee?.statusLabel || 'ĐIỂM DANH THÀNH CÔNG'}</Text>
          </View>

          <Text style={styles.employeeName} numberOfLines={1}>
            {employee?.full_name || employee?.message || 'Nhân viên'}
          </Text>

          <View style={styles.detailsRow}>
            {employee?.employee_id && (
              <View style={styles.detailBadge}>
                <User color="#BED0E6" size={13} />
                <Text style={styles.detailText}>{employee.employee_id}</Text>
              </View>
            )}

            <View style={styles.detailBadge}>
              <Clock color="#BED0E6" size={13} />
              <Text style={styles.detailText}>{timeString} • {dateString}</Text>
            </View>
          </View>

          <View style={styles.recordedBanner}>
            <CheckCircle2 color="#10B981" size={15} />
            <Text style={styles.recordedText}>Đã lưu trữ dữ liệu điểm danh</Text>
          </View>
        </Animated.View>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  faceGuideArea: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ovalFrame: {
    borderWidth: 3,
    borderColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.25,
    shadowRadius: 24,
    elevation: 8,
  },
  checkCircleLarge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.6,
    shadowRadius: 16,
    elevation: 10,
  },
  resultCardWrapper: {
    width: '100%',
    alignItems: 'center',
    paddingBottom: 20,
  },
  resultCard: {
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    borderRadius: 18,
    paddingVertical: 16,
    paddingHorizontal: 20,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
    alignItems: 'center',
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
  },
  statusHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  statusHeaderText: {
    color: '#6EE7B7',
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 1,
  },
  employeeName: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '700',
    textAlign: 'center',
    letterSpacing: 0.3,
    marginBottom: 8,
  },
  detailsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
    justifyContent: 'center',
    marginBottom: 10,
  },
  detailBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.06)',
  },
  detailText: {
    color: '#E3EDFA',
    fontSize: 13,
    fontWeight: '600',
  },
  recordedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(16, 185, 129, 0.12)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.25)',
  },
  recordedText: {
    color: '#86EFCA',
    fontSize: 12,
    fontWeight: '700',
  },
});
