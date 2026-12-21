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

function formatDate(val) {
  if (!val) return '-';
  const d = new Date(val);
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusTone(status) {
  if (status === 'Resolved' || status === 'Closed') return 'green';
  if (status === 'InProgress' || status === 'WaitingForEmployee') return 'purple';
  if (status === 'Assigned') return 'amber';
  return 'slate';
}

function statusLabel(status) {
  switch (status) {
    case 'Submitted': return 'Đã nộp';
    case 'Assigned': return 'Đã phân công';
    case 'InProgress': return 'Đang xử lý';
    case 'WaitingForEmployee': return 'Chờ NV phản hồi';
    case 'Resolved': return 'Đã giải quyết';
    case 'Closed': return 'Đã đóng';
    default: return status || 'Mới';
  }
}

export default function GrievanceDetailModal({ visible, item, onClose, onAddComment }) {
  const { width, height } = useWindowDimensions();
  const isTabletOrWeb = width >= 600;

  const [commentText, setCommentText] = useState('');
  const [sending, setSending] = useState(false);

  if (!item) return null;

  const handleSendComment = async () => {
    if (!commentText.trim()) return;

    setSending(true);
    try {
      await onAddComment(item._id, { message: commentText.trim() });
      setCommentText('');
    } catch (err) {
      Alert.alert('Lỗi', err.message || 'Không thể gửi phản hồi');
    } finally {
      setSending(false);
    }
  };

  const comments = item.comments || [];

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={[styles.modalBackdrop, isTabletOrWeb && styles.modalBackdropCenter]}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.keyboardView, isTabletOrWeb && styles.keyboardViewCenter]}
        >
          <View style={[styles.modalCard, isTabletOrWeb && styles.modalCardCenter, { maxHeight: height * 0.9 }]}>
            <View style={styles.header}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
                <Text style={styles.subtitle}>{formatDate(item.createdAt)} • {item.category}</Text>
              </View>
              <TouchableOpacity onPress={onClose} style={styles.closeBtn} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
                <Text style={styles.closeText}>✕</Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <View style={styles.statusRow}>
                <View style={[styles.statusBadge, { backgroundColor: statusTone(item.status) === 'green' ? '#DCFCE7' : colors.purpleSoft }]}>
                  <Text style={[styles.statusText, { color: statusTone(item.status) === 'green' ? colors.green : colors.primary }]}>
                    {statusLabel(item.status)}
                  </Text>
                </View>
                <Text style={styles.priorityText}>Ưu tiên: {item.priority || 'Bình thường'}</Text>
              </View>

              <View style={styles.contentBox}>
                <Text style={styles.contentLabel}>Nội dung khiếu nại:</Text>
                <Text style={styles.contentText}>{item.content}</Text>
              </View>

              {item.resolution_note && (
                <View style={styles.resolutionBox}>
                  <Text style={styles.resolutionLabel}>Kết luận xử lý:</Text>
                  <Text style={styles.resolutionText}>{item.resolution_note}</Text>
                  {item.resolved_at && (
                    <Text style={styles.resolvedDate}>Thời điểm giải quyết: {formatDate(item.resolved_at)}</Text>
                  )}
                </View>
              )}

              <Text style={styles.commentsHeading}>Trao đổi & Phản hồi ({comments.length})</Text>

              {comments.length === 0 ? (
                <Text style={styles.emptyComments}>Chưa có trao đổi nào. Hãy gửi phản hồi bên dưới.</Text>
              ) : (
                comments.map((c, idx) => {
                  const isEmployee = c.sender_role === 'Employee';
                  return (
                    <View
                      key={idx}
                      style={[
                        styles.commentBubble,
                        isEmployee ? styles.bubbleEmployee : styles.bubbleAdmin,
                      ]}
                    >
                      <View style={styles.commentHeader}>
                        <Text style={styles.commentAuthor}>{c.sender_name} ({c.sender_role || 'Nhân viên'})</Text>
                        <Text style={styles.commentTime}>{formatDate(c.createdAt)}</Text>
                      </View>
                      <Text style={styles.commentMsg}>{c.message}</Text>
                    </View>
                  );
                })
              )}
            </ScrollView>

            {item.status !== 'Closed' && (
              <View style={styles.replyBox}>
                <TextInput
                  style={styles.replyInput}
                  value={commentText}
                  onChangeText={setCommentText}
                  placeholder="Nhập nội dung phản hồi..."
                  placeholderTextColor="#64748B"
                />
                <TouchableOpacity
                  style={[styles.replyBtn, (!commentText.trim() || sending) && styles.replyBtnDisabled]}
                  onPress={handleSendComment}
                  disabled={!commentText.trim() || sending}
                >
                  {sending ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.replyBtnText}>Gửi</Text>}
                </TouchableOpacity>
              </View>
            )}

            <TouchableOpacity style={styles.closeFullBtn} onPress={onClose}>
              <Text style={styles.closeFullBtnText}>Đóng</Text>
            </TouchableOpacity>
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
    alignItems: 'flex-start',
    marginBottom: 12,
    gap: 8,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  subtitle: {
    fontSize: 12,
    color: colors.muted,
    marginTop: 2,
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
    marginBottom: 12,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  statusBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  priorityText: {
    fontSize: 12,
    color: colors.muted,
  },
  contentBox: {
    backgroundColor: colors.surface,
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: colors.border,
  },
  contentLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.muted,
    marginBottom: 4,
  },
  contentText: {
    fontSize: 14,
    color: colors.text,
    lineHeight: 20,
  },
  resolutionBox: {
    backgroundColor: '#F0FDF4',
    padding: 12,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#BBF7D0',
  },
  resolutionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.green,
    marginBottom: 4,
  },
  resolutionText: {
    fontSize: 14,
    color: '#166534',
    lineHeight: 20,
  },
  resolvedDate: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 4,
  },
  commentsHeading: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
    marginTop: 8,
    marginBottom: 8,
  },
  emptyComments: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: 'italic',
    paddingVertical: 8,
  },
  commentBubble: {
    padding: 10,
    borderRadius: 12,
    marginBottom: 8,
  },
  bubbleEmployee: {
    backgroundColor: colors.purpleSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
  },
  bubbleAdmin: {
    backgroundColor: '#FEF3C7',
    borderLeftWidth: 3,
    borderLeftColor: colors.amber,
  },
  commentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  commentAuthor: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.text,
  },
  commentTime: {
    fontSize: 11,
    color: colors.muted,
  },
  commentMsg: {
    fontSize: 13,
    color: colors.text,
    lineHeight: 18,
  },
  replyBox: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  replyInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: colors.surface,
  },
  replyBtn: {
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
    alignItems: 'center',
  },
  replyBtnDisabled: {
    opacity: 0.5,
  },
  replyBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  closeFullBtn: {
    backgroundColor: colors.purpleSoft,
    borderRadius: 12,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeFullBtnText: {
    color: colors.primary,
    fontWeight: '700',
  },
});
