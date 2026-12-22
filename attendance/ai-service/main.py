import os
import tempfile
import asyncio
import time
from collections import defaultdict
from typing import List, Optional
import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Header, UploadFile, Request
from insightface.app import FaceAnalysis
from pydantic import BaseModel
import onnxruntime as ort
import cv2
import hashlib
import hmac
import json
import uuid

# Concurrency control & inference timeout
MAX_CONCURRENT_INFERENCES = int(os.environ.get("MAX_CONCURRENT_INFERENCES", "3"))
INFERENCE_TIMEOUT_SECONDS = float(os.environ.get("INFERENCE_TIMEOUT_SECONDS", "10.0"))
_inference_semaphore = asyncio.Semaphore(MAX_CONCURRENT_INFERENCES)

# Per-device / per-client / global rate limiting (DoS prevention & bounded memory)
AI_RATE_LIMIT_REQUESTS = int(os.environ.get("AI_RATE_LIMIT_REQUESTS", "60"))
AI_RATE_LIMIT_WINDOW_SECONDS = int(os.environ.get("AI_RATE_LIMIT_WINDOW_SECONDS", "60"))
AI_GLOBAL_RATE_LIMIT_REQUESTS = int(os.environ.get("AI_GLOBAL_RATE_LIMIT_REQUESTS", "300"))
AI_RATE_LIMIT_MAX_ENTRIES = int(os.environ.get("AI_RATE_LIMIT_MAX_ENTRIES", "2000"))

_request_history: dict[str, list[float]] = {}
_global_request_history: list[float] = []
_rate_limit_lock = asyncio.Lock()


def _prune_expired_history(now: float, window_start: float) -> None:
    """Prunes expired request timestamps and bounds in-memory dictionary size."""
    global _request_history, _global_request_history
    _global_request_history = [t for t in _global_request_history if t > window_start]

    keys_to_delete = []
    for key, timestamps in _request_history.items():
        valid_ts = [t for t in timestamps if t > window_start]
        if valid_ts:
            _request_history[key] = valid_ts
        else:
            keys_to_delete.append(key)
    for k in keys_to_delete:
        del _request_history[k]

    # Enforce strict memory cap to prevent unbounded growth from randomized client IDs
    if len(_request_history) > AI_RATE_LIMIT_MAX_ENTRIES:
        sorted_keys = sorted(
            _request_history.keys(),
            key=lambda k: _request_history[k][-1] if _request_history[k] else 0,
        )
        overflow = len(_request_history) - AI_RATE_LIMIT_MAX_ENTRIES
        for k in sorted_keys[:overflow]:
            del _request_history[k]


async def _check_rate_limit(request: Request, x_device_id: str = "") -> None:
    now = time.time()
    window_start = now - AI_RATE_LIMIT_WINDOW_SECONDS
    client_ip = request.client.host if request.client else "unknown"

    async with _rate_limit_lock:
        _prune_expired_history(now, window_start)

        # 1. Global Rate Limit Check (Protects entire inference engine capacity)
        if len(_global_request_history) >= AI_GLOBAL_RATE_LIMIT_REQUESTS:
            retry_after = int(_global_request_history[0] + AI_RATE_LIMIT_WINDOW_SECONDS - now) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Global AI inference rate limit exceeded. Maximum {AI_GLOBAL_RATE_LIMIT_REQUESTS} requests per {AI_RATE_LIMIT_WINDOW_SECONDS}s across all clients.",
                headers={"Retry-After": str(max(1, retry_after))},
            )

        # 2. Per-IP Rate Limit Check (Prevents DoS from spoofed device IDs)
        ip_recent = _request_history.get(client_ip, [])
        if len(ip_recent) >= AI_RATE_LIMIT_REQUESTS:
            retry_after = int(ip_recent[0] + AI_RATE_LIMIT_WINDOW_SECONDS - now) + 1
            raise HTTPException(
                status_code=429,
                detail=f"Rate limit exceeded for IP. Maximum {AI_RATE_LIMIT_REQUESTS} requests per {AI_RATE_LIMIT_WINDOW_SECONDS}s.",
                headers={"Retry-After": str(max(1, retry_after))},
            )

        # 3. Composite Device Rate Limit Check (if device ID provided)
        cleaned_device_id = x_device_id.strip() if x_device_id else ""
        if cleaned_device_id:
            dev_key = f"dev:{cleaned_device_id}"
            dev_recent = _request_history.get(dev_key, [])
            if len(dev_recent) >= AI_RATE_LIMIT_REQUESTS:
                retry_after = int(dev_recent[0] + AI_RATE_LIMIT_WINDOW_SECONDS - now) + 1
                raise HTTPException(
                    status_code=429,
                    detail=f"Rate limit exceeded for device. Maximum {AI_RATE_LIMIT_REQUESTS} requests per {AI_RATE_LIMIT_WINDOW_SECONDS}s.",
                    headers={"Retry-After": str(max(1, retry_after))},
                )
            dev_recent.append(now)
            _request_history[dev_key] = dev_recent

        # Record IP and global occurrences
        ip_recent.append(now)
        _request_history[client_ip] = ip_recent
        _global_request_history.append(now)

