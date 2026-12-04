# Ma trận Test Nghiệm Thu Pilot Chấm Công (`nexus-ecm` — Bước 1)

- **Ngày cập nhật:** 2026-12-04
- **Worktree:** `C:\Dev2\.wt\nexus-carbon`
- **Nhánh:** `carbon/attendance-tests`
- **Base commit (`main`):** `16430e646e39a62a042379c2b8ab35f8954cd8f3`
- **Nguồn đối chiếu:** `docs/DEV-NEXT.md`, `docs/system-map.md`, `C:\Dev2\contracts\nexus-integrations.md`, `C:\Dev2\contracts\inventory.md`
- **Múi giờ chuẩn:** `Asia/Ho_Chi_Minh` (theo `docs/DEV-NEXT.md`)
- **Dữ liệu kiểm thử:** 100% dữ liệu giả cục bộ được nhúng trực tiếp trong các file `*.spec.ts` (không chứa dữ liệu sinh trắc học, mật khẩu, PII hay secret thật; không để lại file `.ts` không mang đuôi `*.spec.ts` trong `apps/api/`).

---

## 1. Audit hiện trạng test `*.spec.ts` sẵn có trên `main` (`16430e6`)

Trước khi bổ sung bộ test nghiệm thu Bước 1, `apps/api/src/` có **13 file `*.spec.ts`** (43 tests: 40 PASS, 3 FAIL do mock cũ trên `main`):

| File `*.spec.ts` sẵn có trên `main` | Phạm vi đã phủ | Trạng thái trên `main` | Khoảng trống (Gap) so với `docs/DEV-NEXT.md` & Contracts |
|---|---|---|---|
| `src/common/utils/company-time.spec.ts` | Helper múi giờ (`workDateInTimeZone`, `minutesInTimeZone`, `workDateFromIsoDate`) | PASS | Chỉ unit helper, chưa kiểm thử luồng API chấm công/bảng công dùng múi giờ |
| `src/common/utils/login-identifier.spec.ts` | Chuẩn hóa định danh đăng nhập | PASS | Ngoài phạm vi chấm công/POS |
| `src/core/config/production-security.spec.ts` | Kiểm tra biến môi trường bảo mật production | PASS | Ngoài phạm vi chấm công/POS |
| `src/core/storage/storage-cleanup.service.spec.ts` | Dọn tệp lưu trữ | PASS | Ngoài phạm vi chấm công/POS |
| `src/modules/attendance/embedding.util.spec.ts` | Khoảng cách vector embedding khuôn mặt | PASS | Chưa có test API `check-in`/`check-out`/liveness/camera policy |
| `src/modules/attendance/geofence.spec.ts` | Hàm toán `haversineMeters` (2 test) | PASS | Chưa có test API `resolveGeofence`, ưu tiên chi nhánh chính, sai số GPS > 200m, thiếu GPS, fallback từ chối quyền |
| `src/modules/attendance/schedule-resolver.service.spec.ts` | Thứ tự ưu tiên lịch (ROSTER → OVERRIDE → ASSIGNMENT) | **1 FAIL** (mock cũ thiếu `segments`) | Không kiểm thử tích hợp với chấm công/bảng công |
| `src/modules/attendance/schedules.service.spec.ts` | CRUD ca làm việc | PASS | Không kiểm thử OT, bù công, duyệt |
| `src/modules/attendance/work-roster.service.spec.ts` | `applyRange`, `bulkDelete`, `copyDay`, `upsertDay` | PASS | Chỉ phủ phân ca tháng |
| `src/modules/attendance/work-roster-flow.integration.spec.ts` | Sinh lịch ca gãy, tự động sinh tháng sau, 1 case duyệt `WRONG_SCHEDULE` | PASS | Thiếu toàn bộ luồng duyệt ngoại lệ khác (`GPS`, `Camera`, `OVERTIME`, `LATE_ARRIVAL`, `MISSED_PUNCH`, `NEEDS_MORE_INFO`, `cancelApproval`, RBAC, `approval-history`) |
| `src/modules/auth/auth.service.spec.ts` | Đăng nhập / refresh token | PASS | Ngoài phạm vi chấm công/POS |
| `src/modules/employees/employees.service.spec.ts` | Điều kiện xóa nhân viên | **2 FAIL** (mock cũ thiếu `employmentHistory.count`) | Ngoài phạm vi chấm công/POS |
| `src/modules/users/users.service.spec.ts` | Quản lý tài khoản người dùng | PASS | Ngoài phạm vi chấm công/POS |

