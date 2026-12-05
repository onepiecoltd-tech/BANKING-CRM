# Tiện ích tra cứu MST 1.1.14, luồng Lead Hunter

Giải nén ZIP. Mở `coccoc://extensions`, tạm tắt tiện ích tra MST cũ, bật **Chế độ nhà phát triển**, chọn **Tải tiện ích đã giải nén** và chọn thư mục `coccoc-mst`. Kiểm tra phiên bản 1.1.14 rồi tải lại tab CRM. Để quay về bản cũ, tắt tiện ích mới, bật lại tiện ích cũ và tải lại CRM.

Khi bấm **Tra cứu theo MST**, tiện ích mới gửi riêng MST vào tìm kiếm Cốc Cốc. Tiện ích mở hồ sơ masothue.com có URL khớp mã và chờ dữ liệu ổn định qua bốn lần đọc. Khi Cốc Cốc không trả liên kết phù hợp, tiện ích dùng biểu mẫu công khai trên masothue.com. CRM chỉ nhận dữ liệu từ hồ sơ masothue.com có MST và tên doanh nghiệp khớp. Mỗi lượt tối đa 90 giây, thêm tối đa 30 giây nếu cần xác minh. Khi trang yêu cầu xác minh, tiện ích chờ người dùng xử lý trực tiếp trong tối đa 30 giây rồi tiếp tục nếu trang đã sẵn sàng.

Trong danh sách KHDN, mở hồ sơ đầu tiên cần tra rồi bấm **Tra cứu theo MST**. CRM lưu hồ sơ và tiếp tục theo bộ lọc, thứ tự tại thời điểm bắt đầu. Đóng khung chi tiết vẫn tiếp tục. Tải lại hoặc rời trang KHDN sẽ kết thúc hàng đợi.

MST phải trùng hoàn toàn. Tên được chuẩn hóa dấu tiếng Việt, dấu câu, khoảng trắng và ba cụm CTY/Công ty, TNHH/Trách nhiệm hữu hạn, CP/Cổ phần. Hai tên đạt từ 80% nếu số ký tự cần thêm, bỏ hoặc thay để khớp không vượt quá 20% độ dài của tên dài hơn sau chuẩn hóa.

Nếu trang chủ vẫn đứng yên 6 giây sau khi bấm kính lúp, tiện ích kiểm tra kết quả ngay trong trang và trạng thái tải trước khi thử bấm thêm một lần.

Tiện ích hiện hướng dẫn ngay khi điền MST để có thể bấm kính lúp trực tiếp nếu trang đứng yên. Tiện ích tiếp tục theo dõi kết quả trong cùng lượt tra và tự trả hồ sơ khớp về CRM.

Tiện ích ưu tiên đúng nút gửi có biểu tượng kính lúp của Mã Số Thuế, kích hoạt biểu tượng trong nút và tự đọc hồ sơ khi trang trả kết quả.
