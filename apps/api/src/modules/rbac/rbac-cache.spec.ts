import { vi } from 'vitest';
import type { PrismaService } from '../../core/prisma/prisma.service';
import type { AuditService } from '../../core/audit/audit.service';
import type { StorageService } from '../../core/storage/storage.service';
import { RbacService } from './rbac.service';
import type { RoleAssignmentService } from './role-assignment.service';
import { invalidateRbacCache } from './rbac-cache';
import { UsersService } from '../users/users.service';

function createRbacPrismaHarness() {
  const permissionRows = [
    { id: 'p-1', key: 'attendance:read', module: 'attendance', description: 'Read attendance' },
    { id: 'p-2', key: 'payroll:read', module: 'payroll', description: 'Read payroll' },
  ];
  let rolePermissionRows: Array<{
    roleId: string;
    scope: 'ALL' | 'BRANCH' | 'SELF';
    permission: { key: string };
  }> = [{ roleId: 'role-mgr', scope: 'BRANCH', permission: { key: 'attendance:read' } }];

  const permissionFindMany = vi.fn(async () => permissionRows);
  const rolePermissionFindMany = vi.fn(async () => rolePermissionRows);
  const roleFindMany = vi.fn(async () => [
    {
      id: 'role-mgr',
      code: 'manager',
      name: 'Manager',
      permissions: rolePermissionRows,
      _count: { users: 2 },
    },
  ]);
  const userRoleCount = vi.fn(async () => 0);

  const prisma = {
    permission: {
      findMany: permissionFindMany,
      count: vi.fn(async () => permissionRows.length),
    },
    rolePermission: {
      findMany: rolePermissionFindMany,
      deleteMany: vi.fn(async () => ({ count: 1 })),
      createMany: vi.fn(async () => ({ count: 2 })),
    },
    role: {
      findMany: roleFindMany,
      findUnique: vi.fn(async ({ where }: { where: { id?: string; code?: string } }) =>
        where.id === 'role-mgr' ? { id: 'role-mgr', code: 'manager', name: 'Manager' } : null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'role-new',
        ...data,
      })),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'role-mgr',
        code: 'manager',
        ...data,
      })),
      delete: vi.fn(async () => ({ id: 'role-mgr' })),
    },
    userRole: {
      count: userRoleCount,
      upsert: vi.fn(async () => ({})),
      delete: vi.fn(async () => ({})),
    },
    user: {
      findFirst: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
        email: where.id === 'u-admin' ? 'admin@test.local' : 'mgr@test.local',
        fullName: where.id === 'u-admin' ? 'Admin' : 'Manager',
        avatarUrl: null,
        avatarPortraitUrl: null,
        avatarCropUrl: null,
        passwordHash: 'hash',
        isActive: true,
        mustChangePassword: false,
        passwordChangedAt: null,
        roles: [{ roleId: 'role-mgr', role: { id: 'role-mgr', code: 'manager' } }],
        employee:
          where.id === 'u-admin'
            ? {
                id: 'emp-admin',
                employeeNo: 'ADMIN-001',
                primaryBranchId: null,
                workStatus: 'ACTIVE',
                exitDate: null,
                deletedAt: null,
                branchAssignments: [],
              }
            : {
                id: 'emp-mgr',
                employeeNo: 'EMP-002',
                primaryBranchId: 'br-1',
                workStatus: 'ACTIVE',
                exitDate: null,
                deletedAt: null,
                branchAssignments: [],
              },
      })),
    },
    $transaction: vi.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };

  return {
    prisma: prisma as unknown as PrismaService,
    permissionFindMany,
    rolePermissionFindMany,
    roleFindMany,
    setRolePermissionRows: (next: typeof rolePermissionRows) => {
      rolePermissionRows = next;
    },
  };
}

