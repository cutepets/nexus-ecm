export type WorkUnitMode = 'DAILY' | 'HOURLY';
export type GracePeriodMode = 'PER_SHIFT' | 'MONTHLY_POOL';
export type GraceExcessRule = 'EXCESS_ONLY' | 'FULL_MINUTES';
export type WorkRoundingStepMinutes = 0 | 5 | 10 | 15 | 30 | 60;
export type PayrollRoundingMode = 'NEAREST' | 'UP' | 'DOWN';
export type PenaltyCalculationMode = 'PER_MINUTE' | 'FIXED_PER_OCCURRENCE';
export type SocialInsuranceBaseMode =
  | 'COMPENSATION_SI_SALARY'
  | 'BASE_SALARY'
  | 'FIXED_AMOUNT';

export interface GracePoolSummary {
  mode: GracePeriodMode;
  poolMinutes: number;
  usedMinutes: number;
  remainingMinutes: number;
  includesEarlyLeave: boolean;
}

export type PayslipBonusBreakdownCode =
  | 'ATTENDANCE_BONUS'
  | 'HOLIDAY_BONUS'
  | 'POINT_BONUS'
  | 'SALES_BONUS'
  | 'SPA_BONUS'
  | 'HOTEL_BONUS'
  | 'OTHER_BONUS';

export interface PayslipBonusBreakdownItem {
  code: PayslipBonusBreakdownCode;
  label: string;
  amount: number;
}

export type PayslipDeductionBreakdownCode =
  | 'LATE_PENALTY'
  | 'EARLY_LEAVE_PENALTY'
  | 'MISSING_PUNCH_PENALTY'
  | 'WORK_PENALTY'
  | 'WORK_COMPENSATION_PENALTY'
  | 'SOCIAL_INSURANCE'
  | 'OTHER_DEDUCTION'
  | 'ADVANCE_DEDUCTION'
  | 'PREVIOUS_DEBT';

export interface PayslipDeductionBreakdownItem {
  code: PayslipDeductionBreakdownCode;
  label: string;
  amount: number;
}

export interface PayslipHolidaySnapshotItem {
  date: string;
  name: string;
  bonusPercent: number;
  isPaidForFullTime: boolean;
  isPaidForPartTime: boolean;
}

export interface PayslipPolicySnapshot {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  standardWorkWeekdays: number[];
  weekendDays: number[];
  policy: {
    workUnitMode: WorkUnitMode;
    standardHoursPerDay: number;
    minBillableMinutesPerShift: number;
    graceMode: GracePeriodMode;
    graceExcessRule: GraceExcessRule;
    lateGraceMinutesPerShift: number;
    earlyLeaveGraceMinutesPerShift: number;
    monthlyGracePoolMinutes: number;
    monthlyGraceIncludesEarlyLeave: boolean;
    workRoundingStepMinutes: number;
    workRoundingMode: PayrollRoundingMode;
    overtimeTriggerMinutes: number;
    weekdayOtMultiplier: number;
    weekendOtMultiplier: number;
    holidayOtMultiplier: number;
    roundingUnit: number;
    roundingMode: PayrollRoundingMode;
    probationRate: number;
    probationAppliesToAllowances: boolean;
    seniorityAllowancePerYear?: number;
    attendanceBonusAmount: number;
    allowedOffDaysPerMonth: number;
    minShiftRatioForAttendanceDay: number;
    minMonthlyHoursForBonus: number | null;
    noWeekendOffCondition: boolean;
    approvedLeaveOnScheduledWeekendLosesBonus: boolean;
    socialInsuranceDefaultEnabled?: boolean;
    socialInsuranceEmployeeRate: number;
    socialInsuranceEmployerRate: number;
    socialInsuranceBaseMode: SocialInsuranceBaseMode;
    socialInsuranceFixedBase?: number;
    socialInsuranceApplyProbation?: boolean;
    socialInsuranceMinMonthlyHours?: number | null;
    latePenaltyMode: PenaltyCalculationMode;
    latePenaltyAmount: number;
    latePenaltyMaxPerShift?: number | null;
    earlyLeavePenaltyMode: PenaltyCalculationMode;
    earlyLeavePenaltyAmount: number;
    earlyLeavePenaltyMaxPerShift?: number | null;
    missingPunchPenalty: number;
    freeMissingPunchesPerMonth: number;
  };
  holidays: PayslipHolidaySnapshotItem[];
}

export const DEFAULT_WEEKEND_DAYS: readonly number[] = [0, 6];
export const DEFAULT_STANDARD_WORK_WEEKDAYS: readonly number[] = [1, 2, 3, 4, 5, 6];

