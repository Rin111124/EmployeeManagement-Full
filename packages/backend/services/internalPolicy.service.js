/**
 * Kho chính sách và tài liệu nội bộ đã được phê duyệt (Approved Internal Policies Knowledge Base)
 * Hỗ trợ tra cứu có dẫn nguồn (Citations) và phân quyền truy cập theo vai trò/phòng ban.
 */

const APPROVED_DOCUMENTS = [
    {
        id: 'DOC-NQLD-2026',
        document_name: 'Nội quy Lao động Công ty',
        document_code: 'NQLD-2026',
        version: '2.4',
        effective_date: '2026-01-01',
        category: 'Nội quy & Tác phong',
        allowed_roles: ['Employee', 'Manager', 'HR', 'Admin'],
        allowed_departments: null, // Tất cả các phòng ban
        sections: [
            {
                section_id: 'SEC-01',
                section_title: 'Điều 1: Thời giờ làm việc và nghỉ ngơi',
                keywords: ['thoi gian lam viec', 'gio lam', 'gio lam viec', 'ca lam', 'gio hanh chinh', 'nghi trua', 'cham cong', 'checkin', 'checkout'],
                content: 'Thời giờ làm việc tiêu chuẩn là 8 giờ/ngày, 40-48 giờ/tuần tùy khối vận hành. Ca hành chính bắt đầu từ 08:00 đến 17:30 (nghỉ trưa 12:00 - 13:30 từ thứ Hai đến thứ Sáu). Khối sản xuất và vận hành trực ca theo phân công (Ca 1: 06:00 - 14:00, Ca 2: 14:00 - 22:00, Ca đêm: 22:00 - 06:00). Toàn bộ nhân sự phải hoàn tất check-in trước giờ bắt đầu ca tối thiểu 5 phút.',
            },
            {
                section_id: 'SEC-02',
                section_title: 'Điều 2: Quy định đi muộn và về sớm',
                keywords: ['di muon', 've som', 'tre gio', 'quen cham cong', 'late', 'giai trinh'],
                content: 'Nhân viên check-in sau giờ bắt đầu ca từ 1 phút trở lên bị tính là đi muộn. Đi muộn quá 15 phút phải gửi đơn Giải trình chấm công kèm lý do hợp lệ trong vòng 24 giờ trên hệ thống. Trong một tháng, nhân viên đi muộn quá 3 lần không có lý do chính đáng sẽ bị xem xét hạ mức đánh giá chuyên cần tháng đó.',
            },
            {
                section_id: 'SEC-03',
                section_title: 'Điều 3: Trang phục và tác phong làm việc',
                keywords: ['trang phuc', 'dong phuc', 'the nhan vien', 'tac phong', 'the'],
                content: 'Nhân viên văn phòng mặc trang phục lịch sự, nhã nhặn từ thứ Hai đến thứ Năm; thứ Sáu được mặc trang phục tự do phù hợp môi trường công sở. Nhân viên khối sản xuất và kỹ thuật bắt buộc mặc đồng phục bảo hộ lao động và đeo thẻ nhân viên trong suốt thời gian làm việc tại khuôn viên công ty.',
            },
            {
                section_id: 'SEC-04',
                section_title: 'Điều 4: An toàn thông tin và bảo mật dữ liệu',
                keywords: ['bao mat', 'an toan thong tin', 'du lieu', 'tai khoan', 'mat khau', 'usb', 'internet'],
                content: 'Tuyệt đối không chia sẻ tài khoản đăng nhập hệ thống HRMS và thiết bị làm việc cho người khác. Không sao chép dữ liệu nội bộ công ty ra thiết bị lưu trữ cá nhân hoặc tải lên các dịch vụ đám mây công cộng chưa được phê duyệt. Tuân thủ chính sách bảo mật nội bộ và Nghị định 13/2023/NĐ-CP về bảo vệ dữ liệu cá nhân.',
            },
        ],
    },
    {
        id: 'DOC-QTNP-2026',
        document_name: 'Quy trình Xin Nghỉ phép và Đăng ký Tăng ca',
        document_code: 'QTNP-2026',
        version: '1.8',
        effective_date: '2026-01-01',
        category: 'Chế độ & Đơn từ',
        allowed_roles: ['Employee', 'Manager', 'HR', 'Admin'],
        allowed_departments: null,
        sections: [
            {
                section_id: 'SEC-05',
                section_title: 'Mục 1: Tiêu chuẩn và thời hạn nộp đơn xin nghỉ phép năm',
                keywords: ['nghi phep', 'phep nam', 'don nghi', 'xin nghi', 'thoi han nop don', 'nghi phep nam', 'nghi bao lau'],
                content: 'Mỗi nhân viên chính thức có 12 ngày phép năm hưởng nguyên lương/năm. Đơn xin nghỉ phép từ 1 đến 2 ngày phải được nộp trước tối thiểu 24 giờ. Đơn xin nghỉ phép từ 3 ngày trở lên phải nộp trước tối thiểu 3 ngày làm việc để Quản lý sắp xếp nhân sự thay thế.',
            },
            {
                section_id: 'SEC-06',
                section_title: 'Mục 2: Chế độ nghỉ ốm đau và thai sản',
                keywords: ['nghi om', 'om dau', 'thai san', 'giay ra vien', 'bhxh', 'nghi duong thai'],
                content: 'Nghỉ ốm đau phải thông báo cho Quản lý trước 08:30 ngày nghỉ và nộp Giấy chứng nhận nghỉ việc hưởng BHXH (mẫu C65-HD) hoặc Giấy ra viện cho phòng Nhân sự trong vòng 48 giờ kể từ khi đi làm lại. Chế độ thai sản tuân thủ Luật Bảo hiểm Xã hội (lao động nữ được nghỉ 6 tháng trước và sau khi sinh con).',
            },
            {
                section_id: 'SEC-07',
                section_title: 'Mục 3: Nguyên tắc đăng ký và tính lương làm thêm giờ (OT)',
                keywords: ['tang ca', 'overtime', 'ot', 'lam them', 'gio ot', 'he so ot', 'luong ot'],
                content: 'Làm thêm giờ phải xuất phát từ nhu cầu công việc thực tế và được Quản lý bộ phận phê duyệt trước 16:00 của ngày làm việc. Hệ số lương làm thêm giờ: Ngày làm việc thường = 150% lương giờ; Ngày nghỉ hàng tuần (thứ Bảy/Chủ Nhật) = 200% lương giờ; Ngày nghỉ Lễ, Tết hưởng nguyên lương = 300% lương giờ (chưa kể lương ngày lễ).',
            },
        ],
    },
    {
        id: 'DOC-QLTS-2026',
        document_name: 'Quy định Quản lý và Cấp phát Thiết bị Công nghệ',
        document_code: 'QLTS-2026',
        version: '2.0',
        effective_date: '2026-02-01',
        category: 'Tài sản & Thiết bị',
        allowed_roles: ['Employee', 'Manager', 'HR', 'Admin'],
        allowed_departments: null,
        sections: [
            {
                section_id: 'SEC-08',
                section_title: 'Điều 1: Tiêu chuẩn cấp phát máy tính cá nhân',
                keywords: ['laptop', 'may tinh', 'thiet bi', 'cap may', 'cap laptop', 'doi may', 'tai san'],
                content: 'Nhân viên ký hợp đồng chính thức thuộc khối kỹ thuật, IT, marketing, kinh doanh và quản lý được cấp phát 01 máy tính xách tay (Laptop) phục vụ công việc. Thời hạn khấu hao và chu kỳ xem xét nâng cấp thiết bị là 36 tháng kể từ ngày bàn giao.',
            },
            {
                section_id: 'SEC-09',
                section_title: 'Điều 2: Bảo dưỡng, sửa chữa và bồi thường hư hỏng',
                keywords: ['bao tri', 'sua chua', 'hong may', 'mat may', 'roi vo', 'boi thuong'],
                content: 'Khi thiết bị gặp sự cố phần cứng hoặc phần mềm, nhân viên gửi yêu cầu hỗ trợ đến bộ phận IT Support qua cổng thông tin. Trường hợp hư hỏng do lỗi kỹ thuật được công ty chi trả 100% chi phí sửa chữa. Trường hợp làm mất hoặc hư hỏng do lỗi bất cẩn cá nhân sẽ xem xét trách nhiệm bồi thường theo tỷ lệ khấu hao còn lại của tài sản.',
            },
        ],
    },
    {
        id: 'DOC-HDQL-2026',
        document_name: 'Sổ tay Hướng dẫn Thẩm quyền Phê duyệt dành cho Cán bộ Quản lý',
        document_code: 'HDQL-2026',
        version: '1.2',
        effective_date: '2026-01-01',
        category: 'Dành riêng cho Quản lý',
        allowed_roles: ['Manager', 'HR', 'Admin'],
        allowed_departments: null,
        sections: [
            {
                section_id: 'SEC-10',
                section_title: 'Điều 1: Thẩm quyền phê duyệt đơn nghỉ phép và tăng ca',
                keywords: ['tham quyen', 'duyet don', 'quan ly duyet', 'han muc duyet', 'phan quyen quan ly'],
                content: 'Quản lý bộ phận có thẩm quyền phê duyệt đơn xin nghỉ phép của nhân viên trực thuộc dưới 5 ngày làm việc và đơn đăng ký tăng ca dưới 20 giờ/tháng. Đơn xin nghỉ phép từ 5 ngày làm việc trở lên hoặc đăng ký tăng ca vượt 20 giờ/tháng phải có thêm ý kiến chấp thuận của Trưởng phòng Nhân sự (HR Manager).',
            },
        ],
    },
];

