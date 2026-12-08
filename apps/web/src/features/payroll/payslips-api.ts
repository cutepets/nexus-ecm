"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  EARLY_LEAVE_PENALTY_LINE_CODE,
  EARLY_LEAVE_PENALTY_LINE_LABEL,
  HOLIDAY_BONUS_LINE_CODE,
  HOLIDAY_BONUS_LINE_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYROLL_PERIOD_STATUSES,
  PAYROLL_PERIOD_STATUS_LABELS,
  PAYSLIP_DISPUTE_SENDER_ROLES,
  PAYSLIP_DISPUTE_STATUSES,
  PAYSLIP_DISPUTE_STATUS_LABELS,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_EMPLOYMENT_KINDS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_LIST_SORT_FIELDS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  PRE_LOCK_WARNING_CODES,
  type AuthUser,
  type AutoConfirmRunResponse,
  type ConfirmBatchPayslipsRequest,
  type ConfirmBatchPayslipsResponse,
  type ConfirmBatchSkippedItem,
  type CreatePayslipDisputeRequest,
  type CreatePayslipLineItemPayload,
  type EmployeeConfirmPayslipRequest,
  type ExportBankCsvQuery,
  type GracePoolSummary,
  type LockPayrollPeriodRequest,
  type LockPayrollPeriodResponse,
  type MarkDebtPayslipRequest,
  type MarkNotPaidPayslipRequest,
  type PayBatchPayslipsRequest,
  type PayBatchPayslipsResponse,
  type PaymentMethod,
  type PayPayslipRequest,
  type PayrollFundAdvanceDebtSummary,
  type PayrollFundBranchAdvanceDebtItem,
  type PayrollFundBranchItem,
  type PayrollFundComparison,
  type PayrollFundDebtorItem,
  type PayrollFundPeriodTotals,
  type PayrollFundReportResponse,
  type PayrollFundTrendItem,
  type PayrollPeriodRecord,
  type PayrollPeriodStatus,
  type PayslipAttendanceBonusDetail,
  type PayslipBonusBreakdownCode,
  type PayslipBonusBreakdownItem,
  type PayslipCompanyInfoDto,
  type PayslipDeductionBreakdownCode,
  type PayslipDeductionBreakdownItem,
  type PayslipDetailResponse,
  type PayslipDisputeListResponse,
  type PayslipDisputeMessageRecord,
  type PayslipDisputeRecord,
  type PayslipDisputeSenderRole,
  type PayslipDisputeStatus,
  type PayslipEditableField,
  type PayslipEmployeeBankInfo,
  type PayslipEmploymentKind,
  type PayslipFeedbackRequest,
  type PayslipHistoryAction,
  type PayslipHistoryChangeItem,
  type PayslipHistoryItem,
  type PayslipHistoryResponse,
  type PayslipInputItem,
  type PayslipLineItem,
  type PayslipLineItemType,
  type PayslipListItem,
  type PayslipListQuery,
  type PayslipListResponse,
  type PayslipListSortBy,
  type PayslipListSortOrder,
  type PayslipListSummary,
  type PayslipRecord,
  type PayslipRewardPenaltyLine,
  type PayslipSalarySegment,
  type PayslipSelfListItem,
  type PayslipSelfListResponse,
  type PayslipStatus,
  type PayslipWarning,
  type PayslipWarningCode,
  type PreLockWarningCode,
  type PreLockWarningEmployeeItem,
  type PreLockWarningGroup,
  type PreLockWarningSeverity,
  type PreLockWarningsResponse,
  type PrintBatchPayslipsRequest,
  type PrintBatchPayslipsResponse,
  type RemindConfirmPayslipsRequest,
  type RemindConfirmPayslipsResponse,
  type ReopenPayslipRequest,
  type ReplacePayslipLineItemEntryPayload,
  type ReplacePayslipLineItemsPayload,
  type ReplyPayslipDisputeRequest,
  type UnlockPayrollPeriodRequest,
  type UpdatePayslipDisputeStatusRequest,
  type UpdatePayslipLineItemPayload,
} from "@nexus/shared";
import { api, resolveClientApiBaseUrl } from "@/lib/api-client";
import { COMPANY_TIMEZONE } from "@/lib/vn-time";
import { isForbiddenError } from "./api";

export {
  EARLY_LEAVE_PENALTY_LINE_CODE,
  EARLY_LEAVE_PENALTY_LINE_LABEL,
  HOLIDAY_BONUS_LINE_CODE,
  HOLIDAY_BONUS_LINE_LABEL,
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  PAYROLL_PERIOD_STATUSES,
  PAYROLL_PERIOD_STATUS_LABELS,
  PAYSLIP_DISPUTE_SENDER_ROLES,
  PAYSLIP_DISPUTE_STATUSES,
  PAYSLIP_DISPUTE_STATUS_LABELS,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_EMPLOYMENT_KINDS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_LIST_SORT_FIELDS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  PRE_LOCK_WARNING_CODES,
};

