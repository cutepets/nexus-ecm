"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  EARLY_LEAVE_PENALTY_LINE_CODE,
  EARLY_LEAVE_PENALTY_LINE_LABEL,
  HOLIDAY_BONUS_LINE_CODE,
  HOLIDAY_BONUS_LINE_LABEL,
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  type AuthUser,
  type CreatePayslipLineItemPayload,
  type GracePoolSummary,
  type PayslipAttendanceBonusDetail,
  type PayslipBonusBreakdownCode,
  type PayslipBonusBreakdownItem,
  type PayslipCompanyInfoDto,
  type PayslipDeductionBreakdownCode,
  type PayslipDeductionBreakdownItem,
  type PayslipDetailResponse,
  type PayslipEditableField,
  type PayslipHistoryAction,
  type PayslipHistoryItem,
  type PayslipHistoryResponse,
  type PayslipInputItem,
  type PayslipLineItem,
  type PayslipLineItemType,
  type PayslipRecord,
  type PayslipRewardPenaltyLine,
  type PayslipSalarySegment,
  type PayslipSelfListItem,
  type PayslipSelfListResponse,
  type PayslipStatus,
  type PayslipWarning,
  type PayslipWarningCode,
  type PrintBatchPayslipsRequest,
  type PrintBatchPayslipsResponse,
  type ReplacePayslipLineItemEntryPayload,
  type ReplacePayslipLineItemsPayload,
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
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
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
  CreatePayslipLineItemPayload,
  GracePoolSummary,
  PayslipAttendanceBonusDetail,
  PayslipBonusBreakdownCode,
  PayslipBonusBreakdownItem,
  PayslipCompanyInfoDto,
  PayslipDeductionBreakdownCode,
  PayslipDeductionBreakdownItem,
  PayslipDetailResponse,
  PayslipEditableField,
  PayslipHistoryAction,
  PayslipHistoryItem,
  PayslipHistoryResponse,
  PayslipInputItem,
  PayslipLineItem,
  PayslipLineItemType,
  PayslipRecord,
  PayslipRewardPenaltyLine,
  PayslipSalarySegment,
  PayslipSelfListItem,
  PayslipSelfListResponse,
  PayslipStatus,
  PayslipWarning,
  PayslipWarningCode,
  PrintBatchPayslipsRequest,
  PrintBatchPayslipsResponse,
  ReplacePayslipLineItemEntryPayload,
  ReplacePayslipLineItemsPayload,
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

export interface PayPayslipPayload {
  paidAmount?: number;
  paidAt?: string;
  note?: string;
}

export interface ReopenPayslipPayload {
  reason: string;
  targetStatus?: "DRAFT" | "PENDING_CONFIRM";
}

export interface EnsurePayslipPayload {
  employeeId: string;
  payrollMonth: string;
}

export const payslipKeys = {
  all: ["payroll", "payslips"] as const,
  me: (params: MyPayslipsParams) =>
    ["payroll", "payslips", "me", params] as const,
  detail: (id: string) => ["payroll", "payslips", "detail", id] as const,
  history: (id: string) => ["payroll", "payslips", "history", id] as const,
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

export async function fetchPayslipHistory(
  id: string,
): Promise<PayslipHistoryResponse> {
  const { data } = await api.get<PayslipHistoryResponse>(
    `/payroll/payslips/${id}/history`,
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

export async function payPayslip(
  id: string,
  payload: PayPayslipPayload = {},
): Promise<PayslipDetailResponse> {
  const { data } = await api.post<PayslipDetailResponse>(
    `/payroll/payslips/${id}/pay`,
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

export function useMyPayslips(params: MyPayslipsParams = {}, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.me(params),
    queryFn: () => fetchMyPayslips(params),
    enabled,
    retry: shouldRetryPayslipQuery,
  });
}

export function usePayslipDetail(id: string | null, enabled = true) {
  return useQuery({
    queryKey: payslipKeys.detail(id ?? ""),
    queryFn: () => fetchPayslipDetail(id!),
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

function syncUpdatedPayslip(
  qc: ReturnType<typeof useQueryClient>,
  updated: PayslipDetailResponse,
) {
  qc.setQueryData(payslipKeys.detail(updated.id), updated);
  qc.setQueryData<PayslipHistoryResponse>(payslipKeys.history(updated.id), {
    payslipId: updated.id,
    items: updated.histories,
    total: updated.histories.length,
  });
  void qc.invalidateQueries({
    queryKey: payslipKeys.all,
    predicate: (query) => {
      const segment = query.queryKey[2];
      return segment !== "detail" && segment !== "history";
    },
  });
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
    .replace(/\s*\((DRAFT|PENDING_CONFIRM|PAID|LOCKED|MISSING_COMPENSATION)\)/g, "")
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
      toast.success("Đã xác nhận công phiếu lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể xác nhận công phiếu lương"),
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
      payload?: PayPayslipPayload;
    }) => payPayslip(id, payload),
    onSuccess: (updated) => {
      syncUpdatedPayslip(qc, updated);
      toast.success("Đã ghi nhận chi trả lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể ghi nhận đã trả lương"),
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
