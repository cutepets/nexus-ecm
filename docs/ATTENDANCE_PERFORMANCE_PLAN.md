# Kế hoạch tối ưu quy trình chấm công

## Mục tiêu

- Điện thoại cấu hình yếu mở được màn hình chấm công và thấy hình camera sớm.
- Giảm JavaScript, request và phép tính không cần thiết trước và trong lúc chấm.
- Giữ nguyên nhận diện khuôn mặt, xác minh sống, ảnh audit và kiểm tra phía API.
- Đảm bảo web và API dùng cùng một quy tắc chọn điểm chấm.

## Quy tắc nghiệp vụ đã thống nhất

1. Trang chấm công yêu cầu GPS ngay khi mở để xác định điểm chấm dự kiến.
2. Nếu GPS nằm trong phạm vi điểm thuộc chi nhánh chính của nhân viên, ưu tiên điểm đó.
3. Nếu không có điểm chi nhánh chính nào khớp, chọn điểm trong phạm vi gần nhất ở chi nhánh khác đang hoạt động.
4. Nếu không điểm nào trong phạm vi, từ chối chấm tự động và báo khoảng cách tới điểm gần nhất.
5. API là nơi quyết định cuối cùng; chấm vào, chấm ra và luồng nhận diện dùng chung quy tắc.
6. Trong bước đầu, giữ phạm vi chi nhánh khác như hành vi hiện tại (mọi điểm đang hoạt động). Việc giới hạn theo phân công/ca làm là quyết định nghiệp vụ riêng, không trộn vào đợt tối ưu này.

## Bản đồ luồng hiện tại

```text
Mở trang chấm công
  ├─ yêu cầu GPS độ chính xác cao
  ├─ tải điểm chấm hợp lệ và tóm tắt chấm hôm nay
  └─ khi người dùng mở camera
       ├─ tải CheckScanner động
       ├─ lấy chính sách, mở camera và tải model
       ├─ nhận diện/liveness → API chấm vào hoặc chấm ra
       └─ sau 3 lần thất bại → dừng camera → biểu mẫu thủ công riêng
```

## Các bước triển khai

### 0. Map và lập baseline

- [x] Re-index GitNexus trên code hiện tại; 3.619 nodes, 9.796 edges, 164 clusters, 295 flows.
- [x] Map luồng page → GPS/điểm chấm → scanner → API → kết quả/thủ công.
- [ ] Đo lạnh trên một điện thoại cấu hình yếu: request và JS khi vào trang, thời gian thấy preview, thời gian model sẵn sàng, thời gian xác minh, CPU/jank và tỷ lệ thử lại.
- Thiết bị mục tiêu đề xuất: Android phổ thông cũ hoặc máy RAM 3–4 GB; kiểm tra thêm một máy tầm trung và một máy mạnh để phát hiện hồi quy.

### 1. Chuẩn hóa geofence và thứ tự chọn chi nhánh

- [x] Loại nhánh code không thể chạy tới sau nhánh geofence vô điều kiện.
- [x] Dùng một vòng lặp để tính khoảng cách, điểm gần nhất và điểm khớp trong bán kính; tránh sort + filter + map lặp lại.
- [x] Giữ quy tắc: điểm chi nhánh chính trong phạm vi trước; nếu không, điểm trong phạm vi gần nhất ở chi nhánh khác.
- [x] Cả chấm vào và chấm ra gọi cùng hàm; các luồng nhận diện chuyển tiếp qua hai caller này.
- [x] Đối chiếu thứ tự chọn điểm: web và API cùng ưu tiên điểm khớp thuộc chi nhánh chính, sau đó điểm gần nhất ở chi nhánh khác; nếu không điểm nào khớp, cả hai chọn điểm gần nhất để báo ngoài phạm vi.
- Phạm vi: thay đổi nghiệp vụ có impact HIGH do ảnh hưởng chấm vào/ra và luồng nhận diện; giữ nguyên GPS bắt buộc và cách xử lý ngoài phạm vi.

### 2. Giảm việc tải trước khi người dùng mở camera

