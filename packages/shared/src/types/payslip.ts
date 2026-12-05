/**
 * Payroll Phase 3 — Payslips Core shared contract
 * Shared between backend (`@nexus/api`) and frontend (`@nexus/web`).
 * Field names align with `apps/web/src/features/payroll-sketch/mock/types.ts`
 * for seamless P2 / P3 / P4 and batch-print UI integration.
 */

import type {
  GracePoolSummary,
  PayslipCompanyInfoDto,
  PayslipPolicySnapshot,
} from './settings-phase2';

export const PAYSLIP_STATUSES = ['DRAFT', 'PENDING_CONFIRM', 'PAID'] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];

export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = {
  DRAFT: 'Dự tính',
  PENDING_CONFIRM: 'Chờ xác nhận',
  PAID: 'Đã trả',
};

export const PAYSLIP_FIELD_SOURCES = ['AUTO', 'MANUAL', 'API'] as const;
export type PayslipFieldSource = (typeof PAYSLIP_FIELD_SOURCES)[number];

export const PAYSLIP_HISTORY_ACTIONS = [
  'CREATED',
  'RECALCULATED',
  'MANUAL_EDIT',
  'CONFIRMED',
  'PAID',
  'REOPENED',
  'PRINT_BATCH',
] as const;
export type PayslipHistoryAction = (typeof PAYSLIP_HISTORY_ACTIONS)[number];

export const PAYSLIP_HISTORY_ACTION_LABELS: Record<PayslipHistoryAction, string> = {
  CREATED: 'Tạo phiếu lương',
  RECALCULATED: 'Tính lại phiếu lương',
  MANUAL_EDIT: 'Chỉnh sửa tay',
  CONFIRMED: 'Xác nhận công',
  PAID: 'Ghi nhận đã trả lương',
  REOPENED: 'Mở lại phiếu lương',
  PRINT_BATCH: 'In hàng loạt phiếu lương',
};

export const PAYSLIP_LINE_ITEM_TYPES = [
  'OTHER_BONUS',
  'OTHER_PENALTY',
  'SALARY_ADVANCE',
] as const;
export type PayslipLineItemType = (typeof PAYSLIP_LINE_ITEM_TYPES)[number];

export const PAYSLIP_LINE_ITEM_TYPE_LABELS: Record<PayslipLineItemType, string> = {
  OTHER_BONUS: 'Thưởng khác',
  OTHER_PENALTY: 'Phạt khác',
  SALARY_ADVANCE: 'Trừ tạm ứng',
};

