"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  CreditCard,
  Loader2,
  MessageSquareWarning,
  ReceiptText,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatVnd } from "@/features/payroll/api";
import { cn } from "@/lib/utils";
import { COMPANY_TIMEZONE } from "@/lib/vn-time";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  getReopenTargetStatuses,
  type PayslipStatusConfigOverrides,
  type ReopenTargetStatus,
} from "./payroll-status-config";
import { PayslipStatusBadge } from "./payslip-print-preview";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  useConfirmMyPayslip,
  useEmployeeConfirmPayslip,
  useFeedbackMyPayslip,
  useFeedbackPayslip,
  useMarkDebtPayslip,
  useMarkNotPaidPayslip,
  usePayPayslip,
  useReopenPayslip,
  type PaymentMethod,
  type PayslipDetailResponse,
  type PayslipStatus,
} from "./payslips-api";

export interface PayslipActionTarget {
  id: string;
  idLabel: string;
  payrollMonth: string;
  fullName: string;
  status: PayslipStatus;
  netPay: number;
  confirmedOnBehalf?: boolean;
  isPartialPayment?: boolean;
}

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

function TargetSummaryHeader({
  target,
  statusConfigOverrides,
}: {
  target: PayslipActionTarget;
  statusConfigOverrides?: PayslipStatusConfigOverrides;
}) {
  return (
    <div className="rounded-xl border border-border bg-canvas/50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-ink">
          {target.fullName} · {target.idLabel}
        </div>
        <PayslipStatusBadge
          status={target.status}
          confirmedOnBehalf={target.confirmedOnBehalf}
          isPartialPayment={target.isPartialPayment}
          configOverrides={statusConfigOverrides}
        />
      </div>
      <div className="mt-1.5 flex items-center justify-between text-xs text-ink-muted">
        <span>{formatPayrollMonthLabel(target.payrollMonth)}</span>
        <span
          className={cn(
            "font-bold tabular-nums",
            target.netPay < 0 ? "text-red-600" : "text-ink",
          )}
        >
          {formatVnd(target.netPay)}
        </span>
      </div>
    </div>
  );
}

/* ============================================================================
 * 1. Employee Confirm (Self or Manager On-Behalf)
 * ========================================================================== */
