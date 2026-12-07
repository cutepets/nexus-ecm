"use client";

import {
  Banknote,
  Calendar,
  Check,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { formatVnd } from "@/features/payroll/api";
import { formatVnDate } from "@/lib/vn-time";
import { cn } from "@/lib/utils";
import {
  createLineItemId,
  parseLineAmount,
  sumAdvanceLines,
  sumReasonAmountLines,
  type EditableAdvanceLine,
  type EditableReasonAmountLine,
} from "./payslip-line-items-draft";

export interface ReasonAmountLineListBlockProps {
  title: string;
  totalLabel: string;
  tone: "bonus" | "deduction";
  items: EditableReasonAmountLine[];
  approvedBaseAmount?: number;
  editable: boolean;
  isEditing: boolean;
  disabled?: boolean;
  dirty?: boolean;
  saving?: boolean;
  previewNetPay?: number;
  error?: string | null;
  rowErrors?: Record<string, string>;
  reasonPlaceholder?: string;
  emptyText?: string;
  draftNotice?: string;
  onStartEdit?: () => void;
  onChange: (next: EditableReasonAmountLine[]) => void;
  onSave?: () => void;
  onCancel?: () => void;
}

export function ReasonAmountLineListBlock({
  title,
  totalLabel,
  tone,
  items,
  approvedBaseAmount = 0,
  editable,
  isEditing,
  disabled = false,
  dirty = false,
  saving = false,
  previewNetPay,
  error = null,
  rowErrors = {},
  reasonPlaceholder = "Nhập lý do...",
  emptyText = "Chưa có dòng nào.",
  draftNotice,
  onStartEdit,
  onChange,
  onSave,
  onCancel,
}: ReasonAmountLineListBlockProps) {
  const showEditor = editable && isEditing;
  const approvedAmount = Math.max(0, Math.round(approvedBaseAmount));
  const manualTotalAmount = sumReasonAmountLines(items);
  const totalAmount = approvedAmount + manualTotalAmount;
  const approvedBreakdownNote =
    approvedAmount > 0
      ? manualTotalAmount > 0
        ? `Gồm ${tone === "bonus" ? "+" : ""}${formatVnd(approvedAmount)} từ phiếu thưởng/phạt đã duyệt + ${formatVnd(manualTotalAmount)} dòng nhập thêm`
        : `Gồm ${tone === "bonus" ? "+" : ""}${formatVnd(approvedAmount)} từ phiếu thưởng/phạt đã duyệt`
      : null;
  const amountColorClass =
    totalAmount > 0
      ? tone === "bonus"
        ? "font-semibold text-emerald-700"
        : "font-medium text-rose-700"
      : "font-medium text-ink";

  const handleAddRow = () => {
    if (!showEditor || disabled) return;
    onChange([
      ...items,
      {
        id: createLineItemId(tone === "bonus" ? "ob" : "od"),
        reason: "",
        amount: "",
      },
    ]);
  };

  const handleUpdateRow = (
    id: string,
    patch: Partial<Pick<EditableReasonAmountLine, "reason" | "amount">>,
  ) => {
    if (!showEditor || disabled) return;
    onChange(
      items.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const handleRemoveRow = (id: string) => {
    if (!showEditor || disabled) return;
    onChange(items.filter((row) => row.id !== id));
  };

  return (
    <div className="border-b border-border/70 py-2.5 last:border-b-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-ink-muted">{title}</span>
            {items.length > 0 ? (
              <Badge tone="neutral" className="text-[11px] font-medium">
                {items.length} dòng
              </Badge>
            ) : null}
            {showEditor && dirty ? (
              <Badge tone="purple" className="text-[11px]">
                Chưa lưu
              </Badge>
            ) : null}
          </div>
          {approvedBreakdownNote ? (
            <p className="mt-0.5 text-xs text-ink-subtle">
              {approvedBreakdownNote}
            </p>
          ) : !showEditor && items.length === 0 ? (
            <p className="mt-0.5 text-xs text-ink-subtle">{emptyText}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={cn("text-right text-sm tabular-nums", amountColorClass)}
          >
            {formatVnd(totalAmount)}
          </span>
          {editable && !showEditor ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 text-ink-muted hover:text-ink"
              disabled={disabled}
              aria-label={`Sửa ${title}`}
              title={`Chỉnh sửa ${title}`}
              onClick={onStartEdit}
            >
              <Pencil className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>

      {showEditor ? (
        <div className="mt-2.5 space-y-2.5 rounded-xl border border-purple-200 bg-accent-purple/5 p-3">
          {items.length > 0 ? (
            <div className="space-y-2">
              {items.map((row, index) => {
                const rowError = rowErrors[row.id];
                return (
                  <div key={row.id} className="space-y-1">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <Input
                        value={row.reason}
                        disabled={disabled}
                        maxLength={500}
                        placeholder={reasonPlaceholder}
                        aria-label={`Lý do ${title} dòng ${index + 1}`}
                        onChange={(event) =>
                          handleUpdateRow(row.id, {
                            reason: event.target.value,
                          })
                        }
                        className={cn(
                          "h-9 flex-1 bg-card text-sm",
                          rowError && "border-red-300 focus-visible:ring-red-400",
                        )}
                      />
                      <div className="flex items-center gap-1.5 sm:w-auto">
                        <MoneyInput
                          value={row.amount}
                          disabled={disabled}
                          placeholder="Số tiền (VNĐ)"
                          aria-label={`Số tiền ${title} dòng ${index + 1}`}
                          onValueChange={(value) =>
                            handleUpdateRow(row.id, { amount: value })
                          }
                          className={cn(
                            "h-9 flex-1 bg-card text-right text-sm tabular-nums sm:w-36 sm:flex-none",
                            rowError &&
                              "border-red-300 focus-visible:ring-red-400",
                          )}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          aria-label={`Xóa ${title} dòng ${index + 1}`}
                          onClick={() => handleRemoveRow(row.id)}
                          className="h-9 shrink-0 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>Xóa</span>
                        </Button>
                      </div>
                    </div>
                    {rowError ? (
                      <p className="text-xs font-medium text-red-600">
                        {rowError}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-subtle">{emptyText}</p>
          )}

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/90 px-2.5 py-1.5 text-xs">
            <span className="text-ink-muted">
              {totalLabel}:{" "}
              <strong className={cn("tabular-nums", amountColorClass)}>
                {formatVnd(totalAmount)}
              </strong>
            </span>
            {typeof previewNetPay === "number" ? (
              <span className="text-ink-muted">
                Thực nhận (xem trước):{" "}
                <strong
                  className={cn(
                    "tabular-nums",
                    previewNetPay < 0 ? "text-red-700" : "text-emerald-700",
                  )}
                >
                  {formatVnd(previewNetPay)}
                </strong>
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={handleAddRow}
              className="h-8 text-xs"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Thêm dòng
            </Button>

            <div className="flex items-center gap-2">
              {onCancel ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={onCancel}
                  className="h-8 text-xs"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  Hủy
                </Button>
              ) : null}
              {onSave ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled}
                  onClick={onSave}
                  className="h-8 text-xs"
                >
                  {saving ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Check className="size-3.5" aria-hidden="true" />
                  )}
                  Lưu
                </Button>
              ) : null}
            </div>
          </div>

          {draftNotice ? (
            <p className="text-[11px] text-ink-subtle">{draftNotice}</p>
          ) : null}
        </div>
      ) : items.length > 0 ? (
        <ul className="mt-2 space-y-1.5 rounded-xl border border-border/70 bg-canvas/40 px-3 py-2">
          {items.map((row) => {
            const amount = parseLineAmount(row.amount);
            return (
              <li
                key={row.id}
                className="flex items-start justify-between gap-3 border-b border-border/50 pb-1.5 text-xs last:border-b-0 last:pb-0"
              >
                <span className="min-w-0 flex-1 text-ink">
                  {row.reason.trim() || title}
                </span>
                <span
                  className={cn(
                    "shrink-0 font-medium tabular-nums",
                    tone === "bonus" ? "text-emerald-700" : "text-rose-700",
                  )}
                >
                  {tone === "bonus" ? "+" : "-"}
                  {formatVnd(amount)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export interface AdvanceLineListBlockProps {
  title?: string;
  totalLabel?: string;
  items: EditableAdvanceLine[];
  editable: boolean;
  isEditing: boolean;
  disabled?: boolean;
  dirty?: boolean;
  saving?: boolean;
  previewNetPay?: number;
  error?: string | null;
  rowErrors?: Record<string, string>;
  emptyText?: string;
  draftNotice?: string;
  onStartEdit?: () => void;
  onCreateSalaryAdvance?: () => void;
  onChange: (next: EditableAdvanceLine[]) => void;
  onSave?: () => void;
  onCancel?: () => void;
}

export function AdvanceLineListBlock({
  title = "Trừ tạm ứng",
  totalLabel = "Tổng tạm ứng",
  items,
  editable,
  isEditing,
  disabled = false,
  dirty = false,
  saving = false,
  previewNetPay,
  error = null,
  rowErrors = {},
  emptyText = "Chưa có lần tạm ứng nào.",
  draftNotice,
  onStartEdit,
  onCreateSalaryAdvance,
  onChange,
  onSave,
  onCancel,
}: AdvanceLineListBlockProps) {
  const hasLinkedAdvances = items.some((row) => Boolean(row.salaryAdvanceId));
  const canInlineEdit = editable && !hasLinkedAdvances;
  const showEditor = canInlineEdit && isEditing;
  const totalAmount = sumAdvanceLines(items);
  const amountColorClass =
    totalAmount > 0
      ? "font-medium text-rose-700"
      : "font-medium text-ink";

  const handleAddRow = () => {
    if (!showEditor || disabled) return;
    onChange([
      ...items,
      {
        id: createLineItemId("adv"),
        advanceDate: "",
        amount: "",
        reason: "",
      },
    ]);
  };

  const handleUpdateRow = (
    id: string,
    patch: Partial<
      Pick<EditableAdvanceLine, "advanceDate" | "amount" | "reason">
    >,
  ) => {
    if (!showEditor || disabled) return;
    onChange(
      items.map((row) => (row.id === id ? { ...row, ...patch } : row)),
    );
  };

  const handleRemoveRow = (id: string) => {
    if (!showEditor || disabled) return;
    onChange(items.filter((row) => row.id !== id));
  };

  return (
    <div className="border-b border-border/70 py-2.5 last:border-b-0">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-ink-muted">{title}</span>
            {items.length > 0 ? (
              <Badge tone="neutral" className="text-[11px] font-medium">
                {items.length} lần
              </Badge>
            ) : null}
            {showEditor && dirty ? (
              <Badge tone="purple" className="text-[11px]">
                Chưa lưu
              </Badge>
            ) : null}
          </div>
          {!showEditor && items.length === 0 ? (
            <p className="mt-0.5 text-xs text-ink-subtle">{emptyText}</p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <span
            className={cn("text-right text-sm tabular-nums", amountColorClass)}
          >
            {formatVnd(totalAmount)}
          </span>
          {editable && onCreateSalaryAdvance && !showEditor ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="h-7 px-2 text-xs"
              disabled={disabled}
              onClick={onCreateSalaryAdvance}
            >
              <Banknote className="size-3.5" aria-hidden="true" />
              Ứng lương
            </Button>
          ) : null}
          {canInlineEdit && !showEditor ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-7 text-ink-muted hover:text-ink"
              disabled={disabled}
              aria-label={`Sửa ${title}`}
              title={`Chỉnh sửa ${title}`}
              onClick={onStartEdit}
            >
              <Pencil className="size-3.5" />
            </Button>
          ) : null}
        </div>
      </div>

      {showEditor ? (
        <div className="mt-2.5 space-y-2.5 rounded-xl border border-purple-200 bg-accent-purple/5 p-3">
          {items.length > 0 ? (
            <div className="space-y-2">
              {items.map((row, index) => {
                const rowError = rowErrors[row.id];
                const formattedVnDate = row.advanceDate
                  ? formatVnDate(row.advanceDate)
                  : "";
                return (
                  <div key={row.id} className="space-y-1">
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <div className="flex flex-wrap items-center gap-2 sm:flex-1 sm:flex-nowrap">
                        <Input
                          type="date"
                          value={row.advanceDate}
                          disabled={disabled}
                          aria-label={`Ngày ứng lần ${index + 1}`}
                          onChange={(event) =>
                            handleUpdateRow(row.id, {
                              advanceDate: event.target.value,
                            })
                          }
                          className={cn(
                            "h-9 w-40 shrink-0 bg-card text-sm tabular-nums",
                            rowError &&
                              "border-red-300 focus-visible:ring-red-400",
                          )}
                        />
                        <Input
                          value={row.reason ?? ""}
                          disabled={disabled}
                          maxLength={500}
                          placeholder="Ghi chú (tùy chọn)"
                          aria-label={`Ghi chú tạm ứng lần ${index + 1}`}
                          onChange={(event) =>
                            handleUpdateRow(row.id, {
                              reason: event.target.value,
                            })
                          }
                          className="h-9 min-w-[140px] flex-1 bg-card text-sm"
                        />
                        <span className="hidden shrink-0 items-center gap-1 text-xs tabular-nums text-ink-muted lg:inline-flex">
                          <Calendar
                            className="size-3.5 text-ink-subtle"
                            aria-hidden="true"
                          />
                          {formattedVnDate || "Chọn ngày"}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 sm:w-auto">
                        <MoneyInput
                          value={row.amount}
                          disabled={disabled}
                          placeholder="Số tiền (VNĐ)"
                          aria-label={`Số tiền tạm ứng lần ${index + 1}`}
                          onValueChange={(value) =>
                            handleUpdateRow(row.id, { amount: value })
                          }
                          className={cn(
                            "h-9 flex-1 bg-card text-right text-sm tabular-nums sm:w-36 sm:flex-none",
                            rowError &&
                              "border-red-300 focus-visible:ring-red-400",
                          )}
                        />
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={disabled}
                          aria-label={`Xóa tạm ứng lần ${index + 1}`}
                          onClick={() => handleRemoveRow(row.id)}
                          className="h-9 shrink-0 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                        >
                          <Trash2 className="size-3.5" aria-hidden="true" />
                          <span>Xóa</span>
                        </Button>
                      </div>
                    </div>
                    {rowError ? (
                      <p className="text-xs font-medium text-red-600">
                        {rowError}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-xs text-ink-subtle">{emptyText}</p>
          )}

          {error ? (
            <p role="alert" className="text-xs font-medium text-red-600">
              {error}
            </p>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/90 px-2.5 py-1.5 text-xs">
            <span className="text-ink-muted">
              {totalLabel}:{" "}
              <strong className={cn("tabular-nums", amountColorClass)}>
                {formatVnd(totalAmount)}
              </strong>
            </span>
            {typeof previewNetPay === "number" ? (
              <span className="text-ink-muted">
                Thực nhận (xem trước):{" "}
                <strong
                  className={cn(
                    "tabular-nums",
                    previewNetPay < 0 ? "text-red-700" : "text-emerald-700",
                  )}
                >
                  {formatVnd(previewNetPay)}
                </strong>
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={disabled}
              onClick={handleAddRow}
              className="h-8 text-xs"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Thêm lần
            </Button>

            <div className="flex items-center gap-2">
              {onCancel ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={onCancel}
                  className="h-8 text-xs"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  Hủy
                </Button>
              ) : null}
              {onSave ? (
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled}
                  onClick={onSave}
                  className="h-8 text-xs"
                >
                  {saving ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Check className="size-3.5" aria-hidden="true" />
                  )}
                  Lưu
                </Button>
              ) : null}
            </div>
          </div>

          {draftNotice ? (
            <p className="text-[11px] text-ink-subtle">{draftNotice}</p>
          ) : null}
        </div>
      ) : items.length > 0 ? (
        <ul className="mt-2 space-y-1.5 rounded-xl border border-border/70 bg-canvas/40 px-3 py-2">
          {items.map((row) => {
            const amount = parseLineAmount(row.amount);
            const dateLabel = row.advanceDate
              ? `Ngày ứng: ${formatVnDate(row.advanceDate)}`
              : "Chưa rõ ngày ứng";
            const reasonText = row.reason?.trim() ?? "";
            return (
              <li
                key={row.id}
                className="flex items-start justify-between gap-3 border-b border-border/50 pb-1.5 text-xs last:border-b-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1.5 tabular-nums text-ink">
                      <Calendar
                        className="size-3.5 shrink-0 text-ink-subtle"
                        aria-hidden="true"
                      />
                      {dateLabel}
                    </span>
                    {row.salaryAdvanceId ? (
                      <Badge tone="cyan" className="text-[10px]">
                        Phiếu ứng lương
                      </Badge>
                    ) : null}
                  </div>
                  {reasonText ? (
                    <p className="mt-0.5 pl-5 text-ink-muted">{reasonText}</p>
                  ) : null}
                </div>
                <span className="shrink-0 font-medium tabular-nums text-rose-700">
                  -{formatVnd(amount)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}
