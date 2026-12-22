'use client';

import type { EmployeeListItem } from '@nexus/shared';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { useEmployees } from './api';

export const EMPLOYEE_SEARCH_PAGE_SIZE = 20;

/** Tìm nhân viên ở backend; `remaining` cho biết còn bao nhiêu người chưa hiển thị. */
export function useEmployeeSearch(
  search: string,
  enabled = true,
  { branchId, pageSize = EMPLOYEE_SEARCH_PAGE_SIZE }: { branchId?: string; pageSize?: number } = {},
) {
  const term = search.trim();
  const debounced = useDebouncedValue(term);
  const query = useEmployees(
    {
      page: 1,
      pageSize,
      search: debounced || undefined,
      branchId: branchId || undefined,
      sortBy: 'fullName',
      sortOrder: 'asc',
    },
    enabled,
    { keepPrevious: true },
  );
  const items: EmployeeListItem[] = query.data?.items ?? [];
  const total = query.data?.total ?? 0;
  return {
    items,
    total,
    remaining: Math.max(0, total - items.length),
    isError: query.isError,
    // Kết quả đang hiển thị chưa khớp với từ khóa vừa gõ
    isSearching: enabled && (term !== debounced || query.isFetching),
    // Danh sách còn là của từ khóa trước: chỉ để xem, không được chọn
    isStale: enabled && (term !== debounced || query.isPlaceholderData),
  };
}
