# Kế hoạch hạn chế ảnh và file bị bỏ rơi

## Trạng thái triển khai

- [x] Tạo migration và worker deletion outbox dùng chung.
- [x] Dọn an toàn key cũ khi thay avatar/ảnh hồ sơ và ảnh asset nhân viên.
- [x] Theo dõi pending upload chưa claim cho mọi presigned upload.
- [x] Dọn attachment khi xóa task; dọn avatar, ảnh tài sản và ảnh hồ sơ/attendance khi xóa hẳn nhân viên.
- [x] Xóa document theo cascade database và đưa mọi version vào deletion outbox.
- [x] Thêm lệnh inventory dry-run chỉ đọc MinIO; chỉ báo cáo mẫu orphan đủ 7 ngày, không tự xóa.
- [x] Bổ sung inventory Google Drive dry-run; nhận diện logical key, object thiếu key, metadata sai và key trùng; không tự xóa.
- [x] Review inventory MinIO; không có candidate đủ retention, không xóa file nào.

### Kết quả inventory MinIO dry-run (2026-11-30)

- Quét 65 object (9,371,568 bytes): 17 được tham chiếu, 48 chưa thấy tham chiếu.
- Lượt đầu dùng ngưỡng sơ bộ 7 ngày cho thấy 31 file cũ hơn ngưỡng; không file nào bị xóa.
- Sau khi áp dụng retention thận trọng 90 ngày (attendance dùng `auditRetentionDays`, hiện là 90), hiện có 0 object đủ tuổi để đề xuất xóa.
- Đã review 48 object chưa thấy tham chiếu: không xóa vì chưa đủ retention; theo dõi/quét lại ở lần inventory sau.
- Google Drive inventory chưa chạy được: môi trường local không có OAuth Client/refresh token và folder ID trong cấu hình database.

## Phương án chuyển Google Drive từ beta sang chuẩn

### Quyết định đề xuất

- Dùng một thư mục Google Drive mới, dành riêng cho Nexus ECM; không tái sử dụng thư mục beta làm nơi ghi file chuẩn. Provider không đọc, di chuyển hoặc xóa file beta nằm trực tiếp ở root; dữ liệu beta được archive/xử lý riêng khi cutover.
- Giữ thư mục beta ở trạng thái archive trong giai đoạn cutover. Chỉ dọn file có metadata do Nexus tạo, không xóa toàn bộ folder nếu folder có file thủ công.
- Không xóa database chỉ vì đổi folder Drive. Trước cutover phải chọn rõ một trong hai nhánh: giữ dữ liệu nghiệp vụ và chuyển các file còn được tham chiếu; hoặc reset cả dữ liệu beta cùng các tham chiếu file tương ứng.

### Cây thư mục Google Drive

Có thể chia thư mục con theo loại file. Đã chốt tạo các thư mục cố định dưới folder gốc `Nexus ECM`:

```text
Nexus ECM/
├── avatars/
├── employees/
│   ├── photos/
│   ├── documents/
│   ├── assets/
│   ├── face-samples/
│   └── pending-identity/
├── attendance/
│   ├── check-in/
│   ├── check-out/
│   ├── manual/
│   ├── approval/
│   ├── approval-evidence/
│   └── correction/
├── leave/
│   ├── documents/
│   └── evidence/
├── tasks/attachments/
├── documents/versions/
├── candidates/photos/
└── company/
    ├── brand/
    └── share/
```

- Không tạo thư mục riêng theo từng nhân viên/task; tránh số lượng folder tăng theo dữ liệu. Dùng UUID làm tên file như hiện nay.
- Ánh xạ logical key hiện tại sang folder loại file; giữ nguyên logical key lưu trong database. Ví dụ `attendance/{employeeId}/in/{uuid}.jpg` vào `attendance/check-in/`, còn `employees/{employeeId}/face/{uuid}.jpg` vào `employees/face-samples/`.
- Lưu `nexusFolderPath` và marker Nexus trên metadata folder để provider tìm đúng folder ID; cache mapping trong tiến trình. Khi tìm hoặc xóa object, xác định category từ logical key rồi giới hạn truy vấn vào đúng folder con.
- Folder layout chỉ giúp tổ chức. Quyền truy cập kế thừa từ folder gốc; ảnh face samples không cần ACL riêng.
- Key namespace mới hoặc chưa ánh xạ không được tự đẩy vào folder bất kỳ; trả lỗi có thể xử lý hoặc đưa vào `unclassified/` trong giai đoạn migration.