app = FastAPI(title="Attendance AI Engine (InsightFace)")

# ── API Key Authentication ────────────────────────────────────────────────────
# Set AI_API_KEY in your environment (or .env.docker).
# If not set, auth is disabled and a warning is printed (development only).
_AI_API_KEY = os.environ.get("AI_API_KEY", "")
_AI_ATTESTATION_SECRET = os.environ.get("AI_ATTESTATION_SECRET", "")
_ENVIRONMENT = os.environ.get("ENVIRONMENT") or os.environ.get("NODE_ENV") or "development"
if _ENVIRONMENT.lower() in {"production", "prod"}:
    if not _AI_API_KEY:
        raise RuntimeError("AI_API_KEY is required in production")
    if not _AI_ATTESTATION_SECRET or len(_AI_ATTESTATION_SECRET) < 32:
        raise RuntimeError("AI_ATTESTATION_SECRET must be at least 32 characters in production")

if not _AI_API_KEY:
    print(
        "WARNING: AI_API_KEY is not set. "
        "The /extract-features endpoint is unprotected. "
        "Set AI_API_KEY in production."
    )

def _verify_api_key(x_api_key: str = Header(default="")) -> None:
    """Raise 401 if the provided API key does not match the configured key."""
    if _AI_API_KEY and x_api_key != _AI_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid or missing API key")

# ── InsightFace Initialization ────────────────────────────────────────────────
# buffalo_l is the full model pack. First run downloads models (~200 MB).
# Uses DirectML for Windows GPU acceleration with CPU fallback.
available_providers = ort.get_available_providers()
preferred_providers = []
if "DmlExecutionProvider" in available_providers:
    preferred_providers.append("DmlExecutionProvider")
preferred_providers.append("CPUExecutionProvider")

DET_THRESH = float(os.environ.get("DET_THRESH", "0.45"))
det_size_raw = os.environ.get("DET_SIZE", "480,480").split(",")
try:
    DET_SIZE = (int(det_size_raw[0].strip()), int(det_size_raw[1].strip()))
except Exception:
    DET_SIZE = (480, 480)

try:
    face_app = FaceAnalysis(name='buffalo_l', providers=preferred_providers)
    face_app.prepare(ctx_id=0, det_size=DET_SIZE, det_thresh=DET_THRESH)
except Exception as e:
    print(f"Warning: Failed to initialize preferred providers, falling back to CPU: {e}")
    face_app = FaceAnalysis(name='buffalo_l', providers=['CPUExecutionProvider'])
    face_app.prepare(ctx_id=-1, det_size=DET_SIZE, det_thresh=DET_THRESH)

# ── Liveness / Presentation Attack Detection (PAD) ───────────────────────────
LIVENESS_ENABLED = os.environ.get("LIVENESS_ENABLED", "true").lower() in {"1", "true", "yes"}
LIVENESS_MODEL_PATH = os.environ.get("LIVENESS_MODEL_PATH", "")
LIVENESS_THRESHOLD = float(os.environ.get("LIVENESS_THRESHOLD", "0.70"))
if not 0 < LIVENESS_THRESHOLD <= 1:
    raise ValueError("LIVENESS_THRESHOLD must be in (0, 1]")
MIN_FACE_PIXELS = int(os.environ.get("MIN_FACE_PIXELS", "80"))
MIN_FACE_SHARPNESS = float(os.environ.get("MIN_FACE_SHARPNESS", "18"))
if MIN_FACE_PIXELS < 20 or not 0 <= MIN_FACE_SHARPNESS < float("inf"):
    raise ValueError("Invalid face quality limits")

if _ENVIRONMENT.lower() in {"production", "prod"} and not LIVENESS_ENABLED:
    raise RuntimeError("LIVENESS_ENABLED must be true in production (Presentation Attack Detection cannot be disabled)")

_pad_session = None
_pad_model_load_error = None
# Only attempt to load the PAD model when liveness detection is actually enabled.
# When disabled (e.g. development / staging), skip loading to avoid spurious
# warnings caused by the placeholder empty.onnx mounted by docker-compose.
if LIVENESS_ENABLED:
    # Resolve model path: check configured LIVENESS_MODEL_PATH or standard fallback locations
    resolved_model_path = LIVENESS_MODEL_PATH
    if not resolved_model_path or not os.path.isfile(resolved_model_path):
        candidates = [
            "/models/liveness.onnx",
            os.path.join(os.path.dirname(__file__), "models", "liveness.onnx"),
            os.path.join(os.path.dirname(__file__), "..", "..", "deployment", "secrets", "liveness.onnx")
        ]
        for cp in candidates:
            if os.path.isfile(cp):
                resolved_model_path = os.path.abspath(cp)
                break

    if resolved_model_path and os.path.isfile(resolved_model_path):
        try:
            _pad_session = ort.InferenceSession(resolved_model_path, providers=['CPUExecutionProvider'])
            LIVENESS_MODEL_PATH = resolved_model_path
            print(f"[AI] Loaded dedicated ONNX PAD model from {resolved_model_path}")
        except Exception as e:
            _pad_model_load_error = str(e)
            print(f"[AI] Warning: Failed to load ONNX PAD model from {resolved_model_path}: {e}")
    else:
        _pad_model_load_error = f"Model file not found at: {LIVENESS_MODEL_PATH or 'default paths'}"
        if _ENVIRONMENT.lower() in {"production", "prod"}:
            print(f"[AI] Warning: PAD model path specified but file does not exist: {LIVENESS_MODEL_PATH}")
