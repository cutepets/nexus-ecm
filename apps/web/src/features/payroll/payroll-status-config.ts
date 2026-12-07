import {
  PAYSLIP_STATUS_LABELS,
  type PayslipStatus,
} from "@nexus/shared";
import type { BadgeProps } from "@/components/ui/badge";

export type PayslipBadgeTone = NonNullable<BadgeProps["tone"]>;

export type ReopenTargetStatus = "DRAFT" | "PENDING_CONFIRM" | "CONFIRMED";

export interface PayslipStatusBadgeConfig {
  status: string;
  label: string;
  tone: PayslipBadgeTone;
  summaryTextClass: string;
  showInSummaryBar: boolean;
  showInFilter: boolean;
  order: number;
  canRecalculate: boolean;
  canConfirm: boolean;
  canEmployeeConfirm: boolean;
  canFeedback: boolean;
  canPay: boolean;
  canMarkDebt: boolean;
  canMarkNotPaid: boolean;
  canReopen: boolean;
  reopenRequiresAdmin?: boolean;
}

export type PayslipStatusConfigMap = Record<string, PayslipStatusBadgeConfig>;

export type PayslipStatusConfigOverrides = Partial<
  Record<string, Partial<PayslipStatusBadgeConfig>>
>;

/**
 * Configurable status registry for payslips aligned with Stage 2a state machine:
 * DRAFT -> PENDING_CONFIRM -> CONFIRMED -> PAID | DEBT | NOT_PAID
 */
export const DEFAULT_PAYSLIP_STATUS_CONFIG: Record<
  PayslipStatus,
  PayslipStatusBadgeConfig
> = {
  DRAFT: {
    status: "DRAFT",
    label: PAYSLIP_STATUS_LABELS.DRAFT,
    tone: "neutral",
    summaryTextClass: "text-ink",
    showInSummaryBar: true,
    showInFilter: true,
    order: 10,
    canRecalculate: true,
    canConfirm: true,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: false,
    canMarkDebt: false,
    canMarkNotPaid: true,
    canReopen: false,
  },
  PENDING_CONFIRM: {
    status: "PENDING_CONFIRM",
    label: PAYSLIP_STATUS_LABELS.PENDING_CONFIRM,
    tone: "amber",
    summaryTextClass: "text-amber-700",
    showInSummaryBar: true,
    showInFilter: true,
    order: 20,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: true,
    canFeedback: true,
    canPay: false,
    canMarkDebt: true,
    canMarkNotPaid: true,
    canReopen: true,
    reopenRequiresAdmin: false,
  },
  CONFIRMED: {
    status: "CONFIRMED",
    label: PAYSLIP_STATUS_LABELS.CONFIRMED,
    tone: "cyan",
    summaryTextClass: "text-cyan-700",
    showInSummaryBar: true,
    showInFilter: true,
    order: 30,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: true,
    canMarkDebt: true,
    canMarkNotPaid: true,
    canReopen: true,
    reopenRequiresAdmin: false,
  },
  PAID: {
    status: "PAID",
    label: PAYSLIP_STATUS_LABELS.PAID,
    tone: "mint",
    summaryTextClass: "text-emerald-700",
    showInSummaryBar: true,
    showInFilter: true,
    order: 40,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: false,
    canMarkDebt: false,
    canMarkNotPaid: false,
    canReopen: true,
    reopenRequiresAdmin: true,
  },
  DEBT: {
    status: "DEBT",
    label: PAYSLIP_STATUS_LABELS.DEBT,
    tone: "orange",
    summaryTextClass: "text-orange-700",
    showInSummaryBar: true,
    showInFilter: true,
    order: 50,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: false,
    canMarkDebt: false,
    canMarkNotPaid: false,
    canReopen: true,
    reopenRequiresAdmin: true,
  },
  NOT_PAID: {
    status: "NOT_PAID",
    label: PAYSLIP_STATUS_LABELS.NOT_PAID,
    tone: "red",
    summaryTextClass: "text-red-700",
    showInSummaryBar: true,
    showInFilter: true,
    order: 60,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: false,
    canMarkDebt: false,
    canMarkNotPaid: false,
    canReopen: true,
    reopenRequiresAdmin: true,
  },
};

