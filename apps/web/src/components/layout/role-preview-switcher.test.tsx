import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import type { InternalAxiosRequestConfig } from 'axios';
import { AxiosHeaders } from 'axios';
import type { AuthUser } from '@nexus/shared';

let mockPathname = '/dashboard';

const previewAccount = {
  id: 'user-lan',
  username: 'lan',
  fullName: 'Trần Lan',
  email: 'lan@nexus.local',
  avatarUrl: null,
  avatarPortraitUrl: null,
  avatarCropUrl: null,
  employeeId: 'emp-lan',
  roles: ['employee'],
  roleNames: ['Nhân viên'],
  branches: [{ id: 'br-hn', name: 'CN Hà Nội' }],
  permissions: ['dashboard:read', 'attendance:read'],
  permissionScopes: { 'dashboard:read': 'SELF' as const, 'attendance:read': 'SELF' as const },
};

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
  }),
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

vi.mock('next/image', () => ({
  default: ({ src, alt, ...props }: { src: string; alt: string; [key: string]: unknown }) =>
    React.createElement('img', { src, alt, ...props }),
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

vi.mock('@/features/auth/api', () => ({
  useLogout: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/features/users/self-profile', () => ({
  useMyProfile: () => ({ data: { username: 'admin' } }),
}));

vi.mock('@/features/users/role-preview-accounts', () => ({
  useRolePreviewOwner: () => ({ data: { username: 'admin' } }),
  useRolePreviewAccounts: () => ({ data: [previewAccount] }),
}));

vi.mock('@/features/settings/api', () => ({
  useCompanyBranding: () => ({ data: { companyName: 'Nexus ECM', logoUrl: null } }),
  useRolePreviewBranches: () => ({
    data: [
      { id: 'br-hn', code: 'HN', name: 'CN Hà Nội', isActive: true, displayOrder: 1 },
      { id: 'br-hcm', code: 'HCM', name: 'CN Hồ Chí Minh', isActive: true, displayOrder: 2 },
    ],
    isLoading: false,
  }),
}));

vi.mock('@/features/dashboard/api', () => ({
  globalSearch: vi.fn().mockResolvedValue([]),
  useNotifications: () => ({ data: [] }),
  useUnreadCount: () => ({ data: { count: 0 } }),
  useMarkAllRead: () => ({ mutate: vi.fn() }),
  useMarkNotificationRead: () => ({ mutate: vi.fn() }),
}));

vi.mock('@/features/notifications/notification-sound-dialog', () => ({
  NotificationSoundDialog: () => null,
}));

import { useAuthStore } from '@/stores/auth-store';
import { useMobileBottomNavStore } from '@/stores/mobile-bottom-nav.store';
import {
  getMoreSheetNavItems,
  MOBILE_NAV_MORE_ID,
  resolveMobileBottomNavSlots,
} from '@/components/layout/mobile-bottom-nav.config';
import { MobileBottomNav } from '@/components/layout/mobile-bottom-nav';
import {
  invalidatePreviewScopedQueries,
  RolePreviewSwitcher,
} from '@/components/layout/role-preview-switcher';
import { Sidebar } from '@/components/shell/sidebar';
import { Topbar } from '@/components/shell/topbar';
import { applyRequestAuthHeaders } from '@/lib/api-client';
import { canAccessNavItem, findNavItemForPath } from '@/lib/nav';
import { canAccessSettings } from '@/features/settings/permissions';
import { getVisibleSettingsItems } from '@/features/settings/config';
import {
  MANAGER_PREVIEW_ALL_SCOPES,
  MANAGER_PREVIEW_SCOPES,
  ROLE_PREVIEW_HEADERS,
  ROLE_PREVIEW_STORAGE_KEY,
  readStoredRolePreview,
  readStoredRolePreviewState,
} from '@/stores/role-preview';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

function makeAdminUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-admin',
    email: 'admin@nexus.local',
    fullName: 'Chủ cửa hàng',
    roles: ['admin'],
    permissions: [
      'dashboard:read',
      'employee:read',
      'candidate:read',
      'attendance:read',
      'attendance:create',
      'attendance:update',
      'attendance:review',
      'attendance-policy:update',
      'leave:read',
      'leave:create',
      'leave:approve',
      'timesheet:read',
      'timesheet:update',
      'payslip:read',
      'payslip:update',
      'payslip:pay',
      'payroll-adjustment:read',
      'payroll-adjustment:create',
      'project:read',
      'task:read',
      'document:read',
      'chat:read',
      'notification:read',
      'company:read',
      'rbac:read',
      'security:read',
      'integration:read',
      'storage:read',
      'archive:update',
      'audit:read',
    ],
    permissionScopes: {
      'employee:read': 'ALL',
      'company:read': 'ALL',
      'rbac:read': 'ALL',
      'payslip:read': 'ALL',
    },
    isSuperAdmin: true,
    employeeId: 'emp-admin',
    ...overrides,
  };
}

function makeStaffUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-staff',
    email: 'staff@nexus.local',
    fullName: 'Nhân viên A',
    roles: ['employee'],
    permissions: ['dashboard:read', 'attendance:read', 'attendance:create', 'leave:read'],
    permissionScopes: {
      'attendance:read': 'SELF',
      'leave:read': 'SELF',
    },
    isSuperAdmin: false,
    employeeId: 'emp-staff',
    ...overrides,
  };
}

