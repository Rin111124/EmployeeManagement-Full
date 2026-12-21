# Kiểm tra camera và chống giả mạo trên máy cục bộ

Dùng máy đã cài môi trường Python của `attendance/ai-service`, bộ InsightFace `buffalo_l` và mô hình ONNX PAD như dịch vụ AI. Từ thư mục gốc trên Windows, kiểm tra mô hình trước khi dùng camera.

```powershell
Set-Location attendance/ai-service
.\.venv\Scripts\python.exe camera_check.py
```

Nếu không có `--camera`, chương trình chỉ kiểm tra mô hình và thoát. Lệnh sau dùng thiết bị số 0. Thay số nếu máy có nhiều camera.

```powershell
.\.venv\Scripts\python.exe camera_check.py --camera 0 --scenario live --count 5
```

1. Chỉ thử khi người tham gia đồng ý. Chọn nơi không có người khác trong khung hình và đóng ứng dụng đang chiếm camera.
2. Đứng trước camera, nhìn thẳng, bảo đảm khuôn mặt đủ sáng. Nhấn Enter khi sẵn sàng cho từng lượt. Gõ `q` rồi Enter để dừng.
3. Mỗi lượt mở camera, bỏ qua vài khung hình đầu để chỉnh sáng, lấy một khung hình và giải phóng thiết bị. Ảnh và đặc trưng khuôn mặt chỉ được xử lý trong bộ nhớ. Công cụ không gọi API chấm công, không tạo chứng thực và không ghi ảnh ra đĩa.
4. Khi có dữ liệu được phép dùng, thử riêng với ảnh in (`--scenario print`) và hình phát lại trên màn hình (`--scenario replay`). Chọn đúng nhãn vì chương trình dựa vào nhãn để tính tỷ lệ sai.
5. Ghi riêng kết quả theo camera, ánh sáng, loại mẫu và phiên bản mô hình. Không ghi tên người tham gia.

| Kết quả | Ý nghĩa |
| --- | --- |
| `accepted` | Mẫu vượt ngưỡng PAD. Với ảnh in hoặc phát lại, đây là một lượt chấp nhận sai. |
| `rejected` | Mẫu không vượt ngưỡng PAD. Với người thật, đây là một lượt từ chối sai. |
| `invalid` | Không có đúng một khuôn mặt đạt các điều kiện trích xuất và chất lượng. Lượt này được đếm riêng và loại khỏi mẫu số. |

Thiếu mô hình, camera không hoạt động hoặc suy luận bị lỗi sẽ dừng phép thử. Công cụ dùng quy trình xử lý một khung hình của dịch vụ AI. Kết quả không đo khả năng đối chiếu danh tính, thử thách chuyển động hoặc độ chính xác chấm công đầu cuối. Không dùng vài lượt thử để quyết định ngưỡng vận hành.

## Kiểm thử không dùng camera

```powershell
.\.venv\Scripts\python.exe -m unittest test_ai_service.py test_camera_check.py
```

Các bài kiểm thử camera dùng thiết bị giả lập. Không có mẫu sinh trắc học thực trong bộ kiểm thử.