function normalizeText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/\u0111/g, 'd')
        .replace(/\u0110/g, 'D')
        .toLowerCase();
}

const STOP_WORDS = new Set([
    'va', 'la', 'cua', 'trong', 'cho', 'cac', 'nhung', 'co', 'duoc', 've', 'o', 'tai',
    'theo', 'nhu', 'the', 'nao', 'thi', 'sao', 'bo', 'can', 'so', 'tay', 'ai', 'em',
    'anh', 'chi', 'minh', 'toi', 'nay', 'do', 'ra', 'di', 'den', 'khi', 'voi', 'mot',
    'hai', 'quy', 'dinh', 'chinh', 'sach', 'huong', 'dan',
]);

/**
 * Tìm kiếm các đoạn tài liệu quy định nội bộ phù hợp với câu hỏi
 * @param {string} question - Câu hỏi của người dùng
 * @param {Object} currentUser - Thông tin người dùng hiện tại
 * @returns {Array} Danh sách các đoạn trích dẫn (citations) có xếp hạng điểm phù hợp
 */
function searchPolicies(question, currentUser = null) {
    const rawRoles = currentUser ? (Array.isArray(currentUser.roles) ? currentUser.roles : [currentUser.role].filter(Boolean)) : ['Employee'];
    const userRoles = rawRoles.length > 0 ? rawRoles : ['Employee'];
    const queryNorm = normalizeText(question);
    const queryTokens = queryNorm
        .split(/\s+/)
        .filter((t) => t.length > 2 && !STOP_WORDS.has(t));

    const matches = [];

    for (const doc of APPROVED_DOCUMENTS) {
        // Kiểm tra quyền theo vai trò
        const isRoleAllowed = doc.allowed_roles.some((role) => userRoles.includes(role));
        if (!isRoleAllowed) continue;

        // Kiểm tra quyền theo phòng ban (nếu tài liệu giới hạn)
        if (doc.allowed_departments) {
            if (!currentUser?.employee_id?.department) continue;
            const userDeptNorm = normalizeText(currentUser.employee_id.department);
            const isDeptAllowed = doc.allowed_departments.some((dept) => normalizeText(dept) === userDeptNorm);
            if (!isDeptAllowed) continue;
        }

        for (const section of doc.sections) {
            let score = 0;
            const titleNorm = normalizeText(section.section_title);
            const contentNorm = normalizeText(section.content);

            // 1. Khớp từ khóa chủ đề được gán trước
            for (const kw of section.keywords) {
                const kwNorm = normalizeText(kw);
                if (queryNorm.includes(kwNorm)) {
                    score += 20;
                }
            }

            // 2. Khớp từng token trong tiêu đề mục
            for (const token of queryTokens) {
                if (titleNorm.includes(token)) {
                    score += 10;
                } else if (score > 0 && contentNorm.includes(token)) {
                    score += 2;
                }
            }

            if (score >= 20) {
                matches.push({
                    document_id: doc.id,
                    document_name: doc.document_name,
                    document_code: doc.document_code,
                    version: doc.version,
                    effective_date: doc.effective_date,
                    category: doc.category,
                    section_id: section.section_id,
                    section_title: section.section_title,
                    content: section.content,
                    score,
                });
            }
        }
    }

    // Sắp xếp theo điểm tương đồng giảm dần
    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, 2); // Lấy tối đa 2 đoạn liên quan nhất
}

module.exports = {
    searchPolicies,
    APPROVED_DOCUMENTS,
};
