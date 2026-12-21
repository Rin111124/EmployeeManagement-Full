# Employee Management Backend

Backend cham cong va quan ly nhan vien dung Node.js, Express, MongoDB va Mongoose.

Xem [hướng dẫn trợ lý nhân sự HRMS](HRMS_AGENT.md) để thử hội thoại nhiều lượt, cấu hình Ollama và kiểm tra quy trình gửi đơn.

## Structure

```text
backend/
  app.js
  server.js
  config/
  constants/
  controllers/
  loaders/
  middlewares/
  models/
  routes/
  services/
  validators/
  utils/
  docs/
```

See [docs/architecture.md](docs/architecture.md) for the production structure and module layering rules.

## Requirements

- Node.js and npm
- MongoDB running locally or a MongoDB connection string

## Environment

Create `backend/.env` from `backend/.env.example` and adjust values as needed.

Important variables:

```text
PORT=5000
MONGODB_URI=mongodb://127.0.0.1:27017/employee_management
JWT_SECRET=replace-with-a-long-random-secret
JWT_ACCESS_SECRET=replace-with-a-long-random-access-secret
JWT_REFRESH_SECRET=replace-with-a-long-random-refresh-secret
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_IN=7d
CORS_ORIGIN=http://localhost:3000
COOKIE_SECURE=false
COOKIE_SAME_SITE=lax
ADMIN_USERNAME=admin
ADMIN_PASSWORD=replace-with-a-strong-admin-password
```

Do not commit `backend/.env`. Use a strong `JWT_SECRET` and admin password outside local development.
When `NODE_ENV=production`, `MONGODB_URI` and `JWT_SECRET` must be set explicitly.

## Local Run

Install dependencies:

```bash
npm install
```

Seed the initial admin account:

```bash
npm run seed:admin
```

Start the API:

```bash
npm start
```

The API runs on `http://localhost:5000` by default.

Health check:

```text
GET /health         → Liveness probe  (always 200 OK if process is running)
GET /health/ready   → Readiness probe (200 if MongoDB connected, 503 otherwise)
```

> **Note**: These endpoints are intentionally mounted at `/health` (not `/api/v1/health`) following
> Kubernetes liveness/readiness probe conventions. Do not confuse them with the `/api/v1/` namespace.

## Security Test Scripts

Run the full automated test suite:

```bash
npm test
```

Run security environment checks and security smoke tests:

```bash
npm run security:test
```

Run only environment checks:

```bash
npm run security:env
```

In development, weak secrets are reported as warnings. To fail on warnings, run:

```bash
$env:SECURITY_ENV_STRICT='true'; npm run security:env
```

Run only the isolated security smoke test:

```bash
npm run security:smoke
```

The smoke test uses an in-memory MongoDB instance and does not modify the local database.

## API

The current API uses the `/api/v1` prefix:

- `POST /api/v1/auth/login`
- `POST /api/v1/auth/refresh`
- `POST /api/v1/auth/logout`
- `POST /api/v1/auth/register`
- `GET /api/v1/auth/me`
- `GET /api/v1/employees`
- `POST /api/v1/employees`
- `GET /api/v1/employees/:id`
- `PATCH /api/v1/employees/:id`
- `DELETE /api/v1/employees/:id`
- `POST /api/v1/employees/:id/face-data`
- `POST /api/v1/attendance/check-in`
- `POST /api/v1/attendance/check-out`
- `GET /api/v1/attendance/history`
- `GET /api/v1/attendance/:id`
- `PATCH /api/v1/attendance/:id`
- `DELETE /api/v1/attendance/:id`
- `GET /api/v1/attendance/reports/daily`
- `GET /api/v1/attendance/reports/monthly`
- `GET /api/v1/audit-logs`
- `GET|POST /api/v1/departments`
- `GET|PATCH|DELETE /api/v1/departments/:id`
- `GET|POST /api/v1/employee-positions`
- `GET|PATCH|DELETE /api/v1/employee-positions/:id`
- `GET|POST /api/v1/shifts`
- `GET|PATCH|DELETE /api/v1/shifts/:id`
- `GET|POST /api/v1/shift-assignments`
- `GET|PATCH|DELETE /api/v1/shift-assignments/:id`
- `GET|POST /api/v1/leave-requests`
- `GET|PATCH|DELETE /api/v1/leave-requests/:id`
- `POST /api/v1/leave-requests/mine`
- `POST /api/v1/leave-requests/:id/approve`
- `POST /api/v1/leave-requests/:id/reject`
- `POST /api/v1/leave-requests/:id/cancel`
- `GET|POST /api/v1/overtime`
- `GET|PATCH|DELETE /api/v1/overtime/:id`
- `POST /api/v1/overtime/mine`
- `POST /api/v1/overtime/:id/approve`
- `POST /api/v1/overtime/:id/reject`
- `POST /api/v1/overtime/:id/cancel`
- `GET|POST /api/v1/contracts`
- `GET|PATCH|DELETE /api/v1/contracts/:id`
- `GET|POST /api/v1/payroll`
- `GET|PATCH|DELETE /api/v1/payroll/:id`
- `POST /api/v1/payroll/generate`
- `GET|POST /api/v1/assets`
- `GET|PATCH|DELETE /api/v1/assets/:id`
- `GET|POST /api/v1/training`
- `GET|PATCH|DELETE /api/v1/training/:id`
- `GET|POST /api/v1/face-logs`
- `GET|PATCH|DELETE /api/v1/face-logs/:id`