### Các bước triển khai

1. **Chuẩn hóa metadata và folder map cho file mới**: hoàn tất trong code; tạo cây folder loại file theo nhu cầu; mỗi object ghi `nexusManaged`, logical key đầy đủ, `nexusKeySha256`, category và phiên bản metadata trong `appProperties`.
2. **Bổ sung inventory Drive chỉ đọc**: hoàn tất trong code qua `pnpm --filter @nexus/api storage:inventory -- --google-drive`; chỉ quét file Nexus trong các folder con được đánh dấu; báo cáo `referenced`, `unreferenced`, object thiếu logical key, metadata mismatch, duplicate key, dung lượng và tuổi file. Không đọc file beta ở root, không sửa metadata và không xóa.
3. **Xử lý file beta hiện có**: không thuộc provider hoặc inventory mới. Nếu cần dữ liệu beta, xử lý riêng trong quyết định cutover; không đối chiếu hash, di chuyển hay xóa tự động.
4. **Chọn nhánh dữ liệu**:
   - Nếu cần giữ dữ liệu nghiệp vụ: copy các key đang được DB tham chiếu sang folder mới, ghi metadata chuẩn, kiểm tra size/hash và thử tải lại trước khi đổi folder cấu hình.
   - Nếu toàn bộ dữ liệu VPS/Drive là beta: backup DB và manifest file; reset các bản ghi beta hoặc các trường file tương ứng cùng lúc; sau đó bắt đầu trên folder mới sạch.
5. **Cutover VPS**: triển khai code trước, kết nối folder mới, upload/download một file kiểm tra, xác minh metadata và kiểm tra các màn avatar, attendance, document. Chỉ đổi storage provider sau khi bước kiểm tra đạt.
6. **Archive beta**: giữ folder beta nguyên trạng để rollback trong thời gian xác nhận. App mới không quét, di chuyển hoặc dọn file trong folder này. Chỉ xóa folder beta thủ công sau khi xác nhận dữ liệu không còn cần dùng và đã có backup.

### Trạng thái cutover hiện tại (2026-11-30)

- Code storage hygiene và Google Drive folder map đã build/typecheck ở workspace.
- Inventory MinIO local đã review; không có file đủ điều kiện xóa.
- Chưa kết nối Drive thật vì local DB chưa có thông tin OAuth và folder ID.
- Chưa deploy VPS: workspace hiện dùng database/MinIO local; SSH tới VPS bị từ chối vì môi trường không có phương thức xác thực được chấp nhận.
- Chưa chọn reset dữ liệu nghiệp vụ hay giữ/chuyển dữ liệu đang được tham chiếu. Không được đổi provider/cutover trước khi chốt nhánh này, cấu hình folder Nexus mới và kiểm tra backup/rollback.

### Điều kiện nghiệm thu

- Upload mới truy ngược được logical key từ Drive metadata.
- Inventory chỉ liệt kê file Nexus trong folder cấu hình, có phân trang và không làm lộ/quét file Drive ngoài folder.
- Mọi file DB còn tham chiếu đều tải được từ folder mới; hash và dung lượng khớp trước khi chuyển VPS.
- File beta không xác định được key không bao giờ được tự động xóa.
- Rollback có thể trỏ lại folder beta và khôi phục DB backup trong nhánh reset.

## Mục tiêu

- Mỗi object trong MinIO/Google Drive có vòng đời và bản ghi sở hữu rõ ràng.
- Khi thay thế hoặc xóa dữ liệu nghiệp vụ, file cũ được dọn an toàn.
- Upload thành công nhưng không được ghi nhận vào database sẽ tự hết hạn.
- Có công cụ quét dry-run để phát hiện file không còn được tham chiếu trước khi xóa thật.
- Không xóa nhầm ảnh chấm công, chứng từ, dữ liệu khuôn mặt hoặc phiên bản tài liệu còn thuộc thời hạn lưu trữ.

## Phát hiện hiện tại

### Đã có cơ chế dọn file

- Ảnh ứng viên khi thay hoặc xóa ứng viên.
- Logo và ảnh chia sẻ công ty khi thay hoặc xóa.
- Ảnh tài sản nhân viên khi thay ảnh.
- Xóa riêng tài liệu nhân viên, attachment của task, một số ảnh điều chỉnh/chứng minh chấm công.
- Ảnh khuôn mặt khi đăng ký lại hoặc purge dữ liệu khuôn mặt.