### Tổng hợp Gap xác minh trên `main` (0% test trước Bước 1)
1. **Check-in / Check-out + Camera / Liveness / GPS:** Chưa có spec cho `AttendanceController` / `AttendanceService.checkIn` / `checkOut` / `checkPolicy` / `issueLivenessChallenge` / `manual-requests`.
2. **Approval workflow:** Chưa có spec cho `pending-approvals`, `NEEDS_MORE_INFO`, `cancelApproval`, `approval-history`, RBAC, đa ngoại lệ trong ngày.
3. **Overtime (OT):** Chưa có spec cho `overtimeEligibility`, ràng buộc `overtimeTriggerMinutes`, duyệt OT một phần, phản ánh OT vào bảng công.
4. **Missing punch / Bù công (`correction-requests` & `MISSED_PUNCH`):** Chưa có spec cho toàn bộ luồng tạo/sửa/duyệt bù công & kiểm tra hợp lệ mốc giờ.
5. **Timesheet recalculation & `kỳ LOCKED`:** Chưa có bất kỳ spec nào cho `TimesheetsController` / `TimesheetsService` (`DRAFT → REVIEW → LOCKED → reopen`, bảo vệ kỳ `LOCKED`, `recalculate`, miễn phạt đi muộn, ca điều chỉnh, dọn dòng thừa).
6. **POS / KPI Integration & Outbound Webhook:** Chưa có bất kỳ spec nào cho `IntegrationsController` / `IntegrationsService` (API key/scope/branch, cờ `integrationApiEnabled`, inbound KPI `Idempotency-Key` + `externalId`, **KPI outbox nguyên tử**, outbound HMAC-SHA256, SSRF, retry backoff, dead-letter).

---

## 2. Kết quả chạy kiểm chứng chốt cuối (sau hoàn tất 7/7 nhóm Webhook + OT 1.0x + kỳ LOCKED 409)