elif not LIVENESS_ENABLED:
    print("[AI] Liveness/PAD detection is disabled (LIVENESS_ENABLED=false). PAD model will not be loaded.")

if _ENVIRONMENT.lower() in {"production", "prod"}:
    if not LIVENESS_MODEL_PATH or not os.path.isfile(LIVENESS_MODEL_PATH) or _pad_session is None:
        err_msg = f"Production requires a verified ONNX PAD model. Error: {_pad_model_load_error or 'LIVENESS_MODEL_PATH not configured'}"
        raise RuntimeError(err_msg)

def evaluate_face_liveness(img_bgr, face) -> dict:
    """Evaluate Presentation Attack Detection (PAD) according to ISO/IEC 30107.
    
    Performs multi-factor analysis:
    1. Texture frequency & Laplacian sharpness (detects printed paper / screens)
    2. HSV color saturation dispersion (detects flat/re-photographed displays)
    3. Facial detection confidence & geometric proportion
    4. ONNX model inference (MiniFASNet 3-class / binary deep learning PAD model)
    """
    try:
        bbox = [int(max(0, v)) for v in face.bbox]
        x1, y1, x2, y2 = bbox[0], bbox[1], bbox[2], bbox[3]
        h, w = img_bgr.shape[:2]
        x2 = min(w, x2)
        y2 = min(h, y2)

        face_crop = img_bgr[y1:y2, x1:x2]
        if face_crop.size == 0 or (x2 - x1) < 20 or (y2 - y1) < 20:
            return {"is_live": False, "score": 0.0, "method": "invalid-crop"}

        # 1. Illumination & Lighting Diagnostics
        gray_crop = cv2.cvtColor(face_crop, cv2.COLOR_BGR2GRAY)
        mean_lum = float(np.mean(gray_crop))
        std_lum = float(np.std(gray_crop))
        is_low_light = bool(mean_lum < 45.0)
        is_glare = bool(mean_lum > 215.0)

        # Backlight detection: compare face brightness to outer perimeter margin
        mx1 = max(0, x1 - int((x2 - x1) * 0.25))
        my1 = max(0, y1 - int((y2 - y1) * 0.25))
        mx2 = min(w, x2 + int((x2 - x1) * 0.25))
        my2 = min(h, y2 + int((y2 - y1) * 0.25))
        margin_gray = cv2.cvtColor(img_bgr[my1:my2, mx1:mx2], cv2.COLOR_BGR2GRAY)
        bg_lum = float(np.mean(margin_gray))
        is_backlit = bool((bg_lum - mean_lum) > 55.0)

        # Adaptive illumination equalization (CLAHE) under poor or uneven lighting
        if is_low_light or std_lum < 25.0:
            clahe = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8))
            eval_gray = clahe.apply(gray_crop)
        else:
            eval_gray = gray_crop

        # 2. Texture analysis (Laplacian variance)
        lap_var = float(cv2.Laplacian(eval_gray, cv2.CV_64F).var())
        # Genuine high-quality faces: 80 - 1200. Screen re-captures or blurred photos: < 40 or > 2000
        texture_score = min(1.0, max(0.1, (lap_var - 25.0) / 180.0))
        if lap_var > 2200.0:  # moire / halftone print grid artifact
            texture_score *= 0.6

        # 3. Color saturation dispersion
        hsv_crop = cv2.cvtColor(face_crop, cv2.COLOR_BGR2HSV)
        sat_std = float(np.std(hsv_crop[:, :, 1]))
        sat_score = min(1.0, max(0.2, sat_std / 45.0))

        # 4. Detection confidence & Pose/Distance geometry
        det_conf = float(face.det_score) if face.det_score is not None else 0.5

        yaw_deg, pitch_deg, roll_deg = 0.0, 0.0, 0.0
        kps = getattr(face, "kps", None)
        if kps is not None and len(kps) >= 5:
            dx = float(kps[1][0] - kps[0][0])
            dy = float(kps[1][1] - kps[0][1])
            roll_deg = float(np.degrees(np.arctan2(dy, dx)))
            iod = max(1.0, float(np.sqrt(dx**2 + dy**2)))
            eye_mid_x = (kps[0][0] + kps[1][0]) / 2.0
            yaw_ratio = (kps[2][0] - eye_mid_x) / (iod / 2.0)
            yaw_deg = float(yaw_ratio * 45.0)
            eye_mid_y = (kps[0][1] + kps[1][1]) / 2.0
            pitch_ratio = ((kps[2][1] - eye_mid_y) / iod) - 0.65
            pitch_deg = float(pitch_ratio * 50.0)

        face_w = x2 - x1
        scale_ratio = float(face_w / max(1, w))
        distance_status = "optimal" if (0.18 <= scale_ratio <= 0.70) else ("too_far" if scale_ratio < 0.18 else "too_close")
        pose_warning = "extreme_angle" if (abs(yaw_deg) > 35.0 or abs(pitch_deg) > 30.0 or abs(roll_deg) > 30.0) else None

        # Heuristic score
        heuristic_score = (0.45 * texture_score) + (0.25 * sat_score) + (0.30 * det_conf)

        final_score = heuristic_score
        details = {
            "sharpness": round(lap_var, 2),
            "lighting": {
                "mean_luminance": round(mean_lum, 1),
                "std_luminance": round(std_lum, 1),
                "is_low_light": is_low_light,
                "is_glare": is_glare,
                "is_backlit": is_backlit
            },
            "pose": {
                "yaw_deg": round(yaw_deg, 1),
                "pitch_deg": round(pitch_deg, 1),
                "roll_deg": round(roll_deg, 1),
                "scale_ratio": round(scale_ratio, 3),
                "distance": distance_status,
                **({"warning": pose_warning} if pose_warning else {})
            }
        }
        # The capture quality checks also run in development with PAD disabled.
        if not LIVENESS_ENABLED:
            return {"is_live": True, "score": 1.0, "method": "disabled",
                    "details": details, "warning": "Liveness evaluation disabled"}
        if _pad_session is not None:
            method_name = "rgb-pad-model"
            try:
                inp = _pad_session.get_inputs()[0]
                inp_shape = inp.shape
                th = inp_shape[2] if len(inp_shape) >= 4 and isinstance(inp_shape[2], int) else 80
                tw = inp_shape[3] if len(inp_shape) >= 4 and isinstance(inp_shape[3], int) else 80

                # MiniFASNet 2.7x scale margin contextual crop
                cx = (x1 + x2) / 2.0
                cy = (y1 + y2) / 2.0
                scale = 2.7
                nw = (x2 - x1) * scale
                nh = (y2 - y1) * scale
                left = int(cx - nw / 2.0)
                top = int(cy - nh / 2.0)
                right = int(cx + nw / 2.0)
                bottom = int(cy + nh / 2.0)

                pad_l = max(0, -left)
                pad_t = max(0, -top)
                pad_r = max(0, right - w)
                pad_b = max(0, bottom - h)

                if any([pad_l, pad_t, pad_r, pad_b]):
                    padded = cv2.copyMakeBorder(img_bgr, pad_t, pad_b, pad_l, pad_r, cv2.BORDER_REPLICATE)
                    model_crop = padded[top + pad_t:bottom + pad_t, left + pad_l:right + pad_l]
                else:
                    model_crop = img_bgr[top:bottom, left:right]

                if model_crop.size == 0:
                    model_crop = face_crop

                resized = cv2.resize(model_crop, (tw, th))
                # MiniFASNet input: BGR in range [0.0, 255.0] (float32 unnormalized), shape (1, 3, H, W)
                blob = resized.astype(np.float32)
                blob = np.transpose(blob, (2, 0, 1))
                blob = np.expand_dims(blob, axis=0)

                outputs = _pad_session.run(None, {inp.name: blob})
                raw_output = outputs[0]
                arr = raw_output if isinstance(raw_output, np.ndarray) else np.asarray(raw_output)
                arr_flat = arr.flatten()

                if not np.isfinite(arr_flat).all():
                    raise ValueError("Invalid PAD result")
                if len(arr_flat) == 3:
                    # 3-class model (MiniFASNet: index 0=print-attack, index 1=live, index 2=replay-attack)
                    exp_vals = np.exp(arr_flat[:3] - np.max(arr_flat[:3]))
                    probs = exp_vals / np.sum(exp_vals)
                    p_print = float(probs[0])
                    p_live = float(probs[1])
                    p_replay = float(probs[2])
                    model_score = p_live
                    details["p_live"] = round(p_live, 4)
                    details["p_print"] = round(p_print, 4)
                    details["p_replay"] = round(p_replay, 4)
                elif len(arr_flat) == 2:
                    # 2-class model (0=fake, 1=live)
                    exp_vals = np.exp(arr_flat[:2] - np.max(arr_flat[:2]))
                    probs = exp_vals / np.sum(exp_vals)
                    model_score = float(probs[1])
                elif len(arr_flat) == 1:
                    model_score = float(arr_flat[0])
                else:
                    raise ValueError("Unsupported PAD output shape")
                if not 0 <= model_score <= 1:
                    raise ValueError("Invalid PAD score")

                # When deep learning PAD model is active, use its prediction directly
                final_score = model_score
            except Exception:
                return {"is_live": False, "score": 0.0, "method": "pad-inference-error"}
        else:
            if _ENVIRONMENT.lower() in {"production", "prod"}:
                return {
                    "is_live": False,
                    "score": 0.0,
                    "method": "fail-closed-no-model",
                    "warning": "Production requires verified ONNX PAD model file"
                }
            method_name = "heuristic-texture-color"

        final_score = max(0.0, min(1.0, float(final_score)))
        is_live = bool(final_score >= LIVENESS_THRESHOLD)

        res = {
            "is_live": is_live,
            "score": round(final_score, 4),
            "method": method_name
        }
        if details:
            res["details"] = details
        return res
    except Exception as e:
        return {
            "is_live": False,
            "score": 0.0,
            "method": "error"
        }

