import { File } from 'expo-file-system';
import * as LegacyFileSystem from 'expo-file-system/legacy';
import { aiApi } from './api';

/**
 * Safely delete photo file from disk to ensure zero-leakage of raw biometric images.
 * Fail-closed design: If deletion fails, throw an error.
 */
export async function deletePhoto(photoUri) {
  if (!photoUri) return;
  try {
    // 1. Try modern File API (Expo SDK 54+)
    if (typeof File === 'function') {
      try {
        const file = new File(photoUri);
        if (typeof file?.delete === 'function') {
          if (file.exists) {
            file.delete();
          }
          return;
        }
      } catch {
        // Fall back to legacy API if File constructor fails on URI scheme
      }
    }

    // 2. Fallback to legacy API
    if (LegacyFileSystem?.deleteAsync) {
      await LegacyFileSystem.deleteAsync(photoUri, { idempotent: true });
    }
  } catch (err) {
    console.error('[SECURITY] Captured face image could not be deleted:', err.message);
    throw new Error('Captured face image could not be deleted fail-closed');
  }
}

/**
 * Capture frame, extract embeddings via AI service, and immediately
 * purge the raw image from local storage (Zero-Leakage guarantee).
 */
export async function capturePhotoFeatures(cameraRef, config, challengeToken = null, actionRequired = null, onPrompt = null) {
  if (!cameraRef?.current?.takePictureAsync) {
    throw new Error('Camera is not ready');
  }

  let photo1 = null;
  let photo2 = null;
  try {
    // 1. Chụp khung hình thứ nhất với độ nét cao (quality 0.85 giúp bảo toàn chi tiết đường nét khuôn mặt)
    photo1 = await cameraRef.current.takePictureAsync({
      quality: 0.85,
      base64: false,
      skipProcessing: false,
      shutterSound: false,
    });

    if (!photo1?.uri) {
      throw new Error('Camera failed to capture photo');
    }

    // 2. Chụp khung hình thứ hai CHỈ KHI có thử thách cử động chủ động (Active Action Challenge)
    // Đối với nhận diện thông thường (Passive PAD), mô hình ONNX đã phân tích liveness trên đơn khung hình trong 150ms.
    const requiresActionChallenge = actionRequired && actionRequired !== 'none';
    if (requiresActionChallenge) {
      const prompts = {
        turn_left: 'Xoay nhẹ sang trái và giữ yên',
        turn_right: 'Xoay nhẹ sang phải và giữ yên',
        nod: 'Cúi nhẹ đầu và giữ yên',
        blink: 'Nhắm mắt và giữ yên trong giây lát',
      };
      if (!prompts[actionRequired]) throw new Error('Yêu cầu xác minh không được hỗ trợ.');
      onPrompt?.(prompts[actionRequired]);
      await new Promise(resolve => setTimeout(resolve, 1500));
      photo2 = await cameraRef?.current?.takePictureAsync({
        quality: 0.85, base64: false, skipProcessing: false, shutterSound: false,
      });
      if (!photo2?.uri) throw new Error('Chưa chụp được động tác. Vui lòng quét lại.');
      onPrompt?.('Đang kiểm tra hai khung hình…');
    }

    const result = await aiApi.extractFeatures(photo1.uri, config, photo2?.uri, challengeToken, actionRequired);
    return result;
  } finally {
    if (photo1?.uri) {
      await deletePhoto(photo1.uri);
    }
    if (photo2?.uri) {
      await deletePhoto(photo2.uri);
    }
  }
}
