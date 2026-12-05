import * as fs from 'node:fs';
import * as path from 'node:path';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestUser } from '../decorators/current-user.decorator';
import {
  PERMISSIONS_KEY,
  RequirePermissions,
} from '../decorators/require-permissions.decorator';
import { PermissionsGuard } from './permissions.guard';

class TestController {
  openRoute() {}

  @RequirePermissions('payroll-adjustment:read')
  readAdjustment() {}

  @RequirePermissions('payroll-adjustment:create')
  createAdjustment() {}

  @RequirePermissions('payroll-adjustment:update')
  updateAdjustment() {}

  @RequirePermissions('payroll-adjustment:review')
  reviewAdjustment() {}

  @RequirePermissions('payroll-adjustment:approve')
  approveAdjustment() {}

  @RequirePermissions('payroll-adjustment:collect')
  collectAdjustment() {}

  @RequirePermissions('payroll-adjustment:delete')
  deleteAdjustment() {}

  @RequirePermissions('payroll-adjustment:export')
  exportAdjustment() {}

  @RequirePermissions('payslip:read')
  readPayslip() {}

  @RequirePermissions('payslip:confirm')
  confirmPayslip() {}

  @RequirePermissions('payslip:update')
  updatePayslip() {}

  @RequirePermissions('payslip:pay')
  payPayslip() {}

  @RequirePermissions('payslip:reopen')
  reopenPayslip() {}

  @RequirePermissions('payslip:export')
  exportPayslip() {}

  @RequirePermissions('payroll:create')
  createPayroll() {}

  @RequirePermissions('payroll:update')
  updatePayroll() {}

  @RequirePermissions('branch:create')
  createBranch() {}

  @RequirePermissions('settings:update')
  updateSettings() {}

  @RequirePermissions('rbac:delete')
  deleteRbac() {}

  @RequirePermissions('report:export')
  exportReport() {}

  @RequirePermissions('document:delete')
  deleteDocument() {}

  @RequirePermissions('employee:read')
  readEmployee() {}

  @RequirePermissions('employee:create')
  createEmployee() {}

  @RequirePermissions('employee:update')
  updateEmployee() {}

  @RequirePermissions('employee:manage:update')
  manageUpdateEmployee() {}

  @RequirePermissions('employee:delete')
  deleteEmployee() {}

  @RequirePermissions('branch:read')
  readBranch() {}

  @RequirePermissions('branch:update')
  updateBranch() {}

  @RequirePermissions('branch:delete')
  deleteBranch() {}

  @RequirePermissions('notification:read')
  readNotification() {}

  @RequirePermissions('dashboard:read')
  readDashboard() {}

  @RequirePermissions('attendance:read')
  readAttendance() {}

  @RequirePermissions('attendance:create')
  createAttendance() {}

  @RequirePermissions('attendance:update')
  updateAttendance() {}

  @RequirePermissions('attendance:delete')
  deleteAttendance() {}

  @RequirePermissions('attendance:review')
  reviewAttendance() {}

  @RequirePermissions('attendance-correction:update')
  updateAttendanceCorrection() {}

  @RequirePermissions('leave:read')
  readLeave() {}

  @RequirePermissions('leave:create')
  createLeave() {}

  @RequirePermissions('leave:update')
  updateLeave() {}

  @RequirePermissions('leave:approve')
  approveLeave() {}

  @RequirePermissions('timesheet:delete')
  deleteTimesheet() {}

  @RequirePermissions('payroll-adjustment:create', 'report:export')
  mixedAllowlistedAndRestricted() {}

  @RequirePermissions('payroll-adjustment:read', 'payroll-adjustment:approve')
  requireMultiple() {}
}

@RequirePermissions('settings:update')
class ClassGuardedController {
  inheritedRoute() {}

  @RequirePermissions('payroll-adjustment:create')
  overriddenRoute() {}
}

