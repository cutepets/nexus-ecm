import type { ExecutionContext } from '@nestjs/common';
import { vi } from 'vitest';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import type { PrismaService } from '../../core/prisma/prisma.service';
import {
  MANAGER_PREVIEW_ALL_SCOPES,
  MANAGER_PREVIEW_SCOPES,
  RolePreviewGuard,
  STAFF_PREVIEW_SCOPES,
} from './role-preview.guard';

function createHttpContext(user: RequestUser | undefined, headers: Record<string, string> = {}) {
  const req = { user, headers };
  const ctx = {
    getType: () => 'http',
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
  return { ctx, req };
}

function createPrismaMock() {
  return {
    branch: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
    employee: {
      findMany: vi.fn(),
    },
  };
}

describe('RolePreviewGuard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ignores X-View-As-* headers for non-admin users (zero privilege escalation)', async () => {
    const prisma = createPrismaMock();
    const guard = new RolePreviewGuard(prisma as unknown as PrismaService);
    const staffUser: RequestUser = {
      id: 'user-staff',
      email: 'staff@nexus.local',
      roles: ['employee'],
      permissions: ['attendance:read', 'notification:read'],
      permissionScopes: { 'attendance:read': 'SELF', 'notification:read': 'SELF' },
      primaryBranchId: 'branch-a',
      employeeId: 'emp-staff',
      isSuperAdmin: false,
    };

    const { ctx, req } = createHttpContext(staffUser, {
      'x-view-as-role': 'MANAGER',
      'x-view-as-branch-id': 'branch-b',
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user).toEqual(staffUser);
    expect(prisma.branch.findFirst).not.toHaveBeenCalled();
    expect(prisma.employee.findMany).not.toHaveBeenCalled();
  });

  it('keeps real Admin untouched when X-View-As-Role header is absent or ADMIN', async () => {
    const prisma = createPrismaMock();
    const guard = new RolePreviewGuard(prisma as unknown as PrismaService);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['rbac:update', 'settings:update'],
      permissionScopes: { 'rbac:update': 'ALL', 'settings:update': 'ALL' },
      primaryBranchId: 'branch-a',
      employeeId: 'employee_admin',
      isSuperAdmin: true,
    };

    const { ctx, req } = createHttpContext(adminUser, { 'x-view-as-role': 'ADMIN' });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user?.isSuperAdmin).toBe(true);
    expect(req.user?.permissions).toContain('rbac:update');
  });

  it('downgrades Admin to MANAGER across ALL active branches by default when X-View-As-Branch-Id is absent or ALL', async () => {
    const prisma = createPrismaMock();
    prisma.branch.findMany.mockResolvedValue([
      { id: 'branch-ct' },
      { id: 'branch-kt' },
      { id: 'branch-nk' },
      { id: 'branch-th' },
    ]);
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'employee_admin',
        employeeNo: 'ADMIN-001',
        jobTitle: 'Giám đốc',
        primaryBranchId: 'branch-ct',
        position: { title: 'Giám Đốc' },
        user: {
          id: 'user-admin',
          isActive: true,
          roles: [{ role: { code: 'admin', name: 'Quản trị viên' } }],
        },
      },
      {
        id: 'emp-mgr-all',
        employeeNo: 'QL001',
        jobTitle: 'Quản lý',
        primaryBranchId: 'branch-kt',
        position: { title: 'Quản lý' },
        user: {
          id: 'user-mgr-1',
          isActive: true,
          roles: [{ role: { code: 'manager', name: 'Quản lý' } }],
        },
      },
    ]);

    const guard = new RolePreviewGuard(prisma as unknown as PrismaService);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['rbac:update', 'settings:update', 'security:update', 'audit:read'],
      permissionScopes: {
        'rbac:update': 'ALL',
        'settings:update': 'ALL',
        'security:update': 'ALL',
        'audit:read': 'ALL',
      },
      primaryBranchId: 'branch-ct',
      employeeId: 'employee_admin',
      isSuperAdmin: true,
    };

    const headerCases: Array<Record<string, string>> = [
      { 'x-view-as-role': 'MANAGER' },
      { 'x-view-as-role': 'MANAGER', 'x-view-as-branch-id': '' },
      { 'x-view-as-role': 'MANAGER', 'x-view-as-branch-id': 'ALL' },
    ];

    for (const headers of headerCases) {
      const { ctx, req } = createHttpContext(adminUser, headers);
      await expect(guard.canActivate(ctx)).resolves.toBe(true);
      expect(req.user?.isSuperAdmin).toBe(false);
      expect(req.user?.branchId).toBeNull();
      expect(req.user?.primaryBranchId).toBeNull();
      expect(req.user?.branchAssignments?.map((item) => item.branchId)).toEqual([
        'branch-ct',
        'branch-kt',
        'branch-nk',
        'branch-th',
      ]);
      expect(req.user?.employeeId).toBe('emp-mgr-all');
      expect(req.user?.roles).toEqual(['manager']);
      expect(req.user?.permissionScopes).toEqual(MANAGER_PREVIEW_ALL_SCOPES);
      expect(
        Object.values(req.user?.permissionScopes ?? {}).every((scope) => scope === 'ALL'),
      ).toBe(true);
      expect(req.user?.permissions).not.toContain('rbac:read');
      expect(req.user?.permissions).not.toContain('settings:read');
      expect(req.user?.permissions).not.toContain('security:read');
      expect(req.user?.permissions).not.toContain('audit:read');
    }

    expect(prisma.branch.findFirst).not.toHaveBeenCalled();
    expect(prisma.branch.findMany).toHaveBeenCalledWith({
      where: { isActive: true },
      orderBy: [{ displayOrder: 'asc' }, { code: 'asc' }],
      select: { id: true },
    });
  });

  it('downgrades Admin to MANAGER scoped to selected branch with non-director manager employee context', async () => {
    const prisma = createPrismaMock();
    prisma.branch.findFirst.mockResolvedValueOnce({ id: 'branch-nk' });
    prisma.employee.findMany.mockResolvedValueOnce([
      {
        id: 'employee_admin',
        employeeNo: 'ADMIN-001',
        jobTitle: 'Nhân viên',
        primaryBranchId: 'branch-nk',
        position: { title: 'Giám Đốc' },
        user: {
          id: 'user-admin',
          isActive: true,
          roles: [{ role: { code: 'admin', name: 'Quản trị viên' } }],
        },
      },
      {
        id: 'emp-staff-1',
        employeeNo: 'NV001',
        jobTitle: 'Nhân viên',
        primaryBranchId: 'branch-nk',
        position: { title: 'Nhân Viên' },
        user: {
          id: 'user-1',
          isActive: true,
          roles: [{ role: { code: 'employee', name: 'Nhân viên' } }],
        },
      },
      {
        id: 'emp-mgr-1',
        employeeNo: 'QL001',
        jobTitle: 'Quản lý',
        primaryBranchId: 'branch-nk',
        position: { title: 'Quản lý' },
        user: {
          id: 'user-mgr-1',
          isActive: true,
          roles: [{ role: { code: 'manager', name: 'Quản lý' } }],
        },
      },
    ]);

    const guard = new RolePreviewGuard(prisma as unknown as PrismaService);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['rbac:update', 'settings:update', 'security:update'],
      permissionScopes: {
        'rbac:update': 'ALL',
        'settings:update': 'ALL',
        'security:update': 'ALL',
      },
      primaryBranchId: 'branch-other',
      employeeId: 'employee_admin',
      isSuperAdmin: true,
    };

    const { ctx, req } = createHttpContext(adminUser, {
      'x-view-as-role': 'MANAGER',
      'x-view-as-branch-id': 'branch-nk',
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user?.isSuperAdmin).toBe(false);
    expect(req.user?.branchId).toBe('branch-nk');
    expect(req.user?.primaryBranchId).toBe('branch-nk');
    expect(req.user?.branchAssignments).toHaveLength(1);
    expect(req.user?.branchAssignments?.[0].branchId).toBe('branch-nk');
    expect(req.user?.employeeId).toBe('emp-mgr-1');
    expect(req.user?.roles).toEqual(['manager']);
    expect(req.user?.permissionScopes).toEqual(MANAGER_PREVIEW_SCOPES);
    expect(req.user?.permissions).not.toContain('rbac:read');
    expect(req.user?.permissions).not.toContain('settings:read');
    expect(req.user?.permissions).not.toContain('security:read');
    expect(Object.values(req.user?.permissionScopes ?? {})).not.toContain('ALL');
  });

  it('falls back to first active branch and downgrades Admin to STAFF with SELF scopes', async () => {
    const prisma = createPrismaMock();
    // Invalid requested branch -> null, then fallback query -> first active branch
    prisma.branch.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'branch-first' });
    prisma.employee.findMany.mockResolvedValueOnce([
      {
        id: 'emp-dir',
        employeeNo: 'DIR01',
        jobTitle: 'Tổng giám đốc',
        primaryBranchId: 'branch-first',
        position: { title: 'Tổng giám đốc' },
        user: { id: 'u-dir', isActive: true, roles: [{ role: { code: 'admin', name: 'Admin' } }] },
      },
      {
        id: 'emp-mgr',
        employeeNo: 'QL01',
        jobTitle: 'Quản lý',
        primaryBranchId: 'branch-first',
        position: { title: 'Quản lý' },
        user: {
          id: 'u-mgr',
          isActive: true,
          roles: [{ role: { code: 'manager', name: 'Quản lý' } }],
        },
      },
      {
        id: 'emp-staff',
        employeeNo: 'NV02',
        jobTitle: 'Nhân viên',
        primaryBranchId: 'branch-first',
        position: { title: 'Nhân Viên' },
        user: {
          id: 'u-staff',
          isActive: true,
          roles: [{ role: { code: 'employee', name: 'Nhân viên' } }],
        },
      },
    ]);

    const guard = new RolePreviewGuard(prisma as unknown as PrismaService);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['rbac:read'],
      permissionScopes: { 'rbac:read': 'ALL' },
      primaryBranchId: 'branch-other',
      employeeId: 'employee_admin',
      isSuperAdmin: true,
    };

    const { ctx, req } = createHttpContext(adminUser, {
      'x-view-as-role': 'staff',
      'x-view-as-branch-id': 'branch-nonexistent',
    });

    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user?.isSuperAdmin).toBe(false);
    expect(req.user?.branchId).toBe('branch-first');
    expect(req.user?.primaryBranchId).toBe('branch-first');
    expect(req.user?.employeeId).toBe('emp-staff');
    expect(req.user?.roles).toEqual(['employee']);
    expect(req.user?.permissionScopes).toEqual(STAFF_PREVIEW_SCOPES);
    expect(req.user?.permissions).toContain('branch:read');
    expect(req.user?.permissions).toContain('notification:read');
    expect(req.user?.permissions).not.toContain('notification:create');
    expect(Object.values(req.user?.permissionScopes ?? {}).every((s) => s === 'SELF')).toBe(true);
  });
});