export function getPayslipHolidayBonus(
  payslip:
    | {
        holidayBonus?: number | string | null;
        bonusBreakdown?: ReadonlyArray<PayslipBonusBreakdownItem> | null;
      }
    | null
    | undefined,
): number {
  const direct = Number(payslip?.holidayBonus ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fromBreakdown = payslip?.bonusBreakdown?.find(
    (item) => item.code === HOLIDAY_BONUS_LINE_CODE,
  )?.amount;
  const fallback = Number(fromBreakdown ?? 0);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

export function getPayslipEarlyLeavePenalty(
  payslip:
    | {
        earlyLeavePenalty?: number | string | null;
        deductionBreakdown?: ReadonlyArray<PayslipDeductionBreakdownItem> | null;
      }
    | null
    | undefined,
): number {
  const direct = Number(payslip?.earlyLeavePenalty ?? 0);
  if (Number.isFinite(direct) && direct > 0) return direct;
  const fromBreakdown = payslip?.deductionBreakdown?.find(
    (item) => item.code === EARLY_LEAVE_PENALTY_LINE_CODE,
  )?.amount;
  const fallback = Number(fromBreakdown ?? 0);
  return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
}

export function getPayslipEarlyLeaveMinutes(
  payslip:
    | {
        earlyLeaveMinutes?: number | string | null;
      }
    | null
    | undefined,
): number {
  const value = Number(payslip?.earlyLeaveMinutes ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function getPayslipSocialInsuranceEmployerAmount(
  payslip:
    | {
        socialInsuranceEmployerAmount?: number | string | null;
      }
    | null
    | undefined,
): number {
  const value = Number(payslip?.socialInsuranceEmployerAmount ?? 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

export type {
  AutoConfirmRunResponse,
  ConfirmBatchPayslipsRequest,
  ConfirmBatchPayslipsResponse,
  ConfirmBatchSkippedItem,
  CreatePayslipDisputeRequest,
  CreatePayslipLineItemPayload,
  EmployeeConfirmPayslipRequest,
  ExportBankCsvQuery,
  GracePoolSummary,
  LockPayrollPeriodRequest,
  LockPayrollPeriodResponse,
  MarkDebtPayslipRequest,
  MarkNotPaidPayslipRequest,
  PayBatchPayslipsRequest,
  PayBatchPayslipsResponse,
  PaymentMethod,
  PayPayslipRequest,
  PayrollFundAdvanceDebtSummary,
  PayrollFundBranchAdvanceDebtItem,
  PayrollFundBranchItem,
  PayrollFundComparison,
  PayrollFundDebtorItem,
  PayrollFundPeriodTotals,
  PayrollFundReportResponse,
  PayrollFundTrendItem,
  PayrollPeriodRecord,
  PayrollPeriodStatus,
  PayslipAttendanceBonusDetail,
  PayslipBonusBreakdownCode,
  PayslipBonusBreakdownItem,
  PayslipCompanyInfoDto,
  PayslipDeductionBreakdownCode,
  PayslipDeductionBreakdownItem,
  PayslipDetailResponse,
  PayslipDisputeListResponse,
  PayslipDisputeMessageRecord,
  PayslipDisputeRecord,
  PayslipDisputeSenderRole,
  PayslipDisputeStatus,
  PayslipEditableField,
  PayslipEmployeeBankInfo,
  PayslipEmploymentKind,
  PayslipFeedbackRequest,
  PayslipHistoryAction,
  PayslipHistoryChangeItem,
  PayslipHistoryItem,
  PayslipHistoryResponse,
  PayslipInputItem,
  PayslipLineItem,
  PayslipLineItemType,
  PayslipListItem,
  PayslipListQuery,
  PayslipListResponse,
  PayslipListSortBy,
  PayslipListSortOrder,
  PayslipListSummary,
  PayslipRecord,
  PayslipRewardPenaltyLine,
  PayslipSalarySegment,
  PayslipSelfListItem,
  PayslipSelfListResponse,
  PayslipStatus,
  PayslipWarning,
  PayslipWarningCode,
  PreLockWarningCode,
  PreLockWarningEmployeeItem,
  PreLockWarningGroup,
  PreLockWarningSeverity,
  PreLockWarningsResponse,
  PrintBatchPayslipsRequest,
  PrintBatchPayslipsResponse,
  RemindConfirmPayslipsRequest,
  RemindConfirmPayslipsResponse,
  ReopenPayslipRequest,
  ReplacePayslipLineItemEntryPayload,
  ReplacePayslipLineItemsPayload,
  ReplyPayslipDisputeRequest,
  UnlockPayrollPeriodRequest,
  UpdatePayslipDisputeStatusRequest,
  UpdatePayslipLineItemPayload,
};

export function resolvePayslipTimezone(timezone?: string | null): string {
  const candidate = timezone?.trim();
  if (!candidate) return COMPANY_TIMEZONE;
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: candidate });
    return candidate;
  } catch {
    return COMPANY_TIMEZONE;
  }
}

export function resolvePayslipAssetUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return trimmed;
  try {
    const base = `${resolveClientApiBaseUrl()}/`;
    const origin =
      typeof window !== "undefined" ? window.location.origin : "http://localhost";
    const resolvedBase = base.startsWith("/")
      ? new URL(base, origin).toString()
      : base;
    return new URL(trimmed, resolvedBase).toString();
  } catch {
    return trimmed;
  }
}

export function formatPayslipDateTime(
  value?: string | Date | null,
  timezone?: string | null,
  dateStyle: "short" | "medium" = "short",
): string {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(value) : value;
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("vi-VN", {
    timeZone: resolvePayslipTimezone(timezone),
    dateStyle,
    timeStyle: "short",
    hourCycle: "h23",
  }).format(date);
}

export interface MyPayslipsParams {
  year?: string;
  payrollMonth?: string;
  status?: PayslipStatus | "";
  page?: number;
  pageSize?: number;
}

export interface RecalculatePayslipPayload {
  reason?: string;
}

export interface PayslipInputEditItemPayload {
  fieldKey: PayslipEditableField;
  value?: number | string | null;
  resetToAuto?: boolean;
  reason?: string;
}

export interface UpdatePayslipInputsPayload {
  reason: string;
  inputs: PayslipInputEditItemPayload[];
}

export interface ConfirmPayslipPayload {
  note?: string;
}

export type PayPayslipPayload = PayPayslipRequest;

export type ReopenPayslipPayload = ReopenPayslipRequest;

export interface PreLockWarningsQuery {
  payrollMonth?: string;
  year?: number;
  month?: number;
  branchId?: string;
}

export interface PayrollPeriodsQuery {
  year?: number;
  status?: PayrollPeriodStatus;
}

export interface EnsurePayslipPayload {
  employeeId: string;
  payrollMonth: string;
}

export type PayslipExportParams = Omit<PayslipListQuery, "page" | "pageSize">;

export interface PayslipExportResult {
  blob: Blob;
  filename: string;
}

export interface PayslipDisputesListQuery {
  payrollMonth?: string;
  branchId?: string;
  employeeId?: string;
  status?: PayslipDisputeStatus | "";
  page?: number;
  pageSize?: number;
}

export interface PayrollFundReportQuery {
  payrollMonth?: string;
  year?: number;
  month?: number;
  branchId?: string;
  months?: number;
}

export const payslipKeys = {
  all: ["payroll", "payslips"] as const,
  list: (params: PayslipListQuery) =>
    ["payroll", "payslips", "list", params] as const,
  me: (params: MyPayslipsParams) =>
    ["payroll", "payslips", "me", params] as const,
  detail: (id: string) => ["payroll", "payslips", "detail", id] as const,
  meDetail: (id: string) => ["payroll", "payslips", "me-detail", id] as const,
  history: (id: string) => ["payroll", "payslips", "history", id] as const,
  disputesList: (params: PayslipDisputesListQuery) =>
    ["payroll", "payslips", "disputes", "list", params] as const,
  payslipDisputes: (id: string, selfMode = false) =>
    ["payroll", "payslips", "disputes", selfMode ? "me" : "all", id] as const,
  fundReport: (params: PayrollFundReportQuery) =>
    ["payroll", "reports", "fund", params] as const,
  preLockWarnings: (params: PreLockWarningsQuery) =>
    ["payroll", "pre-lock-warnings", params] as const,
  periods: (params?: PayrollPeriodsQuery) =>
    ["payroll", "periods", params ?? {}] as const,
  period: (payrollMonth: string) =>
    ["payroll", "periods", "detail", payrollMonth] as const,
};

export function getApiErrorStatus(error: unknown): number | undefined {
  return (error as { response?: { status?: number } })?.response?.status;
}

export function getPayslipErrorMessage(
  error: unknown,
  fallback = "Không thể xử lý yêu cầu phiếu lương",
): string {
  const msg = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(msg)) {
    const joined = msg.filter(Boolean).join(", ");
    if (joined) return joined;
  }
  if (typeof msg === "string" && msg.trim()) {
    return msg.trim();
  }
  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }
  return fallback;
}

