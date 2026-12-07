"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Banknote, Loader2 } from "lucide-react";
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
import { useEmployees } from "@/features/employees/api";
import {
  formatVnd,
  getPayrollPermissionScope,
  usePayrollCalculationSettings,
} from "@/features/payroll/api";
import { MonthSelectPicker } from "@/features/reward-penalty/month-select-picker";
import { vnTodayIso } from "@/lib/vn-time";
import { useAuthStore } from "@/stores/auth-store";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  PAYMENT_METHODS,
  PAYMENT_METHOD_LABELS,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  vnCurrentPayrollMonth,
  type PaymentMethod,
} from "./payslips-api";
import {
  evaluateSalaryAdvanceLimit,
  useCancelSalaryAdvance,
  useCreateSalaryAdvance,
  useUpdateSalaryAdvance,
  type SalaryAdvanceRecord,
} from "./salary-advances-api";

export interface SalaryAdvanceEmployeeContext {
  employeeId: string;
  employeeNo: string;
  fullName: string;
  branchName?: string | null;
  /** Estimated salary for soft-limit preview (e.g., grossTotal or netPay + advanceDeduction). */
  estimatedSalary?: number | null;
  /** Existing active advance total in the selected month. */
  existingAdvanceTotal?: number | null;
}

export interface SalaryAdvanceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Locked employee context when opened from a payslip row, detail, or profile. */
  employeeContext?: SalaryAdvanceEmployeeContext | null;
  /** Initial payroll month (YYYY-MM). */
  defaultPayrollMonth?: string;
  /** Pass an existing record to edit instead of creating. */
  editingAdvance?: SalaryAdvanceRecord | null;
  onSuccess?: () => void;
}

