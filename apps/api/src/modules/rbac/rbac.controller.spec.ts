import { vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { RbacController } from './rbac.controller';
import { RbacService } from './rbac.service';

describe('RbacController permissions, scope & isSuperAdmin', () => {
  function createHarness() {
    const service = {
      listRoles: vi.fn().mockResolvedValue([]),
      listPermissions: vi.fn().mockResolvedValue([]),
      listRoleEmployees: vi.fn().mockResolvedValue([]),
      listAssignmentRules: vi.fn().mockResolvedValue([]),
      setRoleAssignmentRule: vi.fn().mockResolvedValue([]),
      replaceAssignmentRules: vi.fn().mockResolvedValue([]),
      createRole: vi.fn().mockResolvedValue({ id: 'r1' }),
      setRolePermissions: vi.fn().mockResolvedValue({ roleId: 'r1', count: 1 }),
      updateRole: vi.fn().mockResolvedValue({ id: 'r1' }),
      deleteRole: vi.fn().mockResolvedValue({ success: true }),
      assignRoleToUser: vi.fn().mockResolvedValue({ userId: 'u1', roleId: 'r1' }),
      removeRoleFromUser: vi.fn().mockResolvedValue({ success: true }),
    };
    const controller = new RbacController(service as unknown as RbacService);
    return { controller, service };
  }

  const superAdminWithoutAdminRole: RequestUser = {
    id: 'sa-1',
    email: 'owner@demo.local',
    roles: ['store-owner'],
    permissions: [],
    isSuperAdmin: true,
  };

  const upperAdminAll: RequestUser = {
    id: 'admin-1',
    email: 'admin@demo.local',
    roles: ['ADMIN'],
    permissions: ['rbac:read', 'rbac:create', 'rbac:update', 'rbac:delete'],
    permissionScopes: {
      'rbac:read': 'ALL',
      'rbac:create': 'ALL',
      'rbac:update': 'ALL',
      'rbac:delete': 'ALL',
    },
    isSuperAdmin: false,
  };

  const adminBranchScoped: RequestUser = {
    id: 'admin-branch',
    email: 'admin-branch@demo.local',
    roles: ['admin'],
    permissions: ['rbac:read', 'rbac:create', 'rbac:update', 'rbac:delete'],
    permissionScopes: {
      'rbac:read': 'BRANCH',
      'rbac:create': 'BRANCH',
      'rbac:update': 'BRANCH',
      'rbac:delete': 'BRANCH',
    },
    isSuperAdmin: false,
  };

  const hrWithRbacAll: RequestUser = {
    id: 'hr-1',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: ['rbac:read', 'rbac:create', 'rbac:update', 'rbac:delete'],
    permissionScopes: {
      'rbac:read': 'ALL',
      'rbac:create': 'ALL',
      'rbac:update': 'ALL',
      'rbac:delete': 'ALL',
    },
    isSuperAdmin: false,
  };

  it('enforces rbac:read ALL scope on all read endpoints', () => {
    const { controller, service } = createHarness();

    expect(() => controller.listRoles(adminBranchScoped)).toThrow(ForbiddenException);
    expect(() => controller.listPermissions(adminBranchScoped)).toThrow(ForbiddenException);
    expect(() => controller.listRoleEmployees('r1', adminBranchScoped)).toThrow(ForbiddenException);
    expect(() => controller.listAssignmentRules(adminBranchScoped)).toThrow(ForbiddenException);
    expect(service.listRoles).not.toHaveBeenCalled();

    controller.listRoles(hrWithRbacAll);
    controller.listPermissions(hrWithRbacAll);
    controller.listRoleEmployees('r1', hrWithRbacAll);
    controller.listAssignmentRules(superAdminWithoutAdminRole);

    expect(service.listRoles).toHaveBeenCalledTimes(1);
    expect(service.listPermissions).toHaveBeenCalledTimes(1);
    expect(service.listRoleEmployees).toHaveBeenCalledWith('r1');
    expect(service.listAssignmentRules).toHaveBeenCalledTimes(1);
  });

  it('allows isSuperAdmin and case-insensitive ADMIN role with ALL scope on write endpoints', () => {
    const { controller, service } = createHarness();

    controller.createRole({ code: 'qa', name: 'QA' }, superAdminWithoutAdminRole);
    controller.updateRole('r1', { name: 'QA 2' }, superAdminWithoutAdminRole);
    controller.setPermissions('r1', { permissions: [] }, superAdminWithoutAdminRole);
    controller.setRoleAssignmentRule(
      'r1',
      { departmentId: null, positionId: null },
      superAdminWithoutAdminRole,
    );
    controller.replaceAssignmentRules({ rules: [] }, upperAdminAll);
    controller.deleteRole('r1', upperAdminAll);
    controller.assignRole('u1', { roleId: 'r1' }, superAdminWithoutAdminRole);
    controller.removeRole('u1', 'r1', upperAdminAll);

    expect(service.createRole).toHaveBeenCalledTimes(1);
    expect(service.updateRole).toHaveBeenCalledTimes(1);
    expect(service.setRolePermissions).toHaveBeenCalledTimes(1);
    expect(service.setRoleAssignmentRule).toHaveBeenCalledTimes(1);
    expect(service.replaceAssignmentRules).toHaveBeenCalledTimes(1);
    expect(service.deleteRole).toHaveBeenCalledTimes(1);
    expect(service.assignRoleToUser).toHaveBeenCalledWith('u1', 'r1');
    expect(service.removeRoleFromUser).toHaveBeenCalledWith('u1', 'r1');
  });

  it('blocks non-admin roles and non-ALL scopes on RBAC write endpoints', () => {
    const { controller, service } = createHarness();

    for (const deniedUser of [hrWithRbacAll, adminBranchScoped]) {
      expect(() => controller.createRole({ code: 'qa', name: 'QA' }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.updateRole('r1', { name: 'QA' }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.setPermissions('r1', { permissions: [] }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() =>
        controller.setRoleAssignmentRule(
          'r1',
          { departmentId: null, positionId: null },
          deniedUser,
        ),
      ).toThrow(ForbiddenException);
      expect(() => controller.replaceAssignmentRules({ rules: [] }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.deleteRole('r1', deniedUser)).toThrow(ForbiddenException);
      expect(() => controller.assignRole('u1', { roleId: 'r1' }, deniedUser)).toThrow(
        ForbiddenException,
      );
      expect(() => controller.removeRole('u1', 'r1', deniedUser)).toThrow(ForbiddenException);
    }

    expect(service.createRole).not.toHaveBeenCalled();
    expect(service.deleteRole).not.toHaveBeenCalled();
    expect(service.assignRoleToUser).not.toHaveBeenCalled();
  });
});
