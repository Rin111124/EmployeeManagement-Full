const bcrypt = require('bcryptjs');
const connectDB = require('../config/db');
const { Employee, Department, EmployeePosition, Shift, ShiftAssignment, Attendance, Overtime, Contract, Payroll, LeaveRequest, User, Training } = require('../models');
const { REQUEST_STATUS } = require('../constants/workflow');
const { ROLES } = require('../constants/roles');
const { getEncryptionKey } = require('../utils/cryptoVault');
const buildDemoSeedData = require('./seedDemo.data');

function toDate(value) {
    return value ? new Date(value) : null;
}

// Resolve all links against the new documents, never against the old database.
function idLookup(docs, field) {
    const ids = new Map();
    for (const doc of docs) {
        const key = doc[field];
        if (!key || ids.has(key)) throw new Error(`Missing or duplicate ${field}: ${key}`);
        ids.set(key, doc._id);
    }
    return key => {
        if (!ids.has(key)) throw new Error(`Unknown ${field}: ${key}`);
        return ids.get(key);
    };
}

async function validateBatch(Model, docs) {
    if (!docs.length) throw new Error(`Empty demo collection: ${Model.modelName}`);
    // Mongoose validation alone does not check single or compound unique indexes.
    const keys = [['_id'], ...Model.schema.indexes()
        .filter(([, options]) => options.unique)
        .map(([fields]) => Object.keys(fields))];
    const seen = keys.map(() => new Set());
    for (const [index, doc] of docs.entries()) {
        try {
            await doc.validate();
        } catch (error) {
            throw new Error(`${Model.modelName}[${index}]: ${error.message}`, { cause: error });
        }
        keys.forEach((fields, i) => {
            const key = JSON.stringify(fields.map(field => doc.get(field)));
            if (seen[i].has(key)) throw new Error(`Duplicate ${Model.modelName}[${index}] on ${fields.join(', ')}`);
            seen[i].add(key);
        });
    }
}

