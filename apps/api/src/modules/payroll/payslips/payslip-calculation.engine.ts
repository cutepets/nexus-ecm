import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import {
  isoDateInTimeZone,
  loadCompanyTimezone,
  workDateFromIsoDate,
} from '../../../common/utils/company-time';
import { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import { PayrollSettingsService } from '../settings/payroll-settings.service';
import {
  DEFAULT_STANDARD_WORK_WEEKDAYS,
  DEFAULT_WEEKEND_DAYS,
  defaultEmploymentTypePolicy,
  isWeekendDay,
  serializeEmploymentTypePolicyRecord,
} from './attendance-policy.util';
import { DailyAttendanceCalculator } from './daily-attendance.calculator';
import {
  computePreviousPeriodCarryover,
  formatVndAmount,
  normalizeSignedAmount,
} from './payslip-carryover.util';
import {
  computeSeniorityFromPaidMonths,
  computeWorkScheduleHours,
  extractOnLeaveIntervalsFromHistory,
} from '../seniority-and-shift.util';
import {
  DailyAttendanceDayResult,
  GracePoolSummary,
  PayrollRoundingMode,
  PayslipAttendanceBonusDetail,
  PayslipBonusBreakdownItem,
  PayslipCalculationInput,
  PayslipCalculationResult,
  PayslipCompensationSliceSnapshot,
  PayslipDailyBreakdownItem,
  PayslipDeductionBreakdownItem,
  PayslipEngineCompensationInput,
  PayslipEngineHolidayInput,
  PayslipEngineInputOverride,
  PayslipEngineLineItemInput,
  PayslipFieldSource,
  PayslipLineItemType,
  PayslipPolicySnapshot,
  PayslipSalarySegment,
  PayslipWarning,
  ResolvedEmploymentTypePolicy,
  RewardPenaltyPayrollAdjustmentTotals,
} from './payslip-engine.types';

const PAYROLL_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface CalculateForEmployeeMonthOptions {
  payslipId?: string;
  asOfDate?: Date | string;
  manualInputsOverride?: PayslipEngineInputOverride[];
  lineItemsOverride?: PayslipEngineLineItemInput[];
}

/**
 * Deterministic Payroll Phase 3 calculation engine.
 * - Calendar month: day 01..last day (`standardWorkUnits = monthDays`).
 * - Daily loop with effective-dated `EmployeeCompensation`, `officialDate`-based
 *   probation split (80% default, optional `probationAppliesToAllowances`), and
 *   OT multipliers exclusively from `payroll_settings` (never `company_settings.overtimeMultiplier`).
 * - Attendance bonus rules for FULL_TIME and PART_TIME with scheduled-weekend rule.
 * - Preserves all `MANUAL` (and `API`) `PayslipInput` values on recalculation.
 * - Integrates GĐ2 `RewardPenaltyService.getPayrollSummaryByMonth` (`payrollAdjustment` only).
 * - Supports negative `netPay` (< 0) and signed `previousDebt` (`Nợ/Dư kỳ trước`: < 0 = nợ, > 0 = dư) carryover.
 */
@Injectable()
export class PayslipCalculationEngine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly dailyAttendance: DailyAttendanceCalculator,
    private readonly payrollSettings: PayrollSettingsService,
    private readonly rewardPenalty: RewardPenaltyService,
  ) {}

  /**
   * Loads all required inputs from DB for `(employeeId, payrollMonth)` and runs
   * the pure deterministic `calculate()` engine.
   */
  async calculateForEmployeeMonth(
    employeeId: string,
    payrollMonth: string,
    options?: CalculateForEmployeeMonthOptions,
  ): Promise<PayslipCalculationResult> {
    this.assertValidPayrollMonth(payrollMonth);
    const { monthStartIso, monthEndIso, previousMonth } = this.getMonthBoundaries(payrollMonth);
    const monthStartDb = workDateFromIsoDate(monthStartIso);
    const monthEndDb = workDateFromIsoDate(monthEndIso);

    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, deletedAt: null },
      select: {
        id: true,
        employeeNo: true,
        fullName: true,
        employmentType: true,
        workStatus: true,
        joinDate: true,
        probationDays: true,
        officialDate: true,
        exitDate: true,
        terminatedAt: true,
        primaryBranchId: true,
        primaryBranch: { select: { id: true, name: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên để tính phiếu lương');
    }

    const companyTimezone = await loadCompanyTimezone(this.prisma);
    const effectiveAsOf = options?.asOfDate ?? new Date();
    const asOfDateIso =
      typeof effectiveAsOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(effectiveAsOf.trim())
        ? effectiveAsOf.trim()
        : isoDateInTimeZone(
            effectiveAsOf instanceof Date ? effectiveAsOf : new Date(effectiveAsOf),
            companyTimezone,
          );

    const [
      settings,
      compensations,
      dailyMap,
      rewardPenaltySummary,
      existingPayslip,
      previousPayslip,
      policyRow,
      companyCalendar,
      holidayRows,
      activeScheduleAssignment,
      historyRows,
      priorPayslips,
      activeAdvances,
    ] = await Promise.all([
      this.payrollSettings.get(),
      this.prisma.employeeCompensation.findMany({
        where: {
          employeeId,
          effectiveFrom: { lte: monthEndDb },
        },
        orderBy: [{ effectiveFrom: 'asc' }, { createdAt: 'asc' }],
      }),
      this.dailyAttendance.calculateRange({
        employeeIds: [employeeId],
        startDate: monthStartIso,
        endDate: monthEndIso,
        timezone: companyTimezone,
        asOfDate: effectiveAsOf,
      }),
      this.rewardPenalty.getPayrollSummaryByMonth(payrollMonth, [employeeId]),
      options?.manualInputsOverride && options?.lineItemsOverride
        ? Promise.resolve(null)
        : options?.payslipId
          ? this.prisma.payslip.findUnique({
              where: { id: options.payslipId },
              select: {
                id: true,
                inputs: {
                  select: {
                    fieldKey: true,
                    numericValue: true,
                    textValue: true,
                    source: true,
                    reason: true,
                  },
                },
                lineItems: {
                  select: {
                    id: true,
                    salaryAdvanceId: true,
                    type: true,
                    amount: true,
                    reason: true,
                    advanceDate: true,
                    sortOrder: true,
                  },
                  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                },
              },
            })
          : this.prisma.payslip.findUnique({
              where: {
                employeeId_payrollMonth: { employeeId, payrollMonth },
              },
              select: {
                id: true,
                inputs: {
                  select: {
                    fieldKey: true,
                    numericValue: true,
                    textValue: true,
                    source: true,
                    reason: true,
                  },
                },
                lineItems: {
                  select: {
                    id: true,
                    salaryAdvanceId: true,
                    type: true,
                    amount: true,
                    reason: true,
                    advanceDate: true,
                    sortOrder: true,
                  },
                  orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                },
              },
            }),
      this.prisma.payslip.findUnique({
        where: {
          employeeId_payrollMonth: { employeeId, payrollMonth: previousMonth },
        },
        select: { status: true, netPay: true, paidAmount: true },
      }),
      this.prisma.employmentTypePolicy?.findUnique
        ? this.prisma.employmentTypePolicy.findUnique({
            where: { employmentType: employee.employmentType },
          })
        : Promise.resolve(null),
      this.prisma.companySetting?.findUnique
        ? this.prisma.companySetting.findUnique({
            where: { id: 'default' },
            select: { standardWorkWeekdays: true, weekendDays: true },
          })
        : Promise.resolve(null),
      this.prisma.companyHoliday?.findMany
        ? this.prisma.companyHoliday.findMany({
            where: {
              isActive: true,
              date: { gte: monthStartDb, lte: monthEndDb },
            },
            orderBy: [{ date: 'asc' }],
            select: {
              date: true,
              name: true,
              bonusPercent: true,
              isPaidForFullTime: true,
              isPaidForPartTime: true,
            },
          })
        : Promise.resolve([]),
      this.prisma.employeeWorkScheduleAssignment?.findFirst
        ? this.prisma.employeeWorkScheduleAssignment.findFirst({
            where: { employeeId, effectiveTo: null },
            include: {
              workSchedule: {
                select: {
                  startTime: true,
                  endTime: true,
                  secondStartTime: true,
                  secondEndTime: true,
                },
              },
            },
            orderBy: [{ priority: 'desc' }, { effectiveFrom: 'desc' }],
          })
        : Promise.resolve(null),
      this.prisma.employmentHistory?.findMany
        ? this.prisma.employmentHistory.findMany({
            where: { employeeId },
            select: { effectiveDate: true, changeType: true, changes: true },
            orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
          })
        : Promise.resolve([]),
      this.prisma.payslip?.findMany
        ? this.prisma.payslip.findMany({
            where: {
              employeeId,
              status: { not: 'DRAFT' },
              payrollMonth: { lt: payrollMonth },
            },
            select: {
              payrollMonth: true,
              actualWorkUnits: true,
              totalHours: true,
              netPay: true,
            },
          })
        : Promise.resolve([]),
      !options?.lineItemsOverride && this.prisma.salaryAdvance?.findMany
        ? this.prisma.salaryAdvance.findMany({
            where: {
              employeeId,
              payrollMonth,
              status: 'ACTIVE',
            },
            orderBy: [{ advanceDate: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              amount: true,
              reason: true,
              advanceDate: true,
            },
          })
        : Promise.resolve([]),
    ]);

    const manualInputs: PayslipEngineInputOverride[] =
      options?.manualInputsOverride ??
      (existingPayslip?.inputs ?? []).map((input) => ({
        fieldKey: input.fieldKey,
        numericValue: input.numericValue !== null ? Number(input.numericValue) : null,
        textValue: input.textValue,
        source: input.source,
        reason: input.reason,
      }));

    let lineItems: PayslipEngineLineItemInput[];
    if (options?.lineItemsOverride) {
      lineItems = options.lineItemsOverride;
    } else {
      const existingLineItems = existingPayslip?.lineItems ?? [];
      const linkedAdvanceIds = new Set(
        existingLineItems
          .map((item) => item.salaryAdvanceId)
          .filter((id): id is string => Boolean(id)),
      );
      lineItems = existingLineItems.map((item) => ({
        id: item.id,
        type: item.type,
        amount: Number(item.amount),
        reason: item.reason ?? null,
        advanceDate: item.advanceDate ? this.isoDayFromDate(item.advanceDate) : null,
        sortOrder: item.sortOrder,
      }));
      // Idempotently include any ACTIVE SalaryAdvance not yet materialized as a line item
      for (const adv of activeAdvances ?? []) {
        if (!linkedAdvanceIds.has(adv.id)) {
          lineItems.push({
            type: 'SALARY_ADVANCE',
            amount: Math.round(Number(adv.amount)),
            reason: adv.reason,
            advanceDate: this.isoDayFromDate(adv.advanceDate),
            sortOrder: lineItems.length,
          });
        }
      }
    }

    const autoPreviousBalance = computePreviousPeriodCarryover(previousPayslip);

    const rpItem = rewardPenaltySummary.items.find((item) => item.employeeId === employeeId);

    const policy = policyRow
      ? serializeEmploymentTypePolicyRecord(policyRow as unknown as Record<string, unknown>)
      : null;
    const fixedShiftHours = computeWorkScheduleHours(
      activeScheduleAssignment?.workSchedule ?? null,
    );
    const resolvedPolicyForSeniority =
      policy ?? defaultEmploymentTypePolicy(employee.employmentType, null, settings);
    const unpaidPayslipMonths = new Set<string>();
    for (const p of priorPayslips) {
      if (Number(p.actualWorkUnits) <= 0 && Number(p.totalHours) <= 0 && Number(p.netPay) <= 0) {
        unpaidPayslipMonths.add(p.payrollMonth);
      }
    }
    const autoSeniorityAllowance = computeSeniorityFromPaidMonths({
      joinDateIso: this.isoDayFromDate(employee.joinDate),
      targetDateIso: monthEndIso,
      exitDateIso: employee.exitDate ? this.isoDayFromDate(employee.exitDate) : null,
      terminatedAtIso: employee.terminatedAt ? this.isoDayFromDate(employee.terminatedAt) : null,
      onLeaveIntervals: extractOnLeaveIntervalsFromHistory(historyRows, employee.workStatus),
      unpaidPayslipMonths,
      seniorityAllowancePerYear: resolvedPolicyForSeniority.seniorityAllowancePerYear,
    }).seniorityAllowance;
    const holidays: PayslipEngineHolidayInput[] = (
      holidayRows as Array<{
        date: Date;
        name: string;
        bonusPercent: unknown;
        isPaidForFullTime: boolean;
        isPaidForPartTime: boolean;
      }>
    ).map((h) => ({
      date: this.isoDayFromDate(h.date),
      name: h.name,
      bonusPercent: Number(h.bonusPercent ?? 0),
      isPaidForFullTime: Boolean(h.isPaidForFullTime),
      isPaidForPartTime: Boolean(h.isPaidForPartTime),
    }));

    return this.calculate({
      payrollMonth,
      employee: {
        id: employee.id,
        employeeNo: employee.employeeNo,
        fullName: employee.fullName,
        employmentType: employee.employmentType,
        workStatus: employee.workStatus,
        joinDate: this.isoDayFromDate(employee.joinDate),
        probationDays: employee.probationDays,
        officialDate: employee.officialDate ? this.isoDayFromDate(employee.officialDate) : null,
        exitDate: employee.exitDate ? this.isoDayFromDate(employee.exitDate) : null,
        terminatedAt: employee.terminatedAt ? this.isoDayFromDate(employee.terminatedAt) : null,
        primaryBranchId: employee.primaryBranchId,
        primaryBranchName: employee.primaryBranch?.name ?? null,
      },
      settings,
      compensations: compensations.map((comp) => ({
        id: comp.id,
        effectiveFrom: this.isoDayFromDate(comp.effectiveFrom),
        hourlyRate: Number(comp.hourlyRate),
        monthlySalary:
          comp.monthlySalary !== null && comp.monthlySalary !== undefined
            ? Number(comp.monthlySalary)
            : null,
        hoursPerWorkUnit: Number(comp.hoursPerWorkUnit),
        seniorityAllowance: Number(comp.seniorityAllowance),
        responsibilityAllowance: Number(comp.responsibilityAllowance),
        salesBonusRate: Number(comp.salesBonusRate),
        spaBonusRate: Number(comp.spaBonusRate),
        socialInsuranceApplies: comp.socialInsuranceApplies,
        socialInsuranceSalary: Number(comp.socialInsuranceSalary),
      })),
      dailyAttendances: dailyMap.get(employeeId) ?? [],
      rewardPenalty: rpItem?.payrollAdjustment ?? null,
      manualInputs,
      lineItems,
      policy,
      holidays,
      fixedShiftHours,
      autoSeniorityAllowance,
      weekendDays: Array.isArray(companyCalendar?.weekendDays)
        ? companyCalendar.weekendDays
        : undefined,
      standardWorkWeekdays: Array.isArray(companyCalendar?.standardWorkWeekdays)
        ? companyCalendar.standardWorkWeekdays
        : undefined,
      autoPreviousDebt: autoPreviousBalance,
      autoPreviousBalance,
      asOfDateIso,
    });
  }

  /**
   * Pure, deterministic calculation function (no DB I/O).
   */
  calculate(input: PayslipCalculationInput): PayslipCalculationResult {
    this.assertValidPayrollMonth(input.payrollMonth);

    const { employee, settings } = input;
    const { monthDays, monthEndIso, allDateIsos } = this.getMonthBoundaries(input.payrollMonth);
    const standardWorkUnits = monthDays;
    const idLabel = `${this.shortMonthCode(input.payrollMonth)}.${employee.employeeNo}`;

    const effectivePolicy =
      input.policy ?? defaultEmploymentTypePolicy(employee.employmentType, null, settings);
    const weekendDays = Array.isArray(input.weekendDays)
      ? [...input.weekendDays]
      : [...DEFAULT_WEEKEND_DAYS];
    const standardWorkWeekdays =
      Array.isArray(input.standardWorkWeekdays) && input.standardWorkWeekdays.length > 0
        ? [...input.standardWorkWeekdays]
        : [...DEFAULT_STANDARD_WORK_WEEKDAYS];
    const holidayByDate = new Map<string, PayslipEngineHolidayInput>();
    for (const h of input.holidays ?? []) {
      holidayByDate.set(h.date, h);
    }

    const sortedComps = [...input.compensations].sort((a, b) =>
      a.effectiveFrom.localeCompare(b.effectiveFrom),
    );
    const dayMap = new Map<string, DailyAttendanceDayResult>(
      input.dailyAttendances.map((day) => [day.date, day]),
    );

    const officialDateIso = this.resolveOfficialDateIso(
      employee.joinDate,
      employee.probationDays,
      employee.officialDate,
      employee.workStatus,
    );

    const defaultHoursPerWorkUnit =
      effectivePolicy.standardHoursPerDay > 0
        ? effectivePolicy.standardHoursPerDay
        : settings.defaultHoursPerWorkUnit > 0
          ? settings.defaultHoursPerWorkUnit
          : 5;

    let regularHoursRaw = 0;
    let overtimeHoursRaw = 0;
    let overtimeWeightedHoursRaw = 0;
    let totalPayableHoursRaw = 0;
    let totalActualWorkedMinutes = 0;
    let actualWorkUnitsRaw = 0;
    let holidayBonusRaw = 0;

    let probationDays = 0;
    let probationWorkUnitsRaw = 0;
    let probationHoursRaw = 0;
    let probationRawPay = 0;

    let officialDays = 0;
    let officialWorkUnitsRaw = 0;
    let officialHoursRaw = 0;
    let officialRawPay = 0;

    let lateMinutes = 0;
    let latePenaltyRaw = 0;
    let earlyLeaveMinutes = 0;
    let earlyLeavePenaltyRaw = 0;
    let missingPunchCount = 0;
    let missingPunchPenaltyRaw = 0;
    let latestGracePoolSummary: GracePoolSummary | null = null;

    let fullTimeAttendedDays = 0;
    const missedScheduledWeekendDates: string[] = [];
    const missingCompDates: string[] = [];
    const pendingAttendanceDates: string[] = [];
    const missingPunchDates: string[] = [];
    const asOfDateIso = input.asOfDateIso?.trim() || null;
    let eligibleFaultDaysCount = 0;

    const effectiveSliceMap = new Map<string, PayslipCompensationSliceSnapshot>();
    const dailyBreakdown: PayslipDailyBreakdownItem[] = [];

    type SegmentAccumulator = {
      id: string;
      compensationId: string | null;
      fromDate: string;
      toDate: string;
      workDays: number;
      workUnitsRaw: number;
      hoursRaw: number;
      hourlyRate: number;
      hoursPerWorkUnit: number;
      seniorityAllowance: number;
      responsibilityAllowance: number;
      baseSalary: number;
      totalBaseSalary: number;
      isProbation: boolean;
      probationRate: number;
      probationAppliesToAllowances: boolean;
      rawAmount: number;
    };
    const segmentAccumulators: SegmentAccumulator[] = [];

    for (const dateIso of allDateIsos) {
      const workDate = workDateFromIsoDate(dateIso);
      const dayOfWeek = workDate.getUTCDay();
      const isWeekend = isWeekendDay(dayOfWeek, weekendDays);
      const holiday = holidayByDate.get(dateIso) ?? null;

      const day: DailyAttendanceDayResult = dayMap.get(dateIso) ?? {
        employeeId: employee.id,
        workDate,
        date: dateIso,
        dayOfWeek,
        isWeekend,
        isHoliday: Boolean(holiday),
        holidayName: holiday?.name ?? null,
        holidayBonusPercent: holiday?.bonusPercent ?? 0,
        isPaidHoliday: Boolean(
          holiday &&
            (employee.employmentType === 'FULL_TIME'
              ? holiday.isPaidForFullTime
              : holiday.isPaidForPartTime),
        ),
        isScheduledDay: false,
        scheduleSource: null,
        schedule: null,
        scheduledMinutes: 0,
        regularWorkedMinutes: 0,
        roundedRegularMinutes: 0,
        overtimeMinutes: 0,
        overtimeApprovedMinutes: 0,
        workedMinutes: 0,
        roundedWorkMinutes: 0,
        timesheetWorkUnits: 0,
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
        leaveIsPaid: null,
        attendanceId: null,
        approvedAttendanceId: null,
        attendanceApprovalStatus: null,
        hasPendingAttendance: false,
        pendingAttendanceId: null,
      };

      if (day.gracePoolSummary) {
        latestGracePoolSummary = day.gracePoolSummary;
      }

      const isHoliday = Boolean(holiday || day.isHoliday);
      const holidayName = holiday?.name ?? day.holidayName ?? null;
      const holidayBonusPercent =
        holiday !== null ? holiday.bonusPercent : Number(day.holidayBonusPercent ?? 0);

      const isBeforeJoinDate = Boolean(employee.joinDate && dateIso < employee.joinDate);
      const isAfterExitDate = Boolean(
        (employee.exitDate && dateIso > employee.exitDate) ||
          (employee.terminatedAt && dateIso > employee.terminatedAt),
      );
      const isTodayOrFuture = Boolean(asOfDateIso && dateIso >= asOfDateIso);
      const isExcludedFaultDay = isBeforeJoinDate || isAfterExitDate || isTodayOrFuture;
      if (!isExcludedFaultDay) {
        eligibleFaultDaysCount += 1;
      }

      const comp = this.findEffectiveCompensation(sortedComps, dateIso);
      if (comp) {
        effectiveSliceMap.set(comp.id, comp);
      } else if (!isExcludedFaultDay) {
        missingCompDates.push(dateIso);
      }

      const dayHasPendingAttendance = !isExcludedFaultDay && day.hasPendingAttendance;
      const dayMissingPunch = !isExcludedFaultDay && day.missingPunch;
      if (dayHasPendingAttendance) {
        pendingAttendanceDates.push(dateIso);
      }
      if (dayMissingPunch) {
        missingPunchCount += 1;
        missingPunchDates.push(dateIso);
      }

      const isProbation = officialDateIso !== null && dateIso < officialDateIso;
      const dayProbationRate = isProbation ? effectivePolicy.probationRate : 100;
      const compHoursPerWorkUnit =
        input.fixedShiftHours && input.fixedShiftHours > 0
          ? input.fixedShiftHours
          : comp && comp.hoursPerWorkUnit > 0
            ? comp.hoursPerWorkUnit
            : defaultHoursPerWorkUnit;

      // Priority: Holiday > Weekend (configurable weekendDays) > Weekday
      const otMultiplier = isHoliday
        ? effectivePolicy.holidayOtMultiplier
        : isWeekend
          ? effectivePolicy.weekendOtMultiplier
          : effectivePolicy.weekdayOtMultiplier;

      const roundedRegularMinutes = day.roundedRegularMinutes ?? day.regularWorkedMinutes;
      const isEmployeeActiveOnDay =
        employee.workStatus !== 'INACTIVE' &&
        employee.workStatus !== 'ABANDONED' &&
        (!employee.joinDate || employee.joinDate <= dateIso) &&
        (!employee.exitDate || employee.exitDate >= dateIso) &&
        (!employee.terminatedAt || employee.terminatedAt >= dateIso);
      const holidayPaysThisBranch = holiday
        ? employee.employmentType === 'FULL_TIME'
          ? holiday.isPaidForFullTime
          : holiday.isPaidForPartTime
        : Boolean(day.isPaidHoliday);
      const isPaidHolidayOffDay =
        isHoliday &&
        holidayPaysThisBranch &&
        day.workedMinutes === 0 &&
        roundedRegularMinutes === 0 &&
        isEmployeeActiveOnDay;

      let regularHours = roundedRegularMinutes / 60;
      if (isPaidHolidayOffDay) {
        regularHours =
          employee.employmentType === 'FULL_TIME'
            ? compHoursPerWorkUnit
            : effectivePolicy.standardHoursPerDay > 0
              ? effectivePolicy.standardHoursPerDay
              : compHoursPerWorkUnit;
      }

      const overtimeHours = day.overtimeApprovedMinutes / 60;
      const overtimeWeightedHours = overtimeHours * otMultiplier;
      const payableHours = regularHours + overtimeWeightedHours;
      const dayWorkUnits = compHoursPerWorkUnit > 0 ? payableHours / compHoursPerWorkUnit : 0;

      let compBaseSalary = 0;
      let compTotalBaseSalary = 0;
      let dailyRawPay = 0;
      let dayHolidayBonusRaw = 0;

      if (comp) {
        compBaseSalary =
          employee.employmentType === 'FULL_TIME' &&
          comp.monthlySalary !== null &&
          comp.monthlySalary !== undefined &&
          comp.monthlySalary > 0
            ? comp.monthlySalary
            : comp.hourlyRate * compHoursPerWorkUnit * standardWorkUnits;
        const resolvedSeniority =
          input.autoSeniorityAllowance !== undefined && input.autoSeniorityAllowance !== null
            ? input.autoSeniorityAllowance
            : effectivePolicy.seniorityAllowancePerYear > 0
              ? computeSeniorityFromPaidMonths({
                  joinDateIso: employee.joinDate,
                  targetDateIso: monthEndIso,
                  exitDateIso: employee.exitDate,
                  terminatedAtIso: employee.terminatedAt,
                  seniorityAllowancePerYear: effectivePolicy.seniorityAllowancePerYear,
                }).seniorityAllowance
              : comp.seniorityAllowance;
        const allowances = resolvedSeniority + comp.responsibilityAllowance;
        compTotalBaseSalary = compBaseSalary + allowances;

        const rateFactor = isProbation ? effectivePolicy.probationRate / 100 : 1;
        const effectiveMonthlyBase =
          isProbation && !effectivePolicy.probationAppliesToAllowances
            ? compBaseSalary * rateFactor + allowances
            : compTotalBaseSalary * rateFactor;

        dailyRawPay = (effectiveMonthlyBase / standardWorkUnits) * dayWorkUnits;

        // Holiday bonus (Option A: additive % over regular shift base pay; NEVER stacked on OT hours; 0 for unpaid/paid off days)
        if (
          isHoliday &&
          !isPaidHolidayOffDay &&
          roundedRegularMinutes > 0 &&
          holidayBonusPercent > 0 &&
          compHoursPerWorkUnit > 0
        ) {
          const regularWorkUnits = regularHours / compHoursPerWorkUnit;
          const regularBasePay =
            ((compBaseSalary * rateFactor) / standardWorkUnits) * regularWorkUnits;
          dayHolidayBonusRaw = regularBasePay * (holidayBonusPercent / 100);
        }
      }

      regularHoursRaw += regularHours;
      overtimeHoursRaw += overtimeHours;
      overtimeWeightedHoursRaw += overtimeWeightedHours;
      totalPayableHoursRaw += payableHours;
      totalActualWorkedMinutes += isPaidHolidayOffDay
        ? Math.round(regularHours * 60)
        : day.workedMinutes;
      actualWorkUnitsRaw += dayWorkUnits;
      holidayBonusRaw += dayHolidayBonusRaw;

      if (dayWorkUnits > 0) {
        if (isProbation) {
          probationDays += 1;
          probationWorkUnitsRaw += dayWorkUnits;
          probationHoursRaw += payableHours;
          probationRawPay += dailyRawPay;
        } else {
          officialDays += 1;
          officialWorkUnitsRaw += dayWorkUnits;
          officialHoursRaw += payableHours;
          officialRawPay += dailyRawPay;
        }
      }

      const dayLateMinutes = isExcludedFaultDay ? 0 : day.lateMinutes;
      const dayEarlyLeaveMinutes = isExcludedFaultDay ? 0 : (day.earlyLeaveMinutes ?? 0);
      const dayEffectiveLateMinutes = isExcludedFaultDay
        ? 0
        : (day.effectiveLateMinutes ?? day.lateMinutes);
      const dayEffectiveEarlyLeaveMinutes = isExcludedFaultDay
        ? 0
        : (day.effectiveEarlyLeaveMinutes ?? day.earlyLeaveMinutes ?? 0);
      const dayLatePenalty = isExcludedFaultDay ? 0 : day.latePenalty;
      const dayEarlyLeavePenalty = isExcludedFaultDay ? 0 : (day.earlyLeavePenalty ?? 0);
      const dayMissingPunchPenalty = isExcludedFaultDay ? 0 : day.missingPunchPenalty;

      lateMinutes += dayEffectiveLateMinutes;
      latePenaltyRaw += dayLatePenalty;
      earlyLeaveMinutes += dayEffectiveEarlyLeaveMinutes;
      earlyLeavePenaltyRaw += dayEarlyLeavePenalty;
      missingPunchPenaltyRaw += dayMissingPunchPenalty;

      // Full-time attendance day check (threshold ratio default 0.5 of shift; paid holiday off day counts as present)
      const minRatio = effectivePolicy.minShiftRatioForAttendanceDay;
      let countsAsFullTimeAttendanceDay = false;
      if (isPaidHolidayOffDay) {
        countsAsFullTimeAttendanceDay = true;
      } else if (day.isScheduledDay && day.scheduledMinutes > 0) {
        countsAsFullTimeAttendanceDay = day.workedMinutes >= day.scheduledMinutes * minRatio;
      } else if (!day.isScheduledDay && day.workedMinutes > 0) {
        countsAsFullTimeAttendanceDay = day.workedMinutes >= compHoursPerWorkUnit * 60 * minRatio;
      }
      if (countsAsFullTimeAttendanceDay) {
        fullTimeAttendedDays += 1;
      }

      // Scheduled weekend off check (paid holiday falling on weekend is NEVER penalized as missed weekend;
      // pre-join, post-exit, today, and future dates are NEVER flagged)
      let missedScheduledWeekend = false;
      if (
        !isExcludedFaultDay &&
        effectivePolicy.noWeekendOffCondition &&
        isWeekend &&
        !isPaidHolidayOffDay &&
        day.isScheduledDay &&
        day.workedMinutes === 0
      ) {
        if (!day.hasApprovedLeave || effectivePolicy.approvedLeaveOnScheduledWeekendLosesBonus) {
          missedScheduledWeekend = true;
          missedScheduledWeekendDates.push(dateIso);
        }
      }

      // Group contiguous days by (compensationId, isProbation) into salary segments
      const currentSeg = segmentAccumulators[segmentAccumulators.length - 1];
      const segCompId = comp?.id ?? null;
      if (
        currentSeg &&
        currentSeg.compensationId === segCompId &&
        currentSeg.isProbation === isProbation
      ) {
        currentSeg.toDate = dateIso;
        if (dayWorkUnits > 0) {
          currentSeg.workDays += 1;
        }
        currentSeg.workUnitsRaw += dayWorkUnits;
        currentSeg.hoursRaw += payableHours;
        currentSeg.rawAmount += dailyRawPay;
      } else {
        segmentAccumulators.push({
          id: `seg-${segmentAccumulators.length + 1}-${segCompId ?? 'none'}-${isProbation ? 'prob' : 'off'}`,
          compensationId: segCompId,
          fromDate: dateIso,
          toDate: dateIso,
          workDays: dayWorkUnits > 0 ? 1 : 0,
          workUnitsRaw: dayWorkUnits,
          hoursRaw: payableHours,
          hourlyRate: comp?.hourlyRate ?? 0,
          hoursPerWorkUnit: compHoursPerWorkUnit,
          seniorityAllowance: comp
            ? input.autoSeniorityAllowance !== undefined && input.autoSeniorityAllowance !== null
              ? input.autoSeniorityAllowance
              : effectivePolicy.seniorityAllowancePerYear > 0
                ? computeSeniorityFromPaidMonths({
                    joinDateIso: employee.joinDate,
                    targetDateIso: monthEndIso,
                    exitDateIso: employee.exitDate,
                    terminatedAtIso: employee.terminatedAt,
                    seniorityAllowancePerYear: effectivePolicy.seniorityAllowancePerYear,
                  }).seniorityAllowance
                : comp.seniorityAllowance
            : 0,
          responsibilityAllowance: comp?.responsibilityAllowance ?? 0,
          baseSalary: Math.round(compBaseSalary),
          totalBaseSalary: Math.round(compTotalBaseSalary),
          isProbation,
          probationRate: dayProbationRate,
          probationAppliesToAllowances: effectivePolicy.probationAppliesToAllowances,
          rawAmount: dailyRawPay,
        });
      }

      dailyBreakdown.push({
        date: dateIso,
        dayOfWeek,
        isWeekend,
        isHoliday,
        holidayName,
        holidayBonusPercent,
        isPaidHoliday: isPaidHolidayOffDay,
        holidayBonus: Math.round(dayHolidayBonusRaw),
        isScheduledDay: day.isScheduledDay,
        scheduleSource: day.scheduleSource,
        scheduleName: day.schedule?.name ?? null,
        scheduledMinutes: day.scheduledMinutes,
        regularWorkedMinutes: day.regularWorkedMinutes,
        roundedRegularMinutes,
        overtimeMinutes: day.overtimeMinutes,
        overtimeApprovedMinutes: day.overtimeApprovedMinutes,
        otMultiplier,
        regularHours: this.roundTo(regularHours, 2),
        overtimeHours: this.roundTo(overtimeHours, 2),
        overtimeWeightedHours: this.roundTo(overtimeWeightedHours, 2),
        payableHours: this.roundTo(payableHours, 2),
        workUnits: this.roundTo(dayWorkUnits, 4),
        isProbation,
        probationRate: dayProbationRate,
        compensationId: segCompId,
        hourlyRate: comp?.hourlyRate ?? 0,
        dailyPay: Math.round(dailyRawPay),
        lateMinutes: dayLateMinutes,
        effectiveLateMinutes: dayEffectiveLateMinutes,
        earlyLeaveMinutes: dayEarlyLeaveMinutes,
        effectiveEarlyLeaveMinutes: dayEffectiveEarlyLeaveMinutes,
        latePenalty: Math.round(dayLatePenalty),
        earlyLeavePenalty: Math.round(dayEarlyLeavePenalty),
        latePenaltyWaived: day.latePenaltyWaived,
        missingPunch: dayMissingPunch,
        missingPunchPenalty: Math.round(dayMissingPunchPenalty),
        hasApprovedLeave: day.hasApprovedLeave,
        leaveTypeName: day.leaveTypeName,
        leaveIsPaid: day.leaveIsPaid ?? null,
        hasPendingAttendance: dayHasPendingAttendance,
        attendanceId: day.attendanceId,
        attendanceApprovalStatus: day.attendanceApprovalStatus,
        countsAsFullTimeAttendanceDay,
        missedScheduledWeekend,
      });
    }

    const segments: PayslipSalarySegment[] = segmentAccumulators.map((seg) => ({
      id: seg.id,
      compensationId: seg.compensationId,
      fromDate: seg.fromDate,
      toDate: seg.toDate,
      workDays: seg.workDays,
      workUnits: this.roundTo(seg.workUnitsRaw, 4),
      hours: this.roundTo(seg.hoursRaw, 2),
      hourlyRate: seg.hourlyRate,
      hoursPerWorkUnit: seg.hoursPerWorkUnit,
      seniorityAllowance: seg.seniorityAllowance,
      responsibilityAllowance: seg.responsibilityAllowance,
      baseSalary: seg.baseSalary,
      totalBaseSalary: seg.totalBaseSalary,
      isProbation: seg.isProbation,
      probationRate: seg.probationRate,
      probationAppliesToAllowances: seg.probationAppliesToAllowances,
      amount: Math.round(seg.rawAmount),
    }));

    const latestComp = this.findEffectiveCompensation(sortedComps, monthEndIso);
    const hoursPerWorkUnit =
      input.fixedShiftHours && input.fixedShiftHours > 0
        ? input.fixedShiftHours
        : latestComp && latestComp.hoursPerWorkUnit > 0
          ? latestComp.hoursPerWorkUnit
          : defaultHoursPerWorkUnit;
    const hourlyRate = latestComp?.hourlyRate ?? 0;
    const baseSalary = Math.round(
      employee.employmentType === 'FULL_TIME' &&
        latestComp?.monthlySalary !== null &&
        latestComp?.monthlySalary !== undefined &&
        latestComp.monthlySalary > 0
        ? latestComp.monthlySalary
        : hourlyRate * hoursPerWorkUnit * standardWorkUnits,
    );
    const seniorityAllowance = latestComp
      ? input.autoSeniorityAllowance !== undefined && input.autoSeniorityAllowance !== null
        ? input.autoSeniorityAllowance
        : effectivePolicy.seniorityAllowancePerYear > 0
          ? computeSeniorityFromPaidMonths({
              joinDateIso: employee.joinDate,
              targetDateIso: monthEndIso,
              exitDateIso: employee.exitDate,
              terminatedAtIso: employee.terminatedAt,
              seniorityAllowancePerYear: effectivePolicy.seniorityAllowancePerYear,
            }).seniorityAllowance
          : latestComp.seniorityAllowance
      : 0;
    const responsibilityAllowance = latestComp?.responsibilityAllowance ?? 0;
    const totalBaseSalary = baseSalary + seniorityAllowance + responsibilityAllowance;

    const probationPay = Math.round(probationRawPay);
    const officialPay = Math.round(officialRawPay);
    const salaryByWorkUnits = probationPay + officialPay;

    // Attendance bonus calculation (branch-specific FT / PT policy)
    const attendanceBonusDetail = this.computeAttendanceBonus({
      employmentType: employee.employmentType,
      monthDays,
      fullTimeAttendedDays,
      totalActualWorkedMinutes,
      missedScheduledWeekendDates,
      policy: effectivePolicy,
    });

    // Reward-penalty GĐ2 totals (payrollAdjustment only)
    const rp: RewardPenaltyPayrollAdjustmentTotals = input.rewardPenalty ?? {
      pointBonus: 0,
      otherBonus: 0,
      workPenalty: 0,
      damageShipCompensation: 0,
      otherDeduction: 0,
      totalBonus: 0,
      totalPenalty: 0,
      netAdjustment: 0,
      lineCount: 0,
    };

    const manualMap = new Map<string, PayslipEngineInputOverride>(
      (input.manualInputs ?? []).map((item) => [item.fieldKey, item]),
    );
    const fieldSources: Partial<Record<string, PayslipFieldSource>> = {
      salaryByWorkUnits: 'AUTO',
      latePenalty: 'AUTO',
      missingPunchPenalty: 'AUTO',
      workPenalty: 'AUTO',
      workCompensationPenalty: 'AUTO',
      socialInsuranceDeduction: 'AUTO',
    };
    const manualReasons: Partial<Record<string, string>> = {};

    const resolveNumeric = (fieldKey: string, autoValue: number): number => {
      const override = manualMap.get(fieldKey);
      if (
        override &&
        (override.source === 'MANUAL' || override.source === 'API') &&
        override.numericValue !== null &&
        override.numericValue !== undefined &&
        Number.isFinite(override.numericValue)
      ) {
        fieldSources[fieldKey] = override.source;
        if (override.reason) {
          manualReasons[fieldKey] = override.reason;
        }
        return override.numericValue;
      }
      fieldSources[fieldKey] = 'AUTO';
      return autoValue;
    };

    const resolveLineItemField = (
      type: PayslipLineItemType,
      fieldKey: 'otherBonus' | 'otherDeduction' | 'advanceDeduction',
      autoValue: number,
    ): number => {
      const matching = (input.lineItems ?? []).filter(
        (item) => item.type === type && Number.isFinite(item.amount) && item.amount > 0,
      );
      if (matching.length > 0) {
        const lineItemsTotal = matching.reduce((sum, item) => sum + Math.round(item.amount), 0);
        const baseAuto = Number.isFinite(autoValue) ? Math.round(autoValue) : 0;
        fieldSources[fieldKey] = 'MANUAL';
        const summaryParts = matching
          .map((item) => {
            const trimmedReason = item.reason?.trim() ?? '';
            if (type === 'SALARY_ADVANCE') {
              if (item.advanceDate && trimmedReason) {
                return `${item.advanceDate}: ${trimmedReason}`;
              }
              if (item.advanceDate) {
                return `Ứng ngày ${item.advanceDate}`;
              }
              return trimmedReason;
            }
            return trimmedReason;
          })
          .filter((part) => part.length > 0);
        if (summaryParts.length > 0) {
          manualReasons[fieldKey] = summaryParts.join('; ');
        }
        return baseAuto + lineItemsTotal;
      }
      return resolveNumeric(fieldKey, autoValue);
    };

    const attendanceBonus = resolveNumeric('attendanceBonus', attendanceBonusDetail.autoAmount);
    const pointBonus = resolveNumeric('pointBonus', rp.pointBonus);
    const salesRevenue = resolveNumeric('salesRevenue', 0);
    const spaRevenue = resolveNumeric('spaRevenue', 0);
    const hotelBonus = resolveNumeric('hotelBonus', 0);
    const otherBonus = resolveLineItemField('OTHER_BONUS', 'otherBonus', rp.otherBonus);
    const otherDeduction = resolveLineItemField(
      'OTHER_PENALTY',
      'otherDeduction',
      rp.otherDeduction,
    );
    const advanceDeduction = resolveLineItemField('SALARY_ADVANCE', 'advanceDeduction', 0);
    const defaultPreviousBalance = input.autoPreviousBalance ?? input.autoPreviousDebt ?? 0;
    const previousDebt = normalizeSignedAmount(
      resolveNumeric(
        'previousDebt',
        Number.isFinite(defaultPreviousBalance) ? defaultPreviousBalance : 0,
      ),
    );

    const noteOverride = manualMap.get('note');
    let note: string | null = null;
    if (noteOverride && noteOverride.source === 'MANUAL') {
      note = noteOverride.textValue ?? null;
      fieldSources.note = 'MANUAL';
      if (noteOverride.reason) {
        manualReasons.note = noteOverride.reason;
      }
    }

    const salesBonusRate = latestComp?.salesBonusRate ?? 0;
    const salesBonus = Math.round((salesRevenue * salesBonusRate) / 100);
    const spaBonusRate = latestComp?.spaBonusRate ?? 0;
    const spaBonus = Math.round((spaRevenue * spaBonusRate) / 100);
    const holidayBonus = Math.round(holidayBonusRaw);
    fieldSources.holidayBonus = 'AUTO';

    const totalBonus = Math.round(
      attendanceBonus + holidayBonus + pointBonus + salesBonus + spaBonus + hotelBonus + otherBonus,
    );

    const bonusBreakdown: PayslipBonusBreakdownItem[] = [
      { code: 'ATTENDANCE_BONUS', label: 'Thưởng chuyên cần', amount: attendanceBonus },
      ...(holidayBonus > 0
        ? [{ code: 'HOLIDAY_BONUS' as const, label: 'Thưởng ngày lễ', amount: holidayBonus }]
        : []),
      { code: 'POINT_BONUS', label: 'Thưởng điểm', amount: pointBonus },
      { code: 'SALES_BONUS', label: 'Thưởng doanh số', amount: salesBonus },
      { code: 'SPA_BONUS', label: 'Thưởng SPA', amount: spaBonus },
      { code: 'HOTEL_BONUS', label: 'Thưởng Hotel', amount: hotelBonus },
      { code: 'OTHER_BONUS', label: 'Thưởng khác', amount: otherBonus },
    ];

    const rawGross = salaryByWorkUnits + totalBonus;
    const grossPay = this.applyRounding(
      rawGross,
      effectivePolicy.roundingUnit,
      effectivePolicy.roundingMode,
    );

    const socialInsuranceApplies = latestComp?.socialInsuranceApplies ?? false;
    const isProbationFullMonth = officialDateIso !== null && officialDateIso > monthEndIso;
    const exemptSocialInsuranceByProbation =
      effectivePolicy.socialInsuranceApplyProbation === false && isProbationFullMonth;
    const monthlyRegularHoursRounded = this.roundTo(regularHoursRaw, 2);
    const exemptSocialInsuranceByMinHours =
      employee.employmentType === 'PART_TIME' &&
      effectivePolicy.socialInsuranceMinMonthlyHours !== null &&
      effectivePolicy.socialInsuranceMinMonthlyHours > 0 &&
      monthlyRegularHoursRounded < effectivePolicy.socialInsuranceMinMonthlyHours;

    const socialInsuranceEligible =
      socialInsuranceApplies &&
      !exemptSocialInsuranceByProbation &&
      !exemptSocialInsuranceByMinHours;

    const siBaseRaw =
      effectivePolicy.socialInsuranceBaseMode === 'BASE_SALARY'
        ? baseSalary
        : effectivePolicy.socialInsuranceBaseMode === 'FIXED_AMOUNT'
          ? effectivePolicy.socialInsuranceFixedBase
          : (latestComp?.socialInsuranceSalary ?? 0);

    const socialInsuranceSalary = socialInsuranceEligible
      ? Math.round(Math.max(0, siBaseRaw))
      : effectivePolicy.socialInsuranceBaseMode === 'COMPENSATION_SI_SALARY'
        ? (latestComp?.socialInsuranceSalary ?? 0)
        : 0;
    const socialInsuranceRate = effectivePolicy.socialInsuranceEmployeeRate;
    const socialInsuranceDeduction = socialInsuranceEligible
      ? Math.round((Math.max(0, siBaseRaw) * socialInsuranceRate) / 100)
      : 0;
    const socialInsuranceEmployerAmount = socialInsuranceEligible
      ? Math.round((Math.max(0, siBaseRaw) * effectivePolicy.socialInsuranceEmployerRate) / 100)
      : 0;

    const latePenalty = Math.round(latePenaltyRaw);
    const earlyLeavePenalty = Math.round(earlyLeavePenaltyRaw);
    const missingPunchPenalty = Math.round(missingPunchPenaltyRaw);
    const workPenalty = Math.round(rp.workPenalty);
    const workCompensationPenalty = Math.round(rp.damageShipCompensation);

    // Signed `previousDebt` (`Nợ/Dư kỳ trước`):
    // - `< 0` (Nợ kỳ trước): adds |previousDebt| into `totalDeductions` and reduces `netPay`.
    // - `> 0` (Dư kỳ trước): keeps `totalDeductions >= 0` (never subtracts) and adds into `netPay`.
    const previousDebtDeduction = previousDebt < 0 ? Math.abs(previousDebt) : 0;
    const previousCreditCarryover = previousDebt > 0 ? previousDebt : 0;

    const totalDeductions = Math.round(
      latePenalty +
        earlyLeavePenalty +
        missingPunchPenalty +
        workPenalty +
        workCompensationPenalty +
        socialInsuranceDeduction +
        otherDeduction +
        advanceDeduction +
        previousDebtDeduction,
    );

    const deductionBreakdown: PayslipDeductionBreakdownItem[] = [
      { code: 'LATE_PENALTY', label: 'Phạt đi muộn', amount: latePenalty },
      ...(earlyLeavePenalty > 0
        ? [
            {
              code: 'EARLY_LEAVE_PENALTY' as const,
              label: 'Phạt về sớm',
              amount: earlyLeavePenalty,
            },
          ]
        : []),
      {
        code: 'MISSING_PUNCH_PENALTY',
        label: 'Phạt quên chấm công',
        amount: missingPunchPenalty,
      },
      { code: 'WORK_PENALTY', label: 'Phạt công việc', amount: workPenalty },
      {
        code: 'WORK_COMPENSATION_PENALTY',
        label: 'Đền hàng / đền ship',
        amount: workCompensationPenalty,
      },
      {
        code: 'SOCIAL_INSURANCE',
        label: 'Bảo hiểm xã hội',
        amount: socialInsuranceDeduction,
      },
      { code: 'OTHER_DEDUCTION', label: 'Trừ khác', amount: otherDeduction },
      {
        code: 'ADVANCE_DEDUCTION',
        label: 'Trừ tạm ứng',
        amount: advanceDeduction,
      },
      ...(previousDebtDeduction > 0
        ? [
            {
              code: 'PREVIOUS_DEBT' as const,
              label: 'Nợ kỳ trước',
              amount: previousDebtDeduction,
            },
          ]
        : []),
    ];

    // Allowed to be negative (< 0); unpaid/underpaid or negative remainder carries over next month
    const netPay = Math.round(grossPay - totalDeductions + previousCreditCarryover);

    // Assemble warnings
    const warnings: PayslipWarning[] = [];
    if (!latestComp) {
      if (eligibleFaultDaysCount > 0) {
        warnings.push({
          code: 'MISSING_COMPENSATION',
          message: 'Nhân viên chưa có hồ sơ lương có hiệu lực trong tháng này',
          count: missingCompDates.length,
        });
      }
    } else if (missingCompDates.length > 0) {
      warnings.push({
        code: 'MISSING_COMPENSATION',
        message: `Thiếu hồ sơ lương có hiệu lực ở ${missingCompDates.length} ngày trong tháng`,
        dates: missingCompDates,
        count: missingCompDates.length,
      });
    }

    if (pendingAttendanceDates.length > 0) {
      warnings.push({
        code: 'PENDING_ATTENDANCE',
        message: `Còn ${pendingAttendanceDates.length} ngày chấm công đang chờ duyệt (chưa tính vào công)`,
        dates: pendingAttendanceDates,
        count: pendingAttendanceDates.length,
      });
    }

    if (missingPunchDates.length > 0) {
      warnings.push({
        code: 'MISSING_PUNCH',
        message: `Phát hiện ${missingPunchDates.length} ngày quên chấm công`,
        dates: missingPunchDates,
        count: missingPunchDates.length,
      });
    }

    if (netPay < 0) {
      warnings.push({
        code: 'NEGATIVE_NET_PAY',
        message: `Thực nhận âm (${formatVndAmount(netPay)}) — sẽ ghi nợ sang kỳ lương tháng sau`,
      });
    }

    const effectiveSlices = [...effectiveSliceMap.values()].sort((a, b) =>
      a.effectiveFrom.localeCompare(b.effectiveFrom),
    );

    const gracePoolSummary: GracePoolSummary = latestGracePoolSummary ?? {
      mode: effectivePolicy.graceMode,
      poolMinutes:
        effectivePolicy.graceMode === 'MONTHLY_POOL' ? effectivePolicy.monthlyGracePoolMinutes : 0,
      usedMinutes: 0,
      remainingMinutes:
        effectivePolicy.graceMode === 'MONTHLY_POOL' ? effectivePolicy.monthlyGracePoolMinutes : 0,
      includesEarlyLeave: effectivePolicy.monthlyGraceIncludesEarlyLeave,
    };

    const policySnapshot: PayslipPolicySnapshot = {
      employmentType: employee.employmentType,
      standardWorkWeekdays,
      weekendDays,
      policy: {
        workUnitMode: effectivePolicy.workUnitMode,
        standardHoursPerDay: effectivePolicy.standardHoursPerDay,
        minBillableMinutesPerShift: effectivePolicy.minBillableMinutesPerShift,
        graceMode: effectivePolicy.graceMode,
        graceExcessRule: effectivePolicy.graceExcessRule,
        lateGraceMinutesPerShift: effectivePolicy.lateGraceMinutesPerShift,
        earlyLeaveGraceMinutesPerShift: effectivePolicy.earlyLeaveGraceMinutesPerShift,
        monthlyGracePoolMinutes: effectivePolicy.monthlyGracePoolMinutes,
        monthlyGraceIncludesEarlyLeave: effectivePolicy.monthlyGraceIncludesEarlyLeave,
        workRoundingStepMinutes: effectivePolicy.workRoundingStepMinutes,
        workRoundingMode: effectivePolicy.workRoundingMode,
        overtimeTriggerMinutes: effectivePolicy.overtimeTriggerMinutes,
        weekdayOtMultiplier: effectivePolicy.weekdayOtMultiplier,
        weekendOtMultiplier: effectivePolicy.weekendOtMultiplier,
        holidayOtMultiplier: effectivePolicy.holidayOtMultiplier,
        roundingUnit: effectivePolicy.roundingUnit,
        roundingMode: effectivePolicy.roundingMode,
        probationRate: effectivePolicy.probationRate,
        probationAppliesToAllowances: effectivePolicy.probationAppliesToAllowances,
        attendanceBonusAmount: effectivePolicy.attendanceBonusAmount,
        allowedOffDaysPerMonth: effectivePolicy.allowedOffDaysPerMonth,
        minShiftRatioForAttendanceDay: effectivePolicy.minShiftRatioForAttendanceDay,
        minMonthlyHoursForBonus: effectivePolicy.minMonthlyHoursForBonus,
        noWeekendOffCondition: effectivePolicy.noWeekendOffCondition,
        approvedLeaveOnScheduledWeekendLosesBonus:
          effectivePolicy.approvedLeaveOnScheduledWeekendLosesBonus,
        socialInsuranceDefaultEnabled: effectivePolicy.socialInsuranceDefaultEnabled,
        socialInsuranceEmployeeRate: effectivePolicy.socialInsuranceEmployeeRate,
        socialInsuranceEmployerRate: effectivePolicy.socialInsuranceEmployerRate,
        socialInsuranceBaseMode: effectivePolicy.socialInsuranceBaseMode,
        socialInsuranceFixedBase: effectivePolicy.socialInsuranceFixedBase,
        socialInsuranceApplyProbation: effectivePolicy.socialInsuranceApplyProbation,
        socialInsuranceMinMonthlyHours: effectivePolicy.socialInsuranceMinMonthlyHours,
        latePenaltyMode: effectivePolicy.latePenaltyMode,
        latePenaltyAmount: effectivePolicy.latePenaltyAmount,
        latePenaltyMaxPerShift: effectivePolicy.latePenaltyMaxPerShift,
        earlyLeavePenaltyMode: effectivePolicy.earlyLeavePenaltyMode,
        earlyLeavePenaltyAmount: effectivePolicy.earlyLeavePenaltyAmount,
        earlyLeavePenaltyMaxPerShift: effectivePolicy.earlyLeavePenaltyMaxPerShift,
        missingPunchPenalty: effectivePolicy.missingPunchPenalty,
        freeMissingPunchesPerMonth: effectivePolicy.freeMissingPunchesPerMonth,
      },
      holidays: [...holidayByDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    };

    return {
      idLabel,
      payrollMonth: input.payrollMonth,
      employeeId: employee.id,
      branchId: employee.primaryBranchId,
      employeeNoSnapshot: employee.employeeNo,
      fullNameSnapshot: employee.fullName,
      employmentTypeSnapshot: employee.employmentType,
      branchNameSnapshot: employee.primaryBranchName,

      hoursPerWorkUnit,
      standardWorkUnits,
      regularHours: this.roundTo(regularHoursRaw, 2),
      overtimeHours: this.roundTo(overtimeHoursRaw, 2),
      overtimeWeightedHours: this.roundTo(overtimeWeightedHoursRaw, 2),
      totalHours: this.roundTo(totalPayableHoursRaw, 2),
      actualWorkUnits: this.roundTo(actualWorkUnitsRaw, 4),
      probationDays,
      probationWorkUnits: this.roundTo(probationWorkUnitsRaw, 4),
      probationHours: this.roundTo(probationHoursRaw, 2),
      officialDays,
      officialWorkUnits: this.roundTo(officialWorkUnitsRaw, 4),
      officialHours: this.roundTo(officialHoursRaw, 2),
      probationRate: effectivePolicy.probationRate,
      probationPay,
      officialPay,

      hourlyRate,
      baseSalary,
      seniorityAllowance,
      responsibilityAllowance,
      totalBaseSalary,
      salaryByWorkUnits,

      attendanceBonus,
      attendanceBonusDetail,
      holidayBonus,
      pointBonus,
      salesRevenue,
      salesBonusRate,
      salesBonus,
      spaRevenue,
      spaBonusRate,
      spaBonus,
      hotelBonus,
      otherBonus,
      totalBonus,
      bonusBreakdown,
      grossPay,

      lateMinutes,
      latePenalty,
      earlyLeaveMinutes,
      earlyLeavePenalty,
      missingPunchCount,
      missingPunchPenalty,
      workPenalty,
      workCompensationPenalty,
      socialInsuranceApplies,
      socialInsuranceSalary,
      socialInsuranceRate,
      socialInsuranceDeduction,
      socialInsuranceEmployerAmount,
      otherDeduction,
      advanceDeduction,
      previousDebt,
      previousBalance: previousDebt,
      totalDeductions,
      deductionBreakdown,

      netPay,
      note,

      segments,
      compensationSnapshot: {
        latest: latestComp,
        effectiveSlices,
        segments,
      },
      dailyBreakdown,
      warnings,
      gracePoolSummary,
      policySnapshot,
      fieldSources,
      manualReasons,
    };
  }

  private computeAttendanceBonus(params: {
    employmentType: 'FULL_TIME' | 'PART_TIME';
    monthDays: number;
    fullTimeAttendedDays: number;
    totalActualWorkedMinutes: number;
    missedScheduledWeekendDates: string[];
    policy: ResolvedEmploymentTypePolicy;
  }): PayslipAttendanceBonusDetail {
    const {
      employmentType,
      monthDays,
      fullTimeAttendedDays,
      totalActualWorkedMinutes,
      missedScheduledWeekendDates,
      policy,
    } = params;

    const weekendRulePassed =
      !policy.noWeekendOffCondition || missedScheduledWeekendDates.length === 0;

    if (employmentType === 'PART_TIME') {
      const actualHours = this.roundTo(totalActualWorkedMinutes / 60, 2);
      const targetHoursRaw =
        policy.minMonthlyHoursForBonus !== null && policy.minMonthlyHoursForBonus > 0
          ? policy.minMonthlyHoursForBonus
          : monthDays * policy.standardHoursPerDay;
      const targetHours = this.roundTo(targetHoursRaw, 2);
      const meetsQuota = actualHours >= targetHours;
      const achieved = meetsQuota && weekendRulePassed;
      const autoAmount = achieved ? policy.attendanceBonusAmount : 0;

      const reasons: string[] = [];
      if (!meetsQuota) {
        reasons.push(`Chưa đủ tổng giờ chuẩn Part-time (${actualHours}/${targetHours} giờ)`);
      }
      if (!weekendRulePassed) {
        reasons.push(
          `Nghỉ ${missedScheduledWeekendDates.length} ngày thứ 7/Chủ nhật được xếp ca (${missedScheduledWeekendDates.join(', ')})`,
        );
      }

      return {
        achieved,
        actualValue: actualHours,
        targetValue: targetHours,
        unit: 'giờ',
        weekendRulePassed,
        missedScheduledWeekendDates,
        reason: achieved
          ? `Đạt chuyên cần Part-time (${actualHours}/${targetHours} giờ)${policy.noWeekendOffCondition ? ' và không nghỉ thứ 7, Chủ nhật được xếp ca' : ''}.`
          : `${reasons.join('; ')}.`,
        autoAmount,
      };
    }

    const targetDays = Math.max(0, monthDays - policy.allowedOffDaysPerMonth);
    const offDays = Math.max(0, monthDays - fullTimeAttendedDays);
    const meetsQuota = offDays <= policy.allowedOffDaysPerMonth;
    const achieved = meetsQuota && weekendRulePassed;
    const autoAmount = achieved ? policy.attendanceBonusAmount : 0;

    const reasons: string[] = [];
    if (!meetsQuota) {
      reasons.push(
        `Chưa đủ ngày công chuyên cần (${fullTimeAttendedDays}/${targetDays} ngày, nghỉ ${offDays} > ${policy.allowedOffDaysPerMonth} ngày cho phép)`,
      );
    }
    if (!weekendRulePassed) {
      reasons.push(
        `Nghỉ ${missedScheduledWeekendDates.length} ngày thứ 7/Chủ nhật được xếp ca (${missedScheduledWeekendDates.join(', ')})`,
      );
    }

    return {
      achieved,
      actualValue: fullTimeAttendedDays,
      targetValue: targetDays,
      unit: 'ngày',
      weekendRulePassed,
      missedScheduledWeekendDates,
      reason: achieved
        ? `Đạt chuyên cần (${fullTimeAttendedDays}/${targetDays} ngày)${policy.noWeekendOffCondition ? ' và không nghỉ thứ 7, Chủ nhật được xếp ca' : ''}.`
        : `${reasons.join('; ')}.`,
      autoAmount,
    };
  }

  private resolveOfficialDateIso(
    joinDateIso: string,
    probationDays: number,
    officialDateIso: string | null,
    workStatus: string,
  ): string | null {
    if (officialDateIso) return officialDateIso;
    if (workStatus !== 'PROBATION') return null;
    const safeDays = Math.max(0, Math.floor(probationDays || 0));
    const start = workDateFromIsoDate(joinDateIso);
    start.setUTCDate(start.getUTCDate() + safeDays);
    return this.isoDayFromDate(start);
  }

  private findEffectiveCompensation(
    sortedAscending: PayslipEngineCompensationInput[],
    dateIso: string,
  ): PayslipEngineCompensationInput | null {
    let matched: PayslipEngineCompensationInput | null = null;
    for (const comp of sortedAscending) {
      if (comp.effectiveFrom <= dateIso) {
        matched = comp;
      } else {
        break;
      }
    }
    return matched;
  }

  private applyRounding(
    value: number,
    roundingUnit: number,
    roundingMode: PayrollRoundingMode,
  ): number {
    const unit = Number.isInteger(roundingUnit) && roundingUnit > 1 ? roundingUnit : 1;
    if (unit === 1) return Math.round(value);
    const ratio = value / unit;
    if (roundingMode === 'UP') return Math.ceil(ratio) * unit;
    if (roundingMode === 'DOWN') return Math.floor(ratio) * unit;
    return Math.round(ratio) * unit;
  }

  private assertValidPayrollMonth(payrollMonth: string): void {
    if (!PAYROLL_MONTH_REGEX.test(payrollMonth)) {
      throw new BadRequestException('payrollMonth phải có định dạng YYYY-MM');
    }
  }

  private getMonthBoundaries(payrollMonth: string): {
    year: number;
    month: number;
    monthDays: number;
    monthStartIso: string;
    monthEndIso: string;
    previousMonth: string;
    allDateIsos: string[];
  } {
    const [year, month] = payrollMonth.split('-').map(Number);
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const monthStr = String(month).padStart(2, '0');
    const monthStartIso = `${year}-${monthStr}-01`;
    const monthEndIso = `${year}-${monthStr}-${String(monthDays).padStart(2, '0')}`;

    const prevDate = new Date(Date.UTC(year, month - 2, 1));
    const previousMonth = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;

    const allDateIsos: string[] = [];
    for (let day = 1; day <= monthDays; day++) {
      allDateIsos.push(`${year}-${monthStr}-${String(day).padStart(2, '0')}`);
    }

    return {
      year,
      month,
      monthDays,
      monthStartIso,
      monthEndIso,
      previousMonth,
      allDateIsos,
    };
  }

  private shortMonthCode(payrollMonth: string): string {
    const [year, month] = payrollMonth.split('-');
    return `${year.slice(-2)}${month}`;
  }

  private isoDayFromDate(value: Date): string {
    return value.toISOString().slice(0, 10);
  }

  private roundTo(value: number, decimals: number): number {
    const factor = 10 ** decimals;
    return Math.round((value + Number.EPSILON) * factor) / factor;
  }
}
