const crypto = require('crypto');
const mongoose = require('mongoose');
const Attendance = require('../models/Attendance');
const AttendanceChallenge = require('../models/AttendanceChallenge');
const AttendanceSecurityLog = require('../models/AttendanceSecurityLog');
const LocalEmployee = require('../models/LocalEmployee');
const LocalDevice = require('../models/LocalDevice');
const { pushAttendanceToAdmin } = require('../services/adminSync.service');
const {
    cosineSimilarity,
    validateLiveness,
    CONFIDENCE_THRESHOLD,
    MAX_CANDIDATES_PER_INFERENCE,
} = require('../utils/faceMatching');
const { decryptJSON } = require('../utils/cryptoVault');

const axios = require('axios');
const env = require('../config/env');

/**
 * Log a security-sensitive event (spoof attempt, replay, mismatch, etc.)
 */
async function logSecurityEvent({ event_type, device_id, employee_id, reason, details = {}, ip_address }) {
    try {
        await AttendanceSecurityLog.create({
            event_type,
            device_id: device_id || 'unknown',
            employee_id: employee_id || null,
            reason,
            details,
            ip_address: ip_address || null,
        });
        console.warn(`[SECURITY_AUDIT] ${event_type}: ${reason} (Device: ${device_id})`);
    } catch (err) {
        console.error('[SECURITY_LOG] Failed to record security log:', err.message);
    }
}

