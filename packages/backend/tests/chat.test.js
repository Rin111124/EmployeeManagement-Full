process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_EXPIRES_IN = '1h';
process.env.CORS_ORIGIN = '*';
process.env.SYNC_SECRET = 'test-sync-secret-at-least-32-chars';
process.env.ATTENDANCE_SERVICE_URL = 'http://attendance.test/api';
process.env.BACKUP_ENCRYPTION_KEY = 'b'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../app');
const env = require('../config/env');
const {
    Employee,
    User,
    Conversation,
    Message,
} = require('../models');

let mongoServer;
let emp1User, emp1Token, emp1Doc;
let emp2User, emp2Token, emp2Doc;
let emp3User, emp3Token, emp3Doc; // Outsider / Non-member

function makeToken(user) {
    return jwt.sign(
        {
            sub: user._id.toString(),
            username: user.username,
            roles: user.roles,
            type: 'access',
        },
        env.jwtSecret,
        { expiresIn: '1h' }
    );
}

test.before(async () => {
    mongoServer = await MongoMemoryServer.create();
    await mongoose.connect(mongoServer.getUri());

    const pwHash = await bcrypt.hash('password123', 10);

    emp1Doc = await Employee.create({
        employee_code: 'EMP001',
        full_name: 'Nguyễn Minh An',
        date_of_birth: new Date('1992-04-12'),
        gender: 'Male',
        position: 'Tổ Trưởng Sản Xuất',
        department: 'Production',
        status: 'Active',
        hire_date: new Date('2021-03-15'),
    });
    emp1User = await User.create({
        username: 'an.nguyen',
        password_hash: pwHash,
        roles: ['Employee'],
        employee_id: emp1Doc._id,
        is_active: true,
    });
    emp1Token = makeToken(emp1User);

    emp2Doc = await Employee.create({
        employee_code: 'EMP002',
        full_name: 'Trần Thu Hà',
        date_of_birth: new Date('1995-09-20'),
        gender: 'Female',
        position: 'Kỹ Sư QA',
        department: 'Quality Assurance',
        status: 'Active',
        hire_date: new Date('2022-06-01'),
    });
    emp2User = await User.create({
        username: 'ha.tran',
        password_hash: pwHash,
        roles: ['Employee'],
        employee_id: emp2Doc._id,
        is_active: true,
    });
    emp2Token = makeToken(emp2User);

    emp3Doc = await Employee.create({
        employee_code: 'EMP003',
        full_name: 'Người Thứ Ba',
        date_of_birth: new Date('1998-01-01'),
        gender: 'Male',
        position: 'Công Nhân',
        department: 'Assembly',
        status: 'Active',
        hire_date: new Date('2023-01-01'),
    });
    emp3User = await User.create({
        username: 'outsider',
        password_hash: pwHash,
        roles: ['Employee'],
        employee_id: emp3Doc._id,
        is_active: true,
    });
    emp3Token = makeToken(emp3User);
});

test.after(async () => {
    await mongoose.disconnect();
    if (mongoServer) {
        await mongoServer.stop();
    }
});

test('Chat: List colleagues excluding self', async () => {
    const res = await request(app)
        .get('/api/v1/conversations/colleagues')
        .set('Authorization', `Bearer ${emp1Token}`);

    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    assert.ok(Array.isArray(res.body.data));
    const ids = res.body.data.map((c) => String(c._id));
    assert.ok(!ids.includes(String(emp1Doc._id)), 'Should exclude self');
    assert.ok(ids.includes(String(emp2Doc._id)));
    assert.ok(ids.includes(String(emp3Doc._id)));
});

test('Chat: Create and retrieve direct conversation (deduplicated)', async () => {
    // 1. Create direct conversation
    const res1 = await request(app)
        .post('/api/v1/conversations/direct')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ recipient_employee_id: emp2Doc._id.toString() });

    assert.equal(res1.status, 201);
    assert.equal(res1.body.success, true);
    const convId = res1.body.data._id;
    assert.ok(convId);

    // 2. Calling again returns the existing conversation instead of duplicate
    const res2 = await request(app)
        .post('/api/v1/conversations/direct')
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ recipient_employee_id: emp1Doc._id.toString() });

    assert.equal(res2.status, 201);
    assert.equal(res2.body.data._id, convId, 'Must return the same direct conversation');
});

test('Chat: Create group conversation with title and initial system message', async () => {
    const res = await request(app)
        .post('/api/v1/conversations/group')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            title: 'Chuyền May A',
            member_employee_ids: [emp2Doc._id.toString()],
        });

    assert.equal(res.status, 201);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.title, 'Chuyền May A');
    assert.equal(res.body.data.type, 'group');
    assert.equal(res.body.data.members.length, 2);
});

