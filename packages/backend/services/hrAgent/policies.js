'use strict';

const mongoose = require('mongoose');
const Joi = require('joi');
const AppError = require('../../utils/AppError');
const { startOfDay } = require('../../utils/date');
const readDocument = require('./documentReader');

const roles = ['Employee', 'Manager', 'HR', 'Admin'];
const common = new Set(('ai anh ban bao biet bo cach cac can cho chung co cua da dan den de dieu dinh do duoc gi ' +
    'hay hoi huong khi la lieu minh nao noi nhu nhung phai quy ra rang sao sach so tai tay theo the thi toi trong tu ' +
    'va van ve voi xin chinh nhieu dung thu tuc').split(' '));
const fold = text => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
const terms = value => [...new Set(fold(value).split(/[^a-z0-9]+/).filter(word => word.length > 1 && !common.has(word)))];

const metadata = Joi.object({
    document_name: Joi.string().trim().max(160).required(),
    document_code: Joi.string().trim().uppercase().pattern(/^[A-Z0-9._-]{1,50}$/).required(),
    version: Joi.string().trim().max(24).required(),
    effective_date: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).required(),
    department: Joi.string().trim().max(100).allow('').default(''),
    allowed_roles: Joi.array().items(Joi.string().valid(...roles)).single().unique().min(1).required(),
});

const schema = new mongoose.Schema({
    document_name: String, document_code: String, version: String, effective_date: String,
    department: String, allowed_roles: [String], author: mongoose.Schema.Types.ObjectId,
    state: { type: String, enum: ['draft', 'active', 'archived'], default: 'draft' },
    expires_at: { type: Date, expires: 0 },
    sections: [{ _id: false, section_id: String, section_title: String, content: String, terms: [String] }],
}, { timestamps: true, versionKey: false });
schema.index({ document_code: 1 }, { unique: true, partialFilterExpression: { state: 'active' } });
schema.index({ state: 1, 'sections.terms': 1 });
const Policy = mongoose.models.HrPolicy || mongoose.model('HrPolicy', schema);

async function preview(file, body, user) {
    const { value, error } = metadata.validate(body);
    const date = new Date(value?.effective_date);
    if (error || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value.effective_date) {
        throw new AppError('Kiểm tra lại tên, mã tài liệu, phiên bản, ngày hiệu lực và nhóm được đọc.', 400);
    }
    const sections = await readDocument(file);
    const draft = await Policy.create({
        ...value, author: user._id, expires_at: new Date(Date.now() + 15 * 60000),
        sections: sections.map(section => ({ ...section, terms: terms(section.content) })),
    });
    return { _id: draft.id, ...value, sections };
}

function list() {
    return Policy.find({ state: 'active' }).select('-sections -author').sort({ updatedAt: -1 }).lean();
}

async function changeState(id, user, publish) {
    if (!mongoose.isObjectIdOrHexString(id)) throw new AppError('Mã tài liệu không hợp lệ.', 400);
    const match = publish ? { state: 'draft', author: user._id, expires_at: { $gt: new Date() } } : { state: 'active' };
    try {
        const result = await Policy.findOneAndUpdate({ _id: id, ...match }, {
            $set: { state: publish ? 'active' : 'archived' }, $unset: { expires_at: 1 },
        }, { returnDocument: 'after' }).select('-sections -author').lean();
        if (!result) throw new AppError('Tài liệu đã thay đổi, hết hạn hoặc thuộc người soạn khác.', 409);
        return result;
    } catch (error) {
        if (error.code === 11000) throw new AppError('Mã tài liệu đang sử dụng. Thu hồi bản trước khi công bố bản mới.', 409);
        throw error;
    }
}

// Apply access and effective date before scoring. Only return the cited excerpts.
async function retrieve(question, user) {
    const words = terms(question).slice(0, 32);
    if (!words.length || !user?.roles?.length) return [];
    const department = user.employee_id?.department?.trim();
    const scope = {
        state: 'active', allowed_roles: { $in: user.roles },
        department: { $in: department ? ['', department] : [''] },
        effective_date: { $lte: startOfDay().toISOString().slice(0, 10) },
        'sections.terms': { $in: words },
    };
    const minimum = Math.min(3, Math.max(1, Math.ceil(words.length * 0.6)));
    return Policy.aggregate([
        { $match: scope },
        { $unwind: '$sections' },
        { $project: {
            _id: 0, document_id: '$_id', document_name: 1, document_code: 1, version: 1, effective_date: 1,
            section_id: '$sections.section_id', section_title: '$sections.section_title', content: '$sections.content',
            score: { $size: { $setIntersection: ['$sections.terms', words] } },
        } },
        { $match: { score: { $gte: minimum } } },
        { $sort: { score: -1, effective_date: -1, document_code: 1, section_id: 1 } },
        { $limit: 3 },
    ]);
}

module.exports = { preview, list, changeState, retrieve };
