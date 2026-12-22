import type { EmployeeListItem } from '@nexus/shared';
import { describe, expect, it } from 'vitest';
import { groupEmployeeOptions } from './employee-options';

const employees = (...ids: string[]) => ids.map((id) => ({ id }) as EmployeeListItem);

describe('groupEmployeeOptions', () => {
  it('giữ nguyên danh sách khi không có chi nhánh ưu tiên', () => {
    const all = { items: employees('a', 'b'), remaining: 5 };
    expect(groupEmployeeOptions({ all })).toEqual({
      preferredItems: [],
      otherItems: all.items,
      remaining: 5,
    });
  });

  it('đưa chi nhánh ưu tiên lên đầu, bỏ trùng và đếm đúng số còn lại', () => {
    // Tổng 10 người khớp: hiện a, b, c ở trang chung; x, b ở chi nhánh ưu tiên
    const result = groupEmployeeOptions({
      all: { items: employees('a', 'b', 'c'), remaining: 7 },
      preferred: { items: employees('x', 'b'), remaining: 0 },
      priorityBranchId: 'branch-1',
    });
    expect(result.preferredItems.map((e) => e.id)).toEqual(['x', 'b']);
    expect(result.otherItems.map((e) => e.id)).toEqual(['a', 'c']);
    expect(result.remaining).toBe(6);
  });
});
