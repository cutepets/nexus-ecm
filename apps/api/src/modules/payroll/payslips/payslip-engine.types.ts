import type {
  PayrollRoundingMode,
  PayslipFieldSource,
  PayslipHistoryAction,
  PayslipLineItemType,
  PayslipStatus,
} from '@nexus/database';
import type { RewardPenaltyPayrollAdjustmentTotals } from '../reward-penalty/dto/reward-penalty.types';

export type {
  PayrollRoundingMode,
  PayslipFieldSource,
  PayslipHistoryAction,
  PayslipLineItemType,
  PayslipStatus,
  RewardPenaltyPayrollAdjustmentTotals,
};

export const PAYSLIP_EDITABLE_FIELDS = [
  'attendanceBonus',
  'pointBonus',
  'salesRevenue',
  'spaRevenue',
  'hotelBonus',
  'otherBonus',
  'otherDeduction',
  'advanceDeduction',
  'previousDebt',
  'note',
] as const;
export type PayslipEditableField = (typeof PAYSLIP_EDITABLE_FIELDS)[number];

export const PAYSLIP_WARNING_CODES = [
  'MISSING_COMPENSATION',
  'PENDING_ATTENDANCE',
  'NEGATIVE_NET_PAY',
  'MISSING_PUNCH',
] as const;
export type PayslipWarningCode = (typeof PAYSLIP_WARNING_CODES)[number];

export interface PayslipWarning {
  code: PayslipWarningCode;
  message: string;
  dates?: string[];
  count?: number;
}

export interface PayslipSalarySegment {
  id: string;
  compensationId: string | null;
  fromDate: string;
  toDate: string;
  workDays: number;
  workUnits: number;
  hours: number;
  hourlyRate: number;
  hoursPerWorkUnit: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  baseSalary: number;
  totalBaseSalary: number;
  isProbation: boolean;
  probationRate: number;
  probationAppliesToAllowances: boolean;
  amount: number;
}

export interface PayslipCompensationSliceSnapshot {
  id: string;
  effectiveFrom: string;
  hourlyRate: number;
  hoursPerWorkUnit: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  salesBonusRate: number;
  spaBonusRate: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
}

export interface PayslipCompensationSnapshot {
  latest: PayslipCompensationSliceSnapshot | null;
  effectiveSlices: PayslipCompensationSliceSnapshot[];
  segments: PayslipSalarySegment[];
}

export interface PayslipAttendanceBonusDetail {
  achieved: boolean;
  actualValue: number;
  targetValue: number;
  unit: 'ngày' | 'giờ';
  weekendRulePassed: boolean;
  missedScheduledWeekendDates: string[];
  reason: string;
  autoAmount: number;
}

export interface PayslipDailyBreakdownItem {
  date: string;
  dayOfWeek: number;
  isWeekend: boolean;
  isScheduledDay: boolean;
  scheduleSource: ResolvedScheduleSource | null;
  scheduleName: string | null;
  scheduledMinutes: number;
  regularWorkedMinutes: number;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  otMultiplier: number;
  regularHours: number;
  overtimeHours: number;
  overtimeWeightedHours: number;
  payableHours: number;
  workUnits: number;
  isProbation: boolean;
  probationRate: number;
  compensationId: string | null;
  hourlyRate: number;
  dailyPay: number;
  lateMinutes: number;
  latePenalty: number;
  latePenaltyWaived: boolean;
  missingPunch: boolean;
  missingPunchPenalty: number;
  hasApprovedLeave: boolean;
  leaveTypeName: string | null;
  hasPendingAttendance: boolean;
  attendanceId: string | null;
  attendanceApprovalStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | null;
  countsAsFullTimeAttendanceDay: boolean;
  missedScheduledWeekend: boolean;
}

export type ResolvedScheduleSource =
  | 'MANUAL_TIMES'
  | 'MANUAL_SCHEDULE'
  | 'ROSTER'
  | 'OVERRIDE'
  | 'ASSIGNMENT';

export interface ResolvedScheduleShape {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  secondStartTime: string | null;
  secondEndTime: string | null;
}

export interface DailyAttendanceSessionInput {
  checkInAt: Date;
  checkOutAt: Date | null;
}

export interface DailyAttendanceApprovalItemInput {
  type?: string;
  decision?: string;
  overtimeMinutes?: number;
  overtimeApprovedMinutes?: number;
  missingPunchPenalty?: number;
  manualLatePenalty?: number;
}

export interface DailyAttendanceApprovalUpdateInput {
  items?: DailyAttendanceApprovalItemInput[];
  manualLatePenalty?: number;
  latePenaltyWaived?: boolean;
  manualReward?: number;
  manualScheduleTimes?: {
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  };
}

export interface DailyAttendanceRecordInput {
  id: string;
  employeeId: string;
  workDate: Date;
  checkInAt?: Date | null;
  checkOutAt?: Date | null;
  approvalStatus: 'APPROVED' | 'PENDING' | 'REJECTED';
  approvalUpdate?: unknown;
  manualWorkScheduleId?: string | null;
  manualWorkScheduleName?: string | null;
  latePenaltyWaived?: boolean;
  sessions?: DailyAttendanceSessionInput[];
}

