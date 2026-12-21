# Kiosk chấm công trên Expo Go

Cài Expo Go tương thích với Expo SDK của dự án trên điện thoại Android và kết nối cùng Wi-Fi với máy chạy dịch vụ.

Từ thư mục gốc dự án, chạy `npm run dev:services` nếu các dịch vụ chưa chạy. Mở cửa sổ terminal khác và chạy `npm run dev:kiosk`. Trong Expo Go, quét mã QR của kiosk ở cổng 8082, cấp quyền camera và ghép thiết bị với hệ thống quản trị.

Nếu đã ở thư mục này, cài thư viện bằng `npm install --legacy-peer-deps` khi cần. Các lệnh `npm start`, `npm run android` và `npm run expo:go` đều khởi động Expo Go qua LAN trên cổng 8082.

## Kết nối

Khi để trống cấu hình, ứng dụng lấy địa chỉ máy chạy Expo để gọi API quản trị ở cổng 5000 và dịch vụ chấm công ở cổng 5001. Nếu dùng máy chủ riêng, sao chép `.env.example` thành `.env` và thiết lập các URL công khai, sau đó khởi động lại Expo.

```text
EXPO_PUBLIC_ADMIN_URL=https://<DOMAIN>
EXPO_PUBLIC_ATTENDANCE_URL=https://<DOMAIN>/attendance/api
```

Giữ khóa AI, thông tin đăng nhập và token thiết bị ở ngoài mọi biến `EXPO_PUBLIC_*`. Kiểm tra camera, giao diện trên ảnh xem trước, nhận dạng và gửi lại lượt chấm công trên điện thoại trước khi triển khai.

## Khi mạng không ổn định

- Nếu không liên hệ được máy chủ trước khi xác thực và trích xuất đặc trưng, ứng dụng báo chưa ghi nhận công. Quét lại hoặc nhờ HR chấm bù.
- Nếu đã có đặc trưng nhưng việc gửi bị gián đoạn, kiosk lưu cục bộ có mã hóa, giữ mã lượt quét và thời điểm chụp. Ứng dụng thử lại khi kết nối và mỗi 30 giây khi thiết bị được cấp quyền.
- Màn hình chờ cảnh báo các lượt còn dưới 2 giờ trước khi hết hạn 24 giờ. Lỗi tạm thời giữ thứ tự hàng đợi. Lỗi nhận diện cần người xử lý được tách riêng để các lượt sau tiếp tục gửi.
- Trong cài đặt, xem **Lượt quét cần đối soát**. Nhật ký giữ tối đa 500 mục gồm giờ quét, mã sự kiện, mã lỗi và thời điểm đối soát, không lưu ảnh hay đặc trưng khuôn mặt. Chỉ đánh dấu đã đối soát sau khi HR kiểm tra. Nút xác nhận không ghi thêm công.
