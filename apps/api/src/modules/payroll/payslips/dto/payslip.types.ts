import type {
  PaymentMethod,
  PayrollPeriodStatus,
  PayslipDisputeSenderRole,
  PayslipDisputeStatus,
  PayslipFieldSource,
  PayslipHistoryAction,
  PayslipLineItemType,
  PayslipStatus,
  RewardPenaltyType,
} from '@nexus/database';
import type { EmployeeAdvanceDebtSummary } from '../../salary-advances/dto/salary-advance.dto';
import {
  PAYSLIP_EDITABLE_FIELDS,
  type GracePoolSummary,
  type PayslipAttendanceBonusDetail,
  type PayslipBonusBreakdownItem,
  type PayslipCompensationSnapshot,
  type PayslipDailyBreakdownItem,
  type PayslipDeductionBreakdownItem,
  type PayslipEditableField,
  type PayslipPolicySnapshot,
  type PayslipSalarySegment,
  type PayslipWarning,
} from '../payslip-engine.types';
import { isRewardPenaltyBonusType } from '../../reward-penalty/dto/reward-penalty.types';

export {
  PAYSLIP_EDITABLE_FIELDS,
  isRewardPenaltyBonusType,
};
export type {
  GracePoolSummary,
  PaymentMethod,
  PayrollPeriodStatus,
  PayslipAttendanceBonusDetail,
  PayslipBonusBreakdownItem,
  PayslipCompensationSnapshot,
  PayslipDailyBreakdownItem,
  PayslipDeductionBreakdownItem,
  PayslipDisputeSenderRole,
  PayslipDisputeStatus,
  PayslipEditableField,
  PayslipFieldSource,
  PayslipHistoryAction,
  PayslipLineItemType,
  PayslipPolicySnapshot,
  PayslipSalarySegment,
  PayslipStatus,
  PayslipWarning,
  RewardPenaltyType,
};

export const PAYSLIP_STATUSES: readonly PayslipStatus[] = [
  'DRAFT',
  'PENDING_CONFIRM',
  'CONFIRMED',
  'PAID',
  'DEBT',
  'NOT_PAID',
] as const;

export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = {
  DRAFT: 'Dự tính',
  PENDING_CONFIRM: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  PAID: 'Đã chi',
  DEBT: 'Ghi nợ',
  NOT_PAID: 'Không thanh toán',
};

export const PAYMENT_METHODS: readonly PaymentMethod[] = [
  'CASH',
  'BANK_TRANSFER',
] as const;

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Tiền mặt',
  BANK_TRANSFER: 'Chuyển khoản',
};

export const PAYROLL_PERIOD_STATUSES: readonly PayrollPeriodStatus[] = [
  'OPEN',
  'LOCKED',
] as const;

export const PAYROLL_PERIOD_STATUS_LABELS: Record<PayrollPeriodStatus, string> = {
  OPEN: 'Đang mở',
  LOCKED: 'Đã khóa',
};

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

export const PAYSLIP_PERMISSIONS = {
  READ: 'payslip:read',
  CONFIRM: 'payslip:confirm',
  PAY: 'payslip:pay',
  UPDATE: 'payslip:update',
  REOPEN: 'payslip:reopen',
  EXPORT: 'payslip:export',
} as const;

export type PayslipPermission =
  (typeof PAYSLIP_PERMISSIONS)[keyof typeof PAYSLIP_PERMISSIONS];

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

export const PAYSLIP_LINE_ITEM_TYPES: readonly PayslipLineItemType[] = [
  'OTHER_BONUS',
  'OTHER_PENALTY',
  'SALARY_ADVANCE',
] as const;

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
  advanceDate: string | null;
  sortOrder: number;
  createdById: string | null;
  createdByName?: string | null;
  updatedById: string | null;
  createdAt: string;
  updatedAt: string;
}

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

export const REWARD_PENALTY_TYPE_LABELS: Record<RewardPenaltyType, string> = {
  POINT_BONUS: 'Thưởng điểm',
  OTHER_BONUS: 'Thưởng khác',
  WORK_PENALTY: 'Phạt công việc',
  DAMAGE_SHIP_COMPENSATION: 'Đền hàng/đền ship',
  OTHER_DEDUCTION: 'Trừ khác',
};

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
  category: RewardPenaltyType;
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

export interface PayslipDetailResponse {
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

  hourlyRate: number;
  baseSalary: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  totalBaseSalary: number;
  salaryByWorkUnits: number;

  segments: PayslipSalarySegment[];
  compensationSnapshot: PayslipCompensationSnapshot | null;
  dailyBreakdown: PayslipDailyBreakdownItem[];
  warnings: PayslipWarning[];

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
  bonusBreakdown: PayslipBonusBreakdownItem[];
  grossPay: number;
  grossTotal: number;

  lateMinutes: number;
  latePenalty: number;
  earlyLeaveMinutes: number;
  earlyLeavePenalty: number;
  missingPunchCount: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  socialInsuranceEmployerAmount: number;
  otherDeduction: number;
  advanceDeduction: number;
  previousDebt: number;
  previousBalance: number;
  totalDeductions: number;
  deductionBreakdown: PayslipDeductionBreakdownItem[];

  gracePoolSummary: GracePoolSummary | null;
  policySnapshot: PayslipPolicySnapshot | null;

  netPay: number;
  paidAmount: number | null;
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote: string | null;
  note: string | null;

  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;