export interface ResolvedEmploymentTypePolicy {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  workUnitMode: WorkUnitMode;
  standardHoursPerDay: number;
  minBillableMinutesPerShift: number;
  graceMode: GracePeriodMode;
  graceExcessRule: GraceExcessRule;
  lateGraceMinutesPerShift: number;
  earlyLeaveGraceMinutesPerShift: number;
  monthlyGracePoolMinutes: number;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: number;
  workRoundingMode: PayrollRoundingMode;
  overtimeTriggerMinutes: number;

  weekdayOtMultiplier: number;
  weekendOtMultiplier: number;
  holidayOtMultiplier: number;
  roundingUnit: number;
  roundingMode: PayrollRoundingMode;
  probationRate: number;
  probationAppliesToAllowances: boolean;
  seniorityAllowancePerYear: number;
  attendanceBonusAmount: number;
  allowedOffDaysPerMonth: number;
  minShiftRatioForAttendanceDay: number;
  minMonthlyHoursForBonus: number | null;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;

  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: number;
  socialInsuranceEmployerRate: number;
  socialInsuranceBaseMode: SocialInsuranceBaseMode;
  socialInsuranceFixedBase: number;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: number | null;

  latePenaltyMode: PenaltyCalculationMode;
  latePenaltyAmount: number;
  latePenaltyMaxPerShift: number | null;
  earlyLeavePenaltyMode: PenaltyCalculationMode;
  earlyLeavePenaltyAmount: number;
  earlyLeavePenaltyMaxPerShift: number | null;
  missingPunchPenalty: number;
  freeMissingPunchesPerMonth: number;
}

export interface PolicyFallbackCompanySetting {
  workUnitMode?: string | null;
  latePenaltyPerMinute?: unknown;
  missingPunchPenalty?: unknown;
  overtimeTriggerMinutes?: number | null;
}

export interface PolicyFallbackPayrollSettings {
  weekdayOtMultiplier?: unknown;
  weekendOtMultiplier?: unknown;
  holidayOtMultiplier?: unknown;
  defaultHoursPerWorkUnit?: unknown;
  roundingUnit?: number | null;
  roundingMode?: string | null;
  socialInsuranceRate?: unknown;
  probationRate?: unknown;
  probationAppliesToAllowances?: boolean | null;
  fullTimeSeniorityAllowancePerYear?: unknown;
  partTimeSeniorityAllowancePerYear?: unknown;
  fullTimeAllowedOffDays?: number | null;
  fullTimeAttendanceBonus?: unknown;
  fullTimeMinShiftRatioForAttendanceDay?: unknown;
  partTimeStandardHoursPerDay?: unknown;
  partTimeAttendanceBonus?: unknown;
  noWeekendOffCondition?: boolean | null;
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean | null;
}

