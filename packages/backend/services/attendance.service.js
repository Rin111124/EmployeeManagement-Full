const { Attendance, Employee, Setting, ShiftAssignment } = require('../models');
const AppError = require('../utils/AppError');
const PayrollEngine = require('./payrollEngine');
const { startOfDay, endOfDay, monthRange } = require('../utils/date');
const logger = require('../utils/logger');

const axios = require('axios');
const env = require('../config/env');
const CircuitBreaker = require('../utils/circuitBreaker');
const { decryptJSON } = require('../utils/cryptoVault');

const aiCircuitBreaker = new CircuitBreaker({
    name: 'backend-ai-matching',
    failureThreshold: 3,
    resetTimeoutMs: 30000,
});

/**
 * Convert một timestamp sang work_date (UTC midnight) theo timezone VN (UTC+7).
 *
 * P0 FIX: Trước đây dùng date.getFullYear() / getMonth() / getDate() là local server timezone.
 * Nếu server chạy UTC (Docker mặc định), nhân viên check-in lúc 23:30 VN (= 16:30 UTC hôm trước)
 * sẽ bị ghi sai work_date sang ngày hôm trước.
 * Giải pháp: offset timestamp về UTC+7 rồi lấy date components bằng UTC methods.
 */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000; // UTC+7
function workDateFromTimestamp(value = new Date()) {
    const shifted = new Date(new Date(value).getTime() + VN_OFFSET_MS);
    return new Date(Date.UTC(shifted.getUTCFullYear(), shifted.getUTCMonth(), shifted.getUTCDate()));
}

async function resolveShiftAssignment(employeeId, workDate) {
    return ShiftAssignment.findOne({
        employee_id: employeeId,
        work_date: workDate,
    }).populate('shift_id');
}

/**
 * Tính shift start timestamp từ work_date và shift config.
 * Dùng UTC date components của work_date kết hợp với hours/minutes để tạo Date
 * cùng hệ quy chiếu với checkIn timestamp.
 */
function getShiftStartTimestamp(workDate, shiftConfig = null) {
    if (!workDate || !shiftConfig?.start_time) return null;
    const [hours, minutes] = shiftConfig.start_time.split(':').map(Number);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

    const workDateValue = new Date(workDate);
    return new Date(Date.UTC(
        workDateValue.getUTCFullYear(),
        workDateValue.getUTCMonth(),
        workDateValue.getUTCDate(),
        hours,
        minutes,
    ) - VN_OFFSET_MS);
}

/**
 * Tính shift end timestamp từ work_date và shift config.
 * Ca đêm (end_time < start_time) tự động cộng 1 ngày cho end time.
 */
function getShiftEndTimestamp(workDate, shiftConfig = null) {
    if (!workDate || !shiftConfig?.end_time) return null;
    const [hours, minutes] = shiftConfig.end_time.split(':').map(Number);
    if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;

    const workDateValue = new Date(workDate);
    const end = new Date(Date.UTC(
        workDateValue.getUTCFullYear(),
        workDateValue.getUTCMonth(),
        workDateValue.getUTCDate(),
        hours,
        minutes,
    ) - VN_OFFSET_MS);

    if (shiftConfig.start_time) {
        const [startHours, startMinutes] = shiftConfig.start_time.split(':').map(Number);
        const startTotalMinutes = startHours * 60 + startMinutes;
        const endTotalMinutes = hours * 60 + minutes;

        if (endTotalMinutes < startTotalMinutes) {
            end.setTime(end.getTime() + 24 * 60 * 60 * 1000);
        }
    }

    return end;
}

function calculateLateMinutes(checkIn, workDate, shiftConfig = null) {
    const shiftStart = getShiftStartTimestamp(workDate, shiftConfig);
    if (!shiftStart || !checkIn) return 0;

    const diffMs = new Date(checkIn) - shiftStart;
    return diffMs > 0 ? Math.floor(diffMs / 60000) : 0;
}

