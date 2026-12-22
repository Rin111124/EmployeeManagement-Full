'use strict';

const { randomUUID } = require('node:crypto');
const mongoose = require('mongoose');
const AppError = require('../../utils/AppError');
const { encryptJSON, decryptJSON } = require('../../utils/cryptoVault');

const sessionSchema = new mongoose.Schema({
    _id: String,
    revision: String,
    tools: [String],
    report_period: { type: new mongoose.Schema({ year: Number, month: Number }, { _id: false }), default: null },
    form: { type: String, select: false },
    draft_id: String,
    expires_at: { type: Date, expires: 0 },
}, { versionKey: false });
const Session = mongoose.models.HrAgentSession || mongoose.model('HrAgentSession', sessionSchema);
const TTL_MS = 15 * 60 * 1000;

function validateSessionId(value) {
    if (value == null) return 'default';
    if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,96}$/.test(value)) {
        throw new AppError('Mã cuộc trò chuyện không hợp lệ.', 400);
    }
    return value;
}

function scope(user, sessionId) {
    const employeeId = user.employee_id?._id || user.employee_id || '';
    return [user._id || user.id, employeeId, [...(user.roles || [])].sort().join(','), validateSessionId(sessionId)].join(':');
}

// Keep only tool names, a reporting month and an encrypted form. Never persist chat transcripts,
// tool results, identity embeddings or confirmation tokens as agent memory.
async function loadSession(user, sessionId) {
    const id = scope(user, sessionId);
    const saved = await Session.findById(id).select('+form').lean();
    const valid = saved && saved.expires_at > new Date();
    return {
        id, sessionId: validateSessionId(sessionId), revision: saved?.revision,
        tools: valid ? saved.tools : [],
        period: valid ? saved.report_period : null,
        form: valid && saved.form ? decryptJSON(saved.form) : null,
    };
}

async function saveSession(session, tools, { form = null, draftId = null, period = null } = {}) {
    const update = {
        tools, revision: randomUUID(), draft_id: draftId,
        report_period: period,
        form: form ? encryptJSON(form) : null,
        expires_at: new Date(Date.now() + TTL_MS),
    };
    try {
        const result = await Session.updateOne(
            { _id: session.id, revision: session.revision || null },
            { $set: update }, { upsert: !session.revision },
        );
        if (result.matchedCount || result.upsertedCount) return;
    } catch (error) {
        if (error.code !== 11000) throw error;
    }
    throw new AppError('Hội thoại vừa thay đổi. Vui lòng gửi lại tin nhắn.', 409);
}

async function consumeDraft(user, sessionId, draftId) {
    if (!draftId || !sessionId) throw new AppError('Vui lòng tạo lại bản nháp.', 409);
    const claimed = await Session.findOneAndUpdate({
        _id: scope(user, sessionId), draft_id: draftId, expires_at: { $gt: new Date() },
    }, { $set: { revision: randomUUID(), draft_id: null, form: null, tools: [], report_period: null } })
        .select('+form').lean();
    if (!claimed) throw new AppError('Bản nháp đã gửi, đã thay đổi, bị hủy hoặc hết hạn.', 409);
    return decryptJSON(claimed.form);
}

module.exports = { loadSession, saveSession, consumeDraft, validateSessionId };
