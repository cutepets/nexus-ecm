"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  History,
  Pencil,
  Printer,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { MoneyInput } from "@/components/ui/money-input";
import { Textarea } from "@/components/ui/textarea";
import { PAYSLIP_EDITABLE_FIELD_LABELS } from "@nexus/shared";
import {
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
} from "@/features/payroll/api";
import {
  areAdvanceListsEqual,
  areReasonAmountListsEqual,
  computePayslipLineItemsPreview,
  formatAdvanceLinesAuditSummary,
  formatReasonLinesAuditSummary,
  resolvePayslipLineItems,
  sumAdvanceLines,
  sumReasonAmountLines,
  toEditableAdvanceLines,
  toEditableReasonAmountLines,
  validateAdvanceLines,
  validateReasonAmountLines,
  type EditableAdvanceLine,
  type EditableReasonAmountLine,
  type PayslipLineItemsBundle,
} from "@/features/payroll/payslip-line-items-draft";
import {
  AdvanceLineListBlock,
  ReasonAmountLineListBlock,
} from "@/features/payroll/payslip-multiline-editor";
import { formatVnDate, formatVnDateTime } from "@/lib/vn-time";
import { cn } from "@/lib/utils";
import { formatMonthLabel, recalculatePayslip } from "./mock/calculations";
import type { ManualEditableField, MockPayslip } from "./mock/types";
import {
  PayrollPrintPreviewDialog,
  type PayrollPrintJob,
} from "./payroll-print-preview";
import { PayslipStatusBadge, SketchBadge } from "./sketch-badge";

interface PayslipDetailDialogProps {
  payslip: MockPayslip | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readOnly?: boolean;
  periodStatus?: "OPEN" | "LOCKED" | string;
  isPeriodLocked?: boolean;
  canConfirm?: boolean;
  canPay?: boolean;
  canReopenPaid?: boolean;
  canPrint?: boolean;
  actorName?: string;
  onUpdatePayslip?: (updated: MockPayslip) => void;
  onConfirm?: (payslip: MockPayslip) => void;
  onRequestPay?: (payslip: MockPayslip) => void;
  onRecalculate?: (payslip: MockPayslip) => void;
  onPrint?: (payslip: MockPayslip) => void;
}

const MIN_SIGNED_PREVIOUS_BALANCE = -2_000_000_000;
const MAX_SIGNED_PREVIOUS_BALANCE = 2_000_000_000;

const EDITABLE_FIELD_LABELS: Record<ManualEditableField, string> = {
  attendanceBonus: "Chuyên cần",
  pointBonus: "Thưởng điểm",
  salesRevenue: "Doanh số",
  spaRevenue: "Doanh số SPA",
  hotelBonus: "Thưởng Hotel",
  otherBonus: "Thưởng khác",
  otherDeduction: "Phạt khác",
  advanceDeduction: "Trừ tạm ứng",
  previousDebt: PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt,
  note: "Ghi chú",
};

type LineSectionKey = "otherBonus" | "otherDeduction" | "advanceDeduction";

const LINE_SECTION_LABELS: Record<LineSectionKey, string> = {
  otherBonus: "Thưởng khác",
  otherDeduction: "Phạt khác",
  advanceDeduction: "Trừ tạm ứng",
};

const EMPTY_LINE_BUNDLE: PayslipLineItemsBundle = {
  otherBonusItems: [],
  otherDeductionItems: [],
  advanceItems: [],
};

