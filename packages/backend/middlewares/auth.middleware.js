const jwt = require('jsonwebtoken');
const { TokenBlacklist, User } = require('../models');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const asyncHandler = require('../utils/asyncHandler');

const verifiedToken = Symbol('verifiedAccessToken');

// Only verify the signed claims here. Authorization, revocation and account state
// are always checked by authenticate, even when the limiter has read the subject.
function verifiedAccessToken(req) {
    if (req[verifiedToken]) return req[verifiedToken];
    const authHeader = req.headers.authorization || '';
    const [scheme, token] = authHeader.split(' ');
    const accessToken = (scheme === 'Bearer' && token ? token : null) || req.cookies?.accessToken;

    if (!accessToken) return null;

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

    req[verifiedToken] = { accessToken, payload };
    return req[verifiedToken];
}

const authenticate = asyncHandler(async (req, res, next) => {
    const credentials = verifiedAccessToken(req);
    if (!credentials) throw new AppError('Authentication token is required', 401);
    const { accessToken, payload } = credentials;
    if (payload.jti) {
        const blacklisted = await TokenBlacklist.exists({ token_id: payload.jti });
        if (blacklisted) {
            throw new AppError('Authentication token has been revoked', 401);
        }
    }

    const user = await User.findById(payload.sub).populate('employee_id');

    // A legacy account with no employee link can still receive the chatbot's
    // restricted response. A deleted or inactive linked employee cannot sign in.
    const linked = user?.employee_id || user?.populated('employee_id');
    if (!user?.is_active || (linked && user.employee_id?.status !== 'Active')) {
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
    verifiedAccessToken,
    authenticate,
    authorize,
    authorizeSelfOrRoles,
    require2FA,
};
