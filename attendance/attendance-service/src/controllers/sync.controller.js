const LocalEmployee = require('../models/LocalEmployee');

const { decryptJSON } = require('../utils/cryptoVault');
const { invalidateVectorCache } = require('./attendance.controller');

function normalizeEmbedding(value) {
    return Array.isArray(value) && value.every((item) => typeof item === 'number')
        ? value
        : null;
}

// @desc    Sync employee data from Admin System
// @route   POST /api/sync/employees
// @access  Internal (Admin System only)
exports.syncEmployees = async (req, res) => {
    try {
        const { employees } = req.body;

        if (!Array.isArray(employees)) {
            return res.status(400).json({ success: false, message: 'Invalid data format' });
        }

        const operations = employees.map(emp => {
            const setFields = {
                employee_code: emp.employee_code,
                full_name: emp.full_name,
                department: emp.department && typeof emp.department === 'object' ? emp.department.department_name : emp.department,
                position: emp.position,
                status: emp.status || 'Active',
                shift_ends: Array.isArray(emp.shift_ends) ? emp.shift_ends : [],
                last_sync: Date.now()
            };

            const ciphertext = emp.face_embedding_ciphertext;
            if (setFields.status === 'Active' && ciphertext !== null) {
                const embedding = typeof ciphertext === 'string' && /^v[1-9]\d*:/.test(ciphertext)
                    ? decryptJSON(ciphertext) : null;
                if (!Array.isArray(embedding) || embedding.length !== 512 || !embedding.every(Number.isFinite)) {
                    throw new Error('Invalid encrypted face embedding');
                }
                setFields.face_embedding = ciphertext;
            } else {
                setFields.face_embedding = null;
            }

            return {
                updateOne: {
                    filter: { employee_id: emp.employee_id || emp._id },
                    update: { $set: setFields },
                    upsert: true
                }
            };
        });

        if (operations.length) await LocalEmployee.bulkWrite(operations);
        invalidateVectorCache();

        res.status(200).json({
            success: true,
            message: `Synced ${employees.length} employees`
        });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};

// @desc    Update face embedding for an employee
// @route   PUT /api/sync/face/:id
exports.updateFaceEmbedding = async (req, res) => {
    try {
        const embedding = normalizeEmbedding(req.body.embedding);
        const { id } = req.params;

        if (!embedding || embedding.length === 0) {
            return res.status(400).json({ success: false, message: 'Invalid embedding' });
        }

        const employee = await LocalEmployee.findOneAndUpdate(
            { employee_id: id },
            { face_embedding: embedding },
            { new: true }
        );

        if (!employee) {
            return res.status(404).json({ success: false, message: 'Employee not found' });
        }

        invalidateVectorCache();
        res.status(200).json({ success: true, data: employee });
    } catch (err) {
        res.status(500).json({ success: false, message: err.message });
    }
};