function normalizeCheckOutForOvernightShift(checkIn, checkOut) {
    if (!checkIn || !checkOut) return checkOut;

    const checkInDate = new Date(checkIn);
    const checkOutDate = new Date(checkOut);

    if (Number.isNaN(checkInDate.getTime()) || Number.isNaN(checkOutDate.getTime())) {
        return checkOut;
    }

    if (checkOutDate < checkInDate) {
        checkOutDate.setDate(checkOutDate.getDate() + 1);
        return checkOutDate;
    }

    return checkOut;
}

function applyShiftMetrics(attendance, assignment) {
    const shiftConfig = assignment?.shift_id || null;
    attendance.shift_id = shiftConfig?._id || assignment?.shift_id || null;
    attendance.late_minutes = calculateLateMinutes(attendance.check_in, attendance.work_date, shiftConfig);
    return shiftConfig;
}

/**
 * In-memory cache cho face embeddings — tránh query DB lặp lại mỗi request nhận diện.
 * TTL: 5 phút. Invalidate khi face mới được đăng ký hoặc manual.
 */
const EMBEDDING_CACHE_TTL_MS = 5 * 60 * 1000; // 5 phút
let _embeddingCache = null;
let _embeddingCacheAt = 0;

async function loadFaceCandidates() {
    const now = Date.now();
    if (_embeddingCache && (now - _embeddingCacheAt) < EMBEDDING_CACHE_TTL_MS) {
        return _embeddingCache;
    }

    // P0 FIX: Thêm _id vào select — trước đây thiếu _id nên vẫn phải load document đầy đủ
    const employees = await Employee.find({
        status: 'Active',
        $or: [
            { 'face_data.embedding.0': { $exists: true } },
            { 'face_data.embedding_ciphertext': { $exists: true, $ne: null } },
        ],
    }).select('_id face_data +face_data.embedding +face_data.embedding_ciphertext');

    if (employees.length === 0) return [];

    const candidates = [];
    employees.forEach(emp => {
        emp.face_data.forEach(face => {
            const embedding = face.embedding_ciphertext ? decryptJSON(face.embedding_ciphertext) : face.embedding;
            if (embedding?.length) {
                candidates.push({
                    id: emp._id.toString(),
                    embedding,
                });
            }
        });
    });

    _embeddingCache = candidates;
    _embeddingCacheAt = now;
    logger.info(`[FACE_CACHE] Refreshed ${candidates.length} face candidates from ${employees.length} employees`);
    return candidates;
}

/** Invalidate embedding cache — gọi sau khi đăng ký hoặc xóa face data */
function invalidateFaceCache() {
    _embeddingCache = null;
    _embeddingCacheAt = 0;
}

async function resolveEmployeeByFace(payload) {
    if (payload.employee_id) {
        const employee = await Employee.findById(payload.employee_id);
        if (!employee) {
            throw new AppError('Employee not found', 404);
        }
        return employee;
    }

    if (payload.face_image_path) {
        const employee = await Employee.findOne({ 'face_data.image_path': payload.face_image_path });
        if (employee) return employee;
    }

    if (payload.face_embedding?.length) {
        const candidates = await loadFaceCandidates();

        if (candidates.length === 0) {
            throw new AppError('No registered faces found in system', 404);
        }

        let matchedEmployee = null;
        const BATCH_SIZE = 500;

        await aiCircuitBreaker.fire(async () => {
            // Chia nhỏ candidates thành các batch 500 để tối ưu hóa bộ nhớ và độ trễ ở quy mô lớn
            for (let i = 0; i < candidates.length; i += BATCH_SIZE) {
                const batch = candidates.slice(i, i + BATCH_SIZE);
                const aiResponse = await axios.post(`${env.aiServiceUrl}/compute-match`, {
                    query_embedding: payload.face_embedding,
                    candidates: batch,
                    threshold: FACE_SIMILARITY_THRESHOLD
                }, {
                    headers: env.aiApiKey ? { 'x-api-key': env.aiApiKey } : {},
                    timeout: 3000,
                });

                if (aiResponse.data?.match_found) {
                    const matchedId = aiResponse.data.match.id;
                    matchedEmployee = await Employee.findById(matchedId);
                    if (matchedEmployee) break;
                }
            }
        }, (error) => {
            logger.warn('[AI_MATCH] AI Service call failed or circuit OPEN, falling back to manual loop', { error: error.message });
        });

        if (matchedEmployee) return matchedEmployee;

        // Manual fallback (used when AI service is unavailable OR returned no match)

        const matchedCandidate = candidates.find(c => sameEmbedding(c.embedding, payload.face_embedding));
        if (matchedCandidate) {
            return Employee.findById(matchedCandidate.id);
        }
    }

    throw new AppError('Face could not be matched to an employee', 404);
}

