const jwt = require('jsonwebtoken');
const { TokenBlacklist, User } = require('../models');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

const authenticate = asyncHandler(async (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');
    const accessToken = (scheme === 'Bearer' && token ? token : null) || req.cookies?.accessToken;

    if (!accessToken) {
        throw new AppError('Authentication token is required', 401);
    }

    let payload;
    try {
        payload = jwt.verify(accessToken, env.jwtSecret);
    } catch (error) {
        if (error.name === 'TokenExpiredError') {
            throw new AppError('Authentication token has expired', 401);
        }
        throw new AppError('Invalid authentication token', 401);
    }
    if (payload.type !== 'access') {
        throw new AppError('Invalid authentication token', 401);
    }

    if (payload.jti) {
        const blacklisted = await TokenBlacklist.exists({ token_id: payload.jti });
        if (blacklisted) {
            throw new AppError('Authentication token has been revoked', 401);
        }
    }

    const user = await User.findById(payload.sub).populate('employee_id');

    if (!user || !user.is_active) {
        throw new AppError('User is not authorized', 401);
    }

    req.user = user;
    req.token = accessToken;
    req.tokenPayload = payload;
    next();
});

const PRIVILEGED_ROLES = ['Admin', 'HR', 'Manager', 'admin', 'hr', 'manager'];

const authorize = (...roles) => (req, res, next) => {
    const userRoles = req.user?.roles || [];
    const allowed = roles.some((role) => userRoles.includes(role));

    if (!allowed) {
        return next(new AppError('You do not have permission to access this resource', 403));
    }

    // 2FA Enforcement Policy for Privileged Roles:
    // If user has a privileged role (Admin, HR), 2FA MUST be enabled to execute privileged operations.
    // In production, staging, or when ENFORCE_2FA_PRIVILEGED=true, the backend blocks privileged sessions.
    const isEnforce2FA = process.env.ENFORCE_2FA_PRIVILEGED === 'true' || 
                         ['production', 'staging'].includes(process.env.NODE_ENV);

    const isPrivilegedAction = roles.some((r) => PRIVILEGED_ROLES.includes(r));
    const userIsPrivileged = userRoles.some((r) => PRIVILEGED_ROLES.includes(r));

    if (isEnforce2FA && isPrivilegedAction && userIsPrivileged && !req.user?.two_factor_enabled) {
        const error = new AppError(
            'Two-factor authentication (2FA) is strictly required for privileged administrative roles. Please complete 2FA setup before accessing privileged resources.',
            403
        );
        error.code = '2FA_ENROLLMENT_REQUIRED';
        return next(error);
    }

    next();
};

const authorizeSelfOrRoles = (getOwnerId, ...roles) => asyncHandler(async (req, res, next) => {
    const userRoles = req.user?.roles || [];
    if (roles.some((role) => userRoles.includes(role))) {
        const isEnforce2FA = process.env.ENFORCE_2FA_PRIVILEGED === 'true' || 
                             ['production', 'staging'].includes(process.env.NODE_ENV);
        const isPrivilegedAction = roles.some((r) => PRIVILEGED_ROLES.includes(r));
        const userIsPrivileged = userRoles.some((r) => PRIVILEGED_ROLES.includes(r));

        if (isEnforce2FA && isPrivilegedAction && userIsPrivileged && !req.user?.two_factor_enabled) {
            const error = new AppError(
                'Two-factor authentication (2FA) is strictly required for privileged administrative roles. Please complete 2FA setup before accessing privileged resources.',
                403
            );
            error.code = '2FA_ENROLLMENT_REQUIRED';
            return next(error);
        }
        return next();
    }

    const ownerId = await getOwnerId(req);
    const employeeId = req.user?.employee_id?._id || req.user?.employee_id;
    if (ownerId && employeeId && ownerId.toString() === employeeId.toString()) {
        return next();
    }

    return next(new AppError('You do not have permission to access this resource', 403));
});

const require2FA = (req, res, next) => {
    if (!req.user?.two_factor_enabled) {
        const error = new AppError(
            'Two-factor authentication (2FA) is strictly required for this resource.',
            403
        );
        error.code = '2FA_ENROLLMENT_REQUIRED';
        return next(error);
    }
    next();
};

module.exports = {
    authenticate,
    authorize,
    authorizeSelfOrRoles,
    require2FA,
};
