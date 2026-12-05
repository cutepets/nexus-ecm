import { Prisma } from '@nexus/database';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import { PayrollSettingsService } from '../settings/payroll-settings.service';
import { DailyAttendanceCalculator } from './daily-attendance.calculator';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import {
  DailyAttendanceDayResult,
  PayslipEngineCompensationInput,
  PayslipEngineEmployeeInput,
  PayslipEngineSettingsInput,
} from './payslip-engine.types';

const SHIFT_8_13 = {
  id: 'sched-5h',
  name: 'Ca sáng 08:00-13:00',
  startTime: '08:00',
  endTime: '13:00',
  secondStartTime: null,
  secondEndTime: null,
};

const SPLIT_SHIFT = {
  id: 'sched-split',
  name: 'Ca gãy',
  startTime: '08:00',
  endTime: '12:00',
  secondStartTime: '14:00',
  secondEndTime: '18:00',
};

function vnTime(dateIso: string, hhmm: string): Date {
  return new Date(`${dateIso}T${hhmm}:00.000+07:00`);
}

function utcDate(dateIso: string): Date {
  return new Date(`${dateIso}T00:00:00.000Z`);
}

const BASE_POLICY_FT = {
  employmentType: 'FULL_TIME',
  workUnitMode: 'DAILY',
  standardHoursPerDay: new Prisma.Decimal(5),
  minBillableMinutesPerShift: 0,
  graceMode: 'PER_SHIFT',
  graceExcessRule: 'EXCESS_ONLY',
  lateGraceMinutesPerShift: 0,
  earlyLeaveGraceMinutesPerShift: 0,
  monthlyGracePoolMinutes: 0,
  monthlyGraceIncludesEarlyLeave: true,
  workRoundingStepMinutes: 0,
  workRoundingMode: 'NEAREST',
  overtimeTriggerMinutes: 15,
  weekdayOtMultiplier: new Prisma.Decimal(1.5),
  weekendOtMultiplier: new Prisma.Decimal(2.0),
  holidayOtMultiplier: new Prisma.Decimal(3.0),
  roundingUnit: 1000,
  roundingMode: 'NEAREST',
  probationRate: new Prisma.Decimal(80),
  probationAppliesToAllowances: true,
  attendanceBonusAmount: new Prisma.Decimal(500000),
  allowedOffDaysPerMonth: 2,
  minShiftRatioForAttendanceDay: new Prisma.Decimal(0.5),
  minMonthlyHoursForBonus: null,
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
  socialInsuranceDefaultEnabled: true,
  socialInsuranceEmployeeRate: new Prisma.Decimal(10.5),
  socialInsuranceEmployerRate: new Prisma.Decimal(21.5),
  socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
  socialInsuranceFixedBase: new Prisma.Decimal(0),
  socialInsuranceApplyProbation: true,
  socialInsuranceMinMonthlyHours: null,
  latePenaltyMode: 'PER_MINUTE',
  latePenaltyAmount: new Prisma.Decimal(2000),
  latePenaltyMaxPerShift: null,
  earlyLeavePenaltyMode: 'PER_MINUTE',
  earlyLeavePenaltyAmount: new Prisma.Decimal(0),
  earlyLeavePenaltyMaxPerShift: null,
  missingPunchPenalty: new Prisma.Decimal(20000),
  freeMissingPunchesPerMonth: 0,
};

const BASE_POLICY_PT = {
  ...BASE_POLICY_FT,
  employmentType: 'PART_TIME',
  workUnitMode: 'HOURLY',
  standardHoursPerDay: new Prisma.Decimal(4),
  attendanceBonusAmount: new Prisma.Decimal(300000),
  allowedOffDaysPerMonth: 0,
  socialInsuranceDefaultEnabled: false,
};

