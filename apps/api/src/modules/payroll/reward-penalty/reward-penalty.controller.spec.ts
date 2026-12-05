import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequestUser } from '../../../common/decorators/current-user.decorator';
import { PermissionsGuard } from '../../../common/guards/permissions.guard';
import { RewardPenaltyController } from './reward-penalty.controller';
import { RewardPenaltyService } from './reward-penalty.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => RewardPenaltyController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RewardPenaltyController & PermissionsGuard', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const service = {
      list: jest.fn().mockResolvedValue({ items: [], total: 0, page: 1, pageSize: 20, totalPages: 0 }),
      create: jest.fn().mockResolvedValue({ id: 'slip-1' }),
      summarizeForPayroll: jest.fn().mockResolvedValue({ payrollMonth: '2026-12', items: [] }),
      presignUpload: jest.fn().mockResolvedValue({
        uploadUrl: 'http://localhost:4100/api/v1/storage/upload?key=k',
        storageKey: 'payroll/reward-penalty/a.jpg',
        storageUploadId: 'upl-1',
        expiresIn: 300,
      }),
      getById: jest.fn().mockResolvedValue({ id: 'slip-1' }),
      update: jest.fn().mockResolvedValue({ id: 'slip-1' }),
      submit: jest.fn().mockResolvedValue({ id: 'slip-1', status: 'PENDING_REVIEW' }),
      returnToDraft: jest.fn().mockResolvedValue({ id: 'slip-1', status: 'DRAFT' }),
      approve: jest.fn().mockResolvedValue({ id: 'slip-1', status: 'APPROVED' }),
      cancel: jest.fn().mockResolvedValue({ id: 'slip-1', status: 'CANCELED' }),
      markLineCollected: jest.fn().mockResolvedValue({ id: 'slip-1', status: 'APPROVED' }),
    };
    const controller = new RewardPenaltyController(
      service as unknown as RewardPenaltyService,
    );
    return { controller, service };
  }

  const unauthorizedUser: RequestUser = {
    id: 'user-no-perm',
    email: 'guest@demo.local',
    roles: ['employee'],
    permissions: ['attendance:read'],
    employeeId: 'emp-guest',
  };

  const employeeSelfUser: RequestUser = {
    id: 'user-emp-1',
    email: 'emp1@demo.local',
    roles: ['employee'],
    permissions: ['payroll-adjustment:read'],
    permissionScopes: {
      'payroll-adjustment:read': 'SELF',
    },
    employeeId: 'emp-1',
  };

  const managerBranchUser: RequestUser = {
    id: 'user-mgr-1',
    email: 'mgr@demo.local',
    roles: ['manager'],
    permissions: [
      'payroll-adjustment:read',
      'payroll-adjustment:create',
      'payroll-adjustment:update',
      'payroll-adjustment:review',
      'payroll-adjustment:approve',
      'payroll-adjustment:collect',
    ],
    permissionScopes: {
      'payroll-adjustment:read': 'BRANCH',
      'payroll-adjustment:create': 'BRANCH',
      'payroll-adjustment:update': 'BRANCH',
      'payroll-adjustment:review': 'BRANCH',
      'payroll-adjustment:approve': 'BRANCH',
      'payroll-adjustment:collect': 'BRANCH',
    },
    employeeId: 'emp-mgr-1',
  };

  const hrUser: RequestUser = {
    id: 'user-hr-1',
    email: 'hr@demo.local',
    roles: ['hr'],
    permissions: [
      'payroll-adjustment:read',
      'payroll-adjustment:create',
      'payroll-adjustment:update',
      'payroll-adjustment:review',
      'payroll-adjustment:approve',
      'payroll-adjustment:collect',
    ],
    permissionScopes: {
      'payroll-adjustment:read': 'ALL',
      'payroll-adjustment:create': 'ALL',
      'payroll-adjustment:update': 'ALL',
      'payroll-adjustment:review': 'ALL',
      'payroll-adjustment:approve': 'ALL',
      'payroll-adjustment:collect': 'ALL',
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

  it('allows admin, hr (ALL), and manager (BRANCH) through PermissionsGuard on every endpoint', () => {
    const handlers = [
      RewardPenaltyController.prototype.list,
      RewardPenaltyController.prototype.create,
      RewardPenaltyController.prototype.summary,
      RewardPenaltyController.prototype.presignUpload,
      RewardPenaltyController.prototype.getById,
      RewardPenaltyController.prototype.update,
      RewardPenaltyController.prototype.submit,
      RewardPenaltyController.prototype.returnToDraft,
      RewardPenaltyController.prototype.approve,
      RewardPenaltyController.prototype.cancel,
      RewardPenaltyController.prototype.markLineCollected,
    ];

    for (const actor of [superAdmin, hrUser, managerBranchUser]) {
      for (const handler of handlers) {
        expect(
          guard.canActivate(makeExecutionContext(handler as never, actor)),
        ).toBe(true);
      }
    }
  });

  it('allows employee (SELF read) only on read endpoints at PermissionsGuard and blocks write endpoints', () => {
    const allowedHandlers = [
      RewardPenaltyController.prototype.list,
      RewardPenaltyController.prototype.summary,
      RewardPenaltyController.prototype.getById,
    ];
    for (const handler of allowedHandlers) {
      expect(
        guard.canActivate(makeExecutionContext(handler as never, employeeSelfUser)),
      ).toBe(true);
    }

    const blockedHandlers = [
      RewardPenaltyController.prototype.create,
      RewardPenaltyController.prototype.presignUpload,
      RewardPenaltyController.prototype.update,
      RewardPenaltyController.prototype.returnToDraft,
      RewardPenaltyController.prototype.approve,
    ];
    for (const handler of blockedHandlers) {
      expect(() =>
        guard.canActivate(makeExecutionContext(handler as never, employeeSelfUser)),
      ).toThrow(ForbiddenException);
    }
  });

  it('blocks unauthorized users lacking payroll-adjustment permissions on all guarded routes', () => {
    const guardedHandlers = [
      RewardPenaltyController.prototype.list,
      RewardPenaltyController.prototype.create,
      RewardPenaltyController.prototype.summary,
      RewardPenaltyController.prototype.presignUpload,
      RewardPenaltyController.prototype.getById,
      RewardPenaltyController.prototype.update,
      RewardPenaltyController.prototype.returnToDraft,
      RewardPenaltyController.prototype.approve,
    ];
    for (const handler of guardedHandlers) {
      expect(() =>
        guard.canActivate(makeExecutionContext(handler as never, unauthorizedUser)),
      ).toThrow(ForbiddenException);
    }
  });

  it('declares static routes summary and uploads before dynamic :id route on controller prototype', () => {
    const methodNames = Object.getOwnPropertyNames(RewardPenaltyController.prototype);
    const summaryIdx = methodNames.indexOf('summary');
    const uploadsIdx = methodNames.indexOf('presignUpload');
    const getByIdIdx = methodNames.indexOf('getById');

    expect(summaryIdx).toBeGreaterThan(-1);
    expect(uploadsIdx).toBeGreaterThan(-1);
    expect(getByIdIdx).toBeGreaterThan(-1);
    expect(summaryIdx).toBeLessThan(getByIdIdx);
    expect(uploadsIdx).toBeLessThan(getByIdIdx);
  });

  it('delegates controller calls to service with audit context', async () => {
    const { controller, service } = createController();
    const req = { ip: '10.0.0.2', headers: { 'user-agent': 'vitest-agent' } } as never;

    await controller.create(
      {
        branchId: 'branch-a',
        occurredAt: '2026-12-04T09:30:00+07:00',
        payrollMonth: '2026-12',
        type: 'POINT_BONUS',
        handling: 'PAYROLL_ADJUSTMENT',
        reason: 'Thưởng KPI',
        lines: [{ employeeId: 'emp-1', amount: 100000 }],
      },
      hrUser,
      req,
    );

    expect(service.create).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: 'branch-a' }),
      hrUser,
      { actorId: hrUser.id, ip: '10.0.0.2', ua: 'vitest-agent' },
    );

    await controller.markLineCollected('slip-1', 'line-2', { note: 'Đã thu' }, hrUser, req);
    expect(service.markLineCollected).toHaveBeenCalledWith(
      'slip-1',
      'line-2',
      { note: 'Đã thu' },
      hrUser,
      { actorId: hrUser.id, ip: '10.0.0.2', ua: 'vitest-agent' },
    );
  });
});
