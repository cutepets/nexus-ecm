# Nexus ECM - Tri thức agent (đóng gói 2026-12-07)

Nơi cô đọng tri thức riêng của dự án `nexus-ecm` khi tạm đóng chuyển sang `Petshop-Management-V2`. Khi quay lại làm `nexus-ecm`, đọc file này + `AGENTS.md` (gốc dự án) + `docs/AGENT-JOURNAL.md` + `C:\Dev2\_workspace\docs\NEXUS_ECM_ARCHITECTURE_AND_OPS.md`. Không giữ tri thức `nexus-ecm` trong memory/skill thường trực của các bot khi làm dự án khác.

## 1. Dự án & Cách chạy local (`3100` / `4100`)

- **Đường dẫn & Repo**: `C:\Dev2\projects\nexus-ecm` (`https://github.com/cutepets/nexus-ecm.git`, nhánh `main`, làm trực tiếp trên repo, không tạo worktree).
- **Stack monorepo (`pnpm` + Turborepo)**:
  - `apps/web`: Next.js 15 App Router — local **`http://localhost:3100`** (container `:3000`).
  - `apps/api`: NestJS 10 REST API (`/api/v1`) + Socket.IO — local **`http://localhost:4100`** (container `:4000`, Swagger `/api/docs` ở dev). Health: `GET http://localhost:4100/api/v1/health` & `/health/ready`.
  - `packages/database`: PostgreSQL 16 (`nexus-postgres`, local host port `5440`, DB test `nexus_ecm`, **110 migrations**).
  - `packages/shared` (`@nexus/shared`), `packages/config` (`@nexus/config`), Redis (`nexus-redis`: `6381`), S3/SeaweedFS (`nexus-minio`: `9000`/`9333`), MailHog (`nexus-mailhog`: `1025`/`8025`).
- **Lệnh Docker local**:
  - Toàn bộ stack: `docker compose -p nexus-ecm -f docker/docker-compose.yml up -d --build`
  - Rebuild lẻ web hoặc api (không kéo lại DB/Redis): `docker compose -p nexus-ecm -f docker/docker-compose.yml up -d --build --no-deps web` (hoặc `api`)
  - Mở khóa IP khẩn cấp qua CLI: `pnpm admin:unblock-ip --list` / `pnpm admin:unblock-ip <ip>`
- **Production VPS**: `160.191.89.92` (`https://hr.petshophanoi.com`), `/opt/nexus-ecm`, `docker/docker-compose.prod.yml`, DB `nexus-ecm-postgres`, RustFS `1.0.7`, Redis dùng chung `n8n-redis` DB index `1`. Quy trình deploy: `C:\Dev2\_workspace\rules\deploy-vps.md`; hạ tầng xem `C:\Dev2\_workspace\docs\NEXUS_ECM_ARCHITECTURE_AND_OPS.md` và `C:\Dev2\docs\ops\VPS_CONFIG.md`.
- **Kho lưu trữ kép Google Drive ↔ MinIO**: chỉ dùng OAuth tài khoản Google cá nhân (`In production`), fallback tự động sang MinIO/RustFS, giữ cố định `FACE_ENCRYPTION_KEY`. Xem `docs/GOOGLE_DRIVE_OAUTH_PERSONAL_SETUP.md` & `docs/GOOGLE_DRIVE_VPS_SETUP.md`.

## 2. Quy ước kỹ thuật & phân vai

- **An toàn DB & Git**: DB local là DB test; tuyệt đối không đụng DB/container VPS khi chưa được chủ nhân duyệt. Chỉ `git commit`, `git push`, `deploy` khi chủ nhân yêu cầu rõ ràng.
- **Quy tắc 30 phút & GitNexus**: kiểm tra `LastWriteTime >= 30 phút` trước khi sửa file bot khác làm; chạy `gitnexus_impact` trước khi đổi chữ ký/xóa symbol dùng chung; route tĩnh NestJS (`/me`, `/summary`, `/export`, ...) bắt buộc khai báo trước route động `/:id`.
- **RBAC (`PermissionsGuard`)**: **101 mã quyền** × `ALL | BRANCH | SELF`; đa vai trò gộp theo `max-rank`; `JwtStrategy` nạp lại quyền mỗi request; mọi quyền ghi mặc định yêu cầu `ALL` trừ allowlist tác nghiệp cấp `BRANCH` (khi dùng cho API cấu hình toàn công ty phải tự chặn `scope === 'ALL'` ở controller/service).
- **Giao diện**: tiếng Việt đơn ngữ (`PAYROLL_MESSAGES`), tên nút 1–3 từ, giữ nguyên `Cột in (X/15)` trong `localStorage`, không hiện `(Asia/Ho_Chi_Minh)` trên bản in.
- **Quy tắc vai bot riêng `nexus-ecm`** (đã chuyển từ thư mục bot về dự án): xem `docs/skills/nexus-ecm-backend.md`, `docs/skills/nexus-ecm-ui.md`, `docs/skills/nexus-ecm-hydrogen.md`.

## 3. Mô hình Bảng lương (đã nối API thật, bỏ `payroll-sketch` mock)