export function SalaryAdvanceDialog({
  open,
  onOpenChange,
  employeeContext = null,
  defaultPayrollMonth,
  editingAdvance = null,
  onSuccess,
}: SalaryAdvanceDialogProps) {
  const user = useAuthStore((s) => s.user);
  const canReadSettings =
    getPayrollPermissionScope(user, "payroll:read") === "ALL";
  const settingsQuery = usePayrollCalculationSettings(open && canReadSettings);

  const isEditing = Boolean(editingAdvance);
  const needsEmployeePicker = !isEditing && !employeeContext;

  const employeesQuery = useEmployees(
    {
      pageSize: 200,
      sortBy: "fullName",
      sortOrder: "asc",
    },
    open && needsEmployeePicker,
  );

  const createMutation = useCreateSalaryAdvance();
  const updateMutation = useUpdateSalaryAdvance();
  const isPending = createMutation.isPending || updateMutation.isPending;

  const [employeeId, setEmployeeId] = useState("");
  const [payrollMonth, setPayrollMonth] = useState(() =>
    defaultPayrollMonth || vnCurrentPayrollMonth(),
  );
  const [amount, setAmount] = useState("");
  const [advanceDate, setAdvanceDate] = useState(() => vnTodayIso());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("CASH");
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setFormError(null);
    if (editingAdvance) {
      setEmployeeId(editingAdvance.employeeId);
      setPayrollMonth(editingAdvance.payrollMonth);
      setAmount(String(Math.round(editingAdvance.amount)));
      setAdvanceDate(editingAdvance.advanceDate || vnTodayIso());
      setPaymentMethod(editingAdvance.paymentMethod || "CASH");
      setReason(editingAdvance.reason || "");
      setNote(editingAdvance.note || "");
    } else {
      setEmployeeId(employeeContext?.employeeId ?? "");
      setPayrollMonth(defaultPayrollMonth || vnCurrentPayrollMonth());
      setAmount("");
      setAdvanceDate(vnTodayIso());
      setPaymentMethod("CASH");
      setReason("");
      setNote("");
    }
  }, [open, editingAdvance, employeeContext, defaultPayrollMonth]);

  const maxAdvancePercent =
    settingsQuery.data?.maxSalaryAdvancePercent !== undefined
      ? settingsQuery.data.maxSalaryAdvancePercent
      : 50;

  const numericAmount = Number(amount || 0);
  const baseExistingAdvance = useMemo(() => {
    const raw = employeeContext?.existingAdvanceTotal ?? 0;
    if (editingAdvance) {
      return Math.max(0, raw - editingAdvance.amount);
    }
    return Math.max(0, raw);
  }, [editingAdvance, employeeContext?.existingAdvanceTotal]);

  const limitPreview = useMemo(
    () =>
      evaluateSalaryAdvanceLimit({
        amount: numericAmount,
        existingActiveAdvance: baseExistingAdvance,
        estimatedSalary: employeeContext?.estimatedSalary ?? null,
        maxAdvancePercent,
      }),
    [
      numericAmount,
      baseExistingAdvance,
      employeeContext?.estimatedSalary,
      maxAdvancePercent,
    ],
  );

  const hasSoftWarning =
    numericAmount > 0 &&
    (limitPreview.exceedsPercentLimit ||
      limitPreview.exceedsEstimatedSalary ||
      limitPreview.noEstimatedSalary);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isPending) return;

    const targetEmployeeId =
      editingAdvance?.employeeId ?? employeeContext?.employeeId ?? employeeId;
    if (!isEditing && !targetEmployeeId) {
      setFormError(PAYROLL_MESSAGES.salaryAdvance.invalidEmployee);
      return;
    }

    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFormError(PAYROLL_MESSAGES.salaryAdvance.invalidAmount);
      return;
    }

    const trimmedReason = reason.trim();
    if (trimmedReason.length < 3) {
      setFormError(PAYROLL_MESSAGES.salaryAdvance.invalidReason);
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(advanceDate.trim())) {
      setFormError(PAYROLL_MESSAGES.salaryAdvance.invalidDate);
      return;
    }

    setFormError(null);

    if (editingAdvance) {
      updateMutation.mutate(
        {
          id: editingAdvance.id,
          payload: {
            amount: Math.round(numericAmount),
            reason: trimmedReason,
            advanceDate: advanceDate.trim(),
            paymentMethod,
            note: note.trim() || null,
          },
        },
        {
          onSuccess: () => {
            onOpenChange(false);
            onSuccess?.();
          },
          onError: (error) => {
            setFormError(getPayslipErrorMessage(error));
          },
        },
      );
      return;
    }

    createMutation.mutate(
      {
        employeeId: targetEmployeeId,
        payrollMonth: payrollMonth || vnCurrentPayrollMonth(),
        amount: Math.round(numericAmount),
        reason: trimmedReason,
        advanceDate: advanceDate.trim(),
        paymentMethod,
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      {
        onSuccess: () => {
          onOpenChange(false);
          onSuccess?.();
        },
        onError: (error) => {
          setFormError(getPayslipErrorMessage(error));
        },
      },
    );
  };

  const displayEmployeeName =
    editingAdvance?.fullName ?? employeeContext?.fullName ?? null;
  const displayEmployeeNo =
    editingAdvance?.employeeNo ?? employeeContext?.employeeNo ?? null;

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
          {isEditing
            ? PAYROLL_MESSAGES.salaryAdvance.editTitle
            : PAYROLL_MESSAGES.salaryAdvance.createTitle}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.salaryAdvance.description}
        </DialogDescription>

        <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
          {displayEmployeeName ? (
            <div className="rounded-xl border border-border bg-canvas/50 p-3 text-sm">
              <div className="font-semibold text-ink">
                {displayEmployeeName}
                {displayEmployeeNo ? ` · ${displayEmployeeNo}` : ""}
              </div>
              <div className="mt-1 text-xs text-ink-muted">
                {formatPayrollMonthLabel(payrollMonth)}
                {employeeContext?.branchName
                  ? ` · ${employeeContext.branchName}`
                  : ""}
              </div>
              {typeof employeeContext?.estimatedSalary === "number" ? (
                <p className="mt-1 text-xs tabular-nums text-ink-subtle">
                  {PAYROLL_MESSAGES.salaryAdvance.estimatedSalaryInfo(
                    formatVnd(employeeContext.estimatedSalary),
                    formatVnd(baseExistingAdvance),
                  )}
                  {maxAdvancePercent &&
                  maxAdvancePercent > 0 &&
                  limitPreview.limitAmount !== null
                    ? ` · ${PAYROLL_MESSAGES.salaryAdvance.limitInlineInfo(
                        maxAdvancePercent,
                        formatVnd(limitPreview.limitAmount),
                      )}`
                    : ""}
                </p>
              ) : null}
            </div>
          ) : (
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.salaryAdvance.employeeLabel}
              </span>
              <Select
                required
                disabled={isPending}
                value={employeeId}
                onChange={(event) => {
                  setEmployeeId(event.target.value);
                  if (formError) setFormError(null);
                }}
              >
                <option value="">
                  {PAYROLL_MESSAGES.salaryAdvance.employeePlaceholder}
                </option>
                {(employeesQuery.data?.items ?? []).map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName} ({emp.employeeNo})
                  </option>
                ))}
              </Select>
            </label>
          )}

          {!isEditing ? (
            <div className="space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.salaryAdvance.payrollMonthLabel}
              </span>
              <MonthSelectPicker
                value={payrollMonth}
                onChange={(nextMonth) => {
                  if (nextMonth) setPayrollMonth(nextMonth);
                }}
                aria-label={PAYROLL_MESSAGES.salaryAdvance.payrollMonthLabel}
                className="w-full"
              />
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.salaryAdvance.amountLabel}
              </span>
              <MoneyInput
                required
                disabled={isPending}
                value={amount}
                onValueChange={(next) => {
                  setAmount(next);
                  if (formError) setFormError(null);
                }}
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.salaryAdvance.advanceDateLabel}
              </span>
              <Input
                type="date"
                required
                disabled={isPending}
                value={advanceDate}
                onChange={(event) => {
                  setAdvanceDate(event.target.value);
                  if (formError) setFormError(null);
                }}
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.salaryAdvance.paymentMethodLabel}
            </span>
            <Select
              required
              disabled={isPending}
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

          {hasSoftWarning ? (
            <div
              role="status"
              className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
            >
              <AlertTriangle
                className="mt-0.5 size-4 shrink-0 text-amber-600"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="font-semibold">
                  {PAYROLL_MESSAGES.salaryAdvance.limitWarningTitle}
                </p>
                {limitPreview.noEstimatedSalary ? (
                  <p>
                    {PAYROLL_MESSAGES.salaryAdvance.noEstimatedSalaryWarning}
                  </p>
                ) : (
                  <>
                    {limitPreview.exceedsPercentLimit &&
                    maxAdvancePercent &&
                    limitPreview.limitAmount !== null ? (
                      <p>
                        {PAYROLL_MESSAGES.salaryAdvance.limitPercentWarning(
                          maxAdvancePercent,
                          formatVnd(limitPreview.limitAmount),
                          formatVnd(limitPreview.projectedTotal),
                        )}
                      </p>
                    ) : null}
                    {limitPreview.exceedsEstimatedSalary &&
                    typeof employeeContext?.estimatedSalary === "number" ? (
                      <p>
                        {PAYROLL_MESSAGES.salaryAdvance.exceedsSalaryWarning(
                          formatVnd(limitPreview.projectedTotal),
                          formatVnd(employeeContext.estimatedSalary),
                        )}
                      </p>
                    ) : null}
                  </>
                )}
              </div>
            </div>
          ) : null}

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.salaryAdvance.reasonLabel}
            </span>
            <Textarea
              required
              rows={2}
              disabled={isPending}
              value={reason}
              onChange={(event) => {
                setReason(event.target.value);
                if (formError) setFormError(null);
              }}
              placeholder={PAYROLL_MESSAGES.salaryAdvance.reasonPlaceholder}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-ink">
              {PAYROLL_MESSAGES.salaryAdvance.noteLabel}
            </span>
            <Input
              disabled={isPending}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={PAYROLL_MESSAGES.salaryAdvance.notePlaceholder}
            />
          </label>

          {formError ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {formError}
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
                <Banknote className="size-4" />
              )}{" "}
              {isEditing
                ? PAYROLL_MESSAGES.actions.save
                : PAYROLL_MESSAGES.actions.advance}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface CancelSalaryAdvanceDialogProps {
  advance: SalaryAdvanceRecord | null;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
}

