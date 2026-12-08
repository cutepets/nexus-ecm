import { vi } from 'vitest';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { ScheduleResolverService } from '../../attendance/schedule-resolver.service';
import { DailyAttendanceCalculator } from './daily-attendance.calculator';

const SHIFT_8_13 = {
  id: 'sched-morning',
  name: 'Ca sáng 08:00-13:00',
  startTime: '08:00',
  endTime: '13:00',
  secondStartTime: null,
  secondEndTime: null,
};

function vnTime(dateIso: string, hhmm: string): Date {
  return new Date(`${dateIso}T${hhmm}:00.000+07:00`);
}

function utcDate(dateIso: string): Date {
  return new Date(`${dateIso}T00:00:00.000Z`);
}

function createPrismaMock(overrides?: {
  companySetting?: Record<string, unknown> | null;
  attendances?: Array<Record<string, unknown>>;
  rosterMonths?: Array<{ id: string; monthStart: Date }>;
  dailySchedules?: Array<Record<string, unknown>>;
  scheduleOverrides?: Array<Record<string, unknown>>;
  scheduleAssignments?: Array<Record<string, unknown>>;
  approvedLeaves?: Array<Record<string, unknown>>;
  manualWorkSchedules?: Array<Record<string, unknown>>;
  employees?: Array<Record<string, unknown>>;
}) {
  return {
    employee: {
      findMany: vi.fn().mockResolvedValue(overrides?.employees ?? []),
    },
    companySetting: {
      findUnique: vi.fn().mockResolvedValue(
        overrides && 'companySetting' in overrides
          ? overrides.companySetting
          : {
              timezone: 'Asia/Ho_Chi_Minh',
              workUnitMode: 'HOURLY',
              latePenaltyPerMinute: new Prisma.Decimal(5000),
              missingPunchPenalty: new Prisma.Decimal(50000),
            },
      ),
    },
    attendance: {
      findMany: vi.fn().mockResolvedValue(overrides?.attendances ?? []),
    },
    workRosterMonth: {
      findMany: vi.fn().mockResolvedValue(overrides?.rosterMonths ?? []),
      findUnique: vi.fn().mockResolvedValue(overrides?.rosterMonths?.[0] ?? null),
    },
    employeeDailySchedule: {
      findMany: vi.fn().mockResolvedValue(overrides?.dailySchedules ?? []),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    employeeScheduleOverride: {
      findMany: vi.fn().mockResolvedValue(overrides?.scheduleOverrides ?? []),
      findUnique: vi.fn().mockResolvedValue(null),
    },
    employeeWorkScheduleAssignment: {
      findMany: vi.fn().mockResolvedValue(overrides?.scheduleAssignments ?? []),
      findFirst: vi.fn().mockResolvedValue(overrides?.scheduleAssignments?.[0] ?? null),
    },
    leaveRequest: {
      findMany: vi.fn().mockResolvedValue(overrides?.approvedLeaves ?? []),
    },
    workSchedule: {
      findMany: vi.fn().mockResolvedValue(overrides?.manualWorkSchedules ?? []),
    },
  };
}

describe('DailyAttendanceCalculator', () => {
  it('loads data in fixed batch queries (0 N+1) across multiple employees and full month', async () => {
    const prisma = createPrismaMock();
    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);

    const result = await calculator.calculateRange({
      employeeIds: ['emp-1', 'emp-2', 'emp-3'],
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });

    expect(result.get('emp-1')).toHaveLength(31);
    expect(result.get('emp-2')).toHaveLength(31);
    expect(result.get('emp-3')).toHaveLength(31);

    expect(prisma.companySetting.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.attendance.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.workRosterMonth.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.employeeDailySchedule.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.employeeScheduleOverride.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.employeeWorkScheduleAssignment.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.leaveRequest.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.workSchedule.findMany).not.toHaveBeenCalled();
  });

  it('A0 Bug Fix 1: reads top-level manualLatePenalty, item-level MISSED_PUNCH penalty, respects latePenaltyWaived, and does not add manualReward', async () => {
    const prisma = createPrismaMock({
      dailySchedules: [
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-01'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-02'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-03'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        // Day 1: top-level manualLatePenalty = 35,000 + manualReward = 200,000 (must NOT pollute pay)
        {
          id: 'att-1',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-01'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: false,
          approvalUpdate: {
            manualLatePenalty: 35000,
            manualReward: 200000,
          },
          sessions: [
            { checkInAt: vnTime('2026-12-01', '08:15'), checkOutAt: vnTime('2026-12-01', '13:00') },
          ],
        },
        // Day 2: latePenaltyWaived = true overrides manualLatePenalty & per-minute penalty -> 0
        {
          id: 'att-2',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-02'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: true,
          approvalUpdate: {
            manualLatePenalty: 40000,
          },
          sessions: [
            { checkInAt: vnTime('2026-12-02', '08:20'), checkOutAt: vnTime('2026-12-02', '13:00') },
          ],
        },
        // Day 3: MISSED_PUNCH item-level manualLatePenalty = 25,000 & missingPunchPenalty = 15,000
        {
          id: 'att-3',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-03'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: false,
          approvalUpdate: {
            items: [
              {
                type: 'MISSED_PUNCH',
                decision: 'APPROVED',
                manualLatePenalty: 25000,
                missingPunchPenalty: 15000,
              },
            ],
          },
          sessions: [{ checkInAt: vnTime('2026-12-03', '08:10'), checkOutAt: null }],
        },
      ],
    });

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const days = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-01',
        endDate: '2026-12-03',
      })
    ).get('emp-1')!;

    expect(days[0].lateMinutes).toBe(15);
    expect(days[0].latePenalty).toBe(35000);
    expect(days[0].regularWorkedMinutes).toBe(285);

    expect(days[1].lateMinutes).toBe(20);
    expect(days[1].latePenaltyWaived).toBe(true);
    expect(days[1].latePenalty).toBe(0);

    expect(days[2].lateMinutes).toBe(10);
    expect(days[2].latePenalty).toBe(25000);
    expect(days[2].missingPunch).toBe(true);
    expect(days[2].missingPunchPenalty).toBe(15000);
  });

  it('A0 Bug Fix 2: counts worked minutes on unscheduled day with APPROVED attendance and supports inactive/resigned employees', async () => {
    const prisma = createPrismaMock({
      rosterMonths: [{ id: 'rm-12', monthStart: utcDate('2026-12-01') }],
      attendances: [
        {
          id: 'att-unscheduled',
          employeeId: 'emp-inactive-midmonth',
          workDate: utcDate('2026-12-05'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: false,
          approvalUpdate: {
            items: [{ type: 'OVERTIME', decision: 'APPROVED', overtimeApprovedMinutes: 60 }],
          },
          sessions: [
            {
              checkInAt: vnTime('2026-12-05', '09:00'),
              checkOutAt: vnTime('2026-12-05', '14:00'),
            },
          ],
        },
      ],
    });

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const days = (
      await calculator.calculateRange({
        employeeIds: ['emp-inactive-midmonth'],
        startDate: '2026-12-05',
        endDate: '2026-12-05',
      })
    ).get('emp-inactive-midmonth')!;

    expect(days[0].isScheduledDay).toBe(false);
    expect(days[0].scheduledMinutes).toBe(0);
    expect(days[0].regularWorkedMinutes).toBe(300);
    expect(days[0].overtimeApprovedMinutes).toBe(60);
    expect(days[0].workedMinutes).toBe(360);
    expect(days[0].approvedAttendanceId).toBe('att-unscheduled');
  });

  it('A0 Bug Fix 3: ignores PENDING/REJECTED attendance in worked minutes and flags hasPendingAttendance', async () => {
    const prisma = createPrismaMock({
      dailySchedules: [
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-01'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-02'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        {
          id: 'att-pending',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-01'),
          approvalStatus: 'PENDING',
          sessions: [
            { checkInAt: vnTime('2026-12-01', '08:00'), checkOutAt: vnTime('2026-12-01', '13:00') },
          ],
        },
        {
          id: 'att-rejected',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-02'),
          approvalStatus: 'REJECTED',
          sessions: [
            { checkInAt: vnTime('2026-12-02', '08:00'), checkOutAt: vnTime('2026-12-02', '13:00') },
          ],
        },
      ],
    });

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const days = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-01',
        endDate: '2026-12-02',
      })
    ).get('emp-1')!;

    expect(days[0].workedMinutes).toBe(0);
    expect(days[0].hasPendingAttendance).toBe(true);
    expect(days[0].pendingAttendanceId).toBe('att-pending');
    expect(days[0].attendanceApprovalStatus).toBe('PENDING');

    expect(days[1].workedMinutes).toBe(0);
    expect(days[1].hasPendingAttendance).toBe(false);
    expect(days[1].attendanceApprovalStatus).toBe('REJECTED');
  });

  it('WorkRosterMonth Sat/Sun trap: does NOT fall back to EmployeeWorkScheduleAssignment when WorkRosterMonth exists, and DOES fall back when absent', async () => {
    // 2026-12-05 is Saturday, 2026-12-06 is Sunday, 2026-12-07 is Monday
    const assignmentEveryDay = {
      employeeId: 'emp-1',
      effectiveFrom: utcDate('2026-01-01'),
      effectiveTo: null,
      weekdays: [], // every day!
      workSchedule: SHIFT_8_13,
    };

    // Case A: WorkRosterMonth exists for 2026-12, manager deleted Sat/Sun, kept Mon
    const prismaWithRoster = createPrismaMock({
      rosterMonths: [{ id: 'rm-2026-12', monthStart: utcDate('2026-12-01') }],
      dailySchedules: [
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-07'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      scheduleAssignments: [assignmentEveryDay],
    });

    const calcWithRoster = new DailyAttendanceCalculator(
      prismaWithRoster as unknown as PrismaService,
    );
    const daysWithRoster = (
      await calcWithRoster.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-05',
        endDate: '2026-12-07',
      })
    ).get('emp-1')!;

    expect(daysWithRoster[0].date).toBe('2026-12-05');
    expect(daysWithRoster[0].isWeekend).toBe(true);
    expect(daysWithRoster[0].isScheduledDay).toBe(false);
    expect(daysWithRoster[0].scheduleSource).toBeNull();

    expect(daysWithRoster[1].date).toBe('2026-12-06');
    expect(daysWithRoster[1].isWeekend).toBe(true);
    expect(daysWithRoster[1].isScheduledDay).toBe(false);

    expect(daysWithRoster[2].date).toBe('2026-12-07');
    expect(daysWithRoster[2].isScheduledDay).toBe(true);
    expect(daysWithRoster[2].scheduleSource).toBe('ROSTER');

    // Case B: WorkRosterMonth does NOT exist -> falls back to Assignment
    const prismaNoRoster = createPrismaMock({
      rosterMonths: [],
      dailySchedules: [],
      scheduleAssignments: [assignmentEveryDay],
    });
    const calcNoRoster = new DailyAttendanceCalculator(prismaNoRoster as unknown as PrismaService);
    const daysNoRoster = (
      await calcNoRoster.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-05',
        endDate: '2026-12-06',
      })
    ).get('emp-1')!;

    expect(daysNoRoster[0].isScheduledDay).toBe(true);
    expect(daysNoRoster[0].scheduleSource).toBe('ASSIGNMENT');
    expect(daysNoRoster[1].isScheduledDay).toBe(true);
    expect(daysNoRoster[1].scheduleSource).toBe('ASSIGNMENT');
  });

  it('loads APPROVED LeaveRequest intersecting the date range and marks each leave day', async () => {
    const prisma = createPrismaMock({
      approvedLeaves: [
        {
          id: 'leave-1',
          employeeId: 'emp-1',
          startDate: utcDate('2026-12-05'),
          endDate: utcDate('2026-12-06'),
          leaveType: { name: 'Nghỉ phép năm' },
        },
      ],
    });

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const days = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-04',
        endDate: '2026-12-07',
      })
    ).get('emp-1')!;

    expect(days[0].hasApprovedLeave).toBe(false);
    expect(days[1].hasApprovedLeave).toBe(true);
    expect(days[1].leaveTypeName).toBe('Nghỉ phép năm');
    expect(days[2].hasApprovedLeave).toBe(true);
    expect(days[2].leaveTypeName).toBe('Nghỉ phép năm');
    expect(days[3].hasApprovedLeave).toBe(false);
  });

  it('ScheduleResolverService respects respectGeneratedRosterMonth option while keeping default backwards compatibility', async () => {
    const assignmentRow = {
      id: 'assign-1',
      workSchedule: SHIFT_8_13,
    };
    const prisma = createPrismaMock({
      rosterMonths: [{ id: 'rm-12', monthStart: utcDate('2026-12-01') }],
      scheduleAssignments: [assignmentRow],
    });
    const resolver = new ScheduleResolverService(prisma as unknown as PrismaService);

    // Default (legacy callers): still falls back to assignment
    const legacy = await resolver.resolve('emp-1', utcDate('2026-12-05'));
    expect(legacy?.source).toBe('ASSIGNMENT');

    // Opt-in respectGeneratedRosterMonth: returns null when WorkRosterMonth exists
    const strict = await resolver.resolve('emp-1', utcDate('2026-12-05'), {
      respectGeneratedRosterMonth: true,
    });
    expect(strict).toBeNull();
  });

  it('does NOT mark today in-progress shift (checkOutAt = null) as missingPunch before the day ends, and DOES mark it once the next day starts', async () => {
    const prisma = createPrismaMock({
      dailySchedules: [
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-07'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-08'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        // Yesterday completed normally
        {
          id: 'att-dec07',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-07'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-07', '08:00'),
              checkOutAt: vnTime('2026-12-07', '13:00'),
            },
          ],
        },
        // Today (2026-12-08) checked in at 08:00, still working (checkOutAt = null)
        {
          id: 'att-dec08',
          employeeId: 'emp-1',
          workDate: utcDate('2026-12-08'),
          approvalStatus: 'APPROVED',
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-08', '08:00'),
              checkOutAt: null,
            },
          ],
        },
      ],
    });

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);

    // 1. During 2026-12-08 (even early morning 02:15 ICT when UTC is still 2026-12-07, or 09:33 ICT):
    const duringTodayEarly = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        timezone: 'Asia/Ho_Chi_Minh',
        asOfDate: new Date('2026-12-08T02:15:00+07:00'),
      })
    ).get('emp-1')!;
    expect(duringTodayEarly[1].date).toBe('2026-12-08');
    expect(duringTodayEarly[1].missingPunch).toBe(false);
    expect(duringTodayEarly[1].missingPunchPenalty).toBe(0);

    const duringTodayMidShift = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        timezone: 'Asia/Ho_Chi_Minh',
        asOfDate: new Date('2026-12-08T09:33:56+07:00'),
      })
    ).get('emp-1')!;
    expect(duringTodayMidShift[1].missingPunch).toBe(false);
    expect(duringTodayMidShift[1].missingPunchPenalty).toBe(0);

    // 2. Once tomorrow (2026-12-09) arrives in Asia/Ho_Chi_Minh and Dec 08 still has checkOutAt = null:
    const nextDay = (
      await calculator.calculateRange({
        employeeIds: ['emp-1'],
        startDate: '2026-12-07',
        endDate: '2026-12-08',
        timezone: 'Asia/Ho_Chi_Minh',
        asOfDate: new Date('2026-12-09T00:05:00+07:00'),
      })
    ).get('emp-1')!;
    expect(nextDay[1].missingPunch).toBe(true);
    expect(nextDay[1].missingPunchPenalty).toBe(50000);
  });

  it('excludes latePenalty, earlyLeavePenalty, and missingPunchPenalty on pre-joinDate, today, and future days', async () => {
    const prisma = createPrismaMock({
      dailySchedules: [
        {
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-06'),
          scheduleName: 'Ca sáng',
          workSchedule: {
            id: 'sched-1',
            name: 'Ca sáng',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
          segments: [{ sequence: 1, startTime: '08:00', endTime: '17:00' }],
        },
        {
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-07'),
          scheduleName: 'Ca sáng',
          workSchedule: {
            id: 'sched-1',
            name: 'Ca sáng',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
          segments: [{ sequence: 1, startTime: '08:00', endTime: '17:00' }],
        },
        {
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-08'),
          scheduleName: 'Ca sáng',
          workSchedule: {
            id: 'sched-1',
            name: 'Ca sáng',
            startTime: '08:00',
            endTime: '17:00',
            secondStartTime: null,
            secondEndTime: null,
          },
          segments: [{ sequence: 1, startTime: '08:00', endTime: '17:00' }],
        },
      ],
      attendances: [
        // Pre-join date (2026-12-06, joinDate = 2026-12-07)
        {
          id: 'att-pre',
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-06'),
          approvalStatus: 'APPROVED',
          sessions: [{ sequence: 1, checkInAt: vnTime('2026-12-06', '08:30'), checkOutAt: null }],
        },
        // Yesterday active day (2026-12-07): checked in 30m late, checked out 17:00
        {
          id: 'att-dec7',
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-07'),
          approvalStatus: 'APPROVED',
          sessions: [
            {
              sequence: 1,
              checkInAt: vnTime('2026-12-07', '08:30'),
              checkOutAt: vnTime('2026-12-07', '17:00'),
            },
          ],
        },
        // Today (2026-12-08): checked in 30m late, still working (checkOutAt = null)
        {
          id: 'att-today',
          employeeId: 'emp-new',
          workDate: utcDate('2026-12-08'),
          approvalStatus: 'APPROVED',
          sessions: [{ sequence: 1, checkInAt: vnTime('2026-12-08', '08:30'), checkOutAt: null }],
        },
      ],
    });
    prisma.employee.findMany.mockResolvedValue([
      {
        id: 'emp-new',
        employmentType: 'PART_TIME',
        joinDate: utcDate('2026-12-07'),
        exitDate: null,
        terminatedAt: null,
      },
    ]);

    const calculator = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const days = (
      await calculator.calculateRange({
        employeeIds: ['emp-new'],
        startDate: '2026-12-06',
        endDate: '2026-12-09',
        timezone: 'Asia/Ho_Chi_Minh',
        asOfDate: new Date('2026-12-08T11:30:00+07:00'),
        latePenaltyPerMinute: 2000,
        missingPunchPenalty: 50000,
      })
    ).get('emp-new')!;

    // 2026-12-06 (< joinDate 2026-12-07) -> 0 penalties
    expect(days[0].date).toBe('2026-12-06');
    expect(days[0].latePenalty).toBe(0);
    expect(days[0].missingPunch).toBe(false);
    expect(days[0].missingPunchPenalty).toBe(0);

    // 2026-12-07 (past active day) -> late penalty applies normally
    expect(days[1].date).toBe('2026-12-07');
    expect(days[1].latePenalty).toBeGreaterThan(0);

    // 2026-12-08 (today, still open) -> 0 latePenalty & 0 missingPunchPenalty
    expect(days[2].date).toBe('2026-12-08');
    expect(days[2].lateMinutes).toBe(0);
    expect(days[2].latePenalty).toBe(0);
    expect(days[2].missingPunch).toBe(false);
    expect(days[2].missingPunchPenalty).toBe(0);
  });
});
