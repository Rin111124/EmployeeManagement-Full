const mongoose = require('mongoose');

const { Schema } = mongoose;

const holidaySchema = new Schema(
    {
        date: {
            type: Date,
            required: true,
        },
        name: {
            type: String,
            required: true,
            trim: true,
        },
        type: {
            type: String,
            enum: ['National', 'Company', 'Regional'],
            default: 'National',
            trim: true,
        },
        is_recurring: {
            type: Boolean,
            default: false,
        },
        description: {
            type: String,
            trim: true,
            default: '',
        },
        created_by: {
            type: Schema.Types.ObjectId,
            ref: 'User',
            default: null,
        },
    },
    {
        timestamps: true,
        collection: 'holidays',
    }
);

holidaySchema.index({ date: 1 }, { unique: true });

module.exports = mongoose.models.Holiday || mongoose.model('Holiday', holidaySchema);
