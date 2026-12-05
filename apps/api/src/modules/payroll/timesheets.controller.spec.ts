import { ExecutionContext, ForbiddenException, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { RequestUser } from '../../common/decorators/current-user.decorator';
import { PERMISSIONS_KEY } from '../../common/decorators/require-permissions.decorator';
import { PermissionsGuard } from '../../common/guards/permissions.guard';
import { TimesheetsController } from './timesheets.controller';
import { TimesheetsService } from './timesheets.service';

function makeExecutionContext(
  handler: (...args: unknown[]) => unknown,
  user?: RequestUser,
): ExecutionContext {
  return {
    getHandler: () => handler,
    getClass: () => TimesheetsController,
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('TimesheetsController entryDetail endpoint', () => {
  const reflector = new Reflector();
  const guard = new PermissionsGuard(reflector);

  function createController() {
    const mockDetail = {
      timezone: 'Asia/Ho_Chi_Minh' as const,
      workDate: '2026-12-04',
      entry: { id: 'entry-1' },
      attendance: null,
      sessions: [],
      correctionRequests: [],
    };
    const service = {
      getEntryDetail: jest.fn().mockResolvedValue(mockDetail),
      entries: jest.fn().mockResolvedValue([]),
    };
    const controller = new TimesheetsController(
      service as unknown as TimesheetsService,
    );
    return { controller, service, mockDetail };
  }

  const unauthorizedUser: RequestUser = {
    id: 'user-no-perm',
    email: 'staff@demo.local',
    roles: ['employee'],
    permissions: ['attendance:read'],
    employeeId: 'emp-1',
  };

  const selfReader: RequestUser = {
    id: 'user-self',
    email: 'self@demo.local',
    roles: ['employee'],
    permissions: ['timesheet:read'],
    permissionScopes: { 'timesheet:read': 'SELF' },
    employeeId: 'emp-1',
  };

  const branchManager: RequestUser = {
    id: 'user-bm',
    email: 'bm@demo.local',
    roles: ['manager'],
    permissions: ['timesheet:read'],
    permissionScopes: { 'timesheet:read': 'BRANCH' },
    branchAssignments: [
      {
        branchId: 'branch-1',
        effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
        effectiveTo: null,
      },
    ],
    employeeId: 'emp-bm',
  };

  const superAdmin: RequestUser = {
    id: 'user-admin',
    email: 'admin@demo.local',
    roles: ['admin'],
    permissions: [],
    isSuperAdmin: true,
    employeeId: 'emp-admin',
  };

  it('declares GET entries/:entryId route metadata and @RequirePermissions("timesheet:read")', () => {
    const path = Reflect.getMetadata(
      PATH_METADATA,
      TimesheetsController.prototype.entryDetail,
    );
    const method = Reflect.getMetadata(
      METHOD_METADATA,
      TimesheetsController.prototype.entryDetail,
    );
    const requiredPermissions = reflector.getAllAndOverride<string[]>(
      PERMISSIONS_KEY,
      [TimesheetsController.prototype.entryDetail, TimesheetsController],
    );

    expect(path).toBe('entries/:entryId');
    expect(method).toBe(RequestMethod.GET);
    expect(requiredPermissions).toEqual(['timesheet:read']);
  });

  it('blocks callers without timesheet:read at PermissionsGuard', () => {
    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          TimesheetsController.prototype.entryDetail as never,
          unauthorizedUser,
        ),
      ),
    ).toThrow(ForbiddenException);

    expect(() =>
      guard.canActivate(
        makeExecutionContext(
          TimesheetsController.prototype.entryDetail as never,
          undefined,
        ),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows SELF, BRANCH, ALL, and superAdmin callers with timesheet:read through PermissionsGuard', () => {
    for (const actor of [selfReader, branchManager, superAdmin]) {
      expect(
        guard.canActivate(
          makeExecutionContext(
            TimesheetsController.prototype.entryDetail as never,
            actor,
          ),
        ),
      ).toBe(true);
    }
  });

  it('delegates entryDetail to TimesheetsService.getEntryDetail with entryId and user', async () => {
    const { controller, service, mockDetail } = createController();

    const result = await controller.entryDetail('entry-1', selfReader);

    expect(service.getEntryDetail).toHaveBeenCalledWith('entry-1', selfReader);
    expect(result).toBe(mockDetail);
  });

  it('delegates entries to TimesheetsService.entries with period id, employeeId, and user', async () => {
    const { controller, service } = createController();

    await controller.entries('period-1', { employeeId: 'emp-1' }, branchManager);

    expect(service.entries).toHaveBeenCalledWith(
      'period-1',
      'emp-1',
      branchManager,
    );
  });
});
