import { BadRequestException } from '@nestjs/common';
import type {
  EmploymentType,
  PaymentMethod,
  PayrollPeriodStatus,
  PayslipHistoryAction,
  PayslipStatus,
  Prisma,
} from '@nexus/database';
import {
  DEFAULT_COMPANY_TIMEZONE,
  isoDateInTimeZone,
  resolveSafeTimezone,
  workDateFromIsoDate,
} from '../../common/utils/company-time';

export const PAYROLL_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
export const MAX_INTEGRATION_PAYROLL_MONTHS = 12;

export const PAYSLIP_STATUS_LIST = [
  'DRAFT',
  'PENDING_CONFIRM',
  'CONFIRMED',
  'PAID',
  'DEBT',
  'NOT_PAID',
] as const satisfies readonly PayslipStatus[];

export const PAYMENT_HISTORY_ACTIONS = [
  'PAID',
  'PARTIAL_PAID',
  'MARKED_DEBT',
  'MARKED_NOT_PAID',
  'REOPENED',
] as const satisfies readonly PayslipHistoryAction[];

export interface IntegrationPayrollQueryInput {
  payrollMonth?: string;
  fromMonth?: string;
  toMonth?: string;
  status?: string;
  branchId?: string;
  includeDirectors?: boolean | 'true' | 'false';
}

export interface ResolvedPayrollMonthRange {
  months: string[];
  fromMonth: string;
  toMonth: string;
  startDate: Date;
  endDate: Date;
}

export interface PayrollBranchRef {
  id: string;
  code: string;
  name: string;
}

export interface RawPayrollPeriodRow {
  id: string;
  payrollMonth: string;
  status: PayrollPeriodStatus;
  lockedAt: Date | null;
  updatedAt: Date;
}

export interface RawPayrollPayslipRow {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  branchId: string | null;
  employeeNoSnapshot: string;
  fullNameSnapshot: string;
  employmentTypeSnapshot: EmploymentType;
  branchNameSnapshot: string | null;
  status: PayslipStatus;
  hoursPerWorkUnit: Prisma.Decimal | number;
  standardWorkUnits: number;
  regularHours: Prisma.Decimal | number;
  overtimeHours: Prisma.Decimal | number;
  overtimeWeightedHours: Prisma.Decimal | number;
  totalHours: Prisma.Decimal | number;
  actualWorkUnits: Prisma.Decimal | number;
  probationDays: number;
  officialDays: number;
  probationPay: Prisma.Decimal | number;
  officialPay: Prisma.Decimal | number;
  baseSalary: Prisma.Decimal | number;
  seniorityAllowance: Prisma.Decimal | number;
  responsibilityAllowance: Prisma.Decimal | number;
  totalBaseSalary: Prisma.Decimal | number;
  salaryByWorkUnits: Prisma.Decimal | number;
  attendanceBonus: Prisma.Decimal | number;
  pointBonus: Prisma.Decimal | number;
  salesBonus: Prisma.Decimal | number;
  spaBonus: Prisma.Decimal | number;
  hotelBonus: Prisma.Decimal | number;
  holidayBonus: Prisma.Decimal | number;
  otherBonus: Prisma.Decimal | number;
  totalBonus: Prisma.Decimal | number;
  grossPay: Prisma.Decimal | number;
  latePenalty: Prisma.Decimal | number;
  earlyLeavePenalty: Prisma.Decimal | number;
  missingPunchPenalty: Prisma.Decimal | number;
  workPenalty: Prisma.Decimal | number;
  workCompensationPenalty: Prisma.Decimal | number;
  otherDeduction: Prisma.Decimal | number;
  socialInsuranceApplies: boolean;
  socialInsuranceSalary: Prisma.Decimal | number;
  socialInsuranceRate: Prisma.Decimal | number;
  socialInsuranceDeduction: Prisma.Decimal | number;
  socialInsuranceEmployerAmount: Prisma.Decimal | number;
  advanceDeduction: Prisma.Decimal | number;
  previousDebt: Prisma.Decimal | number;
  totalDeductions: Prisma.Decimal | number;
  netPay: Prisma.Decimal | number;
  paidAmount: Prisma.Decimal | number | null;
  remainingDebtAmount: Prisma.Decimal | number;
  isPartialPayment: boolean;
  paymentMethod: PaymentMethod | null;
  paymentNote: string | null;
  paidAt: Date | null;
  confirmedAt: Date | null;
  calculatedAt: Date | null;
  updatedAt: Date;
  dailyBreakdown: unknown;
  policySnapshot: unknown;
  branch: PayrollBranchRef | null;
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
    jobTitle: string | null;
    primaryBranchId: string | null;
    primaryBranch: PayrollBranchRef | null;
    position: { title: string } | null;
    user: {
      isSuperAdmin?: boolean;
      roles: Array<{ role: { code: string; name: string } }>;
    } | null;
  } | null;
}

export interface RawPayrollAttendanceRow {
  id: string;
  employeeId: string;
  workDate: Date;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  status: string;
  approvalStatus: string;
  checkInLocation: { branch: PayrollBranchRef | null } | null;
  checkOutLocation: { branch: PayrollBranchRef | null } | null;
}

export interface RawPayrollPaymentHistoryRow {
  id: string;
  payslipId: string;
  action: PayslipHistoryAction;
  fromStatus: PayslipStatus | null;
  toStatus: PayslipStatus | null;
  paidAmount: Prisma.Decimal | number | null;
  note: string | null;
  reason: string | null;
  createdAt: Date;
}

interface RawDailyBreakdownEntry {
  date?: unknown;
  attendanceId?: unknown;
  attendanceApprovalStatus?: unknown;
  workUnits?: unknown;
  payableHours?: unknown;
  regularHours?: unknown;
  overtimeHours?: unknown;
  dailyPay?: unknown;
  missingPunch?: unknown;
  hasApprovedLeave?: unknown;
}

