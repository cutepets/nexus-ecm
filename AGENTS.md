# Nexus ECM — AGENTS.md (Dev2 Standard <= 120 lines)

> Bản đồ mục lục gọn cho toàn đội AI Agent (chuẩn Linux Foundation `AGENTS.md`). Giữ file này `<= 120` dòng — tài liệu chi tiết đặt trong [`docs/INDEX.md`](docs/INDEX.md) và `C:\Dev2\_workspace\`.

## 1. Kiến trúc, Cổng Local & Điểm vào nhanh

- **Profile chuẩn:** `monorepo-nest-next` (`pnpm@9.12.0` + Turborepo; repo độc lập tại `C:\Dev2\projects\nexus-ecm`).
- **Dịch vụ & cổng local (DB local là DB test):**
  - `apps/web` (Next.js 15 App Router): `http://localhost:3100`
  - `apps/api` (NestJS 10 REST `/api/v1` + Socket.IO, Swagger `/api/docs`): `http://localhost:4100`
  - Hạ tầng Docker (`docker/docker-compose.yml`): PostgreSQL 16 `:5440` (`nexus_ecm`), Redis `:6381`, MinIO/SeaweedFS `:9000`/`:9333`, MailHog `:1025`/`:8025`.
  - **Production VPS (CẤM tự đụng):** alias SSH `nexus-ecm-vps` (`https://hr.petshophanoi.com`), `docker/docker-compose.prod.yml`.
- **Tài liệu sống (mở đúng file khi cần):**
  - Mục lục tài liệu: [`docs/INDEX.md`](docs/INDEX.md) | Tri thức nén mới nhất: [`docs/AGENT-KNOWLEDGE.md`](docs/AGENT-KNOWLEDGE.md)
  - Bản đồ hệ thống: [`docs/system-map.md`](docs/system-map.md) | Pilot đang mở: [`docs/DEV-NEXT.md`](docs/DEV-NEXT.md)
  - Contract tích hợp liên dự án: [`../../contracts/nexus-integrations.md`](../../contracts/nexus-integrations.md) & [`../../contracts/inventory.md`](../../contracts/inventory.md)
  - Quy chuẩn chung toàn đội: `C:\Dev2\_workspace\AGENTS.md`

## 2. Lệnh chuẩn Quality Gate (bắt buộc dùng đúng lệnh này)

- **Worker Gate (trước `worker_done`, an toàn chạy song song):** `pnpm run gate:fast` (`node scripts/quality-gate/gate-runner.mjs --mode fast`)
- **Coordinator Gate (tuần tự 1 lần trước bàn giao/duyệt):** `pnpm run gate:full` (`node scripts/quality-gate/gate-runner.mjs --mode full`)
- **Unit/Integration Test (100% Vitest v5):** `pnpm test` (`pnpm test:api` | `pnpm test:web`) | **E2E (Playwright):** `pnpm test:e2e`
- **Type-check:** `pnpm type-check` | **Build:** `pnpm build` | **Format/Lint (Biome v2.6):** `pnpm format` / `npx biome check .`
- **Mở khóa IP khẩn cấp local:** `pnpm admin:unblock-ip --list` / `pnpm admin:unblock-ip <ip>`

## 3. Quy trình làm việc chuẩn & Luật bất biến `nexus-ecm`

1. **Đọc phạm vi trước khi sửa:** Đọc brief + `docs/AGENT-KNOWLEDGE.md`; giữ thay đổi trong `C:\Dev2\projects\nexus-ecm`, không chạm repo/worker khác.
2. **An toàn biểu tượng dùng chung (GitNexus):** Chạy `gitnexus_impact({ target, direction: "upstream" })` trước khi đổi chữ ký hoặc xóa shared symbol; dừng và cảnh báo nếu `HIGH`/`CRITICAL`. Trước commit chạy `gitnexus_detect_changes()`.
3. **Luật bất biến bắt buộc:**
   - Không import source code từ sibling apps (`Petshop-Management-V2`, `Webhook-BullMQ`), không dùng chung DB/Redis trực tiếp; nội bộ dùng workspace alias (`@nexus/*`, cấm `../../packages/*`).
   - Bảo mật & dữ liệu: chỉ dùng dữ liệu demo tổng hợp (cấm sinh trắc học/thông tin thật trong seed/test/doc); không viết lại migration đã áp dụng; cấm `$queryRawUnsafe` và nội suy SQL; route tĩnh NestJS (`/me`, `/summary`, `/export`) khai báo trước `/:id`.
   - Giao diện: tiếng Việt đơn ngữ, tiêu đề/nhãn/nút gọn rõ, bỏ chữ giải thích thừa trừ khi Chủ nhân yêu cầu.
   - Chất lượng: không bật `continue-on-error: true` ở job CI bắt buộc; cấm `--no-verify`; cấm sửa/xóa test để lách lỗi.