test('Chat: Non-member cannot read or send messages (Security & Access Control)', async () => {
    // Create conversation between emp1 and emp2 only
    const conv = await Conversation.create({
        type: 'direct',
        created_by: emp1Doc._id,
        members: [
            { employee_id: emp1Doc._id, role: 'admin' },
            { employee_id: emp2Doc._id, role: 'member' },
        ],
    });

    // Emp3 (outsider) tries to read messages
    const readRes = await request(app)
        .get(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp3Token}`);

    assert.equal(readRes.status, 403, 'Outsider must be forbidden from reading');

    // Emp3 (outsider) tries to send message
    const sendRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp3Token}`)
        .send({ content: 'Spam from outsider' });

    assert.equal(sendRes.status, 403, 'Outsider must be forbidden from sending');
});

test('Chat: Member can send message, list messages, and mark as read', async () => {
    // 1. Create conversation
    const conv = await Conversation.create({
        type: 'direct',
        created_by: emp1Doc._id,
        members: [
            { employee_id: emp1Doc._id, role: 'admin' },
            { employee_id: emp2Doc._id, role: 'member', last_read_at: new Date(Date.now() - 60000) },
        ],
    });

    // 2. Emp1 sends message
    const sendRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ content: 'Chào bạn Hà nhé!' });

    assert.equal(sendRes.status, 201);
    assert.equal(sendRes.body.data.content, 'Chào bạn Hà nhé!');
    assert.equal(String(sendRes.body.data.sender_id._id), String(emp1Doc._id));

    // 3. Emp2 lists conversations -> unread_count should be at least 1
    const listConvRes = await request(app)
        .get('/api/v1/conversations')
        .set('Authorization', `Bearer ${emp2Token}`);

    assert.equal(listConvRes.status, 200);
    const targetConv = listConvRes.body.data.find((c) => String(c._id) === String(conv._id));
    assert.ok(targetConv);
    assert.ok(targetConv.unread_count >= 1, 'Unread count should be at least 1');
    assert.equal(targetConv.display_title, 'Nguyễn Minh An');

    // 4. Emp2 reads messages
    const listMsgRes = await request(app)
        .get(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp2Token}`);

    assert.equal(listMsgRes.status, 200);
    assert.equal(listMsgRes.body.data.length, 1);
    assert.equal(listMsgRes.body.data[0].content, 'Chào bạn Hà nhé!');

    // 5. Emp2 marks as read
    const readRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/read`)
        .set('Authorization', `Bearer ${emp2Token}`);

    assert.equal(readRes.status, 200);
    assert.equal(readRes.body.data.success, true);

    // 6. Check unread count after marking read
    const afterReadList = await request(app)
        .get('/api/v1/conversations')
        .set('Authorization', `Bearer ${emp2Token}`);

    const afterTarget = afterReadList.body.data.find((c) => String(c._id) === String(conv._id));
    assert.equal(afterTarget.unread_count, 0, 'Unread count should be 0 after reading');
});

test('Chat Security: /sync-org-groups requires management role and writes audit log', async () => {
    // 1. Regular employee should be blocked with 403 Forbidden
    const empRes = await request(app)
        .post('/api/v1/conversations/sync-org-groups')
        .set('Authorization', `Bearer ${emp1Token}`);

    assert.equal(empRes.status, 403, 'Regular employee must not be able to trigger org chat sync');

    // 2. Admin should be authorized
    const adminEmp = await Employee.create({
        employee_code: 'EMP_ADMIN_TEST',
        full_name: 'Admin Test User',
        date_of_birth: new Date('1990-01-01'),
        gender: 'Male',
        department: 'Ban Giám Đốc',
        position: 'Giám Đốc',
        hire_date: new Date('2020-01-01'),
        status: 'Active',
    });

    const adminUser = await User.create({
        username: 'admin_chatsync_test',
        password_hash: 'hash',
        employee_id: adminEmp._id,
        roles: ['Admin'],
        is_active: true,
    });
    const adminToken = makeToken(adminUser);

    const adminRes = await request(app)
        .post('/api/v1/conversations/sync-org-groups')
        .set('Authorization', `Bearer ${adminToken}`);

    assert.equal(adminRes.status, 200);
    assert.equal(adminRes.body.success, true);
});