| Lệnh kiểm tra | Kết quả | Chi tiết |
|---|---|---|
| `pnpm --filter @nexus/api lint` | **PASS** (`exit 0`) | 0 lỗi, 0 cảnh báo |
| `pnpm --filter @nexus/api typecheck` | **PASS** (`exit 0`) | 0 lỗi TypeScript |
| `pnpm exec jest --runInBand src/modules/integrations/integrations.service.spec.ts src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **14 PASS / 0 FAIL (100% XANH)** | **Cả 7/7 mục Webhook & Outbox đã PASS 100%** (`TC-WH-04`, `TC-WH-05`, `TC-WH-08`, `TC-WH-11`, `TC-WH-12`, `TC-WH-13`, `TC-WH-14`) |
| `pnpm exec jest --runInBand src/__tests__/attendance-pilot-acceptance.spec.ts src/__tests__/pos-kpi-webhook-acceptance.spec.ts src/modules/integrations/integrations.service.spec.ts` | **32 PASS / 12 FAIL (ĐỎ)** | 44 test nghiệm thu & hồi quy (2/3 suites PASS; 12 ĐỎ chỉ còn ở vùng chấm công/bảng công & kỳ `LOCKED` `409` chờ verify trên nhánh của `codex`) |
| `pnpm exec jest --runInBand` (toàn bộ `apps/api`) | **72 PASS / 15 FAIL** (13/16 suites pass) | Gồm 12 ĐỎ chấm công/bảng công (`codex`) và 3 mock cũ sẵn có trên `main` (`employees.service.spec.ts`: 2, `schedule-resolver.service.spec.ts`: 1) |

### Kết quả GitNexus Upstream Impact Analysis (nhóm Webhook)

| Symbol | File | Direct callers | Affected processes | Risk | Hành động |
|---|---|---:|---:|---|---|
| `createKpiEvent` | `apps/api/src/modules/integrations/integrations.service.ts` | 0 | 0 | **LOW** | Đã sửa (`TC-WH-05`, `TC-WH-13`, `TC-WH-14`) |
| `queueWebhook` | `apps/api/src/modules/integrations/integrations.service.ts` | 1 (`createKpiEvent`) | 1 | **LOW** | Đã sửa (nhận `tx` client trong `$transaction`) |
| `assertWebhookUrl` | `apps/api/src/modules/integrations/integrations.service.ts` | 1 (`createWebhook`) | 0 | **LOW** | Đã sửa (`TC-WH-08`) |
| `IntegrationsService` | `apps/api/src/modules/integrations/integrations.service.ts` | 2 (`integrations.module.ts`, `integrations.controller.ts`) | 0 | **LOW** | Đã bổ sung `listWebhookDeliveries`, `replayWebhookDelivery` |
| `IntegrationAdminController` | `apps/api/src/modules/integrations/integrations.controller.ts` | 1 (`integrations.module.ts`) | 0 | **LOW** | Đã bổ sung `GET webhooks/deliveries` & `POST webhooks/deliveries/:id/replay` |
| **`authenticate`** | `apps/api/src/modules/integrations/integrations.service.ts` | **4** (`employees`, `branches`, `attendance`, `createKpiEvent`) | **4** nhóm luồng (`employees`, `branches`, `attendance`, `createKpiEvent`, tổng 24 execution flows trong `gitnexus context`) | **HIGH** | **ĐÃ ĐƯỢC `bot:claude` DUYỆT & ĐÃ SỬA** (`TC-WH-04`): kiểm tra `setting?.integrationApiEnabled === false` sau khi xác thực API key, ném `403 ForbiddenException({ code: 'INTEGRATION_API_DISABLED', ... })`, giữ nguyên chữ ký hàm và tương thích `null` setting |

---

## 3. Ma trận Test Nghiệm Thu Pilot (44 TC tự động)

### 3.1. Check-in / Check-out, Xác thực Camera & GPS (`attendance-pilot-acceptance.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-CHK-01` | Chính sách Camera / GPS | `GET /api/v1/attendance/check-policy` (`AttendanceController`) | User `emp-pilot-01` (`attendance:create`) | HTTP `200`, `requireGps: true`, `livenessMode: "TURN_HEAD"`, `faceRecognitionEnabled: true` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-CHK-02` | Check-in self-binding, liveness one-time nonce, chặn mở 2 phiên | `POST /api/v1/attendance/liveness-challenge`, `POST /api/v1/attendance/check-in` | `07:55 ICT`, embedding khớp `emp-pilot-01`, giả mạo `employeeId: emp-pilot-02`, GPS HN, replay liveness token, check-in lần 2 khi phiên 1 chưa ra | `201` gắn `emp-pilot-01`, `status: PRESENT`; replay token `400`; check-in trùng phiên mở `400` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-CHK-03` | Check-out, điều kiện OT theo `Asia/Ho_Chi_Minh`, tối đa 2 ca/ngày | `POST /api/v1/attendance/check-in`, `POST /api/v1/attendance/check-out` | Ca 1 `08:00–12:00 ICT`, Ca 2 `13:00–18:00 ICT` (dư 60p), thử ca 3 `18:30 ICT` | Ca 1 & Ca 2 `201`, check-out ca 2 báo `overtime: { canRequest: true, eligibleMinutes: 60 }`, ca 3 bị chặn `400` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-GPS-01` | Từ chối thiếu GPS, sai số > 200m, ngoài geofence | `POST /api/v1/attendance/check-in` (`resolveGeofence`) | (1) thiếu `lat/lng`; (2) `accuracyMeters: 250`; (3) `21.05, 105.88` | (1) `400`, (2) `400`, (3) `403` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-GPS-02` | Ưu tiên chi nhánh chính trong geofence | `POST /api/v1/attendance/check-in` (`resolveGeofence`) | Tọa độ `21.02868, 105.8542` (~20m tới HN chính r=100m, ~2m tới HCM phụ r=150m) | Chọn `loc-pilot-hn` (chi nhánh chính) dù điểm phụ gần hơn | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-CAM-01` | Nhận diện khuôn mặt bật/tắt & ảnh audit bắt buộc | `POST /api/v1/attendance/check-in` (`verify`) | (1) embedding sai khi bật nhận diện; (2) tắt nhận diện thiếu `photo` rồi có `photo` | (1) `401`; (2) thiếu ảnh `400`, có ảnh `201` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-CAM-02` | Fallback thủ công khi từ chối quyền Camera / GPS | `POST /api/v1/attendance/manual-requests` | (1) `GPS_PERMISSION_DENIED` thiếu `branchLocationId`; (2) `CAMERA_PERMISSION_DENIED` kèm ảnh placeholder + `branchLocationId` | (1) `400`; (2) `201`, `approvalStatus: PENDING`, tạo 1 `AttendanceSession` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-GPS-05` | `approval-requests` `CHECK_IN`/`CHECK_OUT` cho ngoại lệ GPS/Camera phải đồng bộ `AttendanceSession` | `POST /api/v1/attendance/approval-requests`, `PUT /api/v1/attendance/:id/review` | Gửi `CHECK_IN` (`08:00`) & `CHECK_OUT` (`17:00`) với `GPS_PERMISSION_DENIED` + `branchLocationId`, quản lý duyệt | Tạo đủ 1 `AttendanceSession` có `checkInLocationId` và `checkOutAt != null` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |

### 3.2. Quy trình duyệt (`attendance-pilot-acceptance.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-APR-01` | Chu trình duyệt + lịch sử bất biến | `GET /api/v1/attendance/pending-approvals`, `PUT /:id/review`, `GET /:id/approval-history` | `PENDING → NEEDS_MORE_INFO → APPROVED → cancelApproval → REJECTED` | Chuyển trạng thái đúng, `approval-history` đủ 4 bước | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-APR-02` | Phân quyền RBAC duyệt ngoại lệ | `POST /api/v1/attendance/manual-requests`, `GET /pending-approvals` | Nhân viên gửi hộ `emp-pilot-02`; nhân viên gọi danh sách chờ duyệt | Cả 2 trả `403 Forbidden` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-APR-05` | Bảo toàn mục ngoại lệ đã duyệt khi gửi thêm ngoại lệ mới trong cùng ngày | `POST /api/v1/attendance/approval-requests` | Đã có `LATE_ARRIVAL` `APPROVED`, nhân viên gửi tiếp `OVERTIME` | `approvalUpdate.items` giữ cả `LATE_ARRIVAL` lẫn `OVERTIME` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |

