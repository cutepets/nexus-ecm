# Nexus ECM — Documentation Index

> Mục lục tài liệu sống trong `docs/`. Mã nguồn và Prisma migrations là nguồn sự thật chính (`packages/database/schema.prisma`, `packages/database/migrations/`).

## 1. Kiến trúc, Vận hành & Bàn giao

| Tài liệu                                   | Nội dung chính                                                                                                           |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| [`AGENT-KNOWLEDGE.md`](AGENT-KNOWLEDGE.md) | Tri thức nén cho đội AI Agent: kiến trúc, cổng local (`3100`/`4100`/`5440`), RBAC, luồng bảng lương, trạng thái mới nhất |
| [`system-map.md`](system-map.md)           | Bản đồ module API, route Web (`/dashboard/*`), redirect cũ, luồng chấm công & lịch làm việc                              |
| [`DEV-NEXT.md`](DEV-NEXT.md)               | Hạng mục pilot đang mở và bằng chứng nghiệm thu cần thu thập                                                             |
| [`AGENT-JOURNAL.md`](AGENT-JOURNAL.md)     | Nhật ký phát triển chi tiết theo chặng                                                                                   |

## 2. Lưu trữ & Tích hợp

| Tài liệu                                                                             | Nội dung chính                                                                               |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| [`GOOGLE_DRIVE_STORAGE_PLAN.md`](GOOGLE_DRIVE_STORAGE_PLAN.md)                       | Kế hoạch kho lưu trữ kép Google Drive ↔ MinIO/RustFS                                         |
| [`GOOGLE_DRIVE_OAUTH_PERSONAL_SETUP.md`](GOOGLE_DRIVE_OAUTH_PERSONAL_SETUP.md)       | Hướng dẫn thiết lập OAuth Google Drive cá nhân ở local                                       |
| [`GOOGLE_DRIVE_VPS_SETUP.md`](GOOGLE_DRIVE_VPS_SETUP.md)                             | Hướng dẫn cấu hình Google Drive trên VPS production                                          |
| [`proposed-nexus-integrations-contract.md`](proposed-nexus-integrations-contract.md) | Đề xuất contract tích hợp (bản chuẩn liên dự án xem `../../contracts/nexus-integrations.md`) |

## 3. Quy ước Vai Bot riêng `nexus-ecm`

| Tài liệu                                                       | Phạm vi                                                    |
| -------------------------------------------------------------- | ---------------------------------------------------------- |
| [`skills/nexus-ecm-backend.md`](skills/nexus-ecm-backend.md)   | Quy ước NestJS, Prisma, RBAC và migration cho API          |
| [`skills/nexus-ecm-ui.md`](skills/nexus-ecm-ui.md)             | Quy ước giao diện Next.js tiếng Việt đơn ngữ và bảng lương |
| [`skills/nexus-ecm-hydrogen.md`](skills/nexus-ecm-hydrogen.md) | Hướng dẫn kiểm thử & vận hành riêng dự án                  |

## 4. Liên kết ngoài Repo (`C:\Dev2`)

- Contract tích hợp liên dự án: `../../contracts/nexus-integrations.md` & `../../contracts/inventory.md`
- Quy chuẩn Quality Gate v1.0 & đội AI: `../../_workspace/AGENTS.md`