const DEFAULT_SETTINGS: PayslipEngineSettingsInput = {
  weekdayOtMultiplier: 1.5,
  weekendOtMultiplier: 2.0,
  holidayOtMultiplier: 3.0,
  defaultHoursPerWorkUnit: 5,
  roundingUnit: 1000,
  roundingMode: 'NEAREST',
  socialInsuranceRate: 10.5,
  probationRate: 80,
  probationAppliesToAllowances: true,
  fullTimeAllowedOffDays: 2,
  fullTimeAttendanceBonus: 500000,
  fullTimeMinShiftRatioForAttendanceDay: 0.5,
  partTimeStandardHoursPerDay: 4,
  partTimeAttendanceBonus: 300000,
  noWeekendOffCondition: true,
  approvedLeaveOnScheduledWeekendLosesBonus: true,
};

function makeEmployee(
  overrides?: Partial<PayslipEngineEmployeeInput>,
): PayslipEngineEmployeeInput {
  return {
    id: 'emp-1',
    employeeNo: 'NV001',
    fullName: 'Nguyễn Minh An',
    employmentType: 'FULL_TIME',
    workStatus: 'PERMANENT',
    joinDate: '2025-01-01',
    probationDays: 20,
    officialDate: '2025-01-21',
    exitDate: null,
    terminatedAt: null,
    primaryBranchId: 'branch-1',
    primaryBranchName: 'Chi nhánh Cầu Giấy',
    ...overrides,
  };
}

function makeComp(
  overrides?: Partial<PayslipEngineCompensationInput>,
): PayslipEngineCompensationInput {
  return {
    id: 'comp-1',
    effectiveFrom: '2026-01-01',
    hourlyRate: 40000,
    hoursPerWorkUnit: 5,
    seniorityAllowance: 0,
    responsibilityAllowance: 0,
    salesBonusRate: 0,
    spaBonusRate: 0,
    socialInsuranceApplies: false,
    socialInsuranceSalary: 0,
    ...overrides,
  };
}

function makeRangeMock(overrides?: {
  companySetting?: Record<string, unknown>;
  policies?: Array<Record<string, unknown>>;
  employees?: Array<{ id: string; employmentType: 'FULL_TIME' | 'PART_TIME' }>;
  holidays?: Array<Record<string, unknown>>;
  attendances?: Array<Record<string, unknown>>;
  dailySchedules?: Array<Record<string, unknown>>;
}) {
  return {
    companySetting: {
      findUnique: jest.fn().mockResolvedValue({
        timezone: 'Asia/Ho_Chi_Minh',
        workUnitMode: 'DAILY',
        latePenaltyPerMinute: new Prisma.Decimal(2000),
        missingPunchPenalty: new Prisma.Decimal(20000),
        weekendDays: [0, 6],
        overtimeTriggerMinutes: 15,
        ...(overrides?.companySetting ?? {}),
      }),
    },
    employmentTypePolicy: {
      findMany: jest
        .fn()
        .mockResolvedValue(overrides?.policies ?? [BASE_POLICY_FT, BASE_POLICY_PT]),
    },
    employee: {
      findMany: jest.fn().mockResolvedValue(
        overrides?.employees ?? [
          { id: 'emp-ft', employmentType: 'FULL_TIME' },
          { id: 'emp-pt', employmentType: 'PART_TIME' },
        ],
      ),
    },
    companyHoliday: {
      findMany: jest.fn().mockResolvedValue(overrides?.holidays ?? []),
    },
    attendance: {
      findMany: jest.fn().mockResolvedValue(overrides?.attendances ?? []),
    },
    workRosterMonth: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employeeDailySchedule: {
      findMany: jest.fn().mockResolvedValue(overrides?.dailySchedules ?? []),
    },
    employeeScheduleOverride: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    employeeWorkScheduleAssignment: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    leaveRequest: {
      findMany: jest.fn().mockResolvedValue([]),
    },
    workSchedule: {
      findMany: jest.fn().mockResolvedValue([]),
    },
  };
}

