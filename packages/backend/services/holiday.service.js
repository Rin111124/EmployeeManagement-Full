const { Holiday } = require('../models');
const AppError = require('../utils/AppError');

function normalizeUtcMidnight(dateInput) {
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return null;
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0));
}

function formatDateKey(d) {
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

/**
 * Lấy danh sách ngày lễ trong khoảng [start, end]
 * Trả về Set chứa các chuỗi 'YYYY-MM-DD'
 */
async function getHolidayDatesInRange(start, end) {
    const startDate = normalizeUtcMidnight(start);
    const endDate = normalizeUtcMidnight(end);
    if (!startDate || !endDate) return new Set();

    // 1. Lấy tất cả ngày lễ cố định theo ngày cụ thể trong range
    const explicitHolidays = await Holiday.find({
        date: { $gte: startDate, $lte: endDate },
    }).lean();

    // 2. Lấy các ngày lễ lặp lại hàng năm (is_recurring = true)
    const recurringHolidays = await Holiday.find({
        is_recurring: true,
    }).lean();

    const holidaySet = new Set();

    explicitHolidays.forEach((h) => {
        const key = formatDateKey(new Date(h.date));
        holidaySet.add(key);
    });

    if (recurringHolidays.length > 0) {
        // Duyệt từng ngày trong range start -> end để match MM-DD với recurring
        const curr = new Date(startDate.getTime());
        while (curr <= endDate) {
            const m = curr.getUTCMonth();
            const d = curr.getUTCDate();
            const isMatch = recurringHolidays.some((rh) => {
                const rDate = new Date(rh.date);
                return rDate.getUTCMonth() === m && rDate.getUTCDate() === d;
            });
            if (isMatch) {
                holidaySet.add(formatDateKey(curr));
            }
            curr.setUTCDate(curr.getUTCDate() + 1);
        }
    }

    return holidaySet;
}

async function listHolidays(query = {}) {
    const filter = {};
    if (query.year) {
        const year = parseInt(query.year, 10);
        const start = new Date(Date.UTC(year, 0, 1));
        const end = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
        filter.$or = [
            { date: { $gte: start, $lte: end } },
            { is_recurring: true },
        ];
    }
    if (query.type) {
        filter.type = query.type;
    }
    return Holiday.find(filter).sort({ date: 1 }).populate('created_by', 'full_name email');
}

async function createHoliday(payload, userId) {
    const normalizedDate = normalizeUtcMidnight(payload.date);
    if (!normalizedDate) {
        throw new AppError('Invalid holiday date', 400);
    }

    const existing = await Holiday.findOne({ date: normalizedDate });
    if (existing) {
        throw new AppError('Holiday already exists for this date', 409);
    }

    const holiday = new Holiday({
        ...payload,
        date: normalizedDate,
        created_by: userId,
    });
    return holiday.save();
}

async function updateHoliday(id, payload) {
    const holiday = await Holiday.findById(id);
    if (!holiday) {
        throw new AppError('Holiday not found', 404);
    }

    if (payload.date) {
        const normalizedDate = normalizeUtcMidnight(payload.date);
        if (!normalizedDate) throw new AppError('Invalid holiday date', 400);
        const existing = await Holiday.findOne({ date: normalizedDate, _id: { $ne: id } });
        if (existing) throw new AppError('Holiday already exists for this date', 409);
        holiday.date = normalizedDate;
    }

    if (payload.name !== undefined) holiday.name = payload.name;
    if (payload.type !== undefined) holiday.type = payload.type;
    if (payload.is_recurring !== undefined) holiday.is_recurring = payload.is_recurring;
    if (payload.description !== undefined) holiday.description = payload.description;

    return holiday.save();
}

async function deleteHoliday(id) {
    const holiday = await Holiday.findByIdAndDelete(id);
    if (!holiday) {
        throw new AppError('Holiday not found', 404);
    }
    return holiday;
}

/**
 * Seed các ngày lễ quốc gia cố định của Việt Nam
 */
async function seedVietnamHolidays(userId, targetYear = new Date().getUTCFullYear()) {
    const standardHolidays = [
        { name: 'Tết Dương Lịch', month: 1, day: 1, is_recurring: true },
        { name: 'Ngày Giải Phóng Miền Nam', month: 4, day: 30, is_recurring: true },
        { name: 'Ngày Quốc Tế Lao Động', month: 5, day: 1, is_recurring: true },
        { name: 'Quốc Khánh', month: 9, day: 2, is_recurring: true },
    ];

    const results = [];
    for (const h of standardHolidays) {
        const holidayDate = new Date(Date.UTC(targetYear, h.month - 1, h.day, 0, 0, 0, 0));
        let record = await Holiday.findOne({ date: holidayDate });
        if (!record) {
            record = await Holiday.create({
                date: holidayDate,
                name: h.name,
                type: 'National',
                is_recurring: h.is_recurring,
                created_by: userId,
                description: 'Ngày lễ quốc gia theo Luật Lao động',
            });
        }
        results.push(record);
    }
    return results;
}

const guard = require('./periodGuard');
const editCalendar = operation => (...args) => guard.withLocks([guard.CATALOG], () => operation(...args));

module.exports = {
    getHolidayDatesInRange,
    listHolidays,
    createHoliday: editCalendar(createHoliday),
    updateHoliday: editCalendar(updateHoliday),
    deleteHoliday: editCalendar(deleteHoliday),
    seedVietnamHolidays: editCalendar(seedVietnamHolidays),
};
