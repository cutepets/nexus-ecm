import { vi } from 'vitest';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { CompensationController } from './compensation.controller';
import { CompensationService } from './compensation.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => CompensationController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('CompensationController permissions & authorization', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const service = {
      list: vi
        .fn()
        .mockResolvedValue([{ id: 'comp-1', employeeId: 'emp-demo-1', hourlyRate: 45000 }]),
      getEffective: vi.fn().mockResolvedValue({
        employeeId: 'emp-demo-1',
        date: '2026-12-01',
        compensation: { id: 'comp-1', hourlyRate: 45000 },
      }),
      create: vi.fn().mockResolvedValue({ id: 'comp-2', hourlyRate: 50000 }),
      update: vi.fn().mockResolvedValue({ id: 'comp-1', hourlyRate: 52000 }),
    };
    const controller = new CompensationController(service as unknown as CompensationService);
    return { controller, service };
  }

  const unauthorizedUser: RequestUser = {
    id: 'user-staff-1',
    email: 'staff@demo.local',
    roles: ['employee'],
    permissions: ['employee:read', 'attendance:read'],
    employeeId: 'emp-demo-1',
  };

  const hrUser: RequestUser = {
    id: 'user-hr-1',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: ['payroll:read', 'payroll:create', 'payroll:update'],
    permissionScopes: {
      'payroll:read': 'ALL',
      'payroll:create': 'ALL',
      'payroll:update': 'ALL',
    },
    employeeId: 'emp-hr-1',
  };

  const superAdmin: RequestUser = {
    id: 'user-admin-1',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: [],
    isSuperAdmin: true,
    employeeId: 'emp-admin-1',
  };

  it('blocks users lacking payroll permissions at PermissionsGuard for all endpoints', () => {
    expect(() =>
      guard.canActivate(
        makeExecutionContext(CompensationController.prototype.list as never, unauthorizedUser),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          CompensationController.prototype.getEffective as never,
          unauthorizedUser,
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(CompensationController.prototype.create as never, unauthorizedUser),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(CompensationController.prototype.update as never, unauthorizedUser),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows admin and HR with payroll:read/create/update through PermissionsGuard', () => {
    for (const actor of [hrUser, superAdmin]) {
      expect(
        guard.canActivate(
          makeExecutionContext(CompensationController.prototype.list as never, actor),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          makeExecutionContext(CompensationController.prototype.getEffective as never, actor),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          makeExecutionContext(CompensationController.prototype.create as never, actor),
        ),
      ).toBe(true);
      expect(
        guard.canActivate(
          makeExecutionContext(CompensationController.prototype.update as never, actor),
        ),
      ).toBe(true);
    }
  });

  it('never returns salary data to unauthorized or BRANCH-scoped users even if called directly', () => {
    const { controller, service } = createController();

    expect(() => controller.list({ employeeId: 'emp-demo-1' }, unauthorizedUser)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.getEffective({ employeeId: 'emp-demo-1', date: '2026-12-01' }, unauthorizedUser),
    ).toThrow(ForbiddenException);

    const branchScopedUser: RequestUser = {
      ...hrUser,
      permissionScopes: {
        'payroll:read': 'BRANCH',
        'payroll:create': 'BRANCH',
        'payroll:update': 'BRANCH',
      },
    };
    expect(() => controller.list({}, branchScopedUser)).toThrow(ForbiddenException);
    expect(() =>
      controller.getEffective({ employeeId: 'emp-demo-1', date: '2026-12-01' }, branchScopedUser),
    ).toThrow(ForbiddenException);
    expect(() =>
      controller.create(
        { employeeId: 'emp-demo-1', effectiveFrom: '2026-12-01', hourlyRate: 45000 },
        branchScopedUser,
      ),
    ).toThrow(ForbiddenException);
    expect(() => controller.update('comp-1', { hourlyRate: 46000 }, branchScopedUser)).toThrow(
      ForbiddenException,
    );

    expect(service.list).not.toHaveBeenCalled();
    expect(service.getEffective).not.toHaveBeenCalled();
    expect(service.create).not.toHaveBeenCalled();
    expect(service.update).not.toHaveBeenCalled();
  });

  it('restricts SELF-scoped payroll:read strictly to the caller employeeId', async () => {
    const { controller, service } = createController();
    const selfScopedUser: RequestUser = {
      id: 'user-emp-1',
      email: 'emp1@demo.local',
      roles: ['employee'],
      permissions: ['payroll:read'],
      permissionScopes: { 'payroll:read': 'SELF' },
      employeeId: 'emp-demo-1',
    };

    await controller.list({}, selfScopedUser);
    expect(service.list).toHaveBeenCalledWith('emp-demo-1');

    expect(() => controller.list({ employeeId: 'emp-demo-2' }, selfScopedUser)).toThrow(
      ForbiddenException,
    );
    expect(() =>
      controller.getEffective({ employeeId: 'emp-demo-2', date: '2026-12-01' }, selfScopedUser),
    ).toThrow(ForbiddenException);
  });

  it('blocks HR (non-admin/director) and forwards socialInsuranceSalary on create and update for admin/director', async () => {
    const { controller, service } = createController();
    const directorUser: RequestUser = {
      id: 'user-director-1',
      email: 'director@demo.local',
      roles: ['director'],
      permissions: ['payroll:read', 'payroll:create', 'payroll:update'],
      permissionScopes: {
        'payroll:read': 'ALL',
        'payroll:create': 'ALL',
        'payroll:update': 'ALL',
      },
      employeeId: 'emp-director-1',
    };
    const createDto = {
      employeeId: 'emp-demo-1',
      effectiveFrom: '2026-12-01',
      hourlyRate: 45000,
      socialInsuranceApplies: true,
      socialInsuranceSalary: 5500000,
    };

    expect(() => controller.create(createDto, hrUser)).toThrow(ForbiddenException);
    expect(() => controller.update('comp-1', { socialInsuranceSalary: 6000000 }, hrUser)).toThrow(
      ForbiddenException,
    );

    await controller.create(createDto, directorUser);
    expect(service.create).toHaveBeenCalledWith(createDto, {
      actorId: 'user-director-1',
      ip: undefined,
      ua: undefined,
    });

    const updateDto = { socialInsuranceSalary: 6000000 };
    await controller.update('comp-1', updateDto, superAdmin);
    expect(service.update).toHaveBeenCalledWith('comp-1', updateDto, {
      actorId: 'user-admin-1',
      ip: undefined,
      ua: undefined,
    });
  });
});