export type IntegrationPayrollPaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'DEBT' | 'NOT_PAID';

export type IntegrationPayrollPeriodLifecycleStatus =
  | 'OPEN'
  | 'DRAFT'
  | 'PENDING_CONFIRM'
  | 'CONFIRMED'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'LOCKED';

export interface IntegrationPayrollDailyAttendanceItem {
  date: string;
  attendanceId: string | null;
  branchId: string | null;
  branchCode: string | null;
  branchName: string | null;
  branchSource: 'CHECK_IN_LOCATION' | 'CHECK_OUT_LOCATION' | 'HOME_BRANCH_FALLBACK' | 'UNASSIGNED';
  workDays: number;
  workUnits: number;
  workHours: number;
  regularHours: number;
  overtimeHours: number;
  dailyPay: number;
  checkInAt: string | null;
  checkOutAt: string | null;
  status: string;
  approvalStatus: string | null;
  missingPunch: boolean;
  hasApprovedLeave: boolean;
}

export interface IntegrationPayrollBranchAttendanceSummary {
  branchId: string | null;
  branchCode: string | null;
  branchName: string;
  workDays: number;
  workUnits: number;
  workHours: number;
  dailyPay: number;
  allocationRatio: number;
  allocationSource: 'ATTENDANCE' | 'HOME_BRANCH_FALLBACK' | 'UNASSIGNED_FALLBACK';
  allocatedAccrualEmployerCost: number;
}

export interface IntegrationPayrollPayslipItem {
  id: string;
  idLabel: string;
  payrollMonth: string;
  employeeId: string;
  employeeCode: string;
  employeeNo: string;
  fullName: string;
  jobTitle: string | null;
  employmentType: EmploymentType;
  homeBranchId: string | null;
  homeBranchCode: string | null;
  homeBranchName: string | null;
  status: PayslipStatus;
  paymentStatus: IntegrationPayrollPaymentStatus;
  workSummary: {
    standardWorkUnits: number;
    hoursPerWorkUnit: number;
    actualWorkUnits: number;
    regularHours: number;
    overtimeHours: number;
    overtimeWeightedHours: number;
    totalHours: number;
    probationDays: number;
    officialDays: number;
  };
  earnings: {
    baseSalary: number;
    seniorityAllowance: number;
    responsibilityAllowance: number;
    totalBaseSalary: number;
    probationPay: number;
    officialPay: number;
    salaryByWorkUnits: number;
    attendanceBonus: number;
    pointBonus: number;
    salesBonus: number;
    spaBonus: number;
    hotelBonus: number;
    holidayBonus: number;
    otherBonus: number;
    totalBonus: number;
    grossPay: number;
  };
  deductions: {
    latePenalty: number;
    earlyLeavePenalty: number;
    missingPunchPenalty: number;
    workPenalty: number;
    workCompensationPenalty: number;
    otherDeduction: number;
    totalWorkPenalties: number;
    employeeSocialInsurance: number;
    advanceDeduction: number;
    previousDebt: number;
    totalDeductions: number;
  };
  employerInsurance: {
    applies: boolean;
    salaryBase: number;
    employerRatePercent: number;
    socialInsuranceAmount: number;
    unionFeeAmount: number;
    totalEmployerInsurance: number;
    employeeRatePercent: number;
    employeeDeductionAmount: number;
  };
  accrualCost: {
    grossPay: number;
    totalWorkPenalties: number;
    netEmployerWage: number;
    employerInsuranceAmount: number;
    totalEmployerCost: number;
  };
  netPay: number;
  paidAmount: number;
  remainingAmount: number;
  payment: {
    status: IntegrationPayrollPaymentStatus;
    paidAmount: number;
    remainingAmount: number;
    remainingDebtAmount: number;
    isPartialPayment: boolean;
    paymentMethod: PaymentMethod | null;
    paidAt: string | null;
    paymentNote: string | null;
    history: Array<{
      id: string;
      action: PayslipHistoryAction;
      fromStatus: PayslipStatus | null;
      toStatus: PayslipStatus | null;
      paidAmount: number | null;
      note: string | null;
      createdAt: string;
    }>;
  };
  attendanceSummaryByBranch: IntegrationPayrollBranchAttendanceSummary[];
  dailyAttendance: IntegrationPayrollDailyAttendanceItem[];
  confirmedAt: string | null;
  calculatedAt: string | null;
  updatedAt: string;
}

export interface IntegrationPayrollPeriodBranchTotal {
  branchId: string | null;
  branchCode: string | null;
  branchName: string;
  employeeCount: number;
  workDays: number;
  workUnits: number;
  workHours: number;
  allocatedGrossPay: number;
  allocatedWorkPenalties: number;
  allocatedEmployerInsurance: number;
  allocatedAccrualEmployerCost: number;
  allocatedPaidAmount: number;
  allocatedRemainingAmount: number;
}

export interface IntegrationPayrollPeriodItem {
  id: string | null;
  payrollMonth: string;
  name: string;
  periodType: 'MONTHLY';
  lockStatus: PayrollPeriodStatus;
  status: IntegrationPayrollPeriodLifecycleStatus;
  lockedAt: string | null;
  updatedAt: string | null;
  summary: {
    employeeCount: number;
    byStatus: Record<PayslipStatus, number>;
    totalSalaryByWorkUnits: number;
    totalBonus: number;
    totalGrossPay: number;
    totalWorkPenalties: number;
    totalEmployeeSocialInsurance: number;
    totalEmployerInsurance: number;
    totalAccrualEmployerCost: number;
    totalAdvanceDeduction: number;
    totalPreviousDebt: number;
    totalNetPay: number;
    totalPaidAmount: number;
    totalRemainingAmount: number;
    branchTotals: IntegrationPayrollPeriodBranchTotal[];
  };
}