- [x] Giữ GPS và danh sách điểm chấm tải ngay khi vào trang theo yêu cầu nghiệp vụ.
- [x] Giữ query tóm tắt trong `PersonalView` vì nội dung trang đang dùng dữ liệu này; scanner dùng cùng query key nên không phát sinh thêm request HTTP.
- [x] Chỉ tải danh sách nhân viên, ca làm và chi nhánh khi chọn lý do ngoại lệ cần các dữ liệu đó.
- [x] Chuyển `ManualAttendanceDialog` sang dynamic import và chỉ mount khi mở biểu mẫu thủ công.
- [x] Xác nhận trang và scanner dùng cùng query key `eligible-locations` theo cùng `employeeId`; React Query chia sẻ cache và request.
- Không trì hoãn summary tới lúc mở camera khi `PersonalView` vẫn cần summary để hiển thị trang; làm vậy không giảm request lúc tải trang.

### 3. Hiện preview camera trước khi model tải xong

- [x] Tách `cameraReady` khỏi `recognitionReady` trong hook camera; giữ `ready` tổng hợp để caller đăng ký khuôn mặt không đổi.
- [x] Gắn stream vào video và phát preview ngay sau khi camera mở, không chờ model tải xong.
- [x] Tải model song song; chỉ bắt đầu detect và cho phép gửi chấm khi camera, model và chính sách đều sẵn sàng.
- [x] Khi đang khởi động, hiển thị rõ trạng thái mở camera/tải model; lỗi GPS và camera có thông báo cùng nút thử lại.

### 4. Gỡ nhận diện chấm hộ khỏi luồng chấm công

- [x] Bỏ gợi ý/xác nhận chấm hộ và trạng thái borrowed mode trong scanner.
- [x] Gửi chấm vào/ra chỉ tới endpoint gắn với tài khoản đăng nhập.
- [x] Gỡ hai API 1:N `check-in/identify` và `check-out/identify`, logic truy vấn danh sách nhân viên và so khớp khuôn mặt toàn hệ thống.
- [x] Xác nhận API thường ghi đè `employeeId` bằng tài khoản đăng nhập và chỉ so embedding với hồ sơ của nhân viên đó.
- [x] Giữ luồng quản lý duyệt ngoại lệ thủ công và kiểm tra trùng khuôn mặt lúc đăng ký; đây không phải nhận diện chấm công 1:N.

### 5. Chỉ tải và chạy các model cần thiết

- [x] Nếu nhận diện khuôn mặt bị tắt, không import face-api và không tải model weights.
- [x] Luôn giữ detector, landmarks và descriptor cho xác minh; bỏ expression model khi chính sách không cần biểu cảm.
- [x] Chỉ tải expression model và chạy expression inference khi liveness bật; các chính sách liveness hiện tại đều dùng mức biểu cảm để xác nhận trạng thái trung tính.
- [x] Đo dung lượng model trong `public/models`: 7.323.661 byte weights nhị phân, cộng 38.299 byte manifests; expression weights chỉ tải khi chính sách liveness cần.
- [x] Xác nhận runtime dùng chung promise tải model, tránh tải trùng và cho phép thử lại khi tải lỗi.
- [x] Production server cục bộ trả `Cache-Control: public, max-age=31536000, immutable` cho `/models/v1/*`; URL version giúp cập nhật model không dùng nhầm cache cũ.
- [ ] Xác nhận CDN/proxy production không ghi đè header này sau triển khai.

### 6. Chế độ inference nhẹ cho điện thoại yếu

- [ ] Đo CPU và thời gian inference hiện tại trên máy mục tiêu.
- [x] Giới hạn nhịp detect chấm công tối đa 5 lần/giây; mỗi lượt được await trước khi lên lịch lượt kế tiếp.
- [ ] Thử detector input 320 thay cho 416 trên máy yếu; theo dõi tỷ lệ nhận diện và thời gian đạt kết quả.
- [x] Giữ nguyên độ phân giải camera và ảnh audit trong khi giảm nhịp inference.
- [ ] Chọn cấu hình mặc định sau khi so sánh nhận diện đúng, tỷ lệ thử lại, thời gian hoàn tất và CPU.

### 7. Tách component và dọn luồng

