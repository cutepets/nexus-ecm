import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'vitest';
import type { AuthUser } from '@nexus/shared';
import {
  DEFAULT_MOBILE_NAV_SLOTS,
  FIXED_CENTER_MOBILE_NAV_HREF,
  MOBILE_NAV_CATALOG,
  MOBILE_NAV_MORE_ID,
  getAvailableMobileNavOptions,
  getCenterMobileNavItem,
  getMoreSheetNavItems,
  resolveMobileBottomNavSlots,
  sanitizeMobileBottomNavSlots,
  updateMobileBottomNavSlot,
} from '@/components/layout/mobile-bottom-nav.config';
import {
  MOBILE_BOTTOM_NAV_STORAGE_KEY,
  getEffectiveUserMobileNavSlots,
  useMobileBottomNavStore,
} from '@/stores/mobile-bottom-nav.store';

function makeUser(overrides: Partial<AuthUser> = {}): AuthUser {
  return {
    id: 'user-1',
    email: 'staff@example.com',
    fullName: 'Nhân viên A',
    roles: ['employee'],
    permissions: ['attendance:read', 'leave:read', 'payslip:read'],
    permissionScopes: {
      'attendance:read': 'SELF',
      'leave:read': 'SELF',
      'payslip:read': 'SELF',
    },
    isSuperAdmin: false,
    ...overrides,
  };
}

function makeHasPermission(user: AuthUser) {
  return (permission: string) => {
    if (user.isSuperAdmin || user.roles.includes('admin') || user.roles.includes('ADMIN')) {
      return true;
    }
    return user.permissions.includes(permission);
  };
}

function installMockLocalStorage() {
  const data = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key: string) {
      return data.has(key) ? (data.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key: string) {
      data.delete(key);
    },
    setItem(key: string, value: string) {
      data.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockStorage },
    configurable: true,
    writable: true,
  });
  return mockStorage;
}

