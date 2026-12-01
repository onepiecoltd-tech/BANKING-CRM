# BankRM – Tra cứu MST (tiện ích Cốc Cốc)

Tra người đại diện, địa chỉ, tình trạng, SĐT công khai theo MST ngay trong Cốc Cốc của bạn (không bị chặn như trình duyệt tự động).

## Cài đặt (1 lần)
1. Giải nén thư mục `coccoc-mst`.
2. Mở Cốc Cốc → gõ `coccoc://extensions` → bật **Chế độ nhà phát triển**.
3. Bấm **Tải tiện ích đã giải nén** → chọn thư mục `coccoc-mst`.
4. Mở CRM **bằng Cốc Cốc** (localhost / 127.0.0.1 / 103.226.250.21 / crm.craftbyte.asia), nhấn F5.

## Dùng
- Hồ sơ khách hàng → **Tra cứu theo MST**.
- Cài đặt → **Tra cứu hàng loạt** (nên chạy lô nhỏ 20–50).
- Chỉ điền ô còn trống; không ghi đè dữ liệu đã có; không lấy email.
- Nếu trang nguồn chặn/CAPTCHA, tiện ích dừng và mở tab để bạn xử lý — không cố vượt chặn.

## Khi CRM chạy ở địa chỉ khác
Thêm địa chỉ vào `content_scripts.matches` trong `manifest.json`, rồi bấm tải lại tiện ích.