# ── Routes ────────────────────────────────────────────────────────────────────

@app.get("/")
async def root():
    return {
        "message": "AI Engine is running",
        "status": "operational",
        "model": "InsightFace (buffalo_l)",
        "mode": "insightface-production",
        "auth": "api-key" if _AI_API_KEY else "disabled (development)",
    }

@app.get("/health")
async def health():
    return {
        "status": "healthy" if (_pad_session is not None or _ENVIRONMENT.lower() not in {"production", "prod"}) else "degraded",
        "service": "attendance-ai-engine",
        "timestamp": time.time(),
        "environment": _ENVIRONMENT,
        "face_engine": {
            "status": "ready",
            "model": "InsightFace (buffalo_l)",
            "providers": preferred_providers
        },
        "liveness_pad": {
            "enabled": LIVENESS_ENABLED,
            "min_face_pixels": MIN_FACE_PIXELS,
            "min_sharpness": MIN_FACE_SHARPNESS,
            "threshold": LIVENESS_THRESHOLD,
            "model_path": LIVENESS_MODEL_PATH or None,
            "model_loaded": _pad_session is not None,
            "error": _pad_model_load_error,
            "mode": "disabled" if not LIVENESS_ENABLED else (
                "rgb-pad-model" if _pad_session else ("heuristic-texture-color" if _ENVIRONMENT.lower() not in {"production", "prod"} else "fail-closed-no-model")
            )
        }
    }