describe('Settings Phase 2 Stage 1 — DailyAttendanceCalculator', () => {
  it('separates FULL_TIME (DAILY / ngày) and PART_TIME (HOURLY / giờ) work units in a single batch', async () => {
    const prisma = makeRangeMock({
      dailySchedules: [
        {
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-02'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-pt',
          workDate: utcDate('2026-12-02'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        {
          id: 'att-ft',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-02'),
          checkInAt: vnTime('2026-12-02', '08:00'),
          checkOutAt: vnTime('2026-12-02', '13:00'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-02', '08:00'),
              checkOutAt: vnTime('2026-12-02', '13:00'),
              sequence: 1,
            },
          ],
        },
        {
          id: 'att-pt',
          employeeId: 'emp-pt',
          workDate: utcDate('2026-12-02'),
          checkInAt: vnTime('2026-12-02', '08:00'),
          checkOutAt: vnTime('2026-12-02', '12:30'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          manualWorkScheduleId: null,
          manualWorkScheduleName: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-02', '08:00'),
              checkOutAt: vnTime('2026-12-02', '12:30'),
              sequence: 1,
            },
          ],
        },
      ],
    });

    const calc = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    const map = await calc.calculateRange({
      employeeIds: ['emp-ft', 'emp-pt'],
      startDate: '2026-12-02',
      endDate: '2026-12-02',
    });

    const ftDay = map.get('emp-ft')![0];
    const ptDay = map.get('emp-pt')![0];

    expect(ftDay.workUnitMode).toBe('DAILY');
    expect(ftDay.workUnitLabel).toBe('ngày');
    expect(ftDay.timesheetWorkUnits).toBeCloseTo(1, 4);

    expect(ptDay.workUnitMode).toBe('HOURLY');
    expect(ptDay.workUnitLabel).toBe('giờ');
    expect(ptDay.timesheetWorkUnits).toBeCloseTo(4.5, 4);
  });

  it('applies PER_SHIFT grace with EXCESS_ONLY vs FULL_MINUTES and keeps raw lateMinutes intact', async () => {
    const prismaExcess = makeRangeMock({
      policies: [
        {
          ...BASE_POLICY_FT,
          graceMode: 'PER_SHIFT',
          graceExcessRule: 'EXCESS_ONLY',
          lateGraceMinutesPerShift: 5,
          latePenaltyAmount: new Prisma.Decimal(2000),
        },
        BASE_POLICY_PT,
      ],
      dailySchedules: [
        {
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-02'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
        {
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-03'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        {
          id: 'att-1',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-02'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-02', '08:04'), // 4m <= 5m grace -> 0 effective
              checkOutAt: vnTime('2026-12-02', '13:00'),
              sequence: 1,
            },
          ],
        },
        {
          id: 'att-2',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-03'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-03', '08:08'), // 8m > 5m -> 3m EXCESS_ONLY, 8m FULL_MINUTES
              checkOutAt: vnTime('2026-12-03', '13:00'),
              sequence: 1,
            },
          ],
        },
      ],
    });

    const calcExcess = new DailyAttendanceCalculator(
      prismaExcess as unknown as PrismaService,
    );
    const excessDays = (
      await calcExcess.calculateRange({
        employeeIds: ['emp-ft'],
        startDate: '2026-12-02',
        endDate: '2026-12-03',
      })
    ).get('emp-ft')!;

    expect(excessDays[0].lateMinutes).toBe(4);
    expect(excessDays[0].effectiveLateMinutes).toBe(0);
    expect(excessDays[0].latePenalty).toBe(0);

    expect(excessDays[1].lateMinutes).toBe(8);
    expect(excessDays[1].effectiveLateMinutes).toBe(3);
    expect(excessDays[1].latePenalty).toBe(6000);

    // Now test FULL_MINUTES
    const prismaFull = makeRangeMock({
      policies: [
        {
          ...BASE_POLICY_FT,
          graceMode: 'PER_SHIFT',
          graceExcessRule: 'FULL_MINUTES',
          lateGraceMinutesPerShift: 5,
          latePenaltyAmount: new Prisma.Decimal(2000),
        },
        BASE_POLICY_PT,
      ],
      dailySchedules: [
        {
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-03'),
          scheduleName: SHIFT_8_13.name,
          workSchedule: SHIFT_8_13,
          segments: [{ startTime: '08:00', endTime: '13:00' }],
        },
      ],
      attendances: [
        {
          id: 'att-2',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-03'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-03', '08:08'),
              checkOutAt: vnTime('2026-12-03', '13:00'),
              sequence: 1,
            },
          ],
        },
      ],
    });

    const calcFull = new DailyAttendanceCalculator(
      prismaFull as unknown as PrismaService,
    );
    const fullDay = (
      await calcFull.calculateRange({
        employeeIds: ['emp-ft'],
        startDate: '2026-12-03',
        endDate: '2026-12-03',
      })
    ).get('emp-ft')![0];

    expect(fullDay.lateMinutes).toBe(8);
    expect(fullDay.effectiveLateMinutes).toBe(8);
    expect(fullDay.latePenalty).toBe(16000);
  });

  it('applies MONTHLY_POOL combining late + early leave, skips latePenaltyWaived days, and fetches from day 01 when starting mid-month', async () => {
    const prisma = makeRangeMock({
      policies: [
        {
          ...BASE_POLICY_FT,
          graceMode: 'MONTHLY_POOL',
          monthlyGracePoolMinutes: 20,
          monthlyGraceIncludesEarlyLeave: true,
          latePenaltyAmount: new Prisma.Decimal(2000),
          earlyLeavePenaltyAmount: new Prisma.Decimal(1000),
        },
        BASE_POLICY_PT,
      ],
      dailySchedules: ['2026-12-02', '2026-12-05', '2026-12-16'].map((d) => ({
        employeeId: 'emp-ft',
        workDate: utcDate(d),
        scheduleName: SHIFT_8_13.name,
        workSchedule: SHIFT_8_13,
        segments: [{ startTime: '08:00', endTime: '13:00' }],
      })),
      attendances: [
        // Day 02: 10m late + 5m early -> consumes 15m from 20m pool (remaining = 5m)
        {
          id: 'att-02',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-02'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-02', '08:10'),
              checkOutAt: vnTime('2026-12-02', '12:55'),
              sequence: 1,
            },
          ],
        },
        // Day 05: 15m late, WAIVED -> MUST NOT consume remaining 5m pool!
        {
          id: 'att-05',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-05'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: true,
          sessions: [
            {
              checkInAt: vnTime('2026-12-05', '08:15'),
              checkOutAt: vnTime('2026-12-05', '13:00'),
              sequence: 1,
            },
          ],
        },
        // Day 16: 12m late -> uses remaining 5m pool, effectiveLate = 7m, penalty = 14,000
        {
          id: 'att-16',
          employeeId: 'emp-ft',
          workDate: utcDate('2026-12-16'),
          approvalStatus: 'APPROVED',
          approvalUpdate: null,
          latePenaltyWaived: false,
          sessions: [
            {
              checkInAt: vnTime('2026-12-16', '08:12'),
              checkOutAt: vnTime('2026-12-16', '13:00'),
              sequence: 1,
            },
          ],
        },
      ],
    });

    const calc = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
    // Start mid-month (2026-12-15..2026-12-16) to verify prefix loading from 2026-12-01!
    const days = (
      await calc.calculateRange({
        employeeIds: ['emp-ft'],
        startDate: '2026-12-15',
        endDate: '2026-12-16',
      })
    ).get('emp-ft')!;

    expect(days).toHaveLength(2);
    // Attendance query must have started at 2026-12-01
    expect(prisma.attendance.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workDate: { gte: utcDate('2026-12-01'), lte: utcDate('2026-12-16') },
        }),
      }),
    );

    const day16 = days[1];
    expect(day16.date).toBe('2026-12-16');
    expect(day16.lateMinutes).toBe(12);
    expect(day16.effectiveLateMinutes).toBe(7);
    expect(day16.latePenalty).toBe(14000);
    expect(day16.gracePoolSummary).toEqual({
      mode: 'MONTHLY_POOL',
      poolMinutes: 20,
      usedMinutes: 20,
      remainingMinutes: 0,
      includesEarlyLeave: true,
    });
  });

  it('rounds daily regularWorkedMinutes once for split shifts across NEAREST, UP, DOWN steps (0, 5, 15, 30)', async () => {
    const runWithRounding = async (
      step: number,
      mode: 'NEAREST' | 'UP' | 'DOWN',
    ) => {
      const prisma = makeRangeMock({
        policies: [
          {
            ...BASE_POLICY_FT,
            workRoundingStepMinutes: step,
            workRoundingMode: mode,
          },
          BASE_POLICY_PT,
        ],
        dailySchedules: [
          {
            employeeId: 'emp-ft',
            workDate: utcDate('2026-12-02'),
            scheduleName: SPLIT_SHIFT.name,
            workSchedule: SPLIT_SHIFT,
            segments: [
              { startTime: '08:00', endTime: '12:00' },
              { startTime: '14:00', endTime: '18:00' },
            ],
          },
        ],
        attendances: [
          {
            id: 'att-split',
            employeeId: 'emp-ft',
            workDate: utcDate('2026-12-02'),
            approvalStatus: 'APPROVED',
            approvalUpdate: null,
            latePenaltyWaived: false,
            sessions: [
              // 233m + 234m = 467m total regular worked minutes
              {
                checkInAt: vnTime('2026-12-02', '08:07'),
                checkOutAt: vnTime('2026-12-02', '12:00'),
                sequence: 1,
              },
              {
                checkInAt: vnTime('2026-12-02', '14:06'),
                checkOutAt: vnTime('2026-12-02', '18:00'),
                sequence: 2,
              },
            ],
          },
        ],
      });
      const calc = new DailyAttendanceCalculator(prisma as unknown as PrismaService);
      return (
        await calc.calculateRange({
          employeeIds: ['emp-ft'],
          startDate: '2026-12-02',
          endDate: '2026-12-02',
        })
      ).get('emp-ft')![0];
    };

    expect((await runWithRounding(0, 'NEAREST')).roundedRegularMinutes).toBe(467);
    expect((await runWithRounding(5, 'NEAREST')).roundedRegularMinutes).toBe(465);
    expect((await runWithRounding(15, 'DOWN')).roundedRegularMinutes).toBe(465);
    expect((await runWithRounding(15, 'UP')).roundedRegularMinutes).toBe(480);
    expect((await runWithRounding(30, 'NEAREST')).roundedRegularMinutes).toBe(480);
    expect((await runWithRounding(30, 'DOWN')).roundedRegularMinutes).toBe(450);
  });
});

