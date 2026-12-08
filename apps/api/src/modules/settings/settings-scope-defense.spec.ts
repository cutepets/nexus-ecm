import { vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { AttendanceController } from '../attendance/attendance.controller';
import { DepartmentsController } from '../employees/departments.controller';
import { PositionsController } from '../employees/positions.controller';
import { IntegrationAdminController } from '../integrations/integrations.controller';
import { SecurityController } from '../security/security.controller';

describe('Company-wide settings controllers scope=ALL defense-in-depth', () => {
  const branchScopedUser: RequestUser = {
    id: 'mgr-1',
    email: 'mgr@demo.local',
    roles: ['manager'],
    permissions: [
      'integration:read',
      'integration:create',
      'integration:update',
      'integration:delete',
      'security:read',
      'security:update',
      'department:create',
      'department:update',
      'department:delete',
      'position:create',
      'position:update',
      'position:delete',
      'attendance-policy:create',
      'attendance-policy:update',
      'attendance-policy:delete',
      'employee:read',
    ],
    permissionScopes: {
      'integration:read': 'BRANCH',
      'integration:create': 'BRANCH',
      'integration:update': 'BRANCH',
      'integration:delete': 'BRANCH',
      'security:read': 'BRANCH',
      'security:update': 'BRANCH',
      'department:create': 'BRANCH',
      'department:update': 'BRANCH',
      'department:delete': 'BRANCH',
      'position:create': 'BRANCH',
      'position:update': 'BRANCH',
      'position:delete': 'BRANCH',
      'attendance-policy:create': 'BRANCH',
      'attendance-policy:update': 'BRANCH',
      'attendance-policy:delete': 'BRANCH',
      'employee:read': 'BRANCH',
    },
    isSuperAdmin: false,
  };

  it('blocks non-ALL scopes on IntegrationAdminController endpoints', () => {
    const controller = new IntegrationAdminController({} as never);
    expect(() => controller.list(branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.create({ name: 'k' } as never, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.revoke('k1', branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.listKpiFields(branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.createKpiField({} as never, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.removeKpiField('f1', branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.listWebhooks(branchScopedUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.createWebhook({ url: 'https://a.test', eventTypes: [] }, branchScopedUser),
    ).toThrow(ForbiddenException);
    expect(() => controller.deactivateWebhook('w1', branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.listWebhookDeliveries({}, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.replayWebhookDelivery('d1', branchScopedUser)).toThrow(
      ForbiddenException,
    );
  });

  it('blocks non-ALL scopes on SecurityController endpoints', () => {
    const controller = new SecurityController({} as never);
    const req = { headers: {}, ip: '127.0.0.1' } as unknown as Request;
    expect(() => controller.getCurrentIp(req, branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.listAllowlistEntries(branchScopedUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.addAllowlistEntry({ cidr: '1.2.3.4/32' } as never, branchScopedUser, req),
    ).toThrow(ForbiddenException);
    expect(() => controller.removeAllowlistEntry('e1', branchScopedUser, req)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.listBlockedIps(branchScopedUser)).toThrow(ForbiddenException);
    expect(() => controller.getIpSettings(branchScopedUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.updateIpSettings({ allowlistOnly: false } as never, branchScopedUser, req),
    ).toThrow(ForbiddenException);
    expect(() => controller.setIpBlock('1.2.3.4', {} as never, branchScopedUser, req)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.unblockIp('1.2.3.4', branchScopedUser, req)).toThrow(
      ForbiddenException,
    );
  });

  it('blocks non-ALL scopes on department/position writes while keeping GET reads accessible', () => {
    const deptService = { list: vi.fn().mockResolvedValue([]) };
    const posService = { list: vi.fn().mockResolvedValue([]) };
    const deptController = new DepartmentsController(deptService as never);
    const posController = new PositionsController(posService as never);

    deptController.list();
    posController.list();
    expect(deptService.list).toHaveBeenCalledTimes(1);
    expect(posService.list).toHaveBeenCalledTimes(1);

    expect(() => deptController.create({ name: 'A', code: 'A' }, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => deptController.update('d1', { name: 'B' }, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => deptController.remove('d1', branchScopedUser)).toThrow(ForbiddenException);

    expect(() =>
      posController.create({ title: 'P', departmentId: 'd1', level: 1 }, branchScopedUser),
    ).toThrow(ForbiddenException);
    expect(() => posController.update('p1', { title: 'P2' }, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => posController.remove('p1', branchScopedUser)).toThrow(ForbiddenException);
  });

  it('blocks non-ALL scopes on work schedule write endpoints in AttendanceController', () => {
    const controller = new AttendanceController({} as never, {} as never, {} as never);
    expect(() => controller.createSchedule({} as never, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.reorderSchedules({ scheduleIds: [] }, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.updateSchedule('s1', {} as never, branchScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() => controller.removeSchedule('s1', branchScopedUser)).toThrow(ForbiddenException);
  });
});