def _calculate_face_yaw_pitch(face):
    """Estimate head yaw and pitch angles in degrees from 5 facial landmarks."""
    kps = getattr(face, "kps", None)
    if kps is None or len(kps) < 5:
        return 0.0, 0.0
    dx = float(kps[1][0] - kps[0][0])
    dy = float(kps[1][1] - kps[0][1])
    iod = max(1.0, float(np.sqrt(dx**2 + dy**2)))
    eye_mid_x = (kps[0][0] + kps[1][0]) / 2.0
    yaw = float((kps[2][0] - eye_mid_x) / (iod / 2.0) * 45.0)
    eye_mid_y = (kps[0][1] + kps[1][1]) / 2.0
    pitch = float(((kps[2][1] - eye_mid_y) / iod - 0.65) * 50.0)
    return yaw, pitch

def _calculate_eye_region_variance(img_bgr, face):
    """Calculate gradient texture variance in eye regions to detect eyelid open/close state."""
    kps = getattr(face, "kps", None)
    if kps is None or len(kps) < 5:
        return 50.0
    h, w = img_bgr.shape[:2]
    iod = max(10.0, float(np.linalg.norm(kps[1] - kps[0])))
    r = int(max(4, iod * 0.16))
    variances = []
    for eye_idx in (0, 1):
        ex, ey = int(kps[eye_idx][0]), int(kps[eye_idx][1])
        px1 = max(0, ex - r)
        py1 = max(0, ey - r)
        px2 = min(w, ex + r)
        py2 = min(h, ey + r)
        patch = img_bgr[py1:py2, px1:px2]
        if patch.size > 0:
            gray_patch = cv2.cvtColor(patch, cv2.COLOR_BGR2GRAY)
            var = float(cv2.Laplacian(gray_patch, cv2.CV_64F).var())
            variances.append(var)
    return float(np.mean(variances)) if variances else 50.0

def _verify_active_challenge(face1, img1, face2, img2, action):
    """Verify interactive user action challenge between primary and secondary frames."""
    action = (action or "").lower().strip()
    if any(getattr(face, "kps", None) is None or len(face.kps) < 5 or
           not np.isfinite(face.kps).all() for face in (face1, face2)):
        return False, 0.0, "Missing facial landmarks"
    if action in {"turn_left", "turn_right"}:
        y1, _ = _calculate_face_yaw_pitch(face1)
        y2, _ = _calculate_face_yaw_pitch(face2)
        yaw_diff = y2 - y1
        # The saved image is unmirrored. The subject's left is image right.
        verified = bool(yaw_diff >= 7.0 if action == "turn_left" else yaw_diff <= -7.0)
        return verified, round(yaw_diff, 2), f"Yaw delta: {yaw_diff:.1f} deg"
    elif action == "nod":
        _, p1 = _calculate_face_yaw_pitch(face1)
        _, p2 = _calculate_face_yaw_pitch(face2)
        pitch_diff = p2 - p1
        verified = bool(abs(pitch_diff) >= 5.0)
        return verified, round(pitch_diff, 2), f"Pitch delta: {pitch_diff:.1f} deg"
    elif action == "blink":
        v1 = _calculate_eye_region_variance(img1, face1)
        v2 = _calculate_eye_region_variance(img2, face2)
        ratio = float(v2 / max(1.0, v1))
        verified = bool(ratio < 0.68 or ratio > 1.47)
        return verified, round(ratio, 3), f"Eye texture ratio: {ratio:.3f}"
    return False, 0.0, f"Unsupported action: {action}"

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5MB
MAX_PIXEL_DIMENSION = 4096
ALLOWED_MIME_TYPES = {"image/jpeg", "image/png", "image/pjpeg"}
ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}