export interface PayslipLineItem {
  id: string;
  payslipId: string;
  type: PayslipLineItemType;
  amount: number;
  reason: string | null;
  /** YYYY-MM-DD for SALARY_ADVANCE; null for OTHER_BONUS / OTHER_PENALTY */
  advanceDate: string | null;
  sortOrder: number;
  createdById: string | null;
  createdByName?: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePayslipLineItemPayload {
  type: PayslipLineItemType;
  amount: number;
  reason?: string | null;
  advanceDate?: string | null;
  sortOrder?: number;
}

export interface UpdatePayslipLineItemPayload {
  type?: PayslipLineItemType;
  amount?: number;
  reason?: string | null;
  advanceDate?: string | null;
  sortOrder?: number;
}

export interface ReplacePayslipLineItemEntryPayload {
  id?: string;
  type?: PayslipLineItemType;
  amount: number;
  reason?: string | null;
  advanceDate?: string | null;
  sortOrder?: number;
}

export interface ReplacePayslipLineItemsPayload {
  type?: PayslipLineItemType;
  reason?: string;
  items: ReplacePayslipLineItemEntryPayload[];
}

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

export const PAYSLIP_EDITABLE_FIELD_LABELS: Record<PayslipEditableField, string> = {
  attendanceBonus: 'Chuyên cần',
  pointBonus: 'Thưởng điểm',
  salesRevenue: 'Doanh số',
  spaRevenue: 'Doanh số SPA',
  hotelBonus: 'Thưởng Hotel',
  otherBonus: 'Thưởng khác',
  otherDeduction: 'Trừ khác',
  advanceDeduction: 'Trừ tạm ứng',
  previousDebt: 'Nợ/Dư kỳ trước',
  note: 'Ghi chú',
};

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
  /** Lương CB (1) theo mức của đoạn này */
  baseSalary: number;
  /** Lương (1)+(2)+(3) ứng với mức của đoạn này */
  totalBaseSalary: number;
  isProbation: boolean;
  /** Tỷ lệ áp dụng (ví dụ 80 cho thử việc, 100 cho chính thức) */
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

export interface PayslipDailyBreakdownItem {
  date: string;
  dayOfWeek: number;
  isWeekend: boolean;
  isHoliday?: boolean;
  holidayName?: string | null;
  holidayBonusPercent?: number;
  isPaidHoliday?: boolean;
  holidayBonus?: number;
  isScheduledDay: boolean;
  scheduleSource: 'MANUAL_TIMES' | 'MANUAL_SCHEDULE' | 'ROSTER' | 'OVERRIDE' | 'ASSIGNMENT' | null;
  scheduleName: string | null;
  scheduledMinutes: number;
  regularWorkedMinutes: number;
  roundedRegularMinutes?: number;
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
  effectiveLateMinutes?: number;
  earlyLeaveMinutes?: number;
  effectiveEarlyLeaveMinutes?: number;
  latePenalty: number;
  earlyLeavePenalty?: number;
  latePenaltyWaived: boolean;
  missingPunch: boolean;
  missingPunchPenalty: number;
  hasApprovedLeave: boolean;
  leaveTypeName: string | null;
  leaveIsPaid?: boolean | null;
  hasPendingAttendance: boolean;
  attendanceId: string | null;
  attendanceApprovalStatus: 'APPROVED' | 'PENDING' | 'REJECTED' | null;
  countsAsFullTimeAttendanceDay: boolean;
  missedScheduledWeekend: boolean;
}

export interface PayslipInputItem {
  id?: string;
  fieldKey: PayslipEditableField | string;
  numericValue: number | null;
  textValue: string | null;
  source: PayslipFieldSource;
  reason: string | null;
  updatedById?: string | null;
  updatedByName?: string | null;
  updatedAt?: string;
}

export interface PayslipRewardPenaltyLine {
  id: string;
  slipId: string;
  code: string;
  category:
    | 'POINT_BONUS'
    | 'OTHER_BONUS'
    | 'WORK_PENALTY'
    | 'DAMAGE_SHIP_COMPENSATION'
    | 'OTHER_DEDUCTION';
  categoryLabel: string;
  isBonus: boolean;
  amount: number;
  occurredDate: string;
  reason: string;
  href: string;
}

export interface PayslipHistoryItem {
  id: string;
  action: PayslipHistoryAction;
  label?: string;
  fromStatus: PayslipStatus | null;
  toStatus: PayslipStatus | null;
  fieldKey: string | null;
  beforeValue: unknown;
  afterValue: unknown;
  paidAmount: number | null;
  reason: string | null;
  metadata: unknown;
  actorId: string | null;
  actorName?: string | null;
  createdAt: string;
}

export interface PayslipRecord {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNo: string;
  fullName: string;
  employmentKind: 'FULL_TIME' | 'PART_TIME';
  branchName: string | null;
  departmentName?: string | null;
  positionTitle?: string | null;
  status: PayslipStatus;

  // Work units & hours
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

  // Latest compensation in month
  hourlyRate: number;
  baseSalary: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  totalBaseSalary: number;
  salaryByWorkUnits: number;

  // Segments & snapshots
  segments: PayslipSalarySegment[];
  compensationSnapshot: PayslipCompensationSnapshot | null;
  dailyBreakdown: PayslipDailyBreakdownItem[];
  warnings: PayslipWarning[];