/**
 * Tính cosine similarity giữa hai embedding vectors.
 * @returns {number} Giá trị trong khoảng [-1, 1]; càng gần 1 càng giống nhau.
 */
function cosineSimilarity(left = [], right = []) {
    if (left.length === 0 || left.length !== right.length) return 0;

    let dot = 0;
    let normLeft = 0;
    let normRight = 0;

    for (let i = 0; i < left.length; i++) {
        const l = Number(left[i]);
        const r = Number(right[i]);
        dot += l * r;
        normLeft += l * l;
        normRight += r * r;
    }

    const denom = Math.sqrt(normLeft) * Math.sqrt(normRight);
    return denom === 0 ? 0 : dot / denom;
}

/**
 * Kiểm tra xem hai face embeddings có coi là cùng người không.
 * Threshold mặc định 0.82 — phù hợp với model Facenet512.
 * Giá trị cao hơn = nghiêm ngặt hơn (ít false positive).
 */
const FACE_SIMILARITY_THRESHOLD = 0.82;

function sameEmbedding(left = [], right = [], threshold = FACE_SIMILARITY_THRESHOLD) {
    return cosineSimilarity(left, right) >= threshold;
}

async function checkIn(payload) {
    const employee = await resolveEmployeeByFace(payload);
    const today = workDateFromTimestamp();

    const existing = await Attendance.findOne({
        employee_id: employee._id,
        work_date: today,
    });

    if (existing?.check_in && !existing.check_out) {
        throw new AppError('Employee already checked in today', 409);
    }

    if (existing?.check_out) {
        throw new AppError('Employee already completed attendance today', 409);
    }

    const assignment = await resolveShiftAssignment(employee._id, today);
    const attendance = new Attendance({
        employee_id: employee._id,
        work_date: today,
        check_in: new Date(),
        status: 'CheckedIn',
        method: 'face',
        device_id: payload.device_id || null,
        check_in_face_image: payload.face_image_path,
    });
    applyShiftMetrics(attendance, assignment);
    await attendance.save();

    return attendance.populate('employee_id');
}

async function checkOut(payload) {
    const employee = await resolveEmployeeByFace(payload);
    const today = workDateFromTimestamp();

    const attendance = await Attendance.findOne({
        employee_id: employee._id,
        work_date: today,
    });

    if (!attendance?.check_in) {
        throw new AppError('Employee has not checked in today', 409);
    }

    if (attendance.check_out) {
        throw new AppError('Employee already checked out today', 409);
    }

    attendance.check_out = new Date();
    attendance.status = 'CheckedOut';
    attendance.check_out_face_image = payload.face_image_path;

    // Tìm ca làm việc của nhân viên trong ngày để áp dụng giờ nghỉ chính xác
    const assignment = await resolveShiftAssignment(employee._id, today);
    const shiftConfig = applyShiftMetrics(attendance, assignment);

    const metrics = await calculateWorkedHours(attendance.check_in, attendance.check_out, shiftConfig, attendance.work_date);
    attendance.worked_hours = metrics.worked_hours;
    attendance.calculated_ot_hours = metrics.calculated_ot_hours;
    await attendance.save();

    return attendance.populate('employee_id');
}

