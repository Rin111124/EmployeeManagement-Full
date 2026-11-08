import { io } from 'socket.io-client';

let socket = null;
let currentToken = null;
let currentOrigin = null;

function extractSocketOrigin(adminUrl) {
  if (!adminUrl) return '';
  try {
    const parsed = new URL(adminUrl);
    return `${parsed.protocol}//${parsed.host}`;
  } catch (_e) {
    // Fallback: strip /api/v1 or trailing path
    return adminUrl.replace(/\/api\/v1\/?$/, '').replace(/\/+$/, '');
  }
}

export function initChatSocket(adminUrl, token) {
  const origin = extractSocketOrigin(adminUrl);
  if (!origin || !token) return null;

  if (socket && currentToken === token && currentOrigin === origin) {
    if (!socket.connected) {
      socket.connect();
    }
    return socket;
  }

  if (socket) {
    socket.disconnect();
    socket = null;
  }

  currentOrigin = origin;
  currentToken = token;

  socket = io(origin, {
    auth: { token },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 10000,
  });

  socket.on('connect_error', (err) => {
    // Quietly log or ignore
    if (__DEV__) {
      console.log('[ChatSocket] connect error:', err?.message);
    }
  });

  return socket;
}

export function getChatSocket() {
  return socket;
}

export function disconnectChatSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
    currentToken = null;
    currentOrigin = null;
  }
}