export interface IntegrationPayrollResponse {
  integration: string;
  timezone: string;
  currency: 'VND';
  query: {
    fromMonth: string;
    toMonth: string;
    months: string[];
    statuses: PayslipStatus[] | null;
    branchId: string | null;
    includeDirectors: boolean;
  };
  periods: IntegrationPayrollPeriodItem[];
  payslips: IntegrationPayrollPayslipItem[];
}

export function round2(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function round4(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 10_000) / 10_000;
  return rounded === 0 ? 0 : rounded;
}

export function round6(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  const rounded = Math.round(num * 1_000_000) / 1_000_000;
  return rounded === 0 ? 0 : rounded;
}

function assertPayrollMonthFormat(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!PAYROLL_MONTH_PATTERN.test(trimmed)) {
    throw new BadRequestException(`${fieldName} phải có định dạng YYYY-MM hợp lệ (ví dụ 2026-12)`);
  }
  return trimmed;
}

function expandPayrollMonths(fromMonth: string, toMonth: string): string[] {
  const [fromYear, fromM] = fromMonth.split('-').map(Number);
  const [toYear, toM] = toMonth.split('-').map(Number);
  const startIndex = fromYear * 12 + (fromM - 1);
  const endIndex = toYear * 12 + (toM - 1);
  if (startIndex > endIndex) {
    throw new BadRequestException('fromMonth phải nhỏ hơn hoặc bằng toMonth');
  }
  const totalMonths = endIndex - startIndex + 1;
  if (totalMonths > MAX_INTEGRATION_PAYROLL_MONTHS) {
    throw new BadRequestException(
      `Khoảng tháng lương tối đa là ${MAX_INTEGRATION_PAYROLL_MONTHS} tháng mỗi lần truy vấn`,
    );
  }
  const months: string[] = [];
  for (let idx = startIndex; idx <= endIndex; idx += 1) {
    const year = Math.floor(idx / 12);
    const month = (idx % 12) + 1;
    months.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return months;
}

export function resolvePayrollMonthsQuery(
  query: Pick<IntegrationPayrollQueryInput, 'payrollMonth' | 'fromMonth' | 'toMonth'>,
  timeZone: string = DEFAULT_COMPANY_TIMEZONE,
  now: Date = new Date(),
): ResolvedPayrollMonthRange {
  const hasSingle = query.payrollMonth !== undefined;
  const hasRange = query.fromMonth !== undefined || query.toMonth !== undefined;

  if (hasSingle && hasRange) {
    throw new BadRequestException('Không dùng đồng thời payrollMonth và fromMonth/toMonth');
  }

  let fromMonth: string;
  let toMonth: string;

  if (hasSingle) {
    const validated = assertPayrollMonthFormat(String(query.payrollMonth ?? ''), 'payrollMonth');
    fromMonth = validated;
    toMonth = validated;
  } else if (hasRange) {
    const parsedFrom =
      query.fromMonth !== undefined
        ? assertPayrollMonthFormat(String(query.fromMonth), 'fromMonth')
        : undefined;
    const parsedTo =
      query.toMonth !== undefined
        ? assertPayrollMonthFormat(String(query.toMonth), 'toMonth')
        : undefined;
    fromMonth = parsedFrom ?? parsedTo ?? '';
    toMonth = parsedTo ?? parsedFrom ?? '';
  } else {
    const safeTz = resolveSafeTimezone(timeZone);
    const currentMonth = isoDateInTimeZone(now, safeTz).slice(0, 7);
    fromMonth = currentMonth;
    toMonth = currentMonth;
  }

  const months = expandPayrollMonths(fromMonth, toMonth);
  const [toYear, toM] = toMonth.split('-').map(Number);
  const startDate = workDateFromIsoDate(`${fromMonth}-01`);
  const endDate = new Date(Date.UTC(toYear, toM, 0));

  return {
    months,
    fromMonth,
    toMonth,
    startDate,
    endDate,
  };
}

export function parsePayrollStatusesQuery(raw?: string): PayslipStatus[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new BadRequestException(
      `status phải thuộc một hoặc nhiều giá trị: ${PAYSLIP_STATUS_LIST.join(', ')}`,
    );
  }
  const allowed = new Set<string>(PAYSLIP_STATUS_LIST);
  const unique: PayslipStatus[] = [];
  const seen = new Set<string>();
  for (const part of trimmed.split(',')) {
    const token = part.trim().toUpperCase();
    if (!token || !allowed.has(token)) {
      throw new BadRequestException(
        `status không hợp lệ (${part.trim() || 'rỗng'}). Giá trị hợp lệ: ${PAYSLIP_STATUS_LIST.join(', ')}`,
      );
    }
    if (!seen.has(token)) {
      seen.add(token);
      unique.push(token as PayslipStatus);
    }
  }
  return unique;
}

export function parseBooleanQueryFlag(
  raw: boolean | string | undefined,
  fieldName: string,
  defaultValue = false,
): boolean {
  if (raw === undefined || raw === '') return defaultValue;
  if (raw === true || raw === 'true') return true;
  if (raw === false || raw === 'false') return false;
  throw new BadRequestException(`${fieldName} phải là true hoặc false`);
}

export function resolveVnDateString(
  value: Date | string,
  timeZone: string = DEFAULT_COMPANY_TIMEZONE,
): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return trimmed;
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return isoDateInTimeZone(parsed, timeZone);
    }
    return trimmed;
  }
  return isoDateInTimeZone(value, timeZone);
}

