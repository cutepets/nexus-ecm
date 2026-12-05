# Kết nối Google Drive cá nhân

Nexus chỉ kết nối Drive bằng OAuth của tài khoản Google cá nhân. Chọn thư mục trong My Drive mà tài khoản đó có quyền tạo và xóa tệp.

## Chuẩn bị trong Google Cloud

1. Chọn hoặc tạo Google Cloud project và bật **Google Drive API**.
2. Cấu hình **OAuth consent screen** (hoặc **Google Auth Platform → Audience**):
   - **Quan trọng để tránh lỗi `invalid_grant` sau 7 ngày**: Nếu ứng dụng đang ở trạng thái **Testing**, Google sẽ **tự động hủy refresh token sau đúng 7 ngày (168 giờ)**.
   - Để dùng lâu dài trên production, bấm **Publish App** để chuyển trạng thái từ **Testing** sang **In production** (với tài khoản cá nhân dùng nội bộ, chỉ cần bấm xác nhận cảnh báo "unverified app" khi tự cấp quyền trên trình duyệt, không bắt buộc gửi Google xác minh công khai).
   - Nếu vẫn giữ chế độ **Testing**, phải thêm email Google sẽ kết nối vào danh sách **Test users** và chủ động kết nối lại trước mỗi 7 ngày.
3. Tạo OAuth Client ID loại **Web application**.
4. Trong **Authorized redirect URIs**, thêm chính xác URI hiển thị tại **Cài đặt → Lưu trữ → Tài khoản Google cá nhân**. Local mặc định là `http://localhost:4100/api/v1/settings/storage/google-drive/oauth/callback`; trên VPS dùng HTTPS và domain API công khai.
5. Sao chép folder ID của thư mục trong My Drive mà tài khoản OAuth có quyền ghi.

## Kết nối trong Nexus ECM

1. Mở **Cài đặt → Lưu trữ** bằng tài khoản có quyền `settings:update`.
2. Nhập folder ID, OAuth Client ID và Client Secret.
3. Bấm **Lưu và kết nối Google** rồi đăng nhập/chấp thuận quyền Drive trên trang Google.
4. Khi quay lại Nexus, hệ thống kiểm tra quyền đọc/ghi bằng cách tạo rồi xóa một tệp tạm. Chỉ sau khi kiểm tra thành công mới chọn được Google Drive làm nơi lưu.
5. Trên VPS, đặt `WEB_URL` là origin HTTPS của giao diện web (ví dụ `https://hr.example.com`) và `API_URL` là origin API được Google OAuth redirect URI sử dụng. Giữ `FACE_ENCRYPTION_KEY` ổn định để Nexus giải mã OAuth secret và refresh token đã mã hóa trong database.

Client Secret và refresh token được mã hóa trước khi lưu. OAuth state dùng một lần và hết hạn sau 10 phút. Không gửi Client Secret hoặc refresh token qua chat, log hay Git.

## Lỗi thường gặp

- **invalid_grant / Token has been expired or revoked**: thường xảy ra đúng 7 ngày sau lần kết nối nếu OAuth Consent Screen trên Google Cloud vẫn ở chế độ **Testing** (hoặc người dùng đã thu hồi quyền / đổi mật khẩu Google). Cách xử lý dứt điểm:
  1. Vào Google Cloud Console → **APIs & Services → OAuth consent screen** (hoặc **Google Auth Platform → Audience**), kiểm tra **Publishing status**. Nếu đang là **Testing**, bấm **Publish App** để chuyển sang **In production**.
  2. Vào Nexus ECM → **Cài đặt → Lưu trữ**, bấm **Kết nối lại**, đăng nhập đúng tài khoản Google sở hữu thư mục Drive (nếu Google hiện cảnh báo "Google hasn't verified this app", chọn **Advanced → Go to ... (unsafe)** vì đây là ứng dụng OAuth nội bộ của chính bạn), rồi chấp thuận quyền Drive.
  3. Sau khi kết nối lại thành công, nếu trong lúc gián đoạn có ảnh/tệp lưu tạm trên máy chủ (MinIO), bấm **Chuyển ảnh** / **Chuyển tệp** trong **Cài đặt → Lưu trữ** để đồng bộ lên Google Drive.
- **redirect_uri_mismatch**: URI trong Google Cloud không khớp chính xác giá trị Nexus hiển thị; kiểm tra scheme, domain, port và path.
- **access_denied / app not configured for users**: nếu consent screen đang ở Testing, thêm email cá nhân làm test user.
- **Google không trả refresh token**: thu hồi quyền Nexus ECM trong phần quyền ứng dụng của tài khoản Google rồi chọn kết nối lại để cấp quyền mới.
- **Folder not found / insufficient permissions**: kiểm tra folder ID thuộc đúng tài khoản đang đăng nhập và tài khoản có quyền tạo tệp trong thư mục.
- **Không truy cập được callback trên VPS**: đảm bảo API URL công khai có HTTPS, reverse proxy chuyển tiếp `/api/v1/settings/storage/google-drive/oauth/callback` đến API và biến `WEB_URL` trỏ về giao diện Nexus.
