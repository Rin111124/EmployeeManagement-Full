/**
 * safeCrypto.js
 * Graceful fallback wrapper for ExpoCrypto native module.
 * Falls back to React Native / Hermes standard globalThis.crypto (Web Crypto API)
 * or pure JavaScript when ExpoCrypto native module is not installed in the client binary.
 */

let _expoCryptoModule = null;
let _hasNativeChecked = false;
let _hasNativeExpoCrypto = false;

function isExpoCryptoAvailable() {
  if (_hasNativeChecked) return _hasNativeExpoCrypto;
  _hasNativeChecked = true;
  try {
    // 1. Direct check on global Expo module registry
    if (globalThis?.expo?.modules?.ExpoCrypto) {
      _hasNativeExpoCrypto = true;
      return true;
    }
    // 2. Safe check via requireOptionalNativeModule without throwing
    const expoModulesCore = require('expo-modules-core');
    if (typeof expoModulesCore?.requireOptionalNativeModule === 'function') {
      const nativeMod = expoModulesCore.requireOptionalNativeModule('ExpoCrypto');
      if (nativeMod) {
        _hasNativeExpoCrypto = true;
        return true;
      }
    }
  } catch (_err) {
    // Environment does not support expo-modules-core (Node tests, non-Expo runtime)
  }
  _hasNativeExpoCrypto = false;
  return false;
}

function getExpoCrypto() {
  if (!isExpoCryptoAvailable()) return null;
  if (_expoCryptoModule) return _expoCryptoModule;
  try {
    _expoCryptoModule = require('expo-crypto');
    return _expoCryptoModule;
  } catch (_err) {
    return null;
  }
}

// Pure JS SHA-256 implementation (ensures digest always succeeds even without Web Crypto subtle)
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function sha256Bytes(bytes) {
  const input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;

  const len = input.length;
  const paddedLen = (((len + 8) >> 6) + 1) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[len] = 0x80;

  const view = new DataView(padded.buffer);
  const bitLenHi = Math.floor((len * 8) / 0x100000000);
  const bitLenLo = (len * 8) >>> 0;
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  const w = new Uint32Array(64);
  const rotr = (n, x) => (x >>> n) | (x << (32 - n));

  for (let i = 0; i < paddedLen; i += 64) {
    for (let t = 0; t < 16; t++) {
      w[t] = view.getUint32(i + t * 4, false);
    }
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(7, w[t - 15]) ^ rotr(18, w[t - 15]) ^ (w[t - 15] >>> 3);
      const s1 = rotr(17, w[t - 2]) ^ rotr(19, w[t - 2]) ^ (w[t - 2] >>> 10);
      w[t] = (((w[t - 16] + s0) >>> 0) + ((w[t - 7] + s1) >>> 0)) >>> 0;
    }

    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;

    for (let t = 0; t < 64; t++) {
      const s1 = rotr(6, e) ^ rotr(11, e) ^ rotr(25, e);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (((h + s1) >>> 0) + ((ch + SHA256_K[t]) >>> 0) + w[t]) >>> 0;
      const s0 = rotr(2, a) ^ rotr(13, a) ^ rotr(22, a);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new Uint8Array(32);
  const outView = new DataView(out.buffer);
  [h0, h1, h2, h3, h4, h5, h6, h7].forEach((val, idx) => outView.setUint32(idx * 4, val, false));
  return out;
}

function sha256Hex(bytes) {
  const hash = sha256Bytes(bytes);
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('');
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
  if (algorithm === CryptoDigestAlgorithm.SHA256 || algorithm === 'SHA-256') {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    const hashBytes = sha256Bytes(bytes);
    return hashBytes.buffer;
  }
  throw new Error(`Crypto digest not available for algorithm: ${algorithm}`);
}

export async function digestStringAsync(algorithm, data) {
  try {
    const ExpoCrypto = getExpoCrypto();
    if (ExpoCrypto?.digestStringAsync) {
      return await ExpoCrypto.digestStringAsync(algorithm, data);
    }
  } catch {}
  if (algorithm === CryptoDigestAlgorithm.SHA256 || algorithm === 'SHA-256') {
    const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
    return sha256Hex(bytes);
  }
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