  // Bonuses & gross
  attendanceBonus: number;
  attendanceDetail: PayslipAttendanceBonusDetail | null;
  holidayBonus: number;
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
  /** Structured bonus rows; includes `{ code: 'HOLIDAY_BONUS', label: 'Thưởng ngày lễ', amount }` ONLY when `holidayBonus > 0` */
  bonusBreakdown: PayslipBonusBreakdownItem[];
  grossPay: number;
  /** Alias of grossPay for UI compatibility (payroll-sketch) */
  grossTotal: number;

  // Penalties & deductions
  lateMinutes: number;
  latePenalty: number;
  earlyLeaveMinutes?: number;
  earlyLeavePenalty?: number;
  missingPunchCount: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  socialInsuranceEmployerAmount?: number;
  otherDeduction: number;
  advanceDeduction: number;
  /** Signed carry-over balance (`Nợ/Dư kỳ trước`): < 0 = Nợ kỳ trước, > 0 = Dư kỳ trước, 0 = không có */
  previousDebt: number;
  /** Alias of `previousDebt` (same signed value) for explicit UI clarity */
  previousBalance?: number;
  totalDeductions: number;
  /** Structured deduction rows; includes `{ code: 'EARLY_LEAVE_PENALTY', label: 'Phạt về sớm', amount }` ONLY when `earlyLeavePenalty > 0` */
  deductionBreakdown?: PayslipDeductionBreakdownItem[];

  gracePoolSummary?: GracePoolSummary | null;
  policySnapshot?: PayslipPolicySnapshot | null;

  // Net pay & payment
  netPay: number;
  paidAmount: number | null;
  note: string | null;

  // Field sources & reasons (for BE/FE; UI hides badges per Section 18)
  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;

  // Lifecycle & worker state
  calculatedAt: string | null;
  timesheetConfirmedAt: string | null;
  timesheetConfirmedById: string | null;
  timesheetConfirmedByName?: string | null;
  paidAt: string | null;
  paidById: string | null;
  paidByName?: string | null;
  reopenedAt: string | null;
  reopenedById: string | null;
  reopenedByName?: string | null;
  reopenReason: string | null;
  needsRecalc: boolean;
  recalcVersion: number;
  recalcError: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayslipDetailResponse extends PayslipRecord {
  companyInfo: PayslipCompanyInfoDto;
  inputs: PayslipInputItem[];
  lineItems: PayslipLineItem[];
  otherBonusItems: PayslipLineItem[];
  otherPenaltyItems: PayslipLineItem[];
  salaryAdvanceItems: PayslipLineItem[];
  rewardPenalties: PayslipRewardPenaltyLine[];
  histories: PayslipHistoryItem[];
}

export interface PayslipSelfListItem {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNo: string;
  fullName: string;
  employmentKind: 'FULL_TIME' | 'PART_TIME';
  branchName: string | null;
  status: PayslipStatus;
  hoursPerWorkUnit: number;
  standardWorkUnits: number;
  actualWorkUnits: number;
  totalHours: number;
  probationDays: number;
  officialDays: number;
  salaryByWorkUnits: number;
  holidayBonus: number;
  totalBonus: number;
  grossPay: number;
  grossTotal: number;
  totalDeductions: number;
  /** Signed carry-over balance (`Nợ/Dư kỳ trước`): < 0 = Nợ kỳ trước, > 0 = Dư kỳ trước, 0 = không có */
  previousDebt: number;
  /** Alias of `previousDebt` (same signed value) */
  previousBalance?: number;
  netPay: number;
  paidAmount: number | null;
  warnings: PayslipWarning[];
  needsRecalc: boolean;
  calculatedAt: string | null;
  timesheetConfirmedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayslipSelfListResponse {
  items: PayslipSelfListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  companyInfo?: PayslipCompanyInfoDto;
}

export interface PayslipHistoryResponse {
  payslipId: string;
  items: PayslipHistoryItem[];
  total: number;
}

export const PAYSLIP_EMPLOYMENT_KINDS = ['FULL_TIME', 'PART_TIME'] as const;
export type PayslipEmploymentKind = (typeof PAYSLIP_EMPLOYMENT_KINDS)[number];

export const PAYSLIP_LIST_SORT_FIELDS = [
  'employeeNo',
  'fullName',
  'netPay',
  'grossPay',
  'actualWorkUnits',
  'status',
  'updatedAt',
  'payrollMonth',
] as const;
export type PayslipListSortBy = (typeof PAYSLIP_LIST_SORT_FIELDS)[number];

export type PayslipListSortOrder = 'asc' | 'desc';

export interface PayslipListQuery {
  payrollMonth?: string;
  branchId?: string;
  employeeId?: string;
  status?: PayslipStatus;
  employmentType?: PayslipEmploymentKind;
  search?: string;
  q?: string;
  hasWarning?: boolean;
  negativeNetPay?: boolean;
  sortBy?: PayslipListSortBy;
  sortOrder?: PayslipListSortOrder;
  page?: number;
  pageSize?: number;
}

export interface PayslipListItem {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNo: string;
  fullName: string;
  employmentKind: PayslipEmploymentKind;
  branchName: string | null;
  departmentName: string | null;
  positionTitle: string | null;
  status: PayslipStatus;

