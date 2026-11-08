const bcrypt = require('bcryptjs');
const connectDB = require('../config/db');
const {
    Employee,
    User,
    OrganizationUnit,
    Conversation,
    Message,
} = require('../models');

async function seedChatDemo() {
    if (['production', 'staging'].includes(process.env.NODE_ENV)) {
        throw new Error('Seed scripts with mock data or default credentials are strictly prohibited in production or staging environments.');
    }
    await connectDB();
    console.log('[SeedChatDemo] Connected to MongoDB.');

    const demoPasswordHash = await bcrypt.hash('password123', 10);

    const demoEmployeeData = [
        {
            employee_code: 'EMP001',
            full_name: 'Nguyễn Minh An',
            date_of_birth: new Date('1992-04-12'),
            gender: 'Male',
            contact: {
                phone: '0901000001',
                email: 'an.nguyen@industrialhr.local',
                current_address: 'Cầu Giấy, Hà Nội',
            },
            position: 'Tổ Trưởng Sản Xuất',
            department: 'Production',
            status: 'Active',
            hire_date: new Date('2021-03-15'),
            username: 'an.nguyen',
            roles: ['Employee'],
        },
        {
            employee_code: 'EMP002',
            full_name: 'Trần Thu Hà',
            date_of_birth: new Date('1995-09-20'),
            gender: 'Female',
            contact: {
                phone: '0901000002',
                email: 'ha.tran@industrialhr.local',
                current_address: 'Bắc Từ Liêm, Hà Nội',
            },
            position: 'Kỹ Sư Quản Lý Chất Lượng (QA)',
            department: 'Quality Assurance',
            status: 'Active',
            hire_date: new Date('2022-06-01'),
            username: 'ha.tran',
            roles: ['Employee'],
        },
        {
            employee_code: 'EMP003',
            full_name: 'Lê Quang Huy',
            date_of_birth: new Date('1990-11-05'),
            gender: 'Male',
            contact: {
                phone: '0901000003',
                email: 'huy.le@industrialhr.local',
                current_address: 'Thủ Đức, TP. Hồ Chí Minh',
            },
            position: 'Kỹ Thuật Viên Cơ Điện & Bảo Trì',
            department: 'Maintenance',
            status: 'Active',
            hire_date: new Date('2020-02-10'),
            username: 'huy.le',
            roles: ['Employee'],
        },
        {
            employee_code: 'EMP004',
            full_name: 'Phạm Gia Linh',
            date_of_birth: new Date('1997-01-18'),
            gender: 'Female',
            contact: {
                phone: '0901000004',
                email: 'linh.pham@industrialhr.local',
                current_address: 'Quận 7, TP. Hồ Chí Minh',
            },
            position: 'Công Nhân Chuyền May A',
            department: 'Assembly',
            status: 'Active',
            hire_date: new Date('2023-01-09'),
            username: 'linh.pham',
            roles: ['Employee'],
        },
        {
            employee_code: 'EMP005',
            full_name: 'Đoàn Minh Khoa',
            date_of_birth: new Date('1988-08-30'),
            gender: 'Male',
            contact: {
                phone: '0901000005',
                email: 'khoa.doan@industrialhr.local',
                current_address: 'Tân Phú, TP. Hồ Chí Minh',
            },
            position: 'Chuyên Viên Nhân Sự (HR)',
            department: 'Human Resources',
            status: 'Active',
            hire_date: new Date('2019-07-22'),
            username: 'hr.khoa',
            roles: ['HR', 'Employee'],
        },
        {
            employee_code: 'EMP006',
            full_name: 'Bùi Thị Ngọc',
            date_of_birth: new Date('1999-12-02'),
            gender: 'Female',
            contact: {
                phone: '0901000006',
                email: 'ngoc.bui@industrialhr.local',
                current_address: 'Thủ Đức, TP. Hồ Chí Minh',
            },
            position: 'Kỹ Thuật Viên IT & Hỗ Trợ',
            department: 'IT Support',
            status: 'Active',
            hire_date: new Date('2024-05-14'),
            username: 'ngoc.bui',
            roles: ['Employee'],
        },
    ];

    const employeesByUsername = new Map();

    for (const item of demoEmployeeData) {
        let emp = await Employee.findOne({ employee_code: item.employee_code });
        if (!emp) {
            emp = await Employee.create(item);
            console.log(`[SeedChatDemo] Created employee ${item.full_name} (${item.employee_code})`);
        } else {
            emp.full_name = item.full_name;
            emp.position = item.position;
            emp.department = item.department;
            emp.contact = item.contact;
            await emp.save();
        }
        employeesByUsername.set(item.username, emp);

        let user = await User.findOne({ username: item.username });
        if (!user) {
            user = await User.create({
                username: item.username,
                password_hash: demoPasswordHash,
                employee_id: emp._id,
                roles: item.roles,
                is_active: true,
            });
            console.log(`[SeedChatDemo] Created user account ${item.username}`);
        } else {
            user.employee_id = emp._id;
            user.password_hash = demoPasswordHash;
            user.roles = item.roles;
            user.is_active = true;
            await user.save();
        }
    }

    const an = employeesByUsername.get('an.nguyen');
    const ha = employeesByUsername.get('ha.tran');
    const huy = employeesByUsername.get('huy.le');
    const linh = employeesByUsername.get('linh.pham');
    const khoa = employeesByUsername.get('hr.khoa');
    const ngoc = employeesByUsername.get('ngoc.bui');

    // 2. Organization Units
    let ouChuyenA = await OrganizationUnit.findOne({ code: 'LINE_CHUYEN_A' });
    if (!ouChuyenA) {
        ouChuyenA = await OrganizationUnit.create({
            name: 'Chuyền May A - Xưởng 1',
            code: 'LINE_CHUYEN_A',
            type: 'line',
            manager_employee_ids: [an._id],
            member_employee_ids: [an._id, ha._id, linh._id],
            status: 'active',
            description: 'Chuyền phụ trách may ráp áo sơ mi và áo khoác',
        });
    }

    let ouBaoTri = await OrganizationUnit.findOne({ code: 'TEAM_BAO_TRI' });
    if (!ouBaoTri) {
        ouBaoTri = await OrganizationUnit.create({
            name: 'Tổ Cơ Điện & Bảo Trì Thiết Bị',
            code: 'TEAM_BAO_TRI',
            type: 'team',
            manager_employee_ids: [huy._id],
            member_employee_ids: [huy._id, ngoc._id, an._id],
            status: 'active',
            description: 'Bảo trì máy móc nhà xưởng và mạng nội bộ',
        });
    }

    // Clear old conversations to refresh clean test messages
    await Conversation.deleteMany({});
    await Message.deleteMany({});
    console.log('[SeedChatDemo] Reset previous conversations for clean state.');

    // Helper to create conversation with messages
    async function createSeedConversation({ type, title, created_by, org_unit_id, members, messages }) {
        const conv = await Conversation.create({
            type,
            title,
            created_by,
            org_unit_id: org_unit_id || null,
            members: members.map((m) => ({
                employee_id: m.employee_id,
                role: m.role || 'member',
                joined_at: new Date(Date.now() - 3600000 * 24),
                last_read_at: new Date(),
            })),
            last_activity_at: new Date(),
        });

        let lastMsgDoc = null;
        for (let i = 0; i < messages.length; i++) {
            const m = messages[i];
            const msgTime = new Date(Date.now() - (messages.length - i) * 600000);
            const msgDoc = await Message.create({
                conversation_id: conv._id,
                sender_id: m.sender._id,
                content: m.content,
                message_type: m.message_type || 'text',
                createdAt: msgTime,
                updatedAt: msgTime,
                read_by: members.map((mem) => ({ employee_id: mem.employee_id, read_at: msgTime })),
            });
            lastMsgDoc = {
                content: m.content,
                sender_id: m.sender._id,
                sender_name: m.sender.full_name,
                message_type: m.message_type || 'text',
                createdAt: msgTime,
            };
        }

        if (lastMsgDoc) {
            conv.last_message = lastMsgDoc;
            conv.last_activity_at = lastMsgDoc.createdAt;
            await conv.save();
        }

        return conv;
    }

    // Group 1: Chuyền May A - Ca Sáng
    await createSeedConversation({
        type: 'group',
        title: 'Chuyền May A - Ca Sáng',
        created_by: an._id,
        org_unit_id: ouChuyenA._id,
        members: [
            { employee_id: an._id, role: 'admin' },
            { employee_id: ha._id, role: 'member' },
            { employee_id: linh._id, role: 'member' },
        ],
        messages: [
            { sender: an, content: 'Chào cả chuyền, hôm nay chuyền May A chạy lô hàng mới nhé!' },
            { sender: linh, content: 'Dạ anh An, tụi em đã chuẩn bị xong cuộn chỉ và nguyên phụ liệu rồi ạ.' },
            { sender: ha, content: 'Bên QA đã kiểm tra mẫu rập và thông số kích thước, đạt chuẩn 100% rồi nha mọi người.' },
            { sender: an, content: 'Tốt lắm, 10h sáng mình sẽ ghé kiểm tra tiến độ chuyền một lượt.' },
        ],
    });

    // Group 2: Kỹ Thuật & Bảo Trì Máy Xưởng
    await createSeedConversation({
        type: 'group',
        title: 'Kỹ Thuật & Bảo Trì Thiết Bị',
        created_by: huy._id,
        org_unit_id: ouBaoTri._id,
        members: [
            { employee_id: huy._id, role: 'admin' },
            { employee_id: an._id, role: 'member' },
            { employee_id: ngoc._id, role: 'member' },
        ],
        messages: [
            { sender: an, content: 'Anh Huy ơi, máy may số 04 ở chuyền A bị đứt chỉ liên tục, anh ghé xem giúp tụi em nhé.' },
            { sender: huy, content: 'Ok An, 15 phút nữa mình qua kiểm tra ổ chao và chỉnh lại sức căng chỉ.' },
            { sender: ngoc, content: 'Hệ thống giám sát thiết bị vừa ghi nhận nhật ký bảo dưỡng thành công nhé cả nhà.' },
        ],
    });

    // Direct 1: an.nguyen <-> ha.tran
    await createSeedConversation({
        type: 'direct',
        title: '',
        created_by: an._id,
        members: [
            { employee_id: an._id, role: 'admin' },
            { employee_id: ha._id, role: 'member' },
        ],
        messages: [
            { sender: ha, content: 'An ơi, lô hàng xuất khẩu đi Nhật sáng mai đã hoàn tất đóng thùng chưa?' },
            { sender: an, content: 'Đã đóng thùng xong hết rồi Hà ơi, đang chờ tem niêm phong QA của bên bạn đấy.' },
            { sender: ha, content: 'Tuyệt vời quá! Mình sẽ mang tem qua niêm phong ngay bây giờ nhé.' },
        ],
    });

    // Direct 2: an.nguyen <-> hr.khoa
    await createSeedConversation({
        type: 'direct',
        title: '',
        created_by: an._id,
        members: [
            { employee_id: an._id, role: 'admin' },
            { employee_id: khoa._id, role: 'member' },
        ],
        messages: [
            { sender: an, content: 'Chào anh Khoa, em đã gửi đơn xin nghỉ phép ngày thứ 6 tuần sau trên app rồi ạ.' },
            { sender: khoa, content: 'Chào An, anh đã nhận được đơn xin phép trên cổng quản lý rồi. Lát anh sẽ duyệt nhé!' },
        ],
    });

    // Direct 3: ha.tran <-> linh.pham
    await createSeedConversation({
        type: 'direct',
        title: '',
        created_by: linh._id,
        members: [
            { employee_id: linh._id, role: 'admin' },
            { employee_id: ha._id, role: 'member' },
        ],
        messages: [
            { sender: linh, content: 'Chị Hà ơi, trưa nay ăn cơm chung ở căn-tin nhà máy không chị?' },
            { sender: ha, content: 'Có nhé Linh, 12h đợi chị ở sảnh tầng 1 mình cùng đi nhé!' },
        ],
    });

    console.log('\n========================================================================');
    console.log('       KHỞI TẠO DỮ LIỆU DEMO CHAT & TÀI KHOẢN NHÂN VIÊN THÀNH CÔNG       ');
    console.log('========================================================================');
    console.log(' Danh sách tài khoản thử nghiệm (Mật khẩu chung: password123):');
    console.log(' ----------------------------------------------------------------------');
    console.log(' 1. an.nguyen   | Nguyễn Minh An   | Tổ Trưởng May A      | Production');
    console.log(' 2. ha.tran     | Trần Thu Hà      | Kỹ Sư QA             | QA Dept');
    console.log(' 3. huy.le      | Lê Quang Huy     | Kỹ Thuật Viên Bảo Trì| Maintenance');
    console.log(' 4. linh.pham   | Phạm Gia Linh    | Công Nhân Chuyền May | Assembly');
    console.log(' 5. hr.khoa     | Đoàn Minh Khoa   | Chuyên Viên Nhân Sự  | HR Dept');
    console.log(' 6. ngoc.bui    | Bùi Thị Ngọc     | Kỹ Thuật Viên IT     | IT Support');
    console.log('========================================================================\n');
}

if (require.main === module) {
    seedChatDemo()
        .then(() => process.exit(0))
        .catch((err) => {
            console.error('[SeedChatDemo] Error:', err);
            process.exit(1);
        });
}

module.exports = seedChatDemo;

