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
  Alert,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { colors } from '../theme';

function formatDateInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (isNaN(date.getTime())) return String(value).slice(0, 10);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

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
  const [checkInTime, setCheckInTime] = useState('08:00');
  const [checkOutTime, setCheckOutTime] = useState('17:00');
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (initialAttendance?.work_date) {
      setWorkDate(formatDateInput(initialAttendance.work_date));
    } else {
      setWorkDate(formatDateInput(new Date()));
    }

    if (initialAttendance?.check_in) {
      const ci = new Date(initialAttendance.check_in);
      setCheckInTime(`${String(ci.getHours()).padStart(2, '0')}:${String(ci.getMinutes()).padStart(2, '0')}`);
    } else {
      setCheckInTime('08:00');
    }

    if (initialAttendance?.check_out) {
      const co = new Date(initialAttendance.check_out);
      setCheckOutTime(`${String(co.getHours()).padStart(2, '0')}:${String(co.getMinutes()).padStart(2, '0')}`);
    } else {
      setCheckOutTime('17:00');
    }

    setReason('');
    setEvidence('');
  }, [initialAttendance, visible]);

  const handleSave = async () => {
    if (!workDate) {
      Alert.alert('Thiếu ngày', 'Vui lòng nhập ngày cần báo sai công.');
      return;
    }
    if (!reason.trim()) {
      Alert.alert('Thiếu lý do', 'Vui lòng nhập lý do giải trình báo sai công.');
      return;
    }

    let proposedIn = null;
    let proposedOut = null;
    if (checkInTime) {
      proposedIn = new Date(`${workDate}T${checkInTime}:00`).toISOString();
    }
    if (checkOutTime) {
      proposedOut = new Date(`${workDate}T${checkOutTime}:00`).toISOString();
    }

    setSaving(true);
    try {
      await onSave({
        attendance_id: initialAttendance?._id || null,
        work_date: workDate,
        dispute_type: disputeType,
        proposed_check_in: proposedIn,
        proposed_check_out: proposedOut,
        reason: reason.trim(),
        evidence: evidence.trim(),
      });
      onClose();
    } catch (err) {
      Alert.alert('Lỗi gửi báo sai công', err.message || 'Không thể gửi báo sai công');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modalBackdrop, isTabletOrWeb && styles.modalBackdropCenter]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.keyboardView, isTabletOrWeb && styles.keyboardViewCenter]}
        >
          <View style={[styles.modalCard, isTabletOrWeb && styles.modalCardCenter, { maxHeight: height * 0.88 }]}>
            <View style={styles.header}>
              <Text style={styles.title}>Báo sai dữ liệu chấm công</Text>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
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
                  placeholderTextColor="#94A3B8"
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

              <View style={[styles.twoCols, isSmallScreen && styles.twoColsStack]}>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Giờ vào đúng (HH:mm)</Text>
                  <TextInput
                    style={styles.input}
                    value={checkInTime}
                    onChangeText={setCheckInTime}
                    placeholder="08:00"
                    placeholderTextColor="#94A3B8"
                  />
                </View>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Giờ ra đúng (HH:mm)</Text>
                  <TextInput
                    style={styles.input}
                    value={checkOutTime}
                    onChangeText={setCheckOutTime}
                    placeholder="17:00"
                    placeholderTextColor="#94A3B8"
                  />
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
                  placeholderTextColor="#94A3B8"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Minh chứng / Người xác nhận</Text>
                <TextInput
                  style={styles.input}
                  value={evidence}
                  onChangeText={setEvidence}
                  placeholder="Ví dụ: Có tổ trưởng ca A xác nhận..."
                  placeholderTextColor="#94A3B8"
                />
              </View>
            </ScrollView>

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
    borderRadius: 22,
    padding: 20,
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
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  closeBtn: {
    padding: 6,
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
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 16,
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
  },
  twoColsStack: {
    flexDirection: 'column',
    gap: 0,
  },
  inputWrap: {
    marginBottom: 12,
  },
  label: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.muted,
    marginBottom: 5,
  },
  input: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.text,
    backgroundColor: colors.surface,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    justifyContent: 'flex-end',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    color: colors.primary,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
