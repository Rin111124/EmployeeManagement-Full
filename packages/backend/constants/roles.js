const ROLES = Object.freeze({
    ADMIN: 'Admin',
    HR: 'HR',
    MANAGER: 'Manager',
    EMPLOYEE: 'Employee',
});

const MANAGEMENT_ROLES = Object.freeze([ROLES.ADMIN, ROLES.HR, ROLES.MANAGER]);

const PAYROLL_ROLES = Object.freeze([ROLES.ADMIN, ROLES.HR]);

module.exports = {
    PAYROLL_ROLES,
    MANAGEMENT_ROLES,
    ROLES,
};