  // Work units & hours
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

  // Latest compensation & salary by work units
  hourlyRate: number;
  baseSalary: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  totalBaseSalary: number;
  salaryByWorkUnits: number;
  segments: PayslipSalarySegment[];
  segmentCount: number;

  // Bonuses & gross
  attendanceBonus: number;
  holidayBonus: number;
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
  /** Alias of grossPay for UI compatibility (payroll-sketch) */
  grossTotal: number;

  // Penalties & deductions
  lateMinutes: number;
  latePenalty: number;
  earlyLeaveMinutes?: number;
  earlyLeavePenalty?: number;
  missingPunchCount: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  socialInsuranceEmployerAmount?: number;
  otherDeduction: number;
  advanceDeduction: number;
  /** Signed carry-over balance (`Nợ/Dư kỳ trước`): < 0 = Nợ kỳ trước, > 0 = Dư kỳ trước, 0 = không có */
  previousDebt: number;
  /** Alias of `previousDebt` (same signed value) for explicit UI clarity */
  previousBalance?: number;
  totalDeductions: number;
  /** Structured deduction rows; includes `{ code: 'EARLY_LEAVE_PENALTY', label: 'Phạt về sớm', amount }` ONLY when `earlyLeavePenalty > 0` */
  deductionBreakdown?: PayslipDeductionBreakdownItem[];

  // Net pay & payment
  netPay: number;
  paidAmount: number | null;
  note: string | null;

  // Warnings, field sources & latest history
  warnings: PayslipWarning[];
  hasWarning: boolean;
  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;
  latestHistory: PayslipHistoryItem | null;

  // Lifecycle & worker state
  needsRecalc: boolean;
  calculatedAt: string | null;
  timesheetConfirmedAt: string | null;
  paidAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PayslipListSummary {
  totalCount: number;
  draftCount: number;
  pendingConfirmCount: number;
  paidCount: number;
  byStatus: Record<PayslipStatus, number>;
  negativeNetPayCount: number;
  warningCount: number;
  totalSalaryByWorkUnits: number;
  totalBonus: number;
  totalGrossPay: number;
  totalGrossTotal: number;
  totalDeductions: number;
  /** Algebraic signed sum of `previousDebt` (`Nợ/Dư kỳ trước`) across filtered payslips */
  totalPreviousDebt: number;
  /** Alias of `totalPreviousDebt` (same algebraic signed sum) */
  totalPreviousBalance?: number;
  totalNetPay: number;
  totalPaidAmount: number;
}

export interface PayslipListResponse {
  items: PayslipListItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: PayslipListSummary;
}

export interface PrintBatchPayslipsRequest {
  payslipIds: string[];
}

export interface PrintBatchPayslipsResponse {
  items: PayslipDetailResponse[];
  total: number;
  printedAt: string;
  companyInfo?: PayslipCompanyInfoDto;
}
