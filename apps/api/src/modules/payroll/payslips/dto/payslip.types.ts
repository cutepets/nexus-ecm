import type {
  PayslipFieldSource,
  PayslipHistoryAction,
  PayslipLineItemType,
  PayslipStatus,
  RewardPenaltyType,
} from '@nexus/database';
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
  PayslipAttendanceBonusDetail,
  PayslipBonusBreakdownItem,
  PayslipCompensationSnapshot,
  PayslipDailyBreakdownItem,
  PayslipDeductionBreakdownItem,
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
  'PAID',
] as const;

export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = {
  DRAFT: 'Dự tính',
  PENDING_CONFIRM: 'Chờ xác nhận',
  PAID: 'Đã trả',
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
  CONFIRMED: 'Xác nhận công',
  PAID: 'Ghi nhận đã trả lương',
  REOPENED: 'Mở lại phiếu lương',
  PRINT_BATCH: 'In hàng loạt phiếu lương',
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
  note: string | null;

  fieldSources: Partial<Record<string, PayslipFieldSource>>;
  manualReasons: Partial<Record<string, string>>;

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
  previousDebt: number;
  previousBalance: number;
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
  paidCount: number;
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
