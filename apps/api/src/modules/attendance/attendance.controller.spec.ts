import { vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { RequestUser } from '../../common/decorators/current-user.decorator';
import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';
import { SchedulesService } from './schedules.service';
import { WorkRosterService } from './work-roster.service';

describe('AttendanceController.summary', () => {
  function createController(summaryResult: unknown = { present: 3 }) {
    const attendance = {
      summary: vi.fn().mockResolvedValue(summaryResult),
    };
    const schedules = {};
    const rosters = {};
    const controller = new AttendanceController(
      attendance as unknown as AttendanceService,
      schedules as unknown as SchedulesService,
      rosters as unknown as WorkRosterService,
    );
    return { controller, attendance };
  }

  it('throws ForbiddenException with Vietnamese message "Không được phép" for non-privileged users', () => {
    const { controller, attendance } = createController();
    const regularUser: RequestUser = {
      id: 'user-emp-1',
      email: 'emp@nexus.local',
      roles: ['employee'],
      permissions: ['attendance:read'],
      permissionScopes: { 'attendance:read': 'SELF' },
      employeeId: 'emp-1',
    };

    expect(() => controller.summary('2026-12-04', regularUser)).toThrow(ForbiddenException);
    expect(() => controller.summary('2026-12-04', regularUser)).toThrow('Không được phép');
    expect(attendance.summary).not.toHaveBeenCalled();
  });

  it('delegates to AttendanceService.summary for privileged users', async () => {
    const expected = { date: '2026-12-04', present: 5 };
    const { controller, attendance } = createController(expected);
    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['attendance:read', 'attendance:update'],
      permissionScopes: { 'attendance:update': 'ALL' },
      isSuperAdmin: true,
    };

    await expect(controller.summary('2026-12-04', adminUser)).resolves.toEqual(expected);
    expect(attendance.summary).toHaveBeenCalledWith('2026-12-04');
  });
});

