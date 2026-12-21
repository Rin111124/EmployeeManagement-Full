# Kiểm thử tải và phục hồi HRMS

Chạy từ thư mục gốc với Node.js 22 trở lên và các gói trong `packages/backend` đã cài đặt. Lần chạy đầu có thể cần tải MongoDB qua `mongodb-memory-server`. Không cần khởi động các dịch vụ khác.

| Lệnh | Phạm vi |
| --- | --- |
| `npm run test:load-recovery -- --smoke` | 25 nhân viên, 5 luồng, dùng trong CI |
| `npm run test:load-recovery` | 500 nhân viên, 20 luồng, mỗi luồng mô phỏng một IP qua proxy cục bộ |
| `npm run test:load-recovery -- --shared-ip` | 500 nhân viên qua một IP để kiểm tra giới hạn chung của dịch vụ đồng bộ |
| `npm run test:load-recovery -- --p95-ms=500` | Kiểm tra ngưỡng p95 chặt hơn cho từng bước |
| `npm run test:recovery` | Kiểm tra định dạng, sai khóa, tệp hỏng, chỉ mục và bảo toàn dữ liệu đích khi dựng chỉ mục thất bại |
| `npm run test:attendance-sync` | Kiểm tra luồng từ kiosk đến phiếu lương và khả năng gửi lại sau HTTP 429, cần thêm các gói của attendance-service |
| `npm run test:benchmark` | Đo riêng tính toán vector và hàng đợi giả lập trong bộ nhớ |

## Đo Ollama cục bộ

Khi backend đã mở cổng và Agent dùng Ollama, HRMS gửi một yêu cầu trống tới mô hình nội bộ trong nền. Yêu cầu này không chứa dữ liệu nhân viên. Backend tiếp tục phục vụ trong lúc nạp hoặc khi Ollama chưa sẵn sàng. Cấu hình `OLLAMA_PRELOAD=false` để tắt, hoặc chọn `CHATBOT_PROVIDER=offline` để bỏ qua Ollama. Cơ chế này chạy một lần mỗi khi khởi động backend. Sau thời gian nhàn rỗi, Ollama có thể giải phóng mô hình.

Chạy Ollama với mô hình `qwen2.5:3b` đã cài trên máy. Các lệnh dưới đây dùng CPU và chỉ gửi dữ liệu giả lập tới `127.0.0.1`, mặc định ở cổng 11434. Có thể đổi cổng bằng `--port=...`. Không cần chạy HRMS hoặc MongoDB.

| Lệnh | Nội dung |
| --- | --- |
| `npm run test:ollama -- --task=tools --rounds=2` | Gọi hàm chọn công cụ của Agent và đối chiếu công, nghỉ phép, tăng ca |
| `npm run test:ollama -- --task=tools --preload --rounds=2` | Đo riêng bước nạp mô hình trước lượt chọn đầu tiên |
| `npm run test:ollama -- --task=generate --concurrency=3` | Tạo câu trả lời với cùng đề bài trong `scripts/test-ollama.mjs` |
| `npm run test:ollama:unit` | Kiểm tra công cụ đo bằng máy chủ giả lập mà không cần Ollama |

Để đo khởi động nguội, dùng một phiên Ollama riêng chưa nạp mô hình. Lệnh kiểm tra `/api/ps` và ghi `cold` nếu mô hình chưa ở trong bộ nhớ, `already-loaded` nếu đã nạp, hoặc `preloaded` khi chính lệnh này đã nạp trước. Lệnh không tự gỡ mô hình. Tùy chọn `--preload` chỉ áp dụng cho lần đo, không thay đổi cấu hình khởi động HRMS.

Sau lượt đầu, mỗi vòng gồm một lượt tuần tự cho từng câu mẫu, sau đó thử theo nhóm đồng thời. Có thể đặt 1–10 vòng và 1–8 yêu cầu đồng thời. Dòng `[OLLAMA-BENCH]` chứa thời gian từng yêu cầu, số lượt vượt mốc mặc định (`overBudget`) và p50/p95 của lượt thành công theo mili giây. Bộ chọn giữ giới hạn 12 giây như Agent. Phép đo tạo câu trả lời cho phép chờ đến 90 giây để quan sát các lượt vượt mốc mặc định 30 giây của HRMS. Lỗi kết nối, hết thời gian chờ, sai công cụ hoặc phản hồi trống khiến lệnh trả mã khác 0.

Các số đo chỉ bao gồm cuộc gọi tới Ollama. Phép thử tạo câu trả lời kiểm tra có nội dung trả về, chưa chấm độ chính xác. Mẫu nhỏ chỉ dùng để chẩn đoán trên máy đang chạy.

## Đọc kết quả

Bài thử dùng HTTP trên 127.0.0.1, cổng ngẫu nhiên, tài khoản giả lập và hai tiến trình MongoDB tạm chạy lần lượt. Mỗi lượt chạy tạo khóa mới, tự dọn thư mục sao lưu và bỏ qua URI cơ sở dữ liệu bên ngoài. Các lệnh này không kiểm tra bản sao lưu thật của đơn vị.

Mỗi nhân viên có 5–14 bản ghi lịch sử. Bốn đợt chạy lần lượt gồm đồng bộ một bản ghi đủ giờ vào và ra có chữ ký, gửi lại cùng mã sự kiện với chữ ký mới, đọc lịch sử bằng tài khoản nhân viên và hỏi Agent so sánh hai tháng. Kiểm tra cả nội dung trả về, tài khoản sở hữu và số lượng bản ghi. Mỗi luồng đợi phản hồi trước khi gửi tiếp.