async def _extract_face_and_liveness(upload_file: UploadFile) -> tuple:
    """Read, validate, and extract face embedding + liveness score from an uploaded image file."""
    # Validate MIME type
    content_type = (upload_file.content_type or "").lower()
    if content_type and content_type not in ALLOWED_MIME_TYPES:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported media type: {content_type}. Only JPEG and PNG are allowed."
        )

    # Validate file extension
    ext = os.path.splitext(upload_file.filename or "")[1].lower()
    if ext and ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported file extension: {ext}. Only .jpg, .jpeg, and .png are allowed."
        )

    # Read with size limit to prevent memory exhaustion DoS
    chunk_size = 64 * 1024
    total_size = 0
    chunks = []

    while True:
        chunk = await upload_file.read(chunk_size)
        if not chunk:
            break
        total_size += len(chunk)
        if total_size > MAX_IMAGE_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"File exceeds maximum allowed size of {MAX_IMAGE_BYTES // (1024 * 1024)}MB"
            )
        chunks.append(chunk)

    contents = b"".join(chunks)
    if not contents:
        raise HTTPException(status_code=400, detail="Uploaded file is empty")

    # In-memory buffer decode directly from RAM (zero disk I/O overhead)
    # Read dimensions before OpenCV allocates the decoded image.
    from io import BytesIO
    from PIL import Image
    try:
        with Image.open(BytesIO(contents), formats=["JPEG", "PNG"]) as source:
            if max(source.size) > MAX_PIXEL_DIMENSION or min(source.size) < 20:
                raise HTTPException(status_code=422, detail="Kích thước ảnh không phù hợp. Vui lòng chụp lại.")
    except (OSError, Image.DecompressionBombError, ValueError):
        raise HTTPException(status_code=422, detail="Invalid or corrupt image format")
    nparr = np.frombuffer(contents, np.uint8)
    img = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(status_code=422, detail="Invalid or corrupt image format")

    height, width = img.shape[:2]
    if height > MAX_PIXEL_DIMENSION or width > MAX_PIXEL_DIMENSION:
        raise HTTPException(
            status_code=422,
            detail=f"Image resolution ({width}x{height}) exceeds maximum allowed dimension of {MAX_PIXEL_DIMENSION}px"
        )

    # Pre-scale large camera images down to max dimension 1024px to accelerate inference
    max_inference_dim = 1024
    if max(height, width) > max_inference_dim:
        scale = max_inference_dim / float(max(height, width))
        new_w = int(width * scale)
        new_h = int(height * scale)
        img = cv2.resize(img, (new_w, new_h), interpolation=cv2.INTER_AREA)

    async with _inference_semaphore:
        try:
            faces = await asyncio.wait_for(
                asyncio.to_thread(face_app.get, img),
                timeout=INFERENCE_TIMEOUT_SECONDS,
            )
            # Only perform multi-rotation fallback if explicitly enabled to prevent kiosk latency spikes
            ENABLE_AUTO_ROTATE = os.environ.get("ENABLE_AUTO_ROTATE", "false").lower() in {"1", "true", "yes"}
            if not faces and ENABLE_AUTO_ROTATE:
                for rot_mode in (cv2.ROTATE_90_CLOCKWISE, cv2.ROTATE_90_COUNTERCLOCKWISE, cv2.ROTATE_180):
                    rot_img = cv2.rotate(img, rot_mode)
                    rot_faces = await asyncio.wait_for(
                        asyncio.to_thread(face_app.get, rot_img),
                        timeout=INFERENCE_TIMEOUT_SECONDS,
                    )
                    if rot_faces:
                        faces = rot_faces
                        img = rot_img
                        break
        except asyncio.TimeoutError:
            raise HTTPException(
                status_code=504,
                detail=f"AI inference request timed out after {INFERENCE_TIMEOUT_SECONDS}s"
            )

    if not faces:
        raise HTTPException(422, "Chưa thấy khuôn mặt. Hãy nhìn thẳng vào camera.")
    if len(faces) != 1:
        raise HTTPException(422, "Có nhiều khuôn mặt. Chỉ một người đứng trước camera mỗi lần.")
    face = faces[0]
    if face.bbox is None or len(face.bbox) < 4 or not np.isfinite(face.bbox).all():
        raise HTTPException(422, "Vui lòng đưa toàn bộ khuôn mặt vào khung.")
    x1, y1, x2, y2 = face.bbox[:4]
    if min(x1, y1) < 0 or x2 > img.shape[1] or y2 > img.shape[0]:
        raise HTTPException(422, "Khuôn mặt nằm ngoài khung. Hãy lùi lại và đứng vào giữa.")
    if min(x2 - x1, y2 - y1) < MIN_FACE_PIXELS:
        raise HTTPException(422, "Khuôn mặt quá nhỏ. Hãy tiến gần camera hơn.")
    vector = np.asarray(face.normed_embedding)
    if (vector.shape != (512,) or not np.isfinite(vector).all() or
            not np.isclose(np.linalg.norm(vector), 1, atol=0.01) or
            face.det_score is None or not np.isfinite(face.det_score)):
        raise HTTPException(422, "Không trích xuất được khuôn mặt. Vui lòng chụp lại.")
    async with _inference_semaphore:
        pad_result = await asyncio.to_thread(evaluate_face_liveness, img, face)
    if pad_result["method"] in {"pad-inference-error", "error", "fail-closed-no-model"}:
        raise HTTPException(503, "Không thể kiểm tra khuôn mặt. Vui lòng thử lại sau.")
    details = pad_result.get("details", {})
    quality_check(details)
    return face, pad_result, faces, img


