"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import type {
  AuthUser,
  UpdateWorkApprovalRequestInput,
  UpdateWorkApprovalRequestResponse,
  WorkApprovalHistoryChange,
  WorkApprovalSource,
} from "@nexus/shared";
import { api } from "@/lib/api-client";
import type { AttendanceRecord } from "@/features/attendance/api";
import { formatVnTime } from "@/lib/vn-time";

export interface ActualAttendanceShiftTimes {
  in1: string;
  out1: string;
  in2: string;
  out2: string;
  hasAny: boolean;
  hasShift2: boolean;
}

export function extractActualPunchTimes(
  record?: Pick<AttendanceRecord, "checkInAt" | "checkOutAt" | "sessions"> | null,
): ActualAttendanceShiftTimes {
  if (!record) {
    return {
      in1: "",
      out1: "",
      in2: "",
      out2: "",
      hasAny: false,
      hasShift2: false,
    };
  }
  const ordered = [...(record.sessions ?? [])].sort(
    (a, b) => a.sequence - b.sequence,
  );
  const s1 = ordered.find((s) => s.sequence === 1) ?? ordered[0];
  const s2 =
    ordered.find((s) => s.sequence === 2) ??
    (ordered.length > 1 ? ordered[1] : undefined);

  const in1 = formatVnTime(s1?.checkInAt ?? record.checkInAt, {
    seconds: false,
  });
  const out1 = formatVnTime(s1 ? s1.checkOutAt : record.checkOutAt, {
    seconds: false,
  });
  const in2 = formatVnTime(s2?.checkInAt, { seconds: false });
  const out2 = formatVnTime(s2?.checkOutAt, { seconds: false });
  const hasShift2 = Boolean(in2 || out2);
  const hasAny = Boolean(in1 || out1 || hasShift2);
  return { in1, out1, in2, out2, hasAny, hasShift2 };
}

export function formatActualShiftHint(inTime: string, outTime: string): string {
  if (!inTime && !outTime) return "";
  return `Chấm thật: ${inTime || "--:--"} – ${outTime || "--:--"}`;
}

export interface WorkApprovalEditHistoryMeta {
  editedByManager?: boolean;
  editNote?: string | null;
  changes?: WorkApprovalHistoryChange[];
}

export interface UpdateWorkApprovalMutationVariables {
  source: WorkApprovalSource;
  id: string;
  payload: UpdateWorkApprovalRequestInput;
}

export function getWorkApprovalEditScope(
  user: AuthUser | null | undefined,
  source: WorkApprovalSource,
): "ALL" | "BRANCH" | "SELF" | "NONE" {
  if (!user) return "NONE";
  if (user.isSuperAdmin) return "ALL";
  const key =
    source === "LEAVE" ? "leave:update" : "attendance-correction:update";
  if (user.permissionScopes && key in user.permissionScopes) {
    return user.permissionScopes[key] ?? "NONE";
  }
  return user.permissions?.includes(key) ? "ALL" : "NONE";
}

export function canManagerEditWorkApproval(
  user: AuthUser | null | undefined,
  source: WorkApprovalSource,
  status?: string | null,
): boolean {
  if (status !== "PENDING" && status !== "NEEDS_MORE_INFO") return false;
  if (!user) return false;
  if (user.isSuperAdmin) return true;
  const key =
    source === "LEAVE" ? "leave:update" : "attendance-correction:update";
  if (!user.permissions?.includes(key)) return false;
  const scope = getWorkApprovalEditScope(user, source);
  return scope === "ALL" || scope === "BRANCH";
}

export function formatHistoryChangeLine(
  change: WorkApprovalHistoryChange,
): string {
  return `${change.label}: ${change.before ?? "—"} → ${change.after ?? "—"}`;
}

function extractApiErrorMessage(error: unknown, fallback: string): string {
  const msg = (
    error as { response?: { data?: { message?: string | string[] } } }
  )?.response?.data?.message;
  if (Array.isArray(msg)) {
    const joined = msg.filter(Boolean).join(". ");
    return joined || fallback;
  }
  if (typeof msg === "string" && msg.trim()) {
    return msg;
  }
  return fallback;
}

export function useUpdateWorkApprovalRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      source,
      id,
      payload,
    }: UpdateWorkApprovalMutationVariables) => {
      const normalizedSource = source.toLowerCase();
      const { data } = await api.put<UpdateWorkApprovalRequestResponse>(
        `/attendance/work-approval-requests/${encodeURIComponent(normalizedSource)}/${encodeURIComponent(id)}`,
        payload,
      );
      return data;
    },
    onSuccess: (data, variables) => {
      if (
        variables.source === "ATTENDANCE" &&
        data.previousId &&
        data.previousId !== data.id
      ) {
        qc.removeQueries({
          queryKey: ["attendance", "detail", data.previousId],
        });
        qc.removeQueries({
          queryKey: ["attendance", data.previousId, "approval-history"],
        });
        qc.removeQueries({
          queryKey: [
            "attendance",
            "work-approval-requests",
            "detail",
            "attendance",
            data.previousId,
          ],
        });
      }
      void qc.invalidateQueries({ queryKey: ["attendance"] });
      if (variables.source === "LEAVE") {
        void qc.invalidateQueries({ queryKey: ["leave"] });
      }
      toast.success("Đã lưu thay đổi phiếu duyệt");
    },
    onError: (error) => {
      toast.error(
        extractApiErrorMessage(error, "Không thể lưu thay đổi phiếu duyệt"),
      );
    },
  });
}
