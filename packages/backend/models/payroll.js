const mongoose = require('mongoose');

const { Schema } = mongoose;

const payrollSchema = new Schema(
    {
        employee_id: {
            type: Schema.Types.ObjectId,
            ref: 'Employee',
            required: true,
            index: true,
        },
        month: {
            type: Number,
            required: true,
            min: 1,
            max: 12,
        },
        year: {
            type: Number,
            required: true,
            min: 1900,
        },
        total_work_hours: {
            type: Number,
            default: 0,
            min: 0,
        },
        total_overtime_hours: {
            type: Number,
            default: 0,
            min: 0,
        },
        basic_salary: {
            type: Number,
            required: true,
            min: 0,
        },
        overtime_salary: {
            type: Number,
            default: 0,
            min: 0,
        },
        night_allowance: {
            type: Number,
            default: 0,
            min: 0,
        },
        allowance: {
            type: Number,
            default: 0,
            min: 0,
        },
        gross_salary: {
            type: Number,
            default: 0,
            min: 0,
        },
        insurance_deduction: {
            type: Number,
            default: 0,
            min: 0,
        },
        tax_deduction: {
            type: Number,
            default: 0,
            min: 0,
        },
        deduction: {
            type: Number,
            default: 0,
            min: 0,
        },
        net_salary: {
            type: Number,
            required: true,
            min: 0,
        },
        status: {
            type: String,
            enum: ['Draft', 'Finalized'],
            default: 'Draft',
            trim: true,
        },
        generated_at: {
            type: Date,
            default: null,
        },
        generated_by: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
        applied_adjustments: { type: [Schema.Types.Mixed], default: undefined },
        calculation_details: {
            type: Schema.Types.Mixed,
            default: {},
        },
    },
    {
        timestamps: true,
        collection: 'payroll',
    }
);

// Protect historical payroll records created before masking was enforced.
payrollSchema.post(/^find/, function redactLegacyPayout(result) {
    for (const row of Array.isArray(result) ? result : [result]) {
        if (row?.calculation_details?.bank_payout) delete row.calculation_details.bank_payout.account_number_decrypted;
    }
});

payrollSchema.index({ employee_id: 1, month: 1, year: 1 }, { unique: true });

module.exports = mongoose.models.Payroll || mongoose.model('Payroll', payrollSchema);