export function isAdminUser(user: AuthUser | null): boolean {
  if (!user) return false;
  return (
    Boolean(user.isSuperAdmin) ||
    user.roles.some((role) => role.toLowerCase() === "admin")
  );
}

export function formatPayrollMonthLabel(payrollMonth: string): string {
  const [year, month] = payrollMonth.split("-");
  if (!year || !month) return payrollMonth;
  return `Tháng ${month.padStart(2, "0")}/${year}`;
}

export function vnCurrentPayrollMonth(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}`;
}

export function vnCurrentYear(date = new Date()): number {
  const year = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
  }).format(date);
  const parsed = Number(year);
  return Number.isFinite(parsed) ? parsed : new Date().getFullYear();
}

function buildPayslipFilterQuery(
  params: PayslipListQuery,
): Record<string, string | number | boolean> {
  const query: Record<string, string | number | boolean> = {};
  if (params.payrollMonth) query.payrollMonth = params.payrollMonth;
  if (params.branchId) query.branchId = params.branchId;
  if (params.employeeId) query.employeeId = params.employeeId;
  if (params.status) query.status = params.status;
  if (params.employmentType) query.employmentType = params.employmentType;
  if (params.search?.trim()) query.search = params.search.trim();
  if (params.q?.trim()) query.q = params.q.trim();
  if (typeof params.hasWarning === "boolean") {
    query.hasWarning = params.hasWarning;
  }
  if (typeof params.negativeNetPay === "boolean") {
    query.negativeNetPay = params.negativeNetPay;
  }
  if (params.sortBy) query.sortBy = params.sortBy;
  if (params.sortOrder) query.sortOrder = params.sortOrder;
  if (params.page) query.page = params.page;
  if (params.pageSize) query.pageSize = params.pageSize;
  return query;
}

function parseFilenameFromContentDisposition(
  headerValue: unknown,
  fallback: string,
): string {
  if (typeof headerValue !== "string" || !headerValue.trim()) {
    return fallback;
  }
  const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(headerValue);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = /filename="?([^";]+)"?/i.exec(headerValue);
  return plainMatch?.[1]?.trim() || fallback;
}

export async function fetchPayslips(
  params: PayslipListQuery = {},
): Promise<PayslipListResponse> {
  const query = buildPayslipFilterQuery(params);
  const { data } = await api.get<PayslipListResponse>("/payroll/payslips", {
    params: query,
  });
  return data;
}

export async function exportPayslipsExcel(
  params: PayslipExportParams = {},
): Promise<PayslipExportResult> {
  const query = buildPayslipFilterQuery(params);
  const fallbackName = params.payrollMonth
    ? `bang-luong-${params.payrollMonth}.xlsx`
    : "bang-luong.xlsx";
  try {
    const response = await api.get<Blob>("/payroll/payslips/export", {
      params: query,
      responseType: "blob",
    });
    const filename = parseFilenameFromContentDisposition(
      response.headers?.["content-disposition"],
      fallbackName,
    );
    return {
      blob: response.data,
      filename,
    };
  } catch (error) {
    const blobData = (error as { response?: { data?: unknown } })?.response
      ?.data;
    if (blobData instanceof Blob) {
      try {
        const text = await blobData.text();
        const parsed = JSON.parse(text) as { message?: string | string[] };
        const msg = Array.isArray(parsed.message)
          ? parsed.message.filter(Boolean).join(", ")
          : parsed.message;
        if (msg?.trim()) {
          throw new Error(msg.trim());
        }
      } catch (parseError) {
        if (parseError instanceof Error && parseError.message && !(parseError instanceof SyntaxError)) {
          throw parseError;
        }
      }
    }
    throw error;
  }
}

export async function fetchMyPayslips(
  params: MyPayslipsParams = {},
): Promise<PayslipSelfListResponse> {
  const query: Record<string, string | number> = {};
  if (params.payrollMonth) {
    query.payrollMonth = params.payrollMonth;
  } else if (params.year) {
    query.year = params.year;
  }
  if (params.status) {
    query.status = params.status;
  }
  if (params.page) {
    query.page = params.page;
  }
  if (params.pageSize) {
    query.pageSize = params.pageSize;
  }
  const { data } = await api.get<PayslipSelfListResponse>(
    "/payroll/payslips/me",
    { params: query },
  );
  return data;
}

export async function fetchPayslipDetail(
  id: string,
): Promise<PayslipDetailResponse> {
  const { data } = await api.get<PayslipDetailResponse>(
    `/payroll/payslips/${id}`,
  );
  return data;
}

export async function fetchMyPayslipDetail(
  id: string,
): Promise<PayslipDetailResponse> {
  const { data } = await api.get<PayslipDetailResponse>(
    `/payroll/payslips/me/${id}`,
  );
  return data;
}

export async function fetchPayslipHistory(
  id: string,
): Promise<PayslipHistoryResponse> {
  const { data } = await api.get<PayslipHistoryResponse>(
    `/payroll/payslips/${id}/histories`,
  );
  return data;
}

export async function recalculatePayslip(
  id: string,
  payload: RecalculatePayslipPayload = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/recalculate`,
    payload,
  );
  return data;
}