### 3.3. Làm thêm giờ — OT (`attendance-pilot-acceptance.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-OT-01` | Ràng buộc điều kiện xin OT | `POST /api/v1/attendance/approval-requests` (`OVERTIME`) | (1) trước check-out; (2) dư 10p < ngưỡng 15p; (3) xin 90p > 60p thực tế; (4) xin 60p hợp lệ | (1)(2)(3) `400`; (4) `201` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-OT-02` | Duyệt một phần số phút OT & phản ánh lên bảng công | `PUT /api/v1/attendance/:id/review`, `POST /api/v1/timesheets/:id/recalculate` | Dư 90p; duyệt thiếu `overtimeApprovedMinutes` (`400`); duyệt `60` phút; tính bảng công | `scheduledMinutes: 540`, `overtimeMinutes: 90`, `overtimeApprovedMinutes: 60`, `workedMinutes: 600` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-OT-03` | Hệ số OT ở bảng công giữ **`1.0x`** (không nhân `overtimeMultiplier = 1.5` vào `workUnits`) & chỉ cộng OT `APPROVED` | `POST /api/v1/timesheets/:id/recalculate` (`TimesheetsService.computeEntry`) | Cấu hình `overtimeMultiplier = 1.5`: ngày 1 dư 90p/duyệt 60p (`APPROVED`), ngày 2 `PENDING` 60p, ngày 3 `REJECTED` 60p (kiểm cả `DAILY` và `HOURLY`) | Ngày 1: `overtimeApprovedMinutes: 60`, `workUnits = 600/540` (`DAILY`) & `10h` (`HOURLY`, giữ `1.0x`); ngày 2 & 3: `overtimeApprovedMinutes: 0`, `workedMinutes: 540`, `workUnits: 1.0` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** *(chốt theo quyết định chủ nhân)* |

### 3.4. Bù công — Missing-Punch Correction (`attendance-pilot-acceptance.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-COR-01` | Luồng `correction-requests` đầy đủ | `POST/PUT /api/v1/attendance/correction-requests`, `PUT .../review`, `GET /:id/correction-requests` | Thiếu giờ (`400`) → tạo bù `17:00` → chặn trùng (`400`) → `NEEDS_MORE_INFO` → sửa → `APPROVED` | Cập nhật `AttendanceSession.checkOutAt`, lịch sử đủ 4 sự kiện | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-COR-02` | Bù công `MISSED_PUNCH` & mức phạt quên chấm trên bảng công | `POST /approval-requests`, `PUT /:id/review`, `POST /timesheets/:id/recalculate` | Xin bù `08:00–17:00 ICT`, duyệt với `missingPunchPenalty: 25000` | `workedMinutes: 540`, `missingPunch: false`, `missingPunchPenalty: 25000` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-COR-04` | Chặn `proposedCheckOut < proposedCheckIn` | `POST /api/v1/attendance/correction-requests` | `proposedCheckIn: 17:00 ICT`, `proposedCheckOut: 08:00 ICT` | Từ chối `400 Bad Request` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-COR-05` | Duyệt bù công ngày chưa có `Attendance` phải tính `status` (`LATE`/`PRESENT`) theo múi giờ công ty | `PUT /api/v1/attendance/correction-requests/:id/review` | Bù `09:30–17:00 ICT` cho ca `08:00–17:00` | `Attendance.status === "LATE"` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-COR-06` | Duyệt bù công ngày chưa có `Attendance` phải gắn ngược `attendanceId` | `PUT /api/v1/attendance/correction-requests/:id/review`, `GET /:id/correction-requests` | Duyệt đơn bù công có `attendanceId: null` ban đầu | `GET /:attendanceId/correction-requests` trả đơn đã duyệt | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |

