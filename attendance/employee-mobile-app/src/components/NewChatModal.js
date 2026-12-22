import React, { useState, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
} from 'react-native';
import { Check, Search, Users, User, X } from 'lucide-react-native';
import { colors } from '../theme';

export default function NewChatModal({
  visible,
  api,
  onClose,
  onConversationCreated,
}) {
  const { width } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;

  const [mode, setMode] = useState('direct'); // 'direct' | 'group'
  const [colleagues, setColleagues] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // Group state
  const [groupTitle, setGroupTitle] = useState('');
  const [selectedIds, setSelectedIds] = useState(new Set());

  useEffect(() => {
    if (visible) {
      loadColleagues();
      setGroupTitle('');
      setSelectedIds(new Set());
      setSearchQuery('');
    }
  }, [visible]);

  const loadColleagues = async () => {
    setLoading(true);
    try {
      const res = await api.getColleagues();
      const items = res?.data || res || [];
      setColleagues(Array.isArray(items) ? items : []);
    } catch (_err) {
      // Ignore
    } finally {
      setLoading(false);
    }
  };

  const filteredColleagues = colleagues.filter((c) => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return true;
    return (
      (c.full_name || '').toLowerCase().includes(q) ||
      (c.position || '').toLowerCase().includes(q) ||
      (c.department || '').toLowerCase().includes(q)
    );
  });

  const handleStartDirect = async (recipientId) => {
    setSubmitting(true);
    try {
      const res = await api.createDirectConversation(recipientId);
      const conv = res?.data || res;
      onClose();
      onConversationCreated(conv);
    } catch (err) {
      Alert.alert('Lỗi', err.message || 'Không thể tạo cuộc trò chuyện.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleMember = (id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCreateGroup = async () => {
    if (!groupTitle.trim()) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập tên nhóm chat.');
      return;
    }
    if (selectedIds.size === 0) {
      Alert.alert('Thiếu thành viên', 'Vui lòng chọn ít nhất 1 thành viên vào nhóm.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.createGroupConversation({
        title: groupTitle.trim(),
        member_employee_ids: Array.from(selectedIds),
      });
      const conv = res?.data || res;
      onClose();
      onConversationCreated(conv);
    } catch (err) {
      Alert.alert('Lỗi', err.message || 'Không thể tạo nhóm chat.');
    } finally {
      setSubmitting(false);
    }
  };

  const renderColleagueItem = ({ item }) => {
    const isSelected = selectedIds.has(item._id);
    const initials = (item.full_name || 'U')
      .split(' ')
      .slice(-1)[0]
      .slice(0, 1)
      .toUpperCase();

    if (mode === 'direct') {
      return (
        <TouchableOpacity
          style={styles.colleagueCard}
          onPress={() => handleStartDirect(item._id)}
          disabled={submitting}
        >
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initials}</Text>
          </View>
          <View style={styles.info}>
            <Text style={styles.name}>{item.full_name}</Text>
            <Text style={styles.role}>
              {item.position || 'Nhân viên'} • {item.department || ''}
            </Text>
          </View>
        </TouchableOpacity>
      );
    }

    return (
      <TouchableOpacity
        style={[styles.colleagueCard, isSelected && styles.colleagueCardSelected]}
        onPress={() => handleToggleMember(item._id)}
      >
        <View style={[styles.checkbox, isSelected && styles.checkboxActive]}>
          {isSelected && <Check size={14} color="#FFFFFF" />}
        </View>
        <View style={styles.avatar}>
          <Text style={styles.avatarText}>{initials}</Text>
        </View>
        <View style={styles.info}>
          <Text style={styles.name}>{item.full_name}</Text>
          <Text style={styles.role}>
            {item.position || 'Nhân viên'} • {item.department || ''}
          </Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, isTabletOrWeb && styles.backdropCenter]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalCard, isTabletOrWeb && styles.modalCardCenter]}
        >
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.title}>Bắt đầu cuộc trò chuyện mới</Text>
            <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
              <X size={20} color={colors.muted} />
            </TouchableOpacity>
          </View>

          {/* Segmented Mode Selector */}
          <View style={styles.segmented}>
            <TouchableOpacity
              style={[styles.segmentBtn, mode === 'direct' && styles.segmentBtnActive]}
              onPress={() => setMode('direct')}
            >
              <User size={15} color={mode === 'direct' ? '#FFFFFF' : colors.primary} />
              <Text style={[styles.segmentText, mode === 'direct' && styles.segmentTextActive]}>
                Nhắn tin 1-1
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.segmentBtn, mode === 'group' && styles.segmentBtnActive]}
              onPress={() => setMode('group')}
            >
              <Users size={15} color={mode === 'group' ? '#FFFFFF' : colors.primary} />
              <Text style={[styles.segmentText, mode === 'group' && styles.segmentTextActive]}>
                Tạo nhóm mới
              </Text>
            </TouchableOpacity>
          </View>

          {/* Group Title Input */}
          {mode === 'group' && (
            <View style={styles.inputWrap}>
              <Text style={styles.label}>Tên nhóm chat</Text>
              <TextInput
                style={styles.textInput}
                placeholder="Ví dụ: Chuyền May 1 - Ca Sáng"
                placeholderTextColor="#64748B"
                value={groupTitle}
                onChangeText={setGroupTitle}
              />
            </View>
          )}

          {/* Search bar */}
          <View style={styles.searchBar}>
            <Search size={16} color="#64748B" />
            <TextInput
              style={styles.searchInput}
              placeholder={mode === 'group' ? 'Tìm thành viên...' : 'Tìm đồng nghiệp...'}
              placeholderTextColor="#64748B"
              value={searchQuery}
              onChangeText={setSearchQuery}
            />
          </View>

          {/* Colleague list */}
          {loading ? (
            <View style={styles.centerLoading}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : (
            <FlatList
              data={filteredColleagues}
              keyExtractor={(item) => item._id}
              renderItem={renderColleagueItem}
              style={{ maxHeight: 260 }}
              ListEmptyComponent={
                <Text style={styles.emptyText}>Không tìm thấy đồng nghiệp phù hợp.</Text>
              }
            />
          )}

          {/* Group Action Button */}
          {mode === 'group' && (
            <TouchableOpacity
              style={[
                styles.primaryButton,
                (!groupTitle.trim() || selectedIds.size === 0 || submitting) && styles.primaryButtonDisabled,
              ]}
              onPress={handleCreateGroup}
              disabled={!groupTitle.trim() || selectedIds.size === 0 || submitting}
            >
              {submitting ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.primaryButtonText}>
                  Tạo nhóm ({selectedIds.size} thành viên)
                </Text>
              )}
            </TouchableOpacity>
          )}
        </KeyboardAvoidingView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.5)',
    justifyContent: 'flex-end',
    padding: 14,
  },
  backdropCenter: {
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    padding: 18,
    gap: 12,
    maxHeight: '88%',
  },
  modalCardCenter: {
    maxWidth: 500,
    width: '100%',
    borderRadius: 20,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 8 },
    elevation: 10,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  closeBtn: {
    padding: 4,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#EFF5FF',
    padding: 4,
    borderRadius: 12,
    gap: 6,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    borderRadius: 9,
    gap: 6,
  },
  segmentBtnActive: {
    backgroundColor: colors.primary,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  segmentTextActive: {
    color: '#FFFFFF',
  },
  inputWrap: {
    gap: 4,
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.muted,
    textTransform: 'uppercase',
  },
  textInput: {
    height: 42,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    fontSize: 13,
    color: colors.text,
    backgroundColor: '#F8FAFC',
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 46,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    fontSize: 15,
    color: colors.text,
  },
  centerLoading: {
    paddingVertical: 20,
    alignItems: 'center',
  },
  emptyText: {
    textAlign: 'center',
    color: colors.muted,
    fontSize: 12,
    paddingVertical: 18,
  },
  colleagueCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 10,
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#EAF2FF',
  },
  colleagueCardSelected: {
    backgroundColor: '#F3F7FF',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: '#CBD5E1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#D7F5F1',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#0F766E',
    fontWeight: '600',
    fontSize: 14,
  },
  info: {
    flex: 1,
  },
  name: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  role: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 2,
  },
  primaryButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 6,
  },
  primaryButtonDisabled: {
    backgroundColor: '#CBD5E1',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontWeight: '600',
    fontSize: 15,
  },
});