export interface DailyAttendanceDayResult {
  employeeId: string;
  workDate: Date;
  date: string; // YYYY-MM-DD in Asia/Ho_Chi_Minh
  dayOfWeek: number; // 0 = Sun .. 6 = Sat
  isWeekend: boolean;
  isScheduledDay: boolean;
  scheduleSource: ResolvedScheduleSource | null;
  schedule: ResolvedScheduleShape | null;
  scheduledMinutes: number;
  regularWorkedMinutes: number;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  workedMinutes: number;
  roundedWorkMinutes: number;
  timesheetWorkUnits: number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  latePenalty: number;
  latePenaltyWaived: boolean;
  missingPunch: boolean;
  missingPunchPenalty: number;
  hasApprovedLeave: boolean;
  leaveRequestId: string | null;
  leaveTypeName: string | null;
  attendanceId: string | null;
  approvedAttendanceId: string | null;
  attendanceApprovalStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | null;
  hasPendingAttendance: boolean;
  pendingAttendanceId: string | null;
}

export interface DailyAttendanceRangeParams {
  employeeIds: string[];
  startDate: Date | string;
  endDate: Date | string;
  timezone?: string;
  workUnitMode?: 'DAILY' | 'HOURLY';
  latePenaltyPerMinute?: number;
  missingPunchPenalty?: number;
  respectGeneratedRosterMonth?: boolean;
}

export interface PayslipEngineEmployeeInput {
  id: string;
  employeeNo: string;
  fullName: string;
  employmentType: 'FULL_TIME' | 'PART_TIME';
  workStatus: string;
  joinDate: string; // YYYY-MM-DD
  probationDays: number;
  officialDate: string | null; // YYYY-MM-DD | null
  primaryBranchId: string | null;
  primaryBranchName: string | null;
}

export interface PayslipEngineSettingsInput {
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
}

export type PayslipEngineCompensationInput = PayslipCompensationSliceSnapshot;

export interface PayslipEngineInputOverride {
  fieldKey: PayslipEditableField | string;
  numericValue?: number | null;
  textValue?: string | null;
  source: PayslipFieldSource;
  reason?: string | null;
}

export interface PayslipEngineLineItemInput {
  id?: string;
  type: PayslipLineItemType;
  amount: number;
  reason?: string | null;
  advanceDate?: string | null; // YYYY-MM-DD for SALARY_ADVANCE
  sortOrder?: number;
}

export interface PayslipCalculationInput {
  payrollMonth: string; // YYYY-MM
  employee: PayslipEngineEmployeeInput;
  settings: PayslipEngineSettingsInput;
  compensations: PayslipEngineCompensationInput[];
  dailyAttendances: DailyAttendanceDayResult[];
  rewardPenalty?: RewardPenaltyPayrollAdjustmentTotals | null;
  manualInputs?: PayslipEngineInputOverride[];
  lineItems?: PayslipEngineLineItemInput[];
  /**
   * Signed carry-over balance from previous month (`Nợ/Dư kỳ trước`):
   * `< 0` = Nợ kỳ trước, `> 0` = Dư kỳ trước, `0` = không có.
   */
  autoPreviousDebt?: number;
  /** Optional explicit alias of `autoPreviousDebt` (takes precedence if provided). */
  autoPreviousBalance?: number;
}

export interface PayslipCalculationResult {
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNoSnapshot: string;
  fullNameSnapshot: string;
  employmentTypeSnapshot: 'FULL_TIME' | 'PART_TIME';
  branchNameSnapshot: string | null;

  // Hours, work units & probation/official split
  hoursPerWorkUnit: number;
  standardWorkUnits: number;
  regularHours: number;
  overtimeHours: number;
  overtimeWeightedHours: number;
  totalHours: number;
  actualWorkUnits: number;
  probationDays: number;
  probationWorkUnits: number;
  probationHours: number;
  officialDays: number;
  officialWorkUnits: number;
  officialHours: number;
  probationRate: number;
  probationPay: number;
  officialPay: number;

  // Latest effective compensation profile in month
  hourlyRate: number;
  baseSalary: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  totalBaseSalary: number;
  salaryByWorkUnits: number;

  // Bonuses & gross pay
  attendanceBonus: number;
  attendanceBonusDetail: PayslipAttendanceBonusDetail;
  pointBonus: number;
  salesRevenue: number;
  salesBonusRate: number;
  salesBonus: number;
  spaRevenue: number;
  spaBonusRate: number;
  spaBonus: number;
  hotelBonus: number;
  otherBonus: number;
  totalBonus: number;
  grossPay: number;

  // Penalties, social insurance & deductions
  lateMinutes: number;
  latePenalty: number;
  missingPunchCount: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  otherDeduction: number;
  advanceDeduction: number;
  /** Signed carry-over balance (`Nợ/Dư kỳ trước`): < 0 = Nợ kỳ trước, > 0 = Dư kỳ trước, 0 = không có */
  previousDebt: number;
  /** Explicit alias of `previousDebt` (same signed value) */
  previousBalance: number;
  totalDeductions: number;

  // Final result (allowed to be < 0)
  netPay: number;
  note: string | null;

  // Metadata, snapshots & audit diagnostics
  segments: PayslipSalarySegment[];
  compensationSnapshot: PayslipCompensationSnapshot;
  dailyBreakdown: PayslipDailyBreakdownItem[];
  warnings: PayslipWarning[];
  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;
}
