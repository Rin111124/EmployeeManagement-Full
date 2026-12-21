import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { colors } from '../theme';

import { vietnamDay, vietnamClock, disputeTimes } from '../utils/disputeTimes.mjs';

const DISPUTE_TYPES = [
  { key: 'wrong_time', label: 'Sai giờ' },
  { key: 'missing_check_in', label: 'Quên vào' },
  { key: 'missing_check_out', label: 'Quên ra' },
  { key: 'device_error', label: 'Lỗi Kiosk' },
  { key: 'other', label: 'Khác' },
];

export default function AttendanceDisputeModal({ visible, initialAttendance, onClose, onSave }) {
  const { width, height } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;
  const isSmallScreen = width < 360;

  const [workDate, setWorkDate] = useState('');
  const [disputeType, setDisputeType] = useState('wrong_time');
  const [nextDay, setNextDay] = useState(false);
  const [checkInTime, setCheckInTime] = useState('');
  const [checkOutTime, setCheckOutTime] = useState('');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    const day = vietnamDay(initialAttendance?.work_date || new Date());
    setWorkDate(day);
    setCheckInTime(vietnamClock(initialAttendance?.check_in));
    setCheckOutTime(vietnamClock(initialAttendance?.check_out));
    setNextDay(Boolean(initialAttendance?.check_out && vietnamDay(initialAttendance.check_out) > day));
    setDisputeType(initialAttendance?.check_in && !initialAttendance.check_out ? 'missing_check_out' : 'wrong_time');
    setError('');
    setReason('');
    setEvidence('');
  }, [initialAttendance, visible]);

  const handleSave = async () => {
    if (!workDate) {
      setError('Vui lòng nhập ngày cần báo sai công.');
      return;
    }
    if (!reason.trim()) {
      setError('Vui lòng nhập lý do giải trình báo sai công.');
      return;
    }

    if (saving) return;
    setError('');
    setSaving(true);
    try {
      const times = disputeTimes({ workDate, checkInTime, checkOutTime, nextDay, original: initialAttendance });
      await onSave({
        ...times,
        dispute_type: disputeType,
        reason: reason.trim(),
        evidence: evidence.trim(),
      });
      onClose();
    } catch (err) {
      setError(err.status === 409 ? 'Đã có đơn đang chờ duyệt cho ngày này.' : err.message || 'Không thể gửi báo sai công');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!saving) onClose(); }}>
      <View style={[styles.modalBackdrop, isTabletOrWeb && styles.modalBackdropCenter]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.keyboardView, isTabletOrWeb && styles.keyboardViewCenter]}
        >
          <View style={[styles.modalCard, isTabletOrWeb && styles.modalCardCenter, { maxHeight: height * 0.88 }]}>
            <View style={styles.header}>
              <Text style={styles.title}>Báo sai dữ liệu chấm công</Text>
              <TouchableOpacity onPress={onClose} disabled={saving} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView
              style={styles.scroll}
              contentContainerStyle={{ paddingBottom: 10 }}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.inputWrap}>
                <Text style={styles.label}>Ngày làm việc (YYYY-MM-DD)</Text>
                <TextInput
                  style={styles.input}
                  value={workDate}
                  onChangeText={setWorkDate}
                  placeholder="2026-11-05"
                  placeholderTextColor="#64748B"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Phân loại khiếu nại</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.typeScroll}>
                  {DISPUTE_TYPES.map((item) => (
                    <TouchableOpacity
                      key={item.key}
                      style={[styles.typeChip, disputeType === item.key && styles.typeChipActive]}
                      onPress={() => setDisputeType(item.key)}
                    >
                      <Text style={[styles.typeChipText, disputeType === item.key && styles.typeChipTextActive]}>
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              <Text style={styles.label}>Nhập theo giờ Việt Nam (UTC+7)</Text>
              <View style={[styles.twoCols, isSmallScreen && styles.twoColsStack]}>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Giờ vào đúng (HH:mm)</Text>
                  <TextInput
                    style={styles.input}
                    value={checkInTime}
                    onChangeText={setCheckInTime}
                    placeholder="08:00"
                    placeholderTextColor="#64748B"
                  />
                </View>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Giờ ra đúng (HH:mm)</Text>
                  <TextInput
                    style={styles.input}
                    value={checkOutTime}
                    onChangeText={setCheckOutTime}
                    placeholder="17:00"
                    placeholderTextColor="#64748B"
                  />
                </View>
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Ngày ra ca</Text>
                <View style={styles.typeScroll}>
                  {['Cùng ngày', 'Ngày hôm sau'].map((label, index) => (
                    <TouchableOpacity key={label} accessibilityRole="radio" accessibilityState={{ checked: nextDay === Boolean(index) }}
                      onPress={() => setNextDay(Boolean(index))}
                      style={[styles.typeChip, nextDay === Boolean(index) && styles.typeChipActive]}>
                      <Text style={[styles.typeChipText, nextDay === Boolean(index) && styles.typeChipTextActive]}>{label}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>
              <View style={styles.inputWrap}>
                <Text style={styles.label}>Lý do giải trình *</Text>
                <TextInput
                  style={[styles.input, { minHeight: 65 }]}
                  value={reason}
                  onChangeText={setReason}
                  multiline
                  placeholder="Giải trình nguyên nhân sai lệch công..."
                  placeholderTextColor="#64748B"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Minh chứng / Người xác nhận</Text>
                <TextInput
                  style={styles.input}
                  value={evidence}
                  onChangeText={setEvidence}
                  placeholder="Ví dụ: Có tổ trưởng ca A xác nhận..."
                  placeholderTextColor="#64748B"
                />
              </View>
            </ScrollView>

            {!!error && <Text accessibilityRole="alert" style={{ color: '#B91C1C' }}>{error}</Text>}
            <View style={styles.actions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.secondaryBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Gửi yêu cầu</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    justifyContent: 'flex-end',
    padding: 16,
  },
  modalBackdropCenter: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  keyboardView: {
    width: '100%',
  },
  keyboardViewCenter: {
    maxWidth: 540,
    alignSelf: 'center',
  },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 16,
    width: '100%',
  },
  modalCardCenter: {
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  closeBtn: {
    padding: 6,
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
  },
  closeText: {
    fontSize: 16,
    color: colors.muted,
  },
  scroll: {
    marginBottom: 14,
  },
  typeScroll: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  typeChip: {
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: colors.purpleSoft,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  typeChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  typeChipText: {
    fontSize: 13,
    color: colors.muted,
    fontWeight: '600',
  },
  typeChipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  twoCols: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'flex-end',
  },
  twoColsStack: {
    flexDirection: 'column',
    gap: 0,
    alignItems: 'stretch',
  },
  inputWrap: {
    marginBottom: 12,
  },
  label: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 7,
  },
  input: {
    borderWidth: 1,
    borderColor: '#C6D3E4',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.surface,
    minHeight: 46,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.primary,
    fontWeight: '700',
    textAlign: 'center',
  },
  primaryBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    textAlign: 'center',
  },
});