### 3.5. Tính lại bảng công & Kỳ `LOCKED` (`attendance-pilot-acceptance.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-TS-01` | Vòng đời `DRAFT → REVIEW → LOCKED → reopen → DRAFT` | `POST /api/v1/timesheets`, `PUT .../(submit-review\|lock\|reopen)`, `POST .../recalculate` | Tạo kỳ, chuyển `REVIEW → LOCKED`, gọi `recalculate`, sau đó `reopen` có lý do rồi `recalculate` | Chặn `recalculate` khi `LOCKED` (`400`); mở lại được với lý do và tính lại (`201`) | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-TS-02` | Tính công ca gãy 2 khung & phạt đi muộn theo `Asia/Ho_Chi_Minh` | `POST /api/v1/timesheets/:id/recalculate`, `GET /:id/entries` | Ca gãy `08:00–12:00` & `13:30–17:30`, vào `08:15 ICT`, phạt `2000đ/phút` | `scheduledMinutes: 480`, `workedMinutes: 465`, `lateMinutes: 15`, `latePenalty: 30000` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-TS-03` | Bảo vệ đầy đủ cho **kỳ `LOCKED`** & kiểm tra điều kiện `reopen` + `AuditLog` | `PUT /api/v1/timesheets/:id/(lock\|reopen)`, `DELETE /api/v1/timesheets/:id`, `POST .../recalculate` | (1) Lock thẳng từ `DRAFT`; (2) `reopen` từ `DRAFT`; (3) `DELETE` khi `REVIEW`/`LOCKED`; (4) `recalculate` khi `LOCKED`; (5) `reopen` lý do < 5 ký tự; (6) `reopen` lý do hợp lệ | (1)–(5) đều trả `400`; (6) `200`, về `DRAFT`, xóa `lockedAt`, lưu `reopenedAt` & `reopenReason`, ghi `AuditLog` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |
| `TC-TS-04` | Không tính công phiên thủ công `PENDING` hoặc `REJECTED` | `POST /api/v1/timesheets/:id/recalculate` | Ngày `06/12` `REJECTED`, ngày `07/12` `PENDING` | Cả 2 ngày `workedMinutes: 0`, `workUnits: 0` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-TS-05` | Tôn trọng miễn phạt đi muộn (`latePenaltyWaived: true`) | `POST /api/v1/timesheets/:id/recalculate` | Đi muộn 30p nhưng `LATE_ARRIVAL` đã `APPROVED` (`latePenaltyWaived: true`) | `latePenalty: 0` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-TS-06` | Tôn trọng `manualWorkScheduleId` từ `PUT /attendance/:id/adjustment` | `PUT /api/v1/attendance/:id/adjustment`, `POST /api/v1/timesheets/:id/recalculate` | Đổi ca ngày `09/12` sang `Ca chiều 13:00–21:00`, chấm `13:00–21:00` | `scheduledMinutes: 480`, `workedMinutes: 480`, `lateMinutes: 0` | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-TS-07` | Dọn `TimesheetEntry` cũ khi lịch ca bị gỡ trước lúc tính lại | `POST /api/v1/timesheets/:id/recalculate` | Tính ngày `10/12`, gỡ phân công ca của nhân viên rồi `recalculate` lại | Không còn entry cũ của ngày `10/12` (`length: 0`) | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ)** |
| `TC-TS-08a` | Duyệt `correction-request` tạo lúc kỳ còn `OPEN` sau khi kỳ đã chuyển `LOCKED` phải trả **`409 Conflict`** | `PUT /api/v1/attendance/correction-requests/:id/review` | Tạo đơn bù công ngày `15/12` khi kỳ `15–16/12` còn `DRAFT` → khóa kỳ `LOCKED` → gọi `review` | HTTP **`409 Conflict`** | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ trên `main` — chờ verify trên nhánh `codex`)** |
| `TC-TS-08b` | Tạo mới (`POST`) và cập nhật (`PUT`) `correction-request` trên `workDate` thuộc kỳ `LOCKED` phải trả **`409 Conflict`** | `POST/PUT /api/v1/attendance/correction-requests` | Khóa kỳ `15–16/12` rồi `POST` đơn mới ngày `16/12` và `PUT` sửa đơn `PENDING` ngày `15/12` | Cả 2 trả HTTP **`409 Conflict`** | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ trên `main` — chờ verify trên nhánh `codex`)** |
| `TC-TS-08c` | `approval-requests`, `adjustment`, và `manual-requests` trên `workDate` thuộc kỳ `LOCKED` phải trả **`409 Conflict`** | `POST /approval-requests`, `PUT /:id/adjustment`, `POST /manual-requests` | Khóa kỳ `15–16/12`, thử gửi `approval-requests` (`16/12`), `adjustment` (`15/12`), `manual-requests` (`16/12`) | Cả 3 trả HTTP **`409 Conflict`** | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **FAIL (ĐỎ trên `main` — chờ verify trên nhánh `codex`)** |
| `TC-TS-08d` | Chấm công hằng ngày (`check-in`/`check-out`) của hôm nay (ngoài kỳ `LOCKED`) vẫn cho phép **`201`** | `POST /api/v1/attendance/check-in`, `POST /api/v1/attendance/check-out` | Hệ thống có kỳ `01–10/12` đang `LOCKED`, nhân viên check-in & check-out ngày `18/12` | Cả `check-in` và `check-out` trả HTTP **`201`** | `apps/api/src/__tests__/attendance-pilot-acceptance.spec.ts` | **PASS** |

### 3.6. POS / KPI Webhook & Tính nguyên tử KPI Outbox (`pos-kpi-webhook-acceptance.spec.ts` & `integrations.service.spec.ts`)

| Mã TC | Hạng mục | Endpoint / Module theo contract | Đầu vào giả | Kỳ vọng theo contract | File test tương ứng | Trạng thái hiện tại |
|---|---|---|---|---|---|---|
| `TC-WH-01` | API key, scope, giới hạn chi nhánh, thu hồi | `POST/GET/DELETE /api/v1/integrations/api-keys`, `/integrations/*` | Key scope `kpi-events:write`, giới hạn `branch-pilot-hn`; test thiếu key, sai scope, sai chi nhánh, sau thu hồi | Không lộ `apiKey`/`secretHash` ở `GET`; thiếu key `401`; sai scope/chi nhánh/đã thu hồi `403` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-02` | `Idempotency-Key`, schema KPI động, xếp hàng webhook | `POST /api/v1/integrations/api-keys/kpi-fields`, `POST /api/v1/integrations/kpi-events` | KPI field bắt buộc `customerCount: NUMBER`; thiếu/quá dài key, thiếu field, rồi gửi hợp lệ | Lỗi `400`; hợp lệ `201`, lưu `IntegrationKpiEvent`, tạo 1 `IntegrationWebhookDelivery` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-03` | Idempotency replay, xung đột payload, chống trùng `externalId` | `POST /api/v1/integrations/kpi-events` | (1) replay trùng key+body; (2) trùng key đổi `salesAmount`; (3) key mới trùng `externalId` | (1) trả response cũ, không tạo thêm event/webhook; (2) `400`; (3) `{ accepted: true, duplicate: true }` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-04` | Cờ tắt/bật `CompanySetting.integrationApiEnabled` trên **cả 4 điểm gọi** (`employees`, `branches`, `attendance`, `kpi-events`) | `GET /integrations/(employees\|branches\|attendance)`, `POST /integrations/kpi-events` (`authenticate`) | Test đủ `true` (cho phép), `null` (cho phép mặc định cũ), `false` (chặn), và key sai (`401` trước khi kiểm cờ) | `true`/`null` → `200`/`201`; `false` → **`403`** + `{ code: "INTEGRATION_API_DISABLED" }` trên cả 4 endpoint; key sai → `401` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** *(đã duyệt & sửa)* |
| `TC-WH-05` | Idempotency hash bất biến thứ tự key JSON | `POST /api/v1/integrations/kpi-events` (`createKpiEvent`) | Retry cùng `Idempotency-Key` với cùng nội dung nhưng đổi thứ tự key JSON | Chấp nhận replay `201` (không báo `400`) | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** *(đã sửa Bước 2)* |
| `TC-WH-06` | Mã hóa secret webhook (AES-256-GCM) & chặn HTTP/RFC1918 cơ bản | `POST/GET /api/v1/integrations/api-keys/webhooks` | Tạo HTTPS webhook; kiểm tra `GET`; thử `http://`, `localhost`, `127.0.0.1`, `10.x`, `192.168.x`, `172.16.x`, `.local` | Secret mã hóa lúc lưu, không lộ ở `GET`, URL cấm trả `400` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-07` | Ký outbound webhook HMAC-SHA256 & đánh dấu `DELIVERED` | `IntegrationsService.deliverWebhook` | Receiver giả trả `200`, kiểm tra `x-nexus-signature`, `x-nexus-timestamp`, `x-nexus-event`, `x-nexus-delivery` | Khớp `sha256=HMAC_SHA256(secret, "${timestamp}.${rawBody}")` bằng `timingSafeEqual`, chuyển `DELIVERED` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-08` | Chặn SSRF nâng cao (`169.254.169.254`, `0.0.0.0`, `[::1]`, `[::]`, `[fe80::1]`, `[fc00::1]`, `[::ffff:127.0.0.1]`, `[::ffff:169.254.169.254]`) | `POST /api/v1/integrations/api-keys/webhooks` (`assertWebhookUrl`) | Gửi cả 8 URL SSRF | Tất cả bị từ chối `400` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** *(đã sửa Bước 2)* |
| `TC-WH-09` | Retry exponential backoff (`60s, 120s, 240s, 480s`) & tự phục hồi | `IntegrationsService.processDueWebhooks` / `deliverWebhook` | Receiver trả `503` 2 lần rồi `200` lần 3 | Lần 1 `+60s`, lần 2 `+120s`, không bắn sớm, lần 3 `DELIVERED` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-10` | Chuyển `DEAD_LETTER` sau 5 lỗi liên tiếp + `AuditLog` | `IntegrationsService.processDueWebhooks` / `deliverWebhook` | Receiver trả `500` liên tiếp 5 lần | Chuyển `DEAD_LETTER`, ghi `AuditLog`, không poll lại | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** |
| `TC-WH-11` | API quản trị xem danh sách `DEAD_LETTER` (không lộ `secret`/`secretCiphertext`) | `GET /api/v1/integrations/api-keys/webhooks/deliveries?status=DEAD_LETTER` | Có 1 bản ghi `DEAD_LETTER` (`attempts: 5`, `lastStatusCode: 500`) | HTTP `200` trả danh sách bản ghi `DEAD_LETTER`, không lộ `secret` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** *(đã sửa Bước 2)* |
| `TC-WH-12` | API quản trị replay `DEAD_LETTER` về `PENDING` + ghi `AuditLog`, chặn non-`DEAD_LETTER` (`400`) & ID không tồn tại (`404`) | `POST /api/v1/integrations/api-keys/webhooks/deliveries/:id/replay` | Thử ID không tồn tại (`404`), trạng thái `DELIVERED` (`400`), và `DEAD_LETTER` (`201`) | `DEAD_LETTER` về `PENDING` (`attempts: 0`, xóa `lastError`) + ghi `AuditLog` | `apps/api/src/__tests__/pos-kpi-webhook-acceptance.spec.ts` | **PASS** *(đã sửa Bước 2)* |
| `TC-WH-13` | **Hồi quy KPI outbox nguyên tử:** Rollback `IntegrationKpiEvent` & `IntegrationIdempotencyRecord` khi ghi `IntegrationWebhookDelivery` lỗi | `IntegrationsService.createKpiEvent` (`integrations.service.ts`) | Giả lập `integrationWebhookDelivery.createMany` throw lỗi trong lượt gọi đầu | Ghi delivery nằm trong cùng `$transaction`; khi lỗi rollback sạch cả event (`0`) lẫn idempotency (`0`) | `apps/api/src/modules/integrations/integrations.service.spec.ts` | **PASS** *(đã sửa Bước 2)* |
| `TC-WH-14` | **Hồi quy KPI outbox nguyên tử:** Retry cùng `Idempotency-Key` sau lỗi delivery tạo mới đầy đủ outbound webhook | `IntegrationsService.createKpiEvent` (`integrations.service.ts`) | Lượt 1 lỗi ghi `IntegrationWebhookDelivery`; lượt 2 DB hồi phục và retry cùng `Idempotency-Key` | Lượt 2 ghi đủ `webhookDeliveries.length === 1` | `apps/api/src/modules/integrations/integrations.service.spec.ts` | **PASS** *(đã sửa Bước 2)* |

---

## 4. Bằng chứng riêng: Test hồi quy KPI outbox nguyên tử (`integrations.service.spec.ts`)

- **Worktree / Nhánh:** `C:\Dev2\.wt\nexus-carbon` · `carbon/attendance-tests` (base `16430e646e39a62a042379c2b8ab35f8954cd8f3`)
- **File test:** `apps/api/src/modules/integrations/integrations.service.spec.ts`
- **Lệnh chạy:** `cd apps/api; pnpm exec jest --runInBand src/modules/integrations/integrations.service.spec.ts`
- **Trạng thái sau Bước 2:** **PASS 2/2** sau khi đưa `this.queueWebhook("kpi.event.accepted", webhookPayload, tx)` vào bên trong `this.prisma.$transaction(...)` trong `IntegrationsService.createKpiEvent`.

---

## 5. Tổng hợp các Test còn ĐỎ & Quyết định đã chốt với `bot:claude`

### 5.1. Danh sách 12 Test ĐỎ còn lại trong 3 suite nghiệm thu mới (100% thuộc vùng sửa của `codex`)
- **Nhóm Webhook & Outbox (`pos-kpi-webhook-acceptance.spec.ts` + `integrations.service.spec.ts`):** **14/14 PASS (0 test ĐỎ — hoàn tất 7/7 mục webhook: `TC-WH-04`, `TC-WH-05`, `TC-WH-08`, `TC-WH-11`, `TC-WH-12`, `TC-WH-13`, `TC-WH-14`).**
- **Nhóm Chấm công, Bù công, Bảng công & Kỳ `LOCKED` (`attendance-pilot-acceptance.spec.ts` — 12 ĐỎ trên code `main`, sẵn sàng chạy verify trên `C:\Dev2\.wt\nexus-attendance-pilot` của `codex`):**
  1. `TC-GPS-05` (`attendance.service.ts:622-657`): `createApprovalRequest(CHECK_IN|CHECK_OUT)` không tạo/đồng bộ `AttendanceSession`.
  2. `TC-APR-05` (`attendance.service.ts:524-606`): `createApprovalRequest` ghi đè mất mục đã duyệt trước đó trong `approvalUpdate.items`.
  3. `TC-COR-04` (`attendance.service.ts:1736-1876`): `createCorrectionRequest`/`updateCorrectionRequest` không chặn `proposedCheckOut < proposedCheckIn`.
  4. `TC-COR-05` (`attendance.service.ts:1906-1950`): `reviewCorrectionRequest` gán cứng `status: "PRESENT"` thay vì tính `LATE`/`PRESENT` theo múi giờ công ty.
  5. `TC-COR-06` (`attendance.service.ts:1906-1959`): `reviewCorrectionRequest` không backfill `attendanceId` khi tạo mới `Attendance`.
  6. `TC-TS-04` (`timesheets.service.ts:86-94, 294-419`): `recalculate` tính công cả phiên thủ công `PENDING` và `REJECTED`.
  7. `TC-TS-05` (`timesheets.service.ts:349-405`): `computeEntry` bỏ qua `latePenaltyWaived` và `manualLatePenalty`.
  8. `TC-TS-06` (`timesheets.service.ts:167-184`): `recalculate` bỏ qua `attendance.manualWorkScheduleId`.
  9. `TC-TS-07` (`timesheets.service.ts:112-209`): `recalculate` không xóa `TimesheetEntry` cũ (stale) khi lịch bị gỡ.
  10. `TC-TS-08a` (`attendance.service.ts`): `PUT /correction-requests/:id/review` trên ngày thuộc kỳ `LOCKED` cần trả `409 Conflict`.
  11. `TC-TS-08b` (`attendance.service.ts`): `POST/PUT /correction-requests` trên ngày thuộc kỳ `LOCKED` cần trả `409 Conflict`.
  12. `TC-TS-08c` (`attendance.service.ts`): `POST /approval-requests`, `PUT /:id/adjustment`, `POST /manual-requests` trên ngày thuộc kỳ `LOCKED` cần trả `409 Conflict`.
  *(Ngoài ra trên `main` còn 3 test mock cũ ở `employees.service.spec.ts` [2] và `schedule-resolver.service.spec.ts` [1].)*

### 5.2. Các quyết định đã chốt với `bot:claude` & chủ nhân
1. **Đề xuất cập nhật Contract:** Đã hoàn thiện tại `docs/proposed-nexus-integrations-contract.md` (không sửa trực tiếp `C:\Dev2\contracts\nexus-integrations.md`), gồm `403 INTEGRATION_API_DISABLED` trên cả 4 điểm gọi, chuẩn 4 header HMAC, canonical JSON idempotency, KPI outbox nguyên tử, retry/backoff, dead-letter & replay.
2. **Hệ số tăng ca `overtimeMultiplier` (chủ nhân đã chốt):** Nhân ở bước tính lương; `TimesheetEntry.workUnits` **giữ `1.0x`** và chỉ cộng phần OT `APPROVED` (đã khóa bằng `TC-OT-03` **PASS**).
3. **Policy kỳ `LOCKED` (`bot:claude` đã chốt):** Trả **`409 Conflict`** khi tạo/cập nhật/duyệt `correction-requests`, `approval-requests`, `adjustment`, `manual-requests` trên ngày thuộc kỳ `LOCKED`; chấm công hằng ngày ngoài kỳ `LOCKED` vẫn `201` (đã khóa bằng `TC-TS-08a/b/c/d` và sửa `fakePrisma.timesheetPeriod.findMany` lọc đúng `where.status`).
4. **Đa replica `processDueWebhooks`:** Ghi nhận là giới hạn đã biết ở giai đoạn pilot (chạy 1 instance).
5. **Thiếu quyền `timesheet:*` (`packages/database/seed.ts`, `packages/shared`):** Giữ ngoài phạm vi ghi của nhánh này để `bot:claude`/`codex` xử lý.

---

## 6. Bằng chứng chạy trực tiếp trên Docker stack cục bộ (`http://localhost:3100` & `http://localhost:4100`)

- Đã chạy kiểm chứng trực tiếp lên Docker stack (`nexus-ecm-api-1`, `nexus-ecm-web-1`, `nexus-postgres`, `nexus-minio`, `nexus-redis`) với tài khoản dữ liệu giả `pilot_admin` / `pilot_emp` (`PILOT-LIVE-01`, chi nhánh `HN-DEMO`) và xác minh giao diện trên `http://localhost:3100/dashboard/absensi?mode=history` + `/dashboard/phe-duyet` (`0` console error).
- Kết quả chạy thật trên Docker: **8 PASS / 9 FAIL (ĐỎ)** trên 17 mục — tái hiện trực tiếp `LIVE-COR-04`, `LIVE-COR-05`, `LIVE-COR-06`, `LIVE-TS-RBAC` (`403 Missing permission: timesheet:create`), `LIVE-WH-04`, `LIVE-WH-05`, `LIVE-WH-08`, `LIVE-WH-11`, `LIVE-WH-12`.
- *(Script chạy thử tạm thời đã được chuyển ra thư mục scratch ngoài repo để bảo đảm `apps/api/` chỉ chứa 100% file `*.spec.ts` theo tiêu chí review.)*
