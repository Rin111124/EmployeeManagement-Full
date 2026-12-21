const asyncHandler = require('../utils/asyncHandler');
const auditService = require('../services/audit.service');
const AppError = require('../utils/AppError');

const scope = require('../services/employeeScope');

function createCrudController(service, messages = {}) {
    const scoped = ['Leave request', 'Overtime request', 'Shift assignment', 'Contract'].includes(messages.resourceType);
    const request = ['Leave request', 'Overtime request'].includes(messages.resourceType);
    async function check(req, write) {
        if (!scoped) return;
        const current = req.params.id ? await service.get(req.params.id) : null;
        const target = current?.employee_id || req.body?.employee_id;
        const decision = write && request &&
            (current?.status === 'Approved' || ['Approved', 'Rejected'].includes(req.body?.status));
        if (target) await scope.check(req.user, target, decision);
        if (current && req.body?.employee_id && String(current.employee_id?._id || current.employee_id) !== String(req.body.employee_id)) {
            throw new AppError('Cannot transfer this record to another employee', 409);
        }
        for (const id of req.body?.employee_ids || []) {
            await scope.check(req.user, id, Boolean(req.body.create_holiday_overtime));
        }
    }
    return {
        create: asyncHandler(async (req, res) => {
            await check(req, true);
            const data = await service.create(req.body);
            await auditService.logAction({
                userId: req.user._id,
                action: messages.auditCreate || 'RESOURCE_CREATE',
                target: { type: messages.resourceType || 'Resource', id: data._id },
                req,
            });
            res.status(201).json({
                success: true,
                message: messages.created || 'Resource created successfully',
                data,
            });
        }),

        update: asyncHandler(async (req, res) => {
            await check(req, true);
            const data = await service.update(req.params.id, req.body);
            await auditService.logAction({
                userId: req.user._id,
                action: messages.auditUpdate || 'RESOURCE_UPDATE',
                target: { type: messages.resourceType || 'Resource', id: data._id },
                metadata: { fields: Object.keys(req.body) },
                req,
            });
            res.json({
                success: true,
                message: messages.updated || 'Resource updated successfully',
                data,
            });
        }),

        remove: asyncHandler(async (req, res) => {
            await check(req, true);
            await service.remove(req.params.id);
            await auditService.logAction({
                userId: req.user._id,
                action: messages.auditDelete || 'RESOURCE_DELETE',
                target: { type: messages.resourceType || 'Resource', id: req.params.id },
                req,
            });
            res.status(204).send();
        }),

        get: asyncHandler(async (req, res) => {
            await check(req, false);
            const data = await service.get(req.params.id);
            res.json({
                success: true,
                data,
            });
        }),

        list: asyncHandler(async (req, res) => {
            const query = { ...req.query };
            if (messages.selfFilter && !messages.managementRoles?.some((role) => req.user.roles.includes(role))) {
                const employeeId = req.user.employee_id?._id || req.user.employee_id;
                if (!employeeId) throw new AppError('Employee profile required', 403);
                query[messages.selfFilter] = employeeId.toString();
            }
            if (scoped) query.employee_id = await scope.filterFor(req.user, query.employee_id);
            const data = await service.list(query);
            res.json({
                success: true,
                data,
            });
        }),

        bulkCreate: asyncHandler(async (req, res) => {
            await check(req, true);
            if (!service.bulkCreate) {
                throw new AppError('Bulk create not implemented for this resource', 400);
            }
            const data = await service.bulkCreate(req.body);
            await auditService.logAction({
                userId: req.user._id,
                action: messages.auditBulkCreate || `${messages.resourceType?.toUpperCase() || 'RESOURCE'}_BULK_CREATE`,
                target: { type: messages.resourceType || 'Resource' },
                metadata: { count: Array.isArray(data) ? data.length : 0 },
                req,
            });
            res.status(201).json({
                success: true,
                message: messages.bulkCreated || 'Resources created successfully',
                data,
            });
        }),
    };
}

module.exports = createCrudController;
