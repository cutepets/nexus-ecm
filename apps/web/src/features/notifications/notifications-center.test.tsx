import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, it, vi } from 'vitest';
import type { AuthUser } from '@nexus/shared';

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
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

const mockFeed = {
  items: [
    {
      id: 'notif-1',
      type: 'BROADCAST',
      title: 'Lịch họp đầu tuần',
      body: 'Họp giao ban 9h sáng thứ Hai.',
      message: 'Họp giao ban 9h sáng thứ Hai.',
      link: null,
      actionUrl: null,
      isRead: false,
      createdAt: '2026-12-10T09:00:00.000Z',
    },
    {
      id: 'notif-2',
      type: 'LEAVE_APPROVED',
      title: 'Đơn nghỉ phép đã duyệt',
      body: 'Đơn nghỉ phép của bạn đã được duyệt.',
      message: 'Đơn nghỉ phép của bạn đã được duyệt.',
      link: '/dashboard/phe-duyet?leaveId=lv-1',
      actionUrl: '/dashboard/phe-duyet?leaveId=lv-1',
      isRead: true,
      createdAt: '2026-12-09T10:00:00.000Z',
    },
  ],
  total: 2,
  unreadCount: 1,
  page: 1,
  limit: 20,
};

vi.mock('@/features/dashboard/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/dashboard/api')>();
  return {
    ...actual,
    useNotificationFeed: () => ({ data: mockFeed, isLoading: false }),
    useUnreadCount: () => ({ data: { count: 1, unreadCount: 1 } }),
    useMarkAllRead: () => ({ mutate: vi.fn(), isPending: false }),
    useMarkNotificationRead: () => ({ mutate: vi.fn(), isPending: false }),
    useBroadcastNotification: () => ({ mutate: vi.fn(), isPending: false }),
  };
});

vi.mock('@/features/settings/api', () => ({
  useBranches: () => ({
    data: [
      { id: 'br-1', code: 'HN', name: 'CN Hà Nội', isActive: true },
      { id: 'br-2', code: 'HCM', name: 'CN Hồ Chí Minh', isActive: true },
    ],
  }),
}));

vi.mock('@/features/employees/api', () => ({
  useEmployeeBranches: () => ({
    data: [{ id: 'br-1', name: 'CN Hà Nội' }],
  }),
}));

import { useAuthStore } from '@/stores/auth-store';
import {
  normalizeNotificationFeedResponse,
  normalizeUnreadCountResponse,
} from '@/features/dashboard/api';
import {
  getNotificationBroadcastCapability,
  normalizeNotification,
  resolveNotificationHref,
} from '@/features/notifications/notification-utils';
import { NotificationsCenter } from '@/features/notifications/notifications-center';

function makeAdminUser(): AuthUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    fullName: 'Chủ cửa hàng',
    roles: ['admin'],
    permissions: ['notification:read', 'employee:read'],
    permissionScopes: { 'notification:read': 'ALL', 'employee:read': 'ALL' },
    isSuperAdmin: true,
  };
}

