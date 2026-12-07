"use client";

import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  SALARY_ADVANCE_STATUSES,
  SALARY_ADVANCE_STATUS_LABELS,
  SALARY_ADVANCE_WARNING_CODES,
  type AdvanceDebtLedgerListQuery,
  type AdvanceDebtLedgerListResponse,
  type CancelSalaryAdvancePayload,
  type CreateSalaryAdvancePayload,
  type EmployeeAdvanceDebtLedgerResponse,
  type EmployeeAdvanceDebtSummary,
  type EmployeePeriodSettlementItem,
  type SalaryAdvanceListQuery,
  type SalaryAdvanceListResponse,
  type SalaryAdvanceListSummary,
  type SalaryAdvanceMutationResponse,
  type SalaryAdvanceRecord,
  type SalaryAdvanceStatus,
  type SalaryAdvanceWarning,
  type SalaryAdvanceWarningCode,
  type UpdateSalaryAdvancePayload,
} from "@nexus/shared";
import { api } from "@/lib/api-client";
import { isForbiddenError } from "./api";
import {
  getApiErrorStatus,
  getPayslipErrorMessage,
  payslipKeys,
} from "./payslips-api";

export {
  SALARY_ADVANCE_STATUSES,
  SALARY_ADVANCE_STATUS_LABELS,
  SALARY_ADVANCE_WARNING_CODES,
};

export type {
  AdvanceDebtLedgerListQuery,
  AdvanceDebtLedgerListResponse,
  CancelSalaryAdvancePayload,
  CreateSalaryAdvancePayload,
  EmployeeAdvanceDebtLedgerResponse,
  EmployeeAdvanceDebtSummary,
  EmployeePeriodSettlementItem,
  SalaryAdvanceListQuery,
  SalaryAdvanceListResponse,
  SalaryAdvanceListSummary,
  SalaryAdvanceMutationResponse,
  SalaryAdvanceRecord,
  SalaryAdvanceStatus,
  SalaryAdvanceWarning,
  SalaryAdvanceWarningCode,
  UpdateSalaryAdvancePayload,
};

export const salaryAdvanceKeys = {
  all: ["payroll", "salary-advances"] as const,
  list: (params: SalaryAdvanceListQuery) =>
    ["payroll", "salary-advances", "list", params] as const,
  me: (params: SalaryAdvanceListQuery) =>
    ["payroll", "salary-advances", "me", params] as const,
  detail: (id: string) => ["payroll", "salary-advances", "detail", id] as const,
  ledger: (params: AdvanceDebtLedgerListQuery) =>
    ["payroll", "salary-advances", "ledger", params] as const,
  employeeLedger: (employeeId: string, year?: number) =>
    ["payroll", "salary-advances", "employee-ledger", employeeId, year ?? "all"] as const,
  myLedger: (year?: number) =>
    ["payroll", "salary-advances", "my-ledger", year ?? "all"] as const,
};

function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  const status = getApiErrorStatus(error);
  if (status === 400 || status === 403 || status === 404) return false;
  return !isForbiddenError(error) && failureCount < 1;
}

function buildAdvanceListQuery(
  params: SalaryAdvanceListQuery,
): Record<string, string | number> {
  const query: Record<string, string | number> = {};
  if (params.payrollMonth) {
    query.payrollMonth = params.payrollMonth;
  } else {
    if (params.year) query.year = params.year;
    if (params.month) query.month = params.month;
  }
  if (params.branchId) query.branchId = params.branchId;
  if (params.employeeId) query.employeeId = params.employeeId;
  if (params.status) query.status = params.status;
  if (params.search?.trim()) query.search = params.search.trim();
  if (params.page) query.page = params.page;
  if (params.pageSize) query.pageSize = params.pageSize;
  return query;
}

function buildLedgerQuery(
  params: AdvanceDebtLedgerListQuery,
): Record<string, string | number | boolean> {
  const query: Record<string, string | number | boolean> = {};
  if (params.employeeId) query.employeeId = params.employeeId;
  if (params.branchId) query.branchId = params.branchId;
  if (params.year) query.year = params.year;
  if (typeof params.onlyWithBalance === "boolean") {
    query.onlyWithBalance = params.onlyWithBalance;
  }
  if (params.search?.trim()) query.search = params.search.trim();
  if (params.page) query.page = params.page;
  if (params.pageSize) query.pageSize = params.pageSize;
  return query;
}

export async function fetchSalaryAdvances(
  params: SalaryAdvanceListQuery = {},
): Promise<SalaryAdvanceListResponse> {
  const { data } = await api.get<SalaryAdvanceListResponse>(
    "/payroll/salary-advances",
    { params: buildAdvanceListQuery(params) },
  );
  return data;
}

export async function fetchMySalaryAdvances(
  params: SalaryAdvanceListQuery = {},
): Promise<SalaryAdvanceListResponse> {
  const { data } = await api.get<SalaryAdvanceListResponse>(
    "/payroll/salary-advances/me",
    { params: buildAdvanceListQuery(params) },
  );
  return data;
}

export async function fetchSalaryAdvanceDetail(
  id: string,
): Promise<SalaryAdvanceRecord> {
  const { data } = await api.get<SalaryAdvanceRecord>(
    `/payroll/salary-advances/${id}`,
  );
  return data;
}

