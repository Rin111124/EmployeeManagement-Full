'use strict';

const router = require('express').Router();
const multer = require('multer');
const { authorize } = require('../middlewares/auth.middleware');
const { chatbotLimiter } = require('../middlewares/rateLimit.middleware');
const handle = require('../utils/asyncHandler');
const AppError = require('../utils/AppError');
const policies = require('../services/hrAgent/policies');
const audit = require('../services/audit.service');

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fields: 12, fieldSize: 512, fileSize: 5 * 1024 * 1024 },
}).single('file');

router.use(authorize('Admin', 'HR'));
router.get('/', handle(async (_req, res) => {
    res.json({ success: true, data: await policies.list() });
}));
router.post('/preview', chatbotLimiter, (req, res, next) => {
    upload(req, res, error => next(error ? new AppError('Chọn một tệp tối đa 5 MB.', 400) : undefined));
}, handle(async (req, res) => {
    const data = await policies.preview(req.file, req.body, req.user);
    res.status(201).json({ success: true, data });
}));

function change(publish) {
    return handle(async (req, res) => {
        const data = await policies.changeState(req.params.id, req.user, publish);
        await audit.logAction({
            userId: req.user._id, req, action: publish ? 'POLICY_PUBLISHED' : 'POLICY_ARCHIVED',
            target: { type: 'HrPolicy', id: data._id },
            metadata: { document_code: data.document_code, version: data.version, allowed_roles: data.allowed_roles, department: data.department },
        });
        res.json({ success: true, data });
    });
}

router.post('/:id/publish', change(true));
router.post('/:id/archive', change(false));
module.exports = router;
