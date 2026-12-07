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
import type { EmployeeAdvanceDebtSummary } from './salary-advance';

export const PAYSLIP_STATUSES = [
  'DRAFT',
  'PENDING_CONFIRM',
  'CONFIRMED',
  'PAID',
  'DEBT',
  'NOT_PAID',
] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];

export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = {
  DRAFT: 'Dự tính',
  PENDING_CONFIRM: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  PAID: 'Đã chi',
  DEBT: 'Ghi nợ',
  NOT_PAID: 'Không thanh toán',
};

export const PAYMENT_METHODS = ['CASH', 'BANK_TRANSFER'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
};

export const PAYSLIP_FIELD_SOURCES = ['AUTO', 'MANUAL', 'API'] as const;
export type PayslipFieldSource = (typeof PAYSLIP_FIELD_SOURCES)[number];

export const PAYSLIP_HISTORY_ACTIONS = [
  'CREATED',
  'RECALCULATED',
  'MANUAL_EDIT',
  'CONFIRMED',
  'EMPLOYEE_CONFIRMED',
  'AUTO_CONFIRMED',
  'CONFIRM_REMINDED',
  'FEEDBACK',
  'DISPUTE_OPENED',
  'DISPUTE_REPLIED',
  'DISPUTE_STATUS_CHANGED',
  'PAID',
  'PARTIAL_PAID',
  'MARKED_DEBT',
  'MARKED_NOT_PAID',
  'REOPENED',
  'PRINT_BATCH',
  'SALARY_ADVANCE_SYNC',
] as const;
export type PayslipHistoryAction = (typeof PAYSLIP_HISTORY_ACTIONS)[number];

