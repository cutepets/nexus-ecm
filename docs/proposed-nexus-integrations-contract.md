# Đề xuất cập nhật Contract: Nexus ECM Integrations (`proposed-nexus-integrations-contract.md`)

> **Mục đích:** Bản đề xuất cập nhật cho `C:\Dev2\contracts\nexus-integrations.md` (không chỉnh sửa trực tiếp file gốc trong `C:\Dev2\contracts\`; gửi `bot:claude` xem xét và đồng bộ khi chốt).
> **Nguồn code đối chiếu:** `apps/api/src/main.ts`, `apps/api/src/modules/integrations/integrations.controller.ts`, `apps/api/src/modules/integrations/integrations.service.ts`, `apps/api/src/modules/integrations/dto/integration.dto.ts`.
> **Global prefix:** `/api/v1`

---

## 1. Quản trị tích hợp (`/api/v1/integrations/api-keys`, JWT + RBAC)

| Method & Path                                                                   | Quyền RBAC           | Mô tả                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/integrations/api-keys`                                             | `integration:read`   | Liệt kê API key tích hợp (không trả plaintext `apiKey` hay `secretHash`)                                                                                                                                                                                                                                                                                                                                                                           |
| `POST /api/v1/integrations/api-keys`                                            | `integration:create` | Tạo API key có scope (`employees:read`, `branches:read`, `attendance:read`, `kpi-events:write`) và `branchIds` tùy chọn; plaintext `apiKey` chỉ trả **1 lần duy nhất**                                                                                                                                                                                                                                                                             |
| `DELETE /api/v1/integrations/api-keys/:id`                                      | `integration:delete` | Thu hồi API key (giữ dấu vết audit)                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /api/v1/integrations/api-keys/kpi-fields`                                  | `integration:read`   | Liệt kê các trường KPI động cấu hình cho `payload` của sự kiện KPI                                                                                                                                                                                                                                                                                                                                                                                 |
| `POST /api/v1/integrations/api-keys/kpi-fields`                                 | `integration:update` | Tạo trường KPI động (`NUMBER` \| `TEXT` \| `BOOLEAN`, `required`)                                                                                                                                                                                                                                                                                                                                                                                  |
| `DELETE /api/v1/integrations/api-keys/kpi-fields/:id`                           | `integration:update` | Xóa trường KPI động                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `GET /api/v1/integrations/api-keys/webhooks`                                    | `integration:read`   | Liệt kê outbound webhook subscription (không trả `secret` hay `secretCiphertext`)                                                                                                                                                                                                                                                                                                                                                                  |
| `POST /api/v1/integrations/api-keys/webhooks`                                   | `integration:update` | Đăng ký outbound webhook HTTPS công khai (chặn SSRF: HTTP, `localhost`, `.local`, `.internal`, `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `224.0.0.0/4+`, `::`, `::1`, `fc00::/7`, `fe80::/10`, `ff00::/8`, IPv4-mapped IPv6 `::ffff:*`); `secret` mã hóa AES-256-GCM lúc lưu và chỉ trả **1 lần duy nhất**                                                                   |
| `DELETE /api/v1/integrations/api-keys/webhooks/:id`                             | `integration:update` | Vô hiệu hóa outbound webhook subscription (`isActive = false`)                                                                                                                                                                                                                                                                                                                                                                                     |
| **`GET /api/v1/integrations/api-keys/webhooks/deliveries`** _(MỚI)_             | `integration:read`   | Liệt kê lịch sử gửi outbound webhook; hỗ trợ query `?status=PENDING\|DELIVERED\|DEAD_LETTER`, `?subscriptionId=`, và `?limit` (`pageSize`) từ `1..100` (mặc định `50`, **trần tối đa `100`** được giới hạn ở cả `QueryWebhookDeliveriesDto` và `listWebhookDeliveries`). Response **trả kèm trường `payload`** (chỉ dưới quyền `integration:read`) và `subscription: { id, url, isActive }`, **tuyệt đối không lộ `secret` / `secretCiphertext`**. |
| **`POST /api/v1/integrations/api-keys/webhooks/deliveries/:id/replay`** _(MỚI)_ | `integration:update` | Đưa một lượt gửi webhook ở trạng thái `DEAD_LETTER` quay về **`status = PENDING`** và **đặt lại `attempts = 0`** (`nextAttemptAt = now`, xóa `lastStatusCode`/`lastError`/`deliveredAt`), đồng thời ghi `AuditLog` (`entity: IntegrationWebhookDelivery`, `replayed: true`). Trả `404` nếu không tồn tại; trả `400` nếu trạng thái khác `DEAD_LETTER` hoặc webhook đích đã bị vô hiệu hóa.                                                         |