4. **Kiểm chứng & Vệ sinh tài liệu:**
   - Worker chạy `gate:fast` PASS trước `worker_done`; báo cáo `<= 15` dòng và luôn ghi `context ~Nk` (ngưỡng `100k` chuẩn bị bàn giao, `150k` mở phiên mới).
   - Cuối chặng lớn: cập nhật `docs/AGENT-KNOWLEDGE.md`, chuyển tài liệu/báo cáo cũ vào `_archive/` (không xóa), chạy `node scripts/quality-gate/doc-hygiene.mjs --audit .`.

## 4. Owner Gate — Phân quyền quyết định (Ai duyệt gì?)

### A. Bắt buộc Chủ nhân duyệt trước khi làm (Hard / Owner Gate — Tầng 3)

**CẤM tự thực thi**; phải chuyển Coordinator mở phiếu `Needs you`:

1. **Push / Merge / Release:** `git push`, merge vào `main`, tạo release tag, `gh pr merge`.
2. **Deploy & Production:** Chạy `deploy.*`, `ssh`/`scp`/`rsync` VPS prod (alias SSH `nexus-ecm-vps`), `docker compose -f docker/docker-compose.prod.yml`, kết nối DB prod hoặc `prisma migrate deploy`.
3. **Phá hủy DB & Schema lớn:** Migration/SQL có `DROP`/`TRUNCATE`/`DELETE FROM` không `WHERE`, `prisma migrate reset`, `--force-reset`/`--accept-data-loss`, hoặc đổi RLS/phân tách quyền dữ liệu.
4. **Xóa file & Xóa tài liệu:** Mọi thao tác xóa file/tài liệu/archive (`rm`, `del`, `Remove-Item`, `git rm`) — luôn Archive trước, chỉ xóa sau khi Chủ nhân duyệt.
5. **Sửa Protected Paths:** `AGENTS.md`, `**/auth/**`, `*tenant*`, `prisma/schema.prisma`, `**/migrations/**`, `contracts/**`, `deploy/**`, `docker-compose.prod*`, `.env*` (trừ `.env.example`), `.github/**`, `.husky/**`, `.claude/settings*`, `scripts/quality-gate/**`, `.semgrep/**`, `.gitleaks.toml`, `mcp.json`.
6. **Kiến trúc, Bảo mật & Chi phí:** Đổi Auth/JWT/RBAC/IP security, nâng major dependency có breaking change, tắt rule bảo mật, hoặc phát sinh chi phí ngoài.

**Chỉ commit, push hoặc deploy khi Chủ nhân yêu cầu.** Từ 2026-12-22 không còn hook chặn và không còn phiếu duyệt: Chủ nhân đã yêu cầu hoặc duyệt trên item thì làm luôn. Vẫn cấm `--no-verify`.

Deploy VPS: làm theo `C:\Dev2\_workspace\rules\deploy-vps.md`.

### B. AI Review chéo tự duyệt được (AI Gate — Tầng 0–2)

Đội AI tự hoàn tất và báo tóm tắt cuối chặng với: sửa bug trong phạm vi giao, chỉnh format/lint/type, triển khai UI/tính năng theo kế hoạch đã duyệt, refactor nội bộ không đổi contract API (`gitnexus_impact` LOW/MEDIUM), thêm/sửa test, migration cộng thêm trên DB local test — **với điều kiện** `gate:fast` & `gate:full` PASS 100% **VÀ** qua 1 vòng AI Diff Review chéo không còn lỗi `P0`/`P1`.

## 5. Chuẩn câu hỏi `Needs you` (tối đa 6 dòng, luôn có Khuyến nghị)

- Worker không hỏi trực tiếp Chủ nhân — gửi về Coordinator gom theo nhịp chặng (`<= 1–2` lần/chặng lớn).
- Mọi phiếu `Needs you` bắt buộc `<= 6` dòng, ngôn ngữ đời thường, đặt PA khuyến nghị đầu tiên và kết bằng câu hỏi chốt `?`:

```text
[Needs you | Rủi ro: CAO | Chủ đề: <DB / Push / Protected Paths / Xóa file>]
Bối cảnh: <1-2 câu đời thường nêu rõ việc cần quyết và lý do>
Rủi ro: <1 câu ngắn nêu hậu quả nếu làm không kiểm soát>
PA A (Khuyến nghị): <phương án tối ưu> — vì <1 câu lý do>.
PA B: <phương án thay thế> | Kiểm chứng: <gate:full PASS / AI Diff Review PASS>.
Chủ nhân chốt chọn PA A hay PA B để đội triển khai tiếp?
```