describe('mobile-bottom-nav config & store', () => {
  beforeEach(() => {
    installMockLocalStorage();
    useMobileBottomNavStore.setState({
      slotsByUserId: {},
      hasHydrated: false,
    });
  });

  it('giữ Chấm công cố định ở giữa và loại khỏi danh mục 4 ô hai bên', () => {
    const center = getCenterMobileNavItem();
    assert.equal(center.href, FIXED_CENTER_MOBILE_NAV_HREF);
    assert.equal(center.label, 'Chấm công');
    assert.equal(
      MOBILE_NAV_CATALOG.some((option) => option.id === FIXED_CENTER_MOBILE_NAV_HREF),
      false,
    );
    assert.deepEqual(DEFAULT_MOBILE_NAV_SLOTS, [
      '/dashboard',
      '/dashboard/lich',
      '/dashboard/bang-cong',
      MOBILE_NAV_MORE_ID,
    ]);
  });

  it('sanitize chặn /dashboard/cham-cong, loại trùng và tự bù đủ 4 ô hợp lệ', () => {
    const sanitized = sanitizeMobileBottomNavSlots([
      FIXED_CENTER_MOBILE_NAV_HREF,
      '/dashboard/lich',
      '/dashboard/lich',
      '/khong-ton-tai',
    ]);
    assert.equal(sanitized.length, 4);
    assert.equal(new Set(sanitized).size, 4);
    assert.equal(sanitized.includes(FIXED_CENTER_MOBILE_NAV_HREF), false);
    assert.equal(sanitized[0], '/dashboard/lich');
    assert.equal(sanitized.includes('/dashboard'), true);
  });

  it('updateMobileBottomNavSlot chặn chọn trùng giữa 4 ô và chặn Chấm công', () => {
    const unchangedDup = updateMobileBottomNavSlot(DEFAULT_MOBILE_NAV_SLOTS, 0, '/dashboard/lich');
    assert.deepEqual(unchangedDup, DEFAULT_MOBILE_NAV_SLOTS);

    const unchangedCenter = updateMobileBottomNavSlot(
      DEFAULT_MOBILE_NAV_SLOTS,
      0,
      FIXED_CENTER_MOBILE_NAV_HREF,
    );
    assert.deepEqual(unchangedCenter, DEFAULT_MOBILE_NAV_SLOTS);

    const updated = updateMobileBottomNavSlot(DEFAULT_MOBILE_NAV_SLOTS, 2, '/dashboard/phe-duyet');
    assert.deepEqual(updated, [
      '/dashboard',
      '/dashboard/lich',
      '/dashboard/phe-duyet',
      MOBILE_NAV_MORE_ID,
    ]);
  });

  it('lọc quyền RBAC sống & tự fallback đủ 4 ô hai bên khi thiếu quyền', () => {
    // Nhân viên thường không có quyền xem bảng công (/dashboard/bang-cong)
    const employee = makeUser();
    const hasPermission = makeHasPermission(employee);

    const options = getAvailableMobileNavOptions(hasPermission, employee);
    assert.equal(
      options.some((o) => o.id === '/dashboard/bang-cong'),
      false,
    );
    assert.equal(
      options.some((o) => o.id === '/dashboard/phe-duyet'),
      true,
    );

    const resolved = resolveMobileBottomNavSlots(DEFAULT_MOBILE_NAV_SLOTS, hasPermission, employee);
    assert.equal(resolved.length, 4);
    assert.equal(
      resolved.some((slot) => slot.id === '/dashboard/bang-cong'),
      false,
    );
    assert.deepEqual(
      resolved.map((slot) => slot.id),
      ['/dashboard', '/dashboard/lich', MOBILE_NAV_MORE_ID, '/dashboard/bang-luong'],
    );
  });

  it('Sheet Thêm loại trừ Chấm công và toàn bộ route đang ghim trên thanh 5 ô', () => {
    const admin = makeUser({
      id: 'admin-1',
      roles: ['admin'],
      isSuperAdmin: true,
      permissions: ['company:read'],
      permissionScopes: { 'company:read': 'ALL' },
    });
    const hasPermission = makeHasPermission(admin);
    const pinned = resolveMobileBottomNavSlots(
      ['/dashboard', '/dashboard/lich', '/dashboard/cai-dat', MOBILE_NAV_MORE_ID],
      hasPermission,
      admin,
    );

    const moreItems = getMoreSheetNavItems(pinned, hasPermission, admin);
    const moreHrefs = new Set(moreItems.map((item) => item.href));

    assert.equal(moreHrefs.has(FIXED_CENTER_MOBILE_NAV_HREF), false);
    assert.equal(moreHrefs.has('/dashboard'), false);
    assert.equal(moreHrefs.has('/dashboard/lich'), false);
    assert.equal(moreHrefs.has('/dashboard/cai-dat'), false);
    assert.equal(moreHrefs.has('/dashboard/bang-cong'), true);
    assert.equal(moreHrefs.has('/dashboard/phe-duyet'), true);
  });

  it('lưu tách biệt theo user.id, reset theo đúng user và chống hydration mismatch 2 lớp', () => {
    useMobileBottomNavStore.setState({
      slotsByUserId: {
        'user-a': [
          '/dashboard',
          '/dashboard/phe-duyet',
          '/dashboard/bang-luong',
          MOBILE_NAV_MORE_ID,
        ],
      },
      hasHydrated: false,
    });

    // Trước khi hydrated (SSR & first client render) luôn trả mặc định
    assert.deepEqual(
      getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-a'),
      DEFAULT_MOBILE_NAV_SLOTS,
    );

    // Sau khi hydrated trả đúng cấu hình của user-a, còn user-b vẫn mặc định
    useMobileBottomNavStore.getState().setHasHydrated(true);
    assert.deepEqual(getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-a'), [
      '/dashboard',
      '/dashboard/phe-duyet',
      '/dashboard/bang-luong',
      MOBILE_NAV_MORE_ID,
    ]);
    assert.deepEqual(
      getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-b'),
      DEFAULT_MOBILE_NAV_SLOTS,
    );

    // Lưu cấu hình riêng cho user-b
    useMobileBottomNavStore
      .getState()
      .setUserSlots('user-b', [
        '/dashboard/lich',
        '/dashboard/phe-duyet',
        '/dashboard',
        MOBILE_NAV_MORE_ID,
      ]);
    assert.deepEqual(getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-b'), [
      '/dashboard/lich',
      '/dashboard/phe-duyet',
      '/dashboard',
      MOBILE_NAV_MORE_ID,
    ]);

    // Reset user-a không làm mất cấu hình user-b
    useMobileBottomNavStore.getState().resetUserSlots('user-a');
    assert.deepEqual(
      getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-a'),
      DEFAULT_MOBILE_NAV_SLOTS,
    );
    assert.deepEqual(getEffectiveUserMobileNavSlots(useMobileBottomNavStore.getState(), 'user-b'), [
      '/dashboard/lich',
      '/dashboard/phe-duyet',
      '/dashboard',
      MOBILE_NAV_MORE_ID,
    ]);
  });

  it('rehydrate từ localStorage đúng key và tự sanitize dữ liệu cũ/lỗi', async () => {
    const storage = installMockLocalStorage();
    storage.setItem(
      MOBILE_BOTTOM_NAV_STORAGE_KEY,
      JSON.stringify({
        state: {
          slotsByUserId: {
            'user-c': [
              FIXED_CENTER_MOBILE_NAV_HREF,
              '/dashboard/phe-duyet',
              '/dashboard/phe-duyet',
              '/invalid-route',
            ],
          },
        },
        version: 1,
      }),
    );

    await useMobileBottomNavStore.persist.rehydrate();
    const state = useMobileBottomNavStore.getState();
    assert.equal(state.hasHydrated, true);

    const slots = getEffectiveUserMobileNavSlots(state, 'user-c');
    assert.equal(slots.length, 4);
    assert.equal(slots.includes(FIXED_CENTER_MOBILE_NAV_HREF), false);
    assert.equal(slots[0], '/dashboard/phe-duyet');
    assert.equal(new Set(slots).size, 4);
  });

  it('tự động ánh xạ slot cũ /dashboard/chat sang /dashboard/thong-bao khi sanitize, lưu và rehydrate', async () => {
    const sanitized = sanitizeMobileBottomNavSlots([
      '/dashboard',
      '/dashboard/chat',
      '/dashboard/lich',
      MOBILE_NAV_MORE_ID,
    ]);
    assert.deepEqual(sanitized, [
      '/dashboard',
      '/dashboard/thong-bao',
      '/dashboard/lich',
      MOBILE_NAV_MORE_ID,
    ]);

    const storage = installMockLocalStorage();
    storage.setItem(
      MOBILE_BOTTOM_NAV_STORAGE_KEY,
      JSON.stringify({
        state: {
          slotsByUserId: {
            'user-legacy-chat': [
              '/dashboard',
              '/dashboard/chat',
              '/dashboard/thong-bao',
              MOBILE_NAV_MORE_ID,
            ],
          },
        },
        version: 1,
      }),
    );

    await useMobileBottomNavStore.persist.rehydrate();
    const state = useMobileBottomNavStore.getState();
    const migrated = getEffectiveUserMobileNavSlots(state, 'user-legacy-chat');
    assert.equal(migrated.includes('/dashboard/chat'), false);
    assert.equal(migrated.includes('/dashboard/thong-bao'), true);
    assert.equal(new Set(migrated).size, 4);
  });
});