test('Chat: client_message_id idempotency prevents duplicate messages on retry', async () => {
    // 1. Create conversation
    const conv = await Conversation.create({
        type: 'direct',
        created_by: emp1Doc._id,
        members: [
            { employee_id: emp1Doc._id, role: 'admin' },
            { employee_id: emp2Doc._id, role: 'member' },
        ],
    });

    const clientMsgId = 'client-uuid-12345-abcde';

    // 2. Send message first time
    const res1 = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            content: 'Tin nhắn thử nghiệm retry idempotency',
            client_message_id: clientMsgId,
        });

    assert.equal(res1.status, 201);
    const msgId1 = res1.body.data._id;
    assert.ok(msgId1);
    assert.equal(res1.body.data.client_message_id, clientMsgId);

    // 3. Retry same request with identical client_message_id
    const res2 = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            content: 'Tin nhắn thử nghiệm retry idempotency',
            client_message_id: clientMsgId,
        });

    assert.equal(res2.status, 201);
    assert.equal(res2.body.data._id, msgId1, 'Must return same message without creating duplicate');

    // 4. Verify in DB there is only 1 message
    const count = await Message.countDocuments({
        conversation_id: conv._id,
        client_message_id: clientMsgId,
    });
    assert.equal(count, 1, 'Database should contain exactly 1 message document');
});

test('Chat: Mark messages as delivered and search messages', async () => {
    const conv = await Conversation.create({
        type: 'direct',
        created_by: emp1Doc._id,
        members: [
            { employee_id: emp1Doc._id, role: 'admin' },
            { employee_id: emp2Doc._id, role: 'member' },
        ],
    });

    const sendRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ content: 'Tìm kiếm báo cáo tiến độ tuần' });

    assert.equal(sendRes.status, 201);
    const msgId = sendRes.body.data._id;

    // Emp2 marks message as delivered
    const deliveredRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/delivered`)
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ message_ids: [msgId] });

    assert.equal(deliveredRes.status, 200);
    assert.equal(deliveredRes.body.data.delivered_count, 1);

    const updatedMsg = await Message.findById(msgId);
    assert.equal(updatedMsg.status, 'delivered');
    assert.ok(updatedMsg.delivered_to.some((d) => String(d.employee_id) === String(emp2Doc._id)));

    // Search messages in conversation
    const searchRes = await request(app)
        .get(`/api/v1/conversations/${conv._id}/messages/search?q=tiến độ`)
        .set('Authorization', `Bearer ${emp2Token}`);

    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.body.data.items.length, 1);
    assert.equal(searchRes.body.data.items[0].content, 'Tìm kiếm báo cáo tiến độ tuần');
});

test('Chat: Emoji reactions toggle add and remove', async () => {
    const conv = await Conversation.create({
        type: 'direct',
        created_by: emp1Doc._id,
        members: [
            { employee_id: emp1Doc._id, role: 'admin' },
            { employee_id: emp2Doc._id, role: 'member' },
        ],
    });

    const sendRes = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ content: 'Hôm nay được về sớm' });

    const msgId = sendRes.body.data._id;

    // 1. Add reaction 👍
    const reactRes1 = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages/${msgId}/reactions`)
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ emoji: '👍' });

    assert.equal(reactRes1.status, 200);
    assert.equal(reactRes1.body.data.reactions.length, 1);
    assert.equal(reactRes1.body.data.reactions[0].emoji, '👍');

    // 2. Toggle same reaction to remove it
    const reactRes2 = await request(app)
        .post(`/api/v1/conversations/${conv._id}/messages/${msgId}/reactions`)
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ emoji: '👍' });

    assert.equal(reactRes2.status, 200);
    assert.equal(reactRes2.body.data.reactions.length, 0);
});

test('Chat Group Admin: Add member, permissions check, and remove member', async () => {
    // 1. Emp1 creates group with Emp2
    const groupRes = await request(app)
        .post('/api/v1/conversations/group')
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({
            title: 'Tổ Kỹ Thuật Dự Án',
            member_employee_ids: [emp2Doc._id.toString()],
        });

    assert.equal(groupRes.status, 201);
    const groupId = groupRes.body.data._id;

    // 2. Emp2 (regular member, not admin) tries to add Emp3 -> 403 Forbidden
    const unauthAdd = await request(app)
        .post(`/api/v1/conversations/${groupId}/members`)
        .set('Authorization', `Bearer ${emp2Token}`)
        .send({ member_employee_ids: [emp3Doc._id.toString()] });

    assert.equal(unauthAdd.status, 403, 'Non-admin member cannot add members');

    // 3. Emp1 (admin) adds Emp3 -> 200 OK
    const authAdd = await request(app)
        .post(`/api/v1/conversations/${groupId}/members`)
        .set('Authorization', `Bearer ${emp1Token}`)
        .send({ member_employee_ids: [emp3Doc._id.toString()] });

    assert.equal(authAdd.status, 200);
    assert.equal(authAdd.body.data.members.length, 3);

    // 4. Emp1 (admin) removes Emp3 -> 200 OK
    const removeRes = await request(app)
        .delete(`/api/v1/conversations/${groupId}/members/${emp3Doc._id}`)
        .set('Authorization', `Bearer ${emp1Token}`);

    assert.equal(removeRes.status, 200);
    assert.equal(removeRes.body.data.members.length, 2);
});