export async function updatePayslipInputs(
  id: string,
  payload: UpdatePayslipInputsPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.patch<PayslipDetailResponse>(
    `/payroll/payslips/${id}/inputs`,
    payload,
  );
  return data;
}

export async function createPayslipLineItem(
  id: string,
  payload: CreatePayslipLineItemPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/line-items`,
    payload,
  );
  return data;
}

export async function replacePayslipLineItems(
  id: string,
  payload: ReplacePayslipLineItemsPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.put<PayslipDetailResponse>(
    `/payroll/payslips/${id}/line-items`,
    payload,
  );
  return data;
}

export async function updatePayslipLineItem(
  id: string,
  itemId: string,
  payload: UpdatePayslipLineItemPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.patch<PayslipDetailResponse>(
    `/payroll/payslips/${id}/line-items/${itemId}`,
    payload,
  );
  return data;
}

export async function deletePayslipLineItem(
  id: string,
  itemId: string,
): Promise<PayslipDetailResponse> {
  const { data } = await api.delete<PayslipDetailResponse>(
    `/payroll/payslips/${id}/line-items/${itemId}`,
  );
  return data;
}

export async function confirmPayslip(
  id: string,
  payload: ConfirmPayslipPayload = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/confirm`,
    payload,
  );
  return data;
}

export async function confirmBatchPayslips(
  payload: ConfirmBatchPayslipsRequest,
): Promise<ConfirmBatchPayslipsResponse> {
  const { data } = await api.post<ConfirmBatchPayslipsResponse>(
    "/payroll/payslips/confirm-batch",
    payload,
  );
  return data;
}

export async function confirmMyPayslip(
  id: string,
  payload: { note?: string } = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/me/${id}/confirm`,
    payload,
  );
  return data;
}

export async function employeeConfirmPayslip(
  id: string,
  payload: EmployeeConfirmPayslipRequest = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/employee-confirm`,
    payload,
  );
  return data;
}

export async function feedbackMyPayslip(
  id: string,
  payload: PayslipFeedbackRequest,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/me/${id}/feedback`,
    payload,
  );
  return data;
}

export async function feedbackPayslip(
  id: string,
  payload: PayslipFeedbackRequest,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/feedback`,
    payload,
  );
  return data;
}

export async function payPayslip(
  id: string,
  payload: PayPayslipPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/pay`,
    payload,
  );
  return data;
}

export async function markDebtPayslip(
  id: string,
  payload: MarkDebtPayslipRequest = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/mark-debt`,
    payload,
  );
  return data;
}

export async function markNotPaidPayslip(
  id: string,
  payload: MarkNotPaidPayslipRequest,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/mark-not-paid`,
    payload,
  );
  return data;
}

export async function reopenPayslip(
  id: string,
  payload: ReopenPayslipPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/reopen`,
    payload,
  );
  return data;
}

export async function fetchPreLockWarnings(
  params: PreLockWarningsQuery,
): Promise<PreLockWarningsResponse> {
  const query: Record<string, string | number> = {};
  if (params.payrollMonth) {
    query.payrollMonth = params.payrollMonth;
  } else {
    if (params.year) query.year = params.year;
    if (params.month) query.month = params.month;
  }
  if (params.branchId) query.branchId = params.branchId;
  const { data } = await api.get<PreLockWarningsResponse>(
    "/payroll/payslips/pre-lock-warnings",
    { params: query },
  );
  return data;
}

