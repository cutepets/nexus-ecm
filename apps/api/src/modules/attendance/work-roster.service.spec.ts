import { vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { WorkRosterService } from './work-roster.service';

describe('WorkRosterService.applyRange', () => {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const storage = { presignedDownload: vi.fn(async (key: string) => `signed:${key}`) };

  beforeEach(() => audit.record.mockClear());

  it('adds missing days, replaces different shifts, and leaves matching shifts unchanged', async () => {
    const existingByDate = [
      { id: 'same', workScheduleId: 'schedule-a' },
      { id: 'different', workScheduleId: 'schedule-old' },
      null,
    ];
    const tx = {
      employeeDailySchedule: {
        findUnique: vi.fn().mockImplementation(async () => existingByDate.shift()),
      },
    };
    const prisma = { $transaction: vi.fn((callback) => callback(tx)) };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);
    const upsertDay = vi.spyOn(service, 'upsertDay').mockResolvedValue({ id: 'written' } as never);

    const result = await service.applyRange(
      {
        employeeId: 'employee-1',
        fromDate: '2026-11-24',
        toDate: '2026-11-26',
        workScheduleId: 'schedule-a',
        branchIds: ['branch-1'],
      },
      { actorId: 'manager-1' },
    );

    expect(result).toEqual({
      fromDate: '2026-11-24',
      toDate: '2026-11-26',
      created: 1,
      replaced: 1,
      unchanged: 1,
    });
    expect(upsertDay).toHaveBeenCalledTimes(2);
    expect(upsertDay).toHaveBeenCalledWith(
      expect.anything(),
      'employee-1',
      new Date('2026-11-25T00:00:00.000Z'),
      'schedule-a',
      ['branch-1'],
      undefined,
      'MANAGER_EDITED',
      'manager-1',
    );
    expect(upsertDay).toHaveBeenCalledWith(
      expect.anything(),
      'employee-1',
      new Date('2026-11-26T00:00:00.000Z'),
      'schedule-a',
      ['branch-1'],
      undefined,
      'MANAGER_EDITED',
      'manager-1',
    );
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        entity: 'EmployeeDailyScheduleRange',
        entityId: 'employee-1',
        after: expect.objectContaining({ created: 1, replaced: 1, unchanged: 1 }),
      }),
    );
  });

  it('rejects a reversed date range before writing anything', async () => {
    const prisma = { $transaction: vi.fn() };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);

    await expect(
      service.applyRange(
        {
          employeeId: 'employee-1',
          fromDate: '2026-11-26',
          toDate: '2026-11-24',
          workScheduleId: 'schedule-a',
          branchIds: ['branch-1'],
        },
        { actorId: 'manager-1' },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe('WorkRosterService bulk roster actions', () => {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const storage = { presignedDownload: vi.fn(async (key: string) => `signed:${key}`) };

  it('deletes only schedules visible in the selected branch', async () => {
    const tx = {
      companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }) },
      employeeDailySchedule: {
        deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      workRosterMonth: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const prisma = { $transaction: vi.fn((callback) => callback(tx)) };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);

    const result = await service.bulkDelete(
      { workDates: ['2099-11-24', '2099-11-25'], branchId: 'branch-1' },
      { actorId: 'manager-1' },
    );

    expect(result).toEqual({ deleted: 2, days: 2 });
    expect(tx.employeeDailySchedule.deleteMany).toHaveBeenCalledWith({
      where: {
        workDate: {
          in: [new Date('2099-11-24T00:00:00.000Z'), new Date('2099-11-25T00:00:00.000Z')],
        },
        segments: { some: { branchId: 'branch-1' } },
      },
    });
  });

  it('limits bulk deletion to the filtered employee when requested', async () => {
    const tx = {
      companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }) },
      employeeDailySchedule: {
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const prisma = { $transaction: vi.fn((callback) => callback(tx)) };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);

    await service.bulkDelete(
      { workDates: ['2099-11-24'], branchId: 'branch-1', employeeId: 'employee-1' },
      { actorId: 'manager-1' },
    );

    expect(tx.employeeDailySchedule.deleteMany).toHaveBeenCalledWith({
      where: {
        workDate: { in: [new Date('2099-11-24T00:00:00.000Z')] },
        employeeId: 'employee-1',
        segments: { some: { branchId: 'branch-1' } },
      },
    });
  });

  it('copies a source day to selected target days, removes stale shifts in that branch, and counts replacements', async () => {
    const source = [
      {
        employeeId: 'employee-1',
        workScheduleId: 'schedule-1',
        note: null,
        segments: [{ branchId: 'branch-1' }],
      },
    ];
    const tx = {
      companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }) },
      employeeDailySchedule: {
        findMany: vi.fn().mockResolvedValue(source),
        deleteMany: vi.fn().mockResolvedValue({ count: 2 }),
        findUnique: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'existing' }),
        findFirst: vi.fn().mockResolvedValue(null),
      },
      workRosterMonth: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const prisma = { $transaction: vi.fn((callback) => callback(tx)) };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);
    vi.spyOn(service, 'upsertDay').mockResolvedValue({ id: 'written' } as never);

    const result = await service.copyDay(
      { sourceDate: '2099-11-24', targetDates: ['2099-11-25', '2099-11-26'], branchId: 'branch-1' },
      { actorId: 'manager-1' },
    );

    expect(result).toEqual({
      sourceDate: '2099-11-24',
      sourceEntries: 1,
      targetDays: 2,
      created: 1,
      replaced: 1,
      removed: 2,
    });
    expect(tx.employeeDailySchedule.deleteMany).toHaveBeenCalledWith({
      where: {
        workDate: {
          in: [new Date('2099-11-25T00:00:00.000Z'), new Date('2099-11-26T00:00:00.000Z')],
        },
        segments: { some: { branchId: 'branch-1' } },
        employeeId: { notIn: ['employee-1'] },
      },
    });
    expect(service.upsertDay).toHaveBeenCalledTimes(2);
  });

  it('allows administrators to change a future day in a legacy locked month', async () => {
    const tx = {
      companySetting: { findUnique: vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' }) },
      workRosterMonth: { upsert: vi.fn().mockResolvedValue({ id: 'month-1', status: 'LOCKED' }) },
      employeeDailySchedule: {
        findUnique: vi.fn().mockResolvedValue({ lockedAt: null }),
        upsert: vi.fn().mockResolvedValue({ id: 'day-1' }),
      },
      employee: { findFirst: vi.fn().mockResolvedValue({ id: 'employee-1' }) },
      workSchedule: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'schedule-1',
          name: 'Ca sáng',
          startTime: '08:00',
          endTime: '17:00',
          secondStartTime: null,
          secondEndTime: null,
        }),
      },
      branch: { findMany: vi.fn().mockResolvedValue([{ id: 'branch-1' }]) },
    };
    const service = new WorkRosterService({} as never, audit as never, storage as never);

    await expect(
      service.upsertDay(
        tx as never,
        'employee-1',
        new Date('2099-11-25T00:00:00.000Z'),
        'schedule-1',
        ['branch-1'],
        undefined,
        'MANAGER_EDITED',
        'admin-1',
      ),
    ).resolves.toEqual({ id: 'day-1' });
  });

  it('saves a special manual schedule (Ca thủ công) with custom segment times in upsertDay', async () => {
    const upsertSpy = vi.fn().mockResolvedValue({ id: 'day-manual-1' });
    const tx = {
      workRosterMonth: { upsert: vi.fn().mockResolvedValue({ id: 'month-1' }) },
      employeeDailySchedule: {
        findUnique: vi.fn().mockResolvedValue({ workScheduleId: 'schedule-anchor' }),
        upsert: upsertSpy,
      },
      employee: { findFirst: vi.fn().mockResolvedValue({ id: 'employee-1' }) },
      branch: {
        findMany: vi.fn().mockResolvedValue([{ id: 'branch-1' }, { id: 'branch-2' }]),
      },
    };
    const service = new WorkRosterService({} as never, audit as never, storage as never);

    await service.upsertDay(
      tx as never,
      'employee-1',
      new Date('2099-11-26T00:00:00.000Z'),
      null,
      ['branch-1', 'branch-2'],
      'Ca kiểm kê đặc biệt',
      'MANAGER_EDITED',
      'admin-1',
      {
        manualScheduleTimes: {
          startTime: '06:00',
          endTime: '11:30',
          secondStartTime: '18:00',
          secondEndTime: '23:00',
        },
      },
    );

    expect(upsertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          workScheduleId: 'schedule-anchor',
          scheduleName: 'Ca thủ công',
          segments: {
            create: [
              { sequence: 1, startTime: '06:00', endTime: '11:30', branchId: 'branch-1' },
              { sequence: 2, startTime: '18:00', endTime: '23:00', branchId: 'branch-2' },
            ],
          },
        }),
      }),
    );
  });
});