// @desc    Tạo mã thử thách dùng một lần (Single-use Challenge Token, 30s TTL)
// @route   POST /api/attendance/challenge
exports.createChallenge = async (req, res) => {
    try {
        const deviceId = req.device?.device_id || req.body?.device_id || req.headers['x-device-id'];
        if (!deviceId) {
            return res.status(400).json({ success: false, message: 'device_id is required' });
        }

        const challengeToken = crypto.randomBytes(32).toString('hex');
        const expiresAt = new Date(Date.now() + 30_000); // 30 seconds

        const activeMode = process.env.ACTIVE_LIVENESS_MODE || 'borderline';
        let actionRequired = 'none';
        const allowedActions = ['blink', 'turn_left', 'turn_right', 'nod'];
        if (req.query?.action && allowedActions.includes(req.query.action)) {
            actionRequired = req.query.action;
        } else if (req.body?.action && allowedActions.includes(req.body.action)) {
            actionRequired = req.body.action;
        } else if (activeMode === 'always') {
            actionRequired = allowedActions[Math.floor(Math.random() * 3)];
        }

        await AttendanceChallenge.create({
            challenge_token: challengeToken,
            device_id: String(deviceId),
            expires_at: expiresAt,
            used: false,
            action_required: actionRequired,
        });

        return res.status(201).json({
            success: true,
            challenge_token: challengeToken,
            expires_at: expiresAt.toISOString(),
            expires_in_seconds: 30,
            action_required: actionRequired,
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

// In-Memory Vector Cache to bypass repeated MongoDB queries & AES-256 decryption overhead
let _employeeVectorCache = {
    timestamp: 0,
    TTL_MS: 60 * 1000, // 60s TTL
    candidates: [],
};

function invalidateVectorCache() {
    _employeeVectorCache.timestamp = 0;
    _employeeVectorCache.candidates = [];
}

async function getEnrolledCandidates() {
    const isTest = process.env.NODE_ENV === 'test';
    const now = Date.now();
    if (!isTest && _employeeVectorCache.candidates.length > 0 && (now - _employeeVectorCache.timestamp) < _employeeVectorCache.TTL_MS) {
        return _employeeVectorCache.candidates;
    }

    const employees = await LocalEmployee.find({
        status: 'Active',
        face_embedding: { $ne: null },
    }).limit(MAX_CANDIDATES_PER_INFERENCE);

    const candidates = [];
    for (const emp of employees) {
        try {
            const decrypted = emp.getDecryptedEmbedding ? emp.getDecryptedEmbedding() : decryptJSON(emp.face_embedding);
            if (Array.isArray(decrypted) && decrypted.length === 512) {
                candidates.push({
                    id: emp.employee_id,
                    employee: emp,
                    embedding: decrypted,
                });
            }
        } catch (_e) {}
    }

    if (!isTest) {
        _employeeVectorCache = {
            timestamp: now,
            TTL_MS: 60 * 1000,
            candidates,
        };
    }
    return candidates;
}

// @desc    Nhận diện khuôn mặt và chấm công tự động
// @route   POST /api/attendance/recognize
exports.recognize = async (req, res) => {
    try {
        const { embedding, device_id, challenge_token, is_offline, offline_captured_at } = req.body;
        const effectiveDeviceId = req.device?.device_id || device_id;

        // Fix VULN-01 & P0 Sec: Enforce device binding on server side
        if (req.device?.device_id && device_id && req.device.device_id !== device_id) {
            await logSecurityEvent({
                event_type: 'DEVICE_MISMATCH',
                device_id: req.device.device_id,
                reason: `Client provided device_id (${device_id}) does not match authenticated token device (${req.device.device_id})`,
                ip_address: req.ip,
            });
            return res.status(403).json({
                success: false,
                code: 'DEVICE_MISMATCH',
                message: 'device_id in payload does not match authenticated kiosk device',
            });
        }

        if (!effectiveDeviceId) {
            return res.status(400).json({
                success: false,
                message: 'device_id is required',
            });
        }

        if (!Array.isArray(embedding) || embedding.length === 0) {
            return res.status(400).json({
                success: false,
                message: 'embedding is required and must be a non-empty array',
            });
        }

        const isOfflineSync = Boolean(is_offline || offline_captured_at);
        let reviewStatus = 'none';
        let reviewReason = null;
        let recordStatus = 'present';

        if (isOfflineSync) {
            // Giai đoạn 2: Chính sách chấm công ngoại tuyến
            // Không chấp nhận liveness cũ như bằng chứng mới; chuyển vào hàng chờ cần rà soát.
            reviewStatus = 'pending';
            reviewReason = 'OFFLINE_SYNC_UNVERIFIED_LIVENESS';
            recordStatus = 'pending_review';
        } else {
            // Online: Kiểm tra Challenge Token dùng một lần
            let challengeRecord = null;
            if (challenge_token) {
                challengeRecord = await AttendanceChallenge.findOneAndUpdate(
                    {
                        challenge_token,
                        device_id: effectiveDeviceId,
                        used: false,
                        expires_at: { $gt: new Date() },
                    },
                    { $set: { used: true, used_at: new Date() } }
                );

                if (!challengeRecord) {
                    await logSecurityEvent({
                        event_type: 'INVALID_CHALLENGE',
                        device_id: effectiveDeviceId,
                        reason: 'Challenge token is invalid, expired, or already used',
                        ip_address: req.ip,
                    });
                    return res.status(403).json({
                        success: false,
                        code: 'INVALID_CHALLENGE',
                        message: 'Challenge token is invalid, expired, or has already been used',
                    });
                }
            } else if (process.env.REQUIRE_CHALLENGE === 'true' || process.env.NODE_ENV === 'production') {
                return res.status(403).json({
                    success: false,
                    code: 'CHALLENGE_REQUIRED',
                    message: 'Server challenge token is required in production',
                });
            }

            // P1-BIO-02: Liveness & anti-spoofing verification
            const livenessCheck = validateLiveness({
                ...req.body,
                device_id: effectiveDeviceId,
                expected_action: challengeRecord?.action_required || req.body.action_required || 'none',
            });

            if (!livenessCheck.valid) {
                await logSecurityEvent({
                    event_type: 'LIVENESS_FAILED',
                    device_id: effectiveDeviceId,
                    reason: livenessCheck.reason,
                    details: { liveness_score: req.body.liveness_score },
                    ip_address: req.ip,
                });

                // Giai đoạn 4: Chế độ Giám sát Thí điểm (Pilot Monitoring Mode)
                // Khi bật biến KIOSK_MONITORING_MODE=true hoặc device có cấu hình monitoring_mode,
                // hệ thống cho phép pass-through nhưng tự động gắn cờ pending_review để không làm gián đoạn
                // dòng nhân viên thực tế trong tuần đầu tiên kiểm thử.
                const isMonitoringMode = process.env.KIOSK_MONITORING_MODE === 'true' || req.device?.monitoring_mode === true || req.body?.monitoring_mode === true;
                if (isMonitoringMode) {
                    console.warn(`[PILOT_MONITORING] Liveness failed but allowed in pass-through monitoring mode: ${livenessCheck.reason}`);
                    reviewStatus = 'pending';
                    reviewReason = `PILOT_MONITORING_${livenessCheck.reason.replace(/\s+/g, '_').toUpperCase()}`;
                    recordStatus = 'pending_review';
                } else {
                    return res.status(403).json({
                        success: false,
                        code: 'LIVENESS_FAILED',
                        message: livenessCheck.reason,
                    });
                }
            }

            // Kiểm tra vùng xám điểm liveness (0.50 <= score < 0.70)
            const minScore = Number.parseFloat(process.env.LIVENESS_THRESHOLD) || 0.70;
            if (typeof req.body.liveness_score === 'number' && req.body.liveness_score < minScore) {
                reviewStatus = 'pending';
                reviewReason = `BORDERLINE_LIVENESS_SCORE_${req.body.liveness_score.toFixed(2)}`;
                recordStatus = 'pending_review';
            }
        }

        // P1-BIO-07: Lấy danh sách vector nhân viên từ bộ nhớ đệm RAM (In-Memory Vector Cache)
        const candidates = await getEnrolledCandidates();

        if (candidates.length === 0) {
            return res.status(404).json({
                success: false,
                code: 'NO_ENROLLED_FACE',
                message: 'Chua co nhan vien nao da dang ky khuon mat tren Attendance Service',
                confidence: -1,
            });
        }

        let bestMatch = null;
        let maxSimilarity = -1;
        let secondBestSimilarity = -1;

        // Tối ưu hóa siêu tốc: Tính toán Cosine Similarity trực tiếp trong RAM (< 1ms cho 1000 nhân viên)
        // Loại bỏ hoàn toàn giải mã AES-256 lặp lại và cuộc gọi HTTP POST 5MB sang Python
        if (candidates.length <= 1500) {
            for (const cand of candidates) {
                try {
                    const similarity = cosineSimilarity(embedding, cand.embedding);
                    if (similarity > maxSimilarity) {
                        secondBestSimilarity = maxSimilarity;
                        maxSimilarity = similarity;
                        bestMatch = cand.employee;
                    } else if (similarity > secondBestSimilarity) {
                        secondBestSimilarity = similarity;
                    }
                } catch (_e) {}
            }
        } else {
            // Offload sang AI service cho tập dữ liệu cực lớn (> 1500 nhân viên)
            try {
                const aiCandidates = candidates.map((c) => ({ id: c.id, embedding: c.embedding }));
                const aiResponse = await axios.post(
                    `${env.aiServiceUrl}/compute-match`,
                    {
                        query_embedding: embedding,
                        candidates: aiCandidates,
                        threshold: CONFIDENCE_THRESHOLD,
                    },
                    {
                        headers: env.aiApiKey ? { 'x-api-key': env.aiApiKey } : {},
                    }
                );

                if (aiResponse.data?.match_found) {
                    const matchId = aiResponse.data.match.id;
                    const found = candidates.find((c) => c.id === matchId);
                    bestMatch = found?.employee || null;
                    maxSimilarity = aiResponse.data.match.score;
                } else {
                    maxSimilarity = aiResponse.data.best_score || -1;
                }
            } catch (error) {
                console.error('[AI_MATCH] AI Service call failed, falling back to local search:', error.message);
                for (const cand of candidates) {
                    try {
                        const similarity = cosineSimilarity(embedding, cand.embedding);
                        if (similarity > maxSimilarity) {
                            maxSimilarity = similarity;
                            bestMatch = cand.employee;
                        }
                    } catch (_e) {}
                }
            }
        }

        // Tối ưu độ chính xác: Kiểm tra biên độ nhận diện (Margin-based verification)
        if (bestMatch && maxSimilarity >= CONFIDENCE_THRESHOLD) {
            const margin = secondBestSimilarity > 0 ? (maxSimilarity - secondBestSimilarity) : 1.0;
            if (margin < 0.05 && maxSimilarity < 0.60) {
                console.warn(`[AI_MATCH] Ambiguous margin warning: Top1=${maxSimilarity.toFixed(3)}, Top2=${secondBestSimilarity.toFixed(3)} (Diff=${margin.toFixed(3)})`);
                reviewStatus = 'pending';
                reviewReason = reviewReason || 'AMBIGUOUS_SIMILARITY_MARGIN';
                recordStatus = 'pending_review';
            }
        }

        if (!bestMatch || maxSimilarity < CONFIDENCE_THRESHOLD) {
            return res.status(404).json({
                success: false,
                message: 'Không nhận diện được khuôn mặt',
                confidence: maxSimilarity,
            });
        }

        const confidence = Math.min(1, Math.max(0, maxSimilarity));
        const todayStart = new Date();
        todayStart.setHours(0, 0, 0, 0);

        // Atomic check-out if open record exists
        const checkOutUpdate = {
            check_out: isOfflineSync && offline_captured_at ? new Date(offline_captured_at) : new Date(),
            status: reviewStatus === 'pending' ? 'pending_review' : 'present',
            review_status: reviewStatus,
            review_reason: reviewReason,
            is_offline: isOfflineSync,
            offline_captured_at: isOfflineSync && offline_captured_at ? new Date(offline_captured_at) : null,
        };

        const openRecord = await Attendance.findOneAndUpdate(
            {
                employee_id: bestMatch.employee_id,
                $or: [{ check_out: { $exists: false } }, { check_out: null }],
            },
            { $set: checkOutUpdate },
            { new: true, sort: { check_in: -1 } }
        );

        if (openRecord) {
            pushAttendanceToAdmin(openRecord).catch(console.error);

            const isPending = reviewStatus === 'pending';
            return res.status(200).json({
                success: true,
                message: isPending
                    ? (isOfflineSync
                        ? 'Bản ghi check-out ngoại tuyến đã lưu và đưa vào hàng chờ kiểm duyệt'
                        : 'Check-out thành công nhưng cần kiểm duyệt do độ tin cậy chưa đạt tuyệt đối')
                    : 'Xác nhận check-out thành công',
                action: 'check-out',
                review_status: reviewStatus,
                review_reason: reviewReason,
                employee: {
                    employee_id: bestMatch.employee_id,
                    full_name: bestMatch.full_name,
                    confidence: (confidence * 100).toFixed(2) + '%',
                },
            });
        }

        // Check if completed today
        const completedToday = await Attendance.findOne({
            employee_id: bestMatch.employee_id,
            check_in: { $gte: todayStart },
            check_out: { $ne: null },
        });

        if (completedToday) {
            return res.status(200).json({
                success: true,
                message: 'Bạn đã hoàn tất chấm công ngày hôm nay',
                employee: bestMatch,
            });
        }

        const newRecordPayload = {
            employee_id: bestMatch.employee_id,
            device_id: effectiveDeviceId,
            check_in: isOfflineSync && offline_captured_at ? new Date(offline_captured_at) : new Date(),
            confidence,
            status: recordStatus,
            review_status: reviewStatus,
            review_reason: reviewReason,
            is_offline: isOfflineSync,
            offline_captured_at: isOfflineSync && offline_captured_at ? new Date(offline_captured_at) : null,
            challenge_token: challenge_token || null,
        };

        let attendanceRecord;
        try {
            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    const created = await Attendance.create([newRecordPayload], { session });
                    attendanceRecord = created[0];
                    await pushAttendanceToAdmin(attendanceRecord, { session });
                });
            } catch (txError) {
                if (txError.message && (txError.message.includes('replica set') || txError.message.includes('standalone'))) {
                    attendanceRecord = await Attendance.create(newRecordPayload);
                    await pushAttendanceToAdmin(attendanceRecord);
                } else {
                    throw txError;
                }
            } finally {
                await session.endSession();
            }
        } catch (_sessErr) {
            attendanceRecord = await Attendance.create(newRecordPayload);
            await pushAttendanceToAdmin(attendanceRecord);
        }

        const isPending = reviewStatus === 'pending';
        return res.status(200).json({
            success: true,
            message: isPending
                ? (isOfflineSync
                    ? 'Bản ghi chấm công ngoại tuyến đã lưu và đưa vào hàng chờ kiểm duyệt'
                    : 'Chấm công thành công nhưng cần kiểm duyệt do độ tin cậy chưa đạt tuyệt đối')
                : 'Xác nhận check-in thành công',
            action: 'check-in',
            review_status: reviewStatus,
            review_reason: reviewReason,
            employee: {
                employee_id: bestMatch.employee_id,
                full_name: bestMatch.full_name,
                confidence: (confidence * 100).toFixed(2) + '%',
            },
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// @desc    Check-in thủ công
exports.checkIn = async (req, res) => {
    try {
        if (!req.body.employee_id) {
            return res.status(400).json({ success: false, message: 'employee_id is required' });
        }
        const effectiveDeviceId = req.device?.device_id || req.body.device_id || 'manual';

        if (process.env.NODE_ENV === 'production' && !req.headers['x-sync-secret'] && !req.headers['x-device-token']) {
            return res.status(403).json({
                success: false,
                code: 'MANUAL_CHECKIN_UNAUTHORIZED',
                message: 'Manual check-in requires authorized credentials or sync secret in production',
            });
        }

        const payload = {
            employee_id: req.body.employee_id,
            device_id: effectiveDeviceId,
            check_in: req.body.check_in ? new Date(req.body.check_in) : new Date(),
            status: req.body.status || 'present',
            method: 'manual',
        };

        if (typeof req.body.confidence === 'number') {
            payload.confidence = req.body.confidence;
        }

        const attendance = await Attendance.create(payload);
        pushAttendanceToAdmin(attendance).catch(console.error);

        res.status(201).json({ success: true, data: attendance });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// @desc    Check-out thủ công
exports.checkOut = async (req, res) => {
    try {
        const id = req.params.id || req.body.id;
        let attendance;

        if (id) {
            attendance = await Attendance.findOneAndUpdate(
                { _id: id, $or: [{ check_out: { $exists: false } }, { check_out: null }] },
                { check_out: new Date() },
                { new: true }
            );
        } else if (req.body.employee_id) {
            attendance = await Attendance.findOneAndUpdate(
                {
                    employee_id: req.body.employee_id,
                    $or: [{ check_out: { $exists: false } }, { check_out: null }],
                },
                { check_out: new Date() },
                { new: true, sort: { check_in: -1 } }
            );
        } else {
            return res.status(400).json({ success: false, message: 'id or employee_id is required' });
        }

        if (!attendance) {
            return res.status(404).json({ success: false, message: 'Attendance record not found' });
        }

        pushAttendanceToAdmin(attendance).catch(console.error);

        res.status(200).json({ success: true, data: attendance });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.logSecurityEvent = logSecurityEvent;
exports.invalidateVectorCache = invalidateVectorCache;