export function CancelSalaryAdvanceDialog({
  advance,
  onOpenChange,
  onSuccess,
}: CancelSalaryAdvanceDialogProps) {
  const cancelMutation = useCancelSalaryAdvance();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (advance) {
      setReason("");
      setError(null);
    }
  }, [advance]);

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!advance || cancelMutation.isPending) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      setError(PAYROLL_MESSAGES.salaryAdvance.cancelReasonTooShort);
      return;
    }
    setError(null);
    cancelMutation.mutate(
      { id: advance.id, payload: { reason: trimmed } },
      {
        onSuccess: () => {
          onOpenChange(false);
          onSuccess?.();
        },
        onError: (err) => {
          setError(getPayslipErrorMessage(err));
        },
      },
    );
  };

  return (
    <Dialog
      open={Boolean(advance)}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && cancelMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
    >
      <DialogContent className="max-w-md p-5 sm:p-6">
        <DialogTitle>
          {PAYROLL_MESSAGES.salaryAdvance.cancelDialogTitle}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {PAYROLL_MESSAGES.salaryAdvance.cancelDialogDescription}
        </DialogDescription>

        {advance ? (
          <form className="mt-4 space-y-4" onSubmit={handleSubmit}>
            <div className="rounded-xl border border-border bg-canvas/50 p-3 text-sm">
              <div className="font-semibold text-ink">
                {advance.fullName} · {advance.employeeNo}
              </div>
              <div className="mt-1 flex items-center justify-between text-xs text-ink-muted">
                <span>{formatPayrollMonthLabel(advance.payrollMonth)}</span>
                <span className="font-bold tabular-nums text-rose-700">
                  {formatVnd(advance.amount)}
                </span>
              </div>
            </div>

            <label className="block space-y-1.5">
              <span className="text-sm font-medium text-ink">
                {PAYROLL_MESSAGES.salaryAdvance.cancelReasonLabel}
              </span>
              <Textarea
                required
                rows={3}
                disabled={cancelMutation.isPending}
                value={reason}
                onChange={(event) => {
                  setReason(event.target.value);
                  if (error) setError(null);
                }}
                placeholder={
                  PAYROLL_MESSAGES.salaryAdvance.cancelReasonPlaceholder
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
                disabled={cancelMutation.isPending}
                onClick={() => onOpenChange(false)}
              >
                {PAYROLL_MESSAGES.actions.cancel}
              </Button>
              <Button
                type="submit"
                variant="danger"
                disabled={cancelMutation.isPending}
              >
                {cancelMutation.isPending ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : null}
                {PAYROLL_MESSAGES.salaryAdvance.cancelSubmit}
              </Button>
            </div>
          </form>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
