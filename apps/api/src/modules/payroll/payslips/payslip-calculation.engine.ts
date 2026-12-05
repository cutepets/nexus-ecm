import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/prisma/prisma.service';
import { workDateFromIsoDate } from '../../../common/utils/company-time';
import { RewardPenaltyService } from '../reward-penalty/reward-penalty.service';
import { PayrollSettingsService } from '../settings/payroll-settings.service';
import { DailyAttendanceCalculator } from './daily-attendance.calculator';
import {
  computePreviousPeriodCarryover,
  normalizeSignedAmount,
} from './payslip-carryover.util';
import {
  DailyAttendanceDayResult,
  PayrollRoundingMode,
  PayslipAttendanceBonusDetail,
  PayslipCalculationInput,
  PayslipCalculationResult,
  PayslipCompensationSliceSnapshot,
  PayslipDailyBreakdownItem,
  PayslipEngineCompensationInput,
  PayslipEngineInputOverride,
  PayslipEngineLineItemInput,
  PayslipFieldSource,
  PayslipLineItemType,
  PayslipSalarySegment,
  PayslipWarning,
  RewardPenaltyPayrollAdjustmentTotals,
} from './payslip-engine.types';

const PAYROLL_MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

export interface CalculateForEmployeeMonthOptions {
  payslipId?: string;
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
    const { monthStartIso, monthEndIso, previousMonth } =
      this.getMonthBoundaries(payrollMonth);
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
        primaryBranchId: true,
        primaryBranch: { select: { id: true, name: true } },
      },
    });
    if (!employee) {
      throw new NotFoundException('Không tìm thấy nhân viên để tính phiếu lương');
    }

    const [
      settings,
      compensations,
      dailyMap,
      rewardPenaltySummary,
      existingPayslip,
      previousPayslip,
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

    const lineItems: PayslipEngineLineItemInput[] =
      options?.lineItemsOverride ??
      (existingPayslip?.lineItems ?? []).map((item) => ({
        id: item.id,
        type: item.type,
        amount: Number(item.amount),
        reason: item.reason ?? null,
        advanceDate: item.advanceDate
          ? this.isoDayFromDate(item.advanceDate)
          : null,
        sortOrder: item.sortOrder,
      }));

    const autoPreviousBalance = computePreviousPeriodCarryover(previousPayslip);

    const rpItem = rewardPenaltySummary.items.find(
      (item) => item.employeeId === employeeId,
    );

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
        officialDate: employee.officialDate
          ? this.isoDayFromDate(employee.officialDate)
          : null,
        primaryBranchId: employee.primaryBranchId,
        primaryBranchName: employee.primaryBranch?.name ?? null,
      },
      settings,
      compensations: compensations.map((comp) => ({
        id: comp.id,
        effectiveFrom: this.isoDayFromDate(comp.effectiveFrom),
        hourlyRate: Number(comp.hourlyRate),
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
      autoPreviousDebt: autoPreviousBalance,
      autoPreviousBalance,
    });
  }

  /**
   * Pure, deterministic calculation function (no DB I/O).
   */
  calculate(input: PayslipCalculationInput): PayslipCalculationResult {
    this.assertValidPayrollMonth(input.payrollMonth);

    const { employee, settings } = input;
    const { monthDays, monthEndIso, allDateIsos } = this.getMonthBoundaries(
      input.payrollMonth,
    );
    const standardWorkUnits = monthDays;
    const idLabel = `${this.shortMonthCode(input.payrollMonth)}.${employee.employeeNo}`;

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
      settings.defaultHoursPerWorkUnit > 0 ? settings.defaultHoursPerWorkUnit : 5;

    let regularHoursRaw = 0;
    let overtimeHoursRaw = 0;
    let overtimeWeightedHoursRaw = 0;
    let totalPayableHoursRaw = 0;
    let totalActualWorkedMinutes = 0;
    let actualWorkUnitsRaw = 0;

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
    let missingPunchCount = 0;
    let missingPunchPenaltyRaw = 0;

    let fullTimeAttendedDays = 0;
    const missedScheduledWeekendDates: string[] = [];
    const missingCompDates: string[] = [];
    const pendingAttendanceDates: string[] = [];
    const missingPunchDates: string[] = [];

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
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      const day: DailyAttendanceDayResult = dayMap.get(dateIso) ?? {
        employeeId: employee.id,
        workDate,
        date: dateIso,
        dayOfWeek,
        isWeekend,
        isScheduledDay: false,
        scheduleSource: null,
        schedule: null,
        scheduledMinutes: 0,
        regularWorkedMinutes: 0,
        overtimeMinutes: 0,
        overtimeApprovedMinutes: 0,
        workedMinutes: 0,
        roundedWorkMinutes: 0,
        timesheetWorkUnits: 0,
        lateMinutes: 0,
        earlyLeaveMinutes: 0,
        latePenalty: 0,
        latePenaltyWaived: false,
        missingPunch: false,
        missingPunchPenalty: 0,
        hasApprovedLeave: false,
        leaveRequestId: null,
        leaveTypeName: null,
        attendanceId: null,
        approvedAttendanceId: null,
        attendanceApprovalStatus: null,
        hasPendingAttendance: false,
        pendingAttendanceId: null,
      };

      const comp = this.findEffectiveCompensation(sortedComps, dateIso);
      if (comp) {
        effectiveSliceMap.set(comp.id, comp);
      } else {
        missingCompDates.push(dateIso);
      }

      if (day.hasPendingAttendance) {
        pendingAttendanceDates.push(dateIso);
      }
      if (day.missingPunch) {
        missingPunchCount += 1;
        missingPunchDates.push(dateIso);
      }

      const isProbation = officialDateIso !== null && dateIso < officialDateIso;
      const dayProbationRate = isProbation ? settings.probationRate : 100;
      const compHoursPerWorkUnit =
        comp && comp.hoursPerWorkUnit > 0
          ? comp.hoursPerWorkUnit
          : defaultHoursPerWorkUnit;

      // OT multiplier strictly from payroll_settings (holiday multiplier deferred per P2 decision #3)
      const otMultiplier = day.isWeekend
        ? settings.weekendOtMultiplier
        : settings.weekdayOtMultiplier;

      const regularHours = day.regularWorkedMinutes / 60;
      const overtimeHours = day.overtimeApprovedMinutes / 60;
      const overtimeWeightedHours = overtimeHours * otMultiplier;
      const payableHours = regularHours + overtimeWeightedHours;
      const dayWorkUnits =
        compHoursPerWorkUnit > 0 ? payableHours / compHoursPerWorkUnit : 0;

      let compBaseSalary = 0;
      let compTotalBaseSalary = 0;
      let dailyRawPay = 0;

      if (comp) {
        compBaseSalary = comp.hourlyRate * comp.hoursPerWorkUnit * standardWorkUnits;
        const allowances = comp.seniorityAllowance + comp.responsibilityAllowance;
        compTotalBaseSalary = compBaseSalary + allowances;

        const rateFactor = isProbation ? settings.probationRate / 100 : 1;
        const effectiveMonthlyBase =
          isProbation && !settings.probationAppliesToAllowances
            ? compBaseSalary * rateFactor + allowances
            : compTotalBaseSalary * rateFactor;

        dailyRawPay = (effectiveMonthlyBase / standardWorkUnits) * dayWorkUnits;
      }

      regularHoursRaw += regularHours;
      overtimeHoursRaw += overtimeHours;
      overtimeWeightedHoursRaw += overtimeWeightedHours;
      totalPayableHoursRaw += payableHours;
      totalActualWorkedMinutes += day.workedMinutes;
      actualWorkUnitsRaw += dayWorkUnits;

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

      lateMinutes += day.lateMinutes;
      latePenaltyRaw += day.latePenalty;
      missingPunchPenaltyRaw += day.missingPunchPenalty;

      // Full-time attendance day check (threshold ratio default 0.5 of shift)
      const minRatio = settings.fullTimeMinShiftRatioForAttendanceDay;
      let countsAsFullTimeAttendanceDay = false;
      if (day.isScheduledDay && day.scheduledMinutes > 0) {
        countsAsFullTimeAttendanceDay =
          day.workedMinutes >= day.scheduledMinutes * minRatio;
      } else if (!day.isScheduledDay && day.workedMinutes > 0) {
        countsAsFullTimeAttendanceDay =
          day.workedMinutes >= compHoursPerWorkUnit * 60 * minRatio;
      }
      if (countsAsFullTimeAttendanceDay) {
        fullTimeAttendedDays += 1;
      }

      // Scheduled weekend off check
      let missedScheduledWeekend = false;
      if (
        settings.noWeekendOffCondition &&
        day.isWeekend &&
        day.isScheduledDay &&
        day.workedMinutes === 0
      ) {
        if (
          !day.hasApprovedLeave ||
          settings.approvedLeaveOnScheduledWeekendLosesBonus
        ) {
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
          seniorityAllowance: comp?.seniorityAllowance ?? 0,
          responsibilityAllowance: comp?.responsibilityAllowance ?? 0,
          baseSalary: Math.round(compBaseSalary),
          totalBaseSalary: Math.round(compTotalBaseSalary),
          isProbation,
          probationRate: dayProbationRate,
          probationAppliesToAllowances: settings.probationAppliesToAllowances,
          rawAmount: dailyRawPay,
        });
      }

      dailyBreakdown.push({
        date: dateIso,
        dayOfWeek,
        isWeekend,
        isScheduledDay: day.isScheduledDay,
        scheduleSource: day.scheduleSource,
        scheduleName: day.schedule?.name ?? null,
        scheduledMinutes: day.scheduledMinutes,
        regularWorkedMinutes: day.regularWorkedMinutes,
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
        lateMinutes: day.lateMinutes,
        latePenalty: Math.round(day.latePenalty),
        latePenaltyWaived: day.latePenaltyWaived,
        missingPunch: day.missingPunch,
        missingPunchPenalty: Math.round(day.missingPunchPenalty),
        hasApprovedLeave: day.hasApprovedLeave,
        leaveTypeName: day.leaveTypeName,
        hasPendingAttendance: day.hasPendingAttendance,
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
      latestComp && latestComp.hoursPerWorkUnit > 0
        ? latestComp.hoursPerWorkUnit
        : defaultHoursPerWorkUnit;
    const hourlyRate = latestComp?.hourlyRate ?? 0;
    const baseSalary = Math.round(hourlyRate * hoursPerWorkUnit * standardWorkUnits);
    const seniorityAllowance = latestComp?.seniorityAllowance ?? 0;
    const responsibilityAllowance = latestComp?.responsibilityAllowance ?? 0;
    const totalBaseSalary = baseSalary + seniorityAllowance + responsibilityAllowance;

    const probationPay = Math.round(probationRawPay);
    const officialPay = Math.round(officialRawPay);
    const salaryByWorkUnits = probationPay + officialPay;

    // Attendance bonus calculation
    const attendanceBonusDetail = this.computeAttendanceBonus({
      employmentType: employee.employmentType,
      monthDays,
      fullTimeAttendedDays,
      totalActualWorkedMinutes,
      missedScheduledWeekendDates,
      settings,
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
        const lineItemsTotal = matching.reduce(
          (sum, item) => sum + Math.round(item.amount),
          0,
        );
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

    const attendanceBonus = resolveNumeric(
      'attendanceBonus',
      attendanceBonusDetail.autoAmount,
    );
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
    const advanceDeduction = resolveLineItemField(
      'SALARY_ADVANCE',
      'advanceDeduction',
      0,
    );
    const defaultPreviousBalance =
      input.autoPreviousBalance ?? input.autoPreviousDebt ?? 0;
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

    const totalBonus = Math.round(
      attendanceBonus +
        pointBonus +
        salesBonus +
        spaBonus +
        hotelBonus +
        otherBonus,
    );

    const rawGross = salaryByWorkUnits + totalBonus;
    const grossPay = this.applyRounding(
      rawGross,
      settings.roundingUnit,
      settings.roundingMode,
    );

    const socialInsuranceApplies = latestComp?.socialInsuranceApplies ?? false;
    const socialInsuranceSalary = latestComp?.socialInsuranceSalary ?? 0;
    const socialInsuranceRate = settings.socialInsuranceRate;
    const socialInsuranceDeduction = socialInsuranceApplies
      ? Math.round((socialInsuranceSalary * socialInsuranceRate) / 100)
      : 0;

    const latePenalty = Math.round(latePenaltyRaw);
    const missingPunchPenalty = Math.round(missingPunchPenaltyRaw);
    const workPenalty = Math.round(rp.workPenalty);
    const workCompensationPenalty = Math.round(rp.damageShipCompensation);

    // Signed `previousDebt` (`Nợ/Dư kỳ trước`):
    // - `< 0` (Nợ kỳ trước): adds |previousDebt| into `totalDeductions` and reduces `netPay`.
    // - `> 0` (Dư kỳ trước): keeps `totalDeductions >= 0` (never subtracts) and adds into `netPay`.
    const previousDebtDeduction =
      previousDebt < 0 ? Math.abs(previousDebt) : 0;
    const previousCreditCarryover = previousDebt > 0 ? previousDebt : 0;

    const totalDeductions = Math.round(
      latePenalty +
        missingPunchPenalty +
        workPenalty +
        workCompensationPenalty +
        socialInsuranceDeduction +
        otherDeduction +
        advanceDeduction +
        previousDebtDeduction,
    );

    // Allowed to be negative (< 0); unpaid/underpaid or negative remainder carries over next month
    const netPay = Math.round(
      grossPay - totalDeductions + previousCreditCarryover,
    );

    // Assemble warnings
    const warnings: PayslipWarning[] = [];
    if (!latestComp) {
      warnings.push({
        code: 'MISSING_COMPENSATION',
        message: 'Nhân viên chưa có hồ sơ lương có hiệu lực trong tháng này',
        count: missingCompDates.length,
      });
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
        message: `Thực nhận âm (${netPay}đ) — sẽ ghi nợ sang kỳ lương tháng sau`,
      });
    }

    const effectiveSlices = [...effectiveSliceMap.values()].sort((a, b) =>
      a.effectiveFrom.localeCompare(b.effectiveFrom),
    );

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
      probationRate: settings.probationRate,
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
      grossPay,

      lateMinutes,
      latePenalty,
      missingPunchCount,
      missingPunchPenalty,
      workPenalty,
      workCompensationPenalty,
      socialInsuranceApplies,
      socialInsuranceSalary,
      socialInsuranceRate,
      socialInsuranceDeduction,
      otherDeduction,
      advanceDeduction,
      previousDebt,
      previousBalance: previousDebt,
      totalDeductions,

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
    settings: PayslipCalculationInput['settings'];
  }): PayslipAttendanceBonusDetail {
    const {
      employmentType,
      monthDays,
      fullTimeAttendedDays,
      totalActualWorkedMinutes,
      missedScheduledWeekendDates,
      settings,
    } = params;

    const weekendRulePassed =
      !settings.noWeekendOffCondition || missedScheduledWeekendDates.length === 0;

    if (employmentType === 'PART_TIME') {
      const actualHours = this.roundTo(totalActualWorkedMinutes / 60, 2);
      const targetHours = this.roundTo(
        monthDays * settings.partTimeStandardHoursPerDay,
        2,
      );
      const meetsQuota = actualHours >= targetHours;
      const achieved = meetsQuota && weekendRulePassed;
      const autoAmount = achieved ? settings.partTimeAttendanceBonus : 0;

      const reasons: string[] = [];
      if (!meetsQuota) {
        reasons.push(
          `Chưa đủ tổng giờ chuẩn Part-time (${actualHours}/${targetHours} giờ)`,
        );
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
          ? `Đạt chuyên cần Part-time (${actualHours}/${targetHours} giờ)${settings.noWeekendOffCondition ? ' và không nghỉ thứ 7, Chủ nhật được xếp ca' : ''}.`
          : `${reasons.join('; ')}.`,
        autoAmount,
      };
    }

    const targetDays = Math.max(0, monthDays - settings.fullTimeAllowedOffDays);
    const offDays = Math.max(0, monthDays - fullTimeAttendedDays);
    const meetsQuota = offDays <= settings.fullTimeAllowedOffDays;
    const achieved = meetsQuota && weekendRulePassed;
    const autoAmount = achieved ? settings.fullTimeAttendanceBonus : 0;

    const reasons: string[] = [];
    if (!meetsQuota) {
      reasons.push(
        `Chưa đủ ngày công chuyên cần (${fullTimeAttendedDays}/${targetDays} ngày, nghỉ ${offDays} > ${settings.fullTimeAllowedOffDays} ngày cho phép)`,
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
        ? `Đạt chuyên cần (${fullTimeAttendedDays}/${targetDays} ngày)${settings.noWeekendOffCondition ? ' và không nghỉ thứ 7, Chủ nhật được xếp ca' : ''}.`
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