function extractEmployerInsuranceRate(
  policySnapshot: unknown,
  salaryBase: number,
  employerAmount: number,
): number {
  if (policySnapshot && typeof policySnapshot === 'object') {
    const policy = (policySnapshot as { policy?: Record<string, unknown> }).policy;
    if (policy && typeof policy === 'object') {
      const rate = Number(policy.socialInsuranceEmployerRate);
      if (Number.isFinite(rate) && rate >= 0) {
        return round2(rate);
      }
    }
  }
  if (salaryBase > 0 && employerAmount > 0) {
    return round2((employerAmount / salaryBase) * 100);
  }
  return 0;
}

function computePaymentMetrics(row: RawPayrollPayslipRow): {
  paymentStatus: IntegrationPayrollPaymentStatus;
  paidAmount: number;
  remainingAmount: number;
  remainingDebtAmount: number;
} {
  const netPay = round2(row.netPay);
  const rawPaid =
    row.paidAmount !== null && row.paidAmount !== undefined
      ? round2(row.paidAmount)
      : row.status === 'PAID'
        ? Math.max(0, netPay)
        : 0;
  const remainingDebtAmount = round2(row.remainingDebtAmount);

  let remainingAmount = 0;
  let paymentStatus: IntegrationPayrollPaymentStatus = 'UNPAID';

  if (row.status === 'PAID') {
    paymentStatus = 'PAID';
    remainingAmount = Math.max(0, round2(netPay - rawPaid));
  } else if (row.status === 'DEBT') {
    paymentStatus = row.isPartialPayment || rawPaid > 0 ? 'PARTIAL' : 'DEBT';
    if (remainingDebtAmount > 0) {
      remainingAmount = remainingDebtAmount;
    } else if (netPay > 0) {
      remainingAmount = Math.max(0, round2(netPay - rawPaid));
    } else {
      remainingAmount = 0;
    }
  } else if (row.status === 'NOT_PAID') {
    paymentStatus = 'NOT_PAID';
    remainingAmount = 0;
  } else {
    paymentStatus = 'UNPAID';
    remainingAmount = Math.max(0, round2(netPay - rawPaid));
  }

  return {
    paymentStatus,
    paidAmount: rawPaid,
    remainingAmount,
    remainingDebtAmount,
  };
}

function distributeAmountByRatios(totalAmount: number, ratios: number[]): number[] {
  if (ratios.length === 0) return [];
  if (ratios.length === 1) return [round2(totalAmount)];
  const allocated = ratios.map((ratio) => round2(totalAmount * ratio));
  const sum = round2(allocated.reduce((acc, val) => acc + val, 0));
  const diff = round2(totalAmount - sum);
  if (diff !== 0) {
    let largestIdx = 0;
    for (let i = 1; i < ratios.length; i += 1) {
      if (ratios[i] > ratios[largestIdx]) largestIdx = i;
    }
    allocated[largestIdx] = round2(allocated[largestIdx] + diff);
  }
  return allocated;
}

function normalizeRatios(weights: number[]): number[] {
  const total = weights.reduce((acc, w) => acc + w, 0);
  if (total <= 0) {
    return weights.map((_, idx) => (idx === 0 ? 1 : 0));
  }
  const ratios = weights.map((w) => round6(w / total));
  const sum = round6(ratios.reduce((acc, r) => acc + r, 0));
  const diff = round6(1 - sum);
  if (diff !== 0 && ratios.length > 0) {
    let largestIdx = 0;
    for (let i = 1; i < weights.length; i += 1) {
      if (weights[i] > weights[largestIdx]) largestIdx = i;
    }
    ratios[largestIdx] = round6(ratios[largestIdx] + diff);
  }
  return ratios;
}

function derivePeriodLifecycleStatus(
  lockStatus: PayrollPeriodStatus,
  payslips: IntegrationPayrollPayslipItem[],
): IntegrationPayrollPeriodLifecycleStatus {
  if (lockStatus === 'LOCKED') return 'LOCKED';
  if (payslips.length === 0) return 'OPEN';
  const allPaid = payslips.every((p) => p.status === 'PAID');
  if (allPaid) return 'PAID';
  const anyPaidOrPartial = payslips.some(
    (p) => p.status === 'PAID' || (p.status === 'DEBT' && p.paidAmount > 0),
  );
  if (anyPaidOrPartial) return 'PARTIALLY_PAID';
  const allConfirmedOrBeyond = payslips.every((p) =>
    ['CONFIRMED', 'PAID', 'DEBT', 'NOT_PAID'].includes(p.status),
  );
  if (allConfirmedOrBeyond) return 'CONFIRMED';
  if (payslips.some((p) => p.status === 'PENDING_CONFIRM')) return 'PENDING_CONFIRM';
  return 'DRAFT';
}

function formatPeriodName(payrollMonth: string): string {
  const [year, month] = payrollMonth.split('-');
  return `Kỳ lương tháng ${month}/${year}`;
}

