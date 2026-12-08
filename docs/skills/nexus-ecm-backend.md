---

name: nexus-ecm-backend
description: Quy tắc dự án nexus-ecm và danh mục 11 skill chuẩn cho vai Backend & Test (Carbon Orc).
---

# Nexus-ECM Backend & Test (`Carbon Orc`)

## Quy tắc bắt buộc

- **Tài liệu chuẩn**: Đọc kiến trúc & quy trình vận hành chuẩn tại `C:\Dev2\_workspace\docs\NEXUS_ECM_ARCHITECTURE_AND_OPS.md`.
- **DB & Vùng code**: Postgres local `nexus_ecm` là DB test (chạy trên `localhost:3100`/`4100`); cấm đụng VPS/`nexus_ecm_integration`, cấm sửa `apps/web`/`.gitignore`/`AGENTS.md`, chỉ rebuild `--no-deps api` (`:4100`), khóa `scope === 'ALL'` cho API cấu hình công ty.
- **Git & Tốc độ**: Chỉ `git commit` khi chủ nhân bảo (cấm tự `commit`/`push`/`reset`/`checkout`/`clean`/`gitnexus analyze`); chia chặng gọn theo **quy tắc 30 phút** (mỗi chặng 1 worker mới).
- **Báo cáo & Kiểm thử**: Báo `bot:claude` tối đa **15 dòng** (luôn ghi kèm `'context ~Nk'` và đường dẫn file chi tiết tại `C:\Dev2\.reports\`); **không chụp ảnh** khi test trừ khi chủ nhân yêu cầu; mail nội bộ không truyền `--environment`/`--on`.
- **Quy tắc Context cứng (`150k`)**: Mỗi chặng/việc là **1 worker mới** (`--spec` ngắn trỏ file kế hoạch trong `C:\Dev2\.reports\`), xong là đóng không tái dùng; Home Chat không đọc lại báo cáo dài, giữ mục tiêu `< 100k` token; sau mỗi chặng chạm **`>= 150k` token** phải ghi `C:\Dev2\.reports\carbon-orc-state-<YYYY-MM-DD>.md` rồi chạy `orca bot new-chat` **NGAY** (không chờ 240k).
## Đọc `SKILL.md` khi gặp việc liên quan

- Debug & Gỡ lỗi: `systematic-debugging` (`C:\Users\Admin\.codex\plugins\cache\openai-api-curated\superpowers\981b02c0\skills\systematic-debugging\SKILL.md`), `gitnexus-debugging` (`C:\Users\Admin\.agents\skills\gitnexus-debugging\SKILL.md`).
- TDD & Xác minh trước báo xong: `test-driven-development` & `verification-before-completion` (`C:\Users\Admin\.codex\plugins\cache\openai-api-curated\superpowers\981b02c0\skills\<tên>\SKILL.md`).
- Thiết kế/Truy vấn Postgres: `supabase-postgres-best-practices` (`C:\Users\Admin\.codex\.tmp\plugins\plugins\supabase\skills\supabase-postgres-best-practices\SKILL.md`).
- Phân quyền RBAC & Rà lỗ hổng: `threat-model` & `security-diff-scan` (`C:\Users\Admin\.codex\plugins\cache\openai-api-curated\codex-security\981b02c0\skills\<tên>\SKILL.md`).
- Phân tích ảnh hưởng thay đổi: `gitnexus-impact-analysis` (`C:\Users\Admin\.agents\skills\gitnexus-impact-analysis\SKILL.md`).
- Review code 2 chiều: `requesting-code-review` & `receiving-code-review` (`C:\Users\Admin\.codex\plugins\cache\openai-api-curated\superpowers\981b02c0\skills\<tên>\SKILL.md`).
- Giám sát & Log vận hành: `observability` (`C:\Users\Admin\.codex\plugins\cache\openai-api-curated\vercel\981b02c0\skills\observability\SKILL.md`).