export async function fetchPayrollPeriods(
  params: PayrollPeriodsQuery = {},
): Promise<PayrollPeriodRecord[]> {
  const query: Record<string, string | number> = {};
  if (params.year) query.year = params.year;
  if (params.status) query.status = params.status;
  const { data } = await api.get<PayrollPeriodRecord[]>("/payroll/periods", {
    params: query,
  });
  return data;
}

export async function fetchPayrollPeriod(
  payrollMonth: string,
): Promise<PayrollPeriodRecord> {
  const { data } = await api.get<PayrollPeriodRecord>(
    `/payroll/periods/${encodeURIComponent(payrollMonth)}`,
  );
  return data;
}

export async function lockPayrollPeriod(
  payrollMonth: string,
  payload: LockPayrollPeriodRequest = {},
): Promise<LockPayrollPeriodResponse> {
  const { data } = await api.post<LockPayrollPeriodResponse>(
    `/payroll/periods/${encodeURIComponent(payrollMonth)}/lock`,
    payload,
  );
  return data;
}

export async function unlockPayrollPeriod(
  payrollMonth: string,
  payload: UnlockPayrollPeriodRequest,
): Promise<{ period: PayrollPeriodRecord }> {
  const { data } = await api.post<{ period: PayrollPeriodRecord }>(
    `/payroll/periods/${encodeURIComponent(payrollMonth)}/unlock`,
    payload,
  );
  return data;
}

export async function ensurePayslip(
  payload: EnsurePayslipPayload,
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    "/payroll/payslips/ensure",
    payload,
  );
  return data;
}

export async function printBatchPayslips(
  payload: PrintBatchPayslipsRequest,
): Promise<PrintBatchPayslipsResponse> {
  const { data } = await api.post<PrintBatchPayslipsResponse>(
    "/payroll/payslips/print-batch",
    payload,
  );
  return data;
}

function shouldRetryPayslipQuery(failureCount: number, error: unknown): boolean {
  const status = getApiErrorStatus(error);
  if (status === 400 || status === 403 || status === 404) return false;
  return !isForbiddenError(error) && failureCount < 1;
}

export function usePayslips(params: PayslipListQuery = {}, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.list(params),
    queryFn: () => fetchPayslips(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryPayslipQuery,
  });
}

export function useMyPayslips(params: MyPayslipsParams = {}, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.me(params),
    queryFn: () => fetchMyPayslips(params),
    enabled,
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayslipDetail(
  id: string | null,
  enabled = true,
  options?: { selfMode?: boolean },
) {
  const selfMode = Boolean(options?.selfMode);
  return useQuery({
    queryKey: selfMode ? payslipKeys.meDetail(id ?? "") : payslipKeys.detail(id ?? ""),
    queryFn: () => (selfMode ? fetchMyPayslipDetail(id!) : fetchPayslipDetail(id!)),
    enabled: enabled && Boolean(id),
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayslipHistory(id: string | null, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.history(id ?? ""),
    queryFn: () => fetchPayslipHistory(id!),
    enabled: enabled && Boolean(id),
    retry: shouldRetryPayslipQuery,
  });
}

export function usePreLockWarnings(
  params: PreLockWarningsQuery,
  enabled = true,
) {
  const hasPeriod = Boolean(params.payrollMonth || (params.year && params.month));
  return useQuery({
    queryKey: payslipKeys.preLockWarnings(params),
    queryFn: () => fetchPreLockWarnings(params),
    enabled: enabled && hasPeriod,
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayrollPeriods(
  params: PayrollPeriodsQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: payslipKeys.periods(params),
    queryFn: () => fetchPayrollPeriods(params),
    enabled,
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayrollPeriod(payrollMonth: string, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.period(payrollMonth),
    queryFn: () => fetchPayrollPeriod(payrollMonth),
    enabled: enabled && Boolean(payrollMonth),
    retry: shouldRetryPayslipQuery,
  });
}

function syncUpdatedPayslip(
  qc: ReturnType<typeof useQueryClient>,
  updated: PayslipDetailResponse,
) {
  qc.setQueryData(payslipKeys.detail(updated.id), updated);
  qc.setQueryData(payslipKeys.meDetail(updated.id), updated);
  qc.setQueryData<PayslipHistoryResponse>(payslipKeys.history(updated.id), {
    payslipId: updated.id,
    items: updated.histories,
    total: updated.histories.length,
  });
  void Promise.all([
    qc.invalidateQueries({
      queryKey: payslipKeys.all,
      predicate: (query) => {
        const segment = query.queryKey[2];
        return (
          segment !== "detail" &&
          segment !== "me-detail" &&
          segment !== "history"
        );
      },
    }),
    qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "salary-advances"] }),
  ]);
}

export function useEnsurePayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: EnsurePayslipPayload) => ensurePayslip(payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể tạo hoặc tải phiếu lương"),
      );
    },
  });
}

export function useRecalculatePayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload?: RecalculatePayslipPayload;
    }) => recalculatePayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã tính lại phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể tính lại phiếu lương"),
      );
    },
  });
}

export function useUpdatePayslipInputs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdatePayslipInputsPayload;
    }) => updatePayslipInputs(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể cập nhật khoản trên phiếu lương"),
      );
    },
  });
}

function formatLineItemMutationError(error: unknown, fallback: string): string {
  const status = getApiErrorStatus(error);
  const raw = getPayslipErrorMessage(error, fallback)
    .replace(
      /\s*\((DRAFT|PENDING_CONFIRM|CONFIRMED|PAID|DEBT|NOT_PAID|LOCKED|MISSING_COMPENSATION)\)/g,
      "",
    )
    .replace(/\b(AUTO|MANUAL|API)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (status === 409) {
    return (
      raw ||
      "Phiếu lương không còn ở trạng thái Dự tính hoặc kỳ chấm công đã khóa, không thể lưu thay đổi."
    );
  }
  return raw || fallback;
}

export function useReplacePayslipLineItems() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: ReplacePayslipLineItemsPayload;
    }) => replacePayslipLineItems(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        formatLineItemMutationError(
          error,
          "Không thể lưu các dòng điều chỉnh trên phiếu lương",
        ),
      );
    },
  });
}

