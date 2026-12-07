import type { PaymentMethod, PayslipStatus } from './payslip';

export const SALARY_ADVANCE_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type SalaryAdvanceStatus = (typeof SALARY_ADVANCE_STATUSES)[number];

export const SALARY_ADVANCE_STATUS_LABELS: Record<SalaryAdvanceStatus, string> = {
  ACTIVE: 'Đang hiệu lực',
  CANCELLED: 'Đã hủy',
};

export const SALARY_ADVANCE_WARNING_CODES = [
  'ADVANCE_EXCEEDS_ESTIMATED_SALARY',
  'ADVANCE_EXCEEDS_PERCENT_LIMIT',
  'NO_ESTIMATED_SALARY',
] as const;
export type SalaryAdvanceWarningCode =
  (typeof SALARY_ADVANCE_WARNING_CODES)[number];

export interface SalaryAdvanceWarning {
  code: SalaryAdvanceWarningCode;
  message: string;
  totalActiveAdvance: number;
  estimatedSalary: number;
  limitPercent: number | null;
  limitAmount: number | null;
}

export interface SalaryAdvanceRecord {
  id: string;
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchId: string | null;
  branchName: string | null;
  year: number;
  month: number;
  payrollMonth: string;
  amount: number;
  reason: string;
  advanceDate: string;
  paymentMethod: PaymentMethod;
  note: string | null;
  status: SalaryAdvanceStatus;
  payslipId: string | null;
  payslipStatus: PayslipStatus | null;
  createdById: string | null;
  createdByName: string | null;
  updatedById: string | null;
  updatedByName: string | null;
  cancelledById: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SalaryAdvanceMutationResponse extends SalaryAdvanceRecord {
  warnings: SalaryAdvanceWarning[];
}

export interface SalaryAdvanceListQuery {
  year?: number;
  month?: number;
  payrollMonth?: string;
  branchId?: string;
  employeeId?: string;
  status?: SalaryAdvanceStatus;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface SalaryAdvanceListSummary {
  totalCount: number;
  activeCount: number;
  cancelledCount: number;
  totalActiveAmount: number;
  totalCancelledAmount: number;
}

export interface SalaryAdvanceListResponse {
  items: SalaryAdvanceRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: SalaryAdvanceListSummary;
}

export interface CreateSalaryAdvancePayload {
  employeeId: string;
  year?: number;
  month?: number;
  payrollMonth?: string;
  amount: number;
  reason: string;
  advanceDate?: string;
  paymentMethod?: PaymentMethod;
  note?: string | null;
}

export interface UpdateSalaryAdvancePayload {
  amount?: number;
  reason?: string;
  advanceDate?: string;
  paymentMethod?: PaymentMethod;
  note?: string | null;
}

export interface CancelSalaryAdvancePayload {
  reason: string;
}

export interface EmployeeAdvanceDebtSummary {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchId: string | null;
  branchName: string | null;
  departmentName: string | null;
  totalAdvanced: number;
  totalDeducted: number;
  pendingDraftAdvance: number;
  /** Signed balance from latest finalized payslip: < 0 employee owes company, > 0 company owes employee */
  carryOverDebt: number;
  employeeOwesAmount: number;
  companyOwesAmount: number;
  activeAdvanceCount: number;
  lastAdvanceDate: string | null;
  latestPayslipMonth: string | null;
  latestPayslipStatus: PayslipStatus | null;
}

export interface AdvanceDebtLedgerListQuery {
  employeeId?: string;
  branchId?: string;
  year?: number;
  onlyWithBalance?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AdvanceDebtLedgerListResponse {
  items: EmployeeAdvanceDebtSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: {
    totalEmployees: number;
    totalAdvanced: number;
    totalDeducted: number;
    totalPendingDraftAdvance: number;
    totalEmployeeOwes: number;
    totalCompanyOwes: number;
  };
}

export interface EmployeePeriodSettlementItem {
  payslipId: string;
  idLabel: string;
  payrollMonth: string;
  status: PayslipStatus;
  advanceDeduction: number;
  previousDebt: number;
  netPay: number;
  paidAmount: number | null;
  remainingDebtAmount: number;
  isPartialPayment: boolean;
  carryOverToNextMonth: number;
  paymentMethod: PaymentMethod | null;
  paidAt: string | null;
}

export interface EmployeeAdvanceDebtLedgerResponse {
  summary: EmployeeAdvanceDebtSummary;
  advances: SalaryAdvanceRecord[];
  periodSettlements: EmployeePeriodSettlementItem[];
}
