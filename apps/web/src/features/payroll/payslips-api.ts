"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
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
  type PayslipAttendanceBonusDetail,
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
  type ReplacePayslipLineItemEntryPayload,
  type ReplacePayslipLineItemsPayload,
  type UpdatePayslipLineItemPayload,
} from "@nexus/shared";
import { api } from "@/lib/api-client";
import { COMPANY_TIMEZONE } from "@/lib/vn-time";
import { isForbiddenError } from "./api";

export {
  PAYSLIP_EDITABLE_FIELDS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPES,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
};

export type {
  CreatePayslipLineItemPayload,
  PayslipAttendanceBonusDetail,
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
  ReplacePayslipLineItemEntryPayload,
  ReplacePayslipLineItemsPayload,
  UpdatePayslipLineItemPayload,
};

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