function toFiniteNumber(value: unknown, fallback: number): number {
  if (value === null || value === undefined || value === '') return fallback;
  const num = Number(value);
  return Number.isFinite(num) ? num : fallback;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

export function defaultEmploymentTypePolicy(
  employmentType: 'FULL_TIME' | 'PART_TIME',
  company?: PolicyFallbackCompanySetting | null,
  payroll?: PolicyFallbackPayrollSettings | null,
): ResolvedEmploymentTypePolicy {
  const isPartTime = employmentType === 'PART_TIME';
  const fallbackWorkUnitMode: WorkUnitMode =
    company?.workUnitMode === 'HOURLY'
      ? 'HOURLY'
      : company?.workUnitMode === 'DAILY'
        ? 'DAILY'
        : isPartTime
          ? 'HOURLY'
          : 'DAILY';

  const roundingMode: PayrollRoundingMode =
    payroll?.roundingMode === 'UP' || payroll?.roundingMode === 'DOWN'
      ? payroll.roundingMode
      : 'NEAREST';

  return {
    employmentType,
    workUnitMode: fallbackWorkUnitMode,
    standardHoursPerDay: isPartTime
      ? toFiniteNumber(payroll?.partTimeStandardHoursPerDay, 4)
      : toFiniteNumber(payroll?.defaultHoursPerWorkUnit, 5),
    minBillableMinutesPerShift: 0,
    graceMode: 'PER_SHIFT',
    graceExcessRule: 'EXCESS_ONLY',
    lateGraceMinutesPerShift: 0,
    earlyLeaveGraceMinutesPerShift: 0,
    monthlyGracePoolMinutes: 0,
    monthlyGraceIncludesEarlyLeave: true,
    workRoundingStepMinutes: 0,
    workRoundingMode: 'NEAREST',
    overtimeTriggerMinutes: toFiniteNumber(company?.overtimeTriggerMinutes, 15),

    weekdayOtMultiplier: toFiniteNumber(payroll?.weekdayOtMultiplier, 1.5),
    weekendOtMultiplier: toFiniteNumber(payroll?.weekendOtMultiplier, 2.0),
    holidayOtMultiplier: toFiniteNumber(payroll?.holidayOtMultiplier, 3.0),
    roundingUnit: toFiniteNumber(payroll?.roundingUnit, 1000),
    roundingMode,
    probationRate: toFiniteNumber(payroll?.probationRate, 80),
    probationAppliesToAllowances: payroll?.probationAppliesToAllowances ?? true,
    seniorityAllowancePerYear: isPartTime
      ? toFiniteNumber(payroll?.partTimeSeniorityAllowancePerYear, 0)
      : toFiniteNumber(payroll?.fullTimeSeniorityAllowancePerYear, 0),
    attendanceBonusAmount: isPartTime
      ? toFiniteNumber(payroll?.partTimeAttendanceBonus, 0)
      : toFiniteNumber(payroll?.fullTimeAttendanceBonus, 0),
    allowedOffDaysPerMonth: isPartTime
      ? 0
      : toFiniteNumber(payroll?.fullTimeAllowedOffDays, 2),
    minShiftRatioForAttendanceDay: isPartTime
      ? 0.5
      : toFiniteNumber(payroll?.fullTimeMinShiftRatioForAttendanceDay, 0.5),
    minMonthlyHoursForBonus: null,
    noWeekendOffCondition: payroll?.noWeekendOffCondition ?? true,
    approvedLeaveOnScheduledWeekendLosesBonus:
      payroll?.approvedLeaveOnScheduledWeekendLosesBonus ?? true,

    socialInsuranceDefaultEnabled: !isPartTime,
    socialInsuranceEmployeeRate: toFiniteNumber(payroll?.socialInsuranceRate, 10.5),
    socialInsuranceEmployerRate: 21.5,
    socialInsuranceBaseMode: 'COMPENSATION_SI_SALARY',
    socialInsuranceFixedBase: 0,
    socialInsuranceApplyProbation: true,
    socialInsuranceMinMonthlyHours: null,

    latePenaltyMode: 'PER_MINUTE',
    latePenaltyAmount: toFiniteNumber(company?.latePenaltyPerMinute, 0),
    latePenaltyMaxPerShift: null,
    earlyLeavePenaltyMode: 'PER_MINUTE',
    earlyLeavePenaltyAmount: 0,
    earlyLeavePenaltyMaxPerShift: null,
    missingPunchPenalty: toFiniteNumber(company?.missingPunchPenalty, 0),
    freeMissingPunchesPerMonth: 0,
  };
}

export function serializeEmploymentTypePolicyRecord(
  record: Record<string, unknown>,
): ResolvedEmploymentTypePolicy {
  const employmentType =
    record.employmentType === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
  return {
    employmentType,
    workUnitMode: record.workUnitMode === 'HOURLY' ? 'HOURLY' : 'DAILY',
    standardHoursPerDay: toFiniteNumber(
      record.standardHoursPerDay,
      employmentType === 'PART_TIME' ? 4 : 5,
    ),
    minBillableMinutesPerShift: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.minBillableMinutesPerShift, 0)),
    ),
    graceMode: record.graceMode === 'MONTHLY_POOL' ? 'MONTHLY_POOL' : 'PER_SHIFT',
    graceExcessRule:
      record.graceExcessRule === 'FULL_MINUTES' ? 'FULL_MINUTES' : 'EXCESS_ONLY',
    lateGraceMinutesPerShift: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.lateGraceMinutesPerShift, 0)),
    ),
    earlyLeaveGraceMinutesPerShift: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.earlyLeaveGraceMinutesPerShift, 0)),
    ),
    monthlyGracePoolMinutes: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.monthlyGracePoolMinutes, 0)),
    ),
    monthlyGraceIncludesEarlyLeave:
      record.monthlyGraceIncludesEarlyLeave !== false,
    workRoundingStepMinutes: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.workRoundingStepMinutes, 0)),
    ),
    workRoundingMode:
      record.workRoundingMode === 'UP' || record.workRoundingMode === 'DOWN'
        ? record.workRoundingMode
        : 'NEAREST',
    overtimeTriggerMinutes: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.overtimeTriggerMinutes, 15)),
    ),

    weekdayOtMultiplier: toFiniteNumber(record.weekdayOtMultiplier, 1.5),
    weekendOtMultiplier: toFiniteNumber(record.weekendOtMultiplier, 2.0),
    holidayOtMultiplier: toFiniteNumber(record.holidayOtMultiplier, 3.0),
    roundingUnit: Math.max(1, Math.trunc(toFiniteNumber(record.roundingUnit, 1000))),
    roundingMode:
      record.roundingMode === 'UP' || record.roundingMode === 'DOWN'
        ? record.roundingMode
        : 'NEAREST',
    probationRate: toFiniteNumber(record.probationRate, 80),
    probationAppliesToAllowances: record.probationAppliesToAllowances !== false,
    seniorityAllowancePerYear: Math.max(
      0,
      toFiniteNumber(record.seniorityAllowancePerYear, 0),
    ),
    attendanceBonusAmount: toFiniteNumber(record.attendanceBonusAmount, 0),
    allowedOffDaysPerMonth: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.allowedOffDaysPerMonth, 2)),
    ),
    minShiftRatioForAttendanceDay: toFiniteNumber(
      record.minShiftRatioForAttendanceDay,
      0.5,
    ),
    minMonthlyHoursForBonus: toNullableNumber(record.minMonthlyHoursForBonus),
    noWeekendOffCondition: record.noWeekendOffCondition !== false,
    approvedLeaveOnScheduledWeekendLosesBonus:
      record.approvedLeaveOnScheduledWeekendLosesBonus !== false,

    socialInsuranceDefaultEnabled: Boolean(record.socialInsuranceDefaultEnabled),
    socialInsuranceEmployeeRate: toFiniteNumber(
      record.socialInsuranceEmployeeRate,
      10.5,
    ),
    socialInsuranceEmployerRate: toFiniteNumber(
      record.socialInsuranceEmployerRate,
      21.5,
    ),
    socialInsuranceBaseMode:
      record.socialInsuranceBaseMode === 'BASE_SALARY' ||
      record.socialInsuranceBaseMode === 'FIXED_AMOUNT'
        ? record.socialInsuranceBaseMode
        : 'COMPENSATION_SI_SALARY',
    socialInsuranceFixedBase: toFiniteNumber(record.socialInsuranceFixedBase, 0),
    socialInsuranceApplyProbation: record.socialInsuranceApplyProbation !== false,
    socialInsuranceMinMonthlyHours: toNullableNumber(
      record.socialInsuranceMinMonthlyHours,
    ),

    latePenaltyMode:
      record.latePenaltyMode === 'FIXED_PER_OCCURRENCE'
        ? 'FIXED_PER_OCCURRENCE'
        : 'PER_MINUTE',
    latePenaltyAmount: toFiniteNumber(record.latePenaltyAmount, 0),
    latePenaltyMaxPerShift: toNullableNumber(record.latePenaltyMaxPerShift),
    earlyLeavePenaltyMode:
      record.earlyLeavePenaltyMode === 'FIXED_PER_OCCURRENCE'
        ? 'FIXED_PER_OCCURRENCE'
        : 'PER_MINUTE',
    earlyLeavePenaltyAmount: toFiniteNumber(record.earlyLeavePenaltyAmount, 0),
    earlyLeavePenaltyMaxPerShift: toNullableNumber(
      record.earlyLeavePenaltyMaxPerShift,
    ),
    missingPunchPenalty: toFiniteNumber(record.missingPunchPenalty, 0),
    freeMissingPunchesPerMonth: Math.max(
      0,
      Math.trunc(toFiniteNumber(record.freeMissingPunchesPerMonth, 0)),
    ),
  };
}

