import { vi } from 'vitest';
import { Prisma } from '@nexus/database';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import { PayrollSettingsService } from '../settings/payroll-settings.service';
import { DailyAttendanceCalculator } from './daily-attendance.calculator';
import { PayslipCalculationEngine } from './payslip-calculation.engine';
import { computePreviousPeriodCarryover } from './payslip-carryover.util';
import {
  DailyAttendanceDayResult,
  PayslipEngineCompensationInput,
  PayslipEngineEmployeeInput,
  PayslipEngineSettingsInput,
} from './payslip-engine.types';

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

function makeEmployee(overrides?: Partial<PayslipEngineEmployeeInput>): PayslipEngineEmployeeInput {
  return {
    id: 'emp-1',
    employeeNo: 'NV001',
    fullName: 'Nguyễn Minh An',
    employmentType: 'FULL_TIME',
    workStatus: 'PERMANENT',
    joinDate: '2025-01-01',
    probationDays: 20,
    officialDate: '2025-01-21',
    primaryBranchId: 'branch-1',
    primaryBranchName: 'Chi nhánh Hoàn Kiếm',
    ...overrides,
  };
}

function makeComp(
  overrides?: Partial<PayslipEngineCompensationInput>,
): PayslipEngineCompensationInput {
  return {
    id: 'comp-1',
    effectiveFrom: '2026-01-01',
    hourlyRate: 23000,
    hoursPerWorkUnit: 5,
    seniorityAllowance: 100000,
    responsibilityAllowance: 0,
    salesBonusRate: 0,
    spaBonusRate: 0,
    socialInsuranceApplies: false,
    socialInsuranceSalary: 0,
    ...overrides,
  };
}

