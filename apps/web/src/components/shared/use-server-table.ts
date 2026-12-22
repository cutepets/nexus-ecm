'use client';

import { useEffect, useState } from 'react';
import type { SortingState } from '@tanstack/react-table';
import { useDebouncedValue } from '@/lib/use-debounced-value';

export const SERVER_TABLE_PAGE_SIZE = 20;

export function toSortParams(sorting: SortingState): {
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
} {
  const [sort] = sorting;
  return sort ? { sortBy: sort.id, sortOrder: sort.desc ? 'desc' : 'asc' } : {};
}

/**
 * Trạng thái trang, tìm kiếm và sắp xếp cho bảng phân trang ở backend.
 * Đổi `filterKey`, từ khóa, cách sắp xếp hoặc số dòng thì quay về trang 1.
 */
export function useServerTable(filterKey = '') {
  const [searchInput, setSearchInput] = useState('');
  const search = useDebouncedValue(searchInput.trim());
  const [sorting, setSorting] = useState<SortingState>([]);
  const [pageSize, setPageSize] = useState(SERVER_TABLE_PAGE_SIZE);
  const key = JSON.stringify([filterKey, search, sorting, pageSize]);
  const [pageState, setPageState] = useState({ key, page: 1 });
  if (pageState.key !== key) setPageState({ key, page: 1 });
  const page = pageState.key === key ? pageState.page : 1;

  return {
    searchInput,
    setSearchInput,
    sorting,
    setSorting,
    page,
    setPage: (next: number) => setPageState({ key, page: next }),
    pageSize,
    setPageSize,
    params: { page, pageSize, search: search || undefined, ...toSortParams(sorting) },
  };
}

export type ServerTable = ReturnType<typeof useServerTable>;

/** Ghép trạng thái bảng với tổng số dòng backend trả về. */
export function useServerPagination(
  { page, setPage, pageSize, setPageSize }: ServerTable,
  result: { total: number; totalPages: number } | undefined,
  isPlaceholderData = false,
) {
  const total = result?.total ?? 0;
  const totalPages = Math.max(1, result?.totalPages ?? 1);
  // Xóa dòng cuối của trang cuối: lùi về trang còn dữ liệu
  const overflow = Boolean(result) && !isPlaceholderData && page > totalPages;
  useEffect(() => {
    if (overflow) setPage(totalPages);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setPage đổi theo mỗi lần render
  }, [overflow, totalPages]);
  return {
    page,
    pageSize,
    total,
    totalPages,
    onPageChange: setPage,
    onPageSizeChange: setPageSize,
  };
}