  calculatedAt: string | null;
  timesheetConfirmedAt: string | null;
  timesheetConfirmedById: string | null;
  timesheetConfirmedByName?: string | null;
  confirmedAt: string | null;
  confirmedById: string | null;
  confirmedByName?: string | null;
  confirmedOnBehalf: boolean;
  confirmReason: string | null;
  autoConfirmDueAt: string | null;
  autoConfirmed: boolean;
  lastConfirmReminderAt: string | null;
  confirmReminderCount: number;
  disputeStatus: PayslipDisputeStatus | null;
  paidAt: string | null;
  paidById: string | null;
  paidByName?: string | null;
  debtMarkedAt: string | null;
  debtMarkedById: string | null;
  debtMarkedByName?: string | null;
  debtNote: string | null;
  notPaidAt: string | null;
  notPaidById: string | null;
  notPaidByName?: string | null;
  notPaidReason: string | null;
  feedbackAt: string | null;
  feedbackById: string | null;
  feedbackByName?: string | null;
  feedbackNote: string | null;
  reopenedAt: string | null;
  reopenedById: string | null;
  reopenedByName?: string | null;
  reopenReason: string | null;
  needsRecalc: boolean;
  recalcVersion: number;
  recalcError: string | null;
  createdAt: string;
  updatedAt: string;

  companyInfo: PayslipCompanyInfoDto;

  inputs: PayslipInputItem[];
  lineItems: PayslipLineItem[];
  otherBonusItems: PayslipLineItem[];
  otherPenaltyItems: PayslipLineItem[];
  salaryAdvanceItems: PayslipLineItem[];
  rewardPenalties: PayslipRewardPenaltyLine[];
  histories: PayslipHistoryItem[];
  disputes: PayslipDisputeRecord[];
  bankInfo: PayslipEmployeeBankInfo;
  personalAdvanceSummary?: EmployeeAdvanceDebtSummary | null;
  periodStatus: PayrollPeriodStatus;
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
  previousDebt: number;
  previousBalance: number;
  netPay: number;
  paidAmount: number | null;
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote: string | null;
  confirmedAt: string | null;
  confirmedOnBehalf: boolean;
  confirmReason: string | null;
  autoConfirmDueAt: string | null;
  autoConfirmed: boolean;
  disputeStatus: PayslipDisputeStatus | null;
  openDisputeCount: number;
  canSelfConfirm: boolean;
  canSubmitDispute: boolean;
  pdfDownloadUrl: string;
  notPaidReason: string | null;
  feedbackNote: string | null;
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

  hourlyRate: number;
  baseSalary: number;
  seniorityAllowance: number;
  responsibilityAllowance: number;
  totalBaseSalary: number;
  salaryByWorkUnits: number;
  segments: PayslipSalarySegment[];
  segmentCount: number;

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
  grossTotal: number;

  lateMinutes: number;
  latePenalty: number;
  earlyLeaveMinutes: number;
  earlyLeavePenalty: number;
  missingPunchCount: number;
  missingPunchPenalty: number;
  workPenalty: number;
  workCompensationPenalty: number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: number;
  socialInsuranceRate: number;
  socialInsuranceDeduction: number;
  socialInsuranceEmployerAmount: number;
  otherDeduction: number;
  advanceDeduction: number;
  previousDebt: number;
  previousBalance: number;
  totalDeductions: number;

  netPay: number;
  paidAmount: number | null;
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote: string | null;
  confirmedAt: string | null;
  confirmedOnBehalf: boolean;
  confirmReason: string | null;
  autoConfirmDueAt: string | null;
  autoConfirmed: boolean;
  disputeStatus: PayslipDisputeStatus | null;
  notPaidReason: string | null;
  debtNote: string | null;
  feedbackNote: string | null;
  note: string | null;

  warnings: PayslipWarning[];
  hasWarning: boolean;
  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;
  latestHistory: PayslipHistoryItem | null;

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
  totalPreviousDebt: number;
  totalPreviousBalance: number;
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

export interface PrintBatchPayslipsResponse {
  items: PayslipDetailResponse[];
  total: number;
  printedAt: string;
  companyInfo?: PayslipCompanyInfoDto;
}

export interface ConfirmBatchSkippedItem {
  payslipId: string;
  employeeNo: string;
  fullName: string;
  reason: string;
}

export type PreLockWarningCode =
  | 'TIMESHEET_NOT_LOCKED'
  | 'PENDING_APPROVAL_REQUESTS'
  | 'MISSING_COMPENSATION'
  | 'NEGATIVE_NET_PAY'
  | 'SALARY_ADVANCE_EXCEEDS_LIMIT'
  | 'UNFINALIZED_PAYSLIPS';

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

export interface ConfirmBatchPayslipsResponse {
  confirmedIds: string[];
  confirmedCount: number;
  skippedCount: number;
  skipped: ConfirmBatchSkippedItem[];
  preLockWarnings?: PreLockWarningsResponse | null;
}

export const PAYSLIP_DISPUTE_STATUSES: readonly PayslipDisputeStatus[] = [
  'OPEN',
  'IN_PROGRESS',
  'RESOLVED',
  'CLOSED',
] as const;

export const PAYSLIP_DISPUTE_STATUS_LABELS: Record<PayslipDisputeStatus, string> = {
  OPEN: 'Đang mở',
  IN_PROGRESS: 'Đang trao đổi',
  RESOLVED: 'Đã giải quyết',
  CLOSED: 'Đã đóng',
};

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

export interface PayslipDisputeListResponse {
  items: PayslipDisputeRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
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