export const PAYSLIP_HISTORY_ACTION_LABELS: Record<PayslipHistoryAction, string> = {
  CREATED: 'Tạo phiếu lương',
  RECALCULATED: 'Tính lại phiếu lương',
  MANUAL_EDIT: 'Chỉnh sửa tay',
  CONFIRMED: 'Chốt phiếu lương',
  EMPLOYEE_CONFIRMED: 'Xác nhận phiếu lương',
  AUTO_CONFIRMED: 'Hệ thống tự xác nhận phiếu lương sau hạn',
  CONFIRM_REMINDED: 'Nhắc nhân viên xác nhận phiếu lương',
  FEEDBACK: 'Phản hồi phiếu lương',
  DISPUTE_OPENED: 'Mở khiếu nại phiếu lương',
  DISPUTE_REPLIED: 'Phản hồi khiếu nại phiếu lương',
  DISPUTE_STATUS_CHANGED: 'Cập nhật trạng thái khiếu nại',
  PAID: 'Ghi nhận đã chi lương',
  PARTIAL_PAID: 'Chi lương một phần & ghi nợ',
  MARKED_DEBT: 'Chốt ghi nợ sang kỳ sau',
  MARKED_NOT_PAID: 'Đánh dấu không thanh toán',
  REOPENED: 'Mở lại phiếu lương',
  PRINT_BATCH: 'In hàng loạt phiếu lương',
  SALARY_ADVANCE_SYNC: 'Đồng bộ ứng lương',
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
  salaryAdvanceId?: string | null;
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

export interface PayslipHistoryChangeItem {
  field: string;
  label: string;
  before: unknown;
  after: unknown;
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
  isOnBehalf?: boolean;
  reason: string | null;
  note?: string | null;
  changes?: PayslipHistoryChangeItem[] | null;
  metadata: unknown;
  actorId: string | null;
  actorName?: string | null;
  actorRole?: string | null;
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
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote?: string | null;
  note: string | null;

  // Field sources & reasons (for BE/FE; UI hides badges per Section 18)
  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;

  // Lifecycle & worker state
  calculatedAt: string | null;
  timesheetConfirmedAt: string | null;
  timesheetConfirmedById: string | null;
  timesheetConfirmedByName?: string | null;
  confirmedAt?: string | null;
  confirmedById?: string | null;
  confirmedByName?: string | null;
  confirmedOnBehalf?: boolean;
  confirmReason?: string | null;
  autoConfirmDueAt?: string | null;
  autoConfirmed?: boolean;
  lastConfirmReminderAt?: string | null;
  confirmReminderCount?: number;
  disputeStatus?: PayslipDisputeStatus | null;
  paidAt: string | null;
  paidById: string | null;
  paidByName?: string | null;
  debtMarkedAt?: string | null;
  debtMarkedById?: string | null;
  debtMarkedByName?: string | null;
  debtNote?: string | null;
  notPaidAt?: string | null;
  notPaidById?: string | null;
  notPaidByName?: string | null;
  notPaidReason?: string | null;
  feedbackAt?: string | null;
  feedbackById?: string | null;
  feedbackByName?: string | null;
  feedbackNote?: string | null;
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
  disputes?: PayslipDisputeRecord[];
  bankInfo?: PayslipEmployeeBankInfo;
  personalAdvanceSummary?: EmployeeAdvanceDebtSummary | null;
  periodStatus?: PayrollPeriodStatus;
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
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote?: string | null;
  confirmedAt?: string | null;
  confirmedOnBehalf?: boolean;
  confirmReason?: string | null;
  autoConfirmDueAt?: string | null;
  autoConfirmed?: boolean;
  disputeStatus?: PayslipDisputeStatus | null;
  openDisputeCount?: number;
  canSelfConfirm?: boolean;
  canSubmitDispute?: boolean;
  pdfDownloadUrl?: string;
  notPaidReason?: string | null;
  feedbackNote?: string | null;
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
  advanceDebtSummary?: EmployeeAdvanceDebtSummary | null;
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
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote?: string | null;
  confirmedAt?: string | null;
  confirmedOnBehalf?: boolean;
  confirmReason?: string | null;
  autoConfirmDueAt?: string | null;
  autoConfirmed?: boolean;
  disputeStatus?: PayslipDisputeStatus | null;
  notPaidReason?: string | null;
  debtNote?: string | null;
  feedbackNote?: string | null;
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
  confirmedCount: number;
  paidCount: number;
  debtCount: number;
  notPaidCount: number;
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
  totalRemainingDebtAmount: number;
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

export interface EmployeeConfirmPayslipRequest {
  reason?: string;
  note?: string;
  onBehalf?: boolean;
}

export interface PayslipFeedbackRequest {
  reason: string;
}

export interface PayPayslipRequest {
  paymentMethod: PaymentMethod;
  paidAmount?: number;
  paidAt?: string;
  note?: string;
}

export interface MarkDebtPayslipRequest {
  note?: string;
  reason?: string;
  paidAmount?: number;
  paymentMethod?: PaymentMethod;
  paidAt?: string;
}

export interface MarkNotPaidPayslipRequest {
  reason: string;
}

export interface ReopenPayslipRequest {
  reason: string;
  targetStatus?: 'DRAFT' | 'PENDING_CONFIRM' | 'CONFIRMED';
}

export interface ConfirmBatchPayslipsRequest {
  payslipIds?: string[];
  payrollMonth?: string;
  branchId?: string;
  note?: string;
}

export interface ConfirmBatchSkippedItem {
  payslipId: string;
  employeeNo: string;
  fullName: string;
  reason: string;
}

export interface ConfirmBatchPayslipsResponse {
  confirmedIds: string[];
  confirmedCount: number;
  skippedCount: number;
  skipped: ConfirmBatchSkippedItem[];
  preLockWarnings?: PreLockWarningsResponse | null;
}

export const PAYROLL_PERIOD_STATUSES = ['OPEN', 'LOCKED'] as const;
export type PayrollPeriodStatus = (typeof PAYROLL_PERIOD_STATUSES)[number];

export const PAYROLL_PERIOD_STATUS_LABELS: Record<PayrollPeriodStatus, string> = {
  OPEN: 'Đang mở',
  LOCKED: 'Đã khóa',
};

export interface PayrollPeriodRecord {
  id: string | null;
  year: number;
  month: number;
  payrollMonth: string;
  status: PayrollPeriodStatus;
  lockedAt: string | null;
  lockedById: string | null;
  lockedByName?: string | null;
  lockNote: string | null;
  unlockedAt: string | null;
  unlockedById: string | null;
  unlockedByName?: string | null;
  unlockReason: string | null;
  payslipCounts?: Record<PayslipStatus, number>;
  timesheetPeriodStatus?: 'NONE' | 'DRAFT' | 'REVIEW' | 'LOCKED';
  createdAt?: string | null;
  updatedAt?: string | null;
}

export interface LockPayrollPeriodRequest {
  note?: string;
}

export interface LockPayrollPeriodResponse {
  period: PayrollPeriodRecord;
  warnings: PreLockWarningsResponse;
}

export interface UnlockPayrollPeriodRequest {
  reason: string;
}

export const PRE_LOCK_WARNING_CODES = [
  'TIMESHEET_NOT_LOCKED',
  'PENDING_APPROVAL_REQUESTS',
  'MISSING_COMPENSATION',
  'NEGATIVE_NET_PAY',
  'SALARY_ADVANCE_EXCEEDS_LIMIT',
  'UNFINALIZED_PAYSLIPS',
] as const;
export type PreLockWarningCode = (typeof PRE_LOCK_WARNING_CODES)[number];

export type PreLockWarningSeverity = 'HIGH' | 'MEDIUM' | 'LOW';

export interface PreLockWarningEmployeeItem {
  employeeId: string | null;
  employeeCode: string | null;
  fullName: string | null;
  payslipId?: string | null;
  detail: string;
}

export interface PreLockWarningGroup {
  code: PreLockWarningCode;
  severity: PreLockWarningSeverity;
  title: string;
  message: string;
  count: number;
  items: PreLockWarningEmployeeItem[];
}

export interface PreLockWarningsResponse {
  payrollMonth: string;
  year: number;
  month: number;
  branchId: string | null;
  periodStatus: PayrollPeriodStatus;
  timesheetPeriodStatus: 'NONE' | 'DRAFT' | 'REVIEW' | 'LOCKED';
  hasWarnings: boolean;
  totalWarningCount: number;
  warnings: PreLockWarningGroup[];
}

// =============================================================================
// Payroll Stage 2b — Auto-Confirm, Reminders, Disputes, Batch Pay, CSV & Fund Report
// =============================================================================

export const PAYSLIP_DISPUTE_STATUSES = [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
] as const;
export type PayslipDisputeStatus = (typeof PAYSLIP_DISPUTE_STATUSES)[number];

export const PAYSLIP_DISPUTE_STATUS_LABELS: Record<PayslipDisputeStatus, string> = {
  OPEN: 'Đang mở',
  IN_PROGRESS: 'Đang trao đổi',
  RESOLVED: 'Đã giải quyết',
  CLOSED: 'Đã đóng',
};

export const PAYSLIP_DISPUTE_SENDER_ROLES = ['EMPLOYEE', 'MANAGER'] as const;
export type PayslipDisputeSenderRole =
  (typeof PAYSLIP_DISPUTE_SENDER_ROLES)[number];

export interface PayslipEmployeeBankInfo {
  bankName: string | null;
  bankAccount: string | null;
}

export interface PayslipDisputeMessageRecord {
  id: string;
  disputeId: string;
  senderId: string | null;
  senderName: string | null;
  senderRole: PayslipDisputeSenderRole;
  content: string;
  createdAt: string;
}

export interface PayslipDisputeRecord {
  id: string;
  payslipId: string;
  payslipIdLabel?: string | null;
  payrollMonth?: string | null;
  employeeId: string;
  employeeNo?: string | null;
  employeeFullName?: string | null;
  branchId?: string | null;
  branchName?: string | null;
  status: PayslipDisputeStatus;
  statusLabel: string;
  subject: string | null;
  revertedToDraft: boolean;
  openedById: string | null;
  openedByName: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  resolutionNote: string | null;
  closedById: string | null;
  closedByName: string | null;
  closedAt: string | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  messages: PayslipDisputeMessageRecord[];
}

export interface CreatePayslipDisputeRequest {
  content: string;
  subject?: string;
  revertToDraft?: boolean;
}

export interface ReplyPayslipDisputeRequest {
  content: string;
}

export interface UpdatePayslipDisputeStatusRequest {
  status: PayslipDisputeStatus;
  resolutionNote?: string;
  revertToDraft?: boolean;
}

export interface PayslipDisputeListResponse {
  items: PayslipDisputeRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface RemindConfirmPayslipsRequest {
  payslipIds?: string[];
  payrollMonth?: string;
  branchId?: string;
  force?: boolean;
}

export interface RemindConfirmPayslipsResponse {
  remindedIds: string[];
  remindedCount: number;
  skippedCount: number;
  skipped: ConfirmBatchSkippedItem[];
}

export interface AutoConfirmRunResponse {
  skipped: boolean;
  autoConfirmEnabled: boolean;
  autoConfirmDays: number;
  confirmedIds: string[];
  confirmedCount: number;
  skippedLockedCount: number;
  skippedDisputedCount: number;
  remindedIds: string[];
  remindedCount: number;
  ranAt: string;
}

export interface PayBatchPayslipsRequest {
  payslipIds?: string[];
  payrollMonth?: string;
  branchId?: string;
  paymentMethod: PaymentMethod;
  paidAt?: string;
  note?: string;
  settleNegativeAsDebt?: boolean;
}

export interface PayBatchPayslipsResponse {
  paidIds: string[];
  paidCount: number;
  debtSettledIds: string[];
  debtSettledCount: number;
  totalPaidAmount: number;
  paymentMethod: PaymentMethod;
  paidAt: string;
  skippedCount: number;
  skipped: ConfirmBatchSkippedItem[];
}

export interface ExportBankCsvQuery {
  payrollMonth?: string;
  branchId?: string;
  status?: PayslipStatus | string;
  payslipIds?: string | string[];
  includeZeroNetPay?: boolean;
  transferNotePrefix?: string;
}

export interface PayrollFundPeriodTotals {
  employeeCount: number;
  fullTimeCount: number;
  partTimeCount: number;
  totalSalaryByWorkUnits: number;
  totalBonus: number;
  totalGrossPay: number;
  totalSocialInsuranceEmployee: number;
  totalSocialInsuranceEmployer: number;
  totalDeductions: number;
  totalAdvanceDeduction: number;
  totalPreviousDebt: number;
  totalNetPay: number;
  totalPaidAmount: number;
  totalUnpaidAmount: number;
  totalRemainingDebtAmount: number;
  byStatus: Record<PayslipStatus, number>;
}

export interface PayrollFundComparison {
  employeeCountDiff: number;
  employeeCountChangePercent: number | null;
  grossPayDiff: number;
  grossPayChangePercent: number | null;
  deductionsDiff: number;
  deductionsChangePercent: number | null;
  netPayDiff: number;
  netPayChangePercent: number | null;
  paidAmountDiff: number;
  paidAmountChangePercent: number | null;
}

export interface PayrollFundBranchItem {
  branchId: string | null;
  branchCode: string | null;
  branchName: string;
  current: PayrollFundPeriodTotals;
  previousNetPay: number;
  netPayDiff: number;
  netPayChangePercent: number | null;
  outstandingAdvanceDebt: number;
}

export interface PayrollFundTrendItem {
  payrollMonth: string;
  employeeCount: number;
  totalGrossPay: number;
  totalDeductions: number;
  totalNetPay: number;
  totalPaidAmount: number;
  totalUnpaidAmount: number;
}

export interface PayrollFundBranchAdvanceDebtItem {
  branchId: string | null;
  branchName: string;
  activeAdvanceInMonth: number;
  pendingDraftAdvance: number;
  employeeOwesAmount: number;
  companyOwesAmount: number;
  employeesWithDebtCount: number;
}

export interface PayrollFundDebtorItem {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchId: string | null;
  branchName: string | null;
  pendingDraftAdvance: number;
  carryOverDebt: number;
  employeeOwesAmount: number;
  companyOwesAmount: number;
  latestPayslipMonth: string | null;
  latestPayslipStatus: PayslipStatus | null;
}

export interface PayrollFundAdvanceDebtSummary {
  totalActiveAdvanceInMonth: number;
  totalPendingDraftAdvance: number;
  totalEmployeeOwesAmount: number;
  totalCompanyOwesAmount: number;
  employeesWithDebtCount: number;
  byBranch: PayrollFundBranchAdvanceDebtItem[];
  topDebtors: PayrollFundDebtorItem[];
}

export interface PayrollFundReportResponse {
  payrollMonth: string;
  previousMonth: string;
  branchId: string | null;
  current: PayrollFundPeriodTotals;
  previous: PayrollFundPeriodTotals;
  comparison: PayrollFundComparison;
  byBranch: PayrollFundBranchItem[];
  monthlyTrend: PayrollFundTrendItem[];
  advanceDebtSummary: PayrollFundAdvanceDebtSummary;
}
