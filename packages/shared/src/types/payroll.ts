/**
 * Payroll Phase 1 & Phase 3 P1 — Compensation & Payroll Settings shared contract
 * Shared between backend (`@nexus/api`) and frontend (`@nexus/web`).
 */

export const PAYROLL_ROUNDING_MODES = ['NEAREST', 'UP', 'DOWN'] as const;
export type PayrollRoundingMode = (typeof PAYROLL_ROUNDING_MODES)[number];

export interface CompensationEmployeeRef {
  id: string;
  employeeNo: string;
  fullName: string;
  employmentType?: 'FULL_TIME' | 'PART_TIME';
  fixedShiftHours?: number | null;
  joinDate?: string | null;
}

export interface EmployeeCompensationProfile {
  id: string;
  employeeId: string;
  effectiveFrom: string;
  hourlyRate: number;
  monthlySalary?: number | null;
  hoursPerWorkUnit: number;
  seniorityAllowance: number;
  seniorityYears?: number;
  paidMonths?: number;
  responsibilityAllowance: number;
  salesBonusRate: number;
  spaBonusRate: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
  employee?: CompensationEmployeeRef;
}

export interface EffectiveCompensationResponse {
  employeeId: string;
  date: string;
  compensation: EmployeeCompensationProfile | null;
}

export interface CreateCompensationPayload {
  employeeId: string;
  effectiveFrom: string;
  hourlyRate?: number;
  monthlySalary?: number | null;
  hoursPerWorkUnit?: number;
  seniorityAllowance?: number;
  responsibilityAllowance?: number;
  salesBonusRate?: number;
  spaBonusRate?: number;
  socialInsuranceApplies?: boolean;
  socialInsuranceSalary?: number;
  note?: string;
}

export interface UpdateCompensationPayload {
  effectiveFrom?: string;
  hourlyRate?: number;
  monthlySalary?: number | null;
  hoursPerWorkUnit?: number;
  seniorityAllowance?: number;
  responsibilityAllowance?: number;
  salesBonusRate?: number;
  spaBonusRate?: number;
  socialInsuranceApplies?: boolean;
  socialInsuranceSalary?: number;
  note?: string;
}

export interface PayrollCalculationSettings {
  id: string;
  weekdayOtMultiplier: number;
  weekendOtMultiplier: number;
  holidayOtMultiplier: number;
  defaultHoursPerWorkUnit: number;
  roundingUnit: number;
  roundingMode: PayrollRoundingMode;
  socialInsuranceRate: number;
  probationRate: number;
  probationAppliesToAllowances: boolean;
  fullTimeAllowedOffDays: number;
  fullTimeAttendanceBonus: number;
  fullTimeMinShiftRatioForAttendanceDay: number;
  partTimeStandardHoursPerDay: number;
  partTimeAttendanceBonus: number;
  noWeekendOffCondition: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus: boolean;
  maxSalaryAdvancePercent?: number | null;
  autoConfirmEnabled?: boolean;
  autoConfirmDays?: number;
  confirmRemindAfterDays?: number;
  confirmRemindIntervalHours?: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdatePayrollCalculationSettingsPayload {
  weekdayOtMultiplier?: number;
  weekendOtMultiplier?: number;
  holidayOtMultiplier?: number;
  defaultHoursPerWorkUnit?: number;
  roundingUnit?: number;
  roundingMode?: PayrollRoundingMode;
  socialInsuranceRate?: number;
  probationRate?: number;
  probationAppliesToAllowances?: boolean;
  fullTimeAllowedOffDays?: number;
  fullTimeAttendanceBonus?: number;
  fullTimeMinShiftRatioForAttendanceDay?: number;
  partTimeStandardHoursPerDay?: number;
  partTimeAttendanceBonus?: number;
  noWeekendOffCondition?: boolean;
  approvedLeaveOnScheduledWeekendLosesBonus?: boolean;
  maxSalaryAdvancePercent?: number | null;
  autoConfirmEnabled?: boolean;
  autoConfirmDays?: number;
  confirmRemindAfterDays?: number;
  confirmRemindIntervalHours?: number;
}

export type {
  AttendancePenaltiesResponse,
  AttendancePenaltyBranchDto,
  CutoffMonthTarget,
  CutoffReminderKind,
  PayrollCutoffSettingsResponse,
  PayrollPoliciesResponse,
  PayrollPolicyBranchDto,
  PenaltyCalculationMode,
  SocialInsuranceBaseMode,
  SocialInsuranceBranchDto,
  SocialInsuranceSettingsResponse,
  UpdateAttendancePenaltiesPayload,
  UpdateAttendancePenaltyBranchPayload,
  UpdatePayrollCutoffSettingsPayload,
  UpdatePayrollPoliciesPayload,
  UpdatePayrollPolicyBranchPayload,
  UpdateSocialInsuranceBranchPayload,
  UpdateSocialInsuranceSettingsPayload,
} from './settings-phase2';