---

## 2. Dữ liệu & Event tích hợp (`/api/v1/integrations`, `x-api-key`)

- **Xác thực:** Header `x-api-key: nxs_<prefix>.<secret>` (so khớp SHA-256 bằng `timingSafeEqual`), kiểm tra chưa thu hồi, chưa hết hạn, đúng scope và `branchIds`.
- **Kill-switch toàn cục (`CompanySetting.integrationApiEnabled`):** Được kiểm tra trong `IntegrationsService.authenticate` **sau khi xác thực API key**, áp dụng chung cho cả **4 endpoint dữ liệu tích hợp** (`GET /api/v1/integrations/employees`, `GET /api/v1/integrations/branches`, `GET /api/v1/integrations/attendance`, `POST /api/v1/integrations/kpi-events`):
  - Nếu `CompanySetting` chưa có bản ghi (`null`) hoặc `integrationApiEnabled === true` → cho phép truy cập (giữ tương thích cho cài đặt cũ).
  - Nếu `integrationApiEnabled === false` → trả **`403 Forbidden`** với payload `{ "code": "INTEGRATION_API_DISABLED", "message": "API tích hợp đang bị tắt trong cài đặt hệ thống" }` (không dùng `503`).
  - API key sai/thiếu vẫn trả `401 Unauthorized` trước khi kiểm tra cờ này.

### Endpoints

- `GET /api/v1/integrations/employees` — scope `employees:read`, phân trang cursor (`cursor`, `limit <= 100`).
- `GET /api/v1/integrations/branches` — scope `branches:read`, giới hạn theo `branchIds`.
- `GET /api/v1/integrations/attendance` — scope `attendance:read`, lọc `from`, `to`, `cursor`, `limit`.
- `POST /api/v1/integrations/kpi-events` — scope `kpi-events:write`, yêu cầu header bắt buộc:
  - `x-api-key`: API key hợp lệ có scope `kpi-events:write` và quyền ghi cho `branchId`.
  - `idempotency-key`: chuỗi bắt buộc, độ dài `1..200` ký tự.

### Quy tắc Idempotency & Tính nguyên tử Outbox (`POST /api/v1/integrations/kpi-events`)

1. **Canonical JSON Request Hash:** Request body được chuẩn hóa bằng **canonical JSON** (sắp xếp thứ tự key object đệ quy, giữ nguyên thứ tự phần tử mảng) rồi băm `SHA-256`.
   - Cùng `(apiKeyId, endpoint="kpi-events", idempotencyKey)` + cùng `requestHash` → trả lại response đã lưu (`{ accepted: true, externalId }`) mà không tạo bản ghi hay webhook trùng.
   - Cùng `idempotencyKey` nhưng khác `requestHash` → trả `400 Bad Request`.
   - Khác `idempotencyKey` nhưng trùng `(apiKeyId, externalId)` → trả `{ accepted: true, externalId, duplicate: true }` và không xếp hàng webhook mới.
2. **KPI Outbox nguyên tử (Atomic Transaction):** Ba thao tác ghi `IntegrationKpiEvent`, `IntegrationIdempotencyRecord`, và `IntegrationWebhookDelivery` (`kpi.event.accepted`) được thực thi trong **cùng một `prisma.$transaction(...)`**. Nếu ghi `IntegrationWebhookDelivery` thất bại, toàn bộ transaction rollback sạch để lần retry kế tiếp của POS không bị replay giả làm mất outbound webhook.