export function useCreatePayslipLineItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: CreatePayslipLineItemPayload;
    }) => createPayslipLineItem(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        formatLineItemMutationError(
          error,
          "Không thể thêm dòng điều chỉnh trên phiếu lương",
        ),
      );
    },
  });
}

export function useUpdatePayslipLineItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      itemId,
      payload,
    }: {
      id: string;
      itemId: string;
      payload: UpdatePayslipLineItemPayload;
    }) => updatePayslipLineItem(id, itemId, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        formatLineItemMutationError(
          error,
          "Không thể cập nhật dòng điều chỉnh trên phiếu lương",
        ),
      );
    },
  });
}

export function useDeletePayslipLineItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, itemId }: { id: string; itemId: string }) =>
      deletePayslipLineItem(id, itemId),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
    },
    onError: (error) => {
      toast.error(
        formatLineItemMutationError(
          error,
          "Không thể xóa dòng điều chỉnh trên phiếu lương",
        ),
      );
    },
  });
}

export function useConfirmPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload?: ConfirmPayslipPayload;
    }) => confirmPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã chốt phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể chốt phiếu lương"),
      );
    },
  });
}

export function useConfirmBatchPayslips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: ConfirmBatchPayslipsRequest) =>
      confirmBatchPayslips(payload),
    onSuccess: () => {
      void Promise.all([
        qc.invalidateQueries({ queryKey: payslipKeys.all }),
        qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
      ]);
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể chốt hàng loạt phiếu lương"),
      );
    },
  });
}

export function useConfirmMyPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, note }: { id: string; note?: string }) =>
      confirmMyPayslip(id, note ? { note } : {}),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã xác nhận phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể xác nhận phiếu lương"),
      );
    },
  });
}

export function useEmployeeConfirmPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: EmployeeConfirmPayslipRequest;
    }) => employeeConfirmPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success(
        updated.confirmedOnBehalf
          ? "Đã xác nhận thay nhân viên"
          : "Đã xác nhận phiếu lương",
      );
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể xác nhận phiếu lương"),
      );
    },
  });
}

export function useFeedbackMyPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: PayslipFeedbackRequest;
    }) => feedbackMyPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã gửi phản hồi phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể gửi phản hồi phiếu lương"),
      );
    },
  });
}

export function useFeedbackPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: PayslipFeedbackRequest;
    }) => feedbackPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã gửi phản hồi phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể gửi phản hồi phiếu lương"),
      );
    },
  });
}

export function usePayPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: PayPayslipPayload;
    }) => payPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success(
        updated.isPartialPayment
          ? "Đã ghi nhận chi một phần & chuyển ghi nợ"
          : "Đã ghi nhận chi trả lương",
      );
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể ghi nhận đã chi lương"),
      );
    },
  });
}

export function useMarkDebtPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload?: MarkDebtPayslipRequest;
    }) => markDebtPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success(
        updated.isPartialPayment
          ? "Đã ghi nhận chi một phần & ghi nợ"
          : "Đã chốt ghi nợ sang kỳ sau",
      );
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể chốt ghi nợ phiếu lương"),
      );
    },
  });
}

export function useMarkNotPaidPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: MarkNotPaidPayslipRequest;
    }) => markNotPaidPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã đánh dấu không thanh toán");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(
          error,
          "Không thể đánh dấu không thanh toán phiếu lương",
        ),
      );
    },
  });
}

export function useReopenPayslip() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: ReopenPayslipPayload;
    }) => reopenPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã mở lại phiếu lương");
    },
    onError: (error) => {
      toast.error(getPayslipErrorMessage(error, "Không thể mở lại phiếu lương"));
    },
  });
}

export function useLockPayrollPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      payrollMonth,
      payload,
    }: {
      payrollMonth: string;
      payload?: LockPayrollPeriodRequest;
    }) => lockPayrollPeriod(payrollMonth, payload),
    onSuccess: (result) => {
      qc.setQueryData(payslipKeys.period(result.period.payrollMonth), result.period);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
        qc.invalidateQueries({ queryKey: payslipKeys.all }),
      ]);
      toast.success(
        `Đã khóa kỳ lương ${formatPayrollMonthLabel(result.period.payrollMonth)}`,
      );
    },
    onError: (error) => {
      toast.error(getPayslipErrorMessage(error, "Không thể khóa kỳ lương"));
    },
  });
}

export function useUnlockPayrollPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      payrollMonth,
      payload,
    }: {
      payrollMonth: string;
      payload: UnlockPayrollPeriodRequest;
    }) => unlockPayrollPeriod(payrollMonth, payload),
    onSuccess: (result) => {
      qc.setQueryData(payslipKeys.period(result.period.payrollMonth), result.period);
      void Promise.all([
        qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
        qc.invalidateQueries({ queryKey: payslipKeys.all }),
      ]);
      toast.success(
        `Đã mở khóa kỳ lương ${formatPayrollMonthLabel(result.period.payrollMonth)}`,
      );
    },
    onError: (error) => {
      toast.error(getPayslipErrorMessage(error, "Không thể mở khóa kỳ lương"));
    },
  });
}