Dòng cuối `[HRMS-DRILL]` chứa JSON. Các giá trị p50, p95, p99 tính bằng mili giây trên yêu cầu thành công, gồm thời gian đọc và kiểm tra phản hồi. `successPerSec` là số yêu cầu thành công mỗi giây trong từng đợt. Ngưỡng mặc định 2.000 ms cho p95 là ngưỡng thử cục bộ, có thể đổi bằng `--p95-ms`. Mỗi yêu cầu có thời hạn 10 giây. Lỗi HTTP hoặc sai nội dung làm dừng sau đợt hiện tại và trả mã thoát khác 0. Vượt ngưỡng độ trễ cũng trả mã khác 0 sau phần phục hồi.

## Đồng bộ chung IP và HTTP 429

`POST /api/v1/attendance/sync-from-device` có hạn mức riêng theo IP trên từng tiến trình HRMS. `SYNC_RATE_LIMIT_MAX` mặc định là 1.200 yêu cầu mỗi phút, đủ cho 500 sự kiện và 500 lượt gửi lại trong cùng cửa sổ. Tất cả yêu cầu đến đường dẫn này, kể cả yêu cầu sai chữ ký, đều tính vào hạn mức trước khi kiểm tra chữ ký. Hạn mức API chung vẫn là 300 yêu cầu mỗi phút theo tài khoản có access token hợp lệ hoặc theo IP khi thiếu token hợp lệ. Các giới hạn riêng của đăng nhập và chatbot vẫn áp dụng.

Khi triển khai, cập nhật cả HRMS và attendance-service. Đặt `SYNC_RATE_LIMIT_MAX` là số nguyên dương trong môi trường backend hoặc tệp cấu hình Docker nếu muốn đổi hạn mức. Kiểm tra cấu hình proxy để IP mà backend nhận được đúng với nguồn gửi. Mỗi tiến trình lưu bộ đếm riêng. Khi tắt tạo chỉ mục tự động, cần tạo chỉ mục một phần theo định nghĩa trong `AttendanceOutbox.js` cho bản ghi đang bị giới hạn.

Khi nhận 429, dịch vụ chấm công giữ nguyên mã sự kiện và số lần thử lỗi, lưu `rate_limited=true` cùng `next_retry_at` trong MongoDB và dừng đợt gửi. Các worker kiểm tra thời hạn chung trước khi nhận việc tiếp. Yêu cầu đã gửi đi vẫn có thể nhận phản hồi. `Retry-After` chấp nhận số giây hoặc ngày giờ HTTP. Thời gian chờ nằm trong khoảng 1 giây đến 1 giờ, mặc định 60 giây nếu giá trị thiếu hoặc sai, cộng thêm ngẫu nhiên dưới 1 giây. Worker gửi lại từ lần quét tiếp theo khi đến hạn. Các phản hồi 429 liên tiếp không tự đẩy sự kiện vào hàng đợi lỗi vĩnh viễn.

Nếu 429 kéo dài, đối chiếu các bản ghi `status=failed` có `rate_limited=true`, thời gian chờ và tốc độ tăng của hàng đợi với hạn mức backend và proxy. Bài thử tải gửi trực tiếp và báo lỗi ngay sau đợt có 429. Bài kiểm tra tích hợp `test:attendance-sync` chủ động đặt hạn mức thấp, nạp lại worker rồi mô phỏng hết thời gian chờ để kiểm tra không mất hoặc nhân đôi sự kiện.

## Diễn tập phục hồi

1. Dừng nhận yêu cầu, tính SHA-256 trên BSON gốc theo thứ tự mã bản ghi cho từng collection và lưu cấu hình chỉ mục để đối chiếu. Tạm dừng dọn TTL ở cả hai MongoDB thử để các bản ghi ngắn hạn không biến mất giữa hai lần đọc.
2. Sao lưu bằng công cụ mã hóa của repo. Ghi thêm một lượt chấm công rồi dừng MongoDB nguồn. `backupAgeAtStopMs` tính từ lúc bắt đầu sao lưu đến trước lúc dừng nguồn. Bài thử kiểm tra mốc 15 phút với bản sao vừa tạo.
3. Dựng MongoDB mới và khôi phục. So khớp danh sách collection, số lượng, nội dung BSON và chỉ mục trước khi gửi yêu cầu mới. Tắt tự tạo collection và chỉ mục của Mongoose khi kiểm tra.
4. Đọc lại lịch sử, hỏi Agent và gửi lại sự kiện cũ. Xác nhận sự kiện phát sinh sau sao lưu còn thiếu, gửi lại từ bản giữ riêng trong bộ kiểm thử, kiểm tra gửi lặp và đối chiếu số bản ghi.
5. `restoreMs` đo riêng thao tác nạp bản sao. `recoveryWithChecksMs` tính từ lúc bắt đầu tạo MongoDB đích tới khi hoàn tất kiểm tra, với giới hạn 4 giờ.

Kết quả phụ thuộc cấu hình máy. Cần diễn tập riêng trên hạ tầng đích để xác nhận RPO và RTO thực tế, gồm lịch sao lưu, tải bản sao từ kho lưu trữ, quản lý khóa, khởi động lại dịch vụ và khả năng lấy lại các sự kiện sau sao lưu. Bộ thử này dùng Agent ngoại tuyến và dữ liệu chấm công có sẵn. Chưa đo suy luận khuôn mặt, Ollama, tải kéo dài hay việc sao lưu đồng thời với ghi dữ liệu.
