import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Animated, StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from 'react-native';
import { AlertCircle, CheckCircle2, Fingerprint, User, Sparkles, X } from 'lucide-react-native';
import { attendanceApi } from '../../services/api';

const STEPS = [
  { id: 'CENTER', label: 'NHÌN THẲNG', detail: 'Vui lòng nhìn trực diện vào camera' },
  { id: 'LEFT', label: 'QUAY TRÁI', detail: 'Nghiêng mặt sang trái khoảng 30 độ' },
  { id: 'RIGHT', label: 'QUAY PHẢI', detail: 'Nghiêng mặt sang phải khoảng 30 độ' },
  { id: 'UP', label: 'HƯỚNG LÊN', detail: 'Ngước mặt lên trên một chút' },
];

const getEmployeeName = (employee) =>
  employee?.full_name || `${employee?.first_name || ''} ${employee?.last_name || ''}`.trim() || 'Nhân viên';

const getEmployeeId = (employee) => employee?.employee_code || employee?.employee_id || employee?._id || 'N/A';

export default function RegistrationState({ employee, terminalId, captureEmbedding, onCancel, onComplete }) {
  const { width, height } = useWindowDimensions();
  const [currentStep, setCurrentStep] = useState(0);
  const [progress, setProgress] = useState(0);
  const [isFinished, setIsFinished] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState(null);

  const [pulseAnim] = useState(() => new Animated.Value(1));
  const [barWidth] = useState(() => new Animated.Value(0));

  const handleFinalizeRegistration = useCallback(async () => {
    setIsSaving(true);
    setError(null);

    try {
      const employeeId = employee?._id || employee?.employee_id;
      const fullName = getEmployeeName(employee);

      if (!employeeId) {
        throw new Error('Thiếu ID nhân viên để đăng ký');
      }
      if (!captureEmbedding) {
        throw new Error('Camera không sẵn sàng để chụp');
      }

      const result = await captureEmbedding();
      const embedding = Array.isArray(result) ? result : result?.embedding;

      if (!Array.isArray(embedding) || embedding.length === 0) {
        throw new Error('Không trích xuất được vector khuôn mặt hợp lệ. Vui lòng thử lại.');
      }

      await attendanceApi.enrollFace(employeeId, fullName, embedding, terminalId);
      setIsFinished(true);
    } catch (err) {
      setError(err?.message || 'Lỗi khi lưu dữ liệu đăng ký');
    } finally {
      setIsSaving(false);
    }
  }, [captureEmbedding, employee, terminalId]);

  useEffect(() => {
    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, { toValue: 1.05, duration: 900, useNativeDriver: true }),
        Animated.timing(pulseAnim, { toValue: 1, duration: 900, useNativeDriver: true }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [pulseAnim]);

  useEffect(() => {
    if (isFinished || isSaving || error) return undefined;

    const interval = setInterval(() => {
      setProgress((prev) => {
        if (prev < 100) return prev + 5;

        if (currentStep < STEPS.length - 1) {
          setCurrentStep((step) => step + 1);
          return 0;
        }

        clearInterval(interval);
        handleFinalizeRegistration();
        return 100;
      });
    }, 100);

    return () => clearInterval(interval);
  }, [currentStep, error, handleFinalizeRegistration, isFinished, isSaving]);

  useEffect(() => {
    Animated.timing(barWidth, {
      toValue: progress,
      duration: 100,
      useNativeDriver: false,
    }).start();
  }, [barWidth, progress]);

  if (isFinished) {
    return (
      <View style={styles.container}>
        <View style={styles.cardBox}>
          <View style={[styles.statusIconBadge, { backgroundColor: 'rgba(16, 185, 129, 0.15)', borderColor: 'rgba(16, 185, 129, 0.4)' }]}>
            <CheckCircle2 color="#10B981" size={48} />
          </View>
          <Text style={[styles.cardTitle, { color: '#10B981' }]}>ĐĂNG KÝ THÀNH CÔNG</Text>
          <Text style={styles.cardDetail}>
            Nhân viên: <Text style={{ color: '#F8FAFC', fontWeight: '700' }}>{getEmployeeName(employee)}</Text>
            {'\n'}Dữ liệu biometric đã được mã hóa an toàn tại máy chấm công.
          </Text>
          <TouchableOpacity style={styles.finishBtn} onPress={onComplete} activeOpacity={0.8}>
            <Text style={styles.finishBtnText}>HOÀN TẤT</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  if (error) {
    return (
      <View style={styles.container}>
        <View style={styles.cardBox}>
          <View style={[styles.statusIconBadge, { backgroundColor: 'rgba(239, 68, 68, 0.15)', borderColor: 'rgba(239, 68, 68, 0.4)' }]}>
            <AlertCircle color="#EF4444" size={48} />
          </View>
          <Text style={[styles.cardTitle, { color: '#EF4444' }]}>LỖI ĐĂNG KÝ</Text>
          <Text style={styles.cardDetail}>{error}</Text>
          <TouchableOpacity style={[styles.finishBtn, styles.errorBtn]} onPress={onCancel} activeOpacity={0.8}>
            <Text style={styles.finishBtnText}>QUAY LẠI</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  }

  const isLandscape = width > height;
  const frameHeight = Math.min(Math.max(height * (isLandscape ? 0.30 : 0.33), 160), 250);
  const frameWidth = Math.min(frameHeight * 0.74, width * 0.68);

  return (
    <View style={styles.container}>
      {/* Employee Pill Header */}
      <View style={styles.employeeHeader}>
        <View style={styles.employeeAvatarBadge}>
          <User color="#96C4FF" size={16} />
        </View>
        <View style={styles.employeeInfoCol}>
          <Text style={styles.registeringSub}>ĐĂNG KÝ KHUÔN MẶT</Text>
          <Text style={styles.employeeNameText} numberOfLines={1}>
            {getEmployeeName(employee)} <Text style={styles.employeeIdText}>({getEmployeeId(employee)})</Text>
          </Text>
        </View>
      </View>

      {/* Modern Oval Guide Frame */}
      <View style={styles.guideFrameArea}>
        <Animated.View
          style={[
            styles.enrollOval,
            {
              width: frameWidth,
              height: frameHeight,
              borderRadius: frameWidth / 2,
              transform: [{ scale: pulseAnim }],
            },
          ]}
        >
          {/* Step Pill Overlay */}
          <View style={styles.stepBadge}>
            <Fingerprint color="#10B981" size={13} />
            <Text style={styles.stepBadgeText}>
              BƯỚC {currentStep + 1}/{STEPS.length}
            </Text>
          </View>

          {isSaving && (
            <View style={[styles.savingOverlay, { borderRadius: frameWidth / 2 }]}>
              <ActivityIndicator color="#96C4FF" size="small" />
              <Text style={styles.savingText}>Đang mã hóa & lưu trữ...</Text>
            </View>
          )}
        </Animated.View>
      </View>

      {/* Guide Instructions & Progress Bar Card */}
      <View style={[styles.instructionCard, { width: Math.min(width * 0.88, 380) }]}>
        <View style={styles.guideStepRow}>
          <Sparkles color="#96C4FF" size={15} />
          <Text style={styles.guideTitle}>{STEPS[currentStep].label}</Text>
        </View>
        <Text style={styles.guideDetail}>{STEPS[currentStep].detail}</Text>

        <View style={styles.progressContainer}>
          <View style={styles.progressBarBg}>
            <Animated.View
              style={[
                styles.progressBarFill,
                {
                  width: barWidth.interpolate({
                    inputRange: [0, 100],
                    outputRange: ['0%', '100%'],
                  }),
                },
              ]}
            />
          </View>
          <Text style={styles.percentageText}>{progress}%</Text>
        </View>

        <TouchableOpacity style={styles.cancelBtn} onPress={onCancel} activeOpacity={0.7}>
          <X color="#BED0E6" size={14} />
          <Text style={styles.cancelBtnText}>HỦY BỎ</Text>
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
    justifyContent: 'space-evenly',
    paddingVertical: 10,
    zIndex: 20,
    elevation: 20,
  },
  employeeHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(128, 183, 255, 0.3)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 6,
    elevation: 4,
  },
  employeeAvatarBadge: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(128, 183, 255, 0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  employeeInfoCol: {
    justifyContent: 'center',
  },
  registeringSub: {
    color: '#96C4FF',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  employeeNameText: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  employeeIdText: {
    color: '#BED0E6',
    fontSize: 12,
    fontWeight: '500',
  },
  guideFrameArea: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  enrollOval: {
    borderWidth: 2.5,
    borderColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'flex-start',
    paddingTop: 12,
    shadowColor: '#10B981',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 6,
  },
  stepBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(15, 23, 42, 0.85)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(16, 185, 129, 0.4)',
  },
  stepBadgeText: {
    color: '#86EFCA',
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  savingOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 25,
  },
  savingText: {
    color: '#96C4FF',
    fontSize: 12,
    fontWeight: '700',
  },
  instructionCard: {
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    alignItems: 'center',
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
  },
  guideStepRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  guideTitle: {
    color: '#F8FAFC',
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: 0.2,
    textAlign: 'center',
  },
  guideDetail: {
    color: '#BED0E6',
    fontSize: 12,
    textAlign: 'center',
  },
  progressContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    width: '100%',
    marginTop: 4,
  },
  progressBarBg: {
    flex: 1,
    height: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    borderRadius: 3,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#10B981',
    borderRadius: 3,
  },
  percentageText: {
    color: '#86EFCA',
    fontSize: 12,
    fontWeight: '700',
    minWidth: 32,
    textAlign: 'right',
  },
  cancelBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    minHeight: 38,
  },
  cancelBtnText: {
    color: '#BED0E6',
    fontSize: 12,
    fontWeight: '600',
  },
  cardBox: {
    width: '88%',
    maxWidth: 380,
    backgroundColor: 'rgba(12, 32, 59, 0.96)',
    borderRadius: 18,
    padding: 24,
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.18,
    shadowRadius: 12,
    elevation: 5,
  },
  statusIconBadge: {
    width: 80,
    height: 80,
    borderRadius: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    marginBottom: 4,
  },
  cardTitle: {
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: 0.5,
    textAlign: 'center',
  },
  cardDetail: {
    color: '#CBD5E1',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  finishBtn: {
    backgroundColor: '#215FE0',
    paddingVertical: 12,
    paddingHorizontal: 32,
    borderRadius: 12,
    marginTop: 8,
    width: '100%',
    alignItems: 'center',
    shadowColor: '#102340',
    shadowOpacity: 0.16,
  },
  finishBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 0.5,
  },
  errorBtn: {
    backgroundColor: '#EF4444',
  },
});