export function roundWorkMinutes(
  minutes: number,
  stepMinutes: number,
  mode: PayrollRoundingMode,
): number {
  const safeMinutes = Math.max(0, Math.round(minutes));
  if (safeMinutes === 0 || !Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    return safeMinutes;
  }
  const ratio = safeMinutes / stepMinutes;
  if (mode === 'UP') return Math.ceil(ratio) * stepMinutes;
  if (mode === 'DOWN') return Math.floor(ratio) * stepMinutes;
  return Math.round(ratio) * stepMinutes;
}

export function applyPerShiftGrace(
  rawMinutes: number,
  graceMinutes: number,
  rule: GraceExcessRule,
): number {
  const raw = Math.max(0, Math.round(rawMinutes));
  if (raw === 0) return 0;
  const grace = Math.max(0, Math.round(graceMinutes));
  if (grace === 0) return raw;
  if (raw <= grace) return 0;
  return rule === 'FULL_MINUTES' ? raw : raw - grace;
}

export function computePenaltyAmount(
  effectiveMinutes: number,
  mode: PenaltyCalculationMode,
  amount: number,
  maxPerShift: number | null,
): number {
  if (effectiveMinutes <= 0 || !Number.isFinite(amount) || amount <= 0) {
    return 0;
  }
  const raw =
    mode === 'FIXED_PER_OCCURRENCE' ? amount : effectiveMinutes * amount;
  const capped =
    maxPerShift !== null && Number.isFinite(maxPerShift) && maxPerShift >= 0
      ? Math.min(raw, maxPerShift)
      : raw;
  return Math.round(capped);
}

export function isWeekendDay(
  dayOfWeek: number,
  weekendDays?: readonly number[] | null,
): boolean {
  const list = Array.isArray(weekendDays) ? weekendDays : DEFAULT_WEEKEND_DAYS;
  return list.includes(dayOfWeek);
}
