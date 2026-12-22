import type { EmployeeListItem } from '@nexus/shared';

interface EmployeePage {
  items: EmployeeListItem[];
  remaining: number;
}

/**
 * Ghép kết quả tìm của chi nhánh ưu tiên với kết quả toàn bộ, bỏ trùng.
 * `remaining` là số nhân viên khớp từ khóa nhưng chưa hiển thị.
 */
export function groupEmployeeOptions({
  all,
  preferred,
  priorityBranchId,
}: {
  all: EmployeePage;
  preferred?: EmployeePage;
  priorityBranchId?: string;
}) {
  if (!preferred || !priorityBranchId) {
    return { preferredItems: [], otherItems: all.items, remaining: all.remaining };
  }
  const preferredIds = new Set(preferred.items.map((employee) => employee.id));
  const otherItems = all.items.filter((employee) => !preferredIds.has(employee.id));
  // Người của chi nhánh ưu tiên không nằm trong trang "tất cả" vẫn được tính trong all.remaining
  const shownOutsideAll = preferred.items.length - (all.items.length - otherItems.length);
  return {
    preferredItems: preferred.items,
    otherItems,
    remaining: Math.max(0, all.remaining - shownOutsideAll),
  };
}
