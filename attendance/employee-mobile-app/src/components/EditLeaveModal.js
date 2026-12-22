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

export default function EditLeaveModal({ visible, item, onClose, onSave }) {
  const { width, height } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;
  const isSmallScreen = width < 360;

  const [type, setType] = useState('Annual');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [totalDays, setTotalDays] = useState('1');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (item) {
      setType(item.type || 'Annual');
      setStartDate(formatDateInput(item.start_date));
      setEndDate(formatDateInput(item.end_date));
      setTotalDays(String(item.total_days || '1'));
      setReason(item.reason || '');
    }
  }, [item, visible]);

  const handleSave = async () => {
    if (!startDate || !endDate) {
      Alert.alert('Thiếu ngày', 'Vui lòng nhập ngày bắt đầu và kết thúc.');
      return;
    }
    if (!totalDays || isNaN(Number(totalDays)) || Number(totalDays) <= 0) {
      Alert.alert('Số ngày không hợp lệ', 'Vui lòng nhập số ngày nghỉ hợp lệ.');
      return;
    }

    setSaving(true);
    try {
      await onSave(item._id, {
        type,
        start_date: startDate,
        end_date: endDate,
        total_days: Number(totalDays),
        reason: reason.trim(),
      });
      onClose();
    } catch (err) {
      Alert.alert('Lỗi cập nhật', err.message || 'Không thể cập nhật đơn nghỉ phép');
    } finally {
      setSaving(false);
    }
  };

  const types = ['Annual', 'Sick', 'Unpaid'];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modalBackdrop, isTabletOrWeb && styles.modalBackdropCenter]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.keyboardView, isTabletOrWeb && styles.keyboardViewCenter]}
        >
          <View style={[styles.modalCard, isTabletOrWeb && styles.modalCardCenter, { maxHeight: height * 0.88 }]}>
            <View style={styles.header}>
              <Text style={styles.title}>Chỉnh sửa đơn xin nghỉ phép</Text>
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
                <Text style={styles.label}>Loại nghỉ phép</Text>
                <View style={styles.segmented}>
                  {types.map((opt) => (
                    <TouchableOpacity
                      key={opt}
                      style={[styles.segmentBtn, type === opt && styles.segmentBtnActive]}
                      onPress={() => setType(opt)}
                    >
                      <Text style={[styles.segmentText, type === opt && styles.segmentTextActive]}>
                        {opt === 'Annual' ? 'Phép năm' : opt === 'Sick' ? 'Nghỉ ốm' : 'Không lương'}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={[styles.twoCols, isSmallScreen && styles.twoColsStack]}>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Từ ngày (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.input}
                    value={startDate}
                    onChangeText={setStartDate}
                    placeholder="2026-11-10"
                    placeholderTextColor="#64748B"
                  />
                </View>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Đến ngày (YYYY-MM-DD)</Text>
                  <TextInput
                    style={styles.input}
                    value={endDate}
                    onChangeText={setEndDate}
                    placeholder="2026-11-11"
                    placeholderTextColor="#64748B"
                  />
                </View>
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Số ngày nghỉ</Text>
                <TextInput
                  style={styles.input}
                  value={totalDays}
                  onChangeText={setTotalDays}
                  keyboardType="decimal-pad"
                  placeholder="1"
                  placeholderTextColor="#64748B"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Lý do</Text>
                <TextInput
                  style={[styles.input, { minHeight: 65 }]}
                  value={reason}
                  onChangeText={setReason}
                  multiline
                  placeholder="Nhập lý do xin nghỉ phép..."
                  placeholderTextColor="#64748B"
                />
              </View>
            </ScrollView>

            <View style={styles.actions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.secondaryBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Cập nhật đơn</Text>}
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
  segmented: {
    flexDirection: 'row',
    backgroundColor: colors.purpleSoft,
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: colors.card,
  },
  segmentText: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: colors.primary,
    fontWeight: '700',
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
