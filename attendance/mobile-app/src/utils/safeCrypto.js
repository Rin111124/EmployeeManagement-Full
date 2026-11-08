/**
 * safeCrypto.js
 * Graceful fallback wrapper for ExpoCrypto native module.
 * Falls back to React Native / Hermes standard globalThis.crypto (Web Crypto API)
 * when ExpoCrypto native module is not installed in the client binary.
 */

let _expoCryptoModule = null;
let _expoCryptoFailed = false;

function getExpoCrypto() {
  if (_expoCryptoFailed) return null;
  if (_expoCryptoModule) return _expoCryptoModule;
  try {
    _expoCryptoModule = require('expo-crypto');
    return _expoCryptoModule;
  } catch (_err) {
    _expoCryptoFailed = true;
    return null;
  }
}

export const CryptoDigestAlgorithm = {
  SHA256: 'SHA-256',
  SHA384: 'SHA-384',
  SHA512: 'SHA-512',
  SHA1: 'SHA-1',
  MD5: 'MD5',
};

export function randomUUID() {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.randomUUID) {
      return ExpoCrypto.randomUUID();
    }
  } catch {}
  try {
    if (globalThis.crypto?.randomUUID) {
      return globalThis.crypto.randomUUID();
    }
  } catch {}
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getRandomValues(typedArray) {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.getRandomValues) {
      return ExpoCrypto.getRandomValues(typedArray);
    }
  } catch {}
  try {
    if (globalThis.crypto?.getRandomValues) {
      return globalThis.crypto.getRandomValues(typedArray);
    }
  } catch {}
  for (let i = 0; i < typedArray.length; i++) {
    typedArray[i] = (Math.random() * 256) | 0;
  }
  return typedArray;
}

export async function getRandomBytesAsync(count) {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.getRandomBytesAsync) {
      return await ExpoCrypto.getRandomBytesAsync(count);
    }
  } catch {}
  const array = new Uint8Array(count);
  return getRandomValues(array);
}

export async function digest(algorithm, data) {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.digest) {
      return await ExpoCrypto.digest(algorithm, data);
    }
  } catch {}
  if (globalThis.crypto?.subtle) {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const algoName = algorithm === CryptoDigestAlgorithm.SHA256 ? 'SHA-256' : algorithm;
    return await globalThis.crypto.subtle.digest(algoName, bytes);
  }
  throw new Error('Web Crypto API not available');
}

export async function digestStringAsync(algorithm, data) {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.digestStringAsync) {
      return await ExpoCrypto.digestStringAsync(algorithm, data);
    }
  } catch {}
  const buf = await digest(algorithm, data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export default {
  randomUUID,
  getRandomValues,
  getRandomBytesAsync,
  digest,
  digestStringAsync,
  CryptoDigestAlgorithm,
};

