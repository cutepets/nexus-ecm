import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, it, vi } from 'vitest';
import type { AuthUser } from '@nexus/shared';

let mockPathname = '/dashboard';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement('a', { href, ...props }, children),
}));

vi.mock('@/stores/auth-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/auth-store')>();
  const bound = ((
    selector?: (state: ReturnType<typeof actual.useAuthStore.getState>) => unknown,
  ) => {
    const state = actual.useAuthStore.getState();
    return selector ? selector(state) : state;
  }) as typeof actual.useAuthStore;
  Object.assign(bound, actual.useAuthStore);
  return { ...actual, useAuthStore: bound };
});

vi.mock('@/stores/mobile-bottom-nav.store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/stores/mobile-bottom-nav.store')>();
  const bound = ((
    selector?: (state: ReturnType<typeof actual.useMobileBottomNavStore.getState>) => unknown,
  ) => {
    const state = actual.useMobileBottomNavStore.getState();
    return selector ? selector(state) : state;
  }) as typeof actual.useMobileBottomNavStore;
  Object.assign(bound, actual.useMobileBottomNavStore);
  return {
    ...actual,
    useMobileBottomNavStore: bound,
    useMobileBottomNavSlots: (userId: string | null | undefined) =>
      actual.getEffectiveUserMobileNavSlots(actual.useMobileBottomNavStore.getState(), userId),
  };
});

import { useAuthStore } from '@/stores/auth-store';
import { useMobileBottomNavStore } from '@/stores/mobile-bottom-nav.store';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import { MobileBottomNavSettings } from '@/components/layout/mobile-bottom-nav-settings';
import { MOBILE_NAV_MORE_ID } from '@/components/layout/mobile-bottom-nav.config';

function setMockUser(overrides: Partial<AuthUser> = {}) {
  const user: AuthUser = {
    id: 'user-admin',
    email: 'admin@example.com',
    fullName: 'Quản trị',
    roles: ['admin'],
    permissions: ['attendance:read', 'timesheet:read', 'company:read'],
    permissionScopes: {
      'attendance:read': 'ALL',
      'timesheet:read': 'ALL',
      'company:read': 'ALL',
    },
    isSuperAdmin: true,
    ...overrides,
  };
  useAuthStore.setState({
    user,
    accessToken: 'token',
    refreshToken: 'refresh',
  });
  return user;
}

describe('MobileBottomNav & MobileBottomNavSettings UI', () => {
  beforeEach(() => {
    mockPathname = '/dashboard';
    setMockUser();
    useMobileBottomNavStore.setState({
      slotsByUserId: {},
      hasHydrated: false,
    });
  });

  it('render 5 ô kèm nhãn ngắn dưới icon, đệm safe-area và nút Chấm công giữa nổi bật (>= 44px)', () => {
    mockPathname = '/dashboard/cham-cong';
    const html = renderToStaticMarkup(React.createElement(MobileBottomNav));

    assert.match(html, /data-mobile-bottom-nav/);
    assert.match(html, /grid-cols-5/);
    assert.match(html, /md:hidden/);
    assert.match(html, /print:hidden/);
    assert.match(html, /env\(safe-area-inset-bottom\)/);
    assert.match(html, /min-h-\[56px\]/);
    assert.match(html, /touch-manipulation/);
    assert.match(html, /href="\/dashboard\/cham-cong"/);
    assert.match(html, /aria-label="Chấm công"/);
    assert.match(html, /-mt-4/);
    assert.match(html, /bg-purple-700/);

    // Kiểm tra 5 nhãn chữ ngắn hiển thị dưới icon của 5 ô mặc định
    const navMatch = html.match(/<nav[^>]*data-mobile-bottom-nav[^>]*>([\s\S]*?)<\/nav>/);
    assert.ok(navMatch);
    assert.match(navMatch[1], />Tổng quan</);
    assert.match(navMatch[1], />Lịch</);
    assert.match(navMatch[1], />Chấm công</);
    assert.match(navMatch[1], />Công</);
    assert.match(navMatch[1], />Thêm</);
  });

  it('SSR pre-hydration luôn render mặc định; sau hydration render 4 ô tùy chỉnh theo user.id', () => {
    setMockUser({ id: 'user-custom' });
    useMobileBottomNavStore.setState({
      slotsByUserId: {
        'user-custom': [
          '/dashboard/phe-duyet',
          '/dashboard/bang-luong',
          '/dashboard/nhan-vien',
          MOBILE_NAV_MORE_ID,
        ],
      },
      hasHydrated: false,
    });

    const ssrHtml = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.match(ssrHtml, /href="\/dashboard"/);
    assert.match(ssrHtml, /href="\/dashboard\/lich"/);
    assert.match(ssrHtml, /href="\/dashboard\/bang-cong"/);
    assert.doesNotMatch(ssrHtml, /href="\/dashboard\/phe-duyet"/);

    useMobileBottomNavStore.setState({ hasHydrated: true });
    const hydratedHtml = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.match(hydratedHtml, /href="\/dashboard\/phe-duyet"/);
    assert.match(hydratedHtml, /href="\/dashboard\/bang-luong"/);
    assert.match(hydratedHtml, /href="\/dashboard\/nhan-vien"/);
    assert.match(hydratedHtml, /href="\/dashboard\/cham-cong"/);
    assert.match(hydratedHtml, />Duyệt</);
    assert.match(hydratedHtml, />Lương</);
    assert.match(hydratedHtml, />Nhân viên</);
  });

  it('nhân viên thiếu quyền Bảng công tự động fallback sang mục hợp lệ', () => {
    setMockUser({
      id: 'user-staff',
      roles: ['employee'],
      isSuperAdmin: false,
      permissions: ['attendance:read', 'leave:read', 'payslip:read'],
      permissionScopes: {
        'attendance:read': 'SELF',
        'leave:read': 'SELF',
        'payslip:read': 'SELF',
      },
    });
    useMobileBottomNavStore.setState({ hasHydrated: true });

    const html = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.doesNotMatch(html, /href="\/dashboard\/bang-cong"/);
    assert.match(html, /href="\/dashboard"/);
    assert.match(html, /href="\/dashboard\/lich"/);
    assert.match(html, /href="\/dashboard\/cham-cong"/);
    assert.match(html, /href="\/dashboard\/bang-luong"/);
  });

  it('MobileBottomNavSettings render đủ 2 biến thể section & compact với 4 ô chọn và không có Chấm công trong select', () => {
    useMobileBottomNavStore.setState({ hasHydrated: true });

    const sectionHtml = renderToStaticMarkup(
      React.createElement(MobileBottomNavSettings, { variant: 'section' }),
    );
    assert.match(sectionHtml, /data-variant="section"/);
    assert.match(sectionHtml, /Thanh điều hướng di động/);
    assert.match(sectionHtml, /aria-label="Ô trái 1"/);
    assert.match(sectionHtml, /aria-label="Ô trái 2"/);
    assert.match(sectionHtml, /aria-label="Ô phải 1"/);
    assert.match(sectionHtml, /aria-label="Ô phải 2"/);
    assert.match(sectionHtml, /Khôi phục/);
    assert.match(sectionHtml, /Lưu/);
    assert.doesNotMatch(sectionHtml, /value="\/dashboard\/cham-cong"/);

    const compactHtml = renderToStaticMarkup(
      React.createElement(MobileBottomNavSettings, { variant: 'compact' }),
    );
    assert.match(compactHtml, /data-variant="compact"/);
    assert.match(compactHtml, /aria-label="Xem trước thanh điều hướng 5 ô"/);
  });
});