export function EmployeeConfirmPayslipDialog({
  target,
  mode,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  mode: "self" | "onBehalf";
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const confirmMyMutation = useConfirmMyPayslip();
  const employeeConfirmMutation = useEmployeeConfirmPayslip();
  const isPending =
    confirmMyMutation.isPending || employeeConfirmMutation.isPending;

  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setReason("");
      setNote("");
      setError(null);
    }
  }, [target, mode]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || isPending) return;

    if (mode === "onBehalf") {
      const trimmedReason = reason.trim();
      if (trimmedReason.length < 3) {
        setError(PAYROLL_MESSAGES.employeeConfirmDialog.reasonTooShort);
        return;
      }
      setError(null);
      employeeConfirmMutation.mutate(
        {
          id: target.id,
          payload: {
            onBehalf: true,
            reason: trimmedReason,
          },
        },
        {
          onSuccess: (updated) => {
            onOpenChange(false);
            onSuccess?.(updated);
          },
          onError: (err) => {
            setError(getPayslipErrorMessage(err));
          },
        },
      );
      return;
    }

    setError(null);
    confirmMyMutation.mutate(
      {
        id: target.id,
        note: note.trim() || undefined,
      },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>
          {mode === "onBehalf"
            ? PAYROLL_MESSAGES.employeeConfirmDialog.onBehalfTitle
            : PAYROLL_MESSAGES.employeeConfirmDialog.selfTitle}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {mode === "onBehalf"
            ? PAYROLL_MESSAGES.employeeConfirmDialog.onBehalfDescription
            : PAYROLL_MESSAGES.employeeConfirmDialog.selfDescription}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader target={target} />

            {mode === "onBehalf" ? (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">
                  {PAYROLL_MESSAGES.employeeConfirmDialog.reasonLabel}
                </span>
                <Textarea
                  required
                  rows={3}
                  disabled={isPending}
                  value={reason}
                  onChange={(event) => {
                    setReason(event.target.value);
                    if (error) setError(null);
                  }}
                  placeholder={
                    PAYROLL_MESSAGES.employeeConfirmDialog.reasonPlaceholder
                  }
                />
              </label>
            ) : (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">
                  {PAYROLL_MESSAGES.employeeConfirmDialog.noteLabel}
                </span>
                <Input
                  disabled={isPending}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder={
                    PAYROLL_MESSAGES.employeeConfirmDialog.notePlaceholder
                  }
                />
              </label>
            )}

            {error ? (
              <p role="alert" className="text-xs font-medium text-red-600">
                {error}
              </p>
            ) : null}

            <div className="flex justify-end gap-2 border-t border-border pt-4">
              <Button
                type="button"
                variant="secondary"
                disabled={isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-4" />
                )}{" "}
                {mode === "onBehalf"
                  ? PAYROLL_MESSAGES.employeeConfirmDialog.onBehalfSubmit
                  : PAYROLL_MESSAGES.employeeConfirmDialog.selfSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 2. Feedback Dialog (PENDING_CONFIRM -> DRAFT)
 * ========================================================================== */
export function FeedbackPayslipDialog({
  target,
  isSelf = false,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  isSelf?: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const feedbackMyMutation = useFeedbackMyPayslip();
  const feedbackMutation = useFeedbackPayslip();
  const isPending =
    feedbackMyMutation.isPending || feedbackMutation.isPending;

  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setReason("");
      setError(null);
    }
  }, [target]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || isPending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(PAYROLL_MESSAGES.feedbackDialog.reasonTooShort);
      return;
    }
    setError(null);
    const mutation = isSelf ? feedbackMyMutation : feedbackMutation;
    mutation.mutate(
      { id: target.id, payload: { reason: trimmed } },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.feedbackDialog.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.feedbackDialog.description}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader target={target} />

            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
              {PAYROLL_MESSAGES.feedbackDialog.notice}
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.feedbackDialog.reasonLabel}
              </span>
              <Textarea
                required
                rows={3}
                disabled={isPending}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={PAYROLL_MESSAGES.feedbackDialog.reasonPlaceholder}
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
                disabled={isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <MessageSquareWarning className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.feedbackDialog.confirmSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 3. Pay / Partial Pay Dialog (CONFIRMED -> PAID | DEBT)
 * ========================================================================== */
export function PayPayslipDialog({
  target,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const payMutation = usePayPayslip();
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("BANK_TRANSFER");
  const [paidAmount, setPaidAmount] = useState("");
  const [paidAtLocal, setPaidAtLocal] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setPaymentMethod("BANK_TRANSFER");
      setPaidAmount(String(Math.max(0, Math.round(target.netPay))));
      setPaidAtLocal(vnNowDateTimeLocal());
      setNote(PAYROLL_MESSAGES.payDialog.defaultPositiveNote);
      setError(null);
    }
  }, [target]);

  const numericPaid = Number(paidAmount || 0);
  const netPay = target ? Math.round(target.netPay) : 0;
  const isPartial = numericPaid > 0 && numericPaid < netPay;
  const remaining = Math.max(0, netPay - numericPaid);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || payMutation.isPending) return;

    if (!Number.isFinite(numericPaid) || numericPaid <= 0 || numericPaid > netPay) {
      setError(PAYROLL_MESSAGES.payDialog.invalidAmount);
      return;
    }

    const paidAtIso = toVnIsoString(paidAtLocal);
    if (paidAtLocal.trim() && !paidAtIso) {
      setError(PAYROLL_MESSAGES.payDialog.invalidPaidAt);
      return;
    }

    setError(null);
    payMutation.mutate(
      {
        id: target.id,
        payload: {
          paymentMethod,
          paidAmount: Math.round(numericPaid),
          ...(paidAtIso ? { paidAt: paidAtIso } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        },
      },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && payMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.payDialog.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.payDialog.description}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader target={target} />

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.paymentMethodLabel}
              </span>
              <Select
                required
                disabled={payMutation.isPending}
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
                {PAYROLL_MESSAGES.payDialog.paidAmountLabel}
              </span>
              <MoneyInput
                required
                disabled={payMutation.isPending}
                value={paidAmount}
                onValueChange={(val) => {
                  setPaidAmount(val);
                  if (error) setError(null);
                }}
              />
            </label>

            {isPartial ? (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-orange-300 bg-orange-50 p-3 text-xs text-orange-950"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange-600" />
                <span>
                  {PAYROLL_MESSAGES.payDialog.partialPayNotice(
                    formatVnd(numericPaid),
                    formatVnd(remaining),
                  )}
                </span>
              </div>
            ) : null}

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.paidAtLabel}
              </span>
              <Input
                type="datetime-local"
                disabled={payMutation.isPending}
                value={paidAtLocal}
                onChange={(event) => setPaidAtLocal(event.target.value)}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.payDialog.noteLabel}
              </span>
              <Input
                disabled={payMutation.isPending}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={PAYROLL_MESSAGES.payDialog.notePlaceholder}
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
                disabled={payMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={payMutation.isPending}>
                {payMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CreditCard className="size-4" />
                )}{" "}
                {isPartial
                  ? PAYROLL_MESSAGES.payDialog.confirmPartialSubmit
                  : PAYROLL_MESSAGES.payDialog.confirmSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 4. Mark Debt Dialog (PENDING_CONFIRM/CONFIRMED -> DEBT)
 * ========================================================================== */
export function MarkDebtPayslipDialog({
  target,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const markDebtMutation = useMarkDebtPayslip();
  const [paidAmount, setPaidAmount] = useState("");
  const [paymentMethod, setPaymentMethod] =
    useState<PaymentMethod>("BANK_TRANSFER");
  const [paidAtLocal, setPaidAtLocal] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setPaidAmount("");
      setPaymentMethod("BANK_TRANSFER");
      setPaidAtLocal(vnNowDateTimeLocal());
      setNote("");
      setError(null);
    }
  }, [target]);

  const isPositiveNet = Boolean(target && target.netPay > 0);
  const numericPaid = Number(paidAmount || 0);
  const hasPartialPaid = isPositiveNet && numericPaid > 0;
  const remaining = target ? Math.max(0, Math.round(target.netPay) - numericPaid) : 0;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || markDebtMutation.isPending) return;

    if (isPositiveNet && numericPaid > 0 && numericPaid >= target.netPay) {
      setError(PAYROLL_MESSAGES.markDebtDialog.invalidPartialAmount);
      return;
    }

    const paidAtIso = hasPartialPaid ? toVnIsoString(paidAtLocal) : undefined;
    setError(null);

    markDebtMutation.mutate(
      {
        id: target.id,
        payload: {
          ...(note.trim() ? { note: note.trim(), reason: note.trim() } : {}),
          ...(hasPartialPaid
            ? {
                paidAmount: Math.round(numericPaid),
                paymentMethod,
                ...(paidAtIso ? { paidAt: paidAtIso } : {}),
              }
            : {}),
        },
      },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && markDebtMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-h-[92dvh] max-w-md overflow-y-auto p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.markDebtDialog.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.markDebtDialog.description}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader target={target} />

            {!isPositiveNet ? (
              <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-950">
                {PAYROLL_MESSAGES.markDebtDialog.negativeSummary(
                  formatVnd(target.netPay),
                )}
              </div>
            ) : (
              <>
                <label className="block space-y-1.5">
                  <span className="text-sm font-medium text-ink">
                    {PAYROLL_MESSAGES.markDebtDialog.paidAmountLabel}
                  </span>
                  <MoneyInput
                    disabled={markDebtMutation.isPending}
                    value={paidAmount}
                    onValueChange={(val) => {
                      setPaidAmount(val);
                      if (error) setError(null);
                    }}
                  />
                  <span className="block text-xs text-ink-subtle">
                    {PAYROLL_MESSAGES.markDebtDialog.positiveHint}
                  </span>
                </label>

                {hasPartialPaid ? (
                  <>
                    <label className="block space-y-1.5">
                      <span className="text-sm font-medium text-ink">
                        {PAYROLL_MESSAGES.markDebtDialog.paymentMethodLabel}
                      </span>
                      <Select
                        required
                        disabled={markDebtMutation.isPending}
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
                        {PAYROLL_MESSAGES.markDebtDialog.paidAtLabel}
                      </span>
                      <Input
                        type="datetime-local"
                        disabled={markDebtMutation.isPending}
                        value={paidAtLocal}
                        onChange={(event) => setPaidAtLocal(event.target.value)}
                      />
                    </label>
                  </>
                ) : null}

                <div className="rounded-xl border border-orange-200 bg-orange-50 p-3 text-xs text-orange-950">
                  {hasPartialPaid
                    ? PAYROLL_MESSAGES.markDebtDialog.partialPreview(
                        formatVnd(numericPaid),
                        formatVnd(remaining),
                      )
                    : PAYROLL_MESSAGES.markDebtDialog.unpaidPreview(
                        formatVnd(target.netPay),
                      )}
                </div>
              </>
            )}

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.markDebtDialog.reasonLabel}
              </span>
              <Textarea
                rows={2}
                disabled={markDebtMutation.isPending}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={PAYROLL_MESSAGES.markDebtDialog.reasonPlaceholder}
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
                disabled={markDebtMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={markDebtMutation.isPending}>
                {markDebtMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <ReceiptText className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.markDebtDialog.confirmSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 5. Mark Not Paid Dialog (DRAFT|PENDING_CONFIRM|CONFIRMED -> NOT_PAID)
 * ========================================================================== */
export function MarkNotPaidPayslipDialog({
  target,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const markNotPaidMutation = useMarkNotPaidPayslip();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (target) {
      setReason("");
      setError(null);
    }
  }, [target]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || markNotPaidMutation.isPending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(PAYROLL_MESSAGES.markNotPaidDialog.reasonTooShort);
      return;
    }
    setError(null);
    markNotPaidMutation.mutate(
      { id: target.id, payload: { reason: trimmed } },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && markNotPaidMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.markNotPaidDialog.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.markNotPaidDialog.description}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader target={target} />

            <div className="rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-900">
              {PAYROLL_MESSAGES.markNotPaidDialog.notice}
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.markNotPaidDialog.reasonLabel}
              </span>
              <Textarea
                required
                rows={3}
                disabled={markNotPaidMutation.isPending}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={
                  PAYROLL_MESSAGES.markNotPaidDialog.reasonPlaceholder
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
                disabled={markNotPaidMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={markNotPaidMutation.isPending}
              >
                {markNotPaidMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Ban className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.markNotPaidDialog.confirmSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

/* ============================================================================
 * 6. Reopen Payslip Dialog
 * ========================================================================== */
const REOPEN_TARGET_LABELS: Record<ReopenTargetStatus, string> = {
  CONFIRMED: PAYROLL_MESSAGES.reopenDialog.targetConfirmed,
  PENDING_CONFIRM: PAYROLL_MESSAGES.reopenDialog.targetPendingConfirm,
  DRAFT: PAYROLL_MESSAGES.reopenDialog.targetDraft,
};

export function ReopenPayslipDialog({
  target,
  statusConfigOverrides,
  onOpenChange,
  onSuccess,
}: {
  target: PayslipActionTarget | null;
  statusConfigOverrides?: PayslipStatusConfigOverrides;
  onOpenChange: (open: boolean) => void;
  onSuccess?: (updated: PayslipDetailResponse) => void;
}) {
  const reopenMutation = useReopenPayslip();
  const [reason, setReason] = useState("");
  const [targetStatus, setTargetStatus] =
    useState<ReopenTargetStatus>("DRAFT");
  const [error, setError] = useState<string | null>(null);

  const targetOptions = target ? getReopenTargetStatuses(target.status) : [];

  useEffect(() => {
    if (target) {
      const opts = getReopenTargetStatuses(target.status);
      setReason("");
      setTargetStatus(opts[0] ?? "DRAFT");
      setError(null);
    }
  }, [target]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!target || reopenMutation.isPending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(PAYROLL_MESSAGES.reopenDialog.reasonTooShort);
      return;
    }
    setError(null);
    reopenMutation.mutate(
      {
        id: target.id,
        payload: {
          reason: trimmed,
          targetStatus,
        },
      },
      {
        onSuccess: (updated) => {
          onOpenChange(false);
          onSuccess?.(updated);
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && reopenMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>{PAYROLL_MESSAGES.reopenDialog.title}</DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.reopenDialog.description}
        </DialogDescription>

        {target ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <TargetSummaryHeader
              target={target}
              statusConfigOverrides={statusConfigOverrides}
            />

            {targetOptions.length > 1 ? (
              <label className="block space-y-1.5">
                <span className="text-sm font-medium text-ink">
                  {PAYROLL_MESSAGES.reopenDialog.targetStatusLabel}
                </span>
                <Select
                  disabled={reopenMutation.isPending}
                  value={targetStatus}
                  onChange={(event) =>
                    setTargetStatus(event.target.value as ReopenTargetStatus)
                  }
                >
                  {targetOptions.map((st) => (
                    <option key={st} value={st}>
                      {REOPEN_TARGET_LABELS[st]}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.reopenDialog.reasonLabel}
              </span>
              <Textarea
                required
                rows={3}
                disabled={reopenMutation.isPending}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={PAYROLL_MESSAGES.reopenDialog.reasonPlaceholder}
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
                disabled={reopenMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button type="submit" disabled={reopenMutation.isPending}>
                {reopenMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Undo2 className="size-4" />
                )}{" "}
                {PAYROLL_MESSAGES.reopenDialog.confirmSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