function makeContext(
  handler: (...args: unknown[]) => unknown,
  controllerClass: new () => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => controllerClass,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  it('allows routes with no @RequirePermissions metadata even without user', () => {
    const ctx = makeContext(TestController.prototype.openRoute, TestController, undefined);
    expect(guard.canActivate(ctx)).toBe(true);
  });

  it('rejects unauthenticated requests on guarded routes with 403', () => {
    const ctx = makeContext(TestController.prototype.readAdjustment, TestController, undefined);
    expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
    expect(() => guard.canActivate(ctx)).toThrow('Not authenticated');
  });

  it('allows isSuperAdmin to bypass all permission and scope checks', () => {
    const superAdmin: RequestUser = {
      id: 'user-admin',
      email: 'admin@demo.local',
      roles: ['admin'],
      permissions: [],
      isSuperAdmin: true,
    };

    for (const handler of [
      TestController.prototype.createAdjustment,
      TestController.prototype.updateAdjustment,
      TestController.prototype.deleteRbac,
      TestController.prototype.exportReport,
      TestController.prototype.requireMultiple,
    ]) {
      expect(guard.canActivate(makeContext(handler, TestController, superAdmin))).toBe(true);
    }
  });

  it('rejects users lacking required permissions (NONE) or holding only partial permissions', () => {
    const noPermsUser: RequestUser = {
      id: 'user-none',
      email: 'none@demo.local',
      roles: ['employee'],
      permissions: [],
    };
    expect(() =>
      guard.canActivate(
        makeContext(TestController.prototype.readAdjustment, TestController, noPermsUser),
      ),
    ).toThrow(ForbiddenException);

    const partialUser: RequestUser = {
      id: 'user-partial',
      email: 'partial@demo.local',
      roles: ['hr'],
      permissions: ['payroll-adjustment:read'],
      permissionScopes: { 'payroll-adjustment:read': 'ALL' },
    };
    expect(() =>
      guard.canActivate(
        makeContext(TestController.prototype.requireMultiple, TestController, partialUser),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows write permissions when scope is ALL (explicit or omitted default)', () => {
    const explicitAllUser: RequestUser = {
      id: 'user-all',
      email: 'hr@demo.local',
      roles: ['hr'],
      permissions: [
        'payroll:create',
        'payroll:update',
        'rbac:delete',
        'report:export',
        'payroll-adjustment:create',
        'payroll-adjustment:update',
      ],
      permissionScopes: {
        'payroll:create': 'ALL',
        'payroll:update': 'ALL',
        'rbac:delete': 'ALL',
        'report:export': 'ALL',
        'payroll-adjustment:create': 'ALL',
        'payroll-adjustment:update': 'ALL',
      },
    };

    for (const handler of [
      TestController.prototype.createPayroll,
      TestController.prototype.updatePayroll,
      TestController.prototype.deleteRbac,
      TestController.prototype.exportReport,
      TestController.prototype.createAdjustment,
      TestController.prototype.updateAdjustment,
    ]) {
      expect(guard.canActivate(makeContext(handler, TestController, explicitAllUser))).toBe(true);
    }

    const defaultAllUser: RequestUser = {
      id: 'user-default-all',
      email: 'legacy@demo.local',
      roles: ['hr'],
      permissions: ['payroll:create', 'report:export'],
    };
    expect(
      guard.canActivate(
        makeContext(TestController.prototype.createPayroll, TestController, defaultAllUser),
      ),
    ).toBe(true);
    expect(
      guard.canActivate(
        makeContext(TestController.prototype.exportReport, TestController, defaultAllUser),
      ),
    ).toBe(true);
  });

  describe('allowlist exception for payroll-adjustment:create and payroll-adjustment:update', () => {
    const branchManager: RequestUser = {
      id: 'user-mgr',
      email: 'mgr@demo.local',
      roles: ['manager'],
      permissions: [
        'payroll-adjustment:read',
        'payroll-adjustment:create',
        'payroll-adjustment:update',
        'payroll-adjustment:review',
        'payroll-adjustment:approve',
        'payroll-adjustment:collect',
        'employee:create',
        'attendance:update',
      ],
      permissionScopes: {
        'payroll-adjustment:read': 'BRANCH',
        'payroll-adjustment:create': 'BRANCH',
        'payroll-adjustment:update': 'BRANCH',
        'payroll-adjustment:review': 'BRANCH',
        'payroll-adjustment:approve': 'BRANCH',
        'payroll-adjustment:collect': 'BRANCH',
        'employee:create': 'BRANCH',
        'attendance:update': 'BRANCH',
      },
    };

    it('permits BRANCH-scoped payroll-adjustment:create and :update to reach service-level branch checks', () => {
      expect(
        guard.canActivate(
          makeContext(TestController.prototype.createAdjustment, TestController, branchManager),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          makeContext(TestController.prototype.updateAdjustment, TestController, branchManager),
        ),
      ).toBe(true);
    });

    it('permits BRANCH-scoped non-write payroll-adjustment actions (:read, :review, :approve, :collect) and existing allowlisted writes', () => {
      for (const handler of [
        TestController.prototype.readAdjustment,
        TestController.prototype.reviewAdjustment,
        TestController.prototype.approveAdjustment,
        TestController.prototype.collectAdjustment,
        TestController.prototype.createEmployee,
        TestController.prototype.updateAttendance,
      ]) {
        expect(guard.canActivate(makeContext(handler, TestController, branchManager))).toBe(true);
      }
    });

    it('permits BRANCH-scoped payslip:read, payslip:confirm, and allowlisted payslip:update while blocking scoped payslip:export', () => {
      const payslipManager: RequestUser = {
        id: 'user-ps-mgr',
        email: 'ps-mgr@demo.local',
        roles: ['manager'],
        permissions: ['payslip:read', 'payslip:confirm', 'payslip:update'],
        permissionScopes: {
          'payslip:read': 'BRANCH',
          'payslip:confirm': 'BRANCH',
          'payslip:update': 'BRANCH',
        },
      };

      expect(
        guard.canActivate(makeContext(TestController.prototype.readPayslip, TestController, payslipManager)),
      ).toBe(true);
      expect(
        guard.canActivate(makeContext(TestController.prototype.confirmPayslip, TestController, payslipManager)),
      ).toBe(true);
      expect(
        guard.canActivate(makeContext(TestController.prototype.updatePayslip, TestController, payslipManager)),
      ).toBe(true);
    });
  });

  describe('security regression — non-allowlisted :create/:update/:delete/:export at scoped level remain blocked with 403', () => {
    it.each([
      ['payroll:create', 'BRANCH', TestController.prototype.createPayroll],
      ['payroll:create', 'SELF', TestController.prototype.createPayroll],
      ['payroll:update', 'BRANCH', TestController.prototype.updatePayroll],
      ['payroll:update', 'SELF', TestController.prototype.updatePayroll],
      ['branch:create', 'BRANCH', TestController.prototype.createBranch],
      ['settings:update', 'BRANCH', TestController.prototype.updateSettings],
      ['rbac:delete', 'BRANCH', TestController.prototype.deleteRbac],
      ['document:delete', 'SELF', TestController.prototype.deleteDocument],
      ['report:export', 'BRANCH', TestController.prototype.exportReport],
      ['report:export', 'SELF', TestController.prototype.exportReport],
      ['payroll-adjustment:delete', 'BRANCH', TestController.prototype.deleteAdjustment],
      ['payroll-adjustment:export', 'BRANCH', TestController.prototype.exportAdjustment],
      ['payslip:export', 'BRANCH', TestController.prototype.exportPayslip],
      ['payslip:export', 'SELF', TestController.prototype.exportPayslip],
    ] as const)(
      'blocks %s at scope %s with 403',
      (permission, scope, handler) => {
        const scopedUser: RequestUser = {
          id: 'user-scoped',
          email: 'scoped@demo.local',
          roles: ['manager'],
          permissions: [permission],
          permissionScopes: { [permission]: scope },
        };

        expect(() =>
          guard.canActivate(makeContext(handler, TestController, scopedUser)),
        ).toThrow(ForbiddenException);
        expect(() =>
          guard.canActivate(makeContext(handler, TestController, scopedUser)),
        ).toThrow(`This action requires the All scope: ${permission}`);
      },
    );

    it('still blocks with 403 when a route requires both an allowlisted and a non-allowlisted BRANCH write', () => {
      const user: RequestUser = {
        id: 'user-mixed',
        email: 'mixed@demo.local',
        roles: ['manager'],
        permissions: ['payroll-adjustment:create', 'report:export'],
        permissionScopes: {
          'payroll-adjustment:create': 'BRANCH',
          'report:export': 'BRANCH',
        },
      };

      expect(() =>
        guard.canActivate(
          makeContext(TestController.prototype.mixedAllowlistedAndRestricted, TestController, user),
        ),
      ).toThrow(ForbiddenException);
      expect(() =>
        guard.canActivate(
          makeContext(TestController.prototype.mixedAllowlistedAndRestricted, TestController, user),
        ),
      ).toThrow('This action requires the All scope: report:export');
    });

    it('blocks non-allowlisted write when explicit runtime scope is NONE', () => {
      const userWithRuntimeNone = {
        id: 'user-runtime-none',
        email: 'none-scope@demo.local',
        roles: ['manager'],
        permissions: ['payroll:create'],
        permissionScopes: { 'payroll:create': 'NONE' },
      } as unknown as RequestUser;

      expect(() =>
        guard.canActivate(
          makeContext(TestController.prototype.createPayroll, TestController, userWithRuntimeNone),
        ),
      ).toThrow(ForbiddenException);
    });
  });

  it('respects class-level @RequirePermissions and allows handler-level overrides', () => {
    const branchManager: RequestUser = {
      id: 'user-mgr',
      email: 'mgr@demo.local',
      roles: ['manager'],
      permissions: ['settings:update', 'payroll-adjustment:create'],
      permissionScopes: {
        'settings:update': 'BRANCH',
        'payroll-adjustment:create': 'BRANCH',
      },
    };

    expect(Reflect.getMetadata(PERMISSIONS_KEY, ClassGuardedController)).toEqual([
      'settings:update',
    ]);

    expect(() =>
      guard.canActivate(
        makeContext(
          ClassGuardedController.prototype.inheritedRoute,
          ClassGuardedController,
          branchManager,
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(
      guard.canActivate(
        makeContext(
          ClassGuardedController.prototype.overriddenRoute,
          ClassGuardedController,
          branchManager,
        ),
      ),
    ).toBe(true);
  });

  describe('HR baseline read-only permissions (seed + migration + guard)', () => {
    const HR_BASELINE_READ_KEYS = [
      'attendance:read',
      'branch:read',
      'dashboard:read',
      'employee:read',
      'leave:read',
      'notification:read',
    ] as const;

    const HR_EXISTING_KEYS = [
      'payroll-adjustment:approve',
      'payroll-adjustment:collect',
      'payroll-adjustment:create',
      'payroll-adjustment:read',
      'payroll-adjustment:review',
      'payroll-adjustment:update',
      'payroll:create',
      'payroll:read',
      'payroll:update',
      'timesheet:create',
      'timesheet:read',
      'timesheet:update',
    ] as const;

    const ALL_HR_PERMISSIONS = [...HR_BASELINE_READ_KEYS, ...HR_EXISTING_KEYS];

    const hrUser: RequestUser = {
      id: 'user-hr-baseline',
      email: 'hr.baseline@demo.local',
      roles: ['hr'],
      permissions: ALL_HR_PERMISSIONS,
      permissionScopes: Object.fromEntries(
        ALL_HR_PERMISSIONS.map((key) => [key, 'ALL' as const]),
      ),
    };

    it('allows HR to access all 6 baseline read-only modules with ALL scope', () => {
      for (const handler of [
        TestController.prototype.readEmployee,
        TestController.prototype.readBranch,
        TestController.prototype.readNotification,
        TestController.prototype.readDashboard,
        TestController.prototype.readAttendance,
        TestController.prototype.readLeave,
      ]) {
        expect(guard.canActivate(makeContext(handler, TestController, hrUser))).toBe(true);
      }
    });

    it('blocks HR from all write actions in the 6 baseline read-only modules and timesheet:delete', () => {
      for (const handler of [
        TestController.prototype.createEmployee,
        TestController.prototype.updateEmployee,
        TestController.prototype.manageUpdateEmployee,
        TestController.prototype.deleteEmployee,
        TestController.prototype.createBranch,
        TestController.prototype.updateBranch,
        TestController.prototype.deleteBranch,
        TestController.prototype.createAttendance,
        TestController.prototype.updateAttendance,
        TestController.prototype.deleteAttendance,
        TestController.prototype.reviewAttendance,
        TestController.prototype.createLeave,
        TestController.prototype.approveLeave,
        TestController.prototype.deleteTimesheet,
      ]) {
        expect(() =>
          guard.canActivate(makeContext(handler, TestController, hrUser)),
        ).toThrow(ForbiddenException);
      }
    });

    it('keeps seed.ts and the HR baseline read migration aligned on the exact 6 read-only keys (scope ALL)', () => {
      const repoRoot = path.resolve(__dirname, '../../../../..');
      const seedSource = fs.readFileSync(
        path.join(repoRoot, 'packages/database/seed.ts'),
        'utf8',
      );
      const migrationSql = fs.readFileSync(
        path.join(
          repoRoot,
          'packages/database/migrations/20261204213000_hr_baseline_read_permissions/migration.sql',
        ),
        'utf8',
      );

      const baselineBlockMatch = seedSource.match(
        /const HR_BASELINE_READ_PERMISSIONS = \[([\s\S]*?)\] as const;/,
      );
      expect(baselineBlockMatch).not.toBeNull();
      const seedBaselineKeys = [...baselineBlockMatch![1].matchAll(/"([^"]+)"/g)]
        .map((m) => m[1])
        .sort();
      expect(seedBaselineKeys).toEqual([...HR_BASELINE_READ_KEYS].sort());
      expect(seedBaselineKeys.every((key) => key.endsWith(':read'))).toBe(true);

      // Verify seed explicitly grants ALL scope and excludes timesheet:delete
      expect(seedSource).toContain('HR_BASELINE_READ_PERMISSION_SET.has(key)');
      expect(seedSource).toContain('key !== "timesheet:delete"');
      expect(seedSource).toContain('scope: "ALL"');

      // Verify migration SQL grants the exact 6 read-only keys with ALL scope and idempotent ON CONFLICT
      const inClauseMatch = migrationSql.match(
        /permissions\."key" IN \(([\s\S]*?)\)/,
      );
      expect(inClauseMatch).not.toBeNull();
      const migrationKeys = [...inClauseMatch![1].matchAll(/'([^']+)'/g)]
        .map((m) => m[1])
        .sort();
      expect(migrationKeys).toEqual([...HR_BASELINE_READ_KEYS].sort());
      expect(migrationKeys.every((key) => key.endsWith(':read'))).toBe(true);
      expect(migrationSql).toContain("'ALL'::\"PermissionScope\"");
      expect(migrationSql).toContain('ON CONFLICT ("roleId", "permissionId") DO NOTHING');
    });
  });

  describe('Item 160 — allowlist for attendance-correction:update and leave:update', () => {
    it('allows ALL and BRANCH scopes for attendance-correction:update and leave:update', () => {
      for (const scope of ['ALL', 'BRANCH'] as const) {
        const user: RequestUser = {
          id: `user-${scope.toLowerCase()}`,
          email: `${scope.toLowerCase()}@demo.local`,
          roles: ['manager'],
          permissions: ['attendance-correction:update', 'leave:update'],
          permissionScopes: {
            'attendance-correction:update': scope,
            'leave:update': scope,
          },
        };
        expect(
          guard.canActivate(
            makeContext(TestController.prototype.updateAttendanceCorrection, TestController, user),
          ),
        ).toBe(true);
        expect(
          guard.canActivate(
            makeContext(TestController.prototype.updateLeave, TestController, user),
          ),
        ).toBe(true);
      }
    });

    it('rejects users without attendance-correction:update or leave:update (NONE)', () => {
      const user: RequestUser = {
        id: 'user-no-edit',
        email: 'employee@demo.local',
        roles: ['employee'],
        permissions: ['attendance:read', 'leave:read'],
        permissionScopes: { 'attendance:read': 'SELF', 'leave:read': 'SELF' },
      };
      expect(() =>
        guard.canActivate(
          makeContext(TestController.prototype.updateAttendanceCorrection, TestController, user),
        ),
      ).toThrow(ForbiddenException);
      expect(() =>
        guard.canActivate(
          makeContext(TestController.prototype.updateLeave, TestController, user),
        ),
      ).toThrow(ForbiddenException);
    });

    it('keeps seed.ts and Item 160 migration aligned on leave:update and manager defaults', () => {
      const repoRoot = path.resolve(__dirname, '../../../../..');
      const seedSource = fs.readFileSync(
        path.join(repoRoot, 'packages/database/seed.ts'),
        'utf8',
      );
      const migrationSql = fs.readFileSync(
        path.join(
          repoRoot,
          'packages/database/migrations/20261205180000_item160_leave_update_and_manager_defaults/migration.sql',
        ),
        'utf8',
      );

      expect(seedSource).toContain('leave: ["create", "read", "update", "approve"]');
      expect(seedSource).toContain('"attendance-correction:update"');
      expect(seedSource).toContain('"leave:update"');
      expect(migrationSql).toContain("'leave:update'");
      expect(migrationSql).toContain("'employee:read'");
      expect(migrationSql).toContain("'attendance-correction:update'");
      expect(migrationSql).toContain("'ALL'::\"PermissionScope\"");
      expect(migrationSql).toContain("'BRANCH'::\"PermissionScope\"");
    });
  });
});