export async function createSalaryAdvance(
  payload: CreateSalaryAdvancePayload,
): Promise<SalaryAdvanceMutationResponse> {
  const { data } = await api.post<SalaryAdvanceMutationResponse>(
    "/payroll/salary-advances",
    payload,
  );
  return data;
}

export async function updateSalaryAdvance(
  id: string,
  payload: UpdateSalaryAdvancePayload,
): Promise<SalaryAdvanceMutationResponse> {
  const { data } = await api.patch<SalaryAdvanceMutationResponse>(
    `/payroll/salary-advances/${id}`,
    payload,
  );
  return data;
}

export async function cancelSalaryAdvance(
  id: string,
  payload: CancelSalaryAdvancePayload,
): Promise<SalaryAdvanceRecord> {
  const { data } = await api.post<SalaryAdvanceRecord>(
    `/payroll/salary-advances/${id}/cancel`,
    payload,
  );
  return data;
}

export async function fetchAdvanceDebtLedger(
  params: AdvanceDebtLedgerListQuery = {},
): Promise<AdvanceDebtLedgerListResponse> {
  const { data } = await api.get<AdvanceDebtLedgerListResponse>(
    "/payroll/salary-advances/ledger",
    { params: buildLedgerQuery(params) },
  );
  return data;
}

export async function fetchEmployeeAdvanceDebtLedger(
  employeeId: string,
  year?: number,
): Promise<EmployeeAdvanceDebtLedgerResponse> {
  const { data } = await api.get<EmployeeAdvanceDebtLedgerResponse>(
    `/payroll/salary-advances/ledger/${employeeId}`,
    { params: year ? { year } : undefined },
  );
  return data;
}

export async function fetchMyAdvanceDebtLedger(
  year?: number,
): Promise<EmployeeAdvanceDebtLedgerResponse> {
  const { data } = await api.get<EmployeeAdvanceDebtLedgerResponse>(
    "/payroll/salary-advances/me/ledger",
    { params: year ? { year } : undefined },
  );
  return data;
}

export function useSalaryAdvances(
  params: SalaryAdvanceListQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: salaryAdvanceKeys.list(params),
    queryFn: () => fetchSalaryAdvances(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryQuery,
  });
}

export function useMySalaryAdvances(
  params: SalaryAdvanceListQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: salaryAdvanceKeys.me(params),
    queryFn: () => fetchMySalaryAdvances(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryQuery,
  });
}

export function useAdvanceDebtLedger(
  params: AdvanceDebtLedgerListQuery = {},
  enabled = true,
) {
  return useQuery({
    queryKey: salaryAdvanceKeys.ledger(params),
    queryFn: () => fetchAdvanceDebtLedger(params),
    enabled,
    placeholderData: keepPreviousData,
    retry: shouldRetryQuery,
  });
}

export function useEmployeeAdvanceDebtLedger(
  employeeId: string | null,
  year?: number,
  enabled = true,
) {
  return useQuery({
    queryKey: salaryAdvanceKeys.employeeLedger(employeeId ?? "", year),
    queryFn: () => fetchEmployeeAdvanceDebtLedger(employeeId!, year),
    enabled: enabled && Boolean(employeeId),
    retry: shouldRetryQuery,
  });
}

export function useMyAdvanceDebtLedger(year?: number, enabled = true) {
  return useQuery({
    queryKey: salaryAdvanceKeys.myLedger(year),
    queryFn: () => fetchMyAdvanceDebtLedger(year),
    enabled,
    retry: shouldRetryQuery,
  });
}

function invalidateAfterAdvanceMutation(qc: ReturnType<typeof useQueryClient>) {
  void Promise.all([
    qc.invalidateQueries({ queryKey: salaryAdvanceKeys.all }),
    qc.invalidateQueries({ queryKey: payslipKeys.all }),
    qc.invalidateQueries({ queryKey: ["payroll", "periods"] }),
    qc.invalidateQueries({ queryKey: ["payroll", "pre-lock-warnings"] }),
  ]);
}

export function useCreateSalaryAdvance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateSalaryAdvancePayload) =>
      createSalaryAdvance(payload),
    onSuccess: (created) => {
      invalidateAfterAdvanceMutation(qc);
      toast.success("Đã ghi nhận ứng lương");
      if (created.warnings?.length) {
        for (const warning of created.warnings) {
          toast.warning(warning.message);
        }
      }
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể ghi nhận khoản ứng lương"),
      );
    },
  });
}

export function useUpdateSalaryAdvance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateSalaryAdvancePayload;
    }) => updateSalaryAdvance(id, payload),
    onSuccess: (updated) => {
      invalidateAfterAdvanceMutation(qc);
      toast.success("Đã cập nhật khoản ứng lương");
      if (updated.warnings?.length) {
        for (const warning of updated.warnings) {
          toast.warning(warning.message);
        }
      }
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể cập nhật khoản ứng lương"),
      );
    },
  });
}

export function useCancelSalaryAdvance() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      payload,
    }: {
      id: string;
      payload: CancelSalaryAdvancePayload;
    }) => cancelSalaryAdvance(id, payload),
    onSuccess: () => {
      invalidateAfterAdvanceMutation(qc);
      toast.success("Đã hủy khoản ứng lương");
    },
    onError: (error) => {
      toast.error(
        getPayslipErrorMessage(error, "Không thể hủy khoản ứng lương"),
      );
    },
  });
}

export {
  evaluateSalaryAdvanceLimit,
  type AdvanceLimitPreviewResult,
} from "./salary-advance-limit";
