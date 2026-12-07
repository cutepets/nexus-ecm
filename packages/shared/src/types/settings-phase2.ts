/**
 * Settings Phase 2 — Shared types & constants for:
 * - Attendance rules (FULL_TIME / PART_TIME branches, grace period, work rounding)
 * - Company holidays & work calendar (standardWorkWeekdays, weekendDays)
 * - Grace pool summary & payslip policy snapshot
 */

import type { PayrollRoundingMode } from './payroll';

export const WORK_UNIT_MODES = ['DAILY', 'HOURLY'] as const;
export type WorkUnitMode = (typeof WORK_UNIT_MODES)[number];

export const GRACE_PERIOD_MODES = ['PER_SHIFT', 'MONTHLY_POOL'] as const;
export type GracePeriodMode = (typeof GRACE_PERIOD_MODES)[number];

export const GRACE_EXCESS_RULES = ['EXCESS_ONLY', 'FULL_MINUTES'] as const;
export type GraceExcessRule = (typeof GRACE_EXCESS_RULES)[number];

export const WORK_ROUNDING_STEPS = [0, 5, 10, 15, 30, 60] as const;
export type WorkRoundingStepMinutes = (typeof WORK_ROUNDING_STEPS)[number];

export const PENALTY_CALCULATION_MODES = [
  'PER_MINUTE',
  'FIXED_PER_OCCURRENCE',
] as const;
export type PenaltyCalculationMode = (typeof PENALTY_CALCULATION_MODES)[number];

export const SOCIAL_INSURANCE_BASE_MODES = [
  'COMPENSATION_SI_SALARY',
  'BASE_SALARY',
  'FIXED_AMOUNT',
] as const;
export type SocialInsuranceBaseMode =
  (typeof SOCIAL_INSURANCE_BASE_MODES)[number];

export const CUTOFF_MONTH_TARGETS = ['SAME_MONTH', 'NEXT_MONTH'] as const;
export type CutoffMonthTarget = (typeof CUTOFF_MONTH_TARGETS)[number];

export const HOLIDAY_BONUS_LINE_CODE = 'HOLIDAY_BONUS' as const;
export const HOLIDAY_BONUS_LINE_LABEL = 'Thưởng ngày lễ' as const;
export const EARLY_LEAVE_PENALTY_LINE_CODE = 'EARLY_LEAVE_PENALTY' as const;
export const EARLY_LEAVE_PENALTY_LINE_LABEL = 'Phạt về sớm' as const;

export interface GracePoolSummary {
  mode: GracePeriodMode;
  poolMinutes: number;
  usedMinutes: number;
  remainingMinutes: number;
  includesEarlyLeave: boolean;
}

export interface AttendanceRuleBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  workUnitMode: WorkUnitMode;
  workUnitLabel: 'ngày' | 'giờ';
  standardHoursPerDay: number;
  minBillableMinutesPerShift: number;
  graceMode: GracePeriodMode;
  graceExcessRule: GraceExcessRule;
  lateGraceMinutesPerShift: number;
  earlyLeaveGraceMinutesPerShift: number;
  monthlyGracePoolMinutes: number;
  monthlyGraceIncludesEarlyLeave: boolean;
  workRoundingStepMinutes: WorkRoundingStepMinutes;
  workRoundingMode: PayrollRoundingMode;
  overtimeTriggerMinutes: number;
}

export interface AttendanceRulesResponse {
  fullTime: AttendanceRuleBranchDto;
  partTime: AttendanceRuleBranchDto;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
}

export interface UpdateAttendanceRuleBranchPayload {
  workUnitMode?: WorkUnitMode;
  standardHoursPerDay?: number;
  minBillableMinutesPerShift?: number;
  graceMode?: GracePeriodMode;
  graceExcessRule?: GraceExcessRule;
  lateGraceMinutesPerShift?: number;
  earlyLeaveGraceMinutesPerShift?: number;
  monthlyGracePoolMinutes?: number;
  monthlyGraceIncludesEarlyLeave?: boolean;
  workRoundingStepMinutes?: WorkRoundingStepMinutes;
  workRoundingMode?: PayrollRoundingMode;
  overtimeTriggerMinutes?: number;
}

export interface UpdateAttendanceRulesPayload {
  fullTime?: UpdateAttendanceRuleBranchPayload;
  partTime?: UpdateAttendanceRuleBranchPayload;
  rosterAutoGenerateEnabled?: boolean;
  rosterGenerationDay?: number;
}

