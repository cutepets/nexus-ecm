"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type {
  AuthUser,
  CompensationEmployeeRef,
  CreateCompensationPayload,
  EffectiveCompensationResponse,
  EmployeeCompensationProfile,
  PayrollCalculationSettings,
  PayrollRoundingMode,
  UpdateCompensationPayload,
  UpdatePayrollCalculationSettingsPayload,
} from "@nexus/shared";
import { api } from "@/lib/api-client";

export type PayrollPermissionScope = "ALL" | "BRANCH" | "SELF" | "NONE";

export type {
  CreateCompensationPayload,
  PayrollCalculationSettings,
  PayrollRoundingMode,
  UpdateCompensationPayload,
  UpdatePayrollCalculationSettingsPayload,
};

export interface CompensationEmployee extends CompensationEmployeeRef {
  branchName?: string | null;
  departmentName?: string | null;
  positionTitle?: string | null;
}

export interface EmployeeCompensation
  extends Omit<EmployeeCompensationProfile, "employee"> {
  employee?: CompensationEmployee;
}

export interface EffectiveCompensationResult
  extends Omit<EffectiveCompensationResponse, "compensation"> {
  compensation: EmployeeCompensation | null;
}

export const PAYROLL_ROUNDING_MODE_OPTIONS: ReadonlyArray<{
  value: PayrollRoundingMode;
  label: string;
}> = [
  { value: "NEAREST", label: "Gần nhất" },
  { value: "UP", label: "Làm tròn lên" },
  { value: "DOWN", label: "Làm tròn xuống" },
];

const vndFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 2,
});

const decimalFormatter = new Intl.NumberFormat("vi-VN", {
  maximumFractionDigits: 2,
});

export function formatVnd(value: number | string | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0đ";
  return `${vndFormatter.format(num)}đ`;
}

export function formatSignedVnd(
  value: number | string | null | undefined,
): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num) || num === 0) return "0đ";
  if (num > 0) return `+${vndFormatter.format(num)}đ`;
  return `-${vndFormatter.format(Math.abs(num))}đ`;
}

export function formatPayrollNumber(
  value: number | string | null | undefined,
): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return decimalFormatter.format(num);
}

export function getPayrollPermissionScope(
  user: AuthUser | null,
  permission: string,
): PayrollPermissionScope {
  if (!user) return "NONE";
  if (
    user.isSuperAdmin ||
    user.roles.some((role) => role.toLowerCase() === "admin")
  ) {
    return "ALL";
  }
  return (
    user.permissionScopes?.[permission] ??
    (user.permissions.includes(permission) ? "ALL" : "NONE")
  );
}

export function isForbiddenError(error: unknown): boolean {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

function errMsg(error: unknown, fallback: string): string {
  const msg = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  return msg ?? fallback;
}

export function useCompensations(employeeId?: string, enabled = true) {
  return useQuery({
    queryKey: ["payroll", "compensations", employeeId ?? "all"],
    queryFn: async () =>
      (
        await api.get<EmployeeCompensation[]>("/payroll/compensations", {
          params: employeeId ? { employeeId } : undefined,
        })
      ).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useEffectiveCompensation(
  employeeId: string,
  date: string,
  enabled = true,
) {
  return useQuery({
    queryKey: ["payroll", "compensations", "effective", employeeId, date],
    queryFn: async () =>
      (
        await api.get<EffectiveCompensationResult>(
          "/payroll/compensations/effective",
          {
            params: {
              employeeId,
              ...(date ? { date } : {}),
            },
          },
        )
      ).data,
    enabled: enabled && Boolean(employeeId),
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useCreateCompensation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateCompensationPayload) =>
      (await api.post<EmployeeCompensation>("/payroll/compensations", payload))
        .data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["payroll", "compensations"] });
      toast.success("Đã lưu điều chỉnh lương");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể lưu điều chỉnh lương")),
  });
}

export function useUpdateCompensation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: UpdateCompensationPayload;
    }) =>
      (
        await api.put<EmployeeCompensation>(
          `/payroll/compensations/${id}`,
          payload,
        )
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["payroll", "compensations"] });
      toast.success("Đã cập nhật mức lương");
    },
    onError: (error) =>
      toast.error(errMsg(error, "Không thể cập nhật mức lương")),
  });
}

export function usePayrollCalculationSettings(enabled = true) {
  return useQuery({
    queryKey: ["payroll", "settings"],
    queryFn: async () =>
      (await api.get<PayrollCalculationSettings>("/payroll/settings")).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useUpdatePayrollCalculationSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: UpdatePayrollCalculationSettingsPayload) =>
      (await api.put<PayrollCalculationSettings>("/payroll/settings", payload))
        .data,
    onSuccess: (updated) => {
      qc.setQueryData(["payroll", "settings"], updated);
      void qc.invalidateQueries({ queryKey: ["payroll", "settings"] });
      toast.success("Đã lưu cài đặt lương");
    },
    onError: (error) =>
      toast.error(errMsg(error, "Không thể lưu cài đặt lương")),
  });
}
