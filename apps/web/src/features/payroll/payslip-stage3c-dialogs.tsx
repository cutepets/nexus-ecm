"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { formatVnd } from "@/features/payroll/api";
import { COMPANY_TIMEZONE } from "@/lib/vn-time";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  summarizeBulkPayTargets,
  type BulkPayCandidate,
} from "./payslip-stage3c-utils";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  usePayBatchPayslips,
  useRemindConfirmPayslips,
  useRunAutoConfirmPayslips,
  type PayBatchPayslipsResponse,
  type PaymentMethod,
  type RemindConfirmPayslipsResponse,
} from "./payslips-api";

function vnNowDateTimeLocal(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: COMPANY_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

function toVnIsoString(localDateTime: string): string | undefined {
  const trimmed = localDateTime.trim();
  if (!trimmed) return undefined;
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed}:00+07:00`
    : `${trimmed}+07:00`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
}

/* ============================================================================
 * 1. Bulk Pay Dialog (POST /payroll/payslips/pay-batch)
 * ========================================================================== */
export interface PayBatchPayslipsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payrollMonth: string;
  branchId?: string;
  /** Either selected rows or current list items */
  candidates: ReadonlyArray<BulkPayCandidate>;
  /** True when user explicitly selected checkboxes on the board */
  isExplicitSelection: boolean;
  onCompleted?: () => void;
}

export function PayBatchPayslipsDialog({
  open,
  onOpenChange,
  payrollMonth,
  branchId,
  candidates,
  isExplicitSelection,
  onCompleted,
}: PayBatchPayslipsDialogProps) {
  const payBatchMutation = usePayBatchPayslips();

  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("BANK_TRANSFER");
  const [paidAtLocal, setPaidAtLocal] = useState("");
  const [note, setNote] = useState("");
  const [settleNegativeAsDebt, setSettleNegativeAsDebt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PayBatchPayslipsResponse | null>(null);

  const summary = useMemo(
    () => summarizeBulkPayTargets(candidates),
    [candidates],
  );

  useEffect(() => {
    if (open) {
      setPaymentMethod("BANK_TRANSFER");
      setPaidAtLocal(vnNowDateTimeLocal());
      setNote(
        `${PAYROLL_MESSAGES.payDialog.defaultPositiveNote} ${payrollMonth}`,
      );
      setSettleNegativeAsDebt(false);
      setError(null);
      setResult(null);
    }
  }, [open, payrollMonth]);

  const targetIds = useMemo(() => {
    if (!isExplicitSelection) return undefined;
    const ids = [...summary.payableIds];
    if (settleNegativeAsDebt) {
      ids.push(...summary.negativeConfirmedIds);
    }
    return ids;
  }, [
    isExplicitSelection,
    settleNegativeAsDebt,
    summary.negativeConfirmedIds,
    summary.payableIds,
  ]);

  const effectiveTargetCount =
    summary.payableCount +
    (settleNegativeAsDebt ? summary.negativeConfirmedCount : 0);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (payBatchMutation.isPending) return;

    if (effectiveTargetCount === 0) {
      setError(PAYROLL_MESSAGES.bulkPay.noTargetError);
      return;
    }

    const paidAtIso = toVnIsoString(paidAtLocal);
    if (paidAtLocal.trim() && !paidAtIso) {
      setError(PAYROLL_MESSAGES.payDialog.invalidPaidAt);
      return;
    }

    setError(null);
    payBatchMutation.mutate(
      {
        ...(targetIds && targetIds.length > 0
          ? { payslipIds: targetIds }
          : {
              payrollMonth: payrollMonth || undefined,
              branchId: branchId || undefined,
            }),
        paymentMethod,
        ...(paidAtIso ? { paidAt: paidAtIso } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
        settleNegativeAsDebt,
      },
      {
        onSuccess: (res) => {
          onCompleted?.();
          const summaryMsg = PAYROLL_MESSAGES.bulkPay.resultSummary(
            res.paidCount,
            formatVnd(res.totalPaidAmount),
            res.debtSettledCount,
            res.skippedCount,
          );
          if (res.skippedCount > 0) {
            toast.warning(summaryMsg);
            setResult(res);
          } else {
            toast.success(summaryMsg);
            onOpenChange(false);
          }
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
        if (!nextOpen && payBatchMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <DialogTitle>
          {result
            ? PAYROLL_MESSAGES.bulkPay.resultTitle
            : PAYROLL_MESSAGES.bulkPay.dialogTitle}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.bulkPay.dialogDescription}
        </DialogDescription>

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-xs text-emerald-950">
              <p className="font-semibold">
                {PAYROLL_MESSAGES.bulkPay.resultSummary(
                  result.paidCount,
                  formatVnd(result.totalPaidAmount),
                  result.debtSettledCount,
                  result.skippedCount,
                )}
              </p>
            </div>

            {result.skipped.length > 0 ? (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                <p className="font-semibold">
                  {PAYROLL_MESSAGES.confirmBatchDialog.skippedTitle} (
                  {result.skipped.length})
                </p>
                <ul className="max-h-48 space-y-1.5 overflow-y-auto">
                  {result.skipped.map((item) => (
                    <li
                      key={item.payslipId}
                      className="rounded-lg bg-card/80 px-2.5 py-1.5 text-ink"
                    >
                      <span className="font-medium">
                        {item.fullName} ({item.employeeNo}):
                      </span>{" "}
                      <span className="text-ink-muted">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="flex justify-end border-t border-border pt-4">
              <Button type="button" onClick={() => onOpenChange(false)}>
                {PAYROLL_MESSAGES.actions.close}
              </Button>
            </div>
          </div>
        ) : (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <div className="space-y-1.5 rounded-xl border border-border bg-canvas/50 p-3 text-xs">
              <p className="font-semibold text-ink">
                {PAYROLL_MESSAGES.bulkPay.targetSummary(
                  summary.payableCount,
                  formatVnd(summary.totalPayableAmount),
                )}
              </p>
              <p className="text-ink-muted">
                {formatPayrollMonthLabel(payrollMonth)}
              </p>
              {summary.negativeConfirmedCount > 0 ? (
                <p className="text-orange-700">
                  {PAYROLL_MESSAGES.bulkPay.negativeSummary(
                    summary.negativeConfirmedCount,
                  )}
                </p>
              ) : null}
              {isExplicitSelection && summary.ineligibleCount > 0 ? (
                <p className="text-amber-700">
                  {PAYROLL_MESSAGES.bulkPay.ineligibleNotice(
                    summary.ineligibleCount,
                  )}
                </p>
              ) : null}
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.paymentMethodLabel}
              </span>
              <Select
                required
                disabled={payBatchMutation.isPending}
                value={paymentMethod}
                onChange={(event) =>
                  setPaymentMethod(event.target.value as PaymentMethod)
                }
              >
                {PAYMENT_METHODS.map((method) => (
                  <option key={method} value={method}>
                    {PAYMENT_METHOD_LABELS[method]}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.paidAtLabel}
              </span>
              <Input
                type="datetime-local"
                disabled={payBatchMutation.isPending}
                value={paidAtLocal}
                onChange={(event) => setPaidAtLocal(event.target.value)}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.noteLabel}
              </span>
              <Input
                disabled={payBatchMutation.isPending}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={PAYROLL_MESSAGES.bulkPay.notePlaceholder}
              />
            </label>

            {summary.negativeConfirmedCount > 0 ? (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-orange-200 bg-orange-50/70 px-3 py-2.5 text-xs text-orange-950">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-ink"
                  disabled={payBatchMutation.isPending}
                  checked={settleNegativeAsDebt}
                  onChange={(event) =>
                    setSettleNegativeAsDebt(event.target.checked)
                  }
                />
                <span>{PAYROLL_MESSAGES.bulkPay.settleNegativeLabel}</span>
              </label>
            ) : null}

            {error ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                disabled={payBatchMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button
                type="submit"
                disabled={payBatchMutation.isPending || effectiveTargetCount === 0}
              >
                {payBatchMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CreditCard className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.bulkPay.confirmSubmit}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 2. Remind Confirm & Auto-Confirm Sweep Dialog (Nhóm F)
 * ========================================================================== */
export interface RemindConfirmPayslipsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payrollMonth: string;
  branchId?: string;
  pendingIds: string[];
  isExplicitSelection: boolean;
  canForceAndRunAuto: boolean;
  onCompleted?: () => void;
}

export function RemindConfirmPayslipsDialog({
  open,
  onOpenChange,
  payrollMonth,
  branchId,
  pendingIds,
  isExplicitSelection,
  canForceAndRunAuto,
  onCompleted,
}: RemindConfirmPayslipsDialogProps) {
  const remindMutation = useRemindConfirmPayslips();
  const autoConfirmMutation = useRunAutoConfirmPayslips();
  const isPending = remindMutation.isPending || autoConfirmMutation.isPending;

  const [force, setForce] = useState(false);
  const [result, setResult] = useState<RemindConfirmPayslipsResponse | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setForce(false);
      setResult(null);
      setError(null);
    }
  }, [open]);

  const handleSendReminders = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;
    setError(null);
    remindMutation.mutate(
      {
        ...(isExplicitSelection && pendingIds.length > 0
          ? { payslipIds: pendingIds }
          : {
              payrollMonth: payrollMonth || undefined,
              branchId: branchId || undefined,
            }),
        ...(canForceAndRunAuto && force ? { force: true } : {}),
      },
      {
        onSuccess: (res) => {
          onCompleted?.();
          const msg = PAYROLL_MESSAGES.automation.remindResultSummary(
            res.remindedCount,
            res.skippedCount,
          );
          if (res.skippedCount > 0) {
            toast.info(msg);
            setResult(res);
          } else {
            toast.success(msg);
            onOpenChange(false);
          }
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  const handleRunAutoConfirm = () => {
    if (!canForceAndRunAuto || isPending) return;
    setError(null);
    autoConfirmMutation.mutate(undefined, {
      onSuccess: (res) => {
        onCompleted?.();
        toast.success(
          PAYROLL_MESSAGES.automation.autoConfirmRunSuccess(
            res.confirmedCount,
            res.remindedCount,
          ),
        );
        if (res.skippedDisputedCount > 0 || res.skippedLockedCount > 0) {
          toast.info(
            PAYROLL_MESSAGES.automation.autoConfirmRunSkipped(
              res.skippedDisputedCount,
              res.skippedLockedCount,
            ),
          );
        }
        onOpenChange(false);
      },
      onError: (err) => {
        setError(getPayslipErrorMessage(err));
      },
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <DialogTitle>
          {PAYROLL_MESSAGES.automation.remindDialogTitle}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.automation.remindDialogDescription}
        </DialogDescription>

        {result ? (
          <div className="mt-4 space-y-4">
            <div className="rounded-xl border border-cyan-200 bg-cyan-50/70 p-3 text-xs text-cyan-950">
              <p className="font-semibold">
                {PAYROLL_MESSAGES.automation.remindResultSummary(
                  result.remindedCount,
                  result.skippedCount,
                )}
              </p>
            </div>
            {result.skipped.length > 0 ? (
              <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="size-3.5 text-amber-600" />
                  <span>
                    {PAYROLL_MESSAGES.automation.remindSkippedHeading(
                      result.skipped.length,
                    )}
                  </span>
                </div>
                <ul className="max-h-44 space-y-1 overflow-y-auto">
                  {result.skipped.map((item) => (
                    <li
                      key={item.payslipId}
                      className="rounded-lg bg-card/80 px-2.5 py-1.5 text-ink"
                    >
                      <span className="font-medium">
                        {item.fullName} ({item.employeeNo}):
                      </span>{" "}
                      <span className="text-ink-muted">{item.reason}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="flex justify-end border-t border-border pt-4">
              <Button type="button" onClick={() => onOpenChange(false)}>
                {PAYROLL_MESSAGES.actions.close}
              </Button>
            </div>
          </div>
        ) : (
          <form className="mt-4 space-y-4" onSubmit={handleSendReminders}>
            <div className="flex items-start gap-2 rounded-xl border border-border bg-canvas/50 p-3 text-xs text-ink">
              <Clock className="mt-0.5 size-4 shrink-0 text-amber-600" />
              <span>
                {PAYROLL_MESSAGES.automation.remindSummary(
                  pendingIds.length,
                  formatPayrollMonthLabel(payrollMonth),
                )}
              </span>
            </div>

            {canForceAndRunAuto ? (
              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-xs text-ink">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-ink"
                  disabled={isPending}
                  checked={force}
                  onChange={(event) => setForce(event.target.checked)}
                />
                <span>{PAYROLL_MESSAGES.automation.remindForceLabel}</span>
              </label>
            ) : null}

            {error ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
              {canForceAndRunAuto ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isPending}
                  onClick={handleRunAutoConfirm}
                >
                  {autoConfirmMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="size-3.5" />
                  )}{" "}
                  {PAYROLL_MESSAGES.actions.runAutoConfirm}
                </Button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={isPending}
                  onClick={() => onOpenChange(false)}
                >
                  {PAYROLL_MESSAGES.actions.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={isPending || pendingIds.length === 0}
                >
                  {remindMutation.isPending ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <BellRing className="size-4" />
                  )}{" "}
                  {PAYROLL_MESSAGES.actions.remindConfirm}
                </Button>
              </div>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
