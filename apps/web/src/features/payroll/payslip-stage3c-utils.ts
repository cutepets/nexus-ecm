import {
  PAYSLIP_DISPUTE_STATUS_LABELS,
  type PayslipDisputeRecord,
  type PayslipDisputeStatus,
  type PayslipStatus,
  type UpdatePayrollCalculationSettingsPayload,
} from "@nexus/shared";
import type { BadgeProps } from "@/components/ui/badge";

export type DisputeBadgeTone = NonNullable<BadgeProps["tone"]>;

export const DISPUTE_STATUS_TONE: Record<PayslipDisputeStatus, DisputeBadgeTone> =
  {
    OPEN: "amber",
    IN_PROGRESS: "cyan",
    RESOLVED: "mint",
    CLOSED: "neutral",
  };

export function getDisputeStatusConfig(status: PayslipDisputeStatus | string): {
  status: string;
  label: string;
  tone: DisputeBadgeTone;
} {
  if (status in PAYSLIP_DISPUTE_STATUS_LABELS) {
    const typed = status as PayslipDisputeStatus;
    return {
      status: typed,
      label: PAYSLIP_DISPUTE_STATUS_LABELS[typed],
      tone: DISPUTE_STATUS_TONE[typed],
    };
  }
  return {
    status,
    label: status,
    tone: "neutral",
  };
}

export function isActiveDisputeStatus(
  status?: PayslipDisputeStatus | null,
): boolean {
  return status === "OPEN" || status === "IN_PROGRESS";
}

export function canOpenPayslipDispute(input: {
  payslipStatus: PayslipStatus | string;
  isPeriodLocked?: boolean;
  disputeStatus?: PayslipDisputeStatus | null;
  disputes?: ReadonlyArray<Pick<PayslipDisputeRecord, "status">>;
}): boolean {
  if (input.isPeriodLocked) return false;
  if (
    input.payslipStatus === "PAID" ||
    input.payslipStatus === "DEBT" ||
    input.payslipStatus === "NOT_PAID"
  ) {
    return false;
  }
  if (isActiveDisputeStatus(input.disputeStatus)) return false;
  if (input.disputes?.some((d) => isActiveDisputeStatus(d.status))) {
    return false;
  }
  return true;
}

export function canReplyPayslipDispute(input: {
  disputeStatus: PayslipDisputeStatus;
  isPeriodLocked?: boolean;
}): boolean {
  if (input.isPeriodLocked) return false;
  return input.disputeStatus !== "CLOSED";
}

export function canRevertPayslipOnDisputeUpdate(input: {
  payslipStatus: PayslipStatus | string;
  isAllScope: boolean;
  isPeriodLocked?: boolean;
}): boolean {
  if (input.isPeriodLocked) return false;
  if (input.payslipStatus === "PENDING_CONFIRM") return true;
  if (input.payslipStatus === "CONFIRMED" && input.isAllScope) return true;
  return false;
}

export interface AutoConfirmCountdownInfo {
  dueAtIso: string;
  isOverdue: boolean;
  remainingDays: number;
  remainingHours: number;
  remainingMinutes: number;
  shortLabel: string;
}

export function getAutoConfirmCountdown(
  autoConfirmDueAt?: string | null,
  now: Date = new Date(),
): AutoConfirmCountdownInfo | null {
  if (!autoConfirmDueAt) return null;
  const due = new Date(autoConfirmDueAt);
  if (Number.isNaN(due.getTime())) return null;

  const diffMs = due.getTime() - now.getTime();
  if (diffMs <= 0) {
    return {
      dueAtIso: due.toISOString(),
      isOverdue: true,
      remainingDays: 0,
      remainingHours: 0,
      remainingMinutes: 0,
      shortLabel: "Đến hạn tự xác nhận",
    };
  }

  const totalMinutes = Math.ceil(diffMs / 60_000);
  const remainingDays = Math.floor(totalMinutes / (24 * 60));
  const remainingHours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const remainingMinutes = totalMinutes % 60;

  let shortLabel: string;
  if (remainingDays > 0) {
    shortLabel =
      remainingHours > 0
        ? `Còn ${remainingDays} ngày ${remainingHours}h`
        : `Còn ${remainingDays} ngày`;
  } else if (remainingHours > 0) {
    shortLabel =
      remainingMinutes > 0
        ? `Còn ${remainingHours}h ${remainingMinutes}p`
        : `Còn ${remainingHours}h`;
  } else {
    shortLabel = `Còn ${remainingMinutes}p`;
  }

  return {
    dueAtIso: due.toISOString(),
    isOverdue: false,
    remainingDays,
    remainingHours,
    remainingMinutes,
    shortLabel,
  };
}