## GitNexus

Luật dùng chung: `C:\Dev2\_workspace\rules\gitnexus.md`. Tên repo khi gọi công cụ: `nexus-ecm`.

## Nguyên tắc làm việc cho agent (rút từ karpathy-skills, bản rút gọn)

Việc nhỏ (sửa nhãn, nút, cấu hình đã rõ) bỏ qua mục 1 và 4, làm thẳng.

1. **Nghĩ trước khi code**: nêu giả định. Yêu cầu có nhiều cách hiểu hoặc mơ hồ thì dừng và hỏi, không tự chọn thầm. Có cách đơn giản hơn thì nói.
2. **Đơn giản trước**: chỉ làm đúng việc được giao. Không thêm tính năng, cấu hình, lớp trừu tượng cho code dùng một lần, không bắt lỗi cho tình huống không thể xảy ra.
3. **Sửa đúng chỗ**: mỗi dòng đổi phải truy về yêu cầu. Không "cải thiện" code, comment, format kế bên; theo style cũ. Thấy code chết hoặc lỗi không liên quan thì báo, không xóa. Chỉ dọn phần do mình làm thừa.
4. **Mục tiêu kiểm chứng được**: sửa lỗi thì viết test (hoặc lệnh) tái hiện trước, rồi làm cho pass; tính năng thì nêu tiêu chí xong. Việc nhiều bước ghi kế hoạch ngắn "bước -> cách kiểm tra".
5. **Chỉ commit file của mình**: `git add` đúng file của việc đang làm. Thấy file bẩn của bot khác thì báo, không gộp vào commit.
6. **Báo cáo có bằng chứng**: nêu lệnh kiểm chứng đã chạy và kết quả, tối đa 15 dòng.

## Kiến trúc gọn (Deep Modules, Narrow Interfaces — chắt lọc từ deslop-please)

- Ưu tiên **module sâu, giao diện hẹp**: giấu chi tiết nội bộ sau ≤ 7 hàm/method public; tránh tách 1 file gọn thành nhiều file wrapper rỗng gây khó đọc và tốn context.
- Giữ ranh giới rõ giữa các tầng: mỗi thư mục ≤ 15 file/thư mục con; file mới/refactor hướng tới gọn dễ đọc (≤ 600–800 dòng với UI/service hay sửa, cảnh báo cứng > 2.000 dòng).
- Sửa lỗi kiến trúc từ gốc, **không chữa cháy cơ học** (không dời file chỉ để giấu vòng lặp phụ thuộc, không bọc getter/setter giả để che field bị đọc trực tiếp, không thêm wrapper rỗng để làm dày giả module):
  - `module-cycle` / `tangle`: xác định đúng tầng trừu tượng (tầng nào gọi tầng nào, không gọi vòng); nếu vòng > 7 thành phần phải tách lại trách nhiệm.
  - `field-leak` / `shallow-module`: gom theo mẫu sử dụng thật và ẩn chi tiết sau một giao diện hẹp.
  - `time-in-test`: không dùng `sleep` hoặc đọc đồng hồ thật trong test; chờ sự kiện hoàn tất hoặc inject clock.
- Với nợ kiến trúc cũ: khóa baseline (`.deslop-please.allow` hoặc danh sách nợ cũ), **không** đập đi viết lại hàng loạt code đang chạy ổn — chỉ chặn phát sinh lỗi mới.
- Khi refactor cấu trúc (di chuyển/tách/gộp module), phác sơ đồ ngắn _trước → sau_ trong báo cáo/kế hoạch.

## Quy tắc nghiệp vụ — xem [sơ đồ và luồng dữ liệu](docs/kien-truc.md)

- Giữ nguyên lượt chấm thực tế khi duyệt hoặc thu hồi đơn. Kiểm thử cả đơn chờ, bị từ chối và đã duyệt trên cùng ngày công.
- Kiểm tra minh chứng ở cả API và giao diện khi nhân viên tự tạo hoặc sửa đơn. Với đơn nghỉ phép, xét cả documentUrl.
- Quyền mới cần migration bổ sung cho cơ sở dữ liệu đang vận hành. Kiểm tra riêng quyền work-approval:edit-reason và phạm vi chi nhánh khi xem thử vai trò.
- Phiếu thưởng phạt nhiều người lưu số tiền riêng từng người. Khi sửa, cập nhật phiếu hiện có để tránh nhân đôi.
