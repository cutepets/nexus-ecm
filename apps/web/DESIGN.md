# Nexus ECM — DESIGN.md

> Chuẩn giao diện vận hành ERP/HR tinh gọn cho `apps/web` (`nexus-ecm`). Áp dụng cho UI Agent/Worker; Backend/QA bỏ qua.

## 1. Triết lý & Mật độ (`1px hairline`)

- **Direct-to-workspace:** Mở thẳng vào công việc thật (chấm công, lịch ca, bảng công, phiếu duyệt, KPI); **0** banner trang trí, **0** câu giải thích thừa hoặc ví dụ `VD:...`.
- **Phân tầng phẳng:** Tách lớp bằng bề mặt `canvas → card → canvas/60` + viền `1px` `border` (`#E8E8ED`).
- **Tối giản thương mại:** Tiêu đề, nhãn lọc, nút bấm tiếng Việt đơn ngữ **1–4 từ**; gọn rõ, không từ kỹ thuật dịch máy.

## 2. Token màu ngữ nghĩa (100% từ `tailwind.config.ts` & `globals.css`)

| Nhóm          | Token Tailwind / CSS                              | Giá trị thật                      | Vai trò                                              |
| ------------- | ------------------------------------------------- | --------------------------------- | ---------------------------------------------------- |
| Surface       | `bg-canvas` / `bg-card`                           | `#F5F5F7` / `#FFFFFF`             | Nền trang / thẻ, bảng, modal, sheet                  |
| Border        | `border-border`                                   | `#E8E8ED`                         | Viền hairline `1px` khung, ô nhập, đường ngăn        |
| Text          | `text-ink` / `text-ink-muted` / `text-ink-subtle` | `#1D1D1F` / `#6E6E73` / `#8E8E93` | Chính / phụ / mờ (ưu tiên `>= 4.5:1` AA)             |
| Primary CTA   | `bg-ink` + `text-white`                           | `#1D1D1F`                         | Nút hành động chính mặc định (`Button primary`)      |
| Brand Accent  | `bg-purple-700` / `bg-accent-purple`              | `#6D28D9` / `#A78BFA`             | Nút giữa Chấm công, tab active, focus ring           |
| Pastel Accent | `accent-cyan` / `accent-mint` / `accent-pink`     | `#67E8F9` / `#6EE7B7` / `#F9A8D4` | Điểm nhấn KPI & biểu tượng nhẹ                       |
| Semantic      | `emerald` / `amber` / `rose`/`red` / `purple`     | Tailwind chuẩn                    | Đúng giờ·Duyệt / Chờ·Muộn / Từ chối·Phạt / Nghỉ phép |

## 3. Thang chữ & Số liệu (`tabular-nums`)

- **1 họ chữ UI:** `var(--font-inter), system-ui, sans-serif` (cấm thêm họ chữ thứ 3).
- **Bắt buộc `tabular-nums` + `whitespace-nowrap`** cho mọi giờ chấm công (`08:05`), công (`22,50`), thời lượng (`8h`, `15p`), tiền phạt/lương (`150.000đ`), tỷ lệ (`%`). Không để đơn vị rớt dòng lẻ.
- **Khóa 4 bậc cỡ chữ:** `13px–14px` (`text-sm` ô nhập, nút, bảng, nhãn chính) · `16px` (`text-base` tiêu đề khối) · `18px–20px` (`text-lg`/`text-xl` tiêu đề modal & trang mobile) · `24px–30px` (`text-2xl`/`text-3xl` tiêu đề PC & KPI).
- Dùng **Sentence case** cho nhãn, nút, tiêu đề cột; tránh `ALL CAPS` giãn rộng.

## 4. Component vận hành & Micro-Craft

- **Kích thước chạm:** PC `h-9` (`36px`); Mobile vùng chạm tối thiểu `44×44px` (`min-h-11`).
- **Max 1 Primary CTA / cụm:** Hành động phụ gom vào nút `secondary`, `DropdownMenu`, hoặc Sheet/Modal; chống `button wall`.
- **Cấm `card-in-card`:** Không lồng hộp viền nặng trong hộp viền; phân nhóm con bằng khoảng trắng, `divide-y divide-border` hoặc nền `bg-canvas/60`.
- **Bo góc đồng tâm (`Concentric Radii`):** `rounded-card` (`20px`) cho thẻ/dialog lớn, `rounded-2xl` (`16px`) cho nút giữa/sheet, `rounded-xl` cho ô nhập/nút, `rounded-lg` cho item bên trong, `rounded-full` chỉ cho badge/pill.
- **Lớp phủ nền đặc (`Opaque Overlays`):** Dialog, Bottom Sheet, Select, Popover dùng `bg-card` đặc rõ, không xuyên chữ nền dưới; `overscroll-contain` chống cuộn trang nền.
- **IME Tiếng Việt & Motion:** Kiểm tra `!e.nativeEvent.isComposing && e.keyCode !== 229` khi Enter submit/tìm; chuyển động `140–200ms` chỉ trên `transform`/`opacity`/`colors`, cấm `transition-all`, tôn trọng `prefers-reduced-motion`.
- **0 Emoji UI:** Chỉ dùng bộ icon `lucide-react` đồng nhất.

## 5. Mobile `390×844` & Thanh Tab Chân Trang 5 Ô (`< md`)

- **Zero Horizontal Overflow:** `scrollWidth <= innerWidth` trên mọi màn; mọi flex/grid header & thẻ có `min-w-0`, nút/badge/avatar có `shrink-0`.
- **Thanh `MobileBottomNav` (`< md`, `print:hidden`):**
  - Cố định đáy màn hình `fixed inset-x-0 bottom-0 z-40`, nền đặc `bg-card border-t border-border`, đệm `pb-[env(safe-area-inset-bottom)]`.
  - **Strictly Icon-Only (0 chữ dưới icon):** 4 ô hai bên `24px` (`h-6 w-6`), vùng chạm `min-h-[54px]`, đủ `aria-label` + `title`; ô giữa cố định **`Chấm công`** (`/dashboard/cham-cong`) pill bo tròn nổi bật `h-11 w-12 rounded-2xl bg-purple-700 text-white shadow-sm`, icon `25px` (`h-[25px] w-[25px]`).
  - Mặc định 4 ô hai bên: `['/dashboard', '/dashboard/lich', '/dashboard/bang-cong', '__more__']`, cá nhân hóa theo `user.id` (`nexus-mobile-bottom-nav-storage`), lọc quyền RBAC sống & tự bù đủ 5 ô.
  - Đệm đáy vùng nội dung chính: `pb-[calc(68px+env(safe-area-inset-bottom))] md:pb-6`.
- **Bộ lọc Mobile:** Gom bộ lọc nhiều tiêu chí vào Dialog/Bottom Sheet gọn (`max-w-[92vw]`) thay vì popover treo hoặc dãy nút dài.

## 6. Do's & Don'ts

- **Do:** Bám token `tailwind.config.ts`; ưu tiên màn đầu `390×844` vào đúng tác vụ cốt lõi; giữ nguyên layout PC (`>= md`).
- **Don't:** Không thêm màu accent thứ 3; không `card-in-card`; không nhãn chữ dưới icon thanh đáy; không sửa luồng API/RBAC/tính công.
