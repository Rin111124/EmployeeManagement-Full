# Attendance System

Hệ thống chấm công gồm bốn phần.

- `attendance-service/`: Node.js service lưu dữ liệu chấm công cục bộ và nhận embedding khuôn mặt.
- `mobile-app/`: Expo kiosk terminal dùng camera, đăng ký thiết bị và gọi API chấm công.
- `employee-mobile-app/` là ứng dụng Expo Go để nhân viên xem công, gửi giải trình và xem phiếu lương đã chốt.
- `ai-service/` dùng InsightFace `buffalo_l` tạo vector 512 chiều, kiểm tra chất lượng ảnh và chạy mô hình chống giả mạo ONNX khi được cấu hình.

## Ports

- Admin backend: `5000`
- Attendance service: `5001`
- AI service: `8000`
- Expo mobile app: managed by Expo CLI

## Setup

```bash
cd attendance-service
npm install
npm start
```

`attendance-service` requires a fixed MongoDB URI in `attendance-service/.env`:

```env
MONGODB_URI=mongodb://127.0.0.1:27017/attendance
```

Do not switch this value between different database names. Face embeddings are stored in this database, and the service now refuses to start outside tests when `MONGODB_URI` is missing.

```bash
cd mobile-app
npm install
npm start
```

```bash
cd ai-service
rmdir /s /q .venv 2>nul
py -3.11 -m venv .venv
.venv\Scripts\activate
pip install -r requirements.txt
python main.py
```

Use `Remove-Item -Recurse -Force .venv` instead of `rmdir /s /q .venv 2>nul` when running these commands in PowerShell.

## Kiosk Flow

1. Mobile app requests device access from Admin API.
2. Admin approves the device in the web portal.
3. Mobile app receives/stores `device_token`.
4. Kiosk fetches employees without face data from Admin API.
5. Registration stores face embedding in attendance-service and confirms biometrics in Admin API.
6. Recognition posts embedding to attendance-service and creates check-in/check-out records.

## Kiểm tra nhận diện tại kiosk

- Kiosk Expo Go chỉ nhận một người mỗi lần quét. Khi ảnh mờ, chói, tối, quá gần, quá xa hoặc lệch khung, hãy làm theo hướng dẫn và chụp lại. `MIN_FACE_PIXELS=80` và `MIN_FACE_SHARPNESS=18` là hai ngưỡng khởi điểm trên ảnh đã thu nhỏ.
- Production yêu cầu `LIVENESS_ENABLED=true`, mô hình ONNX tương thích và cấu hình xác minh đồng nhất giữa ba dịch vụ. Kiểm tra `GET /health` của AI, đặc biệt `liveness_pad.model_loaded` và `liveness_pad.mode`. Lỗi suy luận hoặc điểm không hợp lệ không được thay thế bằng điểm ước tính.
- `ACTIVE_LIVENESS_MODE=passive` dùng một ảnh. Cấu hình `always` trên attendance-service để yêu cầu xoay trái, xoay phải hoặc cúi nhẹ. Kiosk chụp ảnh đầu, hiển thị hướng dẫn rồi chụp ảnh tiếp theo sau 1,5 giây. Hai ảnh cần cùng người và cùng đạt kiểm tra. Kiểm tra hướng xoay thực tế với camera trước khi bật rộng rãi.
- Khi khoảng cách giữa hai điểm khớp cao nhất nhỏ hơn `MIN_MATCH_MARGIN` (mặc định 0,05), trả về `AMBIGUOUS_FACE` để quét lại. Không tạo hay đóng bản công trong trường hợp này. Dịch vụ so khớp trên toàn bộ danh sách đang hoạt động ở máy chấm công. Theo dõi bộ nhớ và độ trễ với số lượng nhân viên thực tế.
- Các ngưỡng chưa được hiệu chỉnh trên camera của doanh nghiệp. Trước khi vận hành, thử nhiều điều kiện ánh sáng, kính, ca ngày và ca đêm với dữ liệu có sự đồng ý. Đo tỷ lệ nhận sai người, từ chối nhầm người thật, chấp nhận ảnh hoặc màn hình và thời gian phản hồi. Ghi số tổng hợp, tránh lưu ảnh hay vector trong báo cáo.

## Đối soát từ lượt quét đến phiếu lương

