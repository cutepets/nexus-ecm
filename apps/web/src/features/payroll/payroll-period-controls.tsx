"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Lock,
  LockOpen,
  ShieldAlert,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  formatPayrollMonthLabel,
  formatPayslipDateTime,
  getPayslipErrorMessage,
  useLockPayrollPeriod,
  useUnlockPayrollPeriod,
  type ConfirmBatchSkippedItem,
  type PayrollPeriodRecord,
  type PreLockWarningGroup,
  type PreLockWarningSeverity,
  type PreLockWarningsResponse,
} from "./payslips-api";

function severityBadgeTone(
  severity: PreLockWarningSeverity,
): "red" | "amber" | "neutral" {
  if (severity === "HIGH") return "red";
  if (severity === "MEDIUM") return "amber";
  return "neutral";
}

function severityBorderClasses(severity: PreLockWarningSeverity): string {
  if (severity === "HIGH") {
    return "border-red-200 bg-red-50/70 text-red-950";
  }
  if (severity === "MEDIUM") {
    return "border-amber-200 bg-amber-50/70 text-amber-950";
  }
  return "border-border bg-canvas/60 text-ink";
}

export function PreLockWarningsList({
  warnings,
  onSelectPayslip,
  compact = false,
}: {
  warnings: PreLockWarningGroup[];
  onSelectPayslip?: (payslipId: string) => void;
  compact?: boolean;
}) {
  if (!warnings.length) {
    return (
      <p className="text-xs text-ink-muted">
        {PAYROLL_MESSAGES.periodControls.noWarnings}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {warnings.map((group) => (
        <div
          key={group.code}
          className={cn(
            "rounded-xl border px-3 py-2.5 text-xs",
            severityBorderClasses(group.severity),
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={severityBadgeTone(group.severity)}>
                {PAYROLL_MESSAGES.periodControls.severityLabel[group.severity]}
              </Badge>
              <span className="font-semibold">{group.title}</span>
            </div>
            <Badge tone={severityBadgeTone(group.severity)}>
              {group.count}
            </Badge>
          </div>
          <p className="mt-1 opacity-90">{group.message}</p>
          {group.items.length > 0 ? (
            <ul className="mt-2 space-y-1 border-t border-current/10 pt-1.5">
              {group.items.slice(0, compact ? 5 : 12).map((item, index) => (
                <li
                  key={`${group.code}-${item.employeeId ?? index}`}
                  className="flex flex-wrap items-center justify-between gap-1.5"
                >
                  <span className="min-w-0 flex-1">
                    {item.fullName ? (
                      <strong className="font-medium">
                        {item.fullName}
                        {item.employeeCode ? ` (${item.employeeCode})` : ""}
                      </strong>
                    ) : null}
                    {item.fullName && item.detail ? " — " : ""}
                    <span className="opacity-85">{item.detail}</span>
                  </span>
                  {item.payslipId && onSelectPayslip ? (
                    <button
                      type="button"
                      className="shrink-0 font-medium underline hover:opacity-80"
                      onClick={() => onSelectPayslip(item.payslipId!)}
                    >
                      {PAYROLL_MESSAGES.actions.view}
                    </button>
                  ) : null}
                </li>
              ))}
              {group.items.length > (compact ? 5 : 12) ? (
                <li className="text-[11px] opacity-75">
                  +{group.items.length - (compact ? 5 : 12)} mục khác
                </li>
              ) : null}
            </ul>
          ) : null}
        </div>
      ))}
    </div>
  );
}

export function PayrollPeriodStatusBadge({
  status,
}: {
  status: "OPEN" | "LOCKED";
}) {
  if (status === "LOCKED") {
    return (
      <Badge tone="red">
        <Lock className="size-3" aria-hidden="true" />
        {PAYROLL_MESSAGES.badges.periodLocked}
      </Badge>
    );
  }
  return (
    <Badge tone="mint">
      <LockOpen className="size-3" aria-hidden="true" />
      {PAYROLL_MESSAGES.badges.periodOpen}
    </Badge>
  );
}

export function PayrollPeriodLockedBanner({
  period,
}: {
  period: PayrollPeriodRecord;
}) {
  if (period.status !== "LOCKED") return null;
  const actor =
    period.lockedByName || PAYROLL_MESSAGES.history.systemActor;
  const lockedAtLabel = period.lockedAt
    ? formatPayslipDateTime(period.lockedAt)
    : "";

  return (
    <div
      role="status"
      className="flex items-start gap-2.5 rounded-card border border-red-200 bg-red-50/80 p-3.5 text-xs text-red-950"
    >
      <ShieldAlert
        className="mt-0.5 size-4 shrink-0 text-red-600"
        aria-hidden="true"
      />
      <div className="min-w-0 space-y-0.5">
        <p className="font-semibold">
          {PAYROLL_MESSAGES.periodControls.lockedBannerTitle(
            formatPayrollMonthLabel(period.payrollMonth),
          )}
        </p>
        <p className="text-red-900">
          {PAYROLL_MESSAGES.periodControls.lockedBannerMeta(
            actor,
            lockedAtLabel,
          )}
        </p>
        {period.lockNote ? (
          <p className="text-red-800">
            {PAYROLL_MESSAGES.periodControls.lockNotePrefix} {period.lockNote}
          </p>
        ) : null}
      </div>
    </div>
  );
}

export function PreLockWarningsBanner({
  warningsData,
  onSelectPayslip,
}: {
  warningsData: PreLockWarningsResponse | null | undefined;
  onSelectPayslip?: (payslipId: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  if (!warningsData?.hasWarnings || !warningsData.warnings.length) {
    return null;
  }

  const highCount = warningsData.warnings
    .filter((w) => w.severity === "HIGH")
    .reduce((sum, w) => sum + w.count, 0);
  const mediumCount = warningsData.warnings
    .filter((w) => w.severity === "MEDIUM")
    .reduce((sum, w) => sum + w.count, 0);

  return (
    <section className="rounded-card border border-amber-300 bg-amber-50/70 p-3.5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-amber-950">
          <AlertTriangle
            className="size-4 shrink-0 text-amber-600"
            aria-hidden="true"
          />
          <span className="font-semibold">
            {PAYROLL_MESSAGES.periodControls.warningsHeading(
              warningsData.totalWarningCount,
            )}
          </span>
          {highCount > 0 ? (
            <Badge tone="red">
              {PAYROLL_MESSAGES.periodControls.severityLabel.HIGH}: {highCount}
            </Badge>
          ) : null}
          {mediumCount > 0 ? (
            <Badge tone="amber">
              {PAYROLL_MESSAGES.periodControls.severityLabel.MEDIUM}:{" "}
              {mediumCount}
            </Badge>
          ) : null}
        </div>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="h-8 text-xs"
          onClick={() => setExpanded((prev) => !prev)}
        >
          {expanded ? (
            <>
              <ChevronUp className="size-3.5" />{" "}
              {PAYROLL_MESSAGES.actions.hideWarnings}
            </>
          ) : (
            <>
              <ChevronDown className="size-3.5" />{" "}
              {PAYROLL_MESSAGES.actions.viewWarnings}
            </>
          )}
        </Button>
      </div>

      {expanded ? (
        <div className="mt-3 border-t border-amber-200 pt-3">
          <PreLockWarningsList
            warnings={warningsData.warnings}
            onSelectPayslip={onSelectPayslip}
          />
        </div>
      ) : null}
    </section>
  );
}

export function LockPayrollPeriodDialog({
  open,
  onOpenChange,
  payrollMonth,
  warningsData,
  onSelectPayslip,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payrollMonth: string;
  warningsData?: PreLockWarningsResponse | null;
  onSelectPayslip?: (payslipId: string) => void;
}) {
  const lockMutation = useLockPayrollPeriod();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNote("");
      setError(null);
    }
  }, [open]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (lockMutation.isPending) return;
    setError(null);
    lockMutation.mutate(
      {
        payrollMonth,
        payload: note.trim() ? { note: note.trim() } : {},
      },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  const monthLabel = formatPayrollMonthLabel(payrollMonth);
  const hasWarnings = Boolean(
    warningsData?.hasWarnings && warningsData.warnings.length > 0,
  );

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && lockMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto p-5 sm:p-6">
        <DialogTitle>
          {PAYROLL_MESSAGES.periodControls.lockDialogTitle(monthLabel)}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.periodControls.lockDialogDescription}
        </DialogDescription>

        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          {hasWarnings && warningsData ? (
            <div className="space-y-2.5">
              <div className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" />
                <span>
                  {PAYROLL_MESSAGES.periodControls.lockDialogHasWarnings(
                    warningsData.totalWarningCount,
                  )}
                </span>
              </div>
              <PreLockWarningsList
                warnings={warningsData.warnings}
                onSelectPayslip={(id) => {
                  onOpenChange(false);
                  onSelectPayslip?.(id);
                }}
                compact
              />
            </div>
          ) : (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-900">
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600" />
              <span>{PAYROLL_MESSAGES.periodControls.lockDialogNoWarnings}</span>
            </div>
          )}

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.periodControls.lockNoteLabel}
            </span>
            <Input
              disabled={lockMutation.isPending}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={PAYROLL_MESSAGES.periodControls.lockNotePlaceholder}
            />
          </label>

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={lockMutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {PAYROLL_MESSAGES.actions.cancel}
            </Button>
            <Button type="submit" disabled={lockMutation.isPending}>
              {lockMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Lock className="size-4" />
              )}{" "}
              {PAYROLL_MESSAGES.actions.lockPeriod}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function UnlockPayrollPeriodDialog({
  open,
  onOpenChange,
  period,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  period: PayrollPeriodRecord | null;
}) {
  const unlockMutation = useUnlockPayrollPeriod();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
    }
  }, [open]);

  if (!period) return null;

  const monthLabel = formatPayrollMonthLabel(period.payrollMonth);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (unlockMutation.isPending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(PAYROLL_MESSAGES.periodControls.unlockReasonTooShort);
      return;
    }
    setError(null);
    unlockMutation.mutate(
      {
        payrollMonth: period.payrollMonth,
        payload: { reason: trimmed },
      },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && unlockMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>
          {PAYROLL_MESSAGES.periodControls.unlockDialogTitle(monthLabel)}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.periodControls.unlockDialogDescription}
        </DialogDescription>

        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          <div className="rounded-xl border border-border bg-canvas/50 p-3 text-xs text-ink-muted">
            <p className="font-medium text-ink">
              {PAYROLL_MESSAGES.periodControls.lockedBannerTitle(monthLabel)}
            </p>
            {period.lockedByName ? (
              <p className="mt-0.5">
                {period.lockedByName}
                {period.lockedAt
                  ? ` · ${formatPayslipDateTime(period.lockedAt)}`
                  : ""}
              </p>
            ) : null}
            {period.lockNote ? (
              <p className="mt-0.5">{period.lockNote}</p>
            ) : null}
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.periodControls.unlockReasonLabel}
            </span>
            <Textarea
              required
              rows={3}
              disabled={unlockMutation.isPending}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                if (error) setError(null);
              }}
              placeholder={
                PAYROLL_MESSAGES.periodControls.unlockReasonPlaceholder
              }
            />
          </label>

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 border-t border-border pt-4">
            <Button
              type="button"
              variant="secondary"
              disabled={unlockMutation.isPending}
              onClick={() => onOpenChange(false)}
            >
              {PAYROLL_MESSAGES.actions.cancel}
            </Button>
            <Button type="submit" disabled={unlockMutation.isPending}>
              {unlockMutation.isPending ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <LockOpen className="size-4" />
              )}{" "}
              {PAYROLL_MESSAGES.actions.unlockPeriod}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function ConfirmBatchPreLockDialog({
  open,
  onOpenChange,
  payrollMonth,
  targetCount,
  warningsData,
  pending,
  skippedItems,
  onConfirm,
  onSelectPayslip,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payrollMonth: string;
  targetCount: number;
  warningsData?: PreLockWarningsResponse | null;
  pending: boolean;
  skippedItems?: ConfirmBatchSkippedItem[];
  onConfirm: (note: string) => void;
  onSelectPayslip?: (payslipId: string) => void;
}) {
  const [note, setNote] = useState("");

  useEffect(() => {
    if (open) setNote("");
  }, [open]);

  const monthLabel = formatPayrollMonthLabel(payrollMonth);
  const showSkippedOnly = Boolean(skippedItems && skippedItems.length > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && pending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-lg overflow-y-auto p-5 sm:p-6">
        <DialogTitle>
          {showSkippedOnly
            ? PAYROLL_MESSAGES.confirmBatchDialog.skippedTitle
            : PAYROLL_MESSAGES.confirmBatchDialog.title}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.confirmBatchDialog.description}
        </DialogDescription>

        {showSkippedOnly && skippedItems ? (
          <div className="mt-4 space-y-3">
            <ul className="space-y-2">
              {skippedItems.map((item) => (
                <li
                  key={item.payslipId}
                  className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950"
                >
                  <p className="font-semibold">
                    {item.fullName} ({item.employeeNo})
                  </p>
                  <p className="mt-0.5 text-amber-900">{item.reason}</p>
                </li>
              ))}
            </ul>
            <div className="flex justify-end border-t border-border pt-3">
              <Button type="button" onClick={() => onOpenChange(false)}>
                {PAYROLL_MESSAGES.actions.close}
              </Button>
            </div>
          </div>
        ) : (
          <form
            className="mt-4 space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              onConfirm(note.trim());
            }}
          >
            <p className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.confirmBatchDialog.targetSummary(
                targetCount,
                monthLabel,
              )}
            </p>

            {warningsData?.warnings.length ? (
              <PreLockWarningsList
                warnings={warningsData.warnings}
                onSelectPayslip={(id) => {
                  onOpenChange(false);
                  onSelectPayslip?.(id);
                }}
                compact
              />
            ) : null}

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.confirmBatchDialog.noteLabel}
              </span>
              <Input
                disabled={pending}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={PAYROLL_MESSAGES.confirmBatchDialog.notePlaceholder}
              />
            </label>

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                disabled={pending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={pending}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.actions.proceedConfirm}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
