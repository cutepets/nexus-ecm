"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api-client";

export type TimesheetPeriodStatus = "DRAFT" | "REVIEW" | "LOCKED";

export interface TimesheetPeriod {
  id: string;
  startDate: string;
  endDate: string;
  status: TimesheetPeriodStatus;
  lockedAt?: string | null;
  reopenedAt?: string | null;
  reopenReason?: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: {
    entries: number;
  };
}

export interface TimesheetEntry {
  id: string;
  periodId: string;
  employeeId: string;
  workDate: string;
  attendanceId?: string | null;
  scheduledMinutes: number;
  workedMinutes: number;
  roundedWorkMinutes: number;
  workUnits: string | number;
  lateMinutes: number;
  earlyLeaveMinutes: number;
  latePenalty: string | number;
  missingPunch: boolean;
  missingPunchPenalty: string | number;
  overtimeMinutes: number;
  overtimeApprovedMinutes: number;
  employee: {
    id: string;
    employeeNo: string;
    fullName: string;
  };
}

function errMsg(error: unknown, fallback: string) {
  const msg = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(msg)) return msg.join(", ");
  return msg ?? fallback;
}

export function isForbiddenError(error: unknown) {
  return (error as { response?: { status?: number } })?.response?.status === 403;
}

export function useTimesheetPeriods(enabled = true) {
  return useQuery({
    queryKey: ["timesheets", "periods"],
    queryFn: async () =>
      (await api.get<TimesheetPeriod[]>("/timesheets")).data,
    enabled,
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useTimesheetEntries(
  periodId: string,
  employeeId?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: ["timesheets", "entries", periodId, employeeId ?? "all"],
    queryFn: async () =>
      (
        await api.get<TimesheetEntry[]>(`/timesheets/${periodId}/entries`, {
          params: employeeId ? { employeeId } : undefined,
        })
      ).data,
    enabled: enabled && Boolean(periodId),
    retry: (failureCount, error) => !isForbiddenError(error) && failureCount < 1,
  });
}

export function useCreateTimesheetPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: { startDate: string; endDate: string }) =>
      (await api.post<TimesheetPeriod>("/timesheets", payload)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success("Đã tạo kỳ bảng công");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể tạo kỳ bảng công")),
  });
}

export function useRecalculateTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (
        await api.post<{ success: boolean; entries: number }>(
          `/timesheets/${periodId}/recalculate`,
        )
      ).data,
    onSuccess: (result) => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success(`Đã tính lại ${result.entries} dòng bảng công`);
    },
    onError: (error) => toast.error(errMsg(error, "Không thể tính lại bảng công")),
  });
}

export function useSubmitTimesheetReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.put<TimesheetPeriod>(`/timesheets/${periodId}/submit-review`))
        .data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success("Đã chuyển kỳ bảng công sang chờ duyệt");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể gửi duyệt kỳ công")),
  });
}

export function useLockTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.put<TimesheetPeriod>(`/timesheets/${periodId}/lock`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success("Đã chốt kỳ bảng công");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể chốt kỳ bảng công")),
  });
}

export function useReopenTimesheet() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ periodId, reason }: { periodId: string; reason: string }) =>
      (
        await api.put<TimesheetPeriod>(`/timesheets/${periodId}/reopen`, {
          reason,
        })
      ).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success("Đã mở lại kỳ bảng công");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể mở lại kỳ bảng công")),
  });
}

export function useDeleteTimesheetPeriod() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (periodId: string) =>
      (await api.delete<{ success: boolean }>(`/timesheets/${periodId}`)).data,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["timesheets"] });
      toast.success("Đã xóa kỳ bảng công");
    },
    onError: (error) => toast.error(errMsg(error, "Không thể xóa kỳ bảng công")),
  });
}