async function calculateWorkedHours(checkIn, checkOut, shiftConfig = null, workDate = null) {
    if (!checkIn || !checkOut) return { worked_hours: 0, calculated_ot_hours: 0 };
    
    let cin = new Date(checkIn);
    let cout = new Date(normalizeCheckOutForOvernightShift(cin, checkOut));

    const EARLY_LEAVE_BUFFER_MINS = 5; 
    const OT_MIN_THRESHOLD_MINS = 30;  

    if (workDate && shiftConfig?.start_time) {
        const shiftStart = getShiftStartTimestamp(workDate, shiftConfig);
        if (shiftStart && cin < shiftStart) cin = shiftStart;
    }

    if (workDate && shiftConfig?.end_time) {
        const shiftEnd = getShiftEndTimestamp(workDate, shiftConfig);
        if (shiftEnd) {
            const diffMs = cout - shiftEnd;
            const diffMins = diffMs / 60000;
            if (diffMins < 0 && Math.abs(diffMins) <= EARLY_LEAVE_BUFFER_MINS) cout = shiftEnd;
            else if (diffMins > 0 && diffMins < OT_MIN_THRESHOLD_MINS) cout = shiftEnd;
        }
    }
    
    try {
        const timeConfig = await Setting.findOne({ key: 'time_config' });
        const config = {
            ...(timeConfig?.value || {}),
            standardHoursPerDay: 8,
            useStrictOTApproval: false 
        };
        const engine = new PayrollEngine(config);
        
        const buckets = engine.analyzeShift(cin, cout, 'Normal', shiftConfig ? { ...shiftConfig.toObject ? shiftConfig.toObject() : shiftConfig, standard_hours: 8 } : { standard_hours: 8 });
        
        const totalMins = (buckets.day_normal || 0) + (buckets.night_normal || 0) + (buckets.day_ot || 0) + (buckets.night_ot || 0);
        
        return {
            worked_hours: Math.round((totalMins / 60) * 100) / 100,
            calculated_ot_hours: 0
        };
    } catch (err) {
        logger.error('[CALC] Error calculating worked hours', { error: err.message });
        const diffMs = Math.max(0, cout - cin);
        const totalHours = Math.round((diffMs / 3600000) * 100) / 100;
        return {
            worked_hours: Math.min(8, totalHours),
            calculated_ot_hours: Math.max(0, totalHours - 8)
        };
    }
}

async function getHistory(query) {
    const page = Number(query.page);
    const limit = Number(query.limit);
    const filter = {};

    if (query.employee_id) {
        filter.employee_id = query.employee_id;
    }

    if (query.device_id) {
        filter.device_id = query.device_id;
    }

    if (query.from || query.to) {
        filter.work_date = {};
        if (query.from) filter.work_date.$gte = startOfDay(query.from);
        if (query.to) filter.work_date.$lte = endOfDay(query.to);
    }

    const [items, total] = await Promise.all([
        Attendance.find(filter)
            .populate('employee_id')
            .sort({ work_date: -1, check_in: -1 })
            .skip((page - 1) * limit)
            .limit(limit),
        Attendance.countDocuments(filter),
    ]);

    return {
        items,
        pagination: {
            page,
            limit,
            total,
            total_pages: Math.ceil(total / limit),
        },
    };
}

async function getAttendance(id) {
    const attendance = await Attendance.findById(id).populate('employee_id');
    if (!attendance) {
        throw new AppError('Attendance not found', 404);
    }
    return attendance;
}

