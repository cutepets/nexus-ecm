import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DataTable } from './data-table';
import { ListPager } from './list-pager';
import { toSortParams } from './use-server-table';

describe('bảng phân trang ở backend', () => {
  it('đổi trạng thái sắp xếp thành tham số API', () => {
    expect(toSortParams([])).toEqual({});
    expect(toSortParams([{ id: 'fullName', desc: false }])).toEqual({
      sortBy: 'fullName',
      sortOrder: 'asc',
    });
    expect(toSortParams([{ id: 'joinDate', desc: true }])).toEqual({
      sortBy: 'joinDate',
      sortOrder: 'desc',
    });
  });

  it('giữ nguyên thứ tự backend trả về và chỉ cho sắp xếp cột được hỗ trợ', () => {
    const html = renderToStaticMarkup(
      <DataTable
        columns={[
          { accessorKey: 'name', header: 'Tên' },
          { accessorKey: 'phone', header: 'Điện thoại' },
        ]}
        data={[
          { name: 'Bình', phone: '2' },
          { name: 'An', phone: '1' },
        ]}
        manualSorting={{
          sorting: [{ id: 'name', desc: false }],
          onSortingChange: vi.fn(),
          sortableIds: ['name'],
        }}
        manualPagination={{
          page: 2,
          pageSize: 20,
          total: 45,
          totalPages: 3,
          onPageChange: vi.fn(),
          onPageSizeChange: vi.fn(),
        }}
      />,
    );
    expect(html.indexOf('Bình')).toBeLessThan(html.indexOf('>An<'));
    expect(html).toMatch(/<button[^>]*>Tên/);
    expect(html).not.toMatch(/<button[^>]*>Điện thoại/);
    expect(html).toContain('Trang 2 / 3');
  });

  it('hiển thị khoảng dòng của trang cuối', () => {
    const html = renderToStaticMarkup(
      <ListPager page={3} pageSize={20} total={45} totalPages={3} onPageChange={vi.fn()} />,
    );
    expect(html).toContain('41–45 / 45');
    expect(html).toMatch(/aria-label="Trang sau"[^>]*disabled|disabled[^>]*aria-label="Trang sau"/);
  });
});
