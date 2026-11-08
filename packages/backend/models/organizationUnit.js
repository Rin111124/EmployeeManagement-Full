const mongoose = require('mongoose');

const organizationUnitSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },
        code: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            uppercase: true,
        },
        type: {
            type: String,
            enum: ['department', 'team', 'line', 'shift'],
            default: 'team',
        },
        parent_id: {
            type: mongoose.Schema.Types.ObjectId,
            ref: 'OrganizationUnit',
            default: null,
        },
        manager_employee_ids: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Employee',
            },
        ],
        member_employee_ids: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: 'Employee',
            },
        ],
        status: {
            type: String,
            enum: ['active', 'inactive'],
            default: 'active',
        },
        description: {
            type: String,
            trim: true,
        },
    },
    {
        timestamps: true,
    }
);

organizationUnitSchema.index({ type: 1, status: 1 });
organizationUnitSchema.index({ parent_id: 1 });

module.exports = mongoose.model('OrganizationUnit', organizationUnitSchema);

