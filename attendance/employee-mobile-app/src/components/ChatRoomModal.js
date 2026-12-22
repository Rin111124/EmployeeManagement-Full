import React, { useState, useEffect, useRef, useCallback } from 'react';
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
  Alert,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowLeft,
  Send,
  Users,
  User,
  Crown,
  Info,
  X,
  Search,
  Check,
  CheckCheck,
  Clock,
  AlertCircle,
  CornerUpLeft,
  Smile,
  UserPlus,
  UserMinus,
  LogOut,
  Edit3,
  RefreshCw,
} from 'lucide-react-native';
import { colors } from '../theme';
import { initChatSocket, getChatSocket } from '../services/chatSocket';

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🎉'];

function formatMessageTime(dateString) {
  if (!dateString) return '';
  const d = new Date(dateString);
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
}

function generateClientMessageId() {
  return `msg_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

export default function ChatRoomModal({
  visible,
  conversation,
  currentEmployeeId,
  api,
  onClose,
}) {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTabletOrWeb = width >= 600;

  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [sending, setSending] = useState(false);
  const [inputText, setInputText] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [activeReactionMsgId, setActiveReactionMsgId] = useState(null);

  // Realtime typing users: Map(employeeId -> fullName)
  const [typingUsers, setTypingUsers] = useState({});

  // Search in chat
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [searching, setSearching] = useState(false);

  // Group management modals
  const [membersModalOpen, setMembersModalOpen] = useState(false);
  const [addMembersModalOpen, setAddMembersModalOpen] = useState(false);
  const [editTitleModalOpen, setEditTitleModalOpen] = useState(false);
  const [groupTitleDraft, setGroupTitleDraft] = useState('');
  const [colleagues, setColleagues] = useState([]);
  const [selectedColleagueIds, setSelectedColleagueIds] = useState([]);
  const [addingMembers, setAddingMembers] = useState(false);

  const flatListRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const isTypingRef = useRef(false);

  const conversationId = conversation?._id;
  const isGroup = conversation?.type === 'group';
  const title = conversation?.display_title || conversation?.title || 'Hội thoại';
  const subtitle = conversation?.display_subtitle || (isGroup ? 'Nhóm chat' : 'Tin nhắn');

  const isAdmin = React.useMemo(() => {
    if (!conversation?.members || !currentEmployeeId) return false;
    return conversation.members.some(
      (m) =>
        String(m.employee_id?._id || m.employee_id) === String(currentEmployeeId) &&
        (m.role === 'admin' || m.is_leader)
    );
  }, [conversation?.members, currentEmployeeId]);

  const sortedMembers = React.useMemo(() => {
    if (!conversation?.members) return [];
    return [...conversation.members].sort((a, b) => {
      const aLeader = a.is_leader || a.role === 'admin' ? 1 : 0;
      const bLeader = b.is_leader || b.role === 'admin' ? 1 : 0;
      return bLeader - aLeader;
    });
  }, [conversation?.members]);

  // Load offline queue key
  const queueKey = `offline_chat_queue_${conversationId}`;

  // Flush offline queue on connect/retry
  const flushOfflineQueue = useCallback(async () => {
    if (!conversationId) return;
    try {
      const raw = await AsyncStorage.getItem(queueKey);
      if (!raw) return;
      const queue = JSON.parse(raw);
      if (!Array.isArray(queue) || !queue.length) return;

      const remaining = [];
      for (const item of queue) {
        try {
          const res = await api.sendMessage(conversationId, {
            content: item.content,
            client_message_id: item.client_message_id,
            reply_to: item.reply_to?._id || item.reply_to || null,
          });
          const serverMsg = res?.data || res;
          setMessages((prev) =>
            prev.map((m) =>
              m.client_message_id === item.client_message_id ? serverMsg : m
            )
          );
        } catch (_sendErr) {
          remaining.push(item);
        }
      }
      await AsyncStorage.setItem(queueKey, JSON.stringify(remaining));
    } catch (_e) {}
  }, [conversationId, api, queueKey]);

  // Initial load messages
  const loadInitialMessages = async () => {
    if (!conversationId) return;
    setLoading(true);
    setHasMore(true);
    try {
      const res = await api.getMessages(conversationId, { limit: 40 });
      const items = res?.data || res || [];
      const list = Array.isArray(items) ? items : [];
      setMessages(list);
      if (list.length < 40) {
        setHasMore(false);
      }

      // Mark delivered and read
      const unreadOtherIds = list
        .filter((m) => {
          const senderId = m.sender_id?._id || m.sender_id;
          return String(senderId) !== String(currentEmployeeId);
        })
        .map((m) => m._id);

      if (unreadOtherIds.length > 0) {
        api.markMessagesAsDelivered(conversationId, unreadOtherIds).catch(() => {});
      }
      api.markConversationAsRead(conversationId).catch(() => {});

      // Flush any pending offline queue
      flushOfflineQueue();
    } catch (_err) {
      // Load from cache or keep empty
    } finally {
      setLoading(false);
    }
  };

  // Pagination: load older messages
  const loadOlderMessages = async () => {
    if (!conversationId || loadingMore || !hasMore || messages.length === 0) return;
    setLoadingMore(true);
    try {
      const oldestMsg = messages[0];
      const res = await api.getMessages(conversationId, {
        before: oldestMsg.createdAt,
        limit: 30,
      });
      const items = res?.data || res || [];
      const olderList = Array.isArray(items) ? items : [];
      if (!olderList.length || olderList.length < 30) {
        setHasMore(false);
      }
      if (olderList.length > 0) {
        setMessages((prev) => [...olderList, ...prev]);
      }
    } catch (_err) {
    } finally {
      setLoadingMore(false);
    }
  };

  // Setup Socket.IO realtime connection
  useEffect(() => {
    if (!visible || !conversationId) {
      setMessages([]);
      setInputText('');
      setReplyingTo(null);
      setTypingUsers({});
      setSearchOpen(false);
      setSearchResults(null);
      return;
    }

    loadInitialMessages();

    let socket = null;
    const adminUrl = api.getAdminUrl ? api.getAdminUrl() : '';
    const token = api.getAccessToken ? api.getAccessToken() : '';

    if (adminUrl && token) {
      socket = initChatSocket(adminUrl, token);
      if (socket) {
        socket.emit('conversation:join', { conversationId });

        const handleNewMessage = (newMsg) => {
          if (!newMsg || String(newMsg.conversation_id) !== String(conversationId)) return;

          setMessages((prev) => {
            // Check if matching optimistic message exists
            if (newMsg.client_message_id) {
              const idx = prev.findIndex(
                (m) => m.client_message_id === newMsg.client_message_id
              );
              if (idx > -1) {
                const next = [...prev];
                next[idx] = newMsg;
                return next;
              }
            }
            if (prev.some((m) => String(m._id) === String(newMsg._id))) {
              return prev;
            }
            return [...prev, newMsg];
          });

          // If from another user, send delivery & read receipt
          const senderId = newMsg.sender_id?._id || newMsg.sender_id;
          if (String(senderId) !== String(currentEmployeeId)) {
            api.markMessagesAsDelivered(conversationId, [newMsg._id]).catch(() => {});
            api.markConversationAsRead(conversationId).catch(() => {});
          }

          setTimeout(() => {
            flatListRef.current?.scrollToEnd({ animated: true });
          }, 100);
        };

        const handleDelivered = (payload) => {
          if (!payload?.message_ids) return;
          const targetIds = new Set(payload.message_ids.map(String));
          setMessages((prev) =>
            prev.map((m) =>
              targetIds.has(String(m._id)) && m.status !== 'read'
                ? { ...m, status: 'delivered' }
                : m
            )
          );
        };

        const handleRead = (payload) => {
          if (String(payload?.conversationId) !== String(conversationId)) return;
          const readAt = new Date(payload.read_at || Date.now());
          setMessages((prev) =>
            prev.map((m) => {
              const senderId = m.sender_id?._id || m.sender_id;
              if (
                String(senderId) === String(currentEmployeeId) &&
                new Date(m.createdAt) <= readAt
              ) {
                return { ...m, status: 'read' };
              }
              return m;
            })
          );
        };

        const handleReaction = (payload) => {
          if (!payload?.messageId) return;
          setMessages((prev) =>
            prev.map((m) =>
              String(m._id) === String(payload.messageId)
                ? { ...m, reactions: payload.reactions || [] }
                : m
            )
          );
        };

        const handleTypingStart = (payload) => {
          if (
            String(payload?.conversationId) === String(conversationId) &&
            String(payload?.employeeId) !== String(currentEmployeeId)
          ) {
            setTypingUsers((prev) => ({
              ...prev,
              [payload.employeeId]: payload.fullName || 'Đồng nghiệp',
            }));
          }
        };

        const handleTypingStop = (payload) => {
          if (String(payload?.conversationId) === String(conversationId)) {
            setTypingUsers((prev) => {
              const next = { ...prev };
              delete next[payload.employeeId];
              return next;
            });
          }
        };

        const handleConnect = () => {
          socket.emit('conversation:join', { conversationId });
          flushOfflineQueue();
        };

        socket.on('message:new', handleNewMessage);
        socket.on('message:delivered', handleDelivered);
        socket.on('message:read', handleRead);
        socket.on('message:reaction', handleReaction);
        socket.on('typing:start', handleTypingStart);
        socket.on('typing:stop', handleTypingStop);
        socket.on('connect', handleConnect);

        return () => {
          socket.emit('conversation:leave', { conversationId });
          socket.off('message:new', handleNewMessage);
          socket.off('message:delivered', handleDelivered);
          socket.off('message:read', handleRead);
          socket.off('message:reaction', handleReaction);
          socket.off('typing:start', handleTypingStart);
          socket.off('typing:stop', handleTypingStop);
          socket.off('connect', handleConnect);
        };
      }
    }
  }, [visible, conversationId, currentEmployeeId, api, flushOfflineQueue]);

  // Handle typing indicator
  const handleInputChange = (text) => {
    setInputText(text);
    const socket = getChatSocket();
    if (!socket || !conversationId) return;

    if (text.trim().length > 0) {
      if (!isTypingRef.current) {
        isTypingRef.current = true;
        socket.emit('typing:start', { conversationId });
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
      typingTimeoutRef.current = setTimeout(() => {
        isTypingRef.current = false;
        socket.emit('typing:stop', { conversationId });
      }, 2500);
    } else {
      if (isTypingRef.current) {
        isTypingRef.current = false;
        socket.emit('typing:stop', { conversationId });
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
      }
    }
  };

  // Send message with optimistic update & retry resilience
  const handleSend = async () => {
    const text = inputText.trim();
    if (!text || sending) return;

    // Stop typing indicator
    const socket = getChatSocket();
    if (socket && conversationId && isTypingRef.current) {
      isTypingRef.current = false;
      socket.emit('typing:stop', { conversationId });
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    }

    const clientMsgId = generateClientMessageId();
    const quotedMsg = replyingTo;

    const optimisticMessage = {
      _id: clientMsgId,
      client_message_id: clientMsgId,
      conversation_id: conversationId,
      sender_id: {
        _id: currentEmployeeId,
        full_name: 'Bạn',
      },
      content: text,
      message_type: 'text',
      status: 'pending',
      reply_to: quotedMsg
        ? {
            _id: quotedMsg._id,
            content: quotedMsg.content,
            sender_id: quotedMsg.sender_id,
            message_type: quotedMsg.message_type,
          }
        : null,
      reactions: [],
      createdAt: new Date().toISOString(),
    };

    setInputText('');
    setReplyingTo(null);
    setMessages((prev) => [...prev, optimisticMessage]);

    setTimeout(() => {
      flatListRef.current?.scrollToEnd({ animated: true });
    }, 50);

    setSending(true);
    try {
      const res = await api.sendMessage(conversationId, {
        content: text,
        client_message_id: clientMsgId,
        reply_to: quotedMsg?._id || null,
        message_type: 'text',
      });
      const savedMsg = res?.data || res;

      setMessages((prev) =>
        prev.map((m) =>
          m.client_message_id === clientMsgId ? savedMsg : m
        )
      );
    } catch (_err) {
      // Mark as failed and store in offline queue
      setMessages((prev) =>
        prev.map((m) =>
          m.client_message_id === clientMsgId ? { ...m, status: 'failed' } : m
        )
      );
      try {
        const raw = await AsyncStorage.getItem(queueKey);
        const queue = raw ? JSON.parse(raw) : [];
        queue.push({
          content: text,
          client_message_id: clientMsgId,
          reply_to: quotedMsg?._id || null,
        });
        await AsyncStorage.setItem(queueKey, JSON.stringify(queue));
      } catch (_e) {}
    } finally {
      setSending(false);
    }
  };

  // Retry sending a failed message
  const handleRetrySend = async (failedMsg) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.client_message_id === failedMsg.client_message_id
          ? { ...m, status: 'pending' }
          : m
      )
    );

    try {
      const res = await api.sendMessage(conversationId, {
        content: failedMsg.content,
        client_message_id: failedMsg.client_message_id,
        reply_to: failedMsg.reply_to?._id || null,
      });
      const savedMsg = res?.data || res;
      setMessages((prev) =>
        prev.map((m) =>
          m.client_message_id === failedMsg.client_message_id ? savedMsg : m
        )
      );

      // Remove from offline queue
      const raw = await AsyncStorage.getItem(queueKey);
      if (raw) {
        const queue = JSON.parse(raw);
        const filtered = queue.filter(
          (q) => q.client_message_id !== failedMsg.client_message_id
        );
        await AsyncStorage.setItem(queueKey, JSON.stringify(filtered));
      }
    } catch (_err) {
      setMessages((prev) =>
        prev.map((m) =>
          m.client_message_id === failedMsg.client_message_id
            ? { ...m, status: 'failed' }
            : m
        )
      );
    }
  };

  // Toggle emoji reaction
  const handleToggleReaction = async (msgId, emoji) => {
    setActiveReactionMsgId(null);
    try {
      const res = await api.toggleReaction(conversationId, msgId, emoji);
      const data = res?.data || res;
      if (data?.reactions) {
        setMessages((prev) =>
          prev.map((m) =>
            String(m._id) === String(msgId)
              ? { ...m, reactions: data.reactions }
              : m
          )
        );
      }
    } catch (err) {
      Alert.alert('Thao tác cảm xúc thất bại', err.message || 'Lỗi kết nối');
    }
  };

  // Search in conversation
  const handleSearch = async () => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    setSearching(true);
    try {
      const res = await api.searchMessages(conversationId, { q, limit: 30 });
      const items = res?.data?.items || res?.data || res || [];
      setSearchResults(Array.isArray(items) ? items : []);
    } catch (err) {
      Alert.alert('Tìm kiếm tin nhắn thất bại', err.message || 'Lỗi');
    } finally {
      setSearching(false);
    }
  };

  // Group Admin: Open Add Members Modal
  const handleOpenAddMembers = async () => {
    try {
      const res = await api.getColleagues();
      const all = res?.data || res || [];
      const existingMemberIds = new Set(
        (conversation.members || []).map((m) =>
          String(m.employee_id?._id || m.employee_id)
        )
      );
      const filtered = all.filter((c) => !existingMemberIds.has(String(c._id)));
      setColleagues(filtered);
      setSelectedColleagueIds([]);
      setAddMembersModalOpen(true);
    } catch (err) {
      Alert.alert('Lỗi', 'Không thể tải danh sách đồng nghiệp');
    }
  };

  // Group Admin: Submit Add Members
  const handleSubmitAddMembers = async () => {
    if (!selectedColleagueIds.length) return;
    setAddingMembers(true);
    try {
      await api.addGroupMembers(conversationId, selectedColleagueIds);
      Alert.alert('Thành công', 'Đã thêm thành viên mới vào nhóm!');
      setAddMembersModalOpen(false);
      setMembersModalOpen(false);
    } catch (err) {
      Alert.alert('Thêm thành viên thất bại', err.message || 'Lỗi');
    } finally {
      setAddingMembers(false);
    }
  };

  // Group Admin: Remove Member
  const handleRemoveMember = (memberEmpId, memberName) => {
    Alert.alert(
      'Xóa thành viên',
      `Bạn có chắc chắn muốn xóa ${memberName} khỏi nhóm chat?`,
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Xóa',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.removeGroupMember(conversationId, memberEmpId);
              Alert.alert('Thành công', `Đã xóa ${memberName} khỏi nhóm`);
            } catch (err) {
              Alert.alert('Xóa thất bại', err.message || 'Lỗi');
            }
          },
        },
      ]
    );
  };

  // Member: Leave Group
  const handleLeaveGroup = () => {
    Alert.alert(
      'Rời nhóm',
      'Bạn có chắc chắn muốn rời khỏi nhóm chat này?',
      [
        { text: 'Hủy', style: 'cancel' },
        {
          text: 'Rời nhóm',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.removeGroupMember(conversationId, currentEmployeeId);
              setMembersModalOpen(false);
              onClose();
            } catch (err) {
              Alert.alert('Rời nhóm thất bại', err.message || 'Lỗi');
            }
          },
        },
      ]
    );
  };

  // Group Admin: Update Title
  const handleUpdateTitle = async () => {
    const t = groupTitleDraft.trim();
    if (!t) return;
    try {
      await api.updateGroupInfo(conversationId, { title: t });
      setEditTitleModalOpen(false);
      Alert.alert('Thành công', 'Đã đổi tên nhóm');
    } catch (err) {
      Alert.alert('Đổi tên thất bại', err.message || 'Lỗi');
    }
  };

  if (!conversation) return null;

  // Render status icon for my messages
  const renderStatusIcon = (status) => {
    switch (status) {
      case 'pending':
        return <Clock size={12} color="#64748B" />;
      case 'sent':
        return <Check size={13} color="#64748B" />;
      case 'delivered':
        return <CheckCheck size={13} color="#64748B" />;
      case 'read':
        return <CheckCheck size={13} color={colors.primary} />;
      case 'failed':
        return <AlertCircle size={13} color="#EF4444" />;
      default:
        return <Check size={13} color="#64748B" />;
    }
  };

  // Render individual message item
  const renderMessageItem = ({ item }) => {
    if (item.message_type === 'system') {
      return (
        <View style={styles.systemBubble}>
          <Text style={styles.systemText}>{item.content}</Text>
        </View>
      );
    }

    const senderId = item.sender_id?._id || item.sender_id;
    const isMine = String(senderId) === String(currentEmployeeId);
    const senderName = isMine ? 'Bạn' : item.sender_id?.full_name || 'Đồng nghiệp';
    const isFailed = item.status === 'failed';
    const isReactionOpen = activeReactionMsgId === item._id;

    // Group reactions by emoji
    const reactionCounts = (item.reactions || []).reduce((acc, r) => {
      acc[r.emoji] = (acc[r.emoji] || 0) + 1;
      return acc;
    }, {});
    const myReactions = new Set(
      (item.reactions || [])
        .filter((r) => String(r.employee_id) === String(currentEmployeeId))
        .map((r) => r.emoji)
    );

    return (
      <View style={[styles.messageWrapper, isMine ? styles.wrapperMine : styles.wrapperOther]}>
        {/* Floating Quick Reaction Toolbar */}
        {isReactionOpen && (
          <View style={[styles.reactionToolbar, isMine ? styles.toolbarMine : styles.toolbarOther]}>
            {REACTION_EMOJIS.map((emoji) => (
              <TouchableOpacity
                key={emoji}
                style={[
                  styles.reactionBtn,
                  myReactions.has(emoji) && styles.reactionBtnActive,
                ]}
                onPress={() => handleToggleReaction(item._id, emoji)}
              >
                <Text style={styles.reactionBtnEmoji}>{emoji}</Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              onPress={() => setActiveReactionMsgId(null)}
              style={styles.reactionCloseBtn}
            >
              <X size={14} color="#64748B" />
            </TouchableOpacity>
          </View>
        )}

        <View style={[styles.messageRow, isMine ? styles.messageRowMine : styles.messageRowOther]}>
          {!isMine && (
            <View style={styles.avatarTiny}>
              <Text style={styles.avatarTinyText}>{senderName.slice(0, 1).toUpperCase()}</Text>
            </View>
          )}

          <TouchableOpacity
            activeOpacity={0.9}
            onLongPress={() => setActiveReactionMsgId(isReactionOpen ? null : item._id)}
            style={[styles.bubble, isMine ? styles.bubbleMine : styles.bubbleOther]}
          >
            {/* Sender Name in Group */}
            {!isMine && isGroup && (
              <Text style={styles.senderLabel}>{senderName}</Text>
            )}

            {/* Quoted Message Preview */}
            {item.reply_to && (
              <View style={[styles.quoteCard, isMine ? styles.quoteCardMine : styles.quoteCardOther]}>
                <Text style={styles.quoteSender}>
                  {item.reply_to.sender_id?.full_name || 'Đồng nghiệp'}
                </Text>
                <Text style={styles.quoteContent} numberOfLines={2}>
                  {item.reply_to.content || '[Tệp / Hình ảnh]'}
                </Text>
              </View>
            )}

            {/* Message Content */}
            <Text style={[styles.messageText, isMine ? styles.messageTextMine : styles.messageTextOther]}>
              {item.content}
            </Text>

            {/* Footer: Time + Status + Action icons */}
            <View style={styles.bubbleFooter}>
              <Text style={[styles.timeText, isMine ? styles.timeTextMine : styles.timeTextOther]}>
                {formatMessageTime(item.createdAt)}
              </Text>
              {isMine && (
                <View style={styles.statusWrap}>
                  {renderStatusIcon(item.status)}
                </View>
              )}
            </View>
          </TouchableOpacity>

          {/* Quick Actions (Smile, Reply) */}
          <View style={styles.rowActions}>
            <TouchableOpacity
              onPress={() => setActiveReactionMsgId(isReactionOpen ? null : item._id)}
              style={styles.actionIconBtn}
            >
              <Smile size={14} color="#64748B" />
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setReplyingTo(item)}
              style={styles.actionIconBtn}
            >
              <CornerUpLeft size={14} color="#64748B" />
            </TouchableOpacity>
          </View>
        </View>

        {/* Failed Message Retry Prompt */}
        {isFailed && (
          <TouchableOpacity
            style={styles.retryWrap}
            onPress={() => handleRetrySend(item)}
          >
            <RefreshCw size={12} color="#EF4444" />
            <Text style={styles.retryText}>Gửi thất bại. Nhấn để thử lại</Text>
          </TouchableOpacity>
        )}

        {/* Reaction Pill Counters */}
        {Object.keys(reactionCounts).length > 0 && (
          <View style={[styles.reactionPillsWrap, isMine ? styles.pillsMine : styles.pillsOther]}>
            {Object.entries(reactionCounts).map(([emoji, count]) => {
              const reacted = myReactions.has(emoji);
              return (
                <TouchableOpacity
                  key={emoji}
                  style={[styles.reactionPill, reacted && styles.reactionPillActive]}
                  onPress={() => handleToggleReaction(item._id, emoji)}
                >
                  <Text style={styles.pillEmoji}>{emoji}</Text>
                  {count > 1 && <Text style={styles.pillCount}>{count}</Text>}
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </View>
    );
  };

  const typingNames = Object.values(typingUsers);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.keyboardContainer}
        >
          <View style={[styles.innerContainer, isTabletOrWeb && styles.innerContainerTablet]}>
            {/* Header */}
            <View style={styles.header}>
              <TouchableOpacity style={styles.backBtn} onPress={onClose}>
                <ArrowLeft size={22} color={colors.text} />
              </TouchableOpacity>
              <View style={styles.avatarHeader}>
                {isGroup ? (
                  <Users size={18} color={colors.primary} />
                ) : (
                  <User size={18} color={colors.primary} />
                )}
              </View>
              <TouchableOpacity
                style={styles.headerTitleWrap}
                onPress={() => isGroup && setMembersModalOpen(true)}
                activeOpacity={isGroup ? 0.7 : 1}
              >
                <Text style={styles.headerTitle} numberOfLines={1}>
                  {title}
                </Text>
                <Text style={styles.headerSubtitle} numberOfLines={1}>
                  {subtitle}
                </Text>
              </TouchableOpacity>

              {/* In-chat search toggle */}
              <TouchableOpacity
                style={styles.headerActionBtn}
                onPress={() => {
                  setSearchOpen(!searchOpen);
                  if (searchOpen) setSearchResults(null);
                }}
              >
                <Search size={19} color={searchOpen ? colors.primary : '#64748B'} />
              </TouchableOpacity>

              {/* Group info / member button */}
              {isGroup && (
                <TouchableOpacity
                  style={styles.headerActionBtn}
                  onPress={() => setMembersModalOpen(true)}
                >
                  <Users size={19} color={colors.primary} />
                </TouchableOpacity>
              )}
            </View>

            {/* In-Chat Search Bar */}
            {searchOpen && (
              <View style={styles.searchBar}>
                <TextInput
                  style={styles.searchInput}
                  placeholder="Tìm kiếm nội dung tin nhắn..."
                  placeholderTextColor="#64748B"
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  onSubmitEditing={handleSearch}
                  returnKeyType="search"
                  autoFocus
                />
                {searching ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <TouchableOpacity onPress={handleSearch} style={styles.searchSubmitBtn}>
                    <Search size={16} color="#FFFFFF" />
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* Search Results Drawer */}
            {searchResults && (
              <View style={styles.searchResultsBox}>
                <View style={styles.searchResultsHeader}>
                  <Text style={styles.searchResultsTitle}>
                    Tìm thấy {searchResults.length} tin nhắn phù hợp
                  </Text>
                  <TouchableOpacity onPress={() => setSearchResults(null)}>
                    <X size={16} color="#64748B" />
                  </TouchableOpacity>
                </View>
                <FlatList
                  data={searchResults}
                  keyExtractor={(m) => m._id}
                  renderItem={({ item }) => (
                    <TouchableOpacity
                      style={styles.searchResultItem}
                      onPress={() => {
                        // Highlight or jump to message
                        setSearchResults(null);
                        setSearchOpen(false);
                      }}
                    >
                      <Text style={styles.searchResultSender}>
                        {item.sender_id?.full_name || 'Đồng nghiệp'}
                      </Text>
                      <Text style={styles.searchResultContent} numberOfLines={1}>
                        {item.content}
                      </Text>
                    </TouchableOpacity>
                  )}
                  style={{ maxHeight: 160 }}
                />
              </View>
            )}

            {/* Pagination Banner: Load Older Messages */}
            {hasMore && !loading && messages.length >= 30 && (
              <TouchableOpacity
                style={styles.loadMoreBtn}
                onPress={loadOlderMessages}
                disabled={loadingMore}
              >
                {loadingMore ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={styles.loadMoreText}>Cuộn lên / Tải tin nhắn cũ hơn</Text>
                )}
              </TouchableOpacity>
            )}

            {/* Message Stream */}
            {loading ? (
              <View style={styles.centerLoading}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={styles.loadingText}>Đang kết nối phòng chat trực tuyến...</Text>
              </View>
            ) : (
              <FlatList
                ref={flatListRef}
                data={messages}
                keyExtractor={(item, index) => item._id || item.client_message_id || String(index)}
                renderItem={renderMessageItem}
                contentContainerStyle={[styles.messageList, { paddingBottom: 16 }]}
                onContentSizeChange={() => {
                  if (!loadingMore) {
                    flatListRef.current?.scrollToEnd({ animated: false });
                  }
                }}
                ListEmptyComponent={
                  <View style={styles.emptyWrap}>
                    <Text style={styles.emptyText}>Chưa có tin nhắn nào trong hội thoại này.</Text>
                    <Text style={styles.emptySub}>
                      Hãy gửi tin nhắn đầu tiên để bắt đầu trao đổi công việc!
                    </Text>
                  </View>
                }
              />
            )}

            {/* Realtime Typing Indicator */}
            {typingNames.length > 0 && (
              <View style={styles.typingIndicatorWrap}>
                <View style={styles.typingDots}>
                  <Text style={styles.typingText}>
                    {typingNames.join(', ')} đang soạn tin nhắn...
                  </Text>
                </View>
              </View>
            )}

            {/* Replying Banner */}
            {replyingTo && (
              <View style={styles.replyBanner}>
                <View style={styles.replyBannerContent}>
                  <Text style={styles.replyBannerSender}>
                    Đang trả lời {replyingTo.sender_id?.full_name || 'Đồng nghiệp'}
                  </Text>
                  <Text style={styles.replyBannerText} numberOfLines={1}>
                    {replyingTo.content}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setReplyingTo(null)} style={styles.replyCloseBtn}>
                  <X size={16} color="#64748B" />
                </TouchableOpacity>
              </View>
            )}

            {/* Bottom Input Bar */}
            <View style={[styles.inputBar, { paddingBottom: Math.max(12, insets.bottom) }]}>
              <TextInput
                style={styles.textInput}
                placeholder="Nhập tin nhắn..."
                placeholderTextColor="#64748B"
                value={inputText}
                onChangeText={handleInputChange}
                multiline
                maxLength={2500}
              />
              <TouchableOpacity
                style={[styles.sendBtn, !inputText.trim() && styles.sendBtnDisabled]}
                onPress={handleSend}
                disabled={!inputText.trim() || sending}
              >
                {sending ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Send size={18} color="#FFFFFF" />
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>

        {/* Group Members & Admin Settings Modal */}
        {isGroup && (
          <Modal
            visible={membersModalOpen}
            animationType="fade"
            transparent
            onRequestClose={() => setMembersModalOpen(false)}
          >
            <View style={styles.modalOverlay}>
              <View style={[styles.membersCard, isTabletOrWeb && styles.membersCardTablet]}>
                <View style={styles.membersHeader}>
                  <View style={{ flex: 1 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <Text style={styles.membersHeaderTitle} numberOfLines={1}>
                        {title}
                      </Text>
                      {isAdmin && (
                        <TouchableOpacity
                          onPress={() => {
                            setGroupTitleDraft(conversation.title || '');
                            setEditTitleModalOpen(true);
                          }}
                        >
                          <Edit3 size={15} color={colors.primary} />
                        </TouchableOpacity>
                      )}
                    </View>
                    <Text style={styles.membersHeaderSub}>
                      {conversation.members?.length || 0} thành viên
                    </Text>
                  </View>
                  <TouchableOpacity onPress={() => setMembersModalOpen(false)} style={styles.closeBtn}>
                    <X size={20} color={colors.text} />
                  </TouchableOpacity>
                </View>

                {/* Add Member Button for Admin */}
                {isAdmin && (
                  <TouchableOpacity
                    style={styles.addMemberRowBtn}
                    onPress={handleOpenAddMembers}
                  >
                    <UserPlus size={16} color={colors.primary} />
                    <Text style={styles.addMemberRowBtnText}>Thêm đồng nghiệp vào nhóm</Text>
                  </TouchableOpacity>
                )}

                <Text style={styles.sectionLabel}>DANH SÁCH THÀNH VIÊN</Text>
                <FlatList
                  data={sortedMembers}
                  keyExtractor={(item, index) => item.employee_id?._id || String(index)}
                  renderItem={({ item }) => {
                    const emp = item.employee_id || {};
                    const isMemAdmin = item.role === 'admin' || item.is_leader;
                    const isSelf = String(emp._id) === String(currentEmployeeId);
                    return (
                      <View style={[styles.memberRow, isMemAdmin && styles.memberRowLeader]}>
                        <View style={[styles.memberAvatar, isMemAdmin && styles.memberAvatarLeader]}>
                          <Text style={[styles.memberAvatarText, isMemAdmin && styles.memberAvatarTextLeader]}>
                            {(emp.full_name || 'U').slice(0, 1).toUpperCase()}
                          </Text>
                        </View>
                        <View style={{ flex: 1, gap: 2 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <Text style={styles.memberNameText}>
                              {emp.full_name || 'Nhân viên'} {isSelf && '(Bạn)'}
                            </Text>
                            {isMemAdmin && <Crown size={14} color="#D97706" />}
                          </View>
                          <Text style={styles.memberSubText}>
                            {emp.position || 'Nhân sự'}{emp.department ? ` • ${emp.department}` : ''}
                          </Text>
                        </View>

                        {/* Admin Delete Action */}
                        {isAdmin && !isSelf && (
                          <TouchableOpacity
                            style={styles.removeMemberBtn}
                            onPress={() => handleRemoveMember(emp._id, emp.full_name)}
                          >
                            <UserMinus size={15} color="#EF4444" />
                          </TouchableOpacity>
                        )}
                      </View>
                    );
                  }}
                  contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
                />

                {/* Leave Group Button */}
                <TouchableOpacity style={styles.leaveGroupBtn} onPress={handleLeaveGroup}>
                  <LogOut size={16} color="#EF4444" />
                  <Text style={styles.leaveGroupText}>Rời khỏi nhóm này</Text>
                </TouchableOpacity>
              </View>
            </View>
          </Modal>
        )}

        {/* Modal: Select Colleagues to Add to Group */}
        <Modal
          visible={addMembersModalOpen}
          animationType="slide"
          transparent
          onRequestClose={() => setAddMembersModalOpen(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.membersCard, isTabletOrWeb && styles.membersCardTablet]}>
              <View style={styles.membersHeader}>
                <Text style={styles.membersHeaderTitle}>Thêm thành viên mới</Text>
                <TouchableOpacity onPress={() => setAddMembersModalOpen(false)}>
                  <X size={20} color={colors.text} />
                </TouchableOpacity>
              </View>
              <FlatList
                data={colleagues}
                keyExtractor={(item) => item._id}
                renderItem={({ item }) => {
                  const selected = selectedColleagueIds.includes(item._id);
                  return (
                    <TouchableOpacity
                      style={[styles.colleagueSelectRow, selected && styles.colleagueSelectedRow]}
                      onPress={() => {
                        setSelectedColleagueIds((prev) =>
                          selected
                            ? prev.filter((id) => id !== item._id)
                            : [...prev, item._id]
                        );
                      }}
                    >
                      <View style={styles.memberAvatar}>
                        <Text style={styles.memberAvatarText}>
                          {(item.full_name || 'U').slice(0, 1).toUpperCase()}
                        </Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.memberNameText}>{item.full_name}</Text>
                        <Text style={styles.memberSubText}>
                          {item.position || 'Nhân viên'} {item.department ? `• ${item.department}` : ''}
                        </Text>
                      </View>
                      {selected && <Check size={18} color={colors.primary} />}
                    </TouchableOpacity>
                  );
                }}
                ListEmptyComponent={
                  <Text style={styles.emptyColleaguesText}>Tất cả đồng nghiệp đã có trong nhóm</Text>
                }
                style={{ maxHeight: 300 }}
              />
              <TouchableOpacity
                style={[
                  styles.confirmAddBtn,
                  (!selectedColleagueIds.length || addingMembers) && styles.confirmAddBtnDisabled,
                ]}
                disabled={!selectedColleagueIds.length || addingMembers}
                onPress={handleSubmitAddMembers}
              >
                {addingMembers ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.confirmAddBtnText}>
                    Xác nhận thêm ({selectedColleagueIds.length})
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </Modal>

        {/* Modal: Edit Group Title */}
        <Modal
          visible={editTitleModalOpen}
          animationType="fade"
          transparent
          onRequestClose={() => setEditTitleModalOpen(false)}
        >
          <View style={styles.modalOverlay}>
            <View style={[styles.membersCard, { maxHeight: 220 }]}>
              <Text style={styles.membersHeaderTitle}>Đổi tên nhóm chat</Text>
              <TextInput
                style={[styles.textInput, { marginTop: 12, marginBottom: 16 }]}
                value={groupTitleDraft}
                onChangeText={setGroupTitleDraft}
                placeholder="Nhập tên mới của nhóm..."
                placeholderTextColor="#64748B"
              />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <TouchableOpacity
                  style={[styles.confirmAddBtn, { flex: 1, backgroundColor: '#E2E8F0' }]}
                  onPress={() => setEditTitleModalOpen(false)}
                >
                  <Text style={{ color: '#475569', fontWeight: '600' }}>Hủy</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.confirmAddBtn, { flex: 1 }]}
                  onPress={handleUpdateTitle}
                >
                  <Text style={styles.confirmAddBtnText}>Lưu</Text>
                </TouchableOpacity>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  keyboardContainer: {
    flex: 1,
  },
  innerContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  innerContainerTablet: {
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: '#E2E8F0',
  },
  header: {
    backgroundColor: '#FFFFFF',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#DBE4F0',
    gap: 10,
    minHeight: 62,
    paddingVertical: 8,
  },
  backBtn: {
    padding: 6,
    borderRadius: 8,
  },
  avatarHeader: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DBE4F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
  },
  headerTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#64748B',
  },
  headerActionBtn: {
    padding: 6,
    borderRadius: 8,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  searchInput: {
    flex: 1,
    backgroundColor: '#F1F5F9',
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontSize: 14,
    color: colors.text,
  },
  searchSubmitBtn: {
    backgroundColor: colors.primary,
    padding: 8,
    borderRadius: 8,
  },
  searchResultsBox: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#CBD5E1',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  searchResultsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  searchResultsTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  searchResultItem: {
    paddingVertical: 6,
    borderBottomWidth: 0.5,
    borderBottomColor: '#F1F5F9',
  },
  searchResultSender: {
    fontSize: 11,
    fontWeight: '600',
    color: '#475569',
  },
  searchResultContent: {
    fontSize: 13,
    color: colors.text,
  },
  loadMoreBtn: {
    alignSelf: 'center',
    paddingVertical: 8,
    paddingHorizontal: 16,
    marginVertical: 4,
    backgroundColor: '#DBE4F0',
    borderRadius: 16,
  },
  loadMoreText: {
    fontSize: 12,
    color: colors.primary,
    fontWeight: '600',
  },
  messageList: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  centerLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    color: '#64748B',
  },
  emptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
    gap: 6,
  },
  emptyText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
  },
  emptySub: {
    fontSize: 13,
    color: '#64748B',
    textAlign: 'center',
    paddingHorizontal: 20,
  },
  systemBubble: {
    alignSelf: 'center',
    backgroundColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 4,
    marginVertical: 6,
  },
  systemText: {
    fontSize: 12,
    color: '#475569',
    textAlign: 'center',
  },
  messageWrapper: {
    marginVertical: 4,
    position: 'relative',
  },
  wrapperMine: {
    alignItems: 'flex-end',
  },
  wrapperOther: {
    alignItems: 'flex-start',
  },
  messageRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    maxWidth: '85%',
  },
  messageRowMine: {
    justifyContent: 'flex-end',
    flexDirection: 'row',
  },
  messageRowOther: {
    justifyContent: 'flex-start',
  },
  avatarTiny: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#DFECFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 2,
  },
  avatarTinyText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  bubble: {
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    maxWidth: '100%',
  },
  bubbleMine: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 2,
  },
  bubbleOther: {
    backgroundColor: '#FFFFFF',
    borderBottomLeftRadius: 2,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  senderLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
    marginBottom: 3,
  },
  quoteCard: {
    borderLeftWidth: 3,
    paddingLeft: 8,
    paddingVertical: 2,
    marginBottom: 6,
    borderRadius: 4,
  },
  quoteCardMine: {
    borderLeftColor: '#A5B4FC',
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
  },
  quoteCardOther: {
    borderLeftColor: colors.primary,
    backgroundColor: '#F8FAFC',
  },
  quoteSender: {
    fontSize: 11,
    fontWeight: '700',
    color: '#38BDF8',
  },
  quoteContent: {
    fontSize: 12,
    color: '#E2E8F0',
  },
  messageText: {
    fontSize: 15,
    lineHeight: 22,
  },
  messageTextMine: {
    color: '#FFFFFF',
  },
  messageTextOther: {
    color: colors.text,
  },
  bubbleFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
    marginTop: 4,
  },
  timeText: {
    fontSize: 10,
  },
  timeTextMine: {
    color: 'rgba(255, 255, 255, 0.75)',
  },
  timeTextOther: {
    color: '#64748B',
  },
  statusWrap: {
    marginLeft: 2,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginBottom: 4,
  },
  actionIconBtn: {
    padding: 4,
    borderRadius: 12,
  },
  reactionToolbar: {
    position: 'absolute',
    top: -38,
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    paddingHorizontal: 8,
    paddingVertical: 4,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 5,
    elevation: 4,
    zIndex: 100,
    gap: 6,
    alignItems: 'center',
  },
  toolbarMine: {
    right: 0,
  },
  toolbarOther: {
    left: 34,
  },
  reactionBtn: {
    padding: 3,
    borderRadius: 12,
  },
  reactionBtnActive: {
    backgroundColor: '#DBE4F0',
  },
  reactionBtnEmoji: {
    fontSize: 18,
  },
  reactionCloseBtn: {
    padding: 3,
  },
  reactionPillsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 3,
  },
  pillsMine: {
    justifyContent: 'flex-end',
  },
  pillsOther: {
    marginLeft: 34,
    justifyContent: 'flex-start',
  },
  reactionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 2,
    gap: 3,
  },
  reactionPillActive: {
    borderColor: colors.primary,
    backgroundColor: '#DBE4F0',
  },
  pillEmoji: {
    fontSize: 12,
  },
  pillCount: {
    fontSize: 10,
    fontWeight: '600',
    color: colors.text,
  },
  retryWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    marginTop: 2,
  },
  retryText: {
    fontSize: 11,
    color: '#EF4444',
  },
  typingIndicatorWrap: {
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  typingDots: {
    backgroundColor: '#DBE4F0',
    borderRadius: 12,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: 'flex-start',
  },
  typingText: {
    fontSize: 11,
    color: colors.primary,
    fontStyle: 'italic',
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    borderLeftWidth: 4,
    borderLeftColor: colors.primary,
  },
  replyBannerContent: {
    flex: 1,
    gap: 2,
  },
  replyBannerSender: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.primary,
  },
  replyBannerText: {
    fontSize: 12,
    color: '#475569',
  },
  replyCloseBtn: {
    padding: 6,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#DBE4F0',
    gap: 8,
  },
  textInput: {
    flex: 1,
    minHeight: 46,
    maxHeight: 120,
    backgroundColor: colors.surface,
    borderRadius: 15,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 15,
    color: colors.text,
    borderColor: '#C6D3E4',
    borderWidth: 1,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    backgroundColor: '#CBD5E1',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  membersCard: {
    width: '100%',
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 18,
    gap: 12,
  },
  membersCardTablet: {
    maxWidth: 520,
  },
  membersHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  membersHeaderTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: colors.text,
  },
  membersHeaderSub: {
    fontSize: 12,
    color: '#64748B',
  },
  closeBtn: {
    padding: 4,
  },
  addMemberRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#DBE4F0',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 10,
  },
  addMemberRowBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.primary,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#64748B',
    marginTop: 4,
    letterSpacing: 0.5,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: '#F8FAFC',
    gap: 10,
  },
  memberRowLeader: {
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  memberAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#DBE4F0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  memberAvatarLeader: {
    backgroundColor: '#FEF3C7',
  },
  memberAvatarText: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  memberAvatarTextLeader: {
    color: '#D97706',
  },
  memberNameText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  memberSubText: {
    fontSize: 12,
    color: '#64748B',
  },
  removeMemberBtn: {
    padding: 8,
  },
  leaveGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
    marginTop: 4,
  },
  leaveGroupText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#EF4444',
  },
  colleagueSelectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    gap: 10,
  },
  colleagueSelectedRow: {
    backgroundColor: '#DBE4F0',
  },
  emptyColleaguesText: {
    textAlign: 'center',
    paddingVertical: 20,
    color: '#64748B',
  },
  confirmAddBtn: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
    marginTop: 8,
  },
  confirmAddBtnDisabled: {
    backgroundColor: '#CBD5E1',
  },
  confirmAddBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 14,
  },
});