describe('WorkRosterService generation date limits & manager 1-time branch quota', () => {
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const storage = { presignedDownload: vi.fn(async (key: string) => `signed:${key}`) };

  beforeEach(() => audit.record.mockClear());

  function buildGenerateHarness(rosterGenerationDay = 20) {
    const quotaLogs: Array<{ entity: string; entityId: string }> = [];
    const createdDays: Array<Record<string, unknown>> = [];
    const tx = {
      auditLog: {
        findMany: vi.fn(
          async ({ where }: { where: { entity: string; entityId: { startsWith: string } } }) =>
            quotaLogs.filter(
              (row) =>
                row.entity === where.entity && row.entityId.startsWith(where.entityId.startsWith),
            ),
        ),
        create: vi.fn(async ({ data }: { data: { entity: string; entityId: string } }) => {
          quotaLogs.push({ entity: data.entity, entityId: data.entityId });
          return data;
        }),
      },
    };
    const prisma = {
      companySetting: {
        findUnique: vi.fn().mockResolvedValue({
          timezone: 'Asia/Ho_Chi_Minh',
          rosterGenerationDay,
          rosterAutoGenerateEnabled: true,
        }),
      },
      workRosterMonth: {
        upsert: vi.fn().mockResolvedValue({ id: 'roster-1' }),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      employeeWorkScheduleAssignment: {
        findMany: vi.fn().mockResolvedValue([
          {
            employeeId: 'emp-kt',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
            weekdays: [],
            workSchedule: {
              id: 'sched-1',
              name: 'Ca 1',
              startTime: '08:00',
              endTime: '17:00',
              secondStartTime: null,
              secondEndTime: null,
            },
            employee: {
              id: 'emp-kt',
              primaryBranchId: 'branch-kt',
              exitDate: null,
              branchAssignments: [],
            },
          },
          {
            employeeId: 'emp-nk',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            effectiveTo: null,
            weekdays: [],
            workSchedule: {
              id: 'sched-1',
              name: 'Ca 1',
              startTime: '08:00',
              endTime: '17:00',
              secondStartTime: null,
              secondEndTime: null,
            },
            employee: {
              id: 'emp-nk',
              primaryBranchId: 'branch-nk',
              exitDate: null,
              branchAssignments: [],
            },
          },
        ]),
      },
      employeeDailySchedule: {
        findMany: vi.fn().mockResolvedValue([]),
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          createdDays.push(data);
          return data;
        }),
      },
      auditLog: tx.auditLog,
      $transaction: vi.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
    };
    const service = new WorkRosterService(prisma as never, audit as never, storage as never);
    return { service, prisma, quotaLogs, createdDays };
  }

  it('blocks manual generation of next month before configured rosterGenerationDay and allows on/after that day', async () => {
    const { service } = buildGenerateHarness(20);

    await expect(
      service.generate(
        '2027-01',
        { actorId: 'admin-1' },
        {
          now: new Date('2026-12-08T03:00:00.000Z'),
          enforceScheduleWindow: true,
          isAdmin: true,
        },
      ),
    ).rejects.toThrow('mở từ ngày 20 hàng tháng theo cài đặt');

    await expect(
      service.generate(
        '2027-01',
        { actorId: 'admin-1' },
        {
          now: new Date('2026-12-20T03:00:00.000Z'),
          enforceScheduleWindow: true,
          isAdmin: true,
        },
      ),
    ).resolves.toEqual(expect.objectContaining({ id: 'roster-1' }));
  });

  it('scopes manager manual generation to managed branch, enforces 1 click/month/branch, while keeping admin unlimited', async () => {
    const { service, createdDays } = buildGenerateHarness(20);
    const now = new Date('2026-12-30T03:00:00.000Z'); // 2 days left in Dec: 30 & 31

    // Manager tries an unmanaged branch -> rejected
    await expect(
      service.generate(
        '2026-12',
        { actorId: 'mgr-kt' },
        {
          now,
          enforceScheduleWindow: true,
          isAdmin: false,
          managedBranchIds: ['branch-kt'],
          requestedBranchId: 'branch-nk',
        },
      ),
    ).rejects.toThrow('chi nhánh mình phụ trách');

    // First manual click for branch-kt -> generates only emp-kt (2 days), NOT emp-nk
    const first = await service.generate(
      '2026-12',
      { actorId: 'mgr-kt' },
      {
        now,
        enforceScheduleWindow: true,
        isAdmin: false,
        managedBranchIds: ['branch-kt'],
        requestedBranchId: 'branch-kt',
      },
    );
    expect(first.generated).toBe(2);
    expect(createdDays.every((day) => day.employeeId === 'emp-kt')).toBe(true);

    // Second manual click in same month for branch-kt -> blocked by 1-time manager quota
    await expect(
      service.generate(
        '2026-12',
        { actorId: 'mgr-kt' },
        {
          now,
          enforceScheduleWindow: true,
          isAdmin: false,
          managedBranchIds: ['branch-kt'],
          requestedBranchId: 'branch-kt',
        },
      ),
    ).rejects.toThrow('1 lần/tháng');

    // Admin remains unlimited for the same month
    await expect(
      service.generate(
        '2026-12',
        { actorId: 'admin-1' },
        {
          now,
          enforceScheduleWindow: true,
          isAdmin: true,
        },
      ),
    ).resolves.toEqual(expect.objectContaining({ generated: 4 }));
  });
});
