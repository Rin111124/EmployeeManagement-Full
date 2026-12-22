const express = require('express');
const chatbotController = require('../controllers/chatbot.controller');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { chatbotLimiter } = require('../middlewares/rateLimit.middleware');

const router = express.Router();

router.use(authenticate);
router.use('/policies', require('./chatbotPolicies.routes'));
router.get('/alerts', authorize('Admin', 'HR', 'Manager'), require('../utils/asyncHandler')(async (req, res) => {
    const data = await require('../services/hrAgent/management').inbox(req.user);
    if (data.isForbidden) return res.status(403).json({ success: false, message: data.message });
    res.set('Cache-Control', 'no-store').json({ success: true, data });
}));

// Cho phép tất cả người dùng hợp lệ (Admin, HR, Manager và Employee) tra cứu
router.post('/ask', chatbotLimiter, chatbotController.ask);

// Endpoint truyền phát trực tiếp (Server-Sent Events) như ChatGPT / Gemini
router.post('/stream', chatbotLimiter, chatbotController.stream);

// Xác nhận thực thi thao tác nghiệp vụ (nghỉ phép, tăng ca, giải trình, khiếu nại)
router.post('/action/confirm', chatbotLimiter, chatbotController.confirmAction);

// Trạng thái hoạt động thực tế của Chatbot (sẵn sàng, provider, model)
router.get('/status', chatbotController.getStatus);

// Giám sát tải, độ trễ và tỷ lệ lỗi (dành riêng cho Admin và HR)
router.get('/metrics', authorize('Admin', 'HR'), chatbotController.getMetrics);

module.exports = router;