def quality_check(details):
    light = details.get("lighting", {})
    pose = details.get("pose", {})
    if light.get("is_low_light") or light.get("is_backlit"):
        raise HTTPException(422, "Khuôn mặt bị tối hoặc ngược sáng. Hãy quay về phía nguồn sáng.")
    if light.get("is_glare"):
        raise HTTPException(422, "Ảnh bị chói. Hãy tránh ánh sáng chiếu thẳng vào mặt.")
    if pose.get("distance") == "too_far":
        raise HTTPException(422, "Hãy tiến gần camera hơn.")
    if pose.get("distance") == "too_close":
        raise HTTPException(422, "Hãy lùi lại để khuôn mặt nằm gọn trong khung.")
    if pose.get("warning"):
        raise HTTPException(422, "Góc nghiêng quá lớn. Hãy nhìn thẳng hoặc chỉ xoay nhẹ theo hướng dẫn.")
    if "sharpness" in details and details["sharpness"] < MIN_FACE_SHARPNESS:
        raise HTTPException(422, "Ảnh bị mờ. Hãy giữ yên và lau ống kính nếu cần.")


@app.post("/extract-features")
async def extract_features(
    request: Request,
    file: UploadFile = File(...),
    secondary_file: Optional[UploadFile] = File(None),
    action_required: Optional[str] = Form(None),
    x_api_key: str = Header(default=""),
    x_device_id: str = Header(default=""),
    x_challenge_token: str = Header(default=""),
    x_action_required: str = Header(default=""),
):
    """Extract a 512-dim face embedding with presentation attack detection (PAD).
    Supports single frame, multi-frame consistency, and interactive active action challenges.
    """
    _verify_api_key(x_api_key)

    await _check_rate_limit(request, x_device_id)

    # Process Primary Frame
    face1, pad1, faces1, img1 = await _extract_face_and_liveness(file)

    selected_face = face1
    embedding = face1.normed_embedding.tolist()
    is_live = pad1["is_live"]
    liveness_score = pad1["score"]
    multiframe_info = {}

    req_action = (x_action_required or action_required or "").strip().lower()
    if req_action and req_action != "none" and secondary_file is None:
        # Action challenge requested but no secondary frame provided to verify movement
        is_live = False
        multiframe_info["action_required"] = req_action
        multiframe_info["action_verified"] = False
        multiframe_info["action_reason"] = "Secondary action frame missing for active challenge"

    # Process Optional Secondary Frame (Multi-frame consistency & active action check)
    if secondary_file is not None:
        try:
            face2, pad2, faces2, img2 = await _extract_face_and_liveness(secondary_file)
            emb1_vec = np.asarray(face1.normed_embedding, dtype=np.float32)
            emb2_vec = np.asarray(face2.normed_embedding, dtype=np.float32)
            sim = float(np.dot(emb1_vec, emb2_vec))

            # Consecutive frames must belong to the exact same subject
            if sim < 0.65:
                raise HTTPException(
                    status_code=422,
                    detail=f"Multi-frame subject mismatch (similarity {sim:.3f} < 0.65): Consecutive frames show different subjects"
                )

            # A high score on one frame cannot compensate for a failed frame.
            liveness_score = min(pad1["score"], pad2["score"])
            is_live = bool(pad1["is_live"] and pad2["is_live"] and liveness_score >= LIVENESS_THRESHOLD)

            # Verify active action challenge if requested
            if req_action and req_action != "none":
                act_ver, act_metric, act_reason = _verify_active_challenge(face1, img1, face2, img2, req_action)
                multiframe_info["action_required"] = req_action
                multiframe_info["action_verified"] = act_ver
                multiframe_info["action_metric"] = act_metric
                multiframe_info["action_reason"] = act_reason
                if not act_ver:
                    is_live = False
                    print(f"[AI ACTIVE PAD] Challenge failed: {act_reason}")
                else:
                    print(f"[AI ACTIVE PAD] Challenge passed: {act_reason}")

            # Select the frame with higher detection confidence
            if (face2.det_score or 0) > (face1.det_score or 0):
                selected_face = face2
                embedding = face2.normed_embedding.tolist()

            multiframe_info = {
                "multiframe": True,
                "consistency_similarity": round(sim, 4),
                "frame1_score": pad1["score"],
                "frame2_score": pad2["score"],
                **multiframe_info,
            }
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(503, "Không xử lý được ảnh thứ hai. Vui lòng chụp lại.") from exc

    if req_action and req_action != "none" and not multiframe_info.get("action_verified"):
        raise HTTPException(422, "Chưa ghi nhận đúng động tác. Vui lòng làm theo hướng dẫn trên màn hình.")
    if not is_live:
        raise HTTPException(422, "Chưa xác minh được khuôn mặt thật. Hãy nhìn vào camera và thử lại.")
    result_data = {
        "success": True,
        "embedding": embedding,
        "embedding_size": len(embedding),
        "face_count": len(faces1),
        "face_confidence": float(selected_face.det_score) if selected_face.det_score is not None else 0.0,
        "mode": "insightface-production",
        "is_live": is_live,
        "liveness_score": liveness_score,
        "liveness": {
            "method": pad1["method"],
            "confidence": liveness_score,
            "threshold": LIVENESS_THRESHOLD,
            "quality": pad1.get("details", {}),
            **multiframe_info,
        },
    }

    if req_action and req_action != "none":
        result_data["action_challenge"] = {
            "required": req_action,
            "verified": bool(multiframe_info.get("action_verified", False)),
            "metric": multiframe_info.get("action_metric", 0.0),
            "reason": multiframe_info.get("action_reason", ""),
        }

    if _AI_ATTESTATION_SECRET:
        nonce = str(uuid.uuid4())
        issued_at = int(time.time() * 1000)
        claims = {
            "embedding": embedding,
            "is_live": is_live,
            "liveness_score": liveness_score,
        }
        if x_device_id.strip():
            claims["device_id"] = x_device_id.strip()
        if x_challenge_token.strip():
            claims["challenge_token"] = x_challenge_token.strip()
        if req_action and req_action != "none":
            claims["action_required"] = req_action
            claims["action_verified"] = bool(multiframe_info.get("action_verified", False))
        claims["nonce"] = nonce

        body_hash = hashlib.sha256(json.dumps(claims, separators=(',', ':')).encode('utf-8')).hexdigest()
        signature = hmac.new(
            _AI_ATTESTATION_SECRET.encode('utf-8'),
            f"{issued_at}:{body_hash}".encode('utf-8'),
            hashlib.sha256
        ).hexdigest()
        result_data["ai_attestation"] = {
            "issued_at": issued_at,
            "nonce": nonce,
            "signature": signature,
            **({"device_id": x_device_id.strip()} if x_device_id.strip() else {}),
            **({"challenge_token": x_challenge_token.strip()} if x_challenge_token.strip() else {}),
            **({"action_required": req_action, "action_verified": bool(multiframe_info.get("action_verified", False))} if req_action and req_action != "none" else {}),
        }

    return result_data