### Cần bổ sung hoặc rà soát

1. **Avatar tài khoản / ảnh hồ sơ nhân viên**
   - `UsersService.updateMyProfile` thay `avatarUrl`, `avatarPortraitUrl`, `avatarCropUrl` nhưng chưa xóa các key cũ.
   - `employee.photoUrl` có thể cùng trỏ tới một trong các ảnh avatar; phải kiểm tra tất cả tham chiếu trước khi xóa.
   - Key mới được tạo bằng UUID nên việc thay ảnh không ghi đè object cũ.

2. **Cập nhật ảnh nhân viên từ màn quản trị**
   - `EmployeesService.update` có thể thay `photoUrl`; cần dọn ảnh cũ sau khi cập nhật thành công.

3. **Xóa nhân viên vĩnh viễn**
   - Cần thu thập đầy đủ avatar của user, ảnh tài sản, ảnh chứng minh nghỉ phép và các mảng ảnh hiện có trước khi xóa cascade.
   - Không áp dụng việc xóa file cho thao tác cho thôi việc/soft delete nếu hồ sơ nghiệp vụ vẫn phải giữ.

4. **Đơn nghỉ phép**
   - Khi thay `documentUrl`, file document cũ chưa được dọn.
   - Ảnh chứng minh hiện là danh sách append tối đa 5 ảnh; phải có quy tắc rõ khi xóa ảnh, rút đơn hoặc hết hạn lưu trữ.

5. **Task/project và tài liệu phiên bản**
   - Xóa task có thể cascade `TaskAttachment` nhưng không đi qua `StorageService.remove`.
   - Xóa project chỉ đặt `Task.projectId` thành null; task và attachment vẫn còn nên không cần xóa file theo project.
   - Xóa document hoặc xóa phiên bản chưa có luồng dọn object tương ứng. Phiên bản tài liệu vẫn phải giữ nếu chính sách yêu cầu lịch sử.

6. **Upload presigned bị bỏ dở**
   - Avatar, employee document, candidate photo, task attachment và document version có thể upload xong nhưng người dùng đóng form trước khi lưu key vào database.

## Thiết kế mục tiêu

### 1. Chuẩn hóa tham chiếu file

Tạo một lớp/registry dùng chung để:

- chuẩn hóa object key, bỏ qua URL ngoài hệ thống và data URL;
- gom tất cả key đang được tham chiếu từ các bảng nghiệp vụ;
- phân loại `photos`, `documents`, `biometrics`, `attendance-audit`;
- kiểm tra key có còn được tham chiếu trước khi xóa;
- không xóa một key nếu cùng lúc được nhiều cột hoặc nhiều bản ghi sử dụng.

Danh sách tham chiếu tối thiểu gồm: avatar user, ảnh nhân viên, asset image, employee documents, face sample, attendance/session photos, correction/approval evidence, leave documents/evidence, candidate photo, task attachments, document versions, company logo/share image.

### 2. Dọn file cũ khi thay thế

Quy trình chuẩn cho mọi update ảnh/file:

1. Validate key mới thuộc đúng namespace và đã upload thành công.
2. Ghi cập nhật database trong transaction.
3. Tạo yêu cầu xóa cho key cũ nếu key cũ khác key mới.
4. Worker lấy yêu cầu xóa, kiểm tra lại key không còn tham chiếu.
5. Xóa qua `StorageService.remove` và ghi trạng thái thành công/thất bại.

Không xóa trực tiếp trước khi transaction database thành công. Nếu cập nhật database lỗi, file cũ phải còn nguyên.

### 3. Outbox/queue xóa file

Thêm bảng `StorageDeletionJob` hoặc outbox tương đương:

- `id`, `key`, `reason`, `status`, `attempts`, `availableAt`, `lastError`, `createdAt`, `completedAt`;
- unique hoặc dedup theo key đang chờ;
- worker retry với backoff;
- trước khi xóa luôn re-check database;
- giữ log audit tối thiểu cho key, nghiệp vụ nguồn và kết quả.

`StorageService.remove` nên trả kết quả thành công/thất bại có cấu trúc. Lỗi xóa không được làm rollback nghiệp vụ đã ghi nhận, nhưng phải tạo retry và cảnh báo vận hành.

### 4. Theo dõi upload chưa liên kết

Tạo `StorageUpload`/`PendingUpload` cho các presigned upload:

