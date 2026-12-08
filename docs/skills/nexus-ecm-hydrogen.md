---

name: nexus-ecm-hydrogen
description: Quy tắc dự án nexus-ecm và danh sách skill dùng chung cho vai hydrogen (việc vặt, sửa lỗi, hạ tầng).
---

# Nexus ECM — Vai Hydrogen

## Quy tắc dự án bắt buộc

- DB local là DB test; không đụng DB thật trên VPS.
- Chỉ commit/push khi chủ nhân yêu cầu rõ ràng.
- Quy tắc 30 phút: kiểm tra `LastWriteTime` >= 30 phút trước khi sửa file do bot/Orc khác sửa; chạy `npx gitnexus impact --repo nexus-ecm <symbol>` trước khi sửa hàm.
- Báo cáo tối đa 15 dòng; báo cáo dài lưu vào `C:\Dev2\.reports\`.
- Không chụp ảnh màn hình khi test.
- Giữ phiên dưới 270k token; tới ~240k token thì lưu trạng thái vào `C:\Dev2\.reports\` và mở phiên mới.

## Skill dùng chung cần đọc `SKILL.md` khi gặp việc liên quan

- Gỡ lỗi & tác động mã: `gitnexus-debugging`, `gitnexus-impact-analysis`, `gitnexus-refactoring` (`C:\Users\Admin\.agents\skills\<ten>\SKILL.md`).
- Quy trình gỡ lỗi & xác minh: `systematic-debugging`, `verification-before-completion` (`C:\Users\Admin\.codex\plugins\cache\openai-curated\superpowers\11c74d6b\skills\<ten>\SKILL.md`).
- Git, worktree & CI: `using-git-worktrees`, `finishing-a-development-branch` (`superpowers\11c74d6b\skills\...`), `gh-fix-ci` (`C:\Users\Admin\.codex\plugins\cache\openai-curated\github\11c74d6b\skills\gh-fix-ci\SKILL.md`).
- Luôn ưu tiên đọc `SKILL.md` tương ứng trước khi xử lý lỗi khó, refactor, sửa CI hoặc thao tác nhánh.
