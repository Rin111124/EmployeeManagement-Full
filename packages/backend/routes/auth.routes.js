const express = require('express');
const authController = require('../controllers/auth.controller');
const twoFactorRoutes = require('./twoFactor.routes');
const { ROLES } = require('../constants/roles');
const validate = require('../middlewares/validate.middleware');
const { authenticate, authorize } = require('../middlewares/auth.middleware');
const { loginLimiter, loginAccountLimiter } = require('../middlewares/rateLimit.middleware');
const { loginSchema, registerSchema } = require('../validators/auth.validator');

const router = express.Router();

router.post('/register', authenticate, authorize(ROLES.ADMIN), validate(registerSchema), authController.register);
router.post('/login', loginLimiter, loginAccountLimiter, validate(loginSchema), authController.login);
router.post('/refresh', authController.refresh);
router.post('/logout', authenticate, authController.logout);
router.get('/me', authenticate, authController.me);

// ─── Two-Factor Authentication (2FA) ──────────────────────────────────────────
router.use('/2fa', twoFactorRoutes);

// ─── Active Session Management ────────────────────────────────────────────────
router.get('/sessions', authenticate, authController.getSessions);
router.post('/sessions/revoke-others', authenticate, authController.revokeOtherSessions);

module.exports = router;