---

## 3. Đặc tả Outbound Webhook: HMAC-SHA256, Retry/Backoff & Dead-Letter

### 3.1. Headers & Công thức ký HMAC-SHA256

Mỗi HTTP `POST` outbound tới `subscription.url` (timeout `10s`, `content-type: application/json`) gửi chính xác 4 header chuẩn của Nexus ECM:

| Header              | Giá trị                                                                                   |
| ------------------- | ----------------------------------------------------------------------------------------- |
| `x-nexus-event`     | Tên loại sự kiện, ví dụ `kpi.event.accepted`                                              |
| `x-nexus-delivery`  | Mã định danh duy nhất của bản ghi `IntegrationWebhookDelivery.id`                         |
| `x-nexus-timestamp` | Unix timestamp tính bằng giây (chuỗi số nguyên UTC, ví dụ `"1764590400"`)                 |
| `x-nexus-signature` | `sha256=<hex>`, trong đó `<hex> = HMAC_SHA256(secret, "${x-nexus-timestamp}.${rawBody}")` |

- `rawBody` là chuỗi JSON chính xác được gửi trong HTTP request body.
- Bên nhận (POS/KPI) bắt buộc xác minh chữ ký bằng so sánh hằng thời gian (`timingSafeEqual`) và kiểm tra cửa sổ thời gian của `x-nexus-timestamp` để chống replay.

### 3.2. Chính sách Retry, Exponential Backoff & Dead-Letter

- **Polling worker:** `IntegrationsService.processDueWebhooks()` chạy định kỳ mỗi `30s`, lấy tối đa `20` delivery `status = PENDING` có `nextAttemptAt <= now` thuộc subscription đang `isActive = true`.
- **Thành công (`2xx`):** cập nhật `status = DELIVERED`, `attempts += 1`, `lastStatusCode`, `lastError = null`, `deliveredAt = now`.
- **Thất bại (non-`2xx`, lỗi mạng hoặc timeout `10s`):**
  - `attempts = delivery.attempts + 1`
  - **Lần 1–4:** giữ `status = PENDING`, đặt `nextAttemptAt = now + 60_000 * 2^(attempts - 1)` → lịch giãn cách lần lượt **`60s` (1 phút), `120s` (2 phút), `240s` (4 phút), `480s` (8 phút)**.
  - **Lần 5 (`attempts >= 5`):** chuyển `status = DEAD_LETTER`, lưu `lastStatusCode`, `lastError` (tối đa 1000 ký tự), ghi `AuditLog` (`entity: IntegrationWebhookDelivery`, `after.status = "DEAD_LETTER"`), và ngừng tự động gửi lại.
- **Vận hành Dead-Letter:** Quản trị viên tra cứu qua `GET /api/v1/integrations/api-keys/webhooks/deliveries?status=DEAD_LETTER` (quyền `integration:read`, `?limit`/`pageSize` tối đa `100`, trả kèm `payload` sự kiện nhưng không trả `secret`/`secretCiphertext`) và gửi lại qua `POST /api/v1/integrations/api-keys/webhooks/deliveries/:id/replay` (quyền `integration:update`): hành động replay **đặt lại `attempts = 0` và `status = PENDING`** (`nextAttemptAt = now`, xóa `lastStatusCode`/`lastError`/`deliveredAt`, cho phép chu kỳ retry mới tối đa 5 lần theo lịch backoff chuẩn) và ghi `AuditLog`.

### 3.3. Giới hạn đã biết ở giai đoạn Pilot

- **Chạy đơn instance (Single Replica):** `IntegrationsService.processDueWebhooks()` hiện dùng cờ khóa trong bộ nhớ (`this.processing`) cho 1 tiến trình API. Nếu mở rộng sang nhiều replica API song song ở giai đoạn sau pilot, cần nâng cấp lên cơ chế claim/lock mức DB (`FOR UPDATE SKIP LOCKED` hoặc cột `lockedAt`).