const originalWindow = globalThis.window;

describe('RolePreviewSwitcher & RBAC role preview', () => {
  beforeEach(() => {
    mockPathname = '/dashboard';
    const sessionStorageMock = createMemoryStorage();
    const localStorageMock = createMemoryStorage();
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: {
        sessionStorage: sessionStorageMock,
        localStorage: localStorageMock,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      },
    });
    useAuthStore.getState().clear();
    useMobileBottomNavStore.setState({
      slotsByUserId: {},
      hasHydrated: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    });
  });

  it('chỉ hiển thị cho tài khoản Admin thật và giữ nguyên nút gạt khi đang xem Quản lý/Nhân viên', () => {
    const admin = makeAdminUser();
    useAuthStore.getState().setAuth({
      user: admin,
      accessToken: 'token-admin',
      refreshToken: 'refresh-admin',
    });

    const adminHtml = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.match(adminHtml, /data-role-preview-switcher/);
    assert.match(adminHtml, /data-active-role="ADMIN"/);
    assert.match(adminHtml, /Xem quyền/);
    // Bố cục 2 ô: Tài khoản (mặc định là chính admin) và Chi nhánh (khóa ở Tất cả chi nhánh)
    assert.match(adminHtml, /<label for="role-preview-account-select"[^>]*>Tài khoản<\/label>/);
    assert.match(
      adminHtml,
      /<option value="ADMIN" selected="">Chủ cửa hàng \(Mặc định · @admin\)<\/option>/,
    );
    assert.match(adminHtml, /<option value="MANAGER">Vai trò: Quản lý<\/option>/);
    assert.match(adminHtml, /<option value="STAFF">Vai trò: Nhân viên<\/option>/);
    assert.match(adminHtml, /<label for="role-preview-branch-select"[^>]*>Chi nhánh<\/label>/);
    assert.match(adminHtml, /<select [^>]*id="role-preview-branch-select"[^>]*disabled=""/);
    assert.match(adminHtml, /<option value="" selected="">Tất cả chi nhánh<\/option>/);

    // Chuyển sang Quản lý mặc định — giữ Tất cả chi nhánh (viewAsBranchId = null) và có option Tất cả chi nhánh ở đầu danh sách
    useAuthStore.getState().setViewAsRole('MANAGER');
    const managerAllHtml = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.match(managerAllHtml, /data-role-preview-switcher/);
    assert.match(managerAllHtml, /data-active-role="MANAGER"/);
    assert.doesNotMatch(managerAllHtml, /data-active-branch-id=/);
    assert.match(managerAllHtml, /<option value="MANAGER" selected="">Vai trò: Quản lý<\/option>/);
    assert.match(managerAllHtml, /data-role-preview-branch-picker/);
    assert.match(managerAllHtml, /<option value="" selected="">Tất cả chi nhánh<\/option>/);
    assert.match(managerAllHtml, /CN Hà Nội/);
    assert.match(managerAllHtml, /CN Hồ Chí Minh/);

    // Chuyển sang Quản lý lọc 1 chi nhánh cụ thể
    useAuthStore.getState().setViewAsRole('MANAGER', { id: 'br-hn', name: 'CN Hà Nội' });
    const managerHtml = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.match(managerHtml, /data-role-preview-switcher/);
    assert.match(managerHtml, /data-active-role="MANAGER"/);
    assert.match(managerHtml, /data-active-branch-id="br-hn"/);
    assert.match(managerHtml, /<option value="MANAGER" selected="">Vai trò: Quản lý<\/option>/);
    assert.match(managerHtml, /data-role-preview-branch-picker/);
    assert.match(managerHtml, /<option value="">Tất cả chi nhánh<\/option>/);
    assert.match(managerHtml, /CN Hà Nội/);
    assert.match(managerHtml, /CN Hồ Chí Minh/);

    // Chuyển sang Nhân viên — nút gạt vẫn hiển thị cùng ô chọn Chi nhánh (không có option Tất cả chi nhánh)
    useAuthStore.getState().setViewAsRole('STAFF', { id: 'br-hcm', name: 'CN Hồ Chí Minh' });
    const staffHtml = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.match(staffHtml, /data-role-preview-switcher/);
    assert.match(staffHtml, /data-active-role="STAFF"/);
    assert.match(staffHtml, /data-active-branch-id="br-hcm"/);
    assert.match(staffHtml, /<option value="STAFF" selected="">Vai trò: Nhân viên<\/option>/);
    assert.match(staffHtml, /data-role-preview-branch-picker/);
    assert.doesNotMatch(staffHtml, /Tất cả chi nhánh/);
  });

  it('ẩn hoàn toàn với tài khoản thường và chặn tuyệt đối nâng quyền', () => {
    const staff = makeStaffUser();
    useAuthStore.getState().setAuth({
      user: staff,
      accessToken: 'token-staff',
      refreshToken: 'refresh-staff',
    });

    const html = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.equal(html, '');

    // Cố gọi setViewAsRole trên user thường không làm đổi quyền
    useAuthStore.getState().setViewAsRole('MANAGER');
    assert.equal(useAuthStore.getState().viewAsRole, 'ADMIN');
    assert.equal(useAuthStore.getState().user?.isSuperAdmin, false);
    assert.equal(useAuthStore.getState().hasPermission('employee:read'), false);
    assert.equal(useAuthStore.getState().hasPermission('rbac:read'), false);
  });

  it('mô phỏng chính xác quyền Quản lý (BRANCH) và Nhân viên (SELF), lưu theo phiên và reset khi đăng xuất/đổi tài khoản', () => {
    const admin = makeAdminUser();
    useAuthStore.getState().setAuth({
      user: admin,
      accessToken: 'token-1',
      refreshToken: 'refresh-1',
    });

    const prevHasPermission = useAuthStore.getState().hasPermission;

    // 0. Gạt sang Quản lý mặc định (Tất cả chi nhánh): viewAsBranchId = null, scope ALL, vẫn ẩn quyền Admin
    useAuthStore.getState().setViewAsRole('MANAGER');
    const managerAllState = useAuthStore.getState();
    assert.notEqual(managerAllState.hasPermission, prevHasPermission);
    assert.equal(managerAllState.realUser?.isSuperAdmin, true);
    assert.equal(managerAllState.user?.isSuperAdmin, false);
    assert.equal(managerAllState.user?.branchId, null);
    assert.equal(managerAllState.viewAsBranchId, null);
    assert.equal(managerAllState.viewAsBranchName, null);
    assert.deepEqual(managerAllState.user?.roles, ['manager']);
    assert.deepEqual(managerAllState.user?.permissionScopes, MANAGER_PREVIEW_ALL_SCOPES);
    assert.equal(managerAllState.user?.permissionScopes?.['employee:read'], 'ALL');
    assert.equal(managerAllState.user?.permissionScopes?.['payslip:read'], 'ALL');
    assert.equal(managerAllState.hasPermission('rbac:read'), false);
    assert.equal(managerAllState.hasPermission('company:read'), false);
    assert.deepEqual(readStoredRolePreviewState(admin.id), {
      role: 'MANAGER',
      branchId: null,
      branchName: null,
    });

    // 1. Gạt sang Quản lý kèm 1 chi nhánh cụ thể: scope chuyển về BRANCH
    useAuthStore.getState().setViewAsRole('MANAGER', { id: 'br-hn', name: 'CN Hà Nội' });
    const managerState = useAuthStore.getState();
    assert.equal(managerState.realUser?.isSuperAdmin, true);
    assert.equal(managerState.user?.isSuperAdmin, false);
    assert.equal(managerState.user?.branchId, 'br-hn');
    assert.equal(managerState.viewAsBranchId, 'br-hn');
    assert.equal(managerState.viewAsBranchName, 'CN Hà Nội');
    assert.deepEqual(managerState.user?.roles, ['manager']);
    assert.deepEqual(managerState.user?.permissionScopes, MANAGER_PREVIEW_SCOPES);
    assert.equal(managerState.user?.permissionScopes?.['employee:read'], 'BRANCH');
    assert.equal(managerState.user?.permissionScopes?.['payslip:read'], 'BRANCH');
    assert.equal(managerState.hasPermission('attendance:review'), true);
    assert.equal(managerState.hasPermission('leave:approve'), true);
    assert.equal(managerState.hasPermission('project:read'), true);
    assert.equal(managerState.hasPermission('notification:read'), true);
    assert.equal(managerState.hasPermission('chat:read'), false);
    assert.equal(managerState.hasPermission('rbac:read'), false);
    assert.equal(managerState.hasPermission('company:read'), false);
    assert.equal(managerState.hasPermission('candidate:read'), false);

    // Ẩn các mục quản trị hệ thống cấp ALL & Phân quyền
    const managerSettingsIds = getVisibleSettingsItems(managerState.user).map((item) => item.id);
    assert.equal(managerSettingsIds.includes('roles'), false);
    assert.equal(managerSettingsIds.includes('company'), false);
    assert.equal(managerSettingsIds.includes('integration'), false);
    assert.equal(managerSettingsIds.includes('storage'), false);
    assert.equal(managerSettingsIds.includes('backup-maintenance'), false);
    assert.equal(managerSettingsIds.includes('audit-log'), false);
    const rbacRoute = findNavItemForPath('/dashboard/phan-quyen');
    assert.ok(rbacRoute);
    assert.equal(canAccessNavItem(rbacRoute, managerState.hasPermission, managerState.user), false);

    // Lưu phiên kèm chi nhánh trong sessionStorage
    assert.equal(readStoredRolePreview(admin.id), 'MANAGER');
    assert.deepEqual(readStoredRolePreviewState(admin.id), {
      role: 'MANAGER',
      branchId: 'br-hn',
      branchName: 'CN Hà Nội',
    });
    assert.ok(window.sessionStorage.getItem(ROLE_PREVIEW_STORAGE_KEY));

    // Đổi chi nhánh về Tất cả chi nhánh -> scope trở lại ALL, branchId = null
    useAuthStore.getState().setViewAsBranch(null);
    assert.equal(useAuthStore.getState().user?.branchId, null);
    assert.equal(useAuthStore.getState().viewAsBranchId, null);
    assert.equal(useAuthStore.getState().user?.permissionScopes?.['employee:read'], 'ALL');

    // Chọn lại chi nhánh cụ thể trong lúc xem quyền Quản lý
    useAuthStore.getState().setViewAsBranch({ id: 'br-hcm', name: 'CN Hồ Chí Minh' });
    assert.equal(useAuthStore.getState().user?.branchId, 'br-hcm');
    assert.equal(useAuthStore.getState().user?.permissionScopes?.['employee:read'], 'BRANCH');
    assert.equal(useAuthStore.getState().viewAsBranchName, 'CN Hồ Chí Minh');
    assert.deepEqual(readStoredRolePreviewState(admin.id), {
      role: 'MANAGER',
      branchId: 'br-hcm',
      branchName: 'CN Hồ Chí Minh',
    });

    // Đồng bộ /auth/me cùng phiên giữ nguyên trạng thái preview + chi nhánh
    useAuthStore.getState().setAuth({
      user: { ...admin, fullName: 'Chủ cửa hàng (Cập nhật)' },
      accessToken: 'token-1',
      refreshToken: 'refresh-1',
    });
    assert.equal(useAuthStore.getState().viewAsRole, 'MANAGER');
    assert.equal(useAuthStore.getState().viewAsBranchId, 'br-hcm');
    assert.equal(useAuthStore.getState().user?.branchId, 'br-hcm');
    assert.equal(useAuthStore.getState().user?.fullName, 'Chủ cửa hàng (Cập nhật)');
    assert.equal(useAuthStore.getState().realUser?.isSuperAdmin, true);

    // 2. Gạt sang Nhân viên (giữ nguyên chi nhánh đã chọn)
    useAuthStore.getState().setViewAsRole('STAFF');
    const staffState = useAuthStore.getState();
    assert.equal(staffState.user?.isSuperAdmin, false);
    assert.equal(staffState.user?.branchId, 'br-hcm');
    assert.deepEqual(staffState.user?.roles, ['employee']);
    assert.equal(staffState.user?.permissionScopes?.['attendance:read'], 'SELF');
    assert.equal(staffState.user?.permissionScopes?.['payslip:read'], 'SELF');
    assert.equal(staffState.user?.permissionScopes?.['payroll-adjustment:read'], 'SELF');
    assert.equal(staffState.hasPermission('attendance:read'), true);
    assert.equal(staffState.hasPermission('timesheet:read'), true);
    assert.equal(staffState.hasPermission('payslip:read'), true);
    assert.equal(staffState.hasPermission('payroll-adjustment:read'), true);
    assert.equal(staffState.hasPermission('task:read'), true);
    assert.equal(staffState.hasPermission('document:read'), true);
    assert.equal(staffState.hasPermission('notification:read'), true);
    assert.equal(staffState.hasPermission('chat:read'), false);
    // Không có quyền quản trị/duyệt/khóa kỳ/tính lại/sửa quản trị
    assert.equal(staffState.hasPermission('employee:read'), false);
    assert.equal(staffState.hasPermission('candidate:read'), false);
    assert.equal(staffState.hasPermission('project:read'), false);
    assert.equal(staffState.hasPermission('leave:approve'), false);
    assert.equal(staffState.hasPermission('attendance:review'), false);
    assert.equal(staffState.hasPermission('timesheet:update'), false);
    assert.equal(staffState.hasPermission('payslip:update'), false);
    assert.equal(staffState.hasPermission('payslip:pay'), false);
    assert.equal(staffState.hasPermission('payroll-adjustment:create'), false);
    assert.equal(staffState.hasPermission('attendance-policy:update'), false);
    assert.equal(canAccessSettings(staffState.user), false);

    // Các route bị ẩn cho Nhân viên đều trả canAccessNavItem = false (trigger redirect về /dashboard)
    for (const blockedPath of [
      '/dashboard/cai-dat',
      '/dashboard/phan-quyen',
      '/dashboard/nhan-vien',
    ]) {
      const route = findNavItemForPath(blockedPath);
      assert.ok(route, `Expected route definition for ${blockedPath}`);
      assert.equal(canAccessNavItem(route, staffState.hasPermission, staffState.user), false);
    }

    // 3. Đổi tài khoản mới -> tự động reset về ADMIN
    useAuthStore.getState().setAuth({
      user: makeAdminUser({ id: 'user-admin-2', email: 'admin2@nexus.local' }),
      accessToken: 'token-2',
      refreshToken: 'refresh-2',
    });
    assert.equal(useAuthStore.getState().viewAsRole, 'ADMIN');
    assert.equal(window.sessionStorage.getItem(ROLE_PREVIEW_STORAGE_KEY), null);

    // 4. Đăng xuất -> tự động reset về ADMIN và xóa sessionStorage
    useAuthStore.getState().setViewAsRole('STAFF');
    assert.equal(useAuthStore.getState().viewAsRole, 'STAFF');
    useAuthStore.getState().clear();
    assert.equal(useAuthStore.getState().viewAsRole, 'ADMIN');
    assert.equal(useAuthStore.getState().realUser, null);
    assert.equal(window.sessionStorage.getItem(ROLE_PREVIEW_STORAGE_KEY), null);
  });

  it('tự lọc lại MobileBottomNav 5 ô, Sheet Thêm, Sidebar và Topbar badge tức thì khi đổi quyền', () => {
    const admin = makeAdminUser();
    useAuthStore.getState().setAuth({
      user: admin,
      accessToken: 'token-nav',
      refreshToken: 'refresh-nav',
    });
    useMobileBottomNavStore.setState({
      slotsByUserId: {
        [admin.id]: [
          '/dashboard',
          '/dashboard/nhan-vien',
          '/dashboard/cai-dat',
          MOBILE_NAV_MORE_ID,
        ],
      },
      hasHydrated: true,
    });

    // Ở mức Admin: hiện cả Nhân viên, Cài đặt, không có badge preview
    const adminNavHtml = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.match(adminNavHtml, /href="\/dashboard\/nhan-vien"/);
    assert.match(adminNavHtml, /href="\/dashboard\/cai-dat"/);
    const adminTopbarHtml = renderToStaticMarkup(React.createElement(Topbar));
    assert.doesNotMatch(adminTopbarHtml, /data-topbar-role-preview-badge/);
    assert.match(adminTopbarHtml, /aria-label="Cài đặt"/);

    // Gạt sang Nhân viên kèm chi nhánh: Topbar hiện badge kèm tên chi nhánh; Sidebar mở Thông báo và không còn Chat
    useAuthStore.getState().setViewAsRole('STAFF', { id: 'br-hn', name: 'CN Hà Nội' });
    const staffNavHtml = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.doesNotMatch(staffNavHtml, /href="\/dashboard\/nhan-vien"/);
    assert.doesNotMatch(staffNavHtml, /href="\/dashboard\/cai-dat"/);
    assert.match(staffNavHtml, /href="\/dashboard"/);
    assert.match(staffNavHtml, /href="\/dashboard\/lich"/);
    assert.match(staffNavHtml, /href="\/dashboard\/bang-cong"/);
    assert.match(staffNavHtml, /href="\/dashboard\/cham-cong"/);

    const staffState = useAuthStore.getState();
    const resolvedStaffSlots = resolveMobileBottomNavSlots(
      useMobileBottomNavStore.getState().slotsByUserId[admin.id],
      staffState.hasPermission,
      staffState.user,
    );
    assert.equal(resolvedStaffSlots.length, 4);
    const staffMoreHrefs = getMoreSheetNavItems(
      resolvedStaffSlots,
      staffState.hasPermission,
      staffState.user,
    ).map((item) => item.href);
    assert.equal(staffMoreHrefs.includes('/dashboard/nhan-vien'), false);
    assert.equal(staffMoreHrefs.includes('/dashboard/ung-vien'), false);
    assert.equal(staffMoreHrefs.includes('/dashboard/du-an'), false);
    assert.equal(staffMoreHrefs.includes('/dashboard/cai-dat'), false);
    assert.equal(staffMoreHrefs.includes('/dashboard/chat'), false);
    assert.equal(staffMoreHrefs.includes('/dashboard/thong-bao'), true);

    const staffSidebarHtml = renderToStaticMarkup(React.createElement(Sidebar, { open: true }));
    assert.doesNotMatch(staffSidebarHtml, /href="\/dashboard\/nhan-vien"/);
    assert.doesNotMatch(staffSidebarHtml, /href="\/dashboard\/ung-vien"/);
    assert.doesNotMatch(staffSidebarHtml, /href="\/dashboard\/du-an"/);
    assert.doesNotMatch(staffSidebarHtml, /href="\/dashboard\/chat"/);
    assert.match(staffSidebarHtml, /href="\/dashboard\/thong-bao"/);
    assert.match(staffSidebarHtml, /href="\/dashboard\/bang-cong"/);
    assert.match(staffSidebarHtml, /href="\/dashboard\/bang-luong"/);

    const staffTopbarHtml = renderToStaticMarkup(React.createElement(Topbar));
    assert.match(staffTopbarHtml, /data-topbar-role-preview-badge/);
    assert.match(staffTopbarHtml, /data-preview-role="STAFF"/);
    assert.match(staffTopbarHtml, /data-preview-branch-id="br-hn"/);
    assert.match(staffTopbarHtml, /aria-label="Đang xem quyền Nhân viên · CN Hà Nội"/);
    assert.match(staffTopbarHtml, /Nhân viên · CN Hà Nội/);
    assert.doesNotMatch(staffTopbarHtml, /aria-label="Cài đặt"/);

    // Gạt sang Quản lý mặc định (Tất cả chi nhánh): Topbar hiện badge Quản lý · Tất cả chi nhánh
    useAuthStore.getState().setViewAsRole('MANAGER');
    const managerAllTopbarHtml = renderToStaticMarkup(React.createElement(Topbar));
    assert.match(managerAllTopbarHtml, /data-topbar-role-preview-badge/);
    assert.match(managerAllTopbarHtml, /data-preview-role="MANAGER"/);
    assert.doesNotMatch(managerAllTopbarHtml, /data-preview-branch-id=/);
    assert.match(managerAllTopbarHtml, /aria-label="Đang xem quyền Quản lý · Tất cả chi nhánh"/);

    // Gạt sang Quản lý kèm chi nhánh: Topbar hiện badge Quản lý · CN Hồ Chí Minh
    useAuthStore.getState().setViewAsRole('MANAGER', { id: 'br-hcm', name: 'CN Hồ Chí Minh' });
    const managerTopbarHtml = renderToStaticMarkup(React.createElement(Topbar));
    assert.match(managerTopbarHtml, /data-topbar-role-preview-badge/);
    assert.match(managerTopbarHtml, /data-preview-role="MANAGER"/);
    assert.match(managerTopbarHtml, /data-preview-branch-id="br-hcm"/);
    assert.match(managerTopbarHtml, /aria-label="Đang xem quyền Quản lý · CN Hồ Chí Minh"/);

    const managerSidebarHtml = renderToStaticMarkup(React.createElement(Sidebar, { open: true }));
    assert.match(managerSidebarHtml, /href="\/dashboard\/nhan-vien"/);
    assert.match(managerSidebarHtml, /href="\/dashboard\/du-an"/);
    assert.match(managerSidebarHtml, /href="\/dashboard\/thong-bao"/);
    assert.doesNotMatch(managerSidebarHtml, /href="\/dashboard\/chat"/);
    assert.doesNotMatch(managerSidebarHtml, /href="\/dashboard\/ung-vien"/);

    // Gạt về lại Admin: khôi phục nguyên 4 ô đã ghim, tắt badge & xóa branch preview
    useAuthStore.getState().setViewAsRole('ADMIN');
    assert.equal(useAuthStore.getState().viewAsBranchId, null);
    assert.equal(useAuthStore.getState().viewAsBranchName, null);
    const restoredNavHtml = renderToStaticMarkup(React.createElement(MobileBottomNav));
    assert.match(restoredNavHtml, /href="\/dashboard\/nhan-vien"/);
    assert.match(restoredNavHtml, /href="\/dashboard\/cai-dat"/);
    const restoredTopbarHtml = renderToStaticMarkup(React.createElement(Topbar));
    assert.doesNotMatch(restoredTopbarHtml, /data-topbar-role-preview-badge/);
  });

  it('gắn đúng header X-View-As-Role và X-View-As-Branch-Id, bỏ qua cho skipRolePreview/auth và invalidate cache khi đổi', () => {
    const admin = makeAdminUser();
    useAuthStore.getState().setAuth({
      user: admin,
      accessToken: 'token-hdr',
      refreshToken: 'refresh-hdr',
    });

    const makeConfig = (
      url: string,
      extra: Partial<InternalAxiosRequestConfig> = {},
    ): InternalAxiosRequestConfig => ({
      url,
      headers: new AxiosHeaders(),
      ...extra,
    });

    // Ở ADMIN: không gắn 2 header preview
    const adminReq = applyRequestAuthHeaders(makeConfig('/employees'));
    assert.equal(adminReq.headers[ROLE_PREVIEW_HEADERS.ROLE], undefined);
    assert.equal(adminReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], undefined);

    // Gạt sang MANAGER mặc định (Tất cả chi nhánh): chỉ gắn X-View-As-Role, không gắn X-View-As-Branch-Id
    useAuthStore.getState().setViewAsRole('MANAGER');
    const managerAllReq = applyRequestAuthHeaders(makeConfig('/employees'));
    assert.equal(managerAllReq.headers[ROLE_PREVIEW_HEADERS.ROLE], 'MANAGER');
    assert.equal(managerAllReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], undefined);

    // Gạt sang MANAGER + CN Hà Nội: tự động gắn cả 2 header
    useAuthStore.getState().setViewAsRole('MANAGER', { id: 'br-hn', name: 'CN Hà Nội' });
    const managerReq = applyRequestAuthHeaders(makeConfig('/employees'));
    assert.equal(managerReq.headers[ROLE_PREVIEW_HEADERS.ROLE], 'MANAGER');
    assert.equal(managerReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], 'br-hn');

    // Request gắn skipRolePreview: true (lấy danh sách chi nhánh cho switcher) không gửi 2 header
    const branchListReq = applyRequestAuthHeaders(
      makeConfig('/settings/branches', { skipRolePreview: true }),
    );
    assert.equal(branchListReq.headers[ROLE_PREVIEW_HEADERS.ROLE], undefined);
    assert.equal(branchListReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], undefined);

    // Request /auth/me không gửi 2 header để giữ realUser nguyên vẹn
    const authMeReq = applyRequestAuthHeaders(makeConfig('/auth/me'));
    assert.equal(authMeReq.headers[ROLE_PREVIEW_HEADERS.ROLE], undefined);
    assert.equal(authMeReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], undefined);

    // Đổi sang STAFF + CN Hồ Chí Minh
    useAuthStore.getState().setViewAsRole('STAFF', { id: 'br-hcm', name: 'CN Hồ Chí Minh' });
    const staffReq = applyRequestAuthHeaders(makeConfig('/payroll/payslips'));
    assert.equal(staffReq.headers[ROLE_PREVIEW_HEADERS.ROLE], 'STAFF');
    assert.equal(staffReq.headers[ROLE_PREVIEW_HEADERS.BRANCH_ID], 'br-hcm');

    // Kiểm tra invalidatePreviewScopedQueries chỉ invalidate dữ liệu nghiệp vụ, giữ auth/system/branding/role-preview
    const qc = new QueryClient();
    const invalidateSpy = vi.spyOn(qc, 'invalidateQueries');
    invalidatePreviewScopedQueries(qc);
    assert.equal(invalidateSpy.mock.calls.length, 1);
    const filterArg = invalidateSpy.mock.calls[0]?.[0];
    assert.ok(filterArg && typeof filterArg.predicate === 'function');
    assert.equal(filterArg.predicate({ queryKey: ['payroll', 'payslips'] } as never), true);
    assert.equal(filterArg.predicate({ queryKey: ['notifications', 'feed'] } as never), true);
    assert.equal(filterArg.predicate({ queryKey: ['auth', 'me'] } as never), false);
    assert.equal(filterArg.predicate({ queryKey: ['system', 'database-health'] } as never), false);
    assert.equal(filterArg.predicate({ queryKey: ['settings', 'branding'] } as never), false);
    assert.equal(filterArg.predicate({ queryKey: ['role-preview', 'branches'] } as never), false);
  });

  it('xem đúng quyền của một tài khoản cụ thể và quay lại tài khoản mặc định', () => {
    const admin = makeAdminUser();
    const session = { user: admin, accessToken: 'token-acc', refreshToken: 'refresh-acc' };
    const request = (extra: Partial<InternalAxiosRequestConfig> = {}) =>
      applyRequestAuthHeaders({ url: '/employees', headers: new AxiosHeaders(), ...extra }).headers;
    useAuthStore.getState().setAuth(session);
    useAuthStore.getState().setViewAsAccount(previewAccount);

    const state = useAuthStore.getState();
    assert.equal(state.user?.id, 'user-lan');
    assert.deepEqual(state.user?.permissions, previewAccount.permissions);
    assert.equal(state.user?.isSuperAdmin, false);
    assert.equal(state.realUser?.id, admin.id);

    // Chỉ gửi header tài khoản; request của Admin thật không gửi
    assert.equal(request()[ROLE_PREVIEW_HEADERS.USER_ID], 'user-lan');
    assert.equal(request()[ROLE_PREVIEW_HEADERS.ROLE], undefined);
    assert.equal(request({ skipRolePreview: true })[ROLE_PREVIEW_HEADERS.USER_ID], undefined);

    const html = renderToStaticMarkup(React.createElement(RolePreviewSwitcher));
    assert.match(html, /<option value="user-lan" selected="">Trần Lan \(Nhân viên · @lan\)/);
    assert.match(html, /CN Hà Nội/);
    assert.match(
      renderToStaticMarkup(React.createElement(Topbar)),
      /aria-label="Đang xem quyền Trần Lan"/,
    );
    const sidebar = renderToStaticMarkup(React.createElement(Sidebar, { open: true }));
    assert.doesNotMatch(sidebar, /href="\/dashboard\/nhan-vien"/);

    // Đồng bộ lại phiên Admin (/auth/me) và tải lại trang vẫn giữ người đang xem
    useAuthStore.getState().setAuth(session);
    assert.equal(useAuthStore.getState().user?.id, 'user-lan');
    assert.equal(readStoredRolePreviewState(admin.id).account?.id, 'user-lan');

    useAuthStore.getState().setViewAsRole('ADMIN');
    assert.equal(useAuthStore.getState().viewAsAccount, null);
    assert.equal(useAuthStore.getState().user?.id, admin.id);
    assert.equal(request()[ROLE_PREVIEW_HEADERS.USER_ID], undefined);
  });

  it('tài khoản thường không thể xem quyền người khác', () => {
    const staff = makeAdminUser({ id: 'user-staff', roles: ['employee'], isSuperAdmin: false });
    useAuthStore.getState().setAuth({ user: staff, accessToken: 't', refreshToken: 'r' });
    useAuthStore.getState().setViewAsAccount(previewAccount);
    assert.equal(useAuthStore.getState().viewAsAccount, null);
    assert.equal(useAuthStore.getState().user?.id, 'user-staff');
  });
});