describe('RBAC permissions & role_permissions 60s cache + invalidation', () => {
  afterEach(() => {
    invalidateRbacCache();
    vi.useRealTimers();
  });

  it('caches listPermissions, listRoles, and UsersService role_permissions/super-admin permissions for 60s', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T10:00:00.000Z'));

    const { prisma, permissionFindMany, rolePermissionFindMany, roleFindMany } =
      createRbacPrismaHarness();
    const rbac = new RbacService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { syncAll: vi.fn() } as unknown as RoleAssignmentService,
    );
    const users = new UsersService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      {} as unknown as StorageService,
    );

    // 2 calls to listPermissions -> 1 DB query
    await rbac.listPermissions();
    await rbac.listPermissions();
    expect(permissionFindMany).toHaveBeenCalledTimes(1);

    // 2 calls to listRoles -> 1 DB query
    await rbac.listRoles();
    await rbac.listRoles();
    expect(roleFindMany).toHaveBeenCalledTimes(1);

    // 2 calls to UsersService.findById (manager + super-admin) -> 1 role_permissions query, 0 extra permission queries (warm from listPermissions)
    const mgr1 = await users.findById('u-mgr');
    const mgr2 = await users.findById('u-mgr');
    const admin1 = await users.findById('u-admin');
    expect(mgr1?.permissionScopes).toEqual({ 'attendance:read': 'BRANCH' });
    expect(mgr2?.permissionScopes).toEqual({ 'attendance:read': 'BRANCH' });
    expect(admin1?.permissionScopes).toEqual({
      'attendance:read': 'ALL',
      'payroll:read': 'ALL',
    });
    expect(rolePermissionFindMany).toHaveBeenCalledTimes(1);
    expect(permissionFindMany).toHaveBeenCalledTimes(1);

    // Advance 61s -> TTL expired -> queries DB again
    vi.advanceTimersByTime(61_000);
    await users.findById('u-mgr');
    await rbac.listPermissions();
    expect(rolePermissionFindMany).toHaveBeenCalledTimes(2);
    expect(permissionFindMany).toHaveBeenCalledTimes(2);
  });

  it('invalidates cached role_permissions and roles immediately when RbacService updates a role or its permissions', async () => {
    const { prisma, rolePermissionFindMany, roleFindMany, setRolePermissionRows } =
      createRbacPrismaHarness();
    const rbac = new RbacService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      { syncAll: vi.fn() } as unknown as RoleAssignmentService,
    );
    const users = new UsersService(
      prisma,
      { record: vi.fn() } as unknown as AuditService,
      {} as unknown as StorageService,
    );

    const before = await users.findById('u-mgr');
    expect(before?.permissions).toEqual(['attendance:read']);
    await rbac.listRoles();
    expect(rolePermissionFindMany).toHaveBeenCalledTimes(1);
    expect(roleFindMany).toHaveBeenCalledTimes(1);

    // Update role permissions -> must invalidate immediately
    setRolePermissionRows([
      { roleId: 'role-mgr', scope: 'BRANCH', permission: { key: 'attendance:read' } },
      { roleId: 'role-mgr', scope: 'ALL', permission: { key: 'payroll:read' } },
    ]);
    await rbac.setRolePermissions(
      'role-mgr',
      [
        { key: 'attendance:read', scope: 'BRANCH' },
        { key: 'payroll:read', scope: 'ALL' },
      ],
      true,
    );

    const after = await users.findById('u-mgr');
    expect(after?.permissionScopes).toEqual({
      'attendance:read': 'BRANCH',
      'payroll:read': 'ALL',
    });
    expect(rolePermissionFindMany).toHaveBeenCalledTimes(2);

    await rbac.listRoles();
    expect(roleFindMany).toHaveBeenCalledTimes(2);

    // updateRole also invalidates
    await rbac.updateRole('role-mgr', { name: 'Store Manager' });
    await rbac.listRoles();
    expect(roleFindMany).toHaveBeenCalledTimes(3);
  });
});
