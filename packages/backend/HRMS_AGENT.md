# Hướng dẫn sử dụng trợ lý nhân sự HRMS

Mở mục Chatbot trên web ở `/chatbot` hoặc mở trợ lý trong ứng dụng Expo dành cho nhân viên. Tài khoản cần liên kết với hồ sơ nhân viên để xem báo cáo cá nhân và gửi đơn. Hai giao diện dùng cùng backend và tạo phiên hội thoại độc lập.

## Các luồng có thể thử

| Mục tiêu | Tin nhắn | Kết quả cần kiểm tra |
| --- | --- | --- |
| Đối soát công | “Tổng hợp công, phép và tăng ca của tôi tháng này” rồi “Còn tháng trước?” | Hai báo cáo cho hai tháng, cùng ba nguồn dữ liệu cá nhân |
| So sánh hai tháng | “So sánh công, phép và tăng ca của tôi tháng 1/2025 với tháng 12/2024” | Mỗi chỉ số hiển thị tháng đầu, tháng đối chiếu và mức tăng hoặc giảm |
| Hỏi tiếp về một chỉ số | Sau báo cáo tháng 1/2025, hỏi “Còn tăng ca thì sao?” rồi “So sánh với tháng trước” | Chỉ so sánh giờ tăng ca tháng 1/2025 với tháng 12/2024 |
| Rà soát việc cần xử lý | “Tôi cần xử lý gì tháng này?” rồi “Ngày nào thiếu giờ ra?” | Tách ngày đã có giải trình chờ duyệt khỏi ngày còn có thể soạn đơn |
| Bổ sung giờ ra | Chọn một ngày thiếu giờ ra trong báo cáo rồi nhập “17:35 vì quên quẹt thẻ” | Bản nháp ghi ngày và giờ Việt Nam. Sau xác nhận, quản lý nhận giải trình chờ duyệt |
| Nghỉ nửa ngày | “Tôi muốn xin nghỉ phép” rồi “Ngày mai vì việc gia đình” rồi “Đổi sang buổi sáng ngày kia” | Ngày mới, 0,5 ngày, buổi sáng, giữ lý do |
| Tăng ca | “Đăng ký tăng ca ngày mai” rồi “1,5 giờ vì kiểm kê” | Hỏi thêm số giờ và lý do khi thiếu |
| Kiến nghị | “Tạo đơn kiến nghị về bãi xe vì thiếu chỗ” rồi “Hủy bản nháp” | Không tạo kiến nghị |

Báo cáo công đếm bản ghi đã ra ca và đã xác minh hoặc duyệt. Phần nghỉ phép đếm đơn giao với kỳ báo cáo. Tăng ca hiển thị giờ đăng ký. Số giờ trả lương và số dư phép có cách tính riêng.

Nếu một tháng đang diễn ra, trợ lý so sánh từ ngày 1 đến cùng ngày ở cả hai tháng, tối đa đến ngày cuối của tháng ngắn hơn. Hai tháng đã kết thúc được so sánh trọn tháng. Mức thay đổi bằng giá trị tháng đầu trừ giá trị tháng đối chiếu. Một đơn nghỉ kéo dài qua hai tháng có thể xuất hiện ở cả hai kỳ.

“So sánh với tháng trước” dùng tháng liền trước kỳ đang xem. “Còn tháng trước?” vẫn mở báo cáo tháng trước tính từ hôm nay theo giờ Việt Nam. Khi đổi chủ đề, đổi phiên hoặc hết hạn, hãy nêu lại chỉ số và tháng cần xem. Mỗi câu hỏi đọc lại dữ liệu đang có. Việc xem báo cáo hoặc chọn ngày thiếu giờ ra chưa gửi đơn.

Bản nháp nghỉ nhiều ngày tính theo ngày lịch, bao gồm ngày đầu và ngày cuối. Hãy kiểm tra lại số ngày nếu khoảng nghỉ có ngày lễ hoặc cuối tuần. Đơn nửa ngày chỉ áp dụng cho một ngày. Kiểm tra trùng lịch hiện có áp dụng theo ngày. Giờ đề xuất cho giải trình thiếu giờ vào hoặc ra thuộc ngày đã chọn. Ca qua đêm cần được kiểm tra riêng.