async function prepareDemo(data, adminPassword) {
    const batches = new Map();
    function batch(Model, rows) {
        const docs = rows.map(row => new Model(row));
        batches.set(Model, docs);
        return docs;
    }

    const departments = batch(Department, data.departments);
    const departmentId = idLookup(departments, 'department_name');
    data.departments.forEach(({ parent_name }, i) => {
        if (parent_name) departments[i].parent_id = departmentId(parent_name);
    });
    const shiftId = idLookup(batch(Shift, data.shifts), 'shift_name');

    const adminEmployee = {
        employee_code: 'ADMIN001',
        full_name: 'System Administrator',
        date_of_birth: new Date('1990-01-01'),
        gender: 'Other',
        position: 'System Administrator',
        department: 'System',
        hire_date: new Date('2024-01-01'),
        status: 'Active',
        contact: {
            email: 'admin@industrialhr.local',
        },
    };
    if (!data.employees.length) throw new Error('Missing demo employees');
    for (const employee of data.employees) departmentId(employee.department);
    const employees = batch(Employee, [adminEmployee, ...data.employees.map(employee => ({
        ...employee,
        date_of_birth: toDate(employee.date_of_birth),
        hire_date: toDate(employee.hire_date),
    }))]);
    const employeeId = idLookup(employees, 'employee_code');

    const adminIndex = data.users.findIndex(user => user.username === 'admin');
    const admin = data.users[adminIndex];
    if (admin?.employee_code !== 'ADMIN001' || !admin.roles?.includes(ROLES.ADMIN)) {
        throw new Error('Missing or invalid demo admin account');
    }
    const [demoPasswordHash, adminPasswordHash] = await Promise.all([
        bcrypt.hash('password123', 12),
        bcrypt.hash(adminPassword, 12),
    ]);
    const users = batch(User, data.users.map((user, index) => ({
        employee_id: employeeId(user.employee_code),
        username: user.username,
        password_hash: index === adminIndex ? adminPasswordHash : demoPasswordHash,
        roles: user.roles,
        is_active: true,
    })));
    const adminUser = users[adminIndex];
    if (users.some(user => user !== adminUser && (user.roles?.includes(ROLES.ADMIN) ||
        user.employee_id.equals(adminUser.employee_id)))) {
        throw new Error('Unexpected additional demo admin account');
    }

    batch(EmployeePosition,
        data.employeePositions.map((position) => ({
            employee_id: employeeId(position.employee_code),
            department_id: departmentId(position.department_name),
            position_name: position.position_name,
            start_date: toDate(position.start_date),
            end_date: toDate(position.end_date),
            is_current: position.is_current,
        }))
    );

    batch(Contract,
        data.contracts.map((contract) => ({
            employee_id: employeeId(contract.employee_code),
            type: contract.type,
            start_date: toDate(contract.start_date),
            end_date: toDate(contract.end_date),
            base_salary: contract.base_salary,
            allowances: contract.allowances,
            status: contract.status,
        }))
    );

    batch(ShiftAssignment,
        data.shiftAssignments.map((assignment) => ({
            employee_id: employeeId(assignment.employee_code),
            shift_id: shiftId(assignment.shift_name),
            work_date: assignment.work_date,
        }))
    );

    batch(Attendance,
        data.attendance.map((record) => ({
            employee_id: employeeId(record.employee_code),
            shift_id: shiftId(record.shift_name),
            work_date: record.work_date,
            check_in: record.check_in,
            check_out: record.check_out,
            worked_hours: record.worked_hours,
            late_minutes: record.late_minutes,
            status: record.status,
            method: record.method,
            device_id: null,
            check_in_face_image: record.check_in_face_image,
            check_out_face_image: record.check_out_face_image,
        }))
    );

    batch(Overtime,
        data.overtime.map((record) => ({
            employee_id: employeeId(record.employee_code),
            work_date: record.work_date,
            hours: record.hours,
            type: record.type,
            status: record.status,
            reason: record.reason,
            reviewed_by: record.status === REQUEST_STATUS.APPROVED ? adminUser._id : null,
            reviewed_at: record.status === REQUEST_STATUS.APPROVED ? new Date() : null,
            review_note: record.review_note || null,
        }))
    );

    batch(LeaveRequest,
        data.leaveRequests.map((record) => ({
            employee_id: employeeId(record.employee_code),
            type: record.type,
            start_date: record.start_date,
            end_date: record.end_date,
            total_days: record.total_days,
            status: record.status,
            reason: record.reason,
            reviewed_by: record.status === REQUEST_STATUS.APPROVED ? adminUser._id : null,
            reviewed_at: record.status === REQUEST_STATUS.APPROVED ? new Date() : null,
            review_note: record.review_note || null,
        }))
    );

    batch(Training,
        data.training.map((course) => ({
            course_name: course.course_name,
            sessions: course.sessions.map((session) => ({
                start_date: session.start_date,
                end_date: session.end_date,
                employees: session.employees.map((employee) => ({
                    employee_id: employeeId(employee.employee_code),
                    status: employee.status,
                    score: employee.score,
                })),
            })),
        }))
    );

    batch(Payroll,
        data.payroll.map((record) => ({
            employee_id: employeeId(record.employee_code),
            month: record.month,
            year: record.year,
            total_work_hours: record.total_work_hours,
            total_overtime_hours: record.total_overtime_hours,
            basic_salary: record.basic_salary,
            overtime_salary: record.overtime_salary,
            allowance: record.allowance,
            deduction: record.deduction,
            net_salary: record.net_salary,
            status: record.status,
            generated_at: record.generated_at,
            generated_by: adminUser._id,
            calculation_details: record.calculation_details,
        }))
    );

    for (const [Model, docs] of batches) await validateBatch(Model, docs);
    return batches;
}

async function seedDemo(buildData = buildDemoSeedData) {
    if (process.env.NODE_ENV === 'production' || process.env.NODE_ENV === 'staging') {
        throw new Error('DEMO seed data with hardcoded credentials is strictly prohibited in production or staging environments');
    }
    const adminPassword = process.env.ADMIN_PASSWORD;
    if (!adminPassword?.trim()) {
        throw new Error('ADMIN_PASSWORD is required when seeding demo data');
    }
    // The Employee insert hook encrypts demo bank accounts after validation.
    if (process.env.NODE_ENV !== 'test') getEncryptionKey();
    const data = buildData();
    const batches = await prepareDemo(data, adminPassword);

    await connectDB();
    await Promise.all([...batches.keys()].map(Model => Model.init()));
    const apply = async session => {
        // Keep inserts and deletes sequential for transaction support.
        for (const [Model, docs] of batches) {
            await Model.deleteMany({}, { session });
            await Model.insertMany(docs, { session });
        }
    };
    const connection = Employee.db;
    const hello = await connection.db.admin().command({ hello: 1 });
    if (hello.setName || hello.msg === 'isdbgrid') await connection.transaction(apply);
    else await apply(null);

    console.log('Demo seed completed successfully');
    console.log(`Seeded: ${batches.get(Employee).length} employees (including admin), ${data.shifts.length} shifts, ${data.departments.length} departments, ${data.overtime.length} overtime requests`);
}

if (require.main === module) {
    seedDemo()
        .then(() => process.exit(0))
        .catch((error) => {
            console.error('Failed to seed demo data:', error.message);
            process.exit(1);
        });
}

module.exports = seedDemo;