describe('AttendanceController.list & AttendanceService.list branch visibility', () => {
  it('resolves manager primaryBranchId + branchAssignments and queries employees by primaryBranchId, assignments, dailySchedules, and check-in locations', async () => {
    const prisma = {
      branchLocation: {
        findMany: vi.fn().mockResolvedValue([{ id: 'loc-nk', branch: { name: 'Nguyễn Khang' } }]),
      },
      attendance: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      attendanceCorrectionRequest: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employeeDailySchedule: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      employeeScheduleOverride: {
        findMany: vi.fn().mockResolvedValue([]),
      },
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }),
      },
      employmentTypePolicy: {
        findMany: vi.fn().mockResolvedValue([]),
      },
    };
    const workRoster = {
      list: vi.fn().mockResolvedValue({ entries: [] }),
    };
    const service = new AttendanceService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      workRoster as never,
      {} as never,
    );
    const controller = new AttendanceController(
      service,
      {} as unknown as SchedulesService,
      workRoster as unknown as WorkRosterService,
    );

    const managerUser: RequestUser = {
      id: 'user-mgr',
      email: 'mgr@nexus.local',
      roles: ['manager'],
      employeeId: 'emp-mgr',
      primaryBranchId: 'branch-ct',
      branchAssignments: [
        {
          branchId: 'branch-nk',
          effectiveFrom: new Date('2026-12-06T03:00:00.000Z'),
          effectiveTo: null,
        },
      ],
      permissions: ['attendance:read', 'attendance:review'],
      permissionScopes: {
        'attendance:read': 'BRANCH',
        'attendance:review': 'BRANCH',
      },
    };

    await controller.list({ date: '2026-12-06' }, managerUser);

    expect(prisma.branchLocation.findMany).toHaveBeenCalledWith({
      where: { branchId: { in: ['branch-nk', 'branch-ct'] } },
      select: { id: true },
    });
    expect(prisma.attendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          AND: [
            expect.objectContaining({
              OR: expect.arrayContaining([
                expect.objectContaining({
                  employee: expect.objectContaining({
                    OR: expect.arrayContaining([
                      { primaryBranchId: { in: ['branch-nk', 'branch-ct'] } },
                      expect.objectContaining({
                        branchAssignments: expect.any(Object),
                      }),
                      expect.objectContaining({
                        dailySchedules: expect.any(Object),
                      }),
                    ]),
                  }),
                }),
                { checkInLocationId: { in: ['loc-nk'] } },
                { sessions: { some: { checkInLocationId: { in: ['loc-nk'] } } } },
              ]),
            }),
          ],
        }),
      }),
    );
  });

  it('allows managers without attendance:update to see audit photos in list/getDetail and adjust shifts, while blocking direct punch session edits', async () => {
    const attendance = {
      list: vi.fn().mockResolvedValue([]),
      getDetail: vi.fn().mockResolvedValue({ id: 'att-1' }),
      updateAdjustment: vi.fn().mockResolvedValue({ id: 'att-1' }),
      assertAttendanceInBranches: vi.fn().mockResolvedValue(undefined),
      updateSession: vi.fn(),
    };
    const controller = new AttendanceController(
      attendance as unknown as AttendanceService,
      {} as unknown as SchedulesService,
      {} as unknown as WorkRosterService,
    );

    const managerUser: RequestUser = {
      id: 'user-mgr',
      email: 'mgr@nexus.local',
      roles: ['manager'],
      employeeId: 'emp-mgr',
      primaryBranchId: 'branch-nk',
      permissions: ['attendance:read', 'attendance:review'],
      permissionScopes: {
        'attendance:read': 'BRANCH',
        'attendance:review': 'BRANCH',
      },
    };

    await controller.list({ date: '2026-12-07' }, managerUser);
    expect(attendance.list).toHaveBeenCalledWith(
      { date: '2026-12-07' },
      undefined,
      true,
      ['branch-nk'],
      expect.any(Object),
    );

    await controller.getDetail('att-1', managerUser);
    expect(attendance.getDetail).toHaveBeenCalledWith('att-1', null, true, ['branch-nk']);

    await controller.updateAdjustment('att-1', { workScheduleId: 'sched-1' }, managerUser);
    expect(attendance.assertAttendanceInBranches).toHaveBeenCalledWith('att-1', ['branch-nk']);
    expect(attendance.updateAdjustment).toHaveBeenCalledWith(
      'att-1',
      { workScheduleId: 'sched-1' },
      { actorId: 'user-mgr' },
    );

    await expect(
      controller.updateSession(
        'att-1',
        'sess-1',
        { checkInAt: '2026-12-07T08:00:00.000Z' },
        managerUser,
      ),
    ).rejects.toThrow(ForbiddenException);
    expect(attendance.updateSession).not.toHaveBeenCalled();
  });

  it('passes branch-scoped manager quota policy to WorkRosterService.generate even when manager has attendance-policy:update ALL, while keeping admin unlimited', async () => {
    const rosters = {
      generate: vi.fn().mockResolvedValue({ generated: 3 }),
      list: vi.fn().mockResolvedValue({ month: '2026-12-01', branches: [], entries: [] }),
    };
    const controller = new AttendanceController(
      {} as unknown as AttendanceService,
      {} as unknown as SchedulesService,
      rosters as unknown as WorkRosterService,
    );

    const managerUser: RequestUser = {
      id: 'user-mgr',
      email: 'mgr@nexus.local',
      roles: ['manager'],
      employeeId: 'emp-mgr',
      primaryBranchId: 'branch-kt',
      permissions: ['attendance:read', 'attendance-policy:update'],
      permissionScopes: {
        'attendance:read': 'BRANCH',
        'attendance-policy:update': 'ALL',
      },
    };

    await controller.generateRoster({ month: '2026-12', branchId: 'branch-kt' }, managerUser);
    expect(rosters.generate).toHaveBeenCalledWith(
      '2026-12',
      { actorId: 'user-mgr' },
      {
        enforceScheduleWindow: true,
        isAdmin: false,
        managedBranchIds: ['branch-kt'],
        requestedBranchId: 'branch-kt',
      },
    );

    const adminUser: RequestUser = {
      id: 'user-admin',
      email: 'admin@nexus.local',
      roles: ['admin'],
      permissions: ['attendance-policy:update', 'attendance:update'],
      permissionScopes: {
        'attendance-policy:update': 'ALL',
        'attendance:update': 'ALL',
      },
      isSuperAdmin: true,
    };

    await controller.generateRoster({ month: '2026-12' }, adminUser);
    expect(rosters.generate).toHaveBeenCalledWith(
      '2026-12',
      { actorId: 'user-admin' },
      {
        enforceScheduleWindow: true,
        isAdmin: true,
        managedBranchIds: undefined,
        requestedBranchId: undefined,
      },
    );
  });
});
