import { vi } from 'vitest';
import type { PrismaService } from '../../core/prisma/prisma.service';
import {
  EffectiveAttendanceResolver,
  invalidateEffectiveAttendanceCache,
} from './effective-attendance.resolver';

function createResolverPrismaMock() {
  const attendanceFindMany = vi.fn().mockResolvedValue([]);
  const companySettingFindUnique = vi.fn().mockResolvedValue({ timezone: 'Asia/Ho_Chi_Minh' });
  const prisma = {
    companySetting: { findUnique: companySettingFindUnique },
    attendance: { findMany: attendanceFindMany },
    attendanceCorrectionRequest: { findMany: vi.fn().mockResolvedValue([]) },
    attendanceExceptionRequest: { findMany: vi.fn().mockResolvedValue([]) },
    leaveRequest: { findMany: vi.fn().mockResolvedValue([]) },
    employeeDailySchedule: { findMany: vi.fn().mockResolvedValue([]) },
    employeeScheduleOverride: { findMany: vi.fn().mockResolvedValue([]) },
    employeeWorkScheduleAssignment: { findMany: vi.fn().mockResolvedValue([]) },
    workRosterMonth: { findMany: vi.fn().mockResolvedValue([]) },
    branchLocation: { findMany: vi.fn().mockResolvedValue([]) },
    workSchedule: { findMany: vi.fn().mockResolvedValue([]) },
    branch: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return {
    prisma: prisma as unknown as PrismaService,
    attendanceFindMany,
    companySettingFindUnique,
  };
}

describe('EffectiveAttendanceResolver in-memory cache & invalidation', () => {
  afterEach(() => {
    invalidateEffectiveAttendanceCache();
    vi.useRealTimers();
  });

  it('returns cached results on repeated calls (regardless of employeeId ordering) and isolates caller mutations', async () => {
    const { prisma, attendanceFindMany } = createResolverPrismaMock();
    const resolverA = new EffectiveAttendanceResolver(prisma);
    const resolverB = new EffectiveAttendanceResolver(prisma);

    const first = await resolverA.resolveBatch({
      employeeIds: ['emp-2', 'emp-1'],
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(attendanceFindMany).toHaveBeenCalledTimes(1);

    // Mutate caller's returned object to verify cached copy is protected
    const day = first.get('emp-1:2026-12-19')!;
    day.effective.status = 'MUTATED_BY_CALLER';

    // Second call with reversed employeeIds through a separate instance shares the same cache
    const second = await resolverB.resolveBatch({
      employeeIds: ['emp-1', 'emp-2'],
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    expect(attendanceFindMany).toHaveBeenCalledTimes(1);
    expect(second.get('emp-1:2026-12-19')?.effective.status).not.toBe('MUTATED_BY_CALLER');
  });

  it('uses distinct cache keys for different employees, date ranges, or options', async () => {
    const { prisma, attendanceFindMany } = createResolverPrismaMock();
    const resolver = new EffectiveAttendanceResolver(prisma);

    await resolver.resolveBatch({
      employeeIds: ['emp-1'],
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    await resolver.resolveBatch({
      employeeIds: ['emp-2'],
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    await resolver.resolveBatch({
      employeeIds: ['emp-1'],
      startDate: '2026-12-18',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
    });
    await resolver.resolveBatch({
      employeeIds: ['emp-1'],
      startDate: '2026-12-19',
      endDate: '2026-12-19',
      timezone: 'Asia/Ho_Chi_Minh',
      respectGeneratedRosterMonth: false,
    });

    expect(attendanceFindMany).toHaveBeenCalledTimes(4);
  });

  it('evicts matching entries on scoped invalidation and clears all on global invalidation', async () => {
    const { prisma, attendanceFindMany } = createResolverPrismaMock();
    const resolver = new EffectiveAttendanceResolver(prisma);

    await resolver.resolveSingle('emp-1', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    await resolver.resolveSingle('emp-2', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(2);

    // Scoped invalidation for emp-1 only
    invalidateEffectiveAttendanceCache({ employeeIds: ['emp-1'], dates: ['2026-12-19'] });

    // emp-2 remains cached
    await resolver.resolveSingle('emp-2', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(2);

    // emp-1 is re-queried
    await resolver.resolveSingle('emp-1', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(3);

    // Global invalidation clears everything
    invalidateEffectiveAttendanceCache();
    await resolver.resolveSingle('emp-2', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(4);
  });

  it('expires cached entries after 20s TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-19T08:00:00.000Z'));

    const { prisma, attendanceFindMany } = createResolverPrismaMock();
    const resolver = new EffectiveAttendanceResolver(prisma);

    await resolver.resolveSingle('emp-1', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(19_000);
    await resolver.resolveSingle('emp-1', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2_000);
    await resolver.resolveSingle('emp-1', '2026-12-19', { timezone: 'Asia/Ho_Chi_Minh' });
    expect(attendanceFindMany).toHaveBeenCalledTimes(2);
  });
});
