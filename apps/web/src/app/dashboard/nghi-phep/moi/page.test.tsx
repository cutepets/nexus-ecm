import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  balances: { data: undefined as unknown, isLoading: false },
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), back: vi.fn() }) }));
vi.mock('@/stores/auth-store', () => ({
  useAuthStore: (select: (store: unknown) => unknown) =>
    select({ hasPermission: () => true, user: { employeeId: 'nv-1' } }),
}));
vi.mock('@/features/attendance/employee-select', () => ({ EmployeeSelect: () => null }));
vi.mock('@/features/leave/api', () => ({
  formatLeaveTypeName: (name: string) => name,
  uploadLeaveDoc: vi.fn(),
  useCreateLeave: () => ({ isPending: false, mutate: vi.fn() }),
  useLeaveTypes: () => ({
    data: [{ id: 'phep-nam', name: 'Phép năm', defaultQuota: 12, requiresDoc: false }],
  }),
  useLeaveBalances: () => state.balances,
}));

import NewLeavePage from './page';

const render = () => renderToStaticMarkup(<NewLeavePage />);

describe('Tạo phiếu nghỉ phép: số dư', () => {
  beforeEach(() => {
    state.balances = { data: undefined, isLoading: false };
  });

  it('hiện số dư thật của người được chọn', () => {
    const year = new Date().getFullYear();
    state.balances.data = [
      { year, allocated: 22, used: 2, remaining: 20, leaveType: { id: 'phep-nam' } },
    ];
    expect(render()).toContain('Phép năm (còn 20 ngày)');
  });

  it('không có số dư thì không hiện hạn mức mặc định 12 ngày', () => {
    state.balances.data = [];
    const html = render();
    expect(html).toContain('Phép năm (chưa có số dư)');
    expect(html).not.toContain('12 ngày');
  });

  it('đang tải cũng không hiện hạn mức mặc định', () => {
    state.balances.isLoading = true;
    const html = render();
    expect(html).toContain('Phép năm (đang tải số dư)');
    expect(html).not.toContain('12 ngày');
  });
});