See [docs/api-examples.md](docs/api-examples.md) for request and response examples.

Legacy aliases are available for compatibility through `routes/legacy.routes.js`.

## Security

Authentication uses bcrypt password hashes, short-lived JWT access tokens, rotating refresh tokens, and HttpOnly cookies. Login returns the tokens for API clients, but browser clients should rely on the `accessToken` and `refreshToken` cookies and send requests with credentials enabled.

RBAC roles:

- `Admin`: full access.
- `HR`: manages employees, departments, shifts, attendance, payroll-related HR resources, and reports.
- `Employee`: can read only their own employee profile and attendance history.

Security controls included:

- Helmet security headers.
- CORS whitelist from `CORS_ORIGIN`; comma-separated origins are supported.
- Login rate limiting.
- Five failed logins lock the account for 15 minutes.
- Refresh token rotation with reuse detection.
- Logout blacklists the current access token and revokes the refresh token.
- Request sanitization for XSS and NoSQL operator injection.
- Audit logs for login, employee changes, attendance actions, and admin resource changes.

Production HRM workflows included:

- Employees can submit and cancel their own pending leave/overtime requests.
- HR/Admin can approve or reject pending leave/overtime requests.
- Payroll can be generated from the active contract, checked-out attendance, and approved overtime.
- `/health/ready` returns `503` when MongoDB is not connected, suitable for readiness probes.

## Nghiệm thu công và lương

Triển khai đồng bộ backend, worker tính lương, dịch vụ chấm công, web và hai app Expo. Dừng worker cũ trước khi chốt lương để các tiến trình cùng sử dụng cơ chế khóa mới. Nếu MongoDB tắt tự tạo chỉ mục, kiểm tra chỉ mục duy nhất có điều kiện `one_active_scan_per_employee` trên mô hình Attendance của dịch vụ chấm công. Rà soát riêng các lượt cũ đang mở trước khi chuyển đổi. Bản nâng cấp không tự thay đổi dữ liệu lịch sử.

| Cấu hình | Mặc định | Áp dụng |
|---|---:|---|
| `ATTENDANCE_DEBOUNCE_SECONDS` | 45 giây | Dịch vụ chấm công gộp các lượt quét liên tiếp của cùng nhân viên. |
| `ATTENDANCE_MAX_HOURS` | 16 giờ | Giới hạn từ lúc vào tới lúc ra, kể cả ca qua đêm. |
| `SHIFT_GRACE_MINUTES` | 240 phút | Khoảng dung sai quanh ca. Giờ ra vẫn chịu giới hạn tổng thời lượng. |

Đặt hai cấu hình thời lượng giống nhau ở HRMS và dịch vụ chấm công. Kiosk dùng lịch từ lần đồng bộ danh bạ gần nhất, mặc định cập nhật mỗi 5 phút. Khi thiếu lịch, dịch vụ vẫn kiểm tra giới hạn thời lượng. HRMS đối chiếu lại với ca đã phân. Ca qua đêm dùng ngày bắt đầu theo giờ Việt Nam để chọn kỳ và hợp đồng.

### Quy trình xử lý