export function PayslipDetailDialog({
  payslip,
  open,
  onOpenChange,
  readOnly = false,
  periodStatus,
  isPeriodLocked = false,
  canConfirm = false,
  canPay = false,
  canReopenPaid = false,
  canPrint = true,
  actorName = "Quản trị viên",
  onUpdatePayslip,
  onConfirm,
  onRequestPay,
  onRecalculate,
  onPrint,
}: PayslipDetailDialogProps) {
  const [editingField, setEditingField] = useState<ManualEditableField | null>(
    null,
  );
  const [editingLineSection, setEditingLineSection] =
    useState<LineSectionKey | null>(null);
  const [unsavedClosePromptOpen, setUnsavedClosePromptOpen] = useState(false);
  const [draftValue, setDraftValue] = useState("");
  const [draftReason, setDraftReason] = useState("");
  const [reopenOpen, setReopenOpen] = useState(false);
  const [reopenReason, setReopenReason] = useState("");
  const [localPrintJob, setLocalPrintJob] = useState<PayrollPrintJob | null>(
    null,
  );

  const [draftOtherBonusLines, setDraftOtherBonusLines] = useState<
    EditableReasonAmountLine[]
  >([]);
  const [draftOtherDeductionLines, setDraftOtherDeductionLines] = useState<
    EditableReasonAmountLine[]
  >([]);
  const [draftAdvanceLines, setDraftAdvanceLines] = useState<
    EditableAdvanceLine[]
  >([]);
  const [bonusLineError, setBonusLineError] = useState<string | null>(null);
  const [bonusRowErrors, setBonusRowErrors] = useState<Record<string, string>>(
    {},
  );
  const [deductionLineError, setDeductionLineError] = useState<string | null>(
    null,
  );
  const [deductionRowErrors, setDeductionRowErrors] = useState<
    Record<string, string>
  >({});
  const [advanceLineError, setAdvanceLineError] = useState<string | null>(null);
  const [advanceRowErrors, setAdvanceRowErrors] = useState<
    Record<string, string>
  >({});

  const savedLineItems = useMemo<PayslipLineItemsBundle>(() => {
    if (!payslip) return EMPTY_LINE_BUNDLE;
    return resolvePayslipLineItems(payslip, { useLocalDraft: false });
  }, [payslip]);

  useEffect(() => {
    setEditingField(null);
    setEditingLineSection(null);
    setUnsavedClosePromptOpen(false);
    setDraftValue("");
    setDraftReason("");
    setReopenOpen(false);
    setReopenReason("");
    setLocalPrintJob(null);
    setBonusLineError(null);
    setBonusRowErrors({});
    setDeductionLineError(null);
    setDeductionRowErrors({});
    setAdvanceLineError(null);
    setAdvanceRowErrors({});
  }, [payslip?.id, open]);

  useEffect(() => {
    if (!open || !payslip) {
      setDraftOtherBonusLines([]);
      setDraftOtherDeductionLines([]);
      setDraftAdvanceLines([]);
      return;
    }
    setDraftOtherBonusLines(
      toEditableReasonAmountLines(savedLineItems.otherBonusItems),
    );
    setDraftOtherDeductionLines(
      toEditableReasonAmountLines(savedLineItems.otherDeductionItems),
    );
    setDraftAdvanceLines(toEditableAdvanceLines(savedLineItems.advanceItems));
    setBonusLineError(null);
    setBonusRowErrors({});
    setDeductionLineError(null);
    setDeductionRowErrors({});
    setAdvanceLineError(null);
    setAdvanceRowErrors({});
  }, [open, payslip, savedLineItems]);

  const isOtherBonusDirty = useMemo(
    () =>
      !areReasonAmountListsEqual(
        draftOtherBonusLines,
        savedLineItems.otherBonusItems,
      ),
    [draftOtherBonusLines, savedLineItems.otherBonusItems],
  );
  const isOtherDeductionDirty = useMemo(
    () =>
      !areReasonAmountListsEqual(
        draftOtherDeductionLines,
        savedLineItems.otherDeductionItems,
      ),
    [draftOtherDeductionLines, savedLineItems.otherDeductionItems],
  );
  const isAdvanceDirty = useMemo(
    () => !areAdvanceListsEqual(draftAdvanceLines, savedLineItems.advanceItems),
    [draftAdvanceLines, savedLineItems.advanceItems],
  );
  const hasAnyLineItemsDirty =
    isOtherBonusDirty || isOtherDeductionDirty || isAdvanceDirty;

  const isScalarFieldDirty = useMemo(() => {
    if (!payslip || !editingField) return false;
    const origValue =
      editingField === "note"
        ? (payslip.note ?? "")
        : String(Math.round(payslip[editingField] ?? 0));
    const origReason = payslip.manualReasons[editingField] ?? "";
    return draftValue !== origValue || draftReason !== origReason;
  }, [payslip, editingField, draftValue, draftReason]);

  const hasUnsavedChanges = hasAnyLineItemsDirty || isScalarFieldDirty;

  const activeDirtyLabel = useMemo(() => {
    if (isOtherBonusDirty) return LINE_SECTION_LABELS.otherBonus;
    if (isOtherDeductionDirty) return LINE_SECTION_LABELS.otherDeduction;
    if (isAdvanceDirty) return LINE_SECTION_LABELS.advanceDeduction;
    if (editingField && isScalarFieldDirty) {
      return EDITABLE_FIELD_LABELS[editingField];
    }
    return null;
  }, [
    isOtherBonusDirty,
    isOtherDeductionDirty,
    isAdvanceDirty,
    editingField,
    isScalarFieldDirty,
  ]);

  const isPeriodLockedState = Boolean(
    isPeriodLocked ||
      periodStatus === "LOCKED" ||
      payslip?.periodStatus === "LOCKED",
  );
  const canEditManual = Boolean(
    payslip && !readOnly && !isPeriodLockedState && payslip.status === "DRAFT",
  );

  useEffect(() => {
    if (!canEditManual) {
      setEditingLineSection(null);
      setEditingField(null);
    }
  }, [canEditManual]);

  const previousDebtDeduction =
    payslip && payslip.previousDebt < 0 ? Math.abs(payslip.previousDebt) : 0;
  const baseTotalDeductions = payslip
    ? payslip.latePenalty +
      payslip.missingPunchPenalty +
      payslip.workPenalty +
      payslip.workCompensationPenalty +
      payslip.socialInsuranceDeduction +
      payslip.otherDeduction +
      payslip.advanceDeduction +
      previousDebtDeduction
    : 0;

  const previewTotals = useMemo(() => {
    if (!payslip) return null;
    return computePayslipLineItemsPreview(
      {
        salaryByWorkUnits: payslip.salaryByWorkUnits,
        totalBonus: payslip.totalBonus,
        otherBonus: payslip.otherBonus,
        grossTotal: payslip.grossTotal,
        totalDeductions: baseTotalDeductions,
        otherDeduction: payslip.otherDeduction,
        advanceDeduction: payslip.advanceDeduction,
        previousDebt: payslip.previousDebt,
        netPay: payslip.netPay,
      },
      {
        otherBonus: sumReasonAmountLines(draftOtherBonusLines),
        otherDeduction: sumReasonAmountLines(draftOtherDeductionLines),
        advanceDeduction: sumAdvanceLines(draftAdvanceLines),
      },
    );
  }, [
    payslip,
    baseTotalDeductions,
    draftOtherBonusLines,
    draftOtherDeductionLines,
    draftAdvanceLines,
  ]);

  if (!payslip) return null;

  const hasBothProbationAndOfficial =
    payslip.probationDays > 0 && payslip.officialDays > 0;
  const hasMultipleSegments = payslip.segments.length > 1;
  const displayedNetPay = previewTotals?.netPay ?? payslip.netPay;
  const isNegativeNet = displayedNetPay < 0;

  const isLineSectionDirty = (section: LineSectionKey): boolean => {
    if (section === "otherBonus") return isOtherBonusDirty;
    if (section === "otherDeduction") return isOtherDeductionDirty;
    return isAdvanceDirty;
  };

  const resetLineSection = (section: LineSectionKey | "all") => {
    if (section === "otherBonus" || section === "all") {
      setDraftOtherBonusLines(
        toEditableReasonAmountLines(savedLineItems.otherBonusItems),
      );
      setBonusLineError(null);
      setBonusRowErrors({});
    }
    if (section === "otherDeduction" || section === "all") {
      setDraftOtherDeductionLines(
        toEditableReasonAmountLines(savedLineItems.otherDeductionItems),
      );
      setDeductionLineError(null);
      setDeductionRowErrors({});
    }
    if (section === "advanceDeduction" || section === "all") {
      setDraftAdvanceLines(toEditableAdvanceLines(savedLineItems.advanceItems));
      setAdvanceLineError(null);
      setAdvanceRowErrors({});
    }
  };

  const startLineEdit = (section: LineSectionKey) => {
    if (!canEditManual) return;
    if (editingLineSection === section) return;
    if (editingLineSection && isLineSectionDirty(editingLineSection)) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${LINE_SECTION_LABELS[editingLineSection]} trước khi sửa mục khác.`,
      );
      return;
    }
    if (editingField && isScalarFieldDirty) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${EDITABLE_FIELD_LABELS[editingField]} trước khi sửa mục khác.`,
      );
      return;
    }
    if (editingField) {
      cancelEdit();
    }
    if (editingLineSection) {
      resetLineSection(editingLineSection);
    }
    resetLineSection(section);
    setEditingLineSection(section);
  };

  const cancelLineEdit = (section: LineSectionKey) => {
    resetLineSection(section);
    setEditingLineSection((current) => (current === section ? null : current));
  };

  const commitLineItems = (section: LineSectionKey) => {
    if (!canEditManual || !onUpdatePayslip) return;

    if (!isLineSectionDirty(section)) {
      resetLineSection(section);
      setEditingLineSection(null);
      return;
    }

    const nextOtherBonusItems = [...savedLineItems.otherBonusItems];
    const nextOtherDeductionItems = [...savedLineItems.otherDeductionItems];
    const nextAdvanceItems = [...savedLineItems.advanceItems];
    const updatedReasons = { ...payslip.manualReasons };
    const updatedSources = { ...payslip.fieldSources };
    let historyLabel = "";
    let summaryText = "";

    if (section === "otherBonus") {
      const check = validateReasonAmountLines(
        draftOtherBonusLines,
        "Thưởng khác",
      );
      if (!check.ok) {
        setBonusLineError(check.error);
        setBonusRowErrors(check.rowErrors);
        return;
      }
      setBonusLineError(null);
      setBonusRowErrors({});
      nextOtherBonusItems.splice(0, nextOtherBonusItems.length, ...check.items);
      summaryText = formatReasonLinesAuditSummary(check.items, "Thưởng khác");
      updatedSources.otherBonus = "MANUAL";
      updatedReasons.otherBonus = summaryText;
      historyLabel = "Thưởng khác";
    } else if (section === "otherDeduction") {
      const check = validateReasonAmountLines(
        draftOtherDeductionLines,
        "Phạt khác",
      );
      if (!check.ok) {
        setDeductionLineError(check.error);
        setDeductionRowErrors(check.rowErrors);
        return;
      }
      setDeductionLineError(null);
      setDeductionRowErrors({});
      nextOtherDeductionItems.splice(
        0,
        nextOtherDeductionItems.length,
        ...check.items,
      );
      summaryText = formatReasonLinesAuditSummary(check.items, "Phạt khác");
      updatedSources.otherDeduction = "MANUAL";
      updatedReasons.otherDeduction = summaryText;
      historyLabel = "Phạt khác";
    } else {
      const check = validateAdvanceLines(draftAdvanceLines);
      if (!check.ok) {
        setAdvanceLineError(check.error);
        setAdvanceRowErrors(check.rowErrors);
        return;
      }
      setAdvanceLineError(null);
      setAdvanceRowErrors({});
      nextAdvanceItems.splice(0, nextAdvanceItems.length, ...check.items);
      summaryText = formatAdvanceLinesAuditSummary(check.items);
      updatedSources.advanceDeduction = "MANUAL";
      updatedReasons.advanceDeduction = summaryText;
      historyLabel = "Trừ tạm ứng";
    }

    const updatedBase: MockPayslip = {
      ...payslip,
      otherBonusItems: nextOtherBonusItems,
      otherDeductionItems: nextOtherDeductionItems,
      advanceItems: nextAdvanceItems,
      otherBonus: sumReasonAmountLines(nextOtherBonusItems),
      otherDeduction: sumReasonAmountLines(nextOtherDeductionItems),
      advanceDeduction: sumAdvanceLines(nextAdvanceItems),
      fieldSources: updatedSources,
      manualReasons: updatedReasons,
      history: [
        ...payslip.history,
        {
          id: `edit-lines-${Date.now()}`,
          kind: "EDIT",
          label: `Cập nhật ${historyLabel}`,
          actorName,
          at: new Date().toISOString(),
          reason: summaryText,
        },
      ],
    };

    const recalculated = recalculatePayslip(updatedBase);
    onUpdatePayslip(recalculated);
    setEditingLineSection(null);
    toast.success(`Đã lưu ${historyLabel}`);
  };

  const handlePrintClick = () => {
    if (!canPrint) return;
    if (onPrint) {
      onPrint(payslip);
      return;
    }
    setLocalPrintJob({
      mode: "single",
      month: payslip.payrollMonth,
      payslips: [payslip],
      preparerName: actorName,
    });
  };

  const startEdit = (field: ManualEditableField) => {
    if (!canEditManual) return;
    if (editingLineSection && isLineSectionDirty(editingLineSection)) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${LINE_SECTION_LABELS[editingLineSection]} trước khi sửa mục khác.`,
      );
      return;
    }
    if (editingLineSection) {
      resetLineSection(editingLineSection);
      setEditingLineSection(null);
    }
    setEditingField(field);
    if (field === "note") {
      setDraftValue(payslip.note ?? "");
    } else {
      setDraftValue(String(Math.round(payslip[field] ?? 0)));
    }
    setDraftReason(payslip.manualReasons[field] ?? "");
  };

  const cancelEdit = () => {
    setEditingField(null);
    setDraftValue("");
    setDraftReason("");
  };

  const commitEdit = () => {
    if (!editingField || !onUpdatePayslip) return;
    const trimmedReason = draftReason.trim();
    if (!trimmedReason) {
      toast.error("Vui lòng nhập lý do sửa");
      return;
    }

    const nowIso = new Date().toISOString();
    const updatedBase: MockPayslip = {
      ...payslip,
      fieldSources: {
        ...payslip.fieldSources,
        [editingField]: "MANUAL",
      },
      manualReasons: {
        ...payslip.manualReasons,
        [editingField]: trimmedReason,
      },
      history: [
        ...payslip.history,
        {
          id: `edit-${Date.now()}`,
          kind: "EDIT",
          label: `Sửa tay ${EDITABLE_FIELD_LABELS[editingField]}`,
          actorName,
          at: nowIso,
          reason: trimmedReason,
        },
      ],
    };

    if (editingField === "note") {
      updatedBase.note = draftValue.trim();
    } else if (editingField === "previousDebt") {
      const trimmedVal = draftValue.trim();
      const parsed = trimmedVal === "" ? 0 : Number(trimmedVal);
      if (
        !Number.isFinite(parsed) ||
        parsed < MIN_SIGNED_PREVIOUS_BALANCE ||
        parsed > MAX_SIGNED_PREVIOUS_BALANCE
      ) {
        toast.error(
          "Giá trị phải nằm trong khoảng -2.000.000.000 đến +2.000.000.000.",
        );
        return;
      }
      updatedBase.previousDebt = parsed;
    } else {
      const numeric = Math.max(0, Number(draftValue || 0));
      updatedBase[editingField] = Number.isFinite(numeric) ? numeric : 0;
    }

    const recalculated = recalculatePayslip(updatedBase);
    onUpdatePayslip(recalculated);
    toast.success(`Đã cập nhật ${EDITABLE_FIELD_LABELS[editingField]}`);
    cancelEdit();
  };

  const handleReopen = () => {
    if (!onUpdatePayslip) return;
    const trimmed = reopenReason.trim();
    if (trimmed.length < 3) {
      toast.error("Vui lòng nhập lý do mở lại");
      return;
    }
    const targetStatus =
      payslip.status === "PAID" ? "PENDING_CONFIRM" : "DRAFT";
    const updated: MockPayslip = {
      ...payslip,
      status: targetStatus,
      history: [
        ...payslip.history,
        {
          id: `reopen-${Date.now()}`,
          kind: targetStatus,
          label:
            targetStatus === "DRAFT"
              ? "Mở lại về Dự tính"
              : "Mở lại về Chờ xác nhận",
          actorName,
          at: new Date().toISOString(),
          reason: trimmed,
        },
      ],
    };
    onUpdatePayslip(updated);
    setReopenOpen(false);
    setReopenReason("");
    toast.success("Đã mở lại phiếu lương (dữ liệu mẫu)");
  };

  const canReopen =
    !readOnly &&
    !isPeriodLockedState &&
    ((payslip.status === "PENDING_CONFIRM" && (canConfirm || canPay)) ||
      (payslip.status === "PAID" && canReopenPaid));

  const renderRow = (opts: {
    label: string;
    value: string;
    sublabel?: string;
    editableField?: ManualEditableField;
    emphasis?: "normal" | "subtotal" | "deduction" | "bonus";
  }) => {
    const isEditing = editingField === opts.editableField && Boolean(opts.editableField);
    const reasonNote = opts.editableField
      ? payslip.manualReasons[opts.editableField]
      : undefined;

    return (
      <div
        key={opts.label}
        className={cn(
          "border-b border-border/70 py-2.5 last:border-b-0",
          opts.emphasis === "subtotal" && "bg-canvas/60 px-2.5 rounded-lg border-b-0 my-1",
        )}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={cn(
                  "text-sm",
                  opts.emphasis === "subtotal"
                    ? "font-semibold text-ink"
                    : "text-ink-muted",
                )}
              >
                {opts.label}
              </span>
            </div>
            {opts.sublabel ? (
              <p className="mt-0.5 text-xs text-ink-subtle">{opts.sublabel}</p>
            ) : null}
            {reasonNote ? (
              <p className="mt-0.5 text-xs text-purple-700">
                Lý do: {reasonNote}
              </p>
            ) : null}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <span
              className={cn(
                "text-right text-sm tabular-nums",
                opts.emphasis === "subtotal" && "font-bold text-ink",
                opts.emphasis === "bonus" && "font-semibold text-emerald-700",
                opts.emphasis === "deduction" && "font-medium text-rose-700",
                (!opts.emphasis || opts.emphasis === "normal") &&
                  "font-medium text-ink",
              )}
            >
              {opts.value}
            </span>
            {opts.editableField && canEditManual && !isEditing ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-ink-muted hover:text-ink"
                aria-label={`Sửa ${opts.label}`}
                title={`Sửa tay ${opts.label}`}
                onClick={() => startEdit(opts.editableField!)}
              >
                <Pencil className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        {isEditing ? (
          <div className="mt-2.5 space-y-2 rounded-xl border border-purple-200 bg-accent-purple/5 p-3">
            <div className="grid gap-2 sm:grid-cols-2">
              {opts.editableField === "note" ? (
                <Textarea
                  rows={2}
                  value={draftValue}
                  placeholder="Nhập ghi chú"
                  onChange={(event) => setDraftValue(event.target.value)}
                  className="sm:col-span-2"
                />
              ) : (
                <label className="space-y-1">
                  <span className="text-xs font-medium text-ink">
                    Giá trị mới (VND)
                  </span>
                  <MoneyInput
                    value={draftValue}
                    allowNegative={opts.editableField === "previousDebt"}
                    placeholder={
                      opts.editableField === "previousDebt"
                        ? "-652.000 hoặc 450.000"
                        : undefined
                    }
                    onValueChange={setDraftValue}
                    aria-label={`Giá trị mới ${opts.label}`}
                  />
                  {opts.editableField === "previousDebt" ? (
                    <p className="text-[11px] text-ink-subtle">
                      Số âm (-) = Nợ kỳ trước, số dương (+) = Dư kỳ trước.
                    </p>
                  ) : null}
                </label>
              )}
              <label
                className={cn(
                  "space-y-1",
                  opts.editableField === "note" && "sm:col-span-2",
                )}
              >
                <span className="text-xs font-medium text-ink">Lý do sửa *</span>
                <Input
                  value={draftReason}
                  placeholder="Ví dụ: Điều chỉnh theo xác nhận quản lý"
                  onChange={(event) => setDraftReason(event.target.value)}
                  aria-label={`Lý do sửa ${opts.label}`}
                />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={cancelEdit}
              >
                <X className="size-3.5" /> Hủy
              </Button>
              <Button type="button" size="sm" onClick={commitEdit}>
                <Check className="size-3.5" /> Lưu
              </Button>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen && hasUnsavedChanges) {
      setUnsavedClosePromptOpen(true);
      return;
    }
    onOpenChange(nextOpen);
  };

  const handleDiscardAndClose = () => {
    resetLineSection("all");
    setEditingLineSection(null);
    cancelEdit();
    setUnsavedClosePromptOpen(false);
    onOpenChange(false);
  };

  return (
    <>
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto p-4 sm:p-6">
        <div className="pr-10">
          <div className="flex flex-wrap items-center gap-2">
            <DialogTitle className="!text-lg sm:!text-xl">
              Phiếu lương {payslip.idLabel}
            </DialogTitle>
            <PayslipStatusBadge status={payslip.status} />
            <SketchBadge />
          </div>
          <DialogDescription className="sr-only">
            Chi tiết phiếu lương bản phác thảo của {payslip.fullName} tháng{" "}
            {payslip.payrollMonth}
          </DialogDescription>
          <p className="mt-1 text-sm text-ink-muted">
            {payslip.fullName} · {payslip.employeeNo} · {payslip.branchName} ·{" "}
            {formatMonthLabel(payslip.payrollMonth)}
          </p>
        </div>

        {/* Thanh thao tác nhanh trong chi tiết */}
        {!readOnly || canPrint ? (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-y border-border py-2.5">
            {canPrint ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={handlePrintClick}
              >
                <Printer className="size-3.5" /> In phiếu
              </Button>
            ) : null}
            {!readOnly && !isPeriodLockedState && payslip.status === "DRAFT" && onRecalculate ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  if (hasUnsavedChanges) {
                    toast.warning(
                      `Vui lòng Lưu hoặc Hủy mục ${activeDirtyLabel ?? "đang sửa"} trước khi tính lại.`,
                    );
                    return;
                  }
                  onRecalculate(payslip);
                }}
              >
                <RefreshCw className="size-3.5" /> Tính lại
              </Button>
            ) : null}
            {!readOnly && !isPeriodLockedState && payslip.status === "DRAFT" && canConfirm && onConfirm ? (
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  if (hasUnsavedChanges) {
                    toast.warning(
                      `Vui lòng Lưu hoặc Hủy mục ${activeDirtyLabel ?? "đang sửa"} trước khi xác nhận.`,
                    );
                    return;
                  }
                  onConfirm(payslip);
                }}
              >
                <CheckCircle2 className="size-3.5" /> Xác nhận
              </Button>
            ) : null}
            {!readOnly &&
            !isPeriodLockedState &&
            payslip.status === "PENDING_CONFIRM" &&
            canPay &&
            onRequestPay ? (
              <Button
                type="button"
                size="sm"
                onClick={() => onRequestPay(payslip)}
              >
                <CreditCard className="size-3.5" /> Đã chi
              </Button>
            ) : null}
            {!readOnly && canReopen ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setReopenOpen((prev) => !prev)}
              >
                <RotateCcw className="size-3.5" /> Mở lại
              </Button>
            ) : null}
          </div>
        ) : null}

        {reopenOpen ? (
          <div className="mt-3 space-y-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3">
            <label className="block space-y-1">
              <span className="text-xs font-medium text-amber-950">
                Lý do mở lại phiếu *
              </span>
              <Input
                value={reopenReason}
                placeholder="Nhập lý do mở lại"
                onChange={(event) => setReopenReason(event.target.value)}
              />
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setReopenOpen(false)}
              >
                Hủy
              </Button>
              <Button type="button" size="sm" onClick={handleReopen}>
                Mở lại
              </Button>
            </div>
          </div>
        ) : null}

        <div className="mt-4 space-y-4">
          {/* 1. Thông tin chung & Công */}
          <section className="rounded-xl border border-border bg-canvas/40 p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              Thông tin & công tháng
            </h3>
            <dl className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">ID lương</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                  {payslip.idLabel}
                </dd>
              </div>
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">Loại hình</dt>
                <dd className="mt-0.5 text-sm font-semibold text-ink">
                  {payslip.employmentKind === "FULL_TIME"
                    ? "Full-time"
                    : "Part-time"}
                </dd>
              </div>
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">Giờ / công</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                  {formatPayrollNumber(payslip.hoursPerWorkUnit)}g
                </dd>
              </div>
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">Tổng giờ</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                  {formatPayrollNumber(payslip.totalHours)}g
                </dd>
              </div>
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">Công tiêu chuẩn</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                  {formatPayrollNumber(payslip.standardWorkUnits)}
                </dd>
              </div>
              <div className="rounded-lg bg-card p-2.5 border border-border/60">
                <dt className="text-xs text-ink-muted">Công thực tế</dt>
                <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                  {formatPayrollNumber(payslip.actualWorkUnits)}
                </dd>
              </div>
              {hasBothProbationAndOfficial ? (
                <>
                  <div className="rounded-lg bg-card p-2.5 border border-border/60">
                    <dt className="text-xs text-ink-muted">Ngày thử việc</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-amber-700">
                      {payslip.probationDays} ngày ({formatPayrollNumber(payslip.probationWorkUnits)} công)
                    </dd>
                  </div>
                  <div className="rounded-lg bg-card p-2.5 border border-border/60">
                    <dt className="text-xs text-ink-muted">Ngày chính thức</dt>
                    <dd className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-700">
                      {payslip.officialDays} ngày ({formatPayrollNumber(payslip.officialWorkUnits)} công)
                    </dd>
                  </div>
                </>
              ) : (
                <div className="rounded-lg bg-card p-2.5 border border-border/60 sm:col-span-2">
                  <dt className="text-xs text-ink-muted">Ngày làm</dt>
                  <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                    {payslip.officialDays} ngày chính thức
                  </dd>
                </div>
              )}
            </dl>
          </section>

          {/* 2. Hai ô Lương thử việc & Lương CB (khi có cả thử việc và chính thức) */}
          {hasBothProbationAndOfficial ? (
            <section className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                    Lương thử việc ({payslip.probationRate}%)
                  </span>
                </div>
                <p className="mt-1.5 text-lg font-bold tabular-nums text-ink">
                  {formatVnd(payslip.probationPay)}
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Ngày thử việc: {payslip.probationDays} ngày ·{" "}
                  {formatPayrollNumber(payslip.probationWorkUnits)} công
                </p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-emerald-900">
                    Lương CB (chính thức 100%)
                  </span>
                </div>
                <p className="mt-1.5 text-lg font-bold tabular-nums text-ink">
                  {formatVnd(payslip.officialPay)}
                </p>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Ngày chính thức: {payslip.officialDays} ngày ·{" "}
                  {formatPayrollNumber(payslip.officialWorkUnits)} công
                </p>
              </div>
            </section>
          ) : null}

          {/* 3. Lương theo công & Các đoạn mức lương */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              Lương theo công
            </h3>
            <div className="mt-2">
              {renderRow({
                label: "Lương CB (1)",
                sublabel: `${formatVnd(payslip.hourlyRate)}/giờ × ${formatPayrollNumber(payslip.hoursPerWorkUnit)}g × ${formatPayrollNumber(payslip.standardWorkUnits)} công`,
                value: formatVnd(payslip.baseSalary),
              })}
              {renderRow({
                label: "Thâm niên (2)",
                value: formatVnd(payslip.seniorityAllowance),
              })}
              {renderRow({
                label: "Trách nhiệm (3)",
                value: formatVnd(payslip.responsibilityAllowance),
              })}
              {renderRow({
                label: "Lương (1)+(2)+(3)",
                value: formatVnd(payslip.totalBaseSalary),
              })}
              {renderRow({
                label: "Tổng Lương/Công",
                value: formatVnd(payslip.salaryByWorkUnits),
                emphasis: "subtotal",
              })}
            </div>

            {hasMultipleSegments ? (
              <div className="mt-3 border-t border-border pt-3">
                <p className="text-xs font-semibold text-ink">
                  Chi tiết các đoạn mức lương trong tháng
                </p>
                <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                  <table className="w-full min-w-[460px] border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-border bg-canvas/60 text-left text-ink-subtle">
                        <th className="px-2.5 py-2 font-medium">Từ ngày</th>
                        <th className="px-2.5 py-2 font-medium">Loại / Tỷ lệ</th>
                        <th className="px-2.5 py-2 font-medium text-right">
                          Mức (1)+(2)+(3)
                        </th>
                        <th className="px-2.5 py-2 font-medium text-right">
                          Số công
                        </th>
                        <th className="px-2.5 py-2 font-medium text-right">
                          Số tiền
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {payslip.segments.map((seg) => (
                        <tr
                          key={seg.id}
                          className="border-b border-border/60 last:border-b-0"
                        >
                          <td className="whitespace-nowrap px-2.5 py-2 tabular-nums text-ink">
                            {formatVnDate(seg.fromDate)} –{" "}
                            {formatVnDate(seg.toDate)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2">
                            {seg.isProbation ? (
                              <Badge tone="amber">
                                Thử việc {seg.probationRate}%
                              </Badge>
                            ) : (
                              <Badge tone="mint">Chính thức 100%</Badge>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums text-ink">
                            {formatVnd(seg.totalBaseSalary)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-right tabular-nums text-ink">
                            {formatPayrollNumber(seg.workUnits)}
                          </td>
                          <td className="whitespace-nowrap px-2.5 py-2 text-right font-semibold tabular-nums text-ink">
                            {formatVnd(seg.amount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : null}
          </section>

          {/* 4. Đạt chuyên cần */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                  Chuyên cần
                </h3>
                <Badge tone={payslip.attendanceDetail.achieved ? "mint" : "red"}>
                  Đạt chuyên cần: {formatPayrollNumber(payslip.attendanceDetail.actualValue)}/
                  {formatPayrollNumber(payslip.attendanceDetail.targetValue)}{" "}
                  {payslip.attendanceDetail.unit}
                </Badge>
              </div>
            </div>
            <p className="mt-2 text-xs text-ink-muted">
              {payslip.attendanceDetail.reason}
            </p>
            <div className="mt-2 border-t border-border/60 pt-1">
              {renderRow({
                label: "Tiền thưởng chuyên cần",
                value: formatVnd(payslip.attendanceBonus),
                editableField: "attendanceBonus",
                emphasis: payslip.attendanceBonus > 0 ? "bonus" : "normal",
              })}
            </div>
          </section>

          {/* 5. Thưởng & Doanh số */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              Thưởng & doanh số
            </h3>
            <div className="mt-2">
              {renderRow({
                label: "Thưởng điểm",
                value: formatVnd(payslip.pointBonus),
                editableField: "pointBonus",
                emphasis: payslip.pointBonus > 0 ? "bonus" : "normal",
              })}
              {renderRow({
                label: "Doanh số",
                value: formatVnd(payslip.salesRevenue),
                editableField: "salesRevenue",
              })}
              {renderRow({
                label: `Thưởng DS (${formatPayrollNumber(payslip.salesBonusRate)}%)`,
                value: formatVnd(payslip.salesBonus),
                emphasis: payslip.salesBonus > 0 ? "bonus" : "normal",
              })}
              {renderRow({
                label: "Doanh số SPA",
                value: formatVnd(payslip.spaRevenue),
                editableField: "spaRevenue",
              })}
              {renderRow({
                label: `Thưởng SPA (${formatPayrollNumber(payslip.spaBonusRate)}%)`,
                value: formatVnd(payslip.spaBonus),
                emphasis: payslip.spaBonus > 0 ? "bonus" : "normal",
              })}
              {renderRow({
                label: "Thưởng Hotel",
                value: formatVnd(payslip.hotelBonus),
                editableField: "hotelBonus",
                emphasis: payslip.hotelBonus > 0 ? "bonus" : "normal",
              })}
              <ReasonAmountLineListBlock
                title="Thưởng khác"
                totalLabel="Tổng thưởng khác"
                tone="bonus"
                items={draftOtherBonusLines}
                editable={canEditManual}
                isEditing={editingLineSection === "otherBonus"}
                dirty={isOtherBonusDirty}
                previewNetPay={displayedNetPay}
                error={bonusLineError}
                rowErrors={bonusRowErrors}
                reasonPlaceholder="Ví dụ: Hỗ trợ kiểm kê kho cuối tuần"
                emptyText="Chưa có khoản thưởng khác."
                onStartEdit={() => startLineEdit("otherBonus")}
                onChange={(next) => {
                  setDraftOtherBonusLines(next);
                  if (bonusLineError) setBonusLineError(null);
                  if (Object.keys(bonusRowErrors).length > 0) {
                    setBonusRowErrors({});
                  }
                }}
                onSave={() => commitLineItems("otherBonus")}
                onCancel={() => cancelLineEdit("otherBonus")}
              />
              {renderRow({
                label: "Tổng Thưởng",
                value: formatVnd(
                  previewTotals?.totalBonus ?? payslip.totalBonus,
                ),
                emphasis: "subtotal",
              })}
              {renderRow({
                label: "Tổng Lương + Thưởng (làm tròn nghìn)",
                value: formatVnd(
                  previewTotals?.grossTotal ?? payslip.grossTotal,
                ),
                emphasis: "subtotal",
              })}
            </div>
          </section>

          {/* 6. Phạt, khấu trừ & Nợ/Dư kỳ trước */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              Phạt, khấu trừ &amp; Nợ/Dư kỳ trước
            </h3>
            <div className="mt-2">
              {renderRow({
                label: `Phạt đi muộn (${payslip.lateMinutes} phút)`,
                value: formatVnd(payslip.latePenalty),
                emphasis: payslip.latePenalty > 0 ? "deduction" : "normal",
              })}
              {renderRow({
                label: "Quên chấm công",
                value: formatVnd(payslip.missingPunchPenalty),
                emphasis:
                  payslip.missingPunchPenalty > 0 ? "deduction" : "normal",
              })}
              {renderRow({
                label: "Phạt công việc",
                value: formatVnd(payslip.workPenalty),
                emphasis: payslip.workPenalty > 0 ? "deduction" : "normal",
              })}
              {renderRow({
                label: "Đền công việc",
                value: formatVnd(payslip.workCompensationPenalty),
                emphasis:
                  payslip.workCompensationPenalty > 0 ? "deduction" : "normal",
              })}
              {renderRow({
                label: "Trừ BHXH",
                sublabel: payslip.socialInsuranceApplies
                  ? `${formatPayrollNumber(payslip.socialInsuranceRate)}% × Lương BHXH ${formatVnd(payslip.socialInsuranceSalary)}`
                  : "Không đóng BHXH",
                value: formatVnd(payslip.socialInsuranceDeduction),
                emphasis:
                  payslip.socialInsuranceDeduction > 0 ? "deduction" : "normal",
              })}
              <ReasonAmountLineListBlock
                title="Phạt khác"
                totalLabel="Tổng phạt khác"
                tone="deduction"
                items={draftOtherDeductionLines}
                editable={canEditManual}
                isEditing={editingLineSection === "otherDeduction"}
                dirty={isOtherDeductionDirty}
                previewNetPay={displayedNetPay}
                error={deductionLineError}
                rowErrors={deductionRowErrors}
                reasonPlaceholder="Ví dụ: Làm vỡ ly mẫu khu vực tiếp khách"
                emptyText="Chưa có khoản phạt khác."
                onStartEdit={() => startLineEdit("otherDeduction")}
                onChange={(next) => {
                  setDraftOtherDeductionLines(next);
                  if (deductionLineError) setDeductionLineError(null);
                  if (Object.keys(deductionRowErrors).length > 0) {
                    setDeductionRowErrors({});
                  }
                }}
                onSave={() => commitLineItems("otherDeduction")}
                onCancel={() => cancelLineEdit("otherDeduction")}
              />
              <AdvanceLineListBlock
                title="Trừ tạm ứng"
                totalLabel="Tổng tạm ứng"
                items={draftAdvanceLines}
                editable={canEditManual}
                isEditing={editingLineSection === "advanceDeduction"}
                dirty={isAdvanceDirty}
                previewNetPay={displayedNetPay}
                error={advanceLineError}
                rowErrors={advanceRowErrors}
                emptyText="Chưa có lần tạm ứng nào."
                onStartEdit={() => startLineEdit("advanceDeduction")}
                onChange={(next) => {
                  setDraftAdvanceLines(next);
                  if (advanceLineError) setAdvanceLineError(null);
                  if (Object.keys(advanceRowErrors).length > 0) {
                    setAdvanceRowErrors({});
                  }
                }}
                onSave={() => commitLineItems("advanceDeduction")}
                onCancel={() => cancelLineEdit("advanceDeduction")}
              />
              {renderRow({
                label: PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt,
                sublabel:
                  payslip.previousDebt < 0
                    ? "Nợ kỳ trước (khấu trừ vào thực nhận)"
                    : payslip.previousDebt > 0
                      ? "Dư kỳ trước (cộng thêm vào thực nhận)"
                      : undefined,
                value: formatSignedVnd(payslip.previousDebt),
                editableField: "previousDebt",
                emphasis:
                  payslip.previousDebt < 0
                    ? "deduction"
                    : payslip.previousDebt > 0
                      ? "bonus"
                      : "normal",
              })}
              {renderRow({
                label: "Tổng phạt & khấu trừ",
                value: formatVnd(
                  previewTotals?.totalDeductions ?? baseTotalDeductions,
                ),
                emphasis: "subtotal",
              })}
            </div>
          </section>

          {/* 7. Danh sách thưởng phạt đã duyệt (GĐ2) */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                Thưởng phạt đã duyệt qua lương ({payslip.rewardPenalties.length})
              </h3>
              <Link
                href="/dashboard/thuong-phat"
                className="inline-flex items-center gap-1 text-xs font-medium text-purple-700 hover:underline"
              >
                Mở Thưởng phạt <ExternalLink className="size-3" />
              </Link>
            </div>
            {payslip.rewardPenalties.length ? (
              <ul className="mt-2.5 divide-y divide-border/70">
                {payslip.rewardPenalties.map((item) => (
                  <li
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Link
                          href={item.href}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-purple-700 hover:underline"
                        >
                          {item.code}
                          <ExternalLink className="size-3" />
                        </Link>
                        <Badge tone={item.isBonus ? "mint" : "red"}>
                          {item.categoryLabel}
                        </Badge>
                        <span className="text-xs text-ink-subtle">
                          {formatVnDate(item.occurredDate)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        {item.reason}
                      </p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 text-sm font-semibold tabular-nums",
                        item.isBonus ? "text-emerald-700" : "text-rose-700",
                      )}
                    >
                      {item.isBonus ? "+" : "-"}
                      {formatVnd(item.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs text-ink-muted">
                Không có phiếu thưởng phạt đã duyệt trong tháng.
              </p>
            )}
          </section>

          {/* 8. Thực nhận nổi bật */}
          <section
            className={cn(
              "rounded-xl border p-4",
              isNegativeNet
                ? "border-red-300 bg-red-50/80"
                : "border-emerald-200 bg-emerald-50/50",
            )}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold text-ink">
                  {hasAnyLineItemsDirty ? "Thực nhận (xem trước)" : "Thực nhận"}
                </span>
                {hasAnyLineItemsDirty ? (
                  <Badge tone="purple">Chưa lưu</Badge>
                ) : null}
                {isNegativeNet ? (
                  <Badge tone="red">
                    <AlertTriangle className="size-3.5" aria-hidden="true" />
                    ghi nợ sang tháng sau
                  </Badge>
                ) : null}
              </div>
              <span
                className={cn(
                  "text-xl font-bold tabular-nums",
                  isNegativeNet ? "text-red-700" : "text-emerald-800",
                )}
              >
                {formatVnd(displayedNetPay)}
              </span>
            </div>
            {hasAnyLineItemsDirty && canEditManual ? (
              <p className="mt-2 border-t border-border/60 pt-2 text-xs text-ink-muted">
                Thực nhận hiện tại: {formatVnd(payslip.netPay)} → xem trước:{" "}
                {formatVnd(displayedNetPay)}
              </p>
            ) : null}
            {payslip.status === "PAID" && payslip.paidAmount !== undefined ? (
              <p className="mt-1 text-xs text-ink-muted">
                Số tiền đã trả thực tế:{" "}
                <strong className="tabular-nums text-ink">
                  {formatVnd(payslip.paidAmount)}
                </strong>
              </p>
            ) : null}
          </section>

          {/* 9. Ghi chú */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            {renderRow({
              label: "Ghi chú",
              value: payslip.note || "—",
              editableField: "note",
            })}
          </section>

          {/* 10. Lịch sử */}
          <section className="rounded-xl border border-border bg-card p-3.5">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
              <History className="size-3.5" aria-hidden="true" />
              Lịch sử phiếu lương
            </h3>
            <ol className="mt-2.5 space-y-2.5">
              {payslip.history.map((entry) => (
                <li
                  key={entry.id}
                  className="flex flex-wrap items-start justify-between gap-2 border-l-2 border-border pl-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-ink">
                      {entry.label}{" "}
                      <span className="font-normal text-ink-muted">
                        bởi {entry.actorName}
                      </span>
                      {entry.paidAmount !== undefined ? (
                        <span className="font-semibold tabular-nums text-emerald-700">
                          {" "}
                          · {formatVnd(entry.paidAmount)}
                        </span>
                      ) : null}
                    </p>
                    {entry.reason ? (
                      <p className="mt-0.5 text-ink-muted">{entry.reason}</p>
                    ) : null}
                  </div>
                  <span className="shrink-0 tabular-nums text-ink-subtle">
                    {formatVnDateTime(entry.at)}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </DialogContent>
    </Dialog>
      <Dialog
        open={unsavedClosePromptOpen}
        onOpenChange={setUnsavedClosePromptOpen}
      >
        <DialogContent className="max-w-sm p-5 sm:p-6">
          <DialogTitle>Thay đổi chưa lưu</DialogTitle>
          <DialogDescription className="mt-2 text-sm text-ink-muted">
            Mục <strong>{activeDirtyLabel ?? "đang chỉnh sửa"}</strong> có thay
            đổi chưa lưu. Bạn có muốn đóng phiếu lương và bỏ thay đổi này không?
          </DialogDescription>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setUnsavedClosePromptOpen(false)}
            >
              Ở lại
            </Button>
            <Button
              type="button"
              size="sm"
              variant="danger"
              onClick={handleDiscardAndClose}
            >
              Bỏ thay đổi
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <PayrollPrintPreviewDialog
        job={localPrintJob}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setLocalPrintJob(null);
        }}
      />
    </>
  );
}
