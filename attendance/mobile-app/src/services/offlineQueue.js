import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { createOfflineQueue } from './queueStorage.mjs';

const OFFLINE_KEY_STORAGE = 'kiosk_offline_queue_key_v1';
let deviceKey;

async function loadKey() {
  if (!await SecureStore.isAvailableAsync()) throw new Error('Thiết bị không hỗ trợ lưu khóa an toàn');
  const stored = await SecureStore.getItemAsync(OFFLINE_KEY_STORAGE);
  if (stored) return Crypto.AESEncryptionKey.import(stored, 'hex');
  const key = await Crypto.AESEncryptionKey.generate(256);
  await SecureStore.setItemAsync(OFFLINE_KEY_STORAGE, await key.encoded('hex'));
  return key;
}

function getKey() {
  if (!deviceKey) deviceKey = loadKey().catch(error => {
    deviceKey = undefined;
    throw error;
  });
  return deviceKey;
}

async function encrypt(embedding) {
  const bytes = new TextEncoder().encode(JSON.stringify(embedding));
  const sealed = await Crypto.aesEncryptAsync(bytes, await getKey());
  return 'expo-gcm:' + await sealed.combined('base64');
}

async function decrypt(blob) {
  // Device key access may temporarily fail after a restart. Keep those scans
  // for retry. Only an individual unreadable record goes to reconciliation.
  const legacy = Array.isArray(blob) || (typeof blob === 'string' && blob.startsWith('raw:'));
  const key = legacy ? null : await getKey();
  try {
    const embedding = await decodeRecord(blob, key);
    if (Array.isArray(embedding) && embedding.length && embedding.every(Number.isFinite)) return embedding;
  } catch {
    // Never log biometric material or the encrypted blob.
  }
  throw Object.assign(new Error('Không đọc được dữ liệu lượt quét'), { code: 'INVALID_OFFLINE_DATA' });
}

async function decodeRecord(blob, key) {
  // Read pre-upgrade entries until their first successful delivery or expiry.
  if (Array.isArray(blob)) return blob;
  if (blob.startsWith('raw:')) return JSON.parse(blob.slice(4));
  let combined;
  if (blob.startsWith('aes-gcm:')) {
    const [, iv, ciphertext] = blob.split(':');
    combined = Uint8Array.from((iv + ciphertext).match(/../g), byte => parseInt(byte, 16));
  } else if (blob.startsWith('expo-gcm:')) {
    combined = blob.slice('expo-gcm:'.length);
  } else throw new Error('Dữ liệu chấm công không hợp lệ');
  const bytes = await Crypto.aesDecryptAsync(Crypto.AESSealedData.fromCombined(combined), key);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export const offlineQueue = createOfflineQueue({
  storage: AsyncStorage, encrypt, decrypt, randomUUID: Crypto.randomUUID,
});