## Kho quy định

1. Trên web, đăng nhập bằng HR hoặc Admin. Mở **Chatbot → Kho quy định**.
2. Chọn PDF có lớp chữ, DOCX hoặc TXT UTF-8. Giới hạn mỗi tệp là 5 MB, 150 trang PDF và 180.000 ký tự. Bản quét cần được nhận dạng chữ trước. Máy chủ chỉ lưu văn bản trích xuất và thông tin tài liệu.
3. Điền tên, mã, phiên bản, ngày hiệu lực và vai trò được đọc. Nếu nhập phòng ban, hãy dùng chính xác tên trong hồ sơ nhân viên. Chọn thêm Employee hoặc Manager nếu tài liệu dành cho các vai trò này.
4. Chọn **Xem trước nội dung**. Kiểm tra nhất là bảng, ngày tháng, số liệu và phạm vi chia sẻ. Người tạo bản xem trước có 15 phút để **Xác nhận công bố**. Mỗi mã chỉ có một phiên bản được công bố. Khi thay thế, xem trước bản mới rồi thu hồi bản cũ và công bố bản mới.
5. Hỏi “Quy định hỗ trợ gửi xe đạp mỗi quý” nếu tài liệu chứa chủ đề này. Hệ thống tìm theo từ khóa tiếng Việt có hoặc không dấu và trích tối đa ba đoạn có nguồn, phiên bản, ngày hiệu lực và trang PDF. Câu trả lời dùng nguyên văn để đối chiếu. Hệ thống chưa tìm kiếm theo vector hay đọc bảng dưới dạng dữ liệu có cấu trúc.

Tài liệu chưa đến ngày hiệu lực và bản đã thu hồi bị loại khỏi lượt tra cứu mới. Nội dung người dùng đã đọc hay lưu trong lịch sử trước đây vẫn có thể còn trên thiết bị. Kho mẫu chỉ bật khi chạy kiểm thử hoặc khi đặt `CHATBOT_DEMO_POLICIES=true` ngoài production.

Các API nằm dưới `/api/v1/chatbot/policies`. Dùng GET để liệt kê, POST `/preview` với multipart để xem trước, POST `/:id/publish` để công bố và POST `/:id/archive` để thu hồi. Hệ thống ghi nhật ký công bố và thu hồi.

## Báo cáo và cảnh báo

- Hỏi “Báo cáo quản trị tháng này” hoặc “Phân tích chấm công tháng 2/2025”. Agent so sánh với tháng liền trước, gồm số nhân viên vào làm, lượt đi muộn đã xác nhận, thiếu giờ ra, bản công chờ kiểm tra và giờ tăng ca đã duyệt. Tháng đang diễn ra được so cùng số ngày đã qua nếu tháng trước có đủ ngày.
- Manager xem phạm vi phòng ban hiện tại. HR và Admin xem toàn công ty và tổng lương gộp, tiền tăng ca của các phiếu đã chốt theo từng tháng. Khi chưa có phiếu đã chốt, hệ thống báo thiếu dữ liệu. Các chỉ số chưa tính tỷ lệ nghỉ việc vì hồ sơ chưa lưu ngày nghỉ việc đầy đủ.
- Hỏi “Cảnh báo quản trị” để xem chi tiết. Chuông trên web dùng `GET /api/v1/chatbot/alerts` khi mở ứng dụng, khi quay lại tab và mỗi 5 phút nếu tab đang hiển thị. Các cảnh báo gồm công cần rà soát, thiếu giờ ra, đi muộn từ 3 lần trong tháng, hợp đồng sắp hết hạn trong 30 ngày và đơn chờ duyệt. Dấu đã đọc và ẩn chỉ áp dụng trong phiên trình duyệt. Chưa có gửi email hoặc thông báo đẩy khi đóng web.

