# BankRM – Tra cứu MST (tiện ích Cốc Cốc)

Phiên bản 1.1.2 dùng masothue.com để tra thông tin doanh nghiệp theo mã số thuế.

## Cài đặt hoặc cập nhật

1. Lấy thư mục `extension/coccoc-mst` của bản mới. Nếu đã cài tiện ích, chép đè các tệp của thư mục đang dùng.
2. Mở `coccoc://extensions` và bật **Chế độ nhà phát triển**.
3. Bấm **Tải lại** trên tiện ích đã cài hoặc chọn **Tải tiện ích đã giải nén** và mở thư mục `coccoc-mst`.
4. Tải lại trang CRM trong Cốc Cốc.

## Sử dụng

- Trong hồ sơ doanh nghiệp, chọn **Tra cứu theo MST**. Tra hàng loạt từ danh sách **Khách hàng doanh nghiệp** bằng cách chọn hồ sơ và bấm **Tra cứu**.
- Nếu Mã Số Thuế yêu cầu xác minh, tiện ích đưa tab tra cứu lên trước. Hãy xác minh trực tiếp trên trang. Tiện ích chờ trang sẵn sàng trong tối đa 30 giây mỗi lượt. Sau khi xác minh, tiện ích điền MST vào ô tìm kiếm đang hiển thị và gửi bằng nút tìm của trang. Khi hết thời gian xác minh, tab vẫn mở để bạn hoàn tất rồi tra lại.
- Nếu nguồn từ chối truy cập hoặc giới hạn lượt tra, đợt tra cứu dừng và hiển thị lý do.
- Tiện ích kiểm tra mã số thuế và tên doanh nghiệp. CRM chỉ bổ sung các ô còn trống.

Nếu CRM dùng địa chỉ khác, thêm địa chỉ vào `content_scripts.matches` trong `manifest.json` rồi tải lại tiện ích.