describe('Notifications utils & NotificationsCenter UI', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
  });

  it('chuẩn hóa dữ liệu thông báo cả dạng mảng cũ lẫn object phân trang và lọc bỏ link /dashboard/chat', () => {
    const normalized = normalizeNotification({
      id: 'n-chat',
      type: 'CHAT_MESSAGE',
      title: 'Tin cũ',
      message: 'Nội dung mẫu',
      link: '/dashboard/chat/conv-1',
      isRead: false,
      createdAt: '2026-12-10T08:00:00.000Z',
    });
    assert.equal(normalized.body, 'Nội dung mẫu');
    assert.equal(normalized.message, 'Nội dung mẫu');
    assert.equal(normalized.link, null);
    assert.equal(resolveNotificationHref(normalized), null);

    const validNotif = normalizeNotification({
      id: 'n-ok',
      type: 'BROADCAST',
      title: 'Thông báo mới',
      body: 'Chi tiết lịch',
      actionUrl: '/dashboard/lich',
      isRead: false,
      createdAt: '2026-12-10T08:00:00.000Z',
    });
    assert.equal(resolveNotificationHref(validNotif), '/dashboard/lich');

    // Array response
    const fromArray = normalizeNotificationFeedResponse(
      [
        { id: '1', title: 'A', isRead: false, createdAt: '2026-12-10T08:00:00.000Z' },
        { id: '2', title: 'B', isRead: true, createdAt: '2026-12-10T07:00:00.000Z' },
      ],
      { filter: 'unread', page: 1, limit: 20 },
    );
    assert.equal(fromArray.items.length, 1);
    assert.equal(fromArray.unreadCount, 1);
    assert.equal(fromArray.total, 1);

    // Paginated object response
    const fromPaginated = normalizeNotificationFeedResponse({
      items: [{ id: '3', title: 'C', message: 'Nội dung C', isRead: false }],
      total: 12,
      unreadCount: 4,
      page: 2,
      limit: 10,
    });
    assert.equal(fromPaginated.items[0]?.body, 'Nội dung C');
    assert.equal(fromPaginated.total, 12);
    assert.equal(fromPaginated.unreadCount, 4);
    assert.equal(fromPaginated.page, 2);

    assert.deepEqual(normalizeUnreadCountResponse({ count: 5 }), { count: 5, unreadCount: 5 });
    assert.deepEqual(normalizeUnreadCountResponse({ unreadCount: 7 }), {
      count: 7,
      unreadCount: 7,
    });
  });

  it('phân quyền nút Tạo thông báo chính xác cho Admin (ALL), Quản lý (BRANCH) và ẩn với Nhân viên (NONE)', () => {
    const admin = makeAdminUser();
    useAuthStore.getState().setAuth({
      user: admin,
      accessToken: 't-admin',
      refreshToken: 'r-admin',
    });

    assert.equal(getNotificationBroadcastCapability(useAuthStore.getState().user), 'ALL');
    const adminHtml = renderToStaticMarkup(React.createElement(NotificationsCenter));
    assert.match(adminHtml, /Thông báo/);
    assert.match(adminHtml, /data-notifications-filter="all"/);
    assert.match(adminHtml, /data-notifications-filter="unread"/);
    assert.match(adminHtml, /data-notifications-mark-all/);
    assert.match(adminHtml, /Đọc tất cả/);
    assert.match(adminHtml, /data-notifications-create-button/);
    assert.match(adminHtml, /Tạo thông báo/);
    assert.match(adminHtml, /tabular-nums/);
    assert.match(adminHtml, /Lịch họp đầu tuần/);

    // Admin xem quyền Quản lý -> vẫn hiện nút Tạo thông báo (khóa chi nhánh)
    useAuthStore.getState().setViewAsRole('MANAGER', { id: 'br-1', name: 'CN Hà Nội' });
    assert.equal(getNotificationBroadcastCapability(useAuthStore.getState().user), 'BRANCH');
    const managerHtml = renderToStaticMarkup(React.createElement(NotificationsCenter));
    assert.match(managerHtml, /data-notifications-create-button/);

    // Admin xem quyền Nhân viên -> ẩn hoàn toàn nút Tạo thông báo
    useAuthStore.getState().setViewAsRole('STAFF', { id: 'br-1', name: 'CN Hà Nội' });
    assert.equal(getNotificationBroadcastCapability(useAuthStore.getState().user), 'NONE');
    const staffHtml = renderToStaticMarkup(React.createElement(NotificationsCenter));
    assert.doesNotMatch(staffHtml, /data-notifications-create-button/);
    assert.doesNotMatch(staffHtml, /Tạo thông báo/);
  });

  it('lọc bỏ hoàn toàn cảnh báo chưa chốt lương (PAYROLL_UPCOMING, PAYROLL_OVERDUE) khỏi feed thông báo', () => {
    const paginated = normalizeNotificationFeedResponse({
      items: [
        {
          id: 'n-payroll-overdue',
          type: 'PAYROLL_OVERDUE',
          title: 'Quá hạn chốt lương tháng 11/2026 (10 ngày)',
          body: 'Bảng lương tháng 11/2026 đã quá hạn chốt.',
          isRead: false,
        },
        {
          id: 'n-payroll-upcoming',
          type: 'PAYROLL_UPCOMING',
          title: 'Nhắc hạn chốt lương tháng 12/2026 (còn 2 ngày)',
          body: 'Bảng lương tháng 12/2026 chưa hoàn tất chốt.',
          isRead: false,
        },
        {
          id: 'n-keep',
          type: 'ANNOUNCEMENT',
          title: 'Thông báo chung',
          body: 'Nội dung giữ lại.',
          isRead: false,
        },
      ],
      total: 3,
      unreadCount: 3,
      page: 1,
      limit: 20,
    });

    assert.equal(paginated.items.length, 1);
    assert.equal(paginated.items[0].id, 'n-keep');
    assert.equal(paginated.total, 1);
    assert.equal(paginated.unreadCount, 1);

    const arrayFeed = normalizeNotificationFeedResponse([
      { id: 'a-1', type: 'PAYROLL_OVERDUE', title: 'Quá hạn chốt lương', isRead: false },
      { id: 'a-2', type: 'LEAVE_APPROVED', title: 'Đơn nghỉ phép đã duyệt', isRead: true },
    ]);
    assert.equal(arrayFeed.items.length, 1);
    assert.equal(arrayFeed.items[0].id, 'a-2');
    assert.equal(arrayFeed.total, 1);
    assert.equal(arrayFeed.unreadCount, 0);
  });
});
