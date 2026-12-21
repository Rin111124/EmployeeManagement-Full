import React, { useState, useRef, useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  ScrollView,
  Alert,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Bot,
  Send,
  X,
  Sparkles,
  ShieldCheck,
  RotateCcw,
  CalendarCheck,
  Wallet,
  Clock,
  FileText,
  FileCheck,
  BookOpen,
  Check,
  Copy,
} from 'lucide-react-native';
import { colors } from '../theme';

const QUICK_SUGGESTIONS = [
  { label: 'Tổng hợp công, phép và tăng ca của tôi tháng này', icon: CalendarCheck },
  { label: 'Tôi cần xử lý gì tháng này?', icon: FileCheck },
  { label: 'So sánh công, phép và tăng ca của tôi tháng này với tháng trước', icon: Clock },
  { label: 'Hôm nay tôi đã chấm công chưa?', icon: CalendarCheck },
  { label: 'Tháng này tôi đi muộn mấy lần?', icon: Clock },
  { label: 'Top nhân viên xuất sắc tháng này', icon: Sparkles },
  { label: 'Tôi còn bao nhiêu ngày phép năm?', icon: FileText },
  { label: 'Phiếu lương tháng gần nhất của tôi', icon: Wallet },
  { label: 'Soạn đơn xin nghỉ phép ngày mai', icon: FileCheck },
  { label: 'Quy định làm thêm giờ OT công ty', icon: BookOpen },
  { label: 'Thiết bị công ty cấp phát cho tôi', icon: Sparkles },
];