1. **Kiosk** chỉ lưu chờ gửi khi đã trích xuất được đặc trưng khuôn mặt. Nếu mất mạng trước bước này, nhân viên cần quét lại hoặc gửi giải trình. Khi màn hình báo đã lưu trên thiết bị, lượt quét vẫn chờ máy chủ xác nhận. Hàng đợi giữ tối đa 500 lượt, mỗi lượt tối đa 24 giờ và cảnh báo trong 2 giờ cuối.
2. **Quản lý kiosk** mở phần cài đặt và xem **Lượt quét cần đối soát**. Kiểm tra mốc giờ, mã lỗi và xác nhận với nhân sự trước khi đánh dấu đã đối soát. Thao tác này chỉ đóng cảnh báo. Lượt quá hạn không tự tạo công.
3. **Nhân viên** vào **Chấm công → Giải trình** trên dòng cần sửa. Nếu thiếu cả ngày, mở biểu mẫu báo sai công ở trang chủ. Nhập giờ Việt Nam và chọn **Ngày hôm sau** khi ca qua đêm. Nhấn vào đơn đang chờ để xem lại hoặc hủy. Kéo xuống để cập nhật kết quả.
4. **HR hoặc quản lý có quyền** mở **Yêu cầu → Giải trình công** trên web, đối chiếu công gốc và đề nghị. Nếu công vừa đổi, tải lại và kiểm tra giờ mới. Khi từ chối, ghi rõ lý do để nhân viên bổ sung. Với công gửi bù chưa được xác minh, xử lý tại mục chấm công trước khi chốt kỳ.
5. **Người phụ trách lương** tính lại bản nháp sau khi duyệt, đối chiếu số giờ rồi chốt. Trên app nhân viên, **Xem Bảng Lương** hiển thị tối đa 12 kỳ đã chốt. Các khoản và số thực nhận lấy từ phiếu đã lưu.

Nếu thiết bị gửi thời gian khác sau khi HR đã duyệt hoặc từ chối, HRMS giữ quyết định hiện tại. Bộ phận vận hành kiểm tra `GET /api/outbox/dlq` trên dịch vụ chấm công bằng xác thực nội bộ, lọc mã `REVIEWED_ATTENDANCE_CONFLICT` và đối chiếu với HR. Gửi lại nguyên sự kiện xung đột sẽ không ghi đè giờ đã duyệt.

Đơn nghỉ đang chờ hoặc đã duyệt giữ chỗ theo ngày và buổi. Có thể đăng ký riêng buổi sáng và buổi chiều. Đơn tăng ca đang chờ hoặc đã duyệt được coi là trùng khi cùng nhân viên, ngày, số giờ, loại và lý do sau khi chuẩn hóa chữ hoa, chữ thường và khoảng trắng.

### Kiểm thử liên thông

Từ thư mục gốc, sau khi cài phụ thuộc của backend và dịch vụ chấm công, chạy `npm run test:attendance-sync`. Bài thử dùng hai cơ sở dữ liệu tạm, một vector giả lập và HTTP nội bộ. Kịch bản gồm xếp ca, mất phản hồi, gửi lại, duyệt công, chặn chốt bản nháp cũ, tính lại và đọc phiếu đã chốt bằng tài khoản nhân viên. Bài thử không đo khả năng nhận diện trên camera thật.

## Security Notes

- Attendance API endpoints now require `x-device-token` for:
	- `POST /api/attendance/recognize`
	- `POST /api/attendance/check-in`
	- `POST /api/attendance/check-out`
	- `POST /api/registration/enroll`
	- `POST /api/registration/match`
- Internal sync endpoints require service authentication for:
	- `POST /api/sync/employees`
	- `PUT /api/sync/face/:id`
- Production sync requests use timestamped HMAC signatures derived from `SYNC_SECRET`; legacy `x-sync-secret` is accepted only outside production during migration.
- In production, set the same `AI_ATTESTATION_SECRET` and `APP_ENCRYPTION_KEY` in admin backend and attendance-service. The first signs AI results and the second encrypts biometric vectors at rest.

## Database Preparation Before Production

Back up both databases before running any migration. Preview and then encrypt existing biometrics in both databases:

```bash
npm --prefix admin-system/backend run db:migrate-biometric-encryption:dry-run
npm --prefix attendance-system/attendance-service run db:migrate-biometric-encryption:dry-run
```

After reviewing the counts and confirming a tested backup, apply each migration by using the corresponding script without `:dry-run`. Check for duplicate open attendance records before deploying the new unique index:

```bash
npm --prefix attendance-system/attendance-service run db:check-open-attendance
```

The development stack permits testing without a dedicated PAD model. Results in that configuration do not establish deployment accuracy.