export function buildIntegrationPayrollResponse(params: {
  integration: string;
  timeZone: string;
  months: string[];
  fromMonth: string;
  toMonth: string;
  statuses: PayslipStatus[] | undefined;
  branchId: string | undefined;
  allowedBranchIds: string[] | null;
  includeDirectors: boolean;
  periodRows: RawPayrollPeriodRow[];
  payslipRows: RawPayrollPayslipRow[];
  attendanceRows: RawPayrollAttendanceRow[];
  paymentHistoryRows: RawPayrollPaymentHistoryRow[];
}): IntegrationPayrollResponse {
  const safeTz = resolveSafeTimezone(params.timeZone);
  const allowedBranchSet = params.allowedBranchIds ? new Set(params.allowedBranchIds) : null;

  const periodByMonth = new Map<string, RawPayrollPeriodRow>();
  for (const period of params.periodRows) {
    periodByMonth.set(period.payrollMonth, period);
  }

  const attendanceById = new Map<string, RawPayrollAttendanceRow>();
  const attendanceByEmpMonth = new Map<string, Map<string, RawPayrollAttendanceRow>>();
  for (const att of params.attendanceRows) {
    attendanceById.set(att.id, att);
    const vnDate = resolveVnDateString(att.workDate, safeTz);
    const monthKey = `${att.employeeId}:${vnDate.slice(0, 7)}`;
    let dateMap = attendanceByEmpMonth.get(monthKey);
    if (!dateMap) {
      dateMap = new Map<string, RawPayrollAttendanceRow>();
      attendanceByEmpMonth.set(monthKey, dateMap);
    }
    dateMap.set(vnDate, att);
  }

  const historiesByPayslipId = new Map<string, RawPayrollPaymentHistoryRow[]>();
  for (const history of params.paymentHistoryRows) {
    const list = historiesByPayslipId.get(history.payslipId) ?? [];
    list.push(history);
    historiesByPayslipId.set(history.payslipId, list);
  }

  const payslips: IntegrationPayrollPayslipItem[] = [];

  for (const row of params.payslipRows) {
    const homeBranchId = row.branchId ?? row.employee?.primaryBranchId ?? null;
    const homeBranchCode = row.branch?.code ?? row.employee?.primaryBranch?.code ?? null;
    const homeBranchName =
      row.branch?.name ?? row.branchNameSnapshot ?? row.employee?.primaryBranch?.name ?? null;

    const empMonthAttendance =
      attendanceByEmpMonth.get(`${row.employeeId}:${row.payrollMonth}`) ??
      new Map<string, RawPayrollAttendanceRow>();

    const dailyMap = new Map<string, IntegrationPayrollDailyAttendanceItem>();
    const breakdownItems = Array.isArray(row.dailyBreakdown)
      ? (row.dailyBreakdown as RawDailyBreakdownEntry[])
      : [];

    const resolveDailyBranch = (att: RawPayrollAttendanceRow | undefined) => {
      if (att?.checkInLocation?.branch) {
        return {
          branchId: att.checkInLocation.branch.id,
          branchCode: att.checkInLocation.branch.code,
          branchName: att.checkInLocation.branch.name,
          branchSource: 'CHECK_IN_LOCATION' as const,
        };
      }
      if (att?.checkOutLocation?.branch) {
        return {
          branchId: att.checkOutLocation.branch.id,
          branchCode: att.checkOutLocation.branch.code,
          branchName: att.checkOutLocation.branch.name,
          branchSource: 'CHECK_OUT_LOCATION' as const,
        };
      }
      if (homeBranchId) {
        return {
          branchId: homeBranchId,
          branchCode: homeBranchCode,
          branchName: homeBranchName,
          branchSource: 'HOME_BRANCH_FALLBACK' as const,
        };
      }
      return {
        branchId: null,
        branchCode: null,
        branchName: null,
        branchSource: 'UNASSIGNED' as const,
      };
    };

    for (const item of breakdownItems) {
      const dateStr =
        typeof item.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item.date.trim())
          ? item.date.trim()
          : null;
      if (!dateStr?.startsWith(`${row.payrollMonth}-`)) continue;

      const attId =
        typeof item.attendanceId === 'string' && item.attendanceId ? item.attendanceId : null;
      const att =
        (attId ? attendanceById.get(attId) : undefined) ?? empMonthAttendance.get(dateStr);
      const workUnits = round4(item.workUnits);
      const workHours = round2(item.payableHours);
      const hasApprovedLeave = Boolean(item.hasApprovedLeave);

      if (!att && workUnits <= 0 && workHours <= 0 && !hasApprovedLeave) {
        continue;
      }

      const branchInfo = resolveDailyBranch(att);
      const approvalStatus =
        att?.approvalStatus ??
        (typeof item.attendanceApprovalStatus === 'string' ? item.attendanceApprovalStatus : null);
      const isCountedWork = approvalStatus !== 'REJECTED' && (workUnits > 0 || workHours > 0);

      dailyMap.set(dateStr, {
        date: dateStr,
        attendanceId: att?.id ?? attId,
        branchId: branchInfo.branchId,
        branchCode: branchInfo.branchCode,
        branchName: branchInfo.branchName,
        branchSource: branchInfo.branchSource,
        workDays: isCountedWork ? 1 : 0,
        workUnits: isCountedWork ? workUnits : 0,
        workHours: isCountedWork ? workHours : 0,
        regularHours: isCountedWork ? round2(item.regularHours) : 0,
        overtimeHours: isCountedWork ? round2(item.overtimeHours) : 0,
        dailyPay: isCountedWork ? round2(item.dailyPay) : 0,
        checkInAt: att?.checkInAt ? att.checkInAt.toISOString() : null,
        checkOutAt: att?.checkOutAt ? att.checkOutAt.toISOString() : null,
        status:
          att?.status ?? (hasApprovedLeave ? 'ON_LEAVE' : isCountedWork ? 'PRESENT' : 'ABSENT'),
        approvalStatus,
        missingPunch: Boolean(item.missingPunch),
        hasApprovedLeave,
      });
    }

    const hoursPerWorkUnit = Math.max(0.5, round2(row.hoursPerWorkUnit) || 5);
    for (const [vnDate, att] of empMonthAttendance.entries()) {
      if (dailyMap.has(vnDate)) continue;
      const branchInfo = resolveDailyBranch(att);
      const isRejectedOrAbsent = att.approvalStatus === 'REJECTED' || att.status === 'ABSENT';
      let workHours = 0;
      let workUnits = 0;
      if (
        !isRejectedOrAbsent &&
        att.checkInAt &&
        att.checkOutAt &&
        att.checkOutAt > att.checkInAt
      ) {
        workHours = round2((att.checkOutAt.getTime() - att.checkInAt.getTime()) / 3_600_000);
        workUnits = round4(workHours / hoursPerWorkUnit);
      }
      const isCountedWork = !isRejectedOrAbsent && (workUnits > 0 || workHours > 0);
      dailyMap.set(vnDate, {
        date: vnDate,
        attendanceId: att.id,
        branchId: branchInfo.branchId,
        branchCode: branchInfo.branchCode,
        branchName: branchInfo.branchName,
        branchSource: branchInfo.branchSource,
        workDays: isCountedWork ? 1 : 0,
        workUnits,
        workHours,
        regularHours: workHours,
        overtimeHours: 0,
        dailyPay: 0,
        checkInAt: att.checkInAt ? att.checkInAt.toISOString() : null,
        checkOutAt: att.checkOutAt ? att.checkOutAt.toISOString() : null,
        status: att.status,
        approvalStatus: att.approvalStatus,
        missingPunch: Boolean(att.checkInAt && !att.checkOutAt),
        hasApprovedLeave: att.status === 'ON_LEAVE',
      });
    }

    const dailyAttendance = [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date));

    // Earnings & Penalties & Employer Insurance & Accrual Cost
    const salaryByWorkUnits = round2(row.salaryByWorkUnits);
    const totalBonus = round2(row.totalBonus);
    const grossPay = round2(row.grossPay);

    const latePenalty = round2(row.latePenalty);
    const earlyLeavePenalty = round2(row.earlyLeavePenalty);
    const missingPunchPenalty = round2(row.missingPunchPenalty);
    const workPenalty = round2(row.workPenalty);
    const workCompensationPenalty = round2(row.workCompensationPenalty);
    const otherDeduction = round2(row.otherDeduction);
    const totalWorkPenalties = round2(
      latePenalty +
        earlyLeavePenalty +
        missingPunchPenalty +
        workPenalty +
        workCompensationPenalty +
        otherDeduction,
    );

    const employeeSocialInsurance = round2(row.socialInsuranceDeduction);
    const advanceDeduction = round2(row.advanceDeduction);
    const previousDebt = round2(row.previousDebt);
    const totalDeductions = round2(row.totalDeductions);

    const siSalaryBase = round2(row.socialInsuranceSalary);
    const employerSiAmount = round2(row.socialInsuranceEmployerAmount);
    const unionFeeAmount = 0;
    const totalEmployerInsurance = round2(employerSiAmount + unionFeeAmount);
    const employerRatePercent = extractEmployerInsuranceRate(
      row.policySnapshot,
      siSalaryBase,
      employerSiAmount,
    );

    const netEmployerWage = round2(grossPay - totalWorkPenalties);
    const totalEmployerCost = round2(netEmployerWage + totalEmployerInsurance);

    // Aggregate attendance by branch for allocation
    const branchAggMap = new Map<
      string,
      {
        branchId: string | null;
        branchCode: string | null;
        branchName: string;
        workDays: number;
        workUnits: number;
        workHours: number;
        dailyPay: number;
      }
    >();

    for (const day of dailyAttendance) {
      if (day.approvalStatus === 'REJECTED' || (day.workUnits <= 0 && day.workHours <= 0)) {
        continue;
      }
      const key = day.branchId ?? '__UNASSIGNED__';
      const existing = branchAggMap.get(key) ?? {
        branchId: day.branchId,
        branchCode: day.branchCode,
        branchName: day.branchName ?? 'Chưa phân chi nhánh',
        workDays: 0,
        workUnits: 0,
        workHours: 0,
        dailyPay: 0,
      };
      existing.workDays += day.workDays;
      existing.workUnits = round4(existing.workUnits + day.workUnits);
      existing.workHours = round2(existing.workHours + day.workHours);
      existing.dailyPay = round2(existing.dailyPay + day.dailyPay);
      branchAggMap.set(key, existing);
    }

    let attendanceSummaryByBranch: IntegrationPayrollBranchAttendanceSummary[];
    if (branchAggMap.size > 0) {
      const entries = [...branchAggMap.values()];
      const totalUnits = entries.reduce((acc, e) => acc + e.workUnits, 0);
      const totalHours = entries.reduce((acc, e) => acc + e.workHours, 0);
      const weights =
        totalUnits > 0
          ? entries.map((e) => e.workUnits)
          : totalHours > 0
            ? entries.map((e) => e.workHours)
            : entries.map((e) => e.workDays);
      const ratios = normalizeRatios(weights);
      const allocatedCosts = distributeAmountByRatios(totalEmployerCost, ratios);

      attendanceSummaryByBranch = entries
        .map((entry, idx) => ({
          branchId: entry.branchId,
          branchCode: entry.branchCode,
          branchName: entry.branchName,
          workDays: entry.workDays,
          workUnits: entry.workUnits,
          workHours: entry.workHours,
          dailyPay: entry.dailyPay,
          allocationRatio: ratios[idx],
          allocationSource: 'ATTENDANCE' as const,
          allocatedAccrualEmployerCost: allocatedCosts[idx],
        }))
        .sort(
          (a, b) =>
            b.allocationRatio - a.allocationRatio ||
            (a.branchCode ?? '').localeCompare(b.branchCode ?? ''),
        );
    } else {
      attendanceSummaryByBranch = [
        {
          branchId: homeBranchId,
          branchCode: homeBranchCode,
          branchName: homeBranchName ?? 'Chưa phân chi nhánh',
          workDays: 0,
          workUnits: 0,
          workHours: 0,
          dailyPay: 0,
          allocationRatio: 1,
          allocationSource: homeBranchId ? 'HOME_BRANCH_FALLBACK' : 'UNASSIGNED_FALLBACK',
          allocatedAccrualEmployerCost: totalEmployerCost,
        },
      ];
    }

    // Apply branch scope filter (include if homeBranch OR any worked branch matches allowedBranchSet)
    if (allowedBranchSet) {
      const matchesHome = homeBranchId !== null && allowedBranchSet.has(homeBranchId);
      const matchesWorked = attendanceSummaryByBranch.some(
        (b) => b.branchId !== null && allowedBranchSet.has(b.branchId),
      );
      if (!matchesHome && !matchesWorked) {
        continue;
      }
    }

    const paymentMetrics = computePaymentMetrics(row);
    const paymentHistory = (historiesByPayslipId.get(row.id) ?? []).map((h) => ({
      id: h.id,
      action: h.action,
      fromStatus: h.fromStatus,
      toStatus: h.toStatus,
      paidAmount: h.paidAmount !== null && h.paidAmount !== undefined ? round2(h.paidAmount) : null,
      note: h.note ?? h.reason ?? null,
      createdAt: h.createdAt.toISOString(),
    }));

    const employeeCode = row.employee?.employeeNo ?? row.employeeNoSnapshot;

    payslips.push({
      id: row.id,
      idLabel: row.idLabel,
      payrollMonth: row.payrollMonth,
      employeeId: row.employeeId,
      employeeCode,
      employeeNo: employeeCode,
      fullName: row.employee?.fullName ?? row.fullNameSnapshot,
      jobTitle: row.employee?.jobTitle ?? row.employee?.position?.title ?? null,
      employmentType: row.employmentTypeSnapshot,
      homeBranchId,
      homeBranchCode,
      homeBranchName,
      status: row.status,
      paymentStatus: paymentMetrics.paymentStatus,
      workSummary: {
        standardWorkUnits: row.standardWorkUnits,
        hoursPerWorkUnit,
        actualWorkUnits: round4(row.actualWorkUnits),
        regularHours: round2(row.regularHours),
        overtimeHours: round2(row.overtimeHours),
        overtimeWeightedHours: round2(row.overtimeWeightedHours),
        totalHours: round2(row.totalHours),
        probationDays: row.probationDays,
        officialDays: row.officialDays,
      },
      earnings: {
        baseSalary: round2(row.baseSalary),
        seniorityAllowance: round2(row.seniorityAllowance),
        responsibilityAllowance: round2(row.responsibilityAllowance),
        totalBaseSalary: round2(row.totalBaseSalary),
        probationPay: round2(row.probationPay),
        officialPay: round2(row.officialPay),
        salaryByWorkUnits,
        attendanceBonus: round2(row.attendanceBonus),
        pointBonus: round2(row.pointBonus),
        salesBonus: round2(row.salesBonus),
        spaBonus: round2(row.spaBonus),
        hotelBonus: round2(row.hotelBonus),
        holidayBonus: round2(row.holidayBonus),
        otherBonus: round2(row.otherBonus),
        totalBonus,
        grossPay,
      },
      deductions: {
        latePenalty,
        earlyLeavePenalty,
        missingPunchPenalty,
        workPenalty,
        workCompensationPenalty,
        otherDeduction,
        totalWorkPenalties,
        employeeSocialInsurance,
        advanceDeduction,
        previousDebt,
        totalDeductions,
      },
      employerInsurance: {
        applies: Boolean(row.socialInsuranceApplies),
        salaryBase: siSalaryBase,
        employerRatePercent,
        socialInsuranceAmount: employerSiAmount,
        unionFeeAmount,
        totalEmployerInsurance,
        employeeRatePercent: round2(row.socialInsuranceRate),
        employeeDeductionAmount: employeeSocialInsurance,
      },
      accrualCost: {
        grossPay,
        totalWorkPenalties,
        netEmployerWage,
        employerInsuranceAmount: totalEmployerInsurance,
        totalEmployerCost,
      },
      netPay: round2(row.netPay),
      paidAmount: paymentMetrics.paidAmount,
      remainingAmount: paymentMetrics.remainingAmount,
      payment: {
        status: paymentMetrics.paymentStatus,
        paidAmount: paymentMetrics.paidAmount,
        remainingAmount: paymentMetrics.remainingAmount,
        remainingDebtAmount: paymentMetrics.remainingDebtAmount,
        isPartialPayment: Boolean(row.isPartialPayment),
        paymentMethod: row.paymentMethod,
        paidAt: row.paidAt ? row.paidAt.toISOString() : null,
        paymentNote: row.paymentNote,
        history: paymentHistory,
      },
      attendanceSummaryByBranch,
      dailyAttendance,
      confirmedAt: row.confirmedAt ? row.confirmedAt.toISOString() : null,
      calculatedAt: row.calculatedAt ? row.calculatedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
    });
  }

  payslips.sort(
    (a, b) =>
      a.payrollMonth.localeCompare(b.payrollMonth) || a.employeeCode.localeCompare(b.employeeCode),
  );

  // Build period summaries
  const periods: IntegrationPayrollPeriodItem[] = params.months.map((payrollMonth) => {
    const periodRow = periodByMonth.get(payrollMonth);
    const monthPayslips = payslips.filter((p) => p.payrollMonth === payrollMonth);
    const byStatus: Record<PayslipStatus, number> = {
      DRAFT: 0,
      PENDING_CONFIRM: 0,
      CONFIRMED: 0,
      PAID: 0,
      DEBT: 0,
      NOT_PAID: 0,
    };

    let totalSalaryByWorkUnits = 0;
    let totalBonus = 0;
    let totalGrossPay = 0;
    let totalWorkPenalties = 0;
    let totalEmployeeSocialInsurance = 0;
    let totalEmployerInsurance = 0;
    let totalAccrualEmployerCost = 0;
    let totalAdvanceDeduction = 0;
    let totalPreviousDebt = 0;
    let totalNetPay = 0;
    let totalPaidAmount = 0;
    let totalRemainingAmount = 0;
    let latestUpdatedMs = periodRow?.updatedAt ? periodRow.updatedAt.getTime() : 0;

    const branchTotalsMap = new Map<
      string,
      IntegrationPayrollPeriodBranchTotal & { employeeIds: Set<string> }
    >();

    for (const p of monthPayslips) {
      byStatus[p.status] += 1;
      totalSalaryByWorkUnits += p.earnings.salaryByWorkUnits;
      totalBonus += p.earnings.totalBonus;
      totalGrossPay += p.earnings.grossPay;
      totalWorkPenalties += p.deductions.totalWorkPenalties;
      totalEmployeeSocialInsurance += p.deductions.employeeSocialInsurance;
      totalEmployerInsurance += p.employerInsurance.totalEmployerInsurance;
      totalAccrualEmployerCost += p.accrualCost.totalEmployerCost;
      totalAdvanceDeduction += p.deductions.advanceDeduction;
      totalPreviousDebt += p.deductions.previousDebt;
      totalNetPay += p.netPay;
      totalPaidAmount += p.paidAmount;
      totalRemainingAmount += p.remainingAmount;

      const updatedMs = new Date(p.updatedAt).getTime();
      if (Number.isFinite(updatedMs) && updatedMs > latestUpdatedMs) {
        latestUpdatedMs = updatedMs;
      }

      const ratios = p.attendanceSummaryByBranch.map((b) => b.allocationRatio);
      const grossAlloc = distributeAmountByRatios(p.earnings.grossPay, ratios);
      const penaltyAlloc = distributeAmountByRatios(p.deductions.totalWorkPenalties, ratios);
      const empInsAlloc = distributeAmountByRatios(
        p.employerInsurance.totalEmployerInsurance,
        ratios,
      );
      const paidAlloc = distributeAmountByRatios(p.paidAmount, ratios);
      const remAlloc = distributeAmountByRatios(p.remainingAmount, ratios);

      for (let i = 0; i < p.attendanceSummaryByBranch.length; i += 1) {
        const b = p.attendanceSummaryByBranch[i];
        const bKey = b.branchId ?? '__UNASSIGNED__';
        const existing = branchTotalsMap.get(bKey) ?? {
          branchId: b.branchId,
          branchCode: b.branchCode,
          branchName: b.branchName,
          employeeCount: 0,
          workDays: 0,
          workUnits: 0,
          workHours: 0,
          allocatedGrossPay: 0,
          allocatedWorkPenalties: 0,
          allocatedEmployerInsurance: 0,
          allocatedAccrualEmployerCost: 0,
          allocatedPaidAmount: 0,
          allocatedRemainingAmount: 0,
          employeeIds: new Set<string>(),
        };
        existing.employeeIds.add(p.employeeId);
        existing.employeeCount = existing.employeeIds.size;
        existing.workDays += b.workDays;
        existing.workUnits = round4(existing.workUnits + b.workUnits);
        existing.workHours = round2(existing.workHours + b.workHours);
        existing.allocatedGrossPay = round2(existing.allocatedGrossPay + grossAlloc[i]);
        existing.allocatedWorkPenalties = round2(existing.allocatedWorkPenalties + penaltyAlloc[i]);
        existing.allocatedEmployerInsurance = round2(
          existing.allocatedEmployerInsurance + empInsAlloc[i],
        );
        existing.allocatedAccrualEmployerCost = round2(
          existing.allocatedAccrualEmployerCost + b.allocatedAccrualEmployerCost,
        );
        existing.allocatedPaidAmount = round2(existing.allocatedPaidAmount + paidAlloc[i]);
        existing.allocatedRemainingAmount = round2(existing.allocatedRemainingAmount + remAlloc[i]);
        branchTotalsMap.set(bKey, existing);
      }
    }

    const branchTotals: IntegrationPayrollPeriodBranchTotal[] = [...branchTotalsMap.values()]
      .map(({ employeeIds: _ignored, ...rest }) => rest)
      .sort(
        (a, b) =>
          b.allocatedAccrualEmployerCost - a.allocatedAccrualEmployerCost ||
          (a.branchCode ?? '').localeCompare(b.branchCode ?? ''),
      );

    const lockStatus: PayrollPeriodStatus = periodRow?.status ?? 'OPEN';

    return {
      id: periodRow?.id ?? null,
      payrollMonth,
      name: formatPeriodName(payrollMonth),
      periodType: 'MONTHLY',
      lockStatus,
      status: derivePeriodLifecycleStatus(lockStatus, monthPayslips),
      lockedAt: periodRow?.lockedAt ? periodRow.lockedAt.toISOString() : null,
      updatedAt: latestUpdatedMs > 0 ? new Date(latestUpdatedMs).toISOString() : null,
      summary: {
        employeeCount: monthPayslips.length,
        byStatus,
        totalSalaryByWorkUnits: round2(totalSalaryByWorkUnits),
        totalBonus: round2(totalBonus),
        totalGrossPay: round2(totalGrossPay),
        totalWorkPenalties: round2(totalWorkPenalties),
        totalEmployeeSocialInsurance: round2(totalEmployeeSocialInsurance),
        totalEmployerInsurance: round2(totalEmployerInsurance),
        totalAccrualEmployerCost: round2(totalAccrualEmployerCost),
        totalAdvanceDeduction: round2(totalAdvanceDeduction),
        totalPreviousDebt: round2(totalPreviousDebt),
        totalNetPay: round2(totalNetPay),
        totalPaidAmount: round2(totalPaidAmount),
        totalRemainingAmount: round2(totalRemainingAmount),
        branchTotals,
      },
    };
  });

  return {
    integration: params.integration,
    timezone: safeTz,
    currency: 'VND',
    query: {
      fromMonth: params.fromMonth,
      toMonth: params.toMonth,
      months: params.months,
      statuses: params.statuses ?? null,
      branchId: params.branchId ?? null,
      includeDirectors: params.includeDirectors,
    },
    periods,
    payslips,
  };
}