1. Quản lý chỉ xử lý đơn trong phòng ban được gán. HR và Admin có phạm vi toàn công ty. Người duyệt không được tự duyệt đơn hay sửa công thủ công cho mình. Đơn nửa ngày gửi `total_days=0.5`, cùng ngày bắt đầu và kết thúc, kèm `leave_period` bằng `morning` hoặc `afternoon`.
2. Đối chiếu công chờ duyệt và khiếu nại trước khi chốt. Đơn sửa công cần đủ giờ vào và ra sau khi ghép với công gốc. MongoDB replica set dùng giao dịch. Với MongoDB đơn, ứng dụng hoàn tác nếu ghi quyết định thất bại. Nếu tiến trình dừng đột ngột giữa hai lần ghi, đối chiếu các đơn chờ với công gốc khi khởi động lại.
3. Tính lại bản nháp tạo trước bản nâng cấp. Khi chốt, hệ thống so sánh dữ liệu công, đơn đã duyệt, hợp đồng, ca, ngày lễ, cấu hình và thông tin chi trả với lúc tạo nháp. HTTP 409 yêu cầu xử lý xung đột hoặc tính lại. Nếu bản nháp cũ có khoản điều chỉnh đã áp dụng, cần HR đối chiếu riêng trước khi chuyển đổi. Không xóa lịch sử để vượt kiểm tra.
4. Với kỳ đã chốt, mở chi tiết phiếu lương và chọn **Điều chỉnh sau chốt lương**. Gửi số tiền chênh lệch có dấu và lý do. Hai tài khoản HR hoặc Admin khác người đề nghị, khác người nhận lương và khác nhau duyệt lần lượt. Khoản điều chỉnh thay đổi số thực lĩnh và thông tin chi dự kiến. Kiểm tra riêng việc chi bổ sung nếu đã chuyển khoản kỳ gốc.

Các API dưới `/api/v1/payroll` gồm `GET` và `POST /:id/adjustments` theo mã phiếu, `POST /adjustments/:id/approve` và `POST /adjustments/:id/reject` theo mã đề nghị. Khi từ chối cần gửi `reason`. Khi đề nghị cần gửi `amount` và `reason`.

### Đối soát đơn tăng ca trước khi tính lương

Web, ứng dụng nhân viên, chatbot và nhập hàng loạt dùng chung ba mã `Weekday`, `Weekend`, `Holiday`. Hệ thống đọc `Normal`, `Regular` và `Weekday Overtime` là `Weekday`. Hai tên cũ `Weekend Overtime` và `Holiday Overtime` tương ứng với `Weekend` và `Holiday`. Bản nháp tính theo tên loại cũ có thể cần tính lại.

1. Từ thư mục gốc, chạy `npm --prefix packages/backend run db:audit-overtime` với `MONGODB_URI` của môi trường cần đối soát. Lệnh chỉ đọc và chỉ in số đếm. Thêm `-- --details` để lấy mã đơn, trạng thái đơn và kỳ lương liên quan khi xử lý nội bộ.
2. `legacyTypes` đếm những đơn dùng tên cũ. `invalidRows` đếm dữ liệu thiếu hoặc chưa nhận diện được. `duplicateGroups` đếm nhóm đơn đang chờ hoặc đã duyệt trùng nhân viên, ngày công, số giờ, loại và lý do sau khi chuẩn hóa Unicode, khoảng trắng và chữ hoa, chữ thường. Đơn đã hủy hoặc từ chối không giữ chỗ.
3. `multipleApproved` đếm nhóm có hơn một đơn đã duyệt. Khi tính hoặc chốt lương, API trả HTTP 409 với mã `DUPLICATE_APPROVED_OVERTIME` và mã các đơn liên quan. Kiểm tra lịch làm, giờ quét và nội dung công việc. Với kỳ mở, HR xử lý đơn ghi trùng hoặc bổ sung thông tin phân biệt hai công việc, lưu lý do và tính lại bản nháp. Nếu gặp `UNKNOWN_OVERTIME_TYPE`, đối chiếu loại tăng ca trước khi tính lại.
4. `finalizedAtRisk` đếm nhóm có nhiều đơn đã duyệt trong kỳ đã chốt. Đối chiếu số giờ và tiền thực trả trước khi đề nghị điều chỉnh. Báo cáo không sửa đơn, thay đổi phiếu đã chốt hay tự kết luận đã trả thừa.