export interface CompanyHolidayDto {
  id: string;
  /** Calendar date YYYY-MM-DD */
  date: string;
  year: number;
  name: string;
  isRecurringAnnual: boolean;
  isPaidForFullTime: boolean;
  isPaidForPartTime: boolean;
  /** Additive bonus % over base pay when working regular shift on this holiday (e.g. 200 = +200%, total 300%) */
  bonusPercent: number;
  isActive: boolean;
  note: string | null;
  createdById: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CompanyHolidayListResponse {
  year: number;
  standardWorkWeekdays: number[];
  weekendDays: number[];
  items: CompanyHolidayDto[];
}

export interface CreateCompanyHolidayPayload {
  date: string;
  name: string;
  isRecurringAnnual?: boolean;
  isPaidForFullTime?: boolean;
  isPaidForPartTime?: boolean;
  bonusPercent?: number;
  isActive?: boolean;
  note?: string | null;
}

export interface UpdateCompanyHolidayPayload {
  date?: string;
  name?: string;
  isRecurringAnnual?: boolean;
  isPaidForFullTime?: boolean;
  isPaidForPartTime?: boolean;
  bonusPercent?: number;
  isActive?: boolean;
  note?: string | null;
}

export interface CopyHolidayYearPayload {
  fromYear: number;
  toYear: number;
}

export interface CopyHolidayYearResponse {
  fromYear: number;
  toYear: number;
  copiedCount: number;
  skippedCount: number;
  items: CompanyHolidayDto[];
}

export interface WorkCalendarResponse {
  standardWorkWeekdays: number[];
  weekendDays: number[];
}

export interface UpdateWorkCalendarPayload {
  standardWorkWeekdays?: number[];
  weekendDays?: number[];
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

// =============================================================================
// Settings Phase 2 — Stage 2: Company legal info, timezone & payslip companyInfo
// =============================================================================

export interface PayslipCompanyInfoDto {
  companyName: string;
  logoUrl: string | null;
  /** Masked to `null` when `showCompanyTaxOnPayslip === false` */
  taxCode: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  timezone: string;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string | null;
}

export interface CompanyBrandingDto {
  companyName: string;
  logoUrl: string | null;
  shareImageUrl: string | null;
}

export interface CompanySettingResponse {
  id: string;
  companyName: string;
  taxCode: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  logoUrl: string | null;
  shareImageUrl: string | null;
  locale: 'vi-VN' | 'en-US';
  timezone: string;
  currency: 'VND' | 'USD';
  weekStartsOn: number;
  standardWorkWeekdays: number[];
  weekendDays: number[];
  requireGps: boolean;
  livenessMode: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';
  faceMatchThreshold?: number;
  faceDuplicateThreshold: number;
  faceRecognitionEnabled: boolean;
  auditRetentionDays: number;
  rosterAutoGenerateEnabled: boolean;
  rosterGenerationDay: number;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string | null;
  trustedWebOrigins: string[];
  updatedAt: string;
}

export interface UpdateCompanySettingPayload {
  companyName?: string;
  taxCode?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  logo?: string;
  removeLogo?: boolean;
  shareImage?: string;
  removeShareImage?: boolean;
  locale?: 'vi-VN' | 'en-US';
  timezone?: string;
  currency?: 'VND' | 'USD';
  weekStartsOn?: number;
  livenessMode?: 'NONE' | 'TURN_HEAD' | 'SMILE' | 'NOD' | 'RANDOM';
  faceMatchThreshold?: number;
  faceDuplicateThreshold?: number;
  faceRecognitionEnabled?: boolean;
  auditRetentionDays?: number;
  rosterAutoGenerateEnabled?: boolean;
  rosterGenerationDay?: number;
  showCompanyTaxOnPayslip?: boolean;
  payslipFooterNote?: string | null;
  trustedWebOrigins?: string[];
}

// =============================================================================
// Settings Phase 2 — Stage 3: Two-branch Payroll Policies (?section=payroll-params)
// =============================================================================

export interface PayrollPolicyBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  standardHoursPerDay: number;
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
  updatedAt: string;
}

export interface PayrollPoliciesResponse {
  fullTime: PayrollPolicyBranchDto;
  partTime: PayrollPolicyBranchDto;
}

export interface UpdatePayrollPolicyBranchPayload {
  standardHoursPerDay?: number;
  weekdayOtMultiplier?: number;
  weekendOtMultiplier?: number;
  holidayOtMultiplier?: number;
  roundingUnit?: number;
  roundingMode?: PayrollRoundingMode;
  probationRate?: number;
  probationAppliesToAllowances?: boolean;
  seniorityAllowancePerYear?: number;
  attendanceBonusAmount?: number;
  allowedOffDaysPerMonth?: number;
  minShiftRatioForAttendanceDay?: number;
  minMonthlyHoursForBonus?: number | null;
  noWeekendOffCondition?: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean;
}

export interface UpdatePayrollPoliciesPayload {
  fullTime?: UpdatePayrollPolicyBranchPayload;
  partTime?: UpdatePayrollPolicyBranchPayload;
}

// =============================================================================
// Settings Phase 2 — Stage 4: Social Insurance & Attendance Penalties (FT / PT)
// =============================================================================

export interface SocialInsuranceBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  socialInsuranceDefaultEnabled: boolean;
  socialInsuranceEmployeeRate: number;
  socialInsuranceEmployerRate: number;
  socialInsuranceBaseMode: SocialInsuranceBaseMode;
  socialInsuranceFixedBase: number;
  socialInsuranceApplyProbation: boolean;
  socialInsuranceMinMonthlyHours: number | null;
  updatedAt: string;
}