- key, loại file, owner/user, nghiệp vụ dự kiến, thời hạn claim, trạng thái;
- endpoint ghi nhận claim khi database nhận key;
- job dọn object chưa claim sau 24–48 giờ;
- chỉ áp dụng cho namespace do Nexus quản lý, không quét/xóa file ngoài hệ thống.

Đối với upload base64 được server tạo và ghi database ngay trong cùng luồng, không cần pending record; nếu transaction thất bại thì đưa key vừa tạo vào deletion outbox.

### 5. Quét orphan định kỳ

Tạo command/job có hai chế độ:

- `dry-run`: liệt kê key không có tham chiếu, nhóm theo namespace, tuổi, dung lượng và provider;
- `execute`: chỉ xóa key đã không được tham chiếu quá thời gian an toàn, ví dụ 7 ngày, và không thuộc allow-list bảo lưu.

Kết quả cần có tổng số file, dung lượng, key bị bỏ qua, lỗi và danh sách mẫu để kiểm tra. Với Google Drive, provider cần bổ sung API list object theo `nexusKeySha256`; với MinIO dùng listing hiện có. Không xóa object không có metadata/key hash mà chưa xác định chắc namespace.

## Phạm vi triển khai theo giai đoạn

### P0 — Chặn phát sinh mới

- Sửa thay avatar/ảnh hồ sơ và ảnh nhân viên để tạo deletion job cho key cũ.
- Sửa cập nhật asset, correction evidence, company image và các luồng đã có logic tương tự để dùng chung helper.
- Khi đổi `documentUrl`, tạo job xóa document cũ nếu không còn tham chiếu.
- Bổ sung kiểm tra key mới và tránh xóa nếu key cũ trùng với key mới.

### P1 — Dọn các luồng xóa

- Thu thập và dọn file trước/sau khi xóa vĩnh viễn nhân viên.
- Dọn attachment khi xóa task/project.
- Bổ sung endpoint/luồng xóa document, có quy tắc giữ hoặc xóa các version.
- Xác định chính sách cho ảnh leave: xóa ảnh bị gỡ khỏi danh sách, giữ trong thời hạn audit, hoặc chỉ xóa khi bản ghi hết hạn.

### P2 — Pending upload và worker

- Thêm bảng pending upload và deletion outbox.
- Tạo worker retry, backoff, lock chống chạy trùng.
- Gắn metric/log: số job chờ, thất bại, tuổi file lâu nhất, dung lượng pending.

### P3 — Quét và xử lý tồn đọng

- Chạy inventory dry-run trên MinIO và Google Drive.
- Đối chiếu database, xuất báo cáo theo namespace.
- Review thủ công các nhóm có rủi ro cao: `avatars/`, `employees/`, `face/`, `attendance/`, `documents/`.
- Xóa theo batch sau thời gian an toàn; lưu báo cáo key đã xóa.

## Migration và rollout an toàn

1. Backup database và metadata storage trước khi chạy inventory.
2. Deploy P0/P1 trước, chưa bật xóa orphan tự động.
3. Chạy dry-run nhiều lần để kiểm tra số lượng giảm và xác nhận không bỏ sót file đang dùng.
4. Bật deletion worker với retention tối thiểu 7 ngày cho pending/orphan.
5. Chỉ bật `execute` sau khi có báo cáo và người quản trị duyệt.
6. Theo dõi lỗi provider, retry queue và các màn hình avatar/tài liệu/chấm công sau rollout.

## Tiêu chí nghiệm thu

- Đổi avatar nhiều lần không làm tăng file không tham chiếu sau thời gian worker xử lý.
- Ảnh cũ chỉ bị xóa khi database đã trỏ sang ảnh mới và không còn tham chiếu khác.
- Đóng form sau khi upload nhưng chưa lưu không để lại file quá thời hạn pending.
- Xóa task/project/nhân viên/document không để lại attachment hoặc ảnh thuộc object đã xóa.
- Dry-run cho kết quả lặp lại ổn định, có thể giải thích từng nhóm file.
- Worker retry được lỗi tạm thời của MinIO/Google Drive mà không làm mất dữ liệu nghiệp vụ.
- Các file cần giữ theo lịch sử, audit hoặc retention policy không bị đưa vào danh sách xóa.

## Thứ tự ưu tiên đề xuất

1. Avatar và ảnh hồ sơ nhân viên.
2. Pending upload và deletion outbox dùng chung.
3. Xóa cascade task/project và nhân viên vĩnh viễn.
4. Leave document/evidence và document version policy.
5. Inventory dry-run rồi mới bật cleanup tự động.
