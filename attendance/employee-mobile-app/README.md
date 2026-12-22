# IndustrialHR Employee Mobile App

Ứng dụng di động Expo dành riêng cho nhân viên. Ứng dụng đăng nhập bằng tài khoản có vai trò `Employee` trong hệ thống HRMS và gọi API backend `/api/v1`.

## Chạy app trong môi trường phát triển (Development)

```bash
cd attendance/employee-mobile-app
npm install --legacy-peer-deps
npm start
```

Từ thư mục gốc dự án có thể chạy lệnh sau trong một terminal riêng.

```bash
npm run dev:employee-mobile
```

## Cấu hình API Endpoint

Quét mã QR ở cổng 8085 bằng Expo Go trên điện thoại cùng mạng Wi-Fi với máy tính. Mặc định app tìm API ở cổng 5000 của máy chạy Expo. Lệnh `npm run android` trong thư mục app cũng chạy Expo Go trên LAN.

Khi dùng máy chủ riêng, tạo file `.env` từ `.env.example` và cấu hình biến môi trường.

```env
# Cho môi trường Development (Expo Go trên mạng LAN nội bộ):
EXPO_PUBLIC_ADMIN_URL=http://<LAN_IP>:5000/api/v1

# Cho môi trường Production (Bắt buộc dùng HTTPS qua Reverse Proxy hoặc Tailscale Serve):
# EXPO_PUBLIC_ADMIN_URL=https://hrms-server.your-tailnet.ts.net/api/v1
```

> **Nguyên tắc bảo mật:**
> - Chỉ đặt endpoint public vào biến `EXPO_PUBLIC_*`. Tuyệt đối không lưu API key, database secret, hoặc JWT token vào `.env`.
> - Bản phát hành Android (`usesCleartextTraffic: false`) và `adminApi.js` **bắt buộc sử dụng giao thức HTTPS**. Mọi URL HTTP không mã hóa đều bị từ chối trên bản production.
> - Access token và refresh token được mã hóa và lưu trữ an toàn bằng `expo-secure-store` trên thiết bị thực. Fallback qua `AsyncStorage` chỉ dùng cho môi trường Web Preview / Dev.
> - Kết nối qua mạng riêng ảo Mesh VPN (Tailscale) đóng vai trò lớp bảo vệ truyền tải (Transport Security), **không thay thế** cơ chế xác thực JWT và kiểm soát quyền RBAC của máy chủ HRMS.

## Tài khoản đăng nhập

Tài khoản và mật khẩu truy cập được cấp bởi bộ phận Nhân sự / Quản trị viên hệ thống.
Ứng dụng chỉ dành cho người dùng có vai trò `Employee` (nhân viên nội bộ). Khi nhân viên nghỉ việc, quản trị viên sẽ đồng thời thu hồi thiết bị trên Tailscale Admin Console và vô hiệu hóa tài khoản trên cổng HRMS.
