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

export default function EditProfileModal({ visible, employee, onClose, onSave }) {
  const { width, height } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;
  const isSmallScreen = width < 360;

  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [currentAddress, setCurrentAddress] = useState('');
  const [permanentAddress, setPermanentAddress] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (employee) {
      setPhone(employee.contact?.phone || employee.phone || '');
      setEmail(employee.contact?.email || employee.email || '');
      setCurrentAddress(employee.contact?.current_address || '');
      setPermanentAddress(employee.contact?.permanent_address || '');
    }
  }, [employee, visible]);

  const handleSave = async () => {
    if (phone && !/^(\+84|0)[3-9]\d{8}$/.test(phone.trim())) {
      Alert.alert('Số điện thoại không hợp lệ', 'Vui lòng nhập đúng định dạng số điện thoại Việt Nam (ví dụ 0912345678).');
      return;
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      Alert.alert('Email không hợp lệ', 'Vui lòng nhập đúng định dạng email.');
      return;
    }

    setSaving(true);
    try {
      await onSave({
        phone: phone.trim(),
        email: email.trim().toLowerCase(),
        current_address: currentAddress.trim(),
        permanent_address: permanentAddress.trim(),
      });
      onClose();
    } catch (err) {
      Alert.alert('Lỗi cập nhật', err.message || 'Không thể cập nhật hồ sơ');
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
              <Text style={styles.title}>Chỉnh sửa thông tin liên hệ</Text>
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
              <View style={[styles.inputRow, isSmallScreen && styles.inputRowStack]}>
                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Số điện thoại</Text>
                  <TextInput
                    style={styles.input}
                    value={phone}
                    onChangeText={setPhone}
                    keyboardType="phone-pad"
                    placeholder="0912345678"
                    placeholderTextColor="#64748B"
                  />
                </View>

                <View style={[styles.inputWrap, { flex: 1 }]}>
                  <Text style={styles.label}>Email liên hệ</Text>
                  <TextInput
                    style={styles.input}
                    value={email}
                    onChangeText={setEmail}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    placeholder="user@example.com"
                    placeholderTextColor="#64748B"
                  />
                </View>
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Địa chỉ hiện tại</Text>
                <TextInput
                  style={styles.input}
                  value={currentAddress}
                  onChangeText={setCurrentAddress}
                  placeholder="Số nhà, đường, phường, quận..."
                  placeholderTextColor="#64748B"
                />
              </View>

              <View style={styles.inputWrap}>
                <Text style={styles.label}>Địa chỉ thường trú</Text>
                <TextInput
                  style={styles.input}
                  value={permanentAddress}
                  onChangeText={setPermanentAddress}
                  placeholder="Theo CCCD / hộ khẩu..."
                  placeholderTextColor="#64748B"
                />
              </View>
            </ScrollView>

            <View style={styles.actions}>
              <TouchableOpacity style={styles.secondaryBtn} onPress={onClose} disabled={saving}>
                <Text style={styles.secondaryBtnText}>Hủy</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.primaryBtn} onPress={handleSave} disabled={saving}>
                {saving ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Lưu thay đổi</Text>}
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
  inputRow: {
    flexDirection: 'row',
    gap: 10,
  },
  inputRowStack: {
    flexDirection: 'column',
    gap: 0,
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