export function usePrintBatchPayslips() {
  return useMutation({
    mutationFn: (payload: PrintBatchPayslipsRequest) =>
      printBatchPayslips(payload),
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể tải danh sách phiếu lương để in"),
      );
    },
  });
}

export function useExportPayslipsExcel() {
  return useMutation({
    mutationFn: (params: PayslipExportParams) => exportPayslipsExcel(params),
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể xuất file Excel bảng lương"),
      );
    },
  });
}

// =============================================================================
// Stage 2b / 3c — Automation, Multi-turn Disputes, Bulk Pay, Bank CSV, Fund Report & PDF
// =============================================================================

async function unwrapBlobError(error: unknown): Promise<never> {
  const blobData = (error as { response?: { data?: unknown } })?.response?.data;
  if (blobData instanceof Blob) {
    try {
      const text = await blobData.text();
      const parsed = JSON.parse(text) as { message?: string | string[] };
      const msg = Array.isArray(parsed.message)
        ? parsed.message.filter(Boolean).join(", ")
        : parsed.message;
      if (msg?.trim()) {
        throw new Error(msg.trim());
      }
    } catch (parseError) {
      if (
        parseError instanceof Error &&
        parseError.message &&
        !(parseError instanceof SyntaxError)
      ) {
        throw parseError;
      }
    }
  }
  throw error;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function remindConfirmPayslips(
  payload: RemindConfirmPayslipsRequest,
): Promise<RemindConfirmPayslipsResponse> {
  const { data } = await api.post<RemindConfirmPayslipsResponse>(
    "/payroll/payslips/remind-confirm",
    payload,
  );
  return data;
}

export async function runAutoConfirmPayslips(): Promise<AutoConfirmRunResponse> {
  const { data } = await api.post<AutoConfirmRunResponse>(
    "/payroll/payslips/run-auto-confirm",
    {},
  );
  return data;
}

export async function fetchPayslipDisputesList(
  params: PayslipDisputesListQuery = {},
): Promise<PayslipDisputeListResponse> {
  const query: Record<string, string | number> = {};
  if (params.payrollMonth) query.payrollMonth = params.payrollMonth;
  if (params.branchId) query.branchId = params.branchId;
  if (params.employeeId) query.employeeId = params.employeeId;
  if (params.status) query.status = params.status;
  if (params.page) query.page = params.page;
  if (params.pageSize) query.pageSize = params.pageSize;
  const { data } = await api.get<PayslipDisputeListResponse>(
    "/payroll/payslips/disputes",
    { params: query },
  );
  return data;
}

export async function fetchPayslipDisputes(
  payslipId: string,
  selfMode = false,
): Promise<PayslipDisputeRecord[]> {
  const endpoint = selfMode
    ? `/payroll/payslips/me/${payslipId}/disputes`
    : `/payroll/payslips/${payslipId}/disputes`;
  const { data } = await api.get<PayslipDisputeRecord[]>(endpoint);
  return data;
}

export async function createPayslipDispute(
  payslipId: string,
  payload: CreatePayslipDisputeRequest,
  selfMode = false,
): Promise<PayslipDisputeRecord> {
  const endpoint = selfMode
    ? `/payroll/payslips/me/${payslipId}/disputes`
    : `/payroll/payslips/${payslipId}/disputes`;
  const { data } = await api.post<PayslipDisputeRecord>(endpoint, payload);
  return data;
}

export async function replyPayslipDispute(
  payslipId: string,
  disputeId: string,
  payload: ReplyPayslipDisputeRequest,
  selfMode = false,
): Promise<PayslipDisputeRecord> {
  const endpoint = selfMode
    ? `/payroll/payslips/me/${payslipId}/disputes/${disputeId}/messages`
    : `/payroll/payslips/${payslipId}/disputes/${disputeId}/messages`;
  const { data } = await api.post<PayslipDisputeRecord>(endpoint, payload);
  return data;
}

export async function updatePayslipDisputeStatus(
  payslipId: string,
  disputeId: string,
  payload: UpdatePayslipDisputeStatusRequest,
): Promise<PayslipDisputeRecord> {
  const { data } = await api.patch<PayslipDisputeRecord>(
    `/payroll/payslips/${payslipId}/disputes/${disputeId}/status`,
    payload,
  );
  return data;
}

export async function payBatchPayslips(
  payload: PayBatchPayslipsRequest,
): Promise<PayBatchPayslipsResponse> {
  const { data } = await api.post<PayBatchPayslipsResponse>(
    "/payroll/payslips/pay-batch",
    payload,
  );
  return data;
}

export async function exportBankTransferCsv(
  payload: ExportBankCsvQuery = {},
): Promise<PayslipExportResult> {
  const fallbackName = payload.payrollMonth
    ? `chuyen-khoan-luong-${payload.payrollMonth}.csv`
    : "chuyen-khoan-luong.csv";
  try {
    const response = await api.post<Blob>(
      "/payroll/payslips/export-bank-csv",
      payload,
      { responseType: "blob" },
    );
    const filename = parseFilenameFromContentDisposition(
      response.headers?.["content-disposition"],
      fallbackName,
    );
    return {
      blob: response.data,
      filename,
    };
  } catch (error) {
    return unwrapBlobError(error);
  }
}

export async function fetchPayrollFundReport(
  params: PayrollFundReportQuery = {},
): Promise<PayrollFundReportResponse> {
  const query: Record<string, string | number> = {};
  if (params.payrollMonth) {
    query.payrollMonth = params.payrollMonth;
  } else {
    if (params.year) query.year = params.year;
    if (params.month) query.month = params.month;
  }
  if (params.branchId) query.branchId = params.branchId;
  if (params.months) query.months = params.months;
  const { data } = await api.get<PayrollFundReportResponse>(
    "/payroll/reports/fund",
    { params: query },
  );
  return data;
}

export async function downloadPayslipPdf(
  id: string,
  options?: { selfMode?: boolean; disposition?: "attachment" | "inline" },
): Promise<PayslipExportResult> {
  const selfMode = Boolean(options?.selfMode);
  const disposition = options?.disposition ?? "attachment";
  const endpoint = selfMode
    ? `/payroll/payslips/me/${id}/pdf`
    : `/payroll/payslips/${id}/pdf`;
  const fallbackName = `phieu-luong-${id}.pdf`;
  try {
    const response = await api.get<Blob>(endpoint, {
      params: { disposition },
      responseType: "blob",
    });
    const filename = parseFilenameFromContentDisposition(
      response.headers?.["content-disposition"],
      fallbackName,
    );
    return {
      blob: response.data,
      filename,
    };
  } catch (error) {
    return unwrapBlobError(error);
  }
}

export function usePayslipDisputesList(
  params: PayslipDisputesListQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: payslipKeys.disputesList(params),
    queryFn: () => fetchPayslipDisputesList(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayslipDisputes(
  payslipId: string | null,
  enabled = true,
  options?: { selfMode?: boolean },
) {
  const selfMode = Boolean(options?.selfMode);
  return useQuery({
    queryKey: payslipKeys.payslipDisputes(payslipId ?? "", selfMode),
    queryFn: () => fetchPayslipDisputes(payslipId!, selfMode),
    enabled: enabled && Boolean(payslipId),
    retry: shouldRetryPayslipQuery,
  });
}

function invalidateAfterDisputeMutation(
  qc: ReturnType<typeof useQueryClient>,
  payslipId: string,
) {
  void Promise.all([
    qc.invalidateQueries({ queryKey: payslipKeys.detail(payslipId) }),
    qc.invalidateQueries({ queryKey: payslipKeys.meDetail(payslipId) }),
    qc.invalidateQueries({ queryKey: payslipKeys.history(payslipId) }),
    qc.invalidateQueries({ queryKey: ["payroll", "payslips", "disputes"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "payslips", "list"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "payslips", "me"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
  ]);
}

export function useCreatePayslipDispute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      payslipId,
      payload,
      selfMode,
    }: {
      payslipId: string;
      payload: CreatePayslipDisputeRequest;
      selfMode?: boolean;
    }) => createPayslipDispute(payslipId, payload, selfMode),
    onSuccess: (created) => {
      invalidateAfterDisputeMutation(qc, created.payslipId);
      toast.success("Đã gửi khiếu nại phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể mở khiếu nại phiếu lương"),
      );
    },
  });
}

