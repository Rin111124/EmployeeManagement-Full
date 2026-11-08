/**
 * Contract Generation Service
 * Based on Vietnamese Labor Code 2019 and Bilingual requirements.
 */

const formatVND = (amount) => {
  const num = Number(amount || 0);
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(num);
};

const numberToVietnameseWords = (number) => {
  const num = Number(number || 0);
  
  // This is a very simplified version for common salary ranges (millions)
  if (num >= 1000000 && num < 100000000) {
    const millions = Math.floor(num / 1000000);
    const vn = `${millions} triệu đồng`;
    const en = `${millions} million VND`;
    return `${num.toLocaleString('vi-VN')} VND (${vn} / ${en})`;
  }
  
  return `${num.toLocaleString('vi-VN')} VND`;
};

const formatDate = (dateStr) => {
  if (!dateStr) return 'N/A';
  const date = new Date(dateStr);
  if (isNaN(date.getTime())) return 'N/A';
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  
  return `${day}/${month}/${year} (ngày ${day} tháng ${month} năm ${year} / ${monthNames[date.getMonth()]} ${day}, ${year})`;
};

const generateMarkdownContract = (data = {}) => {
  const warnings = [];
  const comp = data.compensation || {};
  const job = data.job || {};
  const emp = data.employee || {};
  const comp_info = data.company || {};
  const terms = data.terms || {};
  const meta = data.metadata || {};

  // Validation
  const basicSalary = Number(comp.basic_salary || 0);
  if (basicSalary < 4960000) {
    warnings.push('Mức lương cơ bản thấp hơn mức lương tối thiểu vùng 1 (4,960,000 VND). / Basic salary is below regional minimum wage.');
  }
  if (data.contract_type === 'fixed_term' && (!job.end_date)) {
    warnings.push('Hợp đồng xác định thời hạn phải có ngày kết thúc. / Fixed-term contract must have an end date.');
  }
  const idNumber = String(emp.id_number || '');
  if (idNumber && idNumber !== '...' && idNumber.length !== 9 && idNumber.length !== 12) {
    warnings.push('Số định danh cá nhân phải là 9 hoặc 12 số. / ID number must be 9 or 12 digits.');
  }

  let markdown = `---
contract_number: ${meta.contract_number || 'N/A'}
contract_type: ${data.contract_type || 'N/A'}
status: ${data.status || 'Draft'}
generated_at: ${meta.signed_date || new Date().toISOString()}
---

`;

  if (data.status === 'Draft' || !data.status) {
    markdown += `> **DỰ THẢO / DRAFT DOCUMENT**\n> *Văn bản này chưa có giá trị pháp lý cho đến khi được ký kết.* / *This document is not legally binding until signed.*\n\n`;
  }

  if (warnings.length > 0) {
    markdown += `> ⚠️ **Cảnh báo / Warning:**\n`;
    warnings.forEach(w => {
      markdown += `> - ${w}\n`;
    });
    markdown += `\n`;
  }

  markdown += `# HỢP ĐỒNG LAO ĐỘNG / EMPLOYMENT CONTRACT
## Số / No.: ${meta.contract_number || 'N/A'}

---

## BÊN A — NGƯỜI SỬ DỤNG LAO ĐỘNG / PARTY A — EMPLOYER

| | |
|---|---|
| **Tên công ty / Company name** | ${comp_info.name || '...'} / ${comp_info.name_en || comp_info.name || '...'} |
| **Địa chỉ / Address** | ${comp_info.address || '...'} |
| **Mã số thuế / Tax code** | ${comp_info.tax_code || '...'} |
| **Đại diện bởi / Represented by** | ${comp_info.representative || '...'} / ${comp_info.representative_en || comp_info.representative || '...'} |
| **Chức vụ / Position** | ${comp_info.position || '...'} / ${comp_info.position_en || comp_info.position || '...'} |

---

## BÊN B — NGƯỜI LAO ĐỘNG / PARTY B — EMPLOYEE

| | |
|---|---|
| **Họ và tên / Full name** | ${emp.full_name || '...'} / ${emp.full_name_en || emp.full_name || '...'} |
| **Ngày sinh / Date of birth** | ${emp.dob || '...'} |
| **Giới tính / Gender** | ${emp.gender || '...'} |
| **Số CCCD / ID No.** | ${emp.id_number || '...'} |
| **Ngày cấp / Issued date** | ${emp.id_issued_date || '...'} |
| **Nơi cấp / Issued place** | ${emp.id_issued_place || '...'} |
| **Địa chỉ / Address** | ${emp.permanent_address || '...'} |
| **Điện thoại / Phone** | ${emp.phone || '...'} |

---

## ĐIỀU 1 — LOẠI HỢP ĐỒNG VÀ THỜI HẠN / ARTICLE 1 — CONTRACT TYPE AND TERM

- Loại hợp đồng / Contract type: ${data.contract_type === 'probation' ? 'Thử việc / Probation' : data.contract_type === 'fixed_term' ? 'Xác định thời hạn / Fixed-term' : 'Không xác định thời hạn / Indefinite'}
- Ngày bắt đầu / Start date: ${formatDate(job.start_date)}
${job.end_date ? `- Ngày kết thúc / End date: ${formatDate(job.end_date)}` : ''}

## ĐIỀU 2 — CÔNG VIỆC VÀ ĐỊA ĐIỂM / ARTICLE 2 — JOB AND WORKPLACE

- Chức danh / Job title: ${job.title || '...'} / ${job.title_en || job.title || '...'}
- Bộ phận / Department: ${job.department || '...'} / ${job.department_en || job.department || '...'}
- Địa điểm làm việc / Workplace: ${job.workplace || '...'} / ${job.workplace_en || job.workplace || '...'}

## ĐIỀU 3 — THỜI GIỜ LÀM VIỆC / ARTICLE 3 — WORKING HOURS

- Giờ làm việc / Working hours: ${job.working_hours || '08:00 - 17:00'}
- Ngày làm việc / Working days: ${job.working_days || 'Thứ Hai - Thứ Sáu / Monday - Friday'}

## ĐIỀU 4 — LƯƠNG VÀ PHỤ CẤP / ARTICLE 4 — SALARY AND ALLOWANCES

- Lương cơ bản / Basic salary: ${numberToVietnameseWords(comp.basic_salary)}
- Phụ cấp chức vụ / Position allowance: ${formatVND(comp.position_allowance)}
- Phụ cấp ăn trưa / Meal allowance: ${formatVND(comp.meal_allowance)}
- Hình thức trả lương / Payment method: ${comp.payment_method || 'Chuyển khoản / Bank transfer'}
- Ngày trả lương / Payment date: ${comp.payment_date || 'Ngày 05 hàng tháng / The 5th day of every month'}

## ĐIỀU 5 — BẢO HIỂM XÃ HỘI / ARTICLE 5 — SOCIAL INSURANCE

${comp.social_insurance ? 
  'Bên A đóng bảo hiểm xã hội cho Bên B theo quy định của pháp luật. / Party A shall pay social insurance for Party B as per law.' : 
  'Hợp đồng này không bao gồm bảo hiểm xã hội (theo loại hình hợp đồng). / This contract does not include social insurance (based on contract type).'}

## ĐIỀU 6 — CHẾ ĐỘ NGHỈ NGƠI / ARTICLE 6 — LEAVE ENTITLEMENTS

- Nghỉ phép năm / Annual leave: ${terms.annual_leave_days || 12} ngày/năm (days/year).
- Nghỉ lễ, tết theo quy định / Public holidays as per labor law.

## ĐIỀU 7 — NGHĨA VỤ CÁC BÊN / ARTICLE 7 — OBLIGATIONS OF PARTIES

Các bên cam kết thực hiện đúng các điều khoản trong hợp đồng này và quy định của Bộ luật Lao động 2019. / Both parties commit to complying with the terms of this contract and the provisions of the 2019 Labor Code.

${terms.confidentiality ? `
## ĐIỀU 8 — ĐIỀU KHOẢN BÍ MẬT / ARTICLE 8 — CONFIDENTIALITY

Bên B cam kết giữ bí mật thông tin kinh doanh của Bên A. / Party B commits to keeping Party A's business information confidential.
` : ''}

${terms.non_compete ? `
## ĐIỀU 9 — ĐIỀU KHOẢN KHÔNG CẠNH TRANH / ARTICLE 9 — NON-COMPETE

Bên B không làm việc cho đối thủ cạnh tranh trong vòng ${terms.non_compete_months || 0} tháng sau khi nghỉ việc. / Party B shall not work for competitors for ${terms.non_compete_months || 0} months after termination.
` : ''}

## ĐIỀU 10 — CHẤM DỨT HỢP ĐỒNG / ARTICLE 10 — TERMINATION

Theo quy định của Bộ luật Lao động 2019. Thời gian báo trước: ${terms.notice_period_days || 30} ngày. / As per Labor Code 2019. Notice period: ${terms.notice_period_days || 30} days.

## ĐIỀU 11 — GIẢI QUYẾT TRANH CHẤP / ARTICLE 11 — DISPUTE RESOLUTION

Mọi tranh chấp sẽ được giải quyết thông qua thương lượng hoặc tại Tòa án có thẩm quyền. / Any dispute shall be resolved through negotiation or at the competent Court.

## ĐIỀU 12 — ĐIỀU KHOẢN CHUNG / ARTICLE 12 — GENERAL PROVISIONS

Hợp đồng được lập thành 02 bản có giá trị pháp lý như nhau. / This contract is made in 02 copies with equal legal validity.

${(terms.additional_clauses || []).map((clause, idx) => `
### Phụ lục ${idx + 1} / Addendum ${idx + 1}
${clause}
`).join('\n')}

---

## CHỮ KÝ / SIGNATURES

Lập tại / Made at: ${meta.signed_place || 'Hà Nội'}, ngày / date ${meta.signed_date || formatDate(new Date())}

| BÊN A / PARTY A | BÊN B / PARTY B |
|:---:|:---:|
| *(Ký, đóng dấu / Signature & Seal)* | *(Ký / Signature)* |
| | |
| **${comp_info.representative || '...'}** | **${emp.full_name || '...'}** |
| ${comp_info.position || '...'} | ${job.title || '...'} |
`;

  return markdown;
};

module.exports = {
  generateMarkdownContract
};