describe('Settings Phase 2 Stage 1 — PayslipCalculationEngine (Holidays, Bonus Breakdown & WeekendDays)', () => {
  const engine = new PayslipCalculationEngine(
    {} as unknown as PrismaService,
    {} as unknown as DailyAttendanceCalculator,
    {} as unknown as PayrollSettingsService,
    {} as unknown as RewardPenaltyService,
  );

  function buildDay(
    dateIso: string,
    overrides?: Partial<DailyAttendanceDayResult>,
  ): DailyAttendanceDayResult {
    const workDate = utcDate(dateIso);
    const dayOfWeek = workDate.getUTCDay();
    const regularWorkedMinutes = overrides?.regularWorkedMinutes ?? 0;
    const overtimeApprovedMinutes = overrides?.overtimeApprovedMinutes ?? 0;
    const workedMinutes =
      overrides?.workedMinutes ?? regularWorkedMinutes + overtimeApprovedMinutes;
    return {
      employeeId: 'emp-1',
      workDate,
      date: dateIso,
      dayOfWeek,
      isWeekend: dayOfWeek === 0 || dayOfWeek === 6,
      isScheduledDay: true,
      scheduleSource: 'ROSTER',
      schedule: SHIFT_8_13,
      scheduledMinutes: 300,
      regularWorkedMinutes,
      roundedRegularMinutes: overrides?.roundedRegularMinutes ?? regularWorkedMinutes,
      overtimeMinutes: 0,
      overtimeApprovedMinutes,
      workedMinutes,
      roundedWorkMinutes: workedMinutes,
      timesheetWorkUnits: workedMinutes / 300,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      effectiveLateMinutes: 0,
      effectiveEarlyLeaveMinutes: 0,
      latePenalty: 0,
      earlyLeavePenalty: 0,
      latePenaltyWaived: false,
      missingPunch: false,
      missingPunchPenalty: 0,
      hasApprovedLeave: false,
      leaveRequestId: null,
      leaveTypeName: null,
      attendanceId: workedMinutes > 0 ? `att-${dateIso}` : null,
      approvedAttendanceId: workedMinutes > 0 ? `att-${dateIso}` : null,
      attendanceApprovalStatus: workedMinutes > 0 ? 'APPROVED' : null,
      hasPendingAttendance: false,
      pendingAttendanceId: null,
      ...overrides,
    };
  }

  it('computes distinct holidayBonus line (Option A additive %) without double-counting holiday OT hours', () => {
    // Sep 2, 2026 is Wednesday (weekday), configured as holiday with bonusPercent = 200%
    // Employee works 5h regular (40,000 * 5 = 200,000 base) + 2h approved OT (40,000 * 2 * 3.0 = 240,000 OT)
    // Regular base in salaryByWorkUnits = 200,000; OT in salaryByWorkUnits = 240,000 => salaryByWorkUnits = 440,000
    // holidayBonus = 200,000 * 200% = 400,000 (ONLY on regular shift base, NEVER stacked on the 2h OT!)
    const result = engine.calculate({
      payrollMonth: '2026-09',
      employee: makeEmployee(),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [makeComp({ hourlyRate: 40000, hoursPerWorkUnit: 5 })],
      dailyAttendances: [
        buildDay('2026-09-02', {
          regularWorkedMinutes: 300, // 5h
          overtimeApprovedMinutes: 120, // 2h OT
        }),
      ],
      holidays: [
        {
          date: '2026-09-02',
          name: 'Ngày Quốc khánh',
          bonusPercent: 200,
          isPaidForFullTime: true,
          isPaidForPartTime: false,
        },
      ],
    });

    expect(result.salaryByWorkUnits).toBe(440000);
    expect(result.holidayBonus).toBe(400000);
    expect(result.totalBonus).toBe(400000);
    expect(result.grossPay).toBe(840000);
    expect(result.netPay).toBe(840000);
    // Separate 'Thưởng ngày lễ' line present in bonusBreakdown
    expect(result.bonusBreakdown).toContainEqual({
      code: 'HOLIDAY_BONUS',
      label: 'Thưởng ngày lễ',
      amount: 400000,
    });
    const sep2 = result.dailyBreakdown.find((d) => d.date === '2026-09-02')!;
    expect(sep2.isHoliday).toBe(true);
    expect(sep2.otMultiplier).toBe(3);
    expect(sep2.holidayBonus).toBe(400000);
    expect(result.policySnapshot?.holidays).toHaveLength(1);
  });

  it('omits HOLIDAY_BONUS from bonusBreakdown when holidayBonus === 0', () => {
    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee(),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [makeComp()],
      dailyAttendances: [buildDay('2026-12-02', { regularWorkedMinutes: 300 })],
      holidays: [],
    });

    expect(result.holidayBonus).toBe(0);
    expect(
      result.bonusBreakdown?.some((item) => item.code === 'HOLIDAY_BONUS'),
    ).toBe(false);
  });

  it('grants FULL_TIME employee 1 paid standard work unit when off on isPaidForFullTime holiday, preserves attendance & weekend bonus, and keeps holidayBonus = 0', () => {
    // 2026-04-26 is Sunday (weekend)! Scheduled day, FT does not work, isPaidForFullTime = true.
    // All other 29 days of April 2026: employee works 5h.
    const days: DailyAttendanceDayResult[] = [];
    for (let d = 1; d <= 30; d++) {
      const iso = `2026-04-${String(d).padStart(2, '0')}`;
      days.push(
        buildDay(iso, {
          regularWorkedMinutes: d === 26 ? 0 : 300,
        }),
      );
    }

    const result = engine.calculate({
      payrollMonth: '2026-04',
      employee: makeEmployee(),
      settings: {
        ...DEFAULT_SETTINGS,
        roundingUnit: 1,
        fullTimeAttendanceBonus: 500000,
        fullTimeAllowedOffDays: 0,
        noWeekendOffCondition: true,
      },
      compensations: [makeComp({ hourlyRate: 40000, hoursPerWorkUnit: 5 })],
      dailyAttendances: days,
      holidays: [
        {
          date: '2026-04-26',
          name: 'Giỗ Tổ Hùng Vương',
          bonusPercent: 200,
          isPaidForFullTime: true,
          isPaidForPartTime: false,
        },
      ],
    });

    // 29 worked days + 1 paid holiday off day = 30 work units * 200,000 = 6,000,000
    expect(result.actualWorkUnits).toBeCloseTo(30, 4);
    expect(result.salaryByWorkUnits).toBe(6000000);
    expect(result.holidayBonus).toBe(0);
    expect(result.attendanceBonusDetail.achieved).toBe(true);
    expect(result.attendanceBonusDetail.missedScheduledWeekendDates).toEqual([]);
    expect(result.attendanceBonus).toBe(500000);
    const apr26 = result.dailyBreakdown.find((d) => d.date === '2026-04-26')!;
    expect(apr26.isPaidHoliday).toBe(true);
    expect(apr26.workUnits).toBeCloseTo(1, 4);
    expect(apr26.countsAsFullTimeAttendanceDay).toBe(true);
    expect(apr26.missedScheduledWeekend).toBe(false);
  });

  it('respects custom weekendDays ([0] Sunday-only vs [0, 6] Sat+Sun) for OT multiplier and weekend attendance check', () => {
    // 2026-12-05 is Saturday (dayOfWeek = 6).
    // With weekendDays = [0] (Sunday only), Saturday OT uses weekdayOtMultiplier (1.5x) instead of weekendOtMultiplier (2.0x).
    const satWorked = buildDay('2026-12-05', {
      regularWorkedMinutes: 300,
      overtimeApprovedMinutes: 60, // 1h OT
    });

    const sundayOnlyRes = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee(),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [makeComp({ hourlyRate: 40000, hoursPerWorkUnit: 5 })],
      dailyAttendances: [satWorked],
      weekendDays: [0],
    });

    const satSunRes = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee(),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [makeComp({ hourlyRate: 40000, hoursPerWorkUnit: 5 })],
      dailyAttendances: [satWorked],
      weekendDays: [0, 6],
    });

    const dec5SunOnly = sundayOnlyRes.dailyBreakdown.find((d) => d.date === '2026-12-05')!;
    const dec5SatSun = satSunRes.dailyBreakdown.find((d) => d.date === '2026-12-05')!;

    expect(dec5SunOnly.isWeekend).toBe(false);
    expect(dec5SunOnly.otMultiplier).toBe(1.5);
    expect(sundayOnlyRes.salaryByWorkUnits).toBe(260000); // 200k + 40k * 1.5

    expect(dec5SatSun.isWeekend).toBe(true);
    expect(dec5SatSun.otMultiplier).toBe(2);
    expect(satSunRes.salaryByWorkUnits).toBe(280000); // 200k + 40k * 2.0
    expect(sundayOnlyRes.policySnapshot?.weekendDays).toEqual([0]);
  });
});