async function createAttendance(payload) {
    const { employee_id, work_date, check_in, check_out, method } = payload;
    const today = workDateFromTimestamp(new Date(work_date));
    logger.info('[ATTENDANCE] Manual create', { employee_id, date: today.toISOString() });

    const existing = await Attendance.findOne({
        employee_id,
        work_date: today,
    });

    if (existing) {
        throw new AppError('Attendance record already exists for this date', 409);
    }

    const checkInDate = new Date(check_in);
    const checkOutDate = check_out ? normalizeCheckOutForOvernightShift(checkInDate, check_out) : null;

    let attendance = new Attendance({
        employee_id,
        work_date: today,
        check_in: checkInDate,
        check_out: checkOutDate,
        method: method || 'manual',
        status: check_out ? 'CheckedOut' : 'CheckedIn'
    });

    const assignment = await resolveShiftAssignment(employee_id, today);
    const shiftConfig = applyShiftMetrics(attendance, assignment);

    // Calculate hours if check_out is provided
    if (check_out) {
        const metrics = await calculateWorkedHours(attendance.check_in, attendance.check_out, shiftConfig, attendance.work_date);
        attendance.worked_hours = metrics.worked_hours;
        attendance.calculated_ot_hours = metrics.calculated_ot_hours;
    }
    await attendance.save();

    return attendance.populate('employee_id');
}

function attendanceAuditSnapshot(attendance) {
    const snapshot = {};
    for (const field of ['employee_id', 'work_date', 'check_in', 'check_out', 'status', 'method', 'device_id', 'worked_hours', 'calculated_ot_hours', 'late_minutes']) {
        const value = attendance[field];
        snapshot[field] = value instanceof Date
            ? value.toISOString()
            : value?._id
                ? String(value._id)
                : value == null
                    ? null
                    : value;
    }
    return snapshot;
}

async function updateAttendance(id, payload, { includeAuditSnapshot = false } = {}) {
    if (['worked_hours', 'calculated_ot_hours', 'late_minutes', 'shift_id'].some((field) =>
        Object.prototype.hasOwnProperty.call(payload, field))) {
        throw new AppError('Worked hours, overtime, lateness, and shift are derived or assigned values and cannot be edited directly', 400);
    }

    let attendance = await Attendance.findById(id);
    if (!attendance) {
        throw new AppError('Attendance not found', 404);
    }

    const before = includeAuditSnapshot ? attendanceAuditSnapshot(attendance) : null;
    const { reason: _reason, ...changes } = payload;

    // Update fields
    Object.assign(attendance, changes);
    if (Object.prototype.hasOwnProperty.call(changes, 'work_date') && attendance.work_date) {
        attendance.work_date = workDateFromTimestamp(attendance.work_date);
    }

    if (attendance.check_in && attendance.check_out) {
        attendance.check_out = normalizeCheckOutForOvernightShift(attendance.check_in, attendance.check_out);
    }

    // Auto-update status if check_out is provided and status isn't explicitly set
    if (attendance.check_out) {
        attendance.status = 'CheckedOut';
    }

    const calculationInputsChanged = ['employee_id', 'work_date', 'check_in', 'check_out'].some((field) =>
        Object.prototype.hasOwnProperty.call(changes, field));
    if (calculationInputsChanged) {
        if (attendance.check_out && !attendance.check_in) {
            throw new AppError('Check-out requires a check-in timestamp', 400);
        }
        const assignment = await resolveShiftAssignment(attendance.employee_id, attendance.work_date);
        const shiftConfig = applyShiftMetrics(attendance, assignment);
        if (attendance.check_in && attendance.check_out) {
            const metrics = await calculateWorkedHours(attendance.check_in, attendance.check_out, shiftConfig, attendance.work_date);
            attendance.worked_hours = metrics.worked_hours;
            attendance.calculated_ot_hours = metrics.calculated_ot_hours;
            attendance.status = 'CheckedOut';
        } else {
            attendance.worked_hours = 0;
            attendance.calculated_ot_hours = 0;
            if (attendance.check_in) attendance.status = 'CheckedIn';
        }
    }

    await attendance.save();
    const populatedAttendance = await attendance.populate('employee_id');
    if (includeAuditSnapshot) {
        return { attendance: populatedAttendance, before, after: attendanceAuditSnapshot(populatedAttendance) };
    }
    return populatedAttendance;
}

