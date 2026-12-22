const crypto = require('crypto');
const Attendance = require('../models/Attendance');

const debounceMs = Math.max(1, Number(process.env.ATTENDANCE_DEBOUNCE_SECONDS) || 45) * 1000;
const maxShiftMs = Math.min(23, Math.max(1, Number(process.env.ATTENDANCE_MAX_HOURS) || 16)) * 3600000;
const graceMs = Math.max(0, Number(process.env.SHIFT_GRACE_MINUTES ?? 240) || 0) * 60000;

async function pastDeadline(record, scanTime) {
    if (scanTime - record.check_in > maxShiftMs) return true;
    const date = new Date(+record.check_in + 7 * 3600000).toISOString().slice(0, 10);
    const employee = await LocalEmployee.findOne({ employee_id: record.employee_id }).select('+shift_ends').lean();
    const shift = employee?.shift_ends?.find(item => item.date === date);
    return Boolean(shift && +scanTime > +shift.end + graceMs);
}

const repeated = res => res.json({ success: true, duplicate: true, message: 'Đã ghi nhận lượt quét trước đó' });
const conflict = res => res.status(409).json({ success: false, code: 'SCAN_RETRY', message: 'Lượt chấm công đang thay đổi. Vui lòng thử lại.' });
const AttendanceChallenge = require('../models/AttendanceChallenge');
const AttendanceSecurityLog = require('../models/AttendanceSecurityLog');
const LocalEmployee = require('../models/LocalEmployee');
const LocalDevice = require('../models/LocalDevice');
const { pushAttendanceToAdmin } = require('../services/adminSync.service');
const {
    rankCandidates,
    validateEmbedding,
    MIN_MATCH_MARGIN,
    validateLiveness,
    CONFIDENCE_THRESHOLD,
} = require('../utils/faceMatching');
const { decryptJSON } = require('../utils/cryptoVault');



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

        const activeMode = process.env.ACTIVE_LIVENESS_MODE || 'passive';
        let actionRequired = 'none';
        const allowedActions = ['blink', 'turn_left', 'turn_right', 'nod'];
        if (activeMode !== 'always' && req.query?.action && allowedActions.includes(req.query.action)) {
            actionRequired = req.query.action;
        } else if (activeMode !== 'always' && req.body?.action && allowedActions.includes(req.body.action)) {
            actionRequired = req.body.action;
        } else if (activeMode === 'always') {
            actionRequired = ['turn_left', 'turn_right', 'nod'][crypto.randomInt(3)];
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

    const employees = LocalEmployee.find({
        status: 'Active',
        face_embedding: { $ne: null },
    }).cursor({ batchSize: 256 });

    const candidates = [];
    for await (const emp of employees) {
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

        try {
            validateEmbedding(embedding);
        } catch {
            return res.status(400).json({ success: false, message: 'Dữ liệu nhận diện không hợp lệ. Vui lòng quét lại.' });
        }

        const isOfflineSync = Boolean(is_offline || offline_captured_at);
        const key = req.body.idempotency_key;
        if (key != null && (typeof key !== 'string' || !key.trim() || key.length > 128)) {
            return res.status(400).json({ success: false, message: 'Invalid idempotency key' });
        }
        const eventKey = key ? JSON.stringify([effectiveDeviceId, key]) : null;
        if (eventKey && await Attendance.exists({ scan_keys: eventKey })) {
            return res.json({ success: true, duplicate: true });
        }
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

                return res.status(403).json({
                    success: false,
                    code: 'LIVENESS_FAILED',
                    message: 'Chưa xác minh được khuôn mặt. Vui lòng quét lại và làm theo hướng dẫn.',
                });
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

        // Search every enrolled identity. The runner-up must be global across batches.
        const { bestMatch, maxSimilarity, secondBestSimilarity } = await rankCandidates(embedding, candidates);
        if (bestMatch && maxSimilarity >= CONFIDENCE_THRESHOLD &&
            maxSimilarity - secondBestSimilarity < MIN_MATCH_MARGIN) {
            return res.status(409).json({
                success: false, code: 'AMBIGUOUS_FACE',
                message: 'Có nhiều kết quả nhận diện gần nhau. Hãy nhìn thẳng và quét lại hoặc liên hệ quản lý.',
            });
        }

        if (!bestMatch || maxSimilarity < CONFIDENCE_THRESHOLD) {
            return res.status(404).json({
                success: false,
                message: 'Không nhận diện được khuôn mặt',
                confidence: maxSimilarity,
            });
        }

        const confidence = Math.min(1, Math.max(0, maxSimilarity));
        // A queued scan belongs to the Vietnam business date of capture.
        const scanTime = offline_captured_at ? new Date(offline_captured_at) : new Date();
        if (!Number.isFinite(scanTime.getTime())) return res.status(400).json({ success: false, message: 'Invalid capture date' });
        const offset = 7 * 3600000;
        const dayStart = Math.floor((scanTime.getTime() + offset) / 86400000) * 86400000 - offset;

        if (+scanTime > Date.now() + 60000) {
            return res.status(400).json({ success: false, code: 'INVALID_CAPTURE_TIME', message: 'Thời gian quét nằm trong tương lai' });
        }
        const employeeId = bestMatch.employee_id;
        const latest = await Attendance.findOne({ employee_id: employeeId }).sort({ check_in: -1 });
        const active = latest && !latest.check_out && !latest.pairing_closed;
        const expired = active && await pastDeadline(latest, scanTime);
        if (latest) {
            const delta = scanTime - (latest.check_out || latest.check_in);
            const revision = { _id: latest._id, updatedAt: latest.updatedAt };
            if (delta >= 0 && delta < debounceMs) {
                if (eventKey) await Attendance.updateOne(revision, { $addToSet: { scan_keys: eventKey } });
                return repeated(res);
            }
            if (delta < 0 || expired) {
                const reason = (expired ? 'SHIFT_MISSING_CHECKOUT' : 'SCAN_OUT_OF_ORDER') + ' ' + scanTime.toISOString();
                const startNewDay = expired && latest.check_in < new Date(dayStart);
                const flagged = await Attendance.findOneAndUpdate(revision, {
                    $set: { status: 'pending_review', review_status: 'pending', review_reason: reason,
                        ...(expired && { pairing_closed: true }), sync_event_id: crypto.randomUUID() },
                    ...(!startNewDay && eventKey && { $addToSet: { scan_keys: eventKey } }),
                }, { new: true });
                if (!flagged) return conflict(res);
                await pushAttendanceToAdmin(flagged);
                if (!startNewDay) {
                    return res.json({ success: true, action: 'review', review_status: 'pending', review_reason: reason,
                        message: 'Lượt quét bất thường đã được chuyển cho nhân sự kiểm tra.' });
                }
            }
        }

        // An online exit cannot clear evidence from an offline entry.
        const checkOutUpdate = {
            check_out: scanTime,
            sync_event_id: crypto.randomUUID(),
        };
        if (reviewStatus === 'pending') Object.assign(checkOutUpdate, {
            status: 'pending_review', review_status: reviewStatus, review_reason: reviewReason,
        });
        if (isOfflineSync) Object.assign(checkOutUpdate, {
            is_offline: true, offline_captured_at: checkOutUpdate.check_out,
        });

        const canClose = active && !expired;
        const openRecord = canClose && await Attendance.findOneAndUpdate(
            {
                _id: latest._id, updatedAt: latest.updatedAt, pairing_closed: { $ne: true },
                employee_id: bestMatch.employee_id,
                check_in: { $lte: scanTime },
                ...(eventKey && { scan_keys: { $ne: eventKey } }),
                $or: [{ check_out: { $exists: false } }, { check_out: null }],
            },
            { $set: checkOutUpdate, ...(eventKey && { $addToSet: { scan_keys: eventKey } }) },
            { new: true, sort: { check_in: -1 } }
        );

        if (canClose && !openRecord) {
            if (eventKey && await Attendance.exists({ scan_keys: eventKey })) return repeated(res);
            return conflict(res);
        }
        if (openRecord) {
            await pushAttendanceToAdmin(openRecord);

            const isPending = openRecord.review_status === 'pending';
            return res.status(200).json({
                success: true,
                message: isPending
                    ? (isOfflineSync
                        ? 'Bản ghi check-out ngoại tuyến đã lưu và đưa vào hàng chờ kiểm duyệt'
                        : 'Check-out thành công nhưng cần kiểm duyệt do độ tin cậy chưa đạt tuyệt đối')
                    : 'Xác nhận check-out thành công',
                action: 'check-out',
                review_status: openRecord.review_status,
                review_reason: openRecord.review_reason,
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
            check_in: { $gte: new Date(dayStart), $lt: new Date(dayStart + 86400000) },
            $or: [{ check_out: { $ne: null } }, { pairing_closed: true }],
        });

        if (completedToday) {
            if (eventKey) await Attendance.updateOne({ _id: completedToday._id }, { $addToSet: { scan_keys: eventKey } });
            return res.status(200).json({
                success: true,
                message: 'Bạn đã hoàn tất chấm công ngày hôm nay',
                employee: bestMatch,
            });
        }

        const newRecordPayload = {
            sync_event_id: crypto.randomUUID(),
            scan_keys: eventKey ? [eventKey] : undefined,
            employee_id: bestMatch.employee_id,
            device_id: effectiveDeviceId,
            check_in: scanTime,
            confidence,
            status: recordStatus,
            review_status: reviewStatus,
            review_reason: reviewReason,
            is_offline: isOfflineSync,
            offline_captured_at: isOfflineSync && offline_captured_at ? new Date(offline_captured_at) : null,
            challenge_token: challenge_token || null,
        };

        // Persist the event ID with the scan even on standalone MongoDB.
        // The worker can resume delivery after a crash between these writes.
        const attendanceRecord = await Attendance.create(newRecordPayload).catch(async error => {
            if (eventKey && error.code === 11000 && await Attendance.exists({ scan_keys: eventKey })) return null;
            if (error.code === 11000 && await Attendance.exists({ employee_id: employeeId, check_out: null, pairing_closed: false })) {
                return false;
            }
            throw error;
        });
        if (attendanceRecord === false) return conflict(res);
        if (!attendanceRecord) return res.json({ success: true, duplicate: true });
        await pushAttendanceToAdmin(attendanceRecord);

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
            sync_event_id: crypto.randomUUID(),
        };

        if (typeof req.body.confidence === 'number') {
            payload.confidence = req.body.confidence;
        }

        if (await Attendance.exists({ employee_id: payload.employee_id, check_out: null, pairing_closed: { $ne: true } })) {
            return conflict(res);
        }
        const attendance = await Attendance.create(payload);
        await pushAttendanceToAdmin(attendance);

        res.status(201).json({ success: true, data: attendance });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// @desc    Check-out thủ công
exports.checkOut = async (req, res) => {
    try {
        const id = req.params.id || req.body.id;
        if (!id && !req.body.employee_id) {
            return res.status(400).json({ success: false, message: 'id or employee_id is required' });
        }
        const now = new Date();
        const attendance = await Attendance.findOneAndUpdate({
            ...(id ? { _id: id } : { employee_id: req.body.employee_id }),
            check_out: null, pairing_closed: { $ne: true },
            check_in: { $gte: new Date(+now - maxShiftMs), $lt: now },
        }, { check_out: now, sync_event_id: crypto.randomUUID() }, { new: true, sort: { check_in: -1 } });

        if (!attendance) {
            return res.status(404).json({ success: false, message: 'Attendance record not found' });
        }

        await pushAttendanceToAdmin(attendance);

        res.status(200).json({ success: true, data: attendance });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

exports.logSecurityEvent = logSecurityEvent;
exports.invalidateVectorCache = invalidateVectorCache;