- [x] Tách phần hiển thị camera, overlay và nút điều khiển thành `AttendanceCameraView`; `CheckScanner` chuyển dữ liệu/trạng thái qua props.
- [x] Tách form gửi yêu cầu duyệt ngoại lệ sang `AttendanceReviewDialog`; chỉ tải/mount sau lần đầu người dùng mở form.
- [x] Giữ cấu trúc page hiện có: `PersonalView`/`CompanyView` tách theo vai trò và `AttendanceDayDialog` là component riêng.
- [x] Gỡ state/hàm overtime không còn dùng khỏi `CheckScanner`.
- [x] Rà ranh giới tải: tách pipeline nhận diện/kết quả khỏi scanner không tự giảm JavaScript ban đầu; hoãn việc này đến khi có số đo chứng minh lợi ích và có thể làm an toàn.

### 8. Đo lại và xác nhận

- [ ] So sánh cùng thiết bị, cùng mạng và cùng điều kiện cache với baseline; cần kết nối chiếc Android yếu để đo.
- [ ] Kiểm tra cold cache và warm cache trên Android.
- [ ] Chạy checklist GPS/chi nhánh, camera từ chối quyền, model lỗi, nhận diện thành công, ba lần thất bại và gửi thủ công trên thiết bị.
- [x] Ghi bundle từ production build: `/dashboard/absensi` 231 kB First Load JS; các route `/check-in` và `/check-out` lần lượt 104 kB.
- [x] Chạy web typecheck, lint và production build; model v1 trả HTTP 200 cùng cache header một năm trên production server cục bộ.
- [x] Chạy 3 suite API attendance mục tiêu: 11/11 tests pass.
- [x] Ghi kích thước chunk: scanner 26.594 byte; dialog duyệt ngoại lệ tải thêm 8.835 byte khi cần.
- [ ] Ghi số request, thời gian tới preview/recognition, CPU/jank và tỷ lệ thử lại trên thiết bị.
- [ ] Xác nhận CDN/proxy production giữ cache header sau deploy (chưa có URL production).
- [ ] Chỉ kết luận cấu hình detector sau khi so sánh độ chính xác, tỷ lệ thử lại, thời gian hoàn tất và CPU trên Android.
## Cách làm an toàn

- Làm theo từng bước, giữ từng thay đổi nhỏ và xem impact GitNexus trước khi sửa symbol.
- Sau mỗi bước, rà diff và chạy kiểm tra phù hợp với phạm vi thay đổi trước khi chuyển bước kế tiếp.
- Không giảm yêu cầu nhận diện/liveness chỉ để cải thiện tốc độ.
- Luồng chấm công chỉ đối chiếu với hồ sơ khuôn mặt của tài khoản đang đăng nhập; không tìm người thay thế trong hệ thống.
- Không tự đổi phạm vi chi nhánh được phép chấm; tách thành quyết định nghiệp vụ riêng nếu cần.

## Trạng thái hiện tại

- Bước 0: map GitNexus hoàn tất; baseline thiết bị thật chưa đo.
- Bước 1: hoàn tất; logic API gọn hơn và quy tắc chọn điểm đã được đối chiếu với web.
- Bước 2: hoàn tất; summary và GPS vẫn tải theo nhu cầu trang, còn dữ liệu ngoại lệ/dialog thủ công tải muộn.
- Bước 3: hoàn tất; preview không còn chờ model nhận diện.
- Bước 4: hoàn tất; gỡ hẳn nhận diện chấm hộ 1:N khỏi giao diện và API.
- Bước 5: hoàn tất phần code và xác nhận header trên server cục bộ; CDN/proxy production chờ URL deploy.
- Bước 6: giới hạn detect ở 5 FPS và giữ nguyên camera/ảnh audit; chưa chọn detector 320 hay đo CPU vì chưa chạy được trên Android thật.
- Bước 7: hoàn tất dọn code có lợi ích tải rõ ràng; form duyệt ngoại lệ lazy-load, scanner 26.594 byte và dialog thêm 8.835 byte khi cần. Chưa tách pipeline nhận diện chỉ để chia file khi chưa có lợi ích hiệu năng được đo.
- Bước 8: build/typecheck/lint và 11 test attendance mục tiêu đều đạt. Full API suite còn 2 suite/3 tests lỗi do mock cũ ở `employees.service.spec.ts` và `schedule-resolver.service.spec.ts`. Đo thiết bị, kịch bản camera thật và CDN production còn chờ thiết bị/URL tương ứng.
- Môi trường xác minh: người dùng có Android cấu hình yếu nhưng model/RAM chưa rõ; máy dev hiện không có `adb` nên chưa kết nối được thiết bị. Chưa có URL production.