async function deleteAttendance(id) {
    const attendance = await Attendance.findByIdAndDelete(id);
    if (!attendance) {
        throw new AppError('Attendance not found', 404);
    }
    return attendance;
}

async function dailyReport(date) {
    const start = startOfDay(date);
    const end = endOfDay(date);
    const records = await Attendance.find({ work_date: { $gte: start, $lte: end } }).populate('employee_id');

    return summarize(records, { date: start });
}

async function monthlyReport(year, month) {
    const { start, end } = monthRange(year, month);
    const records = await Attendance.find({ work_date: { $gte: start, $lte: end } }).populate('employee_id');

    return summarize(records, { year: Number(year), month: Number(month) });
}

function summarize(records, period) {
    const totalWorkedHours = records.reduce((sum, item) => sum + (item.worked_hours || 0), 0);
    const totalOTHours = records.reduce((sum, item) => sum + (item.calculated_ot_hours || 0), 0);

    return {
        period,
        total_records: records.length,
        checked_in: records.filter((item) => item.status === 'CheckedIn').length,
        checked_out: records.filter((item) => item.status === 'CheckedOut').length,
        total_worked_hours: Math.round(totalWorkedHours * 100) / 100,
        total_ot_hours: Math.round(totalOTHours * 100) / 100,
        records,
    };
}

async function getUnassignedShiftsReport(query = {}) {
    const filter = {
        check_out: { $ne: null },
        $or: [{ shift_id: { $exists: false } }, { shift_id: null }],
    };

    if (query.year && query.month) {
        const { start, end } = monthRange(query.year, query.month);
        filter.work_date = { $gte: start, $lte: end };
    } else if (query.startDate && query.endDate) {
        filter.work_date = {
            $gte: new Date(query.startDate),
            $lte: new Date(query.endDate),
        };
    }

    if (query.employee_id) {
        filter.employee_id = query.employee_id;
    }

    const records = await Attendance.find(filter)
        .populate('employee_id', 'employee_code full_name department position email')
        .sort({ work_date: -1, check_in: -1 })
        .lean();

    return {
        total_unassigned_records: records.length,
        period: query.year && query.month ? `${query.month}/${query.year}` : 'all',
        warning_code: 'UNSCHEDULED_WORK_NO_SHIFT',
        warning_message: 'Checkout records recorded without a scheduled shift assignment. Review required before payroll finalization.',
        records: records.map((r) => ({
            _id: r._id,
            employee: r.employee_id,
            work_date: r.work_date,
            check_in: r.check_in,
            check_out: r.check_out,
            worked_hours: r.worked_hours,
            review_status: r.review_status,
            review_reason: r.review_reason,
            method: r.method,
            device_id: r.device_id,
            is_offline: r.is_offline,
        })),
    };
}

