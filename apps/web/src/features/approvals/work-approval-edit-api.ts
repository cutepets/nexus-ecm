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