class MatchRequest(BaseModel):
    query_embedding: List[float]
    candidates: List[dict] # [{"id": "...", "embedding": [...]}]
    threshold: float = 0.82

@app.post("/compute-match")
async def compute_match(
    request_obj: Request,
    request: MatchRequest,
    x_api_key: str = Header(default=""),
    x_device_id: str = Header(default=""),
):
    """Perform vectorized face matching using NumPy.
    
    This is significantly faster than looping in JavaScript as it uses
    optimized matrix operations.
    """
    _verify_api_key(x_api_key)

    await _check_rate_limit(request_obj, x_device_id)

    if not request.candidates:
        return {"success": False, "message": "No candidates provided"}

    if len(request.query_embedding) != 512:
        raise HTTPException(status_code=400, detail="query_embedding must contain 512 values")

    if len(request.candidates) > 5000:
        raise HTTPException(status_code=413, detail="Too many candidates")

    if not 0 < request.threshold <= 1:
        raise HTTPException(400, "Invalid match threshold")
    candidate_ids = [candidate.get("id") for candidate in request.candidates]
    if any(not isinstance(key, str) or not key for key in candidate_ids) or len(set(candidate_ids)) != len(candidate_ids):
        raise HTTPException(400, "Expected unique candidate ids")
    try:
        matrix = np.asarray([request.query_embedding] + [c.get("embedding") for c in request.candidates], dtype=np.float64)
        if matrix.shape != (len(candidate_ids) + 1, 512) or not np.isfinite(matrix).all():
            raise ValueError()
        norms = np.linalg.norm(matrix, axis=1)
        if not np.isfinite(norms).all() or (norms <= 0).any():
            raise ValueError()
    except (TypeError, ValueError, OverflowError):
        raise HTTPException(400, "Expected non-zero embeddings with 512 finite values")
    matrix /= norms[:, None]
    similarities = np.clip(matrix[1:] @ matrix[0], -1, 1)
    order = np.argsort(-similarities, kind="stable")
    best_idx = order[0]
    best_score = float(similarities[best_idx])
    runner_up = float(similarities[order[1]]) if len(order) > 1 else None

    if best_score >= request.threshold:
        return {
            "success": True,
            "match": {
                "id": candidate_ids[best_idx],
                "score": best_score
            },
            "best_score": best_score, "second_best_score": runner_up,
            "match_found": True
        }
    
    return {
        "success": True,
        "match_found": False,
        "best_score": best_score, "second_best_score": runner_up,
        "message": "No match above threshold"
    }

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
