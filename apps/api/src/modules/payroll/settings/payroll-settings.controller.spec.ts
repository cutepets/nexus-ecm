import { vi } from 'vitest';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { PayrollSettingsController } from './payroll-settings.controller';
import { PayrollSettingsService } from './payroll-settings.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => PayrollSettingsController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('PayrollSettingsController permissions & authorization', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const service = {
      get: vi.fn().mockResolvedValue({ id: 'default', socialInsuranceRate: 10.5 }),
      update: vi.fn().mockResolvedValue({ id: 'default', socialInsuranceRate: 8 }),
    };
    const controller = new PayrollSettingsController(service as unknown as PayrollSettingsService);
    return { controller, service };
  }

  const staffUser: RequestUser = {
    id: 'user-staff-1',
    email: 'staff@demo.local',
    roles: ['employee'],
    permissions: ['employee:read'],
    employeeId: 'emp-demo-1',
  };

  const hrReadOnly: RequestUser = {
    id: 'user-hr-read',
    email: 'hr-read@demo.local',
    roles: ['hr'],
    permissions: ['payroll:read'],
    permissionScopes: { 'payroll:read': 'ALL' },
  };

  const hrFull: RequestUser = {
    id: 'user-hr-1',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: ['payroll:read', 'payroll:update'],
    permissionScopes: { 'payroll:read': 'ALL', 'payroll:update': 'ALL' },
  };

  it('enforces payroll:read on GET and payroll:update on PUT in PermissionsGuard', () => {
    expect(() =>
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.get as never, staffUser),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.update as never, staffUser),
      ),
    ).toThrow(ForbiddenException);

    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.get as never, hrReadOnly),
      ),
    ).toBe(true);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.update as never, hrReadOnly),
      ),
    ).toThrow(ForbiddenException);

    expect(
      guard.canActivate(
        makeExecutionContext(PayrollSettingsController.prototype.update as never, hrFull),
      ),
    ).toBe(true);
  });

  it('rejects non-ALL scopes on GET and PUT in controller defense-in-depth', () => {
    const { controller, service } = createController();
    const selfScoped: RequestUser = {
      ...hrReadOnly,
      permissionScopes: { 'payroll:read': 'SELF', 'payroll:update': 'SELF' },
    };

    expect(() => controller.get(selfScoped)).toThrow(ForbiddenException);
    expect(() => controller.update({ socialInsuranceRate: 9 }, selfScoped)).toThrow(
      ForbiddenException,
    );
    expect(service.get).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it('forwards Phase 3 P1 settings updates for authorized HR users', async () => {
    const { controller, service } = createController();
    const payload = {
      probationRate: 85,
      probationAppliesToAllowances: false,
      fullTimeAllowedOffDays: 2,
      fullTimeAttendanceBonus: 500000,
      fullTimeMinShiftRatioForAttendanceDay: 0.5,
      partTimeStandardHoursPerDay: 4,
      partTimeAttendanceBonus: 300000,
      noWeekendOffCondition: true,
      approvedLeaveOnScheduledWeekendLosesBonus: false,
    };

    await controller.update(payload, hrFull);
    expect(service.update).toHaveBeenCalledWith(payload, {
      actorId: 'user-hr-1',
      ip: undefined,
      ua: undefined,
    });
  });
});