export function useReplyPayslipDispute() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      payslipId,
      disputeId,
      payload,
      selfMode,
    }: {
      payslipId: string;
      disputeId: string;
      payload: ReplyPayslipDisputeRequest;
      selfMode?: boolean;
    }) => replyPayslipDispute(payslipId, disputeId, payload, selfMode),
    onSuccess: (updated) => {
      invalidateAfterDisputeMutation(qc, updated.payslipId);
      toast.success("Đã gửi phản hồi khiếu nại");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể gửi phản hồi khiếu nại"),
      );
    },
  });
}

export function useUpdatePayslipDisputeStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      payslipId,
      disputeId,
      payload,
    }: {
      payslipId: string;
      disputeId: string;
      payload: UpdatePayslipDisputeStatusRequest;
    }) => updatePayslipDisputeStatus(payslipId, disputeId, payload),
    onSuccess: (updated) => {
      invalidateAfterDisputeMutation(qc, updated.payslipId);
      toast.success("Đã cập nhật trạng thái khiếu nại");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(
          error,
          "Không thể cập nhật trạng thái khiếu nại",
        ),
      );
    },
  });
}

export function useRemindConfirmPayslips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: RemindConfirmPayslipsRequest) =>
      remindConfirmPayslips(payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: payslipKeys.all });
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể gửi nhắc xác nhận phiếu lương"),
      );
    },
  });
}

export function useRunAutoConfirmPayslips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => runAutoConfirmPayslips(),
    onSuccess: () => {
      void Promise.all([
        qc.invalidateQueries({ queryKey: payslipKeys.all }),
        qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
      ]);
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể chạy tự động xác nhận"),
      );
    },
  });
}

export function usePayBatchPayslips() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: PayBatchPayslipsRequest) => payBatchPayslips(payload),
    onSuccess: () => {
      void Promise.all([
        qc.invalidateQueries({ queryKey: payslipKeys.all }),
        qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "salary-advances"] }),
        qc.invalidateQueries({ queryKey: ["payroll", "reports"] }),
      ]);
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể chi trả lương hàng loạt"),
      );
    },
  });
}

export function useExportBankTransferCsv() {
  return useMutation({
    mutationFn: (payload: ExportBankCsvQuery) => exportBankTransferCsv(payload),
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(
          error,
          "Không thể xuất file CSV chuyển khoản ngân hàng",
        ),
      );
    },
  });
}

export function usePayrollFundReport(
  params: PayrollFundReportQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: payslipKeys.fundReport(params),
    queryFn: () => fetchPayrollFundReport(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryPayslipQuery,
  });
}

export function useDownloadPayslipPdf() {
  return useMutation({
    mutationFn: ({
      id,
      selfMode,
      disposition,
    }: {
      id: string;
      selfMode?: boolean;
      disposition?: "attachment" | "inline";
    }) => downloadPayslipPdf(id, { selfMode, disposition }),
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể tải file PDF phiếu lương"),
      );
    },
  });
}