export interface PayrollExtrasFormValues {
  maxSalaryAdvancePercent?: string;
  autoConfirmEnabled?: boolean;
  autoConfirmDays?: string;
  confirmRemindAfterDays?: string;
  confirmRemindIntervalHours?: string;
}

export function validatePayrollAdvanceLimit(
  rawValue: string,
):
  | { ok: true; value: number | null }
  | { ok: false; error: string } {
  const trimmed = rawValue.trim();
  if (trimmed === "") {
    return { ok: true, value: null };
  }
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    return {
      ok: false,
      error: "Hạn mức ứng lương phải từ 0 đến 100%.",
    };
  }
  return { ok: true, value: Math.round(parsed * 100) / 100 };
}

export function validatePayrollAutoConfirmSettings(input: {
  autoConfirmEnabled: boolean;
  autoConfirmDays: string;
  confirmRemindAfterDays: string;
  confirmRemindIntervalHours: string;
}):
  | {
      ok: true;
      payload: Pick<
        UpdatePayrollCalculationSettingsPayload,
        | "autoConfirmEnabled"
        | "autoConfirmDays"
        | "confirmRemindAfterDays"
        | "confirmRemindIntervalHours"
      >;
    }
  | { ok: false; error: string } {
  const daysRaw = input.autoConfirmDays.trim();
  const autoConfirmDays = Number(daysRaw);
  if (
    !daysRaw ||
    !Number.isInteger(autoConfirmDays) ||
    autoConfirmDays < 1 ||
    autoConfirmDays > 30
  ) {
    return {
      ok: false,
      error: "Số ngày tự động xác nhận phiếu phải là số nguyên từ 1 đến 30.",
    };
  }

  const remindAfterRaw = input.confirmRemindAfterDays.trim();
  const confirmRemindAfterDays = Number(remindAfterRaw);
  if (
    !remindAfterRaw ||
    !Number.isInteger(confirmRemindAfterDays) ||
    confirmRemindAfterDays < 0 ||
    confirmRemindAfterDays > 29
  ) {
    return {
      ok: false,
      error: "Số ngày bắt đầu nhắc xác nhận phải là số nguyên từ 0 đến 29.",
    };
  }

  const intervalRaw = input.confirmRemindIntervalHours.trim();
  const confirmRemindIntervalHours = Number(intervalRaw);
  if (
    !intervalRaw ||
    !Number.isInteger(confirmRemindIntervalHours) ||
    confirmRemindIntervalHours < 1 ||
    confirmRemindIntervalHours > 168
  ) {
    return {
      ok: false,
      error: "Khoảng cách giữa các lần nhắc phải là số nguyên từ 1 đến 168 giờ.",
    };
  }

  if (confirmRemindAfterDays >= autoConfirmDays) {
    return {
      ok: false,
      error:
        "Số ngày bắt đầu nhắc xác nhận phải nhỏ hơn số ngày tự động xác nhận.",
    };
  }

  return {
    ok: true,
    payload: {
      autoConfirmEnabled: input.autoConfirmEnabled,
      autoConfirmDays,
      confirmRemindAfterDays,
      confirmRemindIntervalHours,
    },
  };
}

export interface BulkPayCandidate {
  id: string;
  status: PayslipStatus | string;
  netPay: number;
}

export interface BulkPayTargetSummary {
  payableIds: string[];
  payableCount: number;
  totalPayableAmount: number;
  negativeConfirmedIds: string[];
  negativeConfirmedCount: number;
  ineligibleCount: number;
}

export function summarizeBulkPayTargets(
  candidates: ReadonlyArray<BulkPayCandidate>,
): BulkPayTargetSummary {
  const payableIds: string[] = [];
  const negativeConfirmedIds: string[] = [];
  let totalPayableAmount = 0;
  let ineligibleCount = 0;

  for (const slip of candidates) {
    if (slip.status !== "CONFIRMED") {
      ineligibleCount += 1;
      continue;
    }
    const net = Number(slip.netPay ?? 0);
    if (net > 0) {
      payableIds.push(slip.id);
      totalPayableAmount += net;
    } else {
      negativeConfirmedIds.push(slip.id);
    }
  }

  return {
    payableIds,
    payableCount: payableIds.length,
    totalPayableAmount,
    negativeConfirmedIds,
    negativeConfirmedCount: negativeConfirmedIds.length,
    ineligibleCount,
  };
}

export function formatPercentChange(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "—";
  }
  const rounded = Math.round(value * 10) / 10;
  if (rounded === 0) return "0%";
  const formatted = new Intl.NumberFormat("vi-VN", {
    maximumFractionDigits: 1,
  }).format(Math.abs(rounded));
  return rounded > 0 ? `+${formatted}%` : `-${formatted}%`;
}