function createFallbackStatusConfig(status: string): PayslipStatusBadgeConfig {
  return {
    status,
    label: status,
    tone: "neutral",
    summaryTextClass: "text-ink",
    showInSummaryBar: false,
    showInFilter: false,
    order: 999,
    canRecalculate: false,
    canConfirm: false,
    canEmployeeConfirm: false,
    canFeedback: false,
    canPay: false,
    canMarkDebt: false,
    canMarkNotPaid: false,
    canReopen: false,
  };
}

export function mergePayslipStatusConfigs(
  overrides?: PayslipStatusConfigOverrides,
): PayslipStatusConfigMap {
  const merged: PayslipStatusConfigMap = { ...DEFAULT_PAYSLIP_STATUS_CONFIG };
  if (!overrides) return merged;

  for (const [status, patch] of Object.entries(overrides)) {
    if (!patch) continue;
    const base = merged[status] ?? createFallbackStatusConfig(status);
    merged[status] = {
      ...base,
      ...patch,
      status,
    };
  }
  return merged;
}

export function getPayslipStatusConfig(
  status: string,
  overrides?: PayslipStatusConfigOverrides,
): PayslipStatusBadgeConfig {
  const map = overrides
    ? mergePayslipStatusConfigs(overrides)
    : DEFAULT_PAYSLIP_STATUS_CONFIG;
  return (
    (map as PayslipStatusConfigMap)[status] ??
    createFallbackStatusConfig(status)
  );
}

export function getPayslipStatusFilterOptions(
  overrides?: PayslipStatusConfigOverrides,
): PayslipStatusBadgeConfig[] {
  const map = mergePayslipStatusConfigs(overrides);
  return Object.values(map)
    .filter((entry) => entry.showInFilter)
    .sort((a, b) => a.order - b.order);
}

export function getPayslipSummaryStatuses(
  overrides?: PayslipStatusConfigOverrides,
): PayslipStatusBadgeConfig[] {
  const map = mergePayslipStatusConfigs(overrides);
  return Object.values(map)
    .filter((entry) => entry.showInSummaryBar)
    .sort((a, b) => a.order - b.order);
}

export function isPayslipReopenable(
  status: string,
  permissions: { canReopenPending: boolean; canReopenPaid: boolean },
  overrides?: PayslipStatusConfigOverrides,
): boolean {
  const cfg = getPayslipStatusConfig(status, overrides);
  if (!cfg.canReopen) return false;
  return cfg.reopenRequiresAdmin
    ? permissions.canReopenPaid
    : permissions.canReopenPending;
}

export function canPayPayslip(
  status: string,
  netPay: number,
  overrides?: PayslipStatusConfigOverrides,
): boolean {
  const cfg = getPayslipStatusConfig(status, overrides);
  return cfg.canPay && Number(netPay) > 0;
}

export function canMarkPayslipDebt(
  status: string,
  netPay: number,
  overrides?: PayslipStatusConfigOverrides,
): boolean {
  const cfg = getPayslipStatusConfig(status, overrides);
  if (!cfg.canMarkDebt) return false;
  if (status === "PENDING_CONFIRM") {
    return Number(netPay) <= 0;
  }
  return true;
}

export function getReopenTargetStatuses(status: string): ReopenTargetStatus[] {
  if (status === "PENDING_CONFIRM") {
    return ["DRAFT"];
  }
  if (status === "CONFIRMED") {
    return ["DRAFT", "PENDING_CONFIRM"];
  }
  if (status === "PAID" || status === "DEBT" || status === "NOT_PAID") {
    return ["CONFIRMED", "PENDING_CONFIRM", "DRAFT"];
  }
  return ["DRAFT"];
}