function formatMessageTime(date = new Date()) {
  const d = new Date(date);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

export default function AiAssistantModal({
  visible,
  onClose,
  api,
  employeeName = '',
  onSubmitted,
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTabletOrWeb = width >= 600;

  const defaultGreeting = {
    id: 'intro',
    role: 'assistant',
    text: `Xin chào${employeeName ? ' ' + employeeName : ''}! Mình là **trợ lý nhân sự HRMS**.\n\nBạn có thể tổng hợp công, phép và tăng ca, xem phiếu lương hoặc hỏi về quy định. Mình có thể soạn đơn qua nhiều tin nhắn và chỉ gửi sau khi bạn xác nhận.`,
    provider: 'HRMS',
    time: formatMessageTime(),
  };

  const sessionId = useRef('employee-' + Date.now());
  const [messages, setMessages] = useState([defaultGreeting]);
  const [inputText, setInputText] = useState('');
  const [loading, setLoading] = useState(false);
  const [copiedId, setCopiedId] = useState(null);
  const flatListRef = useRef(null);

  useEffect(() => {
    if (visible && messages.length <= 1) {
      setMessages([defaultGreeting]);
    }
  }, [visible, employeeName]);

  const formatMobileProvider = (provider) => {
    if (!provider) return 'CSDL nội bộ (Offline)';
    if (provider.startsWith('ollama')) return `Ollama (${provider.replace('ollama:', '')})`;
    if (provider.startsWith('gemini')) return `Gemini (${provider.replace('gemini:', '')})`;
    if (provider.startsWith('openai')) return `OpenAI (${provider.replace('openai:', '')})`;
    if (provider === 'database' || provider === 'offline:database' || provider === 'local:database') {
      return 'CSDL nội bộ (Offline)';
    }
    if (provider === 'fallback') return 'CSDL nội bộ (Dự phòng)';
    if (provider === 'policy:protected') return 'Bảo vệ quyền riêng tư (RBAC)';
    return provider;
  };

  const handleSend = async (questionToSend) => {
    const q = (typeof questionToSend === 'string' ? questionToSend : inputText).trim();
    if (!q || loading || messages.some(m => m.actionSubmitting)) return;

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: q,
      time: formatMessageTime(),
    };

    const recentHistory = messages
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .slice(-6)
      .map((m) => ({ role: m.role, content: String(m.text || '').slice(0, 480) }));

    setMessages((prev) => [...prev.map(m => m.actionDraft && !m.actionConfirmed
      ? { ...m, actionDraft: undefined } : m), userMsg]);
    setInputText('');
    setLoading(true);

    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 100);

    try {
      const response = await api.askChatbot(q, recentHistory, sessionId.current);
      const resData = response?.data || response || {};
      const payload = resData.data || {};
      const answerText = resData.answer || 'Dạ hệ thống đã nhận được câu hỏi nhưng chưa có phản hồi.';
      const rawProvider = resData.provider || 'offline:database';

      const botMsg = {
        id: `b-${Date.now()}`,
        role: 'assistant',
        text: answerText,
        provider: formatMobileProvider(rawProvider),
        citations: payload.citations,
        suggestions: payload.suggestions,
        actionDraft: payload.actionDraft,
        time: formatMessageTime(),
      };

      setMessages((prev) => [...prev, botMsg]);
    } catch (err) {
      const errorMsg = {
        id: `err-${Date.now()}`,
        role: 'assistant',
        text: `⚠️ Hệ thống máy chủ AI đang bận hoặc phản hồi chậm (${err.message || 'Lỗi kết nối'}). Vui lòng thử lại sau giây lát ạ.`,
        isError: true,
        time: formatMessageTime(),
      };
      setMessages((prev) => [...prev, errorMsg]);
    } finally {
      setLoading(false);
      setTimeout(() => {
        flatListRef.current?.scrollToEnd({ animated: true });
      }, 100);
    }
  };

  const handleConfirmAction = async (messageId, token) => {
    setMessages((prev) =>
      prev.map((m) => (m.id === messageId ? { ...m, actionSubmitting: true } : m))
    );

    try {
      const res = await api.confirmChatbotAction(token);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, actionSubmitting: false, actionConfirmed: true } : m
        )
      );

      const confirmNotice = {
        id: `confirm-${Date.now()}`,
        role: 'assistant',
        text:
          res?.message ||
          'Đã gửi yêu cầu.',
        provider: 'CSDL nội bộ',
        time: formatMessageTime(),
      };
      setMessages((prev) => [...prev, confirmNotice]);
      onSubmitted?.();
    } catch (err) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? { ...m, actionSubmitting: false } : m))
      );
      Alert.alert('Không thể xác nhận gửi đơn', err?.message || 'Vui lòng thử lại sau ít phút.');
    }
  };

  const handleCopyText = (id, text) => {
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(text);
    }
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleReset = () => {
    if (loading || messages.some(m => m.actionSubmitting)) return;
    sessionId.current = 'employee-' + Date.now();
    setMessages([
      {
        ...defaultGreeting,
        id: `intro-${Date.now()}`,
        time: formatMessageTime(),
      },
    ]);
    setInputText('');
  };

  const renderFormattedMarkdown = (text, isUser = false) => {
    if (!text) return null;
    const lines = String(text).split('\n');

    return lines.map((line, idx) => {
      const isBullet = /^\s*[\-\*•]\s+(.+)/.test(line);
      const isNumbered = /^\s*(\d+[\.\)])\s+(.+)/.test(line);
      const isHeader = /^\s*#{1,3}\s+(.+)/.test(line);

      let cleanLine = line;
      let prefix = null;

      if (isBullet) {
        const m = line.match(/^\s*[\-\*•]\s+(.+)/);
        cleanLine = m ? m[1] : line;
        prefix = '• ';
      } else if (isNumbered) {
        const m = line.match(/^\s*(\d+[\.\)])\s+(.+)/);
        if (m) {
          prefix = `${m[1]} `;
          cleanLine = m[2];
        }
      } else if (isHeader) {
        const m = line.match(/^\s*#{1,3}\s+(.+)/);
        cleanLine = m ? m[1] : line;
      }

      // Split bold markers **...**
      const parts = cleanLine.split(/(\*\*[^*]+\*\*)/g);

      return (
        <View key={idx} style={[styles.textLineRow, isBullet && styles.bulletRow]}>
          {prefix && (
            <Text style={[styles.prefixText, isUser ? styles.bubbleTextUser : styles.prefixTextBot]}>
              {prefix}
            </Text>
          )}
          <Text
            style={[
              styles.bubbleText,
              isUser ? styles.bubbleTextUser : styles.bubbleTextBot,
              isHeader && styles.headerLineText,
            ]}
          >
            {parts.map((p, pIdx) => {
              if (p.startsWith('**') && p.endsWith('**')) {
                return (
                  <Text
                    key={pIdx}
                    style={[
                      styles.boldText,
                      isUser ? { color: '#FFFFFF' } : { color: colors.text },
                    ]}
                  >
                    {p.slice(2, -2)}
                  </Text>
                );
              }
              return p;
            })}
          </Text>
        </View>
      );
    });
  };

  const renderMessageItem = ({ item }) => {
    const isUser = item.role === 'user';
    const isCopied = copiedId === item.id;

    return (
      <View style={[styles.messageRow, isUser ? styles.messageRowUser : styles.messageRowBot]}>
        {!isUser && (
          <View style={styles.botAvatar}>
            <Bot size={18} color="#FFFFFF" />
          </View>
        )}
        <View
          style={[
            styles.bubble,
            isUser ? styles.bubbleUser : styles.bubbleBot,
            item.isError && styles.bubbleError,
          ]}
        >
          <View>{renderFormattedMarkdown(item.text, isUser)}</View>

          {/* Citations Card */}
          {item.citations && item.citations.length > 0 && (
            <View style={styles.citationsBox}>
              <View style={styles.citationsHeader}>
                <BookOpen size={13} color={colors.primary} />
                <Text style={styles.citationsTitle}>Tài liệu quy chế nội bộ:</Text>
              </View>
              {item.citations.map((c, cIdx) => (
                <View key={cIdx} style={styles.citationItem}>
                  <Text style={styles.citationDocName}>
                    {c.document_name} ({c.document_code}) - v{c.version}
                  </Text>
                  <Text style={styles.citationSection}>{c.section_title}</Text>
                  <Text style={styles.citationContent} numberOfLines={3}>
                    "{c.content}"
                  </Text>
                </View>
              ))}
            </View>
          )}

          {item === messages[messages.length - 1] && item.suggestions?.map(suggestion => (
            <TouchableOpacity key={suggestion} disabled={loading} onPress={() => handleSend(suggestion)}
              style={{ paddingVertical: 10, marginTop: 6 }}>
              <Text style={{ color: colors.primary, fontWeight: '700' }}>{suggestion}</Text>
            </TouchableOpacity>
          ))}

          {/* Action Draft Card */}
          {item.actionDraft && (
            <View style={styles.actionCard}>
              <View style={styles.actionCardHeader}>
                <View style={styles.actionTitleRow}>
                  <FileCheck size={16} color={colors.primary} />
                  <Text style={styles.actionCardTitle}>{item.actionDraft.action_title}</Text>
                </View>
                <View
                  style={[
                    styles.actionStatusBadge,
                    item.actionConfirmed && styles.actionStatusBadgeConfirmed,
                  ]}
                >
                  <Text
                    style={[
                      styles.actionStatusText,
                      item.actionConfirmed && styles.actionStatusTextConfirmed,
                    ]}
                  >
                    {item.actionConfirmed ? 'Đã gửi' : 'Chờ xác nhận'}
                  </Text>
                </View>
              </View>

              <Text style={styles.actionCardSummary}>{item.actionDraft.summary}</Text>

              <View style={styles.actionMetaRow}>
                <Text style={styles.actionMetaText}>
                  Cấp duyệt: <Text style={{ fontWeight: '700', color: colors.text }}>{item.actionDraft.recipient}</Text>
                </Text>
                <Text style={styles.actionMetaText}>
                  Hạn: <Text style={{ fontWeight: '700', color: colors.text }}>{item.actionDraft.expires_in_minutes}p</Text>
                </Text>
              </View>

              {!item.actionConfirmed && (
                <View style={{ flexDirection: 'row', gap: 22, marginVertical: 10 }}>
                  <TouchableOpacity disabled={loading || item.actionSubmitting} onPress={() => setInputText('Đổi sang ')}>
                    <Text>Chỉnh sửa</Text>
                  </TouchableOpacity>
                  <TouchableOpacity disabled={loading || item.actionSubmitting} onPress={() => handleSend('Hủy bản nháp')}>
                    <Text style={{ color: '#B42318' }}>Hủy bản nháp</Text>
                  </TouchableOpacity>
                </View>
              )}
              {!item.actionConfirmed && (
                <TouchableOpacity
                  style={styles.confirmActionButton}
                  disabled={loading || item.actionSubmitting}
                  onPress={() => handleConfirmAction(item.id, item.actionDraft.confirmation_token)}
                >
                  {item.actionSubmitting ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Send size={14} color="#FFFFFF" style={{ marginRight: 6 }} />
                      <Text style={styles.confirmActionBtnText}>Xác nhận gửi đơn chính thức</Text>
                    </>
                  )}
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Footer of Message */}
          <View style={styles.messageFooter}>
            {!isUser && (
              <View style={styles.footerLeft}>
                {item.provider && (
                  <View style={styles.providerBadge}>
                    <ShieldCheck size={11} color={colors.primary} />
                    <Text style={styles.providerText}>{item.provider}</Text>
                  </View>
                )}
                <TouchableOpacity
                  onPress={() => handleCopyText(item.id, item.text)}
                  style={styles.copyBtn}
                >
                  {isCopied ? (
                    <Check size={12} color="#10B981" />
                  ) : (
                    <Copy size={12} color={colors.muted} />
                  )}
                </TouchableOpacity>
              </View>
            )}
            <Text style={[styles.timeText, isUser ? styles.timeTextUser : styles.timeTextBot]}>
              {item.time}
            </Text>
          </View>
        </View>
      </View>
    );
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={styles.modalRoot} edges={['top', 'bottom']}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.headerIconWrapper}>
              <Bot size={22} color={colors.primary} />
            </View>
            <View style={styles.headerTitleCol}>
              <View style={styles.titleRow}>
                <Text style={styles.titleText}>Trợ lý AI Nhân sự</Text>
                <View style={styles.onlinePill}>
                  <Sparkles size={10} color="#10B981" style={{ marginRight: 3 }} />
                  <Text style={styles.onlineText}>ChatGPT / Gemini Style</Text>
                </View>
              </View>
              <Text style={styles.subtitleText}>Tra cứu công, phép, tăng ca và soạn đơn</Text>
            </View>
          </View>
          <View style={styles.headerActions}>
            <TouchableOpacity style={styles.iconButton} onPress={handleReset} title="Làm mới hội thoại">
              <RotateCcw size={18} color={colors.muted} />
            </TouchableOpacity>
            <TouchableOpacity style={styles.closeButton} onPress={onClose}>
              <X size={20} color={colors.text} />
            </TouchableOpacity>
          </View>
        </View>

        {/* Quick Suggestion Pills */}
        <View style={styles.suggestionsContainer}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.suggestionsScroll}
          >
            {QUICK_SUGGESTIONS.map((s, idx) => {
              const IconComp = s.icon;
              return (
                <TouchableOpacity
                  key={idx}
                  style={styles.suggestionChip}
                  activeOpacity={0.7}
                  onPress={() => handleSend(s.label)}
                >
                  <IconComp size={13} color={colors.primary} style={{ marginRight: 5 }} />
                  <Text style={styles.suggestionText}>{s.label}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>

        {/* Chat Messages */}
        <KeyboardAvoidingView
          style={styles.chatArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          keyboardVerticalOffset={Platform.OS === 'ios' ? 20 : 0}
        >
          <FlatList
            ref={flatListRef}
            data={messages}
            keyExtractor={(item) => item.id}
            renderItem={renderMessageItem}
            contentContainerStyle={[
              styles.messagesContent,
              isTabletOrWeb && styles.tabletContent,
            ]}
            onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: true })}
            ListFooterComponent={
              loading ? (
                <View style={styles.loadingRow}>
                  <View style={styles.botAvatar}>
                    <Bot size={18} color="#FFFFFF" />
                  </View>
                  <View style={[styles.bubble, styles.bubbleBot, styles.loadingBubble]}>
                    <ActivityIndicator size="small" color={colors.primary} />
                    <Text style={styles.loadingText}>Trợ lý AI đang xử lý...</Text>
                  </View>
                </View>
              ) : null
            }
          />

          {/* Input Box */}
          <View style={[styles.inputContainer, { paddingBottom: Math.max(8, insets.bottom) }]}>
            <TextInput
              style={styles.textInput}
              placeholder="Nhập câu hỏi (chấm công, nghỉ phép, lương, soạn đơn...)"
              placeholderTextColor={colors.muted}
              value={inputText}
              onChangeText={setInputText}
              multiline
              maxLength={800}
              returnKeyType="send"
              onSubmitEditing={() => handleSend()}
            />
            <TouchableOpacity
              style={[styles.sendButton, (!inputText.trim() || loading) && styles.sendButtonDisabled]}
              onPress={() => handleSend()}
              disabled={!inputText.trim() || loading}
            >
              <Send size={18} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  headerIconWrapper: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: colors.purpleSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleCol: {
    flex: 1,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flexWrap: 'wrap',
  },
  titleText: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  onlinePill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.purpleSoft,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 8,
  },
  onlineText: {
    fontSize: 11,
    fontWeight: '500',
    color: colors.primaryDark,
  },
  subtitleText: {
    fontSize: 11,
    color: colors.muted,
    marginTop: 1,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconButton: {
    padding: 6,
    borderRadius: 8,
  },
  closeButton: {
    padding: 6,
    borderRadius: 8,
  },
  suggestionsContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingVertical: 8,
  },
  suggestionsScroll: {
    paddingHorizontal: 12,
    gap: 8,
  },
  suggestionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.purpleSoft,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 12,
    minHeight: 38,
  },
  suggestionText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  chatArea: {
    flex: 1,
  },
  messagesContent: {
    paddingHorizontal: 14,
    paddingTop: 14,
    paddingBottom: 16,
    gap: 12,
  },
  tabletContent: {
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  messageRowBot: {
    justifyContent: 'flex-start',
  },
  messageRowUser: {
    justifyContent: 'flex-end',
  },
  botAvatar: {
    width: 32,
    height: 32,
    borderRadius: 12,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  bubble: {
    maxWidth: '85%',
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleBot: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: colors.border,
    borderTopLeftRadius: 4,
  },
  bubbleUser: {
    backgroundColor: colors.primary,
    borderTopRightRadius: 4,
  },
  bubbleError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECDD3',
  },
  textLineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginVertical: 1.5,
  },
  bulletRow: {
    paddingLeft: 4,
  },
  prefixText: {
    fontWeight: '700',
    fontSize: 14,
    lineHeight: 21,
  },
  prefixTextBot: {
    color: colors.primary,
  },
  bubbleText: {
    fontSize: 15,
    lineHeight: 23,
  },
  bubbleTextBot: {
    color: '#1E293B',
  },
  bubbleTextUser: {
    color: '#FFFFFF',
  },
  boldText: {
    fontWeight: '700',
  },
  headerLineText: {
    fontSize: 15,
    fontWeight: '600',
    marginTop: 4,
    marginBottom: 2,
  },
  citationsBox: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 6,
  },
  citationsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  citationsTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  citationItem: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 8,
    padding: 8,
  },
  citationDocName: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.text,
  },
  citationSection: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.primary,
    marginTop: 2,
  },
  citationContent: {
    fontSize: 12,
    color: colors.muted,
    fontStyle: 'italic',
    marginTop: 2,
  },
  actionCard: {
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: '#F3F7FF',
    borderWidth: 1,
    borderColor: '#C5D9FB',
    borderRadius: 10,
    padding: 10,
  },
  actionCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  actionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  actionCardTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  actionStatusBadge: {
    backgroundColor: '#FEF3C7',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  actionStatusBadgeConfirmed: {
    backgroundColor: '#D1FAE5',
  },
  actionStatusText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#92400E',
  },
  actionStatusTextConfirmed: {
    color: '#065F46',
  },
  actionCardSummary: {
    fontSize: 12,
    color: colors.text,
    lineHeight: 18,
    marginBottom: 6,
  },
  actionMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: '#EAF2FF',
    marginBottom: 8,
  },
  actionMetaText: {
    fontSize: 10,
    color: colors.muted,
  },
  confirmActionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
    paddingVertical: 8,
    borderRadius: 8,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.15,
    shadowRadius: 2,
    elevation: 2,
    minHeight: 44,
  },
  confirmActionBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  messageFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
    paddingTop: 4,
  },
  footerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  providerBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.purpleSoft,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 4,
  },
  providerText: {
    fontSize: 9,
    fontWeight: '600',
    color: colors.primary,
  },
  copyBtn: {
    padding: 3,
  },
  timeText: {
    fontSize: 10,
  },
  timeTextBot: {
    color: colors.muted,
  },
  timeTextUser: {
    color: '#DFECFF',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginVertical: 4,
  },
  loadingBubble: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 12,
  },
  loadingText: {
    fontSize: 13,
    color: colors.muted,
    fontStyle: 'italic',
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingTop: 8,
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 8,
  },
  textInput: {
    flex: 1,
    minHeight: 46,
    maxHeight: 100,
    backgroundColor: colors.surface,
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingTop: 9,
    paddingBottom: 9,
    fontSize: 15,
    color: colors.text,
    borderColor: '#C6D3E4',
    borderWidth: 1,
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 1,
  },
  sendButtonDisabled: {
    backgroundColor: '#CBD5E1',
  },
});