async function syncFromDevice(payload) {
    const {
        employee_id,
        check_in,
        check_out,
        device_id,
        confidence,
        method,
        review_status,
        review_reason,
        is_offline,
        offline_captured_at,
    } = payload;
    const today = workDateFromTimestamp(new Date(check_in));
    logger.info('[SYNC] Receiving check-in from device', { employee_id, date: today.toISOString(), device_id });
    const mongoose = require('mongoose');

    // Robustness: ensure device_id is a valid ObjectId, otherwise set to null to avoid CastError 400
    const validDeviceId = mongoose.Types.ObjectId.isValid(device_id) ? device_id : null;

    const assignment = await resolveShiftAssignment(employee_id, today);
    const shiftConfig = assignment?.shift_id || null;
    const shiftId = shiftConfig?._id || assignment?.shift_id || null;
    const lateMinutes = calculateLateMinutes(check_in, today, shiftConfig);
    const normalizedCheckOut = check_out ? normalizeCheckOutForOvernightShift(check_in, check_out) : null;

    const isPendingReview = (review_status === 'pending' || review_status === 'pending_review' || is_offline);
    const mappedReviewStatus = isPendingReview ? 'pending_review' : (review_status === 'approved' ? 'approved' : 'verified');
    const mappedReviewReason = isPendingReview ? (review_reason || 'OFFLINE_SYNC_UNVERIFIED_LIVENESS') : null;

    let attendance = await Attendance.findOneAndUpdate(
        { employee_id, work_date: today },
        {
            $setOnInsert: {
                employee_id,
                work_date: today,
                check_in: new Date(check_in),
                method: method || 'face',
                device_id: validDeviceId,
                confidence: confidence || null,
                offline_captured_at: offline_captured_at ? new Date(offline_captured_at) : null,
            },
            $set: {
                shift_id: shiftId,
                late_minutes: lateMinutes,
                review_status: mappedReviewStatus,
                review_reason: mappedReviewReason,
                is_offline: Boolean(is_offline),
                ...(normalizedCheckOut
                    ? { check_out: new Date(normalizedCheckOut), status: 'CheckedOut' }
                    : {}),
            },
        },
        { upsert: true, returnDocument: 'after' },
    );

    // CRITICAL FIX: Tính toán số giờ làm việc khi thiết bị đồng bộ check-out
    if (normalizedCheckOut) {
        const metrics = await calculateWorkedHours(attendance.check_in, attendance.check_out, shiftConfig, attendance.work_date);
        attendance.worked_hours = metrics.worked_hours;
        attendance.calculated_ot_hours = metrics.calculated_ot_hours;
        await attendance.save();
    }

    return attendance;
}

async function getSuspiciousAttendances(query = {}) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
    const skip = (page - 1) * limit;

    const filter = {
        review_status: query.review_status || 'pending_review',
    };
    if (query.employee_id) filter.employee_id = query.employee_id;
    if (query.device_id) filter.device_id = query.device_id;
    if (query.is_offline !== undefined) filter.is_offline = query.is_offline === 'true';

    const [items, total] = await Promise.all([
        Attendance.find(filter)
            .populate('employee_id', 'employee_id full_name email department position')
            .populate('device_id', 'device_name location device_id')
            .sort({ work_date: -1, createdAt: -1 })
            .skip(skip)
            .limit(limit)
            .lean(),
        Attendance.countDocuments(filter),
    ]);

    return {
        items,
        pagination: {
            page,
            limit,
            total,
            totalPages: Math.ceil(total / limit),
        },
    };
}

async function reviewAttendance(id, { decision, reason }, reviewerId) {
    if (!['approved', 'rejected'].includes(decision)) {
        throw new AppError('Invalid review decision. Must be approved or rejected', 400);
    }

    const attendance = await Attendance.findById(id);
    if (!attendance) {
        throw new AppError('Attendance record not found', 404);
    }

    attendance.review_status = decision;
    attendance.review_reason = reason || `Reviewed by admin (${decision})`;
    if (decision === 'rejected') {
        attendance.status = 'MissingCheckout';
        attendance.worked_hours = 0;
    }
    await attendance.save();

    logger.info('[REVIEW] Attendance reviewed', { id, decision, reason, reviewerId });
    return attendance;
}

module.exports = {
    resolveEmployeeByFace,
    sameEmbedding,
    invalidateFaceCache,
    checkIn,
    checkOut,
    getHistory,
    getAttendance,
    createAttendance,
    updateAttendance,
    deleteAttendance,
    dailyReport,
    monthlyReport,
    syncFromDevice,
    getSuspiciousAttendances,
    reviewAttendance,
    getUnassignedShiftsReport,
};
