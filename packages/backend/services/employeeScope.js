'use strict';

const { Employee, User } = require('../models');
const AppError = require('../utils/AppError');

const idOf = value => value?._id || value;
const denied = () => new AppError('Employee outside your authorized scope', 403);

async function filterFor(user, requested) {
    if (!user) throw denied();
    const roles = user.roles || [];
    const own = idOf(user.employee_id);
    const all = roles.includes('HR') || roles.includes('Admin');
    if (requested && !/^[a-f0-9]{24}$/i.test(String(requested))) throw denied();
    if (all) return requested || undefined;
    if (!own) throw denied();
    if (!roles.includes('Manager')) {
        if (requested && String(requested) !== String(own)) throw denied();
        return own;
    }
    const department = user.employee_id?.department || (await Employee.findById(own).select('department').lean())?.department;
    if (!department?.trim()) {
        if (requested && String(requested) === String(own)) return own;
        throw denied();
    }
    if (requested) {
        if (!await Employee.exists({ _id: requested, department })) throw denied();
        return requested;
    }
    return { $in: await Employee.distinct('_id', { department }) };
}

async function check(user, target, decision = false) {
    const employee = idOf(target);
    if (!employee) throw denied();
    if (decision && String(employee) === String(idOf(user?.employee_id))) {
        throw new AppError('You cannot review your own records', 403);
    }
    await filterFor(user, employee);
}

async function reviewer(user, reviewerId, employee) {
    const actor = user || await User.findById(reviewerId);
    if (!actor?.roles?.some(role => ['Admin', 'HR', 'Manager'].includes(role)) ||
        String(actor._id) !== String(reviewerId)) throw denied();
    await check(actor, employee, true);
}

module.exports = { filterFor, check, reviewer };
