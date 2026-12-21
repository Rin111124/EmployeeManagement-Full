import React, { useState } from 'react';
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

const CATEGORIES = [
  { key: 'salary', label: 'Lương & Thưởng' },
  { key: 'attendance', label: 'Chấm công' },
  { key: 'workplace', label: 'Môi trường làm việc' },
  { key: 'conflict', label: 'Xung đột nội bộ' },
  { key: 'policy', label: 'Chính sách công ty' },
  { key: 'other', label: 'Khác' },
];

const PRIORITIES = [
  { key: 'low', label: 'Thấp' },
  { key: 'medium', label: 'Bình thường' },
  { key: 'high', label: 'Cao' },
  { key: 'urgent', label: 'Khẩn cấp' },
];

export default function GrievanceModal({ visible, onClose, onSave }) {
  const { width, height } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('other');
  const [priority, setPriority] = useState('medium');
  const [content, setContent] = useState('');
  const [saving, setSaving] = useState(false);

  const resetForm = () => {
    setTitle('');
    setCategory('other');
    setPriority('medium');
    setContent('');
  };

  const handleSave = async () => {
    if (!title.trim()) {
      Alert.alert('Thiếu tiêu đề', 'Vui lòng nhập tiêu đề khiếu nại.');
      return;
    }
    if (!content.trim()) {
      Alert.alert('Thiếu nội dung', 'Vui lòng nhập nội dung chi tiết.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        title: title.trim(),
        category,
        priority,
        content: content.trim(),
      });
      resetForm();
      onClose();
    } catch (err) {
      Alert.alert('Lỗi gửi khiếu nại', err.message || 'Không thể gửi khiếu nại');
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
              <Text style={styles.title}>Gửi khiếu nại & Kiến nghị</Text>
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
                <Text style={styles.label}>Tiêu đề khiếu nại *</Text>
                <TextInput
                  style={styles.input}
                  value={title}
                  onChangeText={setTitle}
                  placeholder="Ví dụ: Thắc mắc về khoản phụ cấp ca đêm..."
                  placeholderTextColor="#64748B"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Chủ đề</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
                  {CATEGORIES.map((item) => (
                    <TouchableOpacity
                      key={item.key}
                      style={[styles.chip, category === item.key && styles.chipActive]}
                      onPress={() => setCategory(item.key)}
                    >
                      <Text style={[styles.chipText, category === item.key && styles.chipTextActive]}>
                        {item.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Mức độ ưu tiên</Text>
                <View style={styles.priorityRow}>
                  {PRIORITIES.map((p) => (
                    <TouchableOpacity
                      key={p.key}
                      style={[styles.priorityBtn, priority === p.key && styles.priorityBtnActive]}
                      onPress={() => setPriority(p.key)}
                    >
                      <Text style={[styles.priorityText, priority === p.key && styles.priorityTextActive]}>
                        {p.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Nội dung chi tiết *</Text>
                <TextInput
                  style={[styles.input, { minHeight: 90 }]}
                  value={content}
                  onChangeText={setContent}
                  multiline
                  placeholder="Mô tả cụ thể sự việc, ngày xảy ra, người liên quan hoặc mong muốn giải quyết..."
                  placeholderTextColor="#64748B"
                />
              </View>
            </ScrollView>

            <View style={styles.actions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.secondaryBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Gửi khiếu nại</Text>}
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
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  chip: {
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.purpleSoft,
  },
  chipActive: {
    backgroundColor: colors.primary,
  },
  chipText: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },
  chipTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  priorityRow: {
    flexDirection: 'row',
    backgroundColor: colors.purpleSoft,
    borderRadius: 12,
    padding: 4,
    gap: 4,
  },
  priorityBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 8,
    alignItems: 'center',
  },
  priorityBtnActive: {
    backgroundColor: colors.card,
  },
  priorityText: {
    fontSize: 12,
    color: colors.muted,
    fontWeight: '600',
  },
  priorityTextActive: {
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