## Cấu hình và dữ liệu

- `CHATBOT_PROVIDER=offline` dùng các quy tắc và dữ liệu HRMS. Các luồng trong bảng hoạt động khi Ollama tắt.
- `CHATBOT_PROVIDER=ollama` dùng `OLLAMA_HOST` và `OLLAMA_MODEL` trong cấu hình backend. Khi câu hỏi báo cáo cá nhân chưa khớp quy tắc, bộ chọn công cụ gửi câu hỏi hiện tại và danh sách công cụ tới [API gọi công cụ của Ollama](https://docs.ollama.com/capabilities/tool-calling). Nếu mô hình không phản hồi hoặc trả lời sai định dạng, trợ lý yêu cầu người dùng nói rõ hơn. Các luồng hội thoại khác có thể dùng mô hình nội bộ để diễn đạt kết quả theo cấu hình sẵn có.
- Ba công cụ mới là `my_attendance`, `my_leave` và `my_overtime`. Chúng chỉ đọc dữ liệu của người đăng nhập. Backend xác định nhân viên và kỳ báo cáo. Mọi tham số do mô hình gửi kèm hoặc tên ngoài danh sách đều làm mất hiệu lực toàn bộ đề xuất.
- Máy chủ lưu tên công cụ, tháng và năm báo cáo cá nhân đang xem trong `HrAgentSession`. Phiên không lưu kết quả báo cáo. Bản nháp được mã hóa qua `cryptoVault`. Phạm vi gồm tài khoản, nhân viên, vai trò và mã cuộc trò chuyện. Phiên hết hiệu lực sau 15 phút không hoạt động. MongoDB dọn dữ liệu hết hạn bằng chỉ mục TTL. Khi triển khai, dùng cùng cấu hình khóa ứng dụng cho các bản sao backend và kiểm tra chỉ mục trên `expires_at`.
- Web lưu lịch sử trong `sessionStorage` theo tài khoản và vai trò. Thẻ xác nhận chỉ có trong bộ nhớ của trang. Sau khi tải lại trang, hãy yêu cầu soạn lại nếu cần thẻ mới.

## API và kiểm tra

`POST /api/v1/chatbot/ask` và `POST /api/v1/chatbot/stream` nhận `question`, `history` tùy chọn và `session_id` từ 1 đến 96 chữ cái ASCII, chữ số, dấu gạch dưới hoặc gạch ngang. Client cũ bỏ qua mã phiên sẽ dùng phiên mặc định. Trường `data.agent` trong kết quả hội thoại ghi cách chọn công cụ, tên công cụ và thời gian lựa chọn. Xem trạng thái ở `GET /api/v1/chatbot/status`.

Chỉ nút xác nhận gọi `POST /api/v1/chatbot/action/confirm` với `confirmation_token`. Sửa, hủy, đổi chủ đề hoặc hết hạn sẽ vô hiệu hóa xác nhận cũ. Backend nhận quyền xử lý một lần trước khi gọi dịch vụ nghiệp vụ. Nếu mất kết nối trong lúc gửi, kiểm tra danh sách đơn trước khi soạn lại. Nếu dịch vụ từ chối, hãy sửa nguyên nhân và tạo bản nháp mới. Các bước duyệt vẫn theo quy trình HRMS.

Chạy trong `packages/backend` để kiểm tra với MongoDB tạm. Kiểm thử giao thức Ollama dùng phản hồi giả lập.

```sh
node --test --test-concurrency=1 tests/chatbotPrivacyAndModes.test.js tests/hrAgent.test.js tests/hrInsights.test.js tests/employeeSelfService.test.js
```

Khi thử với mô hình nội bộ, dùng tài khoản thử, kiểm tra trạng thái `local_llm` và hỏi “Tình hình quẹt thẻ của tôi tháng này ra sao?”. Kiểm tra `data.agent.planner` và đối chiếu kết quả với bảng công cùng kỳ. Câu chữ, tốc độ và khả năng chọn đúng công cụ phụ thuộc mô hình triển khai.