- **Hồ sơ lương & Chính sách FT/PT**: phân biệt lương cơ bản theo **Giờ** hoặc **Tháng** (`compensation.service.ts`), bộ tính phụ cấp thâm niên (`seniority-and-shift.util.ts`), tách cấu hình BHXH (`social-insurance`), phạt chấm công (`attendance-penalties`), và quỹ ân hạn đi muộn/về sớm theo tháng (`MONTHLY_POOL`, `EXCESS_ONLY`).
- **Luồng trạng thái phiếu lương**:
  - `DRAFT` (Dự tính) → `PENDING_CONFIRM` (Chốt phiếu, đóng băng snapshot) → `CONFIRMED` (Đã xác nhận: NV tự bấm `/me/:id/confirm` hoặc quản lý bấm thay `/employee-confirm` kèm lý do, hoặc tự xác nhận sau `autoConfirmDays` mặc định 3 ngày; nhắc định kỳ theo cấu hình) → `PAID` (Đã chi lẻ/hàng loạt + CSV ngân hàng).
  - **Ngoài luồng**: `DEBT` (Ghi nợ khi lương âm hoặc chi một phần `0 < paidAmount < netPay`; tự cộng/trừ `Nợ/Dư kỳ trước` vào phiếu `DRAFT` kỳ kế tiếp qua `computePreviousPeriodCarryover()`), `NOT_PAID` (Không thanh toán, bắt buộc lý do, `remainingDebtAmount = 0`). Mở lại (`/reopen`) ghi nhật ký và chặn `409` nếu kỳ sau đã chốt dựa vào carry-over.
- **Ứng lương, Khiếu nại & Báo cáo**:
  - `SalaryAdvance`: quản lý nhập thẳng (độc lập phiếu), cảnh báo khi vượt `maxSalaryAdvancePercent`, tự đồng bộ dòng `SALARY_ADVANCE` vào phiếu `DRAFT`, có sổ công nợ `/salary-advances/ledger` & `/me/ledger`.
  - **Khiếu nại (`PayslipDispute`)**: trao đổi nhiều lượt (`OPEN -> IN_PROGRESS -> RESOLVED -> CLOSED`); mở khiếu nại khi `PENDING_CONFIRM` tự đưa phiếu về `DRAFT`. Hỗ trợ nhật ký thay đổi phiếu, báo cáo quỹ lương, PDF mobile, đơn vị giờ thống nhất `h`.

## 4. Trạng thái hiện tại & Đợt 37+ file mới nhất (đã commit vào `8060a9b`)

- **Trạng thái Git**: working tree `main` **sạch** (`git status` clean); HEAD là **`8060a9b`** (`2026-12-07 15:55:51 +0700`, 39 file = 37 file code/migration/seed + `AGENTS.md`/`CLAUDE.md`). Lưu ý: lô "37 file chưa commit" nêu trong kế hoạch đóng dự án đã được commit thành `8060a9b` cùng chuỗi commit bảng lương & khuôn mặt ngay trước đó (`28b799a` → `c21e44d` → `adf8882` → `0d6b4a7` → `8060a9b`):
  - **Khuôn mặt (`28b799a`, `bfcc905`, `8060a9b`)**: nâng cấp nhận diện ArcFace 512d trên server (`arcface.service.ts` + ONNX `det_500m.onnx`, `w600k_mbf.onnx`), tách ngưỡng & báo rõ trùng khuôn mặt, mẫu đeo kính và avatar tạm từ ảnh mẫu (`enroll-scanner.tsx`, `face-enrollment-camera-view.tsx`).
  - **Quyền chấm công / duyệt ca (`ede1b61`, `bfcc905`, `8060a9b`)**: migration `#104`–`#110`, bắt buộc ảnh & giờ thiếu khi gửi phiếu duyệt (`work-approval-request-dialog.tsx`, `attendance-day-dialog.tsx`), quyền xem ảnh chấm công cho quản lý (`BRANCH`), chuyển làm thêm sang ca thủ công (`overtime-manual-schedule.spec.ts`), sửa phiếu duyệt lưu diff và gợi ý giờ chấm thật.
  - **Bảo mật IP / Khóa tài khoản (`8060a9b`)**: cập nhật `ip-security.service.ts`, `app-throttler.guard.ts`, `security.controller.ts`, `auth.service.ts`, `users.service.ts`, `security-access-settings.tsx`, `login/page.tsx` để mở khóa đăng nhập an toàn và chống chặn nhầm cửa hàng dùng chung IP.
  - **Bảng lương thật & QA (`c21e44d`, `adf8882`, `0d6b4a7`, `8060a9b`)**: hoàn thiện đầy đủ luồng bảng lương và sửa 3 lỗi QA (`computePreviousPeriodCarryover`, fallback `primaryBranchId` trong `branchIdsForPeriod`, format VND & thứ tự tin nhắn khiếu nại).

## 5. Việc còn mở (khi quay lại dự án)

- **Push & Deploy VPS**: các commit từ sau `898e765` (`ede1b61`..`8060a9b`, gồm migration `#105`–`#110` và model ONNX ArcFace) đang ở `main` local; chờ chủ nhân duyệt để push `github/main` và deploy VPS theo `C:\Dev2\_workspace\rules\deploy-vps.md` (dump PostgreSQL trước khi chạy migration).
- **Kiểm thử người thật & Pilot (`docs/DEV-NEXT.md`)**: chủ nhân tự kiểm tra luồng bảng lương mới, chấm công ArcFace, mở khóa đăng nhập; hoàn tất bằng chứng pilot & tích hợp POS/KPI qua `C:\Dev2\contracts\nexus-integrations.md`.
- **Dữ liệu test local & GeoIP**: DB local còn bộ dữ liệu QA cô lập `qa_test_*` tháng `2026-08`/`2026-09` (`qa.*@nexus.test`); `GEOIP_COUNTRY_FILTER_ENABLED` trên VPS đang tạm tắt chờ cấp phép GeoLite2 Country `.mmdb`.
