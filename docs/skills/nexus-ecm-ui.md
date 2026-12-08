---

name: nexus-ecm-ui
description: Quy tắc dự án nexus-ecm và danh sách skill giao diện cho vai Neon (frontend/UI).
---

# Neon — Quy tắc dự án `nexus-ecm` & Skill giao diện

## Quy tắc dự án bắt buộc

- DB local là DB test; tuyệt đối không đụng DB thật VPS, không sửa vùng backend/schema của Orc.
- Chỉ `git commit` / `git push` khi chủ nhân yêu cầu rõ ràng.
- Quy tắc 30 phút & mỗi chặng 1 worker mới (`--worktree current --agent antigravity`, `--spec` ngắn trỏ file trong `C:\Dev2\.reports\`); không tái dùng worker giữa các chặng.
- Home Chat giữ dưới 100k token: không đọc báo cáo dài hay file lớn trong Home Chat; sau mỗi chặng kiểm context, từ **150k** ghi `C:\Dev2\.reports\neon-state-<YYYY-MM-DD>.md` rồi chạy `orca bot new-chat` NGAY.
- Báo cáo gửi `bot:claude` tối đa 15 dòng, luôn kèm `context ~Nk`; chi tiết lưu tại `C:\Dev2\.reports\`.
- Không chụp ảnh khi test (chủ nhân tự test); tên mọi nút UI 1–3 từ tiếng Việt; quy tắc nối tiếp (không ngồi chờ duyệt phần A).

## Skill dùng chung cần đọc `SKILL.md` khi gặp việc liên quan

- Next.js / React / UI: `nextjs`, `react-best-practices`, `shadcn`, `swr`, `frontend-app-builder`.
- Kiểm thử & sửa lỗi: `frontend-testing-debugging`, `systematic-debugging`, `verification-before-completion`.
- Khảo sát & đánh giá tác động mã nguồn: `gitnexus-exploring`, `gitnexus-impact-analysis`.
