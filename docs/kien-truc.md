# nexus-ecm — Kiến trúc

Hệ thống nhân sự cung cấp xác thực và dữ liệu nhân viên cho Cutepets-SAPO qua API.

```mermaid
flowchart TD
  W[Web và Android] --> A[API NestJS]
  C[Cutepets-SAPO] --> I[integrations]
  I --> H[auth và employees]
  A --> H
  A --> T[attendance]
  A --> L[leave]
  T --> R[EffectiveAttendanceResolver]
  L -->|Đơn đã duyệt| R
  R --> P[Công hiệu lực và bảng lương]
```

## Điểm vào

- Giao diện nằm trong apps/web và apps/android. Trên web di động, kiểm tra ở 390 × 844, giữ Chấm công ở giữa thanh năm ô và lưu lựa chọn bốn ô còn lại theo người dùng.
- Trong apps/api/src/modules/, integrations/integrations.controller.ts tách quản lý khóa khỏi API liên thông. POST /api/v1/integrations/auth/verify xác thực tài khoản bằng kênh tích hợp có x-api-key. Các đường đọc employees, branches, attendance và payroll có phạm vi dữ liệu riêng.
- Kiểm tra auth, rbac và ngữ cảnh chi nhánh khi kết quả xem thử quyền khác tài khoản thật. Đối chiếu mô hình lưu trữ trong packages/database.

## Truy vết một ngày công

Attendance và AttendanceSession lưu lớp actual gồm lượt chấm và chỉnh sửa trực tiếp của quản trị viên. attendance/effective-attendance.resolver.ts dựng lớp effective cho từng ngày bằng cách áp dụng đơn APPROVED theo bốn nhóm độc lập gồm nghỉ phép, ca và chi nhánh, giờ vào ra, miễn phạt và tăng ca.

Khi bảng công sai, đối chiếu lượt gốc, ngày hiệu lực và trạng thái từng đơn trước khi xem kết quả tính lương. Thử hai đơn khác nhóm cùng ngày rồi thu hồi một đơn. Nhóm còn lại phải giữ hiệu lực.