function buildMonthDays(
  payrollMonth: string,
  builder: (
    dayNumber: number,
    dateIso: string,
    dayOfWeek: number,
  ) => Partial<DailyAttendanceDayResult>,
): DailyAttendanceDayResult[] {
  const [year, month] = payrollMonth.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const result: DailyAttendanceDayResult[] = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const dateIso = `${year}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const workDate = new Date(`${dateIso}T00:00:00.000Z`);
    const dayOfWeek = workDate.getUTCDay();
    const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
    const partial = builder(d, dateIso, dayOfWeek);
    const regularWorkedMinutes = partial.regularWorkedMinutes ?? 0;
    const overtimeApprovedMinutes = partial.overtimeApprovedMinutes ?? 0;
    const workedMinutes = partial.workedMinutes ?? regularWorkedMinutes + overtimeApprovedMinutes;
    result.push({
      employeeId: 'emp-1',
      workDate,
      date: dateIso,
      dayOfWeek,
      isWeekend,
      isScheduledDay: true,
      scheduleSource: 'ROSTER',
      schedule: {
        id: 'sched-1',
        name: 'Ca 5h',
        startTime: '08:00',
        endTime: '13:00',
        secondStartTime: null,
        secondEndTime: null,
      },
      scheduledMinutes: 300,
      regularWorkedMinutes,
      overtimeMinutes: 0,
      overtimeApprovedMinutes,
      workedMinutes,
      roundedWorkMinutes: workedMinutes,
      timesheetWorkUnits: workedMinutes / 60,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      latePenalty: 0,
      latePenaltyWaived: false,
      missingPunch: false,
      missingPunchPenalty: 0,
      hasApprovedLeave: false,
      leaveRequestId: null,
      leaveTypeName: null,
      attendanceId: workedMinutes > 0 ? `att-${d}` : null,
      approvedAttendanceId: workedMinutes > 0 ? `att-${d}` : null,
      attendanceApprovalStatus: workedMinutes > 0 ? 'APPROVED' : null,
      hasPendingAttendance: false,
      pendingAttendanceId: null,
      ...partial,
    });
  }
  return result;
}

describe('PayslipCalculationEngine', () => {
  const createEngine = () =>
    new PayslipCalculationEngine(
      {} as unknown as PrismaService,
      {} as unknown as DailyAttendanceCalculator,
      {} as unknown as PayrollSettingsService,
      {} as unknown as RewardPenaltyService,
    );

  it('Section 10 Sample Payslip: matches every column mathematically (23.000/h, 160.5h, 31 standard units, 100.000 seniority, bonuses, penalties, BHXH, rounding, negative netPay)', () => {
    const engine = createEngine();

    // 31 days in 2026-12:
    // 30 days x 5h (300 min) + 1 day x 10.5h (630 min) = 160.5h = 32.1 work units
    const days = buildMonthDays('2026-12', (d) => ({
      regularWorkedMinutes: d === 31 ? 630 : 300,
      scheduledMinutes: d === 31 ? 630 : 300,
      lateMinutes: d === 5 ? 10 : 0,
      latePenalty: d === 5 ? 50000 : 0,
      missingPunch: d === 10,
      missingPunchPenalty: d === 10 ? 50000 : 0,
    }));

    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV010' }),
      settings: {
        ...DEFAULT_SETTINGS,
        fullTimeAttendanceBonus: 500000,
      },
      compensations: [
        makeComp({
          hourlyRate: 23000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 100000,
          responsibilityAllowance: 0,
          salesBonusRate: 2,
          spaBonusRate: 5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5000000,
        }),
      ],
      dailyAttendances: days,
      rewardPenalty: {
        pointBonus: 200000,
        otherBonus: 100000,
        workPenalty: 300000,
        damageShipCompensation: 450000,
        otherDeduction: 150000,
        totalBonus: 300000,
        totalPenalty: 900000,
        netAdjustment: -600000,
        lineCount: 5,
      },
      manualInputs: [
        {
          fieldKey: 'salesRevenue',
          numericValue: 10000000,
          source: 'MANUAL',
          reason: 'DS tháng 12',
        },
        { fieldKey: 'spaRevenue', numericValue: 4000000, source: 'MANUAL', reason: 'SPA tháng 12' },
        { fieldKey: 'hotelBonus', numericValue: 100000, source: 'MANUAL', reason: 'Hotel' },
        {
          fieldKey: 'advanceDeduction',
          numericValue: 4000000,
          source: 'MANUAL',
          reason: 'Ứng lương',
        },
      ],
      autoPreviousDebt: -222000,
    });

    // Exact arithmetic verification column-by-column:
    expect(result.idLabel).toBe('2612.NV010');
    expect(result.hoursPerWorkUnit).toBe(5);
    expect(result.standardWorkUnits).toBe(31);
    expect(result.totalHours).toBe(160.5);
    expect(result.actualWorkUnits).toBe(32.1);

    // (1) = 23,000 * 5 * 31 = 3,565,000
    expect(result.baseSalary).toBe(3565000);
    // (2) = 100,000; (3) = 0
    expect(result.seniorityAllowance).toBe(100000);
    expect(result.responsibilityAllowance).toBe(0);
    // (1)+(2)+(3) = 3,665,000
    expect(result.totalBaseSalary).toBe(3665000);
    // Tổng Lương/Công = Math.round(3,665,000 * 32.1 / 31) = Math.round(3,795,048.387...) = 3,795,048
    expect(result.salaryByWorkUnits).toBe(3795048);

    // Chuyên cần: 31/29 ngày, không nghỉ T7/CN -> đạt 500,000
    expect(result.attendanceBonusDetail.achieved).toBe(true);
    expect(result.attendanceBonus).toBe(500000);

    // Thưởng: 500k (CC) + 200k (điểm) + 200k (DS 2% * 10M) + 200k (SPA 5% * 4M) + 100k (Hotel) + 100k (khác) = 1,300,000
    expect(result.pointBonus).toBe(200000);
    expect(result.salesBonus).toBe(200000);
    expect(result.spaBonus).toBe(200000);
    expect(result.hotelBonus).toBe(100000);
    expect(result.otherBonus).toBe(100000);
    expect(result.totalBonus).toBe(1300000);

    // Tổng Lương+Thưởng = roundNearest(3,795,048 + 1,300,000 = 5,095,048, 1000) = 5,095,000
    expect(result.grossPay).toBe(5095000);

    // BHXH = Math.round(5,000,000 * 10.5 / 100) = 525,000
    expect(result.socialInsuranceDeduction).toBe(525000);
    expect(result.lateMinutes).toBe(10);
    expect(result.latePenalty).toBe(50000);
    expect(result.missingPunchCount).toBe(1);
    expect(result.missingPunchPenalty).toBe(50000);
    expect(result.workPenalty).toBe(300000);
    expect(result.workCompensationPenalty).toBe(450000);
    expect(result.otherDeduction).toBe(150000);
    expect(result.advanceDeduction).toBe(4000000);
    expect(result.previousDebt).toBe(-222000);
    expect(result.previousBalance).toBe(-222000);

    // Tổng khấu trừ = 50k + 50k + 300k + 450k + 525k + 150k + 4,000k + 222k = 5,747,000
    expect(result.totalDeductions).toBe(5747000);
    // Thực nhận âm: 5,095,000 - 5,747,000 = -652,000 (< 0 allowed!)
    expect(result.netPay).toBe(-652000);
    const negWarn = result.warnings.find((w) => w.code === 'NEGATIVE_NET_PAY');
    expect(negWarn).toBeDefined();
    expect(negWarn?.message).toContain('-652.000đ');
  });

  it('Section 10 Rounding Proof: exact 9,630 min -> 3,795,048đ vs odd 9,631 min (160h31m, displays 160.5h/32.1 units) -> 3,795,442đ; both yield identical 5,095,000đ gross & -652,000đ net', () => {
    const engine = createEngine();

    const makeSection10Input = (day31RegularMinutes: number) => ({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV010' }),
      settings: {
        ...DEFAULT_SETTINGS,
        fullTimeAttendanceBonus: 500000,
      },
      compensations: [
        makeComp({
          hourlyRate: 23000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 100000,
          responsibilityAllowance: 0,
          salesBonusRate: 2,
          spaBonusRate: 5,
          socialInsuranceApplies: true,
          socialInsuranceSalary: 5000000,
        }),
      ],
      dailyAttendances: buildMonthDays('2026-12', (d) => ({
        regularWorkedMinutes: d === 31 ? day31RegularMinutes : 300,
        scheduledMinutes: d === 31 ? day31RegularMinutes : 300,
        lateMinutes: d === 5 ? 10 : 0,
        latePenalty: d === 5 ? 50000 : 0,
        missingPunch: d === 10,
        missingPunchPenalty: d === 10 ? 50000 : 0,
      })),
      rewardPenalty: {
        pointBonus: 200000,
        otherBonus: 100000,
        workPenalty: 300000,
        damageShipCompensation: 450000,
        otherDeduction: 150000,
        totalBonus: 300000,
        totalPenalty: 900000,
        netAdjustment: -600000,
        lineCount: 5,
      },
      manualInputs: [
        {
          fieldKey: 'salesRevenue',
          numericValue: 10000000,
          source: 'MANUAL' as const,
          reason: 'DS tháng 12',
        },
        {
          fieldKey: 'spaRevenue',
          numericValue: 4000000,
          source: 'MANUAL' as const,
          reason: 'SPA tháng 12',
        },
        {
          fieldKey: 'hotelBonus',
          numericValue: 100000,
          source: 'MANUAL' as const,
          reason: 'Hotel',
        },
        {
          fieldKey: 'advanceDeduction',
          numericValue: 4000000,
          source: 'MANUAL' as const,
          reason: 'Ứng lương',
        },
      ],
      autoPreviousDebt: -222000,
    });

    // Case A: 30*300 + 630 = 9,630 exact minutes (160h30m = 160.50h = 32.1000 units)
    const exact9630 = engine.calculate(makeSection10Input(630));
    expect(exact9630.totalHours).toBe(160.5);
    expect(exact9630.actualWorkUnits).toBe(32.1);
    expect(exact9630.salaryByWorkUnits).toBe(3795048);
    expect(exact9630.grossPay).toBe(5095000);
    expect(exact9630.netPay).toBe(-652000);

    // Case B: 30*300 + 631 = 9,631 minutes (160h31m -> displays as 160.5h / 32.1 units at 1 decimal,
    // exact ratio 3,665,000 * (9631 / 300) / 31 = 3,795,442.473... -> 3,795,442đ!)
    const odd9631 = engine.calculate(makeSection10Input(631));
    expect(Number(odd9631.totalHours.toFixed(1))).toBe(160.5);
    expect(Number(odd9631.actualWorkUnits.toFixed(1))).toBe(32.1);
    expect(odd9631.totalHours).toBe(160.52);
    expect(odd9631.actualWorkUnits).toBe(32.1033);
    expect(odd9631.salaryByWorkUnits).toBe(3795442);
    expect(odd9631.salaryByWorkUnits - exact9630.salaryByWorkUnits).toBe(394);
    expect(odd9631.grossPay).toBe(5095000);
    expect(odd9631.netPay).toBe(-652000);
  });

  it('splits probation (80%) and official (100%) mid-month via officialDate for both probationAppliesToAllowances true & false', () => {
    const engine = createEngine();
    // 2026-11 has 30 days. officialDate = 2026-11-11 -> days 01..10 (10 days) probation, 11..30 (20 days) official.
    const days = buildMonthDays('2026-11', () => ({
      regularWorkedMinutes: 300, // 5h = 1 work unit/day
      scheduledMinutes: 300,
    }));

    const comp = makeComp({
      hourlyRate: 30000,
      hoursPerWorkUnit: 5,
      seniorityAllowance: 300000,
      responsibilityAllowance: 300000,
    });
    // baseSalary = 30,000 * 5 * 30 = 4,500,000; allowances = 600,000; totalBase = 5,100,000

    const resWithAllowances = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ officialDate: '2026-11-11' }),
      settings: { ...DEFAULT_SETTINGS, probationRate: 80, probationAppliesToAllowances: true },
      compensations: [comp],
      dailyAttendances: days,
    });

    // Probation 10 days: (5,100,000 * 0.8 / 30) * 10 = 1,360,000
    // Official 20 days: (5,100,000 / 30) * 20 = 3,400,000
    expect(resWithAllowances.probationDays).toBe(10);
    expect(resWithAllowances.probationWorkUnits).toBe(10);
    expect(resWithAllowances.probationPay).toBe(1360000);
    expect(resWithAllowances.officialDays).toBe(20);
    expect(resWithAllowances.officialWorkUnits).toBe(20);
    expect(resWithAllowances.officialPay).toBe(3400000);
    expect(resWithAllowances.salaryByWorkUnits).toBe(4760000);
    expect(resWithAllowances.segments).toHaveLength(2);
    expect(resWithAllowances.segments[0].isProbation).toBe(true);
    expect(resWithAllowances.segments[1].isProbation).toBe(false);

    const resBaseOnly = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ officialDate: '2026-11-11' }),
      settings: { ...DEFAULT_SETTINGS, probationRate: 80, probationAppliesToAllowances: false },
      compensations: [comp],
      dailyAttendances: days,
    });

    // Probation 10 days (80% only on base 4,500,000, 100% on 600,000 allowances):
    // effectiveMonthlyBase = 4,500,000 * 0.8 + 600,000 = 4,200,000 -> (4,200,000 / 30) * 10 = 1,400,000
    expect(resBaseOnly.probationPay).toBe(1400000);
    expect(resBaseOnly.officialPay).toBe(3400000);
    expect(resBaseOnly.salaryByWorkUnits).toBe(4800000);

    // Fallback joinDate + probationDays when officialDate == null && workStatus === 'PROBATION'
    const resFallback = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({
        workStatus: 'PROBATION',
        joinDate: '2026-11-01',
        probationDays: 10,
        officialDate: null,
      }),
      settings: { ...DEFAULT_SETTINGS, probationRate: 80, probationAppliesToAllowances: true },
      compensations: [comp],
      dailyAttendances: days,
    });
    expect(resFallback.probationDays).toBe(10);
    expect(resFallback.officialDays).toBe(20);
    expect(resFallback.probationPay).toBe(1360000);
  });

  it('handles mid-month compensation change across 2 EmployeeCompensation slices accurately', () => {
    const engine = createEngine();
    // 2026-11 (30 days): days 01..15 at 24,000/h (base 3,600,000), days 16..30 at 30,000/h + 300,000 seniority (totalBase 4,800,000)
    const days = buildMonthDays('2026-11', () => ({
      regularWorkedMinutes: 300,
      scheduledMinutes: 300,
    }));

    const result = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee(),
      settings: DEFAULT_SETTINGS,
      compensations: [
        makeComp({
          id: 'comp-old',
          effectiveFrom: '2026-01-01',
          hourlyRate: 24000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
        }),
        makeComp({
          id: 'comp-new',
          effectiveFrom: '2026-11-16',
          hourlyRate: 30000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 300000,
        }),
      ],
      dailyAttendances: days,
    });

    // Segment 1 (15 days): (3,600,000 / 30) * 15 = 1,800,000
    // Segment 2 (15 days): (4,800,000 / 30) * 15 = 2,400,000
    expect(result.segments).toHaveLength(2);
    expect(result.segments[0].amount).toBe(1800000);
    expect(result.segments[1].amount).toBe(2400000);
    expect(result.salaryByWorkUnits).toBe(4200000);
    // Latest columns display latest slice in month
    expect(result.hourlyRate).toBe(30000);
    expect(result.baseSalary).toBe(4500000);
    expect(result.seniorityAllowance).toBe(300000);
    expect(result.compensationSnapshot.latest?.id).toBe('comp-new');
    expect(result.compensationSnapshot.effectiveSlices.map((s) => s.id)).toEqual([
      'comp-old',
      'comp-new',
    ]);
  });

  it('applies weekdayOtMultiplier and weekendOtMultiplier from payroll_settings', () => {
    const engine = createEngine();
    // 2026-12-04 = Friday (weekday, 1.5x), 2026-12-05 = Saturday (weekend, 2.0x)
    const days = buildMonthDays('2026-12', (d) => {
      if (d === 4) {
        return { regularWorkedMinutes: 300, overtimeApprovedMinutes: 120 }; // 5h + 2h * 1.5 = 8h
      }
      if (d === 5) {
        return { regularWorkedMinutes: 300, overtimeApprovedMinutes: 60 }; // 5h + 1h * 2.0 = 7h
      }
      return { regularWorkedMinutes: 0, overtimeApprovedMinutes: 0 };
    });

    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee(),
      settings: { ...DEFAULT_SETTINGS, weekdayOtMultiplier: 1.5, weekendOtMultiplier: 2.0 },
      compensations: [makeComp({ hourlyRate: 20000, seniorityAllowance: 0 })],
      dailyAttendances: days,
    });

    expect(result.regularHours).toBe(10);
    expect(result.overtimeHours).toBe(3);
    expect(result.overtimeWeightedHours).toBe(5); // 2*1.5 + 1*2.0 = 5
    expect(result.totalHours).toBe(15);
    expect(result.actualWorkUnits).toBe(3); // 15 / 5
    expect(result.salaryByWorkUnits).toBe(300000); // 20,000 * 15
  });

  it('attendance bonus Full-time: half-shift threshold (>=0.5 vs <0.5), deleted Sat/Sun on WorkRosterMonth passes, approved leave on scheduled weekend toggles on flag', () => {
    const engine = createEngine();

    // 2026-11 has 30 days; allowedOffDays = 2 -> target = 28 days.
    // Test 1: 27 full days + 1 half-shift day (150/300 = 0.5) + 2 deleted Sat/Sun shifts (2026-11-07 Sat, 2026-11-08 Sun)
    const daysHalfPass = buildMonthDays('2026-11', (d) => {
      if (d === 7 || d === 8) {
        // Manager deleted Sat & Sun from WorkRosterMonth -> NOT scheduled!
        return { isScheduledDay: false, scheduledMinutes: 0, regularWorkedMinutes: 0 };
      }
      if (d === 10) {
        return { scheduledMinutes: 300, regularWorkedMinutes: 150 }; // exact 0.5 -> counts!
      }
      return { scheduledMinutes: 300, regularWorkedMinutes: 300 };
    });

    const passRes = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'FULL_TIME' }),
      settings: DEFAULT_SETTINGS,
      compensations: [makeComp()],
      dailyAttendances: daysHalfPass,
    });
    expect(passRes.attendanceBonusDetail.achieved).toBe(true);
    expect(passRes.attendanceBonusDetail.actualValue).toBe(28);
    expect(passRes.attendanceBonusDetail.weekendRulePassed).toBe(true);
    expect(passRes.attendanceBonus).toBe(500000);

    // Test 2: day 10 has 149/300 (< 0.5) -> only 27 attended days (< 28) -> FAILS
    const daysHalfFail = buildMonthDays('2026-11', (d) => {
      if (d === 7 || d === 8) {
        return { isScheduledDay: false, scheduledMinutes: 0, regularWorkedMinutes: 0 };
      }
      if (d === 10) {
        return { scheduledMinutes: 300, regularWorkedMinutes: 149 };
      }
      return { scheduledMinutes: 300, regularWorkedMinutes: 300 };
    });

    const failHalfRes = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'FULL_TIME' }),
      settings: DEFAULT_SETTINGS,
      compensations: [makeComp()],
      dailyAttendances: daysHalfFail,
    });
    expect(failHalfRes.attendanceBonusDetail.achieved).toBe(false);
    expect(failHalfRes.attendanceBonusDetail.actualValue).toBe(27);
    expect(failHalfRes.attendanceBonus).toBe(0);

    // Test 3: Scheduled Saturday 2026-11-07 missed with APPROVED leave (employee still has 29/28 days)
    const daysWeekendLeave = buildMonthDays('2026-11', (d) => {
      if (d === 7) {
        return {
          isScheduledDay: true,
          scheduledMinutes: 300,
          regularWorkedMinutes: 0,
          hasApprovedLeave: true,
          leaveTypeName: 'Nghỉ phép năm',
        };
      }
      return { scheduledMinutes: 300, regularWorkedMinutes: 300 };
    });

    const loseOnWeekendLeave = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'FULL_TIME' }),
      settings: { ...DEFAULT_SETTINGS, approvedLeaveOnScheduledWeekendLosesBonus: true },
      compensations: [makeComp()],
      dailyAttendances: daysWeekendLeave,
    });
    expect(loseOnWeekendLeave.attendanceBonusDetail.weekendRulePassed).toBe(false);
    expect(loseOnWeekendLeave.attendanceBonusDetail.achieved).toBe(false);
    expect(loseOnWeekendLeave.attendanceBonus).toBe(0);

    const keepOnWeekendLeave = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'FULL_TIME' }),
      settings: { ...DEFAULT_SETTINGS, approvedLeaveOnScheduledWeekendLosesBonus: false },
      compensations: [makeComp()],
      dailyAttendances: daysWeekendLeave,
    });
    expect(keepOnWeekendLeave.attendanceBonusDetail.weekendRulePassed).toBe(true);
    expect(keepOnWeekendLeave.attendanceBonusDetail.achieved).toBe(true);
    expect(keepOnWeekendLeave.attendanceBonus).toBe(500000);
  });

  it('attendance bonus Part-time: checks total worked hours >= monthDays * partTimeStandardHoursPerDay', () => {
    const engine = createEngine();
    // 2026-11 (30 days) * 4h/day = 120h target
    const daysPass = buildMonthDays('2026-11', () => ({
      scheduledMinutes: 240,
      regularWorkedMinutes: 240, // 4h * 30 = 120h
    }));

    const resPass = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'PART_TIME' }),
      settings: DEFAULT_SETTINGS,
      compensations: [makeComp({ hoursPerWorkUnit: 4 })],
      dailyAttendances: daysPass,
    });
    expect(resPass.attendanceBonusDetail.unit).toBe('giờ');
    expect(resPass.attendanceBonusDetail.targetValue).toBe(120);
    expect(resPass.attendanceBonusDetail.actualValue).toBe(120);
    expect(resPass.attendanceBonusDetail.achieved).toBe(true);
    expect(resPass.attendanceBonus).toBe(300000);

    const daysFail = buildMonthDays('2026-11', (d) => ({
      scheduledMinutes: 240,
      regularWorkedMinutes: d === 1 ? 180 : 240, // 119h < 120h
    }));
    const resFail = engine.calculate({
      payrollMonth: '2026-11',
      employee: makeEmployee({ employmentType: 'PART_TIME' }),
      settings: DEFAULT_SETTINGS,
      compensations: [makeComp({ hoursPerWorkUnit: 4 })],
      dailyAttendances: daysFail,
    });
    expect(resFail.attendanceBonusDetail.achieved).toBe(false);
    expect(resFail.attendanceBonus).toBe(0);
  });

  it('preserves MANUAL PayslipInput cells on recalculation and emits MISSING_COMPENSATION & PENDING_ATTENDANCE warnings', () => {
    const engine = createEngine();
    const days = buildMonthDays('2026-12', (d) => {
      if (d === 3) {
        return {
          regularWorkedMinutes: 0,
          hasPendingAttendance: true,
          pendingAttendanceId: 'att-pending-3',
          attendanceApprovalStatus: 'PENDING',
        };
      }
      return { regularWorkedMinutes: 300 };
    });

    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee(),
      settings: DEFAULT_SETTINGS,
      compensations: [], // No compensation profile!
      dailyAttendances: days,
      manualInputs: [
        {
          fieldKey: 'attendanceBonus',
          numericValue: 250000,
          source: 'MANUAL',
          reason: 'Quản lý duyệt ngoại lệ chuyên cần',
        },
        {
          fieldKey: 'previousDebt',
          numericValue: -100000,
          source: 'MANUAL',
          reason: 'Điều chỉnh nợ/dư kỳ trước',
        },
        {
          fieldKey: 'note',
          textValue: 'Chờ bổ sung hồ sơ lương',
          source: 'MANUAL',
          reason: 'Ghi chú HR',
        },
      ],
      autoPreviousDebt: -999000,
    });

    expect(result.salaryByWorkUnits).toBe(0);
    expect(result.attendanceBonus).toBe(250000); // MANUAL preserved!
    expect(result.fieldSources.attendanceBonus).toBe('MANUAL');
    expect(result.manualReasons.attendanceBonus).toBe('Quản lý duyệt ngoại lệ chuyên cần');
    expect(result.previousDebt).toBe(-100000); // MANUAL preserved over autoPreviousDebt -999,000!
    expect(result.previousBalance).toBe(-100000);
    expect(result.note).toBe('Chờ bổ sung hồ sơ lương');
    expect(result.warnings.some((w) => w.code === 'MISSING_COMPENSATION')).toBe(true);
    expect(result.warnings.some((w) => w.code === 'PENDING_ATTENDANCE')).toBe(true);
  });

  it('calculateForEmployeeMonth integrates RewardPenaltyService.getPayrollSummaryByMonth (payrollAdjustment only) and carries over negative netPay from previous month', async () => {
    const prisma = {
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nguyễn Minh An',
          employmentType: 'FULL_TIME',
          workStatus: 'PERMANENT',
          joinDate: new Date('2025-01-01T00:00:00.000Z'),
          probationDays: 20,
          officialDate: new Date('2025-01-21T00:00:00.000Z'),
          primaryBranchId: 'branch-1',
          primaryBranch: { id: 'branch-1', name: 'Chi nhánh Hoàn Kiếm' },
        }),
      },
      employeeCompensation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'comp-1',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            hourlyRate: new Prisma.Decimal(25000),
            hoursPerWorkUnit: new Prisma.Decimal(5),
            seniorityAllowance: new Prisma.Decimal(0),
            responsibilityAllowance: new Prisma.Decimal(0),
            salesBonusRate: new Prisma.Decimal(0),
            spaBonusRate: new Prisma.Decimal(0),
            socialInsuranceApplies: false,
            socialInsuranceSalary: new Prisma.Decimal(0),
          },
        ]),
      },
      payslip: {
        findUnique: vi.fn(
          async ({ where }: { where: { employeeId_payrollMonth?: { payrollMonth: string } } }) => {
            if (where.employeeId_payrollMonth?.payrollMonth === '2026-12') {
              return { id: 'ps-current', inputs: [] };
            }
            if (where.employeeId_payrollMonth?.payrollMonth === '2026-11') {
              return {
                status: 'DEBT',
                netPay: new Prisma.Decimal(-657000),
                paidAmount: new Prisma.Decimal(0),
              };
            }
            return null;
          },
        ),
      },
    };

    const dailyDays = buildMonthDays('2026-12', () => ({ regularWorkedMinutes: 300 }));
    const dailyCalculator = {
      calculateRange: vi.fn().mockResolvedValue(new Map([['emp-1', dailyDays]])),
    };
    const settingsService = {
      get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS),
    };
    const rewardPenaltyService = {
      getPayrollSummaryByMonth: vi.fn().mockResolvedValue({
        payrollMonth: '2026-12',
        items: [
          {
            employeeId: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nguyễn Minh An',
            payrollAdjustment: {
              pointBonus: 150000,
              otherBonus: 50000,
              workPenalty: 100000,
              damageShipCompensation: 200000,
              otherDeduction: 0,
              totalBonus: 200000,
              totalPenalty: 300000,
              netAdjustment: -100000,
              lineCount: 4,
            },
            // Cash & waived must NEVER be counted into payslip!
            cashSettlement: {
              totalBonus: 999000,
              totalPenalty: 888000,
              pendingBonus: 999000,
              pendingPenalty: 888000,
              settledBonus: 0,
              settledPenalty: 0,
              lineCount: 2,
            },
            waived: {
              totalBonus: 777000,
              totalPenalty: 666000,
              lineCount: 2,
            },
          },
        ],
      }),
    };

    const engine = new PayslipCalculationEngine(
      prisma as unknown as PrismaService,
      dailyCalculator as unknown as DailyAttendanceCalculator,
      settingsService as unknown as PayrollSettingsService,
      rewardPenaltyService as unknown as RewardPenaltyService,
    );

    const res = await engine.calculateForEmployeeMonth('emp-1', '2026-12');

    expect(rewardPenaltyService.getPayrollSummaryByMonth).toHaveBeenCalledWith('2026-12', [
      'emp-1',
    ]);
    expect(res.pointBonus).toBe(150000);
    expect(res.otherBonus).toBe(50000);
    expect(res.workPenalty).toBe(100000);
    expect(res.workCompensationPenalty).toBe(200000);
    // Previous month negative netPay (-657,000) carried forward as signed previousDebt = -657,000
    expect(res.previousDebt).toBe(-657000);
    expect(res.previousBalance).toBe(-657000);
    // Salary = 25,000 * 5 * 31 = 3,875,000; Bonuses = 500k (CC) + 150k + 50k = 700,000 -> Gross = 4,575,000
    // Deductions = 100k + 200k + |-657k| = 957,000 -> Net = 3,618,000
    expect(res.grossPay).toBe(4575000);
    expect(res.totalDeductions).toBe(957000);
    expect(res.netPay).toBe(3618000);
  });

  it('aggregates multiple OTHER_BONUS, OTHER_PENALTY, and SALARY_ADVANCE line items accurately into grossPay, totalDeductions, netPay, warnings, fieldSources, and manualReasons', () => {
    const engine = createEngine();
    const days = buildMonthDays('2026-12', () => ({ regularWorkedMinutes: 300 }));

    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV099' }),
      settings: DEFAULT_SETTINGS,
      compensations: [
        makeComp({
          hourlyRate: 20000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          socialInsuranceApplies: false,
        }),
      ],
      dailyAttendances: days,
      lineItems: [
        { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng trực lễ' },
        { type: 'OTHER_BONUS', amount: 250000, reason: 'Thưởng hỗ trợ chi nhánh' },
        { type: 'OTHER_PENALTY', amount: 100000, reason: 'Phạt quên đồng phục' },
        { type: 'OTHER_PENALTY', amount: 200000, reason: 'Phạt trễ báo cáo' },
        {
          type: 'SALARY_ADVANCE',
          amount: 2000000,
          advanceDate: '2026-12-05',
          reason: 'Ứng đợt 1',
        },
        {
          type: 'SALARY_ADVANCE',
          amount: 2500000,
          advanceDate: '2026-12-20',
          reason: null,
        },
      ],
    });

    // Base = 20,000 * 5 * 31 = 3,100,000; attendanceBonus = 500,000; otherBonus = 400,000
    // totalBonus = 900,000; grossPay = 4,000,000
    expect(result.otherBonus).toBe(400000);
    expect(result.totalBonus).toBe(900000);
    expect(result.grossPay).toBe(4000000);

    // otherDeduction = 300,000; advanceDeduction = 4,500,000; totalDeductions = 4,800,000
    expect(result.otherDeduction).toBe(300000);
    expect(result.advanceDeduction).toBe(4500000);
    expect(result.totalDeductions).toBe(4800000);

    // netPay = 4,000,000 - 4,800,000 = -800,000 -> triggers NEGATIVE_NET_PAY warning
    expect(result.netPay).toBe(-800000);
    expect(result.warnings.some((w) => w.code === 'NEGATIVE_NET_PAY')).toBe(true);
    expect(result.fieldSources.otherBonus).toBe('MANUAL');
    expect(result.fieldSources.otherDeduction).toBe('MANUAL');
    expect(result.fieldSources.advanceDeduction).toBe('MANUAL');
    expect(result.manualReasons.otherBonus).toBe('Thưởng trực lễ; Thưởng hỗ trợ chi nhánh');
    expect(result.manualReasons.otherDeduction).toBe('Phạt quên đồng phục; Phạt trễ báo cáo');
    expect(result.manualReasons.advanceDeduction).toBe(
      '2026-12-05: Ứng đợt 1; Ứng ngày 2026-12-20',
    );
  });

  it('calculateForEmployeeMonth loads persisted payslip lineItems and preserves their totals on recalculate', async () => {
    const prisma = {
      employee: {
        findFirst: vi.fn().mockResolvedValue({
          id: 'emp-1',
          employeeNo: 'NV001',
          fullName: 'Nguyễn Minh An',
          employmentType: 'FULL_TIME',
          workStatus: 'ACTIVE',
          joinDate: new Date('2025-01-01T00:00:00.000Z'),
          probationDays: 60,
          officialDate: new Date('2025-03-02T00:00:00.000Z'),
          primaryBranchId: 'branch-1',
          primaryBranch: { id: 'branch-1', name: 'Chi nhánh 1' },
        }),
      },
      employeeCompensation: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'comp-1',
            effectiveFrom: new Date('2026-01-01T00:00:00.000Z'),
            hourlyRate: 25000,
            hoursPerWorkUnit: 5,
            seniorityAllowance: 0,
            responsibilityAllowance: 0,
            salesBonusRate: 0,
            spaBonusRate: 0,
            socialInsuranceApplies: false,
            socialInsuranceSalary: 0,
          },
        ]),
      },
      payslip: {
        findUnique: vi
          .fn()
          .mockResolvedValueOnce({
            id: 'ps-1',
            inputs: [],
            lineItems: [
              {
                id: 'li-1',
                type: 'OTHER_BONUS',
                amount: 120000,
                reason: 'Thưởng hỗ trợ',
                advanceDate: null,
                sortOrder: 0,
              },
              {
                id: 'li-2',
                type: 'OTHER_BONUS',
                amount: 80000,
                reason: 'Thưởng đột xuất',
                advanceDate: null,
                sortOrder: 1,
              },
              {
                id: 'li-3',
                type: 'SALARY_ADVANCE',
                amount: 500000,
                reason: 'Ứng giữa tháng',
                advanceDate: new Date('2026-12-15T00:00:00.000Z'),
                sortOrder: 0,
              },
            ],
          })
          .mockResolvedValueOnce(null),
      },
    };

    const dailyCalculator = {
      calculateRange: vi
        .fn()
        .mockResolvedValue(
          new Map([['emp-1', buildMonthDays('2026-12', () => ({ regularWorkedMinutes: 300 }))]]),
        ),
    };
    const settingsService = { get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS) };
    const rewardPenaltyService = {
      getPayrollSummaryByMonth: vi.fn().mockResolvedValue({
        payrollMonth: '2026-12',
        items: [],
      }),
    };

    const engine = new PayslipCalculationEngine(
      prisma as unknown as PrismaService,
      dailyCalculator as unknown as DailyAttendanceCalculator,
      settingsService as unknown as PayrollSettingsService,
      rewardPenaltyService as unknown as RewardPenaltyService,
    );

    const res = await engine.calculateForEmployeeMonth('emp-1', '2026-12', {
      payslipId: 'ps-1',
    });

    expect(res.otherBonus).toBe(200000);
    expect(res.advanceDeduction).toBe(500000);
    expect(res.fieldSources.otherBonus).toBe('MANUAL');
    expect(res.fieldSources.advanceDeduction).toBe('MANUAL');
    expect(res.fieldSources.otherDeduction).toBe('AUTO');
  });

  it('computePreviousPeriodCarryover handles DRAFT, PENDING_CONFIRM, CONFIRMED, NOT_PAID, DEBT, and PAID (full, partial, zero, negative, overpaid)', () => {
    expect(computePreviousPeriodCarryover(null)).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'DRAFT',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: null,
      }),
    ).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'DRAFT',
        netPay: new Prisma.Decimal(450000),
        paidAmount: null,
      }),
    ).toBe(0);

    // PENDING_CONFIRM & CONFIRMED: pre-payout states -> 0 (no phantom company/employee debt)
    expect(
      computePreviousPeriodCarryover({
        status: 'PENDING_CONFIRM',
        netPay: new Prisma.Decimal(450000),
        paidAmount: null,
      }),
    ).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'PENDING_CONFIRM',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: null,
      }),
    ).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'CONFIRMED',
        netPay: new Prisma.Decimal(450000),
        paidAmount: null,
      }),
    ).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'CONFIRMED',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: null,
      }),
    ).toBe(0);

    // NOT_PAID: always 0
    expect(
      computePreviousPeriodCarryover({
        status: 'NOT_PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(0),
      }),
    ).toBe(0);

    // DEBT: negative netPay, partial payment, unpaid positive
    expect(
      computePreviousPeriodCarryover({
        status: 'DEBT',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: new Prisma.Decimal(0),
      }),
    ).toBe(-652000);
    expect(
      computePreviousPeriodCarryover({
        status: 'DEBT',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(200000),
      }),
    ).toBe(250000);
    expect(
      computePreviousPeriodCarryover({
        status: 'DEBT',
        netPay: new Prisma.Decimal(450000),
        paidAmount: null,
      }),
    ).toBe(450000);

    // PAID: full payment -> 0
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(450000),
      }),
    ).toBe(0);
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: null,
      }),
    ).toBe(0);

    // PAID: partial payment -> +250,000 credit
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(200000),
      }),
    ).toBe(250000);

    // PAID: explicit paidAmount = 0 -> full +450,000 credit
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(0),
      }),
    ).toBe(450000);

    // PAID: negative netPay with paidAmount = 0 or null -> -652,000 debt
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: new Prisma.Decimal(0),
      }),
    ).toBe(-652000);
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(-652000),
        paidAmount: null,
      }),
    ).toBe(-652000);

    // PAID: overpaid (500k paid on 450k netPay) -> -50,000 debt
    expect(
      computePreviousPeriodCarryover({
        status: 'PAID',
        netPay: new Prisma.Decimal(450000),
        paidAmount: new Prisma.Decimal(500000),
      }),
    ).toBe(-50000);
  });

  it('adds positive Dư kỳ trước (> 0) into netPay without making totalDeductions negative, and keeps NEGATIVE_NET_PAY accurate', () => {
    const engine = createEngine();
    const days = buildMonthDays('2026-12', (d) => ({
      regularWorkedMinutes: d <= 5 ? 300 : 0,
      scheduledMinutes: 300,
    }));

    // Base calculation with 0 carry-over
    const base = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV088' }),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [
        makeComp({
          hourlyRate: 20000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          socialInsuranceApplies: false,
        }),
      ],
      dailyAttendances: days,
      manualInputs: [
        { fieldKey: 'otherDeduction', numericValue: 100000, source: 'MANUAL', reason: 'Phạt nhỏ' },
      ],
      autoPreviousDebt: 0,
    });
    expect(base.grossPay).toBe(500000);
    expect(base.totalDeductions).toBe(100000);
    expect(base.netPay).toBe(400000);

    // Positive Dư kỳ trước (+450,000): totalDeductions stays 100,000 (>= 0), netPay increases by +450,000
    const withCredit = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV088' }),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [
        makeComp({
          hourlyRate: 20000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          socialInsuranceApplies: false,
        }),
      ],
      dailyAttendances: days,
      manualInputs: [
        { fieldKey: 'otherDeduction', numericValue: 100000, source: 'MANUAL', reason: 'Phạt nhỏ' },
      ],
      autoPreviousDebt: 450000,
    });
    expect(withCredit.previousDebt).toBe(450000);
    expect(withCredit.previousBalance).toBe(450000);
    expect(withCredit.totalDeductions).toBe(100000);
    expect(withCredit.netPay).toBe(850000);
    expect(withCredit.warnings.some((w) => w.code === 'NEGATIVE_NET_PAY')).toBe(false);

    // Negative Nợ kỳ trước (-600,000): totalDeductions = 100,000 + 600,000 = 700,000, netPay = -200,000 + NEGATIVE_NET_PAY warning
    const withDebt = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV088' }),
      settings: { ...DEFAULT_SETTINGS, roundingUnit: 1, fullTimeAttendanceBonus: 0 },
      compensations: [
        makeComp({
          hourlyRate: 20000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          socialInsuranceApplies: false,
        }),
      ],
      dailyAttendances: days,
      manualInputs: [
        { fieldKey: 'otherDeduction', numericValue: 100000, source: 'MANUAL', reason: 'Phạt nhỏ' },
      ],
      autoPreviousDebt: -600000,
    });
    expect(withDebt.previousDebt).toBe(-600000);
    expect(withDebt.previousBalance).toBe(-600000);
    expect(withDebt.totalDeductions).toBe(700000);
    expect(withDebt.netPay).toBe(-200000);
    expect(withDebt.warnings.some((w) => w.code === 'NEGATIVE_NET_PAY')).toBe(true);
  });

  it('calculateForEmployeeMonth ignores PENDING_CONFIRM/CONFIRMED and carries forward positive unpaid/underpaid balance from previous month DEBT or PAID', async () => {
    const buildEngineWithPrev = (prevPayslip: {
      status: 'DRAFT' | 'PENDING_CONFIRM' | 'CONFIRMED' | 'DEBT' | 'PAID' | 'NOT_PAID';
      netPay: Prisma.Decimal;
      paidAmount: Prisma.Decimal | null;
    }) => {
      const prisma = {
        employee: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'emp-1',
            employeeNo: 'NV001',
            fullName: 'Nhân viên mới',
            employmentType: 'FULL_TIME',
            workStatus: 'PERMANENT',
            joinDate: new Date('2026-11-25T00:00:00.000Z'),
            probationDays: 0,
            officialDate: new Date('2026-11-25T00:00:00.000Z'),
            primaryBranchId: 'branch-1',
            primaryBranch: { id: 'branch-1', name: 'Chi nhánh Hoàn Kiếm' },
          }),
        },
        employeeCompensation: {
          findMany: vi.fn().mockResolvedValue([
            {
              id: 'comp-1',
              effectiveFrom: new Date('2026-11-01T00:00:00.000Z'),
              hourlyRate: new Prisma.Decimal(20000),
              hoursPerWorkUnit: new Prisma.Decimal(5),
              seniorityAllowance: new Prisma.Decimal(0),
              responsibilityAllowance: new Prisma.Decimal(0),
              salesBonusRate: new Prisma.Decimal(0),
              spaBonusRate: new Prisma.Decimal(0),
              socialInsuranceApplies: false,
              socialInsuranceSalary: new Prisma.Decimal(0),
            },
          ]),
        },
        payslip: {
          findUnique: vi.fn(
            async ({
              where,
            }: {
              where: { employeeId_payrollMonth?: { payrollMonth: string } };
            }) => {
              if (where.employeeId_payrollMonth?.payrollMonth === '2026-12') {
                return { id: 'ps-dec', inputs: [], lineItems: [] };
              }
              if (where.employeeId_payrollMonth?.payrollMonth === '2026-11') {
                return prevPayslip;
              }
              return null;
            },
          ),
        },
      };
      const dailyCalculator = {
        calculateRange: vi.fn().mockResolvedValue(
          new Map([
            [
              'emp-1',
              buildMonthDays('2026-12', (d) => ({
                regularWorkedMinutes: d <= 10 ? 300 : 0,
              })),
            ],
          ]),
        ),
      };
      const settingsService = {
        get: vi.fn().mockResolvedValue({
          ...DEFAULT_SETTINGS,
          roundingUnit: 1,
          fullTimeAttendanceBonus: 0,
        }),
      };
      const rewardPenaltyService = {
        getPayrollSummaryByMonth: vi.fn().mockResolvedValue({
          payrollMonth: '2026-12',
          items: [],
        }),
      };
      return new PayslipCalculationEngine(
        prisma as unknown as PrismaService,
        dailyCalculator as unknown as DailyAttendanceCalculator,
        settingsService as unknown as PayrollSettingsService,
        rewardPenaltyService as unknown as RewardPenaltyService,
      );
    };

    // 1. Previous month PENDING_CONFIRM / CONFIRMED (+450,000) -> 0 (not yet settled, no phantom debt)
    const resPending = await buildEngineWithPrev({
      status: 'PENDING_CONFIRM',
      netPay: new Prisma.Decimal(450000),
      paidAmount: null,
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resPending.grossPay).toBe(1000000);
    expect(resPending.totalDeductions).toBe(0);
    expect(resPending.previousDebt).toBe(0);
    expect(resPending.netPay).toBe(1000000);

    const resConfirmed = await buildEngineWithPrev({
      status: 'CONFIRMED',
      netPay: new Prisma.Decimal(450000),
      paidAmount: null,
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resConfirmed.previousDebt).toBe(0);
    expect(resConfirmed.netPay).toBe(1000000);

    // 1b. Previous month DEBT unpaid (+450,000) -> +450,000
    const resDebtUnpaid = await buildEngineWithPrev({
      status: 'DEBT',
      netPay: new Prisma.Decimal(450000),
      paidAmount: new Prisma.Decimal(0),
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resDebtUnpaid.grossPay).toBe(1000000);
    expect(resDebtUnpaid.totalDeductions).toBe(0);
    expect(resDebtUnpaid.previousDebt).toBe(450000);
    expect(resDebtUnpaid.netPay).toBe(1450000);

    // 2. Previous month PAID partial (paid 200,000 of 450,000) -> +250,000
    const resPartial = await buildEngineWithPrev({
      status: 'PAID',
      netPay: new Prisma.Decimal(450000),
      paidAmount: new Prisma.Decimal(200000),
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resPartial.previousDebt).toBe(250000);
    expect(resPartial.netPay).toBe(1250000);

    // 3. Previous month PAID with paidAmount = 0 -> +450,000
    const resZeroPaid = await buildEngineWithPrev({
      status: 'PAID',
      netPay: new Prisma.Decimal(450000),
      paidAmount: new Prisma.Decimal(0),
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resZeroPaid.previousDebt).toBe(450000);
    expect(resZeroPaid.netPay).toBe(1450000);

    // 4. Previous month PAID in full -> 0
    const resFullPaid = await buildEngineWithPrev({
      status: 'PAID',
      netPay: new Prisma.Decimal(450000),
      paidAmount: new Prisma.Decimal(450000),
    }).calculateForEmployeeMonth('emp-1', '2026-12');
    expect(resFullPaid.previousDebt).toBe(0);
    expect(resFullPaid.netPay).toBe(1000000);
  });

  it('sums BOTH GĐ2 approved rewardPenalty adjustments AND manual payslip_line_items for otherBonus and otherDeduction without overwriting GĐ2', () => {
    const engine = createEngine();
    const days = buildMonthDays('2026-12', () => ({ regularWorkedMinutes: 300 }));

    const result = engine.calculate({
      payrollMonth: '2026-12',
      employee: makeEmployee({ employeeNo: 'NV100' }),
      settings: {
        ...DEFAULT_SETTINGS,
        fullTimeAttendanceBonus: 0,
        roundingUnit: 1,
      },
      compensations: [
        makeComp({
          hourlyRate: 20000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
          responsibilityAllowance: 0,
          socialInsuranceApplies: false,
        }),
      ],
      dailyAttendances: days,
      rewardPenalty: {
        pointBonus: 100000,
        otherBonus: 200000,
        workPenalty: 50000,
        damageShipCompensation: 70000,
        otherDeduction: 80000,
        totalBonus: 300000,
        totalPenalty: 200000,
        netAdjustment: 100000,
        lineCount: 5,
      },
      lineItems: [
        { type: 'OTHER_BONUS', amount: 150000, reason: 'Thưởng thêm GĐ3' },
        { type: 'OTHER_PENALTY', amount: 40000, reason: 'Trừ thêm GĐ3' },
      ],
    });

    // Base = 20,000 * 5 * 31 = 3,100,000
    // pointBonus = 100,000 (GĐ2)
    // otherBonus = 200,000 (GĐ2) + 150,000 (lineItem) = 350,000
    // totalBonus = 450,000 -> grossPay = 3,550,000
    expect(result.pointBonus).toBe(100000);
    expect(result.otherBonus).toBe(350000);
    expect(result.totalBonus).toBe(450000);
    expect(result.grossPay).toBe(3550000);

    // workPenalty = 50,000; workCompensationPenalty = 70,000
    // otherDeduction = 80,000 (GĐ2) + 40,000 (lineItem) = 120,000
    // totalDeductions = 240,000 -> netPay = 3,550,000 - 240,000 = 3,310,000
    expect(result.workPenalty).toBe(50000);
    expect(result.workCompensationPenalty).toBe(70000);
    expect(result.otherDeduction).toBe(120000);
    expect(result.totalDeductions).toBe(240000);
    expect(result.netPay).toBe(3310000);
    expect(result.fieldSources.otherBonus).toBe('MANUAL');
    expect(result.fieldSources.otherDeduction).toBe('MANUAL');
  });

  it('excludes pre-joinDate, today, and future dates from MISSING_COMPENSATION, missedScheduledWeekendDates, PENDING_ATTENDANCE, MISSING_PUNCH, and daily penalties', () => {
    const engine = createEngine();

    // Employee joined on 2026-12-07 (Sunday), compensation effective from 2026-12-07, today is 2026-12-08
    const days = buildMonthDays('2026-12', (d) => {
      if (d <= 6) {
        // Pre-join days (incl. Sat Dec 05, Sun Dec 06): scheduled on paper with 0 worked minutes + fake penalties
        return {
          isScheduledDay: true,
          regularWorkedMinutes: 0,
          lateMinutes: 15,
          latePenalty: 30000,
          missingPunch: true,
          missingPunchPenalty: 50000,
          hasPendingAttendance: true,
        };
      }
      if (d === 7) {
        // First worked day (Sun Dec 07): worked 300 min (5h), 0 penalties
        return { isScheduledDay: true, regularWorkedMinutes: 300 };
      }
      if (d === 8) {
        // Today (Mon Dec 08): ongoing shift (0 worked minutes yet), checked in late + pending
        return {
          isScheduledDay: true,
          regularWorkedMinutes: 0,
          lateMinutes: 20,
          latePenalty: 40000,
          earlyLeaveMinutes: 10,
          earlyLeavePenalty: 20000,
          missingPunch: true,
          missingPunchPenalty: 50000,
          hasPendingAttendance: true,
        };
      }
      // Future days Dec 09..31 (including future Sat/Sun: Dec 12, 13, 19, 20, 26, 27)
      return {
        isScheduledDay: true,
        regularWorkedMinutes: 0,
        hasPendingAttendance: d === 12,
      };
    });

    const result = engine.calculate({
      payrollMonth: '2026-12',
      asOfDateIso: '2026-12-08',
      employee: makeEmployee({
        employeeNo: 'NV0003',
        employmentType: 'PART_TIME',
        workStatus: 'PROBATION',
        joinDate: '2026-12-07',
        probationDays: 20,
        officialDate: '2026-12-27',
      }),
      settings: DEFAULT_SETTINGS,
      compensations: [
        makeComp({
          id: 'comp-nv0003',
          effectiveFrom: '2026-12-07',
          hourlyRate: 25000,
          hoursPerWorkUnit: 5,
          seniorityAllowance: 0,
        }),
      ],
      dailyAttendances: days,
    });

    // 1. Pre-join days 01/12..06/12 must NOT trigger MISSING_COMPENSATION
    expect(result.warnings.some((w) => w.code === 'MISSING_COMPENSATION')).toBe(false);
    // 2. Today & future & pre-join must NOT trigger PENDING_ATTENDANCE or MISSING_PUNCH
    expect(result.warnings.some((w) => w.code === 'PENDING_ATTENDANCE')).toBe(false);
    expect(result.warnings.some((w) => w.code === 'MISSING_PUNCH')).toBe(false);
    // 3. Pre-join & future weekends must NOT appear in missedScheduledWeekendDates
    expect(result.attendanceBonusDetail.missedScheduledWeekendDates).toEqual([]);
    expect(result.attendanceBonusDetail.weekendRulePassed).toBe(true);
    // 4. Penalties on pre-join / today / future days must all be excluded (0đ)
    expect(result.lateMinutes).toBe(0);
    expect(result.latePenalty).toBe(0);
    expect(result.earlyLeaveMinutes).toBe(0);
    expect(result.earlyLeavePenalty).toBe(0);
    expect(result.missingPunchCount).toBe(0);
    expect(result.missingPunchPenalty).toBe(0);
    expect(result.totalDeductions).toBe(0);
    expect(result.netPay).toBeGreaterThan(0);
  });
});