export interface SocialInsuranceSettingsResponse {
  fullTime: SocialInsuranceBranchDto;
  partTime: SocialInsuranceBranchDto;
}

export interface UpdateSocialInsuranceBranchPayload {
  socialInsuranceDefaultEnabled?: boolean;
  socialInsuranceEmployeeRate?: number;
  socialInsuranceEmployerRate?: number;
  socialInsuranceBaseMode?: SocialInsuranceBaseMode;
  socialInsuranceFixedBase?: number;
  socialInsuranceApplyProbation?: boolean;
  socialInsuranceMinMonthlyHours?: number | null;
}

export interface UpdateSocialInsuranceSettingsPayload {
  fullTime?: UpdateSocialInsuranceBranchPayload;
  partTime?: UpdateSocialInsuranceBranchPayload;
}

export interface AttendancePenaltyBranchDto {
  employmentType: 'FULL_TIME' | 'PART_TIME';
  latePenaltyMode: PenaltyCalculationMode;
  latePenaltyAmount: number;
  latePenaltyMaxPerShift: number | null;
  earlyLeavePenaltyMode: PenaltyCalculationMode;
  earlyLeavePenaltyAmount: number;
  earlyLeavePenaltyMaxPerShift: number | null;
  missingPunchPenalty: number;
  freeMissingPunchesPerMonth: number;
  updatedAt: string;
}

export interface AttendancePenaltiesResponse {
  fullTime: AttendancePenaltyBranchDto;
  partTime: AttendancePenaltyBranchDto;
}

export interface UpdateAttendancePenaltyBranchPayload {
  latePenaltyMode?: PenaltyCalculationMode;
  latePenaltyAmount?: number;
  latePenaltyMaxPerShift?: number | null;
  earlyLeavePenaltyMode?: PenaltyCalculationMode;
  earlyLeavePenaltyAmount?: number;
  earlyLeavePenaltyMaxPerShift?: number | null;
  missingPunchPenalty?: number;
  freeMissingPunchesPerMonth?: number;
}

export interface UpdateAttendancePenaltiesPayload {
  fullTime?: UpdateAttendancePenaltyBranchPayload;
  partTime?: UpdateAttendancePenaltyBranchPayload;
}

// =============================================================================
// Settings Phase 2 — Stage 5: Timesheet Cutoff & Payroll Cutoff (Remind Only)
// =============================================================================

export const CUTOFF_REMINDER_KINDS = [
  'TIMESHEET_UPCOMING',
  'TIMESHEET_OVERDUE',
  'PAYROLL_UPCOMING',
  'PAYROLL_OVERDUE',
] as const;
export type CutoffReminderKind = (typeof CUTOFF_REMINDER_KINDS)[number];

export interface TimesheetCutoffSettingsResponse {
  cutoffDay: number;
  cutoffTarget: CutoffMonthTarget;
  remindEnabled: boolean;
  remindDaysBefore: number;
  overdueRemindEnabled: boolean;
  attendanceIncidentThreshold: number;
  retroactiveApprovalMaxDays: number;
  timezone: string;
  updatedAt: string;
}

export interface UpdateTimesheetCutoffSettingsPayload {
  cutoffDay?: number;
  cutoffTarget?: CutoffMonthTarget;
  remindEnabled?: boolean;
  remindDaysBefore?: number;
  overdueRemindEnabled?: boolean;
  attendanceIncidentThreshold?: number;
  retroactiveApprovalMaxDays?: number;
}

export interface PayrollCutoffSettingsResponse {
  cutoffDay: number;
  cutoffTarget: CutoffMonthTarget;
  remindEnabled: boolean;
  remindDaysBefore: number;
  overdueRemindEnabled: boolean;
  employeeConfirmDays: number;
  showCompanyTaxOnPayslip: boolean;
  payslipFooterNote: string | null;
  timezone: string;
  updatedAt: string;
}

export interface UpdatePayrollCutoffSettingsPayload {
  cutoffDay?: number;
  cutoffTarget?: CutoffMonthTarget;
  remindEnabled?: boolean;
  remindDaysBefore?: number;
  overdueRemindEnabled?: boolean;
  employeeConfirmDays?: number;
  showCompanyTaxOnPayslip?: boolean;
  payslipFooterNote?: string | null;
}
