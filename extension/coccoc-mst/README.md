# Tiện ích tra cứu MST 1.1.19, luồng Lead Hunter

Giải nén ZIP. Mở `coccoc://extensions`, tạm tắt tiện ích tra MST cũ, bật **Chế độ nhà phát triển**, chọn **Tải tiện ích đã giải nén** và chọn thư mục `coccoc-mst`. Kiểm tra phiên bản 1.1.19 rồi tải lại tab CRM. Để quay về bản cũ, tắt tiện ích mới, bật lại tiện ích cũ và tải lại CRM.

Khi bấm **Tra cứu theo MST**, tiện ích mới gửi riêng MST vào tìm kiếm Cốc Cốc. Tiện ích mở hồ sơ masothue.com có URL khớp mã và chờ dữ liệu ổn định qua bốn lần đọc. Khi Cốc Cốc không trả liên kết phù hợp, tiện ích dùng biểu mẫu công khai trên masothue.com. CRM chỉ nhận dữ liệu từ hồ sơ masothue.com có MST và tên doanh nghiệp khớp. Mỗi lượt tối đa 90 giây, thêm tối đa 30 giây nếu cần xác minh. Khi trang yêu cầu xác minh, tiện ích chờ người dùng xử lý trực tiếp trong tối đa 30 giây rồi tiếp tục nếu trang đã sẵn sàng.

Trong danh sách KHDN, mở hồ sơ đầu tiên cần tra rồi bấm **Tra cứu theo MST**. CRM lưu hồ sơ và tiếp tục theo bộ lọc, thứ tự tại thời điểm bắt đầu. Đóng khung chi tiết vẫn tiếp tục. Tải lại hoặc rời trang KHDN sẽ kết thúc hàng đợi.

MST phải trùng hoàn toàn. Tên được chuẩn hóa dấu tiếng Việt, dấu câu, khoảng trắng và ba cụm CTY/Công ty, TNHH/Trách nhiệm hữu hạn, CP/Cổ phần. Hai tên đạt từ 80% nếu số ký tự cần thêm, bỏ hoặc thay để khớp không vượt quá 20% độ dài của tên dài hơn sau chuẩn hóa.

Tiện ích bấm nút gửi trước. Nếu trang vẫn đứng yên và đã tải xong, tiện ích thử lại một lần bằng biểu tượng bên trong nút. Thông báo cho biết đã điền MST, đã kích hoạt nút hay đã quan sát được sự kiện gửi biểu mẫu.

Khi MST trùng, quy tắc cũng nhận tên riêng chính xác sau khi bỏ tiền tố loại hình pháp lý và tên có thêm tiền tố ngành “Bột Giặt”. Tên doanh nghiệp lưu trong CRM không bị đổi.

Nếu biểu mẫu đã điền MST vẫn đứng yên 15 giây và tab đã tải xong, CRM ghi nhận lượt bỏ qua rồi tự tra MST tiếp theo.
