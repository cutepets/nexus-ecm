"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Ban,
  Banknote,
  BellRing,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  History,
  Landmark,
  Loader2,
  Lock,
  MessageSquareWarning,
  Pencil,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Undo2,
  UserCheck,
  Wallet,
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
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
} from "@/features/payroll/api";
import { formatVnDate } from "@/lib/vn-time";
import { cn, formatHours } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import {
  canMarkPayslipDebt,
  canPayPayslip,
  isPayslipReopenable,
} from "./payroll-status-config";
import {
  EmployeeConfirmPayslipDialog,
  MarkDebtPayslipDialog,
  MarkNotPaidPayslipDialog,
  PayPayslipDialog,
  ReopenPayslipDialog,
} from "./payslip-action-dialogs";
import {
  CreatePayslipDisputeDialog,
  PayslipDisputeStatusBadge,
  PayslipDisputesSection,
} from "./payslip-disputes-panel";
import {
  getAutoConfirmCountdown,
  isActiveDisputeStatus,
} from "./payslip-stage3c-utils";
import {
  EARLY_LEAVE_PENALTY_LINE_LABEL,
  HOLIDAY_BONUS_LINE_LABEL,
  PAYMENT_METHOD_LABELS,
  PAYSLIP_EDITABLE_FIELD_LABELS,
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUS_LABELS,
  formatPayrollMonthLabel,
  formatPayslipDateTime,
  getApiErrorStatus,
  getPayslipEarlyLeaveMinutes,
  getPayslipEarlyLeavePenalty,
  getPayslipErrorMessage,
  getPayslipHolidayBonus,
  getPayslipSocialInsuranceEmployerAmount,
  isAdminUser,
  triggerBlobDownload,
  useConfirmPayslip,
  useDownloadPayslipPdf,
  usePayslipDetail,
  usePayslipHistory,
  useRecalculatePayslip,
  useReplacePayslipLineItems,
  useUpdatePayslipInputs,
  type PaymentMethod,
  type PayslipDetailResponse,
  type PayslipEditableField,
  type PayslipHistoryAction,
  type PayslipHistoryItem,
  type PayslipStatus,
  type PayslipWarning,
  type PayslipWarningCode,
  type ReplacePayslipLineItemsPayload,
} from "./payslips-api";
import {
  PayslipStatusBadge,
  RealPayslipPrintPreviewDialog,
} from "./payslip-print-preview";
import { SalaryAdvanceDialog } from "./salary-advance-dialog";
import {
  MAX_LINE_ITEMS_PER_SAVE,
  areAdvanceListsEqual,
  areReasonAmountListsEqual,
  buildSingleTypeReplacePayload,
  computePayslipLineItemsPreview,
  formatAdvanceLinesAuditSummary,
  formatReasonLinesAuditSummary,
  resolveApprovedRewardPenaltyTotals,
  resolvePayslipLineItems,
  sumAdvanceLines,
  sumReasonAmountLines,
  toEditableAdvanceLines,
  toEditableReasonAmountLines,
  toReplaceAdvanceEntries,
  toReplaceReasonAmountEntries,
  validateAdvanceLines,
  validateReasonAmountLines,
  type EditableAdvanceLine,
  type EditableReasonAmountLine,
  type PayslipLineItemsBundle,
} from "./payslip-line-items-draft";
import {
  AdvanceLineListBlock,
  ReasonAmountLineListBlock,
} from "./payslip-multiline-editor";

export interface PayslipDetailDialogProps {
  payslipId: string | null;
  initialPayslip?: PayslipDetailResponse | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  readOnly?: boolean;
  selfMode?: boolean;
  periodStatus?: string;
  isPeriodLocked?: boolean;
  onUpdated?: (updated: PayslipDetailResponse) => void;
}

const MIN_SIGNED_PREVIOUS_BALANCE = -2_000_000_000;
const MAX_SIGNED_PREVIOUS_BALANCE = 2_000_000_000;

type LineSectionKey = "otherBonus" | "otherDeduction" | "advanceDeduction";

const LINE_SECTION_LABELS: Record<LineSectionKey, string> = {
  otherBonus: PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_BONUS,
  otherDeduction: PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_PENALTY,
  advanceDeduction: PAYSLIP_LINE_ITEM_TYPE_LABELS.SALARY_ADVANCE,
};

const EMPTY_LINE_BUNDLE: PayslipLineItemsBundle = {
  otherBonusItems: [],
  otherDeductionItems: [],
  advanceItems: [],
};

const WARNING_META: Record<
  PayslipWarningCode,
  { label: string; tone: "red" | "amber" }
> = {
  MISSING_COMPENSATION: { label: "Thiếu hồ sơ lương", tone: "red" },
  PENDING_ATTENDANCE: { label: "Chấm công chờ duyệt", tone: "amber" },
  NEGATIVE_NET_PAY: { label: "Thực nhận âm", tone: "red" },
  MISSING_PUNCH: { label: "Quên chấm công", tone: "amber" },
};

function formatHistoryChangeValue(field: string, raw: unknown): string {
  if (raw === null || raw === undefined || raw === "") {
    return PAYROLL_MESSAGES.history.emptyValue;
  }
  if (typeof raw === "boolean") {
    return raw
      ? PAYROLL_MESSAGES.history.booleanYes
      : PAYROLL_MESSAGES.history.booleanNo;
  }
  if (typeof raw === "string") {
    if (raw in PAYSLIP_STATUS_LABELS) {
      return PAYSLIP_STATUS_LABELS[raw as PayslipStatus];
    }
    if (raw in PAYMENT_METHOD_LABELS) {
      return PAYMENT_METHOD_LABELS[raw as PaymentMethod];
    }
    return sanitizeUiText(raw);
  }
  if (typeof raw === "number" && Number.isFinite(raw)) {
    if (/amount|pay|debt|bonus|penalty|deduction|salary|revenue/i.test(field)) {
      return /debt|balance/i.test(field) ? formatSignedVnd(raw) : formatVnd(raw);
    }
    return formatPayrollNumber(raw);
  }
  return String(raw);
}

function historyBorderClass(action: PayslipHistoryAction): string {
  switch (action) {
    case "PAID":
      return "border-emerald-400";
    case "PARTIAL_PAID":
    case "MARKED_DEBT":
      return "border-orange-400";
    case "MARKED_NOT_PAID":
      return "border-red-400";
    case "FEEDBACK":
    case "DISPUTE_OPENED":
    case "CONFIRM_REMINDED":
      return "border-amber-400";
    case "EMPLOYEE_CONFIRMED":
    case "AUTO_CONFIRMED":
    case "CONFIRMED":
    case "DISPUTE_REPLIED":
    case "DISPUTE_STATUS_CHANGED":
      return "border-cyan-400";
    case "SALARY_ADVANCE_SYNC":
      return "border-purple-400";
    default:
      return "border-border";
  }
}

function buildLineItemsSyncKey(payslip: PayslipDetailResponse): string {
  const serialize = (
    items?: ReadonlyArray<{
      id?: string;
      type?: string;
      amount: number;
      reason?: string | null;
      advanceDate?: string | null;
      sortOrder?: number;
    }>,
  ) =>
    (items ?? [])
      .map(
        (item) =>
          `${item.id ?? ""}:${item.type ?? ""}:${item.amount}:${item.reason ?? ""}:${item.advanceDate ?? ""}:${item.sortOrder ?? ""}`,
      )
      .join(",");

  return [
    payslip.id,
    payslip.updatedAt,
    payslip.otherBonus,
    payslip.otherDeduction,
    payslip.advanceDeduction,
    serialize(payslip.otherBonusItems),
    serialize(payslip.otherPenaltyItems),
    serialize(payslip.salaryAdvanceItems),
    (payslip.rewardPenalties ?? [])
      .map((item) => `${item.id}:${item.category}:${item.amount}`)
      .join(","),
  ].join("|");
}

function readHistoryScalarValue(raw: unknown): unknown {
  if (raw && typeof raw === "object") {
    if ("value" in raw) {
      return (raw as { value?: unknown }).value;
    }
    if ("total" in raw) {
      return (raw as { total?: unknown }).total;
    }
    return undefined;
  }
  return raw;
}

function formatHistoryFieldValue(
  fieldKey: string | null,
  raw: unknown,
): string | null {
  if (raw === null || raw === undefined) return null;
  const value = readHistoryScalarValue(raw);
  if (value === undefined) return null;
  if (value === null || value === "") return "Trống";
  if (typeof value === "object") return null;
  if (fieldKey === "note") {
    return String(value);
  }
  const num = Number(value);
  if (Number.isFinite(num)) {
    return fieldKey === "previousDebt" ? formatSignedVnd(num) : formatVnd(num);
  }
  return String(value);
}

function sanitizeUiText(text: string): string {
  const trimmed = text.trim();
  if (/^api:[a-z0-9_-]+$/i.test(trimmed)) {
    return "Khởi tạo phiếu lương";
  }
  return trimmed
    .replace(/\s*\(MISSING_COMPENSATION\)/g, "")
    .replace(/\s*\(DRAFT\)/g, "")
    .replace(/\s*\(PENDING_CONFIRM\)/g, "")
    .replace(/\s*\(CONFIRMED\)/g, "")
    .replace(/\s*\(PAID\)/g, "")
    .replace(/\s*\(DEBT\)/g, "")
    .replace(/\s*\(NOT_PAID\)/g, "")
    .replace(/\s*\(LOCKED\)/g, "")
    .replace(/\b(AUTO|MANUAL|API)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function formatHistoryHeadline(entry: PayslipHistoryItem): string {
  const explicitLabel = entry.label?.trim();
  const genericActionLabel = PAYSLIP_HISTORY_ACTION_LABELS[entry.action];
  if (explicitLabel && explicitLabel !== genericActionLabel) {
    return sanitizeUiText(explicitLabel);
  }
  if (entry.action === "MANUAL_EDIT" && entry.fieldKey) {
    const fieldLabel =
      entry.fieldKey === "lineItems"
        ? "các dòng điều chỉnh"
        : (PAYSLIP_EDITABLE_FIELD_LABELS[
            entry.fieldKey as PayslipEditableField
          ] ?? entry.fieldKey);
    const isReset =
      entry.metadata &&
      typeof entry.metadata === "object" &&
      "resetToAuto" in entry.metadata &&
      Boolean((entry.metadata as { resetToAuto?: unknown }).resetToAuto);
    return isReset
      ? `Đặt lại tự động ${fieldLabel}`
      : `Chỉnh sửa ${fieldLabel}`;
  }
  return sanitizeUiText(
    explicitLabel || genericActionLabel || "Cập nhật phiếu lương",
  );
}

function getWarningToneClasses(warning: PayslipWarning): string {
  const meta = WARNING_META[warning.code];
  if (meta?.tone === "red") {
    return "border-red-200 bg-red-50/70 text-red-900";
  }
  return "border-amber-200 bg-amber-50/70 text-amber-950";
}

export function PayslipDetailDialog({
  payslipId,
  initialPayslip = null,
  open,
  onOpenChange,
  readOnly = false,
  selfMode = false,
  periodStatus,
  isPeriodLocked = false,
  onUpdated,
}: PayslipDetailDialogProps) {
  const user = useAuthStore((s) => s.user);
  const actorName = user?.fullName || "Người lập phiếu";

  const detailQuery = usePayslipDetail(payslipId, open && Boolean(payslipId), {
    selfMode,
  });
  const historyQuery = usePayslipHistory(payslipId, open && Boolean(payslipId));

  const recalculateMutation = useRecalculatePayslip();
  const updateInputsMutation = useUpdatePayslipInputs();
  const replaceLineItemsMutation = useReplacePayslipLineItems();
  const confirmMutation = useConfirmPayslip();
  const downloadPdfMutation = useDownloadPayslipPdf();

  const actionLockRef = useRef(false);

  const [editingField, setEditingField] =
    useState<PayslipEditableField | null>(null);
  const [draftValue, setDraftValue] = useState("");
  const [draftReason, setDraftReason] = useState("");
  const [editError, setEditError] = useState<string | null>(null);

  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [lineConflictError, setLineConflictError] = useState<string | null>(
    null,
  );
  const [periodLockedByServer, setPeriodLockedByServer] = useState(false);

  const [payDialogOpen, setPayDialogOpen] = useState(false);
  const [markDebtDialogOpen, setMarkDebtDialogOpen] = useState(false);
  const [markNotPaidDialogOpen, setMarkNotPaidDialogOpen] = useState(false);
  const [employeeConfirmMode, setEmployeeConfirmMode] = useState<
    "self" | "onBehalf" | null
  >(null);
  const [feedbackDialogOpen, setFeedbackDialogOpen] = useState(false);
  const [reopenDialogOpen, setReopenDialogOpen] = useState(false);
  const [advanceDialogOpen, setAdvanceDialogOpen] = useState(false);

  const [printOpen, setPrintOpen] = useState(false);

  const [savedLineItems, setSavedLineItems] =
    useState<PayslipLineItemsBundle>(EMPTY_LINE_BUNDLE);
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
  const [editingLineSection, setEditingLineSection] =
    useState<LineSectionKey | null>(null);
  const [unsavedClosePromptOpen, setUnsavedClosePromptOpen] = useState(false);
  const [savingLineSection, setSavingLineSection] =
    useState<LineSectionKey | null>(null);
  const lastLineSyncKeyRef = useRef<string | null>(null);

  const payslip: PayslipDetailResponse | null =
    detailQuery.data ??
    (initialPayslip && initialPayslip.id === payslipId ? initialPayslip : null);
  const histories = historyQuery.data?.items ?? payslip?.histories ?? [];

  useEffect(() => {
    setEditingField(null);
    setEditingLineSection(null);
    setUnsavedClosePromptOpen(false);
    setDraftValue("");
    setDraftReason("");
    setEditError(null);
    setConfirmError(null);
    setLineConflictError(null);
    setPeriodLockedByServer(false);
    setPayDialogOpen(false);
    setMarkDebtDialogOpen(false);
    setMarkNotPaidDialogOpen(false);
    setEmployeeConfirmMode(null);
    setFeedbackDialogOpen(false);
    setReopenDialogOpen(false);
    setAdvanceDialogOpen(false);
    setPrintOpen(false);
    setBonusLineError(null);
    setBonusRowErrors({});
    setDeductionLineError(null);
    setDeductionRowErrors({});
    setAdvanceLineError(null);
    setAdvanceRowErrors({});
    setSavingLineSection(null);
    lastLineSyncKeyRef.current = null;
  }, [payslipId, open]);

  useEffect(() => {
    if (!open || !payslip) {
      lastLineSyncKeyRef.current = null;
      setSavedLineItems(EMPTY_LINE_BUNDLE);
      setDraftOtherBonusLines([]);
      setDraftOtherDeductionLines([]);
      setDraftAdvanceLines([]);
      return;
    }
    const syncKey = buildLineItemsSyncKey(payslip);
    if (lastLineSyncKeyRef.current === syncKey) return;
    lastLineSyncKeyRef.current = syncKey;

    const resolved = resolvePayslipLineItems(payslip);
    setSavedLineItems(resolved);
    setDraftOtherBonusLines(
      toEditableReasonAmountLines(resolved.otherBonusItems),
    );
    setDraftOtherDeductionLines(
      toEditableReasonAmountLines(resolved.otherDeductionItems),
    );
    setDraftAdvanceLines(toEditableAdvanceLines(resolved.advanceItems));
    setBonusLineError(null);
    setBonusRowErrors({});
    setDeductionLineError(null);
    setDeductionRowErrors({});
    setAdvanceLineError(null);
    setAdvanceRowErrors({});
  }, [open, payslip]);

  const updateScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.UPDATE,
  );
  const confirmScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.CONFIRM,
  );
  const payScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.PAY);
  const reopenScope = getPayrollPermissionScope(
    user,
    PAYSLIP_PERMISSIONS.REOPEN,
  );

  const canUpdate =
    !readOnly && (updateScope === "ALL" || updateScope === "BRANCH");
  const canConfirm =
    !readOnly && (confirmScope === "ALL" || confirmScope === "BRANCH");
  const canPay = !readOnly && payScope === "ALL";
  const canReopenPending = !readOnly && reopenScope === "ALL";
  const canReopenPaid = !readOnly && reopenScope === "ALL" && isAdminUser(user);

  const isAnyActionPending =
    recalculateMutation.isPending ||
    updateInputsMutation.isPending ||
    replaceLineItemsMutation.isPending ||
    confirmMutation.isPending;

  const isOwnPayslip = Boolean(
    user?.employeeId && payslip?.employeeId === user.employeeId,
  );

  const hasManualOverride = (field: PayslipEditableField): boolean => {
    if (!payslip) return false;
    if (payslip.fieldSources?.[field] === "MANUAL") return true;
    return payslip.inputs.some(
      (input) => input.fieldKey === field && input.source === "MANUAL",
    );
  };

  const isPeriodLockedState = Boolean(
    isPeriodLocked ||
      periodLockedByServer ||
      periodStatus === "LOCKED" ||
      (payslip as (PayslipDetailResponse & { periodStatus?: string }) | null)
        ?.periodStatus === "LOCKED",
  );

  const canEditManual = Boolean(
    payslip && canUpdate && !isPeriodLockedState && payslip.status === "DRAFT",
  );

  useEffect(() => {
    if (!canEditManual) {
      setEditingLineSection(null);
      setEditingField(null);
    }
  }, [canEditManual]);
  const canReopen = Boolean(
    payslip &&
      !isPeriodLockedState &&
      isPayslipReopenable(payslip.status, {
        canReopenPending,
        canReopenPaid,
      }),
  );
  const canEmployeeSelfAction = Boolean(
    payslip &&
      !isPeriodLockedState &&
      isOwnPayslip &&
      payslip.status === "PENDING_CONFIRM",
  );
  const canManagerConfirmOnBehalf = Boolean(
    payslip &&
      !isPeriodLockedState &&
      !isOwnPayslip &&
      canConfirm &&
      payslip.status === "PENDING_CONFIRM",
  );
  const canPayAction = Boolean(
    payslip &&
      !isPeriodLockedState &&
      canPay &&
      canPayPayslip(payslip.status, payslip.netPay),
  );
  const canMarkDebtAction = Boolean(
    payslip &&
      !isPeriodLockedState &&
      canPay &&
      canMarkPayslipDebt(payslip.status, payslip.netPay),
  );
  const canMarkNotPaidAction = Boolean(
    payslip &&
      !isPeriodLockedState &&
      canPay &&
      (payslip.status === "DRAFT" ||
        payslip.status === "PENDING_CONFIRM" ||
        payslip.status === "CONFIRMED"),
  );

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

  const approvedRewardTotals = useMemo(() => {
    if (!payslip) return { otherBonus: 0, otherDeduction: 0 };
    return resolveApprovedRewardPenaltyTotals(payslip, savedLineItems);
  }, [payslip, savedLineItems]);

  const previewTotals = useMemo(() => {
    if (!payslip) return null;
    return computePayslipLineItemsPreview(payslip, {
      otherBonus: sumReasonAmountLines(draftOtherBonusLines),
      otherDeduction: sumReasonAmountLines(draftOtherDeductionLines),
      advanceDeduction: sumAdvanceLines(draftAdvanceLines),
      approvedOtherBonus: approvedRewardTotals.otherBonus,
      approvedOtherDeduction: approvedRewardTotals.otherDeduction,
    });
  }, [
    payslip,
    draftOtherBonusLines,
    draftOtherDeductionLines,
    draftAdvanceLines,
    approvedRewardTotals.otherBonus,
    approvedRewardTotals.otherDeduction,
  ]);

  const isLineSectionDirty = (section: LineSectionKey): boolean => {
    if (section === "otherBonus") return isOtherBonusDirty;
    if (section === "otherDeduction") return isOtherDeductionDirty;
    return isAdvanceDirty;
  };

  const isScalarFieldDirty = useMemo(() => {
    if (!payslip || !editingField) return false;
    const origValue =
      editingField === "note"
        ? (payslip.note ?? "")
        : String(Math.round(payslip[editingField] ?? 0));
    const origReason = payslip.manualReasons?.[editingField] ?? "";
    return draftValue !== origValue || draftReason !== origReason;
  }, [payslip, editingField, draftValue, draftReason]);

  const hasUnsavedChanges = hasAnyLineItemsDirty || isScalarFieldDirty;

  const activeDirtyLabel = useMemo(() => {
    if (isOtherBonusDirty) return LINE_SECTION_LABELS.otherBonus;
    if (isOtherDeductionDirty) return LINE_SECTION_LABELS.otherDeduction;
    if (isAdvanceDirty) return LINE_SECTION_LABELS.advanceDeduction;
    if (editingField && isScalarFieldDirty) {
      return PAYSLIP_EDITABLE_FIELD_LABELS[editingField];
    }
    return null;
  }, [
    isOtherBonusDirty,
    isOtherDeductionDirty,
    isAdvanceDirty,
    editingField,
    isScalarFieldDirty,
  ]);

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
    if (!payslip || !canEditManual || isAnyActionPending) return;
    if (editingLineSection === section) return;
    if (editingLineSection && isLineSectionDirty(editingLineSection)) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${LINE_SECTION_LABELS[editingLineSection]} trước khi sửa mục khác.`,
      );
      return;
    }
    if (editingField && isScalarFieldDirty) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${PAYSLIP_EDITABLE_FIELD_LABELS[editingField]} trước khi sửa mục khác.`,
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
    if (!payslip || !canEditManual) return;
    if (actionLockRef.current || isAnyActionPending) return;

    if (!isLineSectionDirty(section)) {
      resetLineSection(section);
      setEditingLineSection(null);
      return;
    }

    let payload: ReplacePayslipLineItemsPayload;

    if (section === "otherBonus") {
      const check = validateReasonAmountLines(
        draftOtherBonusLines,
        PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_BONUS,
      );
      if (!check.ok) {
        setBonusLineError(check.error);
        setBonusRowErrors(check.rowErrors);
        return;
      }
      setBonusLineError(null);
      setBonusRowErrors({});
      const summary = formatReasonLinesAuditSummary(
        check.items,
        PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_BONUS,
      );
      payload = buildSingleTypeReplacePayload(
        "OTHER_BONUS",
        toReplaceReasonAmountEntries("OTHER_BONUS", check.items),
        summary,
      );
    } else if (section === "otherDeduction") {
      const check = validateReasonAmountLines(
        draftOtherDeductionLines,
        PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_PENALTY,
      );
      if (!check.ok) {
        setDeductionLineError(check.error);
        setDeductionRowErrors(check.rowErrors);
        return;
      }
      setDeductionLineError(null);
      setDeductionRowErrors({});
      const summary = formatReasonLinesAuditSummary(
        check.items,
        PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_PENALTY,
      );
      payload = buildSingleTypeReplacePayload(
        "OTHER_PENALTY",
        toReplaceReasonAmountEntries("OTHER_PENALTY", check.items),
        summary,
      );
    } else {
      const check = validateAdvanceLines(draftAdvanceLines);
      if (!check.ok) {
        setAdvanceLineError(check.error);
        setAdvanceRowErrors(check.rowErrors);
        return;
      }
      setAdvanceLineError(null);
      setAdvanceRowErrors({});
      const summary = formatAdvanceLinesAuditSummary(check.items);
      payload = buildSingleTypeReplacePayload(
        "SALARY_ADVANCE",
        toReplaceAdvanceEntries(check.items),
        summary,
      );
    }

    if (payload.items.length > MAX_LINE_ITEMS_PER_SAVE) {
      const limitMsg = `Chỉ được lưu tối đa ${MAX_LINE_ITEMS_PER_SAVE} dòng điều chỉnh trong một lần.`;
      if (section === "otherBonus") setBonusLineError(limitMsg);
      else if (section === "otherDeduction") setDeductionLineError(limitMsg);
      else setAdvanceLineError(limitMsg);
      return;
    }

    setConfirmError(null);
    setLineConflictError(null);
    actionLockRef.current = true;
    setSavingLineSection(section);

    replaceLineItemsMutation.mutate(
      {
        id: payslip.id,
        payload,
      },
      {
        onSuccess: (updated) => {
          const resolved = resolvePayslipLineItems(updated);
          lastLineSyncKeyRef.current = buildLineItemsSyncKey(updated);
          setSavedLineItems(resolved);
          if (section === "otherBonus") {
            setDraftOtherBonusLines(
              toEditableReasonAmountLines(resolved.otherBonusItems),
            );
            setBonusLineError(null);
            setBonusRowErrors({});
          } else if (section === "otherDeduction") {
            setDraftOtherDeductionLines(
              toEditableReasonAmountLines(resolved.otherDeductionItems),
            );
            setDeductionLineError(null);
            setDeductionRowErrors({});
          } else {
            setDraftAdvanceLines(
              toEditableAdvanceLines(resolved.advanceItems),
            );
            setAdvanceLineError(null);
            setAdvanceRowErrors({});
          }
          setEditingLineSection(null);
          toast.success(`Đã lưu ${LINE_SECTION_LABELS[section]}`);
          onUpdated?.(updated);
        },
        onError: (error) => {
          const status = getApiErrorStatus(error);
          const msg = sanitizeUiText(
            getPayslipErrorMessage(
              error,
              "Không thể lưu các khoản điều chỉnh trên phiếu lương.",
            ),
          );
          if (status === 409) {
            setLineConflictError(
              msg ||
                "Phiếu lương không còn ở trạng thái Dự tính hoặc kỳ chấm công đã khóa, không thể chỉnh sửa.",
            );
            if (/kỳ chấm công|đã khóa|locked/i.test(msg)) {
              setPeriodLockedByServer(true);
            }
            resetLineSection(section);
            setEditingLineSection(null);
            void detailQuery.refetch();
          } else if (status === 400 && msg) {
            if (section === "otherBonus") setBonusLineError(msg);
            else if (section === "otherDeduction") setDeductionLineError(msg);
            else setAdvanceLineError(msg);
          }
        },
        onSettled: () => {
          actionLockRef.current = false;
          setSavingLineSection(null);
        },
      },
    );
  };

  const startEdit = (field: PayslipEditableField) => {
    if (!payslip || !canEditManual || isAnyActionPending) return;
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
    setEditError(null);
    if (field === "note") {
      setDraftValue(payslip.note ?? "");
    } else {
      setDraftValue(String(Math.round(payslip[field] ?? 0)));
    }
    setDraftReason(payslip.manualReasons?.[field] ?? "");
  };

  const cancelEdit = () => {
    setEditingField(null);
    setDraftValue("");
    setDraftReason("");
    setEditError(null);
  };

  const handleConflictIf409 = (error: unknown): boolean => {
    if (getApiErrorStatus(error) !== 409) return false;
    const msg = sanitizeUiText(
      getPayslipErrorMessage(
        error,
        "Phiếu lương không còn ở trạng thái Dự tính hoặc kỳ chấm công đã khóa, không thể chỉnh sửa.",
      ),
    );
    setLineConflictError(
      msg ||
        "Phiếu lương không còn ở trạng thái Dự tính hoặc kỳ chấm công đã khóa, không thể chỉnh sửa.",
    );
    if (/kỳ chấm công|đã khóa|locked/i.test(msg)) {
      setPeriodLockedByServer(true);
    }
    void detailQuery.refetch();
    return true;
  };

  const commitEdit = (resetToAuto = false) => {
    if (!payslip || !editingField || !canEditManual) return;
    if (actionLockRef.current || isAnyActionPending) return;

    const trimmedReason = draftReason.trim();
    if (trimmedReason.length < 3) {
      setEditError("Vui lòng nhập lý do tối thiểu 3 ký tự.");
      return;
    }

    let value: number | string | null | undefined;
    if (!resetToAuto) {
      if (editingField === "note") {
        value = draftValue.trim();
      } else {
        const trimmedVal = draftValue.trim();
        const parsed = trimmedVal === "" ? 0 : Number(trimmedVal);
        if (editingField === "previousDebt") {
          if (
            !Number.isFinite(parsed) ||
            parsed < MIN_SIGNED_PREVIOUS_BALANCE ||
            parsed > MAX_SIGNED_PREVIOUS_BALANCE
          ) {
            setEditError(
              "Giá trị phải nằm trong khoảng -2.000.000.000 đến +2.000.000.000 (số âm = Nợ kỳ trước, số dương = Dư kỳ trước).",
            );
            return;
          }
        } else if (!Number.isFinite(parsed) || parsed < 0) {
          setEditError("Giá trị phải là số không âm hợp lệ.");
          return;
        }
        value = parsed;
      }
    }

    setEditError(null);
    setConfirmError(null);
    setLineConflictError(null);
    actionLockRef.current = true;

    const fieldLabel = PAYSLIP_EDITABLE_FIELD_LABELS[editingField];
    updateInputsMutation.mutate(
      {
        id: payslip.id,
        payload: {
          reason: trimmedReason,
          inputs: [
            resetToAuto
              ? { fieldKey: editingField, resetToAuto: true }
              : { fieldKey: editingField, value },
          ],
        },
      },
      {
        onSuccess: (updated) => {
          toast.success(
            resetToAuto
              ? `Đã đặt lại tự động ${fieldLabel}`
              : `Đã cập nhật ${fieldLabel}`,
          );
          onUpdated?.(updated);
          cancelEdit();
        },
        onError: (error) => {
          if (handleConflictIf409(error)) {
            cancelEdit();
          }
        },
        onSettled: () => {
          actionLockRef.current = false;
        },
      },
    );
  };

  const handleRecalculate = () => {
    if (!payslip || !canUpdate || isPeriodLockedState || payslip.status !== "DRAFT")
      return;
    if (actionLockRef.current || isAnyActionPending) return;
    if (hasUnsavedChanges) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${activeDirtyLabel ?? "đang sửa"} trước khi tính lại.`,
      );
      return;
    }
    setConfirmError(null);
    setLineConflictError(null);
    actionLockRef.current = true;
    recalculateMutation.mutate(
      { id: payslip.id },
      {
        onSuccess: (updated) => {
          onUpdated?.(updated);
        },
        onError: (error) => {
          handleConflictIf409(error);
        },
        onSettled: () => {
          actionLockRef.current = false;
        },
      },
    );
  };

  const handleConfirm = () => {
    if (!payslip || !canConfirm || payslip.status !== "DRAFT") return;
    if (actionLockRef.current || isAnyActionPending) return;
    if (hasUnsavedChanges) {
      toast.warning(
        `Vui lòng Lưu hoặc Hủy mục ${activeDirtyLabel ?? "đang sửa"} trước khi xác nhận.`,
      );
      return;
    }
    setConfirmError(null);
    actionLockRef.current = true;
    confirmMutation.mutate(
      { id: payslip.id },
      {
        onSuccess: (updated) => {
          onUpdated?.(updated);
        },
        onError: (error) => {
          const status = getApiErrorStatus(error);
          const msg = sanitizeUiText(
            getPayslipErrorMessage(error, "Không thể xác nhận công phiếu lương"),
          );
          if (status === 400 || msg.toLowerCase().includes("hồ sơ lương")) {
            setConfirmError(msg);
          }
        },
        onSettled: () => {
          actionLockRef.current = false;
        },
      },
    );
  };

  const openPayDialog = () => {
    if (!canPayAction) return;
    setPayDialogOpen(true);
  };

  const openReopenDialog = () => {
    if (!canReopen) return;
    setReopenDialogOpen(true);
  };

  const handleLifecycleUpdated = (updated: PayslipDetailResponse) => {
    onUpdated?.(updated);
  };

  const handleDownloadPdf = async () => {
    if (!payslip || downloadPdfMutation.isPending) return;
    try {
      const { blob, filename } = await downloadPdfMutation.mutateAsync({
        id: payslip.id,
        selfMode,
        disposition: "attachment",
      });
      triggerBlobDownload(blob, filename);
      toast.success(PAYROLL_MESSAGES.toasts.downloadPdfSuccess(filename));
    } catch {
      // Handled by useDownloadPayslipPdf onError toast
    }
  };

  const renderRow = (opts: {
    label: string;
    value: string;
    sublabel?: string;
    editableField?: PayslipEditableField;
    emphasis?: "normal" | "subtotal" | "deduction" | "bonus";
  }) => {
    if (!payslip) return null;
    const field = opts.editableField;
    const isEditing = Boolean(field && editingField === field);
    const reasonNote = field ? payslip.manualReasons?.[field] : undefined;
    const canResetField = Boolean(field && hasManualOverride(field));

    return (
      <div
        key={opts.label}
        className={cn(
          "border-b border-border/70 py-2.5 last:border-b-0",
          opts.emphasis === "subtotal" &&
            "my-1 rounded-lg border-b-0 bg-canvas/60 px-2.5",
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
                Lý do điều chỉnh: {sanitizeUiText(reasonNote)}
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
            {field && canEditManual && !isEditing ? (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 text-ink-muted hover:text-ink"
                disabled={isAnyActionPending}
                aria-label={`Sửa ${opts.label}`}
                title={`Chỉnh sửa ${opts.label}`}
                onClick={() => startEdit(field)}
              >
                <Pencil className="size-3.5" />
              </Button>
            ) : null}
          </div>
        </div>

        {isEditing && field ? (
          <div className="mt-2.5 space-y-2.5 rounded-xl border border-purple-200 bg-accent-purple/5 p-3">
            <div className="grid gap-2.5 sm:grid-cols-2">
              {field === "note" ? (
                <label className="space-y-1 sm:col-span-2">
                  <span className="text-xs font-medium text-ink">
                    Nội dung ghi chú
                  </span>
                  <Textarea
                    rows={2}
                    value={draftValue}
                    disabled={isAnyActionPending}
                    placeholder="Nhập ghi chú cho phiếu lương"
                    onChange={(event) => setDraftValue(event.target.value)}
                    aria-label="Nội dung ghi chú"
                  />
                </label>
              ) : (
                <label className="space-y-1">
                  <span className="text-xs font-medium text-ink">
                    Giá trị mới (VND)
                  </span>
                  <MoneyInput
                    value={draftValue}
                    allowNegative={field === "previousDebt"}
                    placeholder={
                      field === "previousDebt"
                        ? "-652.000 hoặc 450.000"
                        : undefined
                    }
                    disabled={isAnyActionPending}
                    onValueChange={(nextVal) => {
                      setDraftValue(nextVal);
                      if (editError) setEditError(null);
                    }}
                    aria-label={`Giá trị mới ${opts.label}`}
                  />
                  {field === "previousDebt" ? (
                    <p className="text-[11px] text-ink-subtle">
                      Số âm (-) = Nợ kỳ trước, số dương (+) = Dư kỳ trước.
                    </p>
                  ) : null}
                </label>
              )}
              <label
                className={cn(
                  "space-y-1",
                  field === "note" && "sm:col-span-2",
                )}
              >
                <span className="text-xs font-medium text-ink">
                  Lý do điều chỉnh * (tối thiểu 3 ký tự)
                </span>
                <Input
                  value={draftReason}
                  disabled={isAnyActionPending}
                  placeholder="Ví dụ: Điều chỉnh theo xác nhận quản lý"
                  onChange={(event) => {
                    setDraftReason(event.target.value);
                    if (editError) setEditError(null);
                  }}
                  aria-label={`Lý do điều chỉnh ${opts.label}`}
                />
              </label>
            </div>
            {editError ? (
              <p className="text-xs font-medium text-red-600">{editError}</p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                {canResetField ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={isAnyActionPending}
                    onClick={() => commitEdit(true)}
                  >
                    {updateInputsMutation.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Undo2 className="size-3.5" />
                    )}
                    Đặt lại
                  </Button>
                ) : null}
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={isAnyActionPending}
                  onClick={cancelEdit}
                >
                  <X className="size-3.5" /> Hủy
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={isAnyActionPending}
                  onClick={() => commitEdit(false)}
                >
                  {updateInputsMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Check className="size-3.5" />
                  )}
                  Lưu
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  const hasBothProbationAndOfficial = Boolean(
    payslip && payslip.probationDays > 0 && payslip.officialDays > 0,
  );
  const hasOnlyProbation = Boolean(
    payslip && payslip.probationDays > 0 && payslip.officialDays === 0,
  );
  const displayedNetPay = previewTotals?.netPay ?? payslip?.netPay ?? 0;
  const holidayBonus = getPayslipHolidayBonus(payslip);
  const earlyLeavePenalty = getPayslipEarlyLeavePenalty(payslip);
  const earlyLeaveMinutes = getPayslipEarlyLeaveMinutes(payslip);
  const socialInsuranceEmployerAmount =
    getPayslipSocialInsuranceEmployerAmount(payslip);
  const isNegativeNet = Boolean(payslip && displayedNetPay < 0);

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      if (isAnyActionPending) return;
      if (hasUnsavedChanges) {
        setUnsavedClosePromptOpen(true);
        return;
      }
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
          {!payslip && detailQuery.isLoading ? (
            <div className="space-y-4">
              <div className="pr-10">
                <DialogTitle className="!text-lg sm:!text-xl">
                  Chi tiết phiếu lương
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Đang tải dữ liệu chi tiết phiếu lương từ máy chủ
                </DialogDescription>
                <p className="mt-1 text-sm text-ink-muted">
                  Đang tải thông tin phiếu lương...
                </p>
              </div>
              <Skeleton className="h-24 w-full rounded-xl" />
              <Skeleton className="h-44 w-full rounded-xl" />
              <Skeleton className="h-36 w-full rounded-xl" />
            </div>
          ) : !payslip && detailQuery.isError ? (
            <div className="space-y-4">
              <div className="pr-10">
                <DialogTitle className="!text-lg sm:!text-xl">
                  Không tải được phiếu lương
                </DialogTitle>
                <DialogDescription className="sr-only">
                  Lỗi tải dữ liệu chi tiết phiếu lương
                </DialogDescription>
              </div>
              <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900">
                <div className="flex items-start gap-2.5">
                  <AlertCircle
                    className="mt-0.5 size-4 shrink-0 text-red-600"
                    aria-hidden="true"
                  />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      Đã xảy ra lỗi khi tải phiếu lương
                    </p>
                    <p className="text-xs text-red-800">
                      {sanitizeUiText(
                        getPayslipErrorMessage(
                          detailQuery.error,
                          "Máy chủ không trả về được dữ liệu phiếu lương.",
                        ),
                      )}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => onOpenChange(false)}
                  >
                    Đóng
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => void detailQuery.refetch()}
                  >
                    <RefreshCw className="size-3.5" /> Thử lại
                  </Button>
                </div>
              </div>
            </div>
          ) : payslip ? (
            <>
              <div className="pr-10">
                <div className="flex flex-wrap items-center gap-2">
                  <DialogTitle className="!text-lg sm:!text-xl">
                    Phiếu lương {payslip.idLabel}
                  </DialogTitle>
                  <PayslipStatusBadge
                    status={payslip.status}
                    confirmedOnBehalf={payslip.confirmedOnBehalf}
                    autoConfirmed={payslip.autoConfirmed}
                    isPartialPayment={payslip.isPartialPayment}
                  />
                  {payslip.disputeStatus ? (
                    <PayslipDisputeStatusBadge status={payslip.disputeStatus} />
                  ) : null}
                  {isPeriodLockedState ? (
                    <Badge tone="red">
                      <Lock className="size-3" aria-hidden="true" />
                      {PAYROLL_MESSAGES.badges.periodLocked}
                    </Badge>
                  ) : null}
                  {payslip.needsRecalc ? (
                    <Badge tone="amber">
                      {PAYROLL_MESSAGES.badges.needsRecalc}
                    </Badge>
                  ) : null}
                </div>
                <DialogDescription className="sr-only">
                  Chi tiết phiếu lương {payslip.idLabel} của {payslip.fullName}{" "}
                  kỳ {payslip.payrollMonth}
                </DialogDescription>
                <p className="mt-1 text-sm text-ink-muted">
                  {[
                    payslip.fullName,
                    payslip.employeeNo,
                    payslip.branchName,
                    formatPayrollMonthLabel(payslip.payrollMonth),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {payslip.departmentName || payslip.positionTitle ? (
                  <p className="mt-0.5 text-xs text-ink-subtle">
                    {[payslip.departmentName, payslip.positionTitle]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
              </div>

              {/* Thanh thao tác nhanh */}
              <div className="mt-3 flex flex-wrap items-center gap-2 border-y border-border py-2.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-10 sm:min-h-9"
                  disabled={isAnyActionPending || downloadPdfMutation.isPending}
                  onClick={() => void handleDownloadPdf()}
                >
                  {downloadPdfMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}{" "}
                  {PAYROLL_MESSAGES.actions.downloadPdf}
                </Button>

                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-10 sm:min-h-9"
                  disabled={isAnyActionPending}
                  onClick={() => setPrintOpen(true)}
                >
                  <Printer className="size-3.5" />{" "}
                  {PAYROLL_MESSAGES.actions.printSlip}
                </Button>

                {canUpdate && !isPeriodLockedState && payslip.status === "DRAFT" ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-9"
                      disabled={isAnyActionPending}
                      onClick={handleRecalculate}
                    >
                      {recalculateMutation.isPending ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="size-3.5" />
                      )}
                      {PAYROLL_MESSAGES.actions.recalculate}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-9"
                      disabled={isAnyActionPending}
                      onClick={() => setAdvanceDialogOpen(true)}
                    >
                      <Banknote className="size-3.5" />{" "}
                      {PAYROLL_MESSAGES.actions.advance}
                    </Button>
                  </>
                ) : null}

                {canConfirm && !isPeriodLockedState && payslip.status === "DRAFT" ? (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-9"
                    disabled={isAnyActionPending}
                    onClick={handleConfirm}
                  >
                    {confirmMutation.isPending ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <CheckCircle2 className="size-3.5" />
                    )}
                    {PAYROLL_MESSAGES.actions.confirm}
                  </Button>
                ) : null}

                {canEmployeeSelfAction ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-9"
                      disabled={isAnyActionPending}
                      onClick={() => setEmployeeConfirmMode("self")}
                    >
                      <CheckCircle2 className="size-3.5" />{" "}
                      {PAYROLL_MESSAGES.actions.confirmSelf}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-10 sm:min-h-9"
                      disabled={isAnyActionPending}
                      onClick={() => setFeedbackDialogOpen(true)}
                    >
                      <MessageSquareWarning className="size-3.5" />{" "}
                      {PAYROLL_MESSAGES.actions.dispute}
                    </Button>
                  </>
                ) : null}

                {canManagerConfirmOnBehalf ? (
                  <>
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10 sm:min-h-9"
                      disabled={isAnyActionPending}
                      onClick={() => setEmployeeConfirmMode("onBehalf")}
                    >
                      <UserCheck className="size-3.5" />{" "}
                      {PAYROLL_MESSAGES.actions.confirmOnBehalf}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-10 sm:min-h-9"
                      disabled={isAnyActionPending}
                      onClick={() => setFeedbackDialogOpen(true)}
                    >
                      <MessageSquareWarning className="size-3.5" />{" "}
                      {PAYROLL_MESSAGES.actions.dispute}
                    </Button>
                  </>
                ) : null}

                {canPayAction ? (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-9"
                    disabled={isAnyActionPending}
                    onClick={openPayDialog}
                  >
                    <CreditCard className="size-3.5" />{" "}
                    {PAYROLL_MESSAGES.actions.pay}
                  </Button>
                ) : null}

                {canMarkDebtAction ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="min-h-9"
                    disabled={isAnyActionPending}
                    onClick={() => setMarkDebtDialogOpen(true)}
                  >
                    <ReceiptText className="size-3.5" />{" "}
                    {PAYROLL_MESSAGES.actions.markDebt}
                  </Button>
                ) : null}

                {canMarkNotPaidAction ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="min-h-9 text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                    disabled={isAnyActionPending}
                    onClick={() => setMarkNotPaidDialogOpen(true)}
                  >
                    <Ban className="size-3.5" />{" "}
                    {PAYROLL_MESSAGES.actions.markNotPaid}
                  </Button>
                ) : null}

                {canReopen ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="min-h-9"
                    disabled={isAnyActionPending}
                    onClick={openReopenDialog}
                  >
                    <RotateCcw className="size-3.5" />{" "}
                    {PAYROLL_MESSAGES.actions.reopen}
                  </Button>
                ) : null}
              </div>

              {/* Thông tin hạn tự xác nhận & nhắc xác nhận (Chặng 3c) */}
              {payslip.status === "PENDING_CONFIRM" &&
              (payslip.autoConfirmDueAt ||
                (payslip.confirmReminderCount ?? 0) > 0) ? (
                <div className="mt-3 space-y-1.5 rounded-xl border border-cyan-200 bg-cyan-50/70 p-3 text-xs text-cyan-950">
                  {(() => {
                    const countdown = getAutoConfirmCountdown(
                      payslip.autoConfirmDueAt,
                    );
                    return countdown ? (
                      <div className="flex items-start gap-2">
                        <Clock
                          className="mt-0.5 size-4 shrink-0 text-cyan-700"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {PAYROLL_MESSAGES.detailStatus.autoConfirmDeadline(
                              formatPayslipDateTime(
                                payslip.autoConfirmDueAt,
                                payslip.companyInfo?.timezone,
                              ),
                              countdown.shortLabel,
                            )}
                          </p>
                          {isActiveDisputeStatus(payslip.disputeStatus) ? (
                            <p className="mt-0.5 text-amber-800">
                              {PAYROLL_MESSAGES.detailStatus.autoConfirmPausedDispute}
                            </p>
                          ) : null}
                        </div>
                      </div>
                    ) : null;
                  })()}
                  {(payslip.confirmReminderCount ?? 0) > 0 ? (
                    <div className="flex items-center gap-2 text-cyan-900">
                      <BellRing
                        className="size-3.5 shrink-0 text-cyan-700"
                        aria-hidden="true"
                      />
                      <span>
                        {PAYROLL_MESSAGES.detailStatus.remindedSummary(
                          payslip.confirmReminderCount ?? 0,
                          formatPayslipDateTime(
                            payslip.lastConfirmReminderAt,
                            payslip.companyInfo?.timezone,
                          ),
                        )}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Phản hồi gần nhất từ nhân viên/quản lý */}
              {payslip.feedbackNote ? (
                <div className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
                  <MessageSquareWarning
                    className="mt-0.5 size-4 shrink-0 text-amber-600"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="font-semibold">
                      {PAYROLL_MESSAGES.detailStatus.feedbackBannerTitle}
                      {payslip.feedbackByName || payslip.feedbackAt
                        ? ` · ${PAYROLL_MESSAGES.detailStatus.feedbackMeta(
                            payslip.feedbackByName || "",
                            formatPayslipDateTime(
                              payslip.feedbackAt,
                              payslip.companyInfo?.timezone,
                            ),
                          )}`
                        : ""}
                    </p>
                    <p className="mt-0.5 text-amber-900">
                      {sanitizeUiText(payslip.feedbackNote)}
                    </p>
                  </div>
                </div>
              ) : null}

              {/* Cảnh báo lỗi xung đột / khóa kỳ (409 Conflict) */}
              {lineConflictError ? (
                <div
                  role="alert"
                  className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle
                      className="mt-0.5 size-4 shrink-0 text-amber-600"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold">
                        Không thể lưu thay đổi phiếu lương
                      </p>
                      <p className="mt-0.5 text-amber-900">
                        {lineConflictError}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Đóng thông báo xung đột"
                    onClick={() => setLineConflictError(null)}
                    className="rounded p-0.5 text-amber-800 hover:bg-amber-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : null}

              {/* Cảnh báo lỗi xác nhận công (ví dụ 400 thiếu hồ sơ lương) */}
              {confirmError ? (
                <div
                  role="alert"
                  className="mt-3 flex items-start justify-between gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-xs text-red-900"
                >
                  <div className="flex items-start gap-2">
                    <AlertCircle
                      className="mt-0.5 size-4 shrink-0 text-red-600"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold">
                        Không thể xác nhận công phiếu lương
                      </p>
                      <p className="mt-0.5 text-red-800">{confirmError}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label="Đóng thông báo lỗi"
                    onClick={() => setConfirmError(null)}
                    className="rounded p-0.5 text-red-700 hover:bg-red-100"
                  >
                    <X className="size-3.5" />
                  </button>
                </div>
              ) : null}

              {/* Cảnh báo hệ thống (warnings / recalcError) */}
              {payslip.warnings.length > 0 || payslip.recalcError ? (
                <section className="mt-3 space-y-2">
                  {payslip.recalcError ? (
                    <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50/80 px-3 py-2 text-xs text-red-900">
                      <AlertCircle
                        className="mt-0.5 size-3.5 shrink-0 text-red-600"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-semibold">
                          Lỗi đồng bộ tính lại:{" "}
                        </span>
                        <span>{sanitizeUiText(payslip.recalcError)}</span>
                      </div>
                    </div>
                  ) : null}
                  {payslip.warnings.map((warning, idx) => {
                    const meta = WARNING_META[warning.code];
                    return (
                      <div
                        key={`${warning.code}-${idx}`}
                        className={cn(
                          "flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3 py-2 text-xs",
                          getWarningToneClasses(warning),
                        )}
                      >
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <AlertTriangle
                            className="mt-0.5 size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <span className="font-semibold">
                              {meta?.label ?? "Lưu ý"}:
                            </span>{" "}
                            <span>{sanitizeUiText(warning.message)}</span>
                            {warning.dates && warning.dates.length > 0 ? (
                              <p className="mt-0.5 opacity-80">
                                Ngày liên quan:{" "}
                                {warning.dates
                                  .slice(0, 6)
                                  .map((d) => formatVnDate(d))
                                  .join(", ")}
                                {warning.dates.length > 6
                                  ? ` (+${warning.dates.length - 6} ngày)`
                                  : ""}
                              </p>
                            ) : null}
                          </div>
                        </div>
                        {typeof warning.count === "number" &&
                        warning.count > 0 ? (
                          <Badge tone={meta?.tone ?? "amber"}>
                            {warning.count}
                          </Badge>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              ) : null}

              <div className="mt-4 space-y-4">
                {/* 1. Thông tin chung & Công */}
                <section className="rounded-xl border border-border bg-canvas/40 p-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    Thông tin &amp; công tháng
                  </h3>
                  <dl className="mt-2.5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">ID lương</dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                        {payslip.idLabel}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">Loại hình</dt>
                      <dd className="mt-0.5 text-sm font-semibold text-ink">
                        {payslip.employmentKind === "FULL_TIME"
                          ? "Full-time"
                          : "Part-time"}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">Giờ / công</dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                        {formatHours(payslip.hoursPerWorkUnit)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">Tổng giờ</dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                        {formatHours(payslip.totalHours)}
                        {payslip.overtimeHours > 0 ? (
                          <span className="block text-[11px] font-normal text-ink-subtle">
                            OT: {formatHours(payslip.overtimeHours)}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">
                        Công tiêu chuẩn
                      </dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                        {formatPayrollNumber(payslip.standardWorkUnits)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-border/60 bg-card p-2.5">
                      <dt className="text-xs text-ink-muted">Công thực tế</dt>
                      <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                        {formatPayrollNumber(payslip.actualWorkUnits)}
                      </dd>
                    </div>
                    {hasBothProbationAndOfficial ? (
                      <>
                        <div className="rounded-lg border border-border/60 bg-card p-2.5">
                          <dt className="text-xs text-ink-muted">
                            Ngày thử việc
                          </dt>
                          <dd className="mt-0.5 text-sm font-semibold tabular-nums text-amber-700">
                            {payslip.probationDays} ngày (
                            {formatPayrollNumber(payslip.probationWorkUnits)}{" "}
                            công)
                          </dd>
                        </div>
                        <div className="rounded-lg border border-border/60 bg-card p-2.5">
                          <dt className="text-xs text-ink-muted">
                            Ngày chính thức
                          </dt>
                          <dd className="mt-0.5 text-sm font-semibold tabular-nums text-emerald-700">
                            {payslip.officialDays} ngày (
                            {formatPayrollNumber(payslip.officialWorkUnits)}{" "}
                            công)
                          </dd>
                        </div>
                      </>
                    ) : hasOnlyProbation ? (
                      <div className="rounded-lg border border-border/60 bg-card p-2.5 sm:col-span-2">
                        <dt className="text-xs text-ink-muted">Ngày làm</dt>
                        <dd className="mt-0.5 text-sm font-semibold tabular-nums text-amber-700">
                          {payslip.probationDays} ngày thử việc (
                          {formatPayrollNumber(payslip.probationWorkUnits)} công)
                        </dd>
                      </div>
                    ) : (
                      <div className="rounded-lg border border-border/60 bg-card p-2.5 sm:col-span-2">
                        <dt className="text-xs text-ink-muted">Ngày làm</dt>
                        <dd className="mt-0.5 text-sm font-semibold tabular-nums text-ink">
                          {payslip.officialDays} ngày chính thức
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>

                {/* 2. Lương thử việc & Lương chính thức */}
                {hasBothProbationAndOfficial ? (
                  <section className="grid gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
                      <span className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                        Lương thử việc (
                        {formatPayrollNumber(payslip.probationRate)}%)
                      </span>
                      <p className="mt-1.5 text-lg font-bold tabular-nums text-ink">
                        {formatVnd(payslip.probationPay)}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        Ngày thử việc: {payslip.probationDays} ngày ·{" "}
                        {formatPayrollNumber(payslip.probationWorkUnits)} công ·{" "}
                        {formatHours(payslip.probationHours)}
                      </p>
                    </div>
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                      <span className="text-xs font-semibold uppercase tracking-wide text-emerald-900">
                        Lương CB (chính thức 100%)
                      </span>
                      <p className="mt-1.5 text-lg font-bold tabular-nums text-ink">
                        {formatVnd(payslip.officialPay)}
                      </p>
                      <p className="mt-0.5 text-xs text-ink-muted">
                        Ngày chính thức: {payslip.officialDays} ngày ·{" "}
                        {formatPayrollNumber(payslip.officialWorkUnits)} công ·{" "}
                        {formatHours(payslip.officialHours)}
                      </p>
                    </div>
                  </section>
                ) : hasOnlyProbation ? (
                  <section className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5">
                    <span className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                      Lương thử việc ({formatPayrollNumber(payslip.probationRate)}
                      %)
                    </span>
                    <p className="mt-1.5 text-lg font-bold tabular-nums text-ink">
                      {formatVnd(payslip.probationPay)}
                    </p>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Ngày thử việc: {payslip.probationDays} ngày ·{" "}
                      {formatPayrollNumber(payslip.probationWorkUnits)} công ·{" "}
                      {formatHours(payslip.probationHours)}
                    </p>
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
                      sublabel: `${formatVnd(payslip.hourlyRate)}/giờ × ${formatHours(payslip.hoursPerWorkUnit)} × ${formatPayrollNumber(payslip.standardWorkUnits)} công`,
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

                  {payslip.segments.length > 0 ? (
                    <div className="mt-3 border-t border-border pt-3">
                      <p className="text-xs font-semibold text-ink">
                        Chi tiết các đoạn mức lương trong tháng (
                        {payslip.segments.length})
                      </p>
                      <div className="mt-2 overflow-x-auto rounded-lg border border-border">
                        <table className="w-full min-w-[480px] border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-border bg-canvas/60 text-left text-ink-subtle">
                              <th className="px-2.5 py-2 font-medium">
                                Khoảng ngày
                              </th>
                              <th className="px-2.5 py-2 font-medium">
                                Loại / Tỷ lệ
                              </th>
                              <th className="px-2.5 py-2 text-right font-medium">
                                Mức (1)+(2)+(3)
                              </th>
                              <th className="px-2.5 py-2 text-right font-medium">
                                Số công
                              </th>
                              <th className="px-2.5 py-2 text-right font-medium">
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
                                      Thử việc{" "}
                                      {formatPayrollNumber(seg.probationRate)}%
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

                {/* 4. Chuyên cần */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                        Chuyên cần
                      </h3>
                      {payslip.attendanceDetail ? (
                        <Badge
                          tone={
                            payslip.attendanceDetail.achieved ? "mint" : "red"
                          }
                        >
                          {payslip.attendanceDetail.achieved
                            ? "Đạt chuyên cần"
                            : "Chưa đạt chuyên cần"}
                          :{" "}
                          {formatPayrollNumber(
                            payslip.attendanceDetail.actualValue,
                          )}
                          /
                          {formatPayrollNumber(
                            payslip.attendanceDetail.targetValue,
                          )}{" "}
                          {payslip.attendanceDetail.unit}
                        </Badge>
                      ) : null}
                    </div>
                  </div>
                  {payslip.attendanceDetail ? (
                    <div className="mt-2 space-y-1 text-xs text-ink-muted">
                      <p>{sanitizeUiText(payslip.attendanceDetail.reason)}</p>
                      {payslip.attendanceDetail.missedScheduledWeekendDates
                        .length > 0 ? (
                        <p className="text-rose-700">
                          Ngày cuối tuần nghỉ có lịch:{" "}
                          {payslip.attendanceDetail.missedScheduledWeekendDates
                            .map((d) => formatVnDate(d))
                            .join(", ")}
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <p className="mt-2 text-xs text-ink-muted">
                      Chưa có thông tin chi tiết xét chuyên cần.
                    </p>
                  )}
                  <div className="mt-2 border-t border-border/60 pt-1">
                    {renderRow({
                      label: "Tiền thưởng chuyên cần",
                      value: formatVnd(payslip.attendanceBonus),
                      editableField: "attendanceBonus",
                      emphasis:
                        payslip.attendanceBonus > 0 ? "bonus" : "normal",
                    })}
                  </div>
                </section>

                {/* 5. Thưởng & Doanh số */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                    Thưởng &amp; doanh số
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
                    {holidayBonus > 0
                      ? renderRow({
                          label: HOLIDAY_BONUS_LINE_LABEL,
                          value: formatVnd(holidayBonus),
                          emphasis: "bonus",
                        })
                      : null}
                    <ReasonAmountLineListBlock
                      title={PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_BONUS}
                      totalLabel="Tổng thưởng khác"
                      tone="bonus"
                      items={draftOtherBonusLines}
                      approvedBaseAmount={approvedRewardTotals.otherBonus}
                      editable={canEditManual}
                      isEditing={editingLineSection === "otherBonus"}
                      disabled={isAnyActionPending}
                      dirty={isOtherBonusDirty}
                      saving={
                        replaceLineItemsMutation.isPending &&
                        savingLineSection === "otherBonus"
                      }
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
                      label: "Tổng Lương + Thưởng",
                      value: formatVnd(
                        previewTotals?.grossTotal ?? payslip.grossTotal,
                      ),
                      emphasis: "subtotal",
                    })}
                  </div>
                </section>

                {/* 6. Phạt, khấu trừ & Nợ/Dư kỳ trước */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      Phạt, khấu trừ &amp; Nợ/Dư kỳ trước
                    </h3>
                    {payslip.gracePoolSummary?.mode === "MONTHLY_POOL" ? (
                      <Badge tone="cyan" className="tabular-nums">
                        Ân hạn tháng: đã dùng{" "}
                        {payslip.gracePoolSummary.usedMinutes}/
                        {payslip.gracePoolSummary.poolMinutes} phút
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-2">
                    {renderRow({
                      label: `Phạt đi muộn (${payslip.lateMinutes} phút)`,
                      value: formatVnd(payslip.latePenalty),
                      emphasis:
                        payslip.latePenalty > 0 ? "deduction" : "normal",
                    })}
                    {earlyLeavePenalty > 0
                      ? renderRow({
                          label:
                            earlyLeaveMinutes > 0
                              ? `${EARLY_LEAVE_PENALTY_LINE_LABEL} (${earlyLeaveMinutes} phút)`
                              : EARLY_LEAVE_PENALTY_LINE_LABEL,
                          value: formatVnd(earlyLeavePenalty),
                          emphasis: "deduction",
                        })
                      : null}
                    {renderRow({
                      label:
                        payslip.missingPunchCount > 0
                          ? `Quên chấm công (${payslip.missingPunchCount} lần)`
                          : "Quên chấm công",
                      value: formatVnd(payslip.missingPunchPenalty),
                      emphasis:
                        payslip.missingPunchPenalty > 0
                          ? "deduction"
                          : "normal",
                    })}
                    {renderRow({
                      label: "Phạt công việc",
                      value: formatVnd(payslip.workPenalty),
                      emphasis:
                        payslip.workPenalty > 0 ? "deduction" : "normal",
                    })}
                    {renderRow({
                      label: "Đền công việc",
                      value: formatVnd(payslip.workCompensationPenalty),
                      emphasis:
                        payslip.workCompensationPenalty > 0
                          ? "deduction"
                          : "normal",
                    })}
                    {renderRow({
                      label: "Trừ BHXH",
                      sublabel: payslip.socialInsuranceApplies
                        ? `${formatPayrollNumber(payslip.socialInsuranceRate)}% × Lương BHXH ${formatVnd(payslip.socialInsuranceSalary)}`
                        : "Không đóng BHXH",
                      value: formatVnd(payslip.socialInsuranceDeduction),
                      emphasis:
                        payslip.socialInsuranceDeduction > 0
                          ? "deduction"
                          : "normal",
                    })}
                    {socialInsuranceEmployerAmount > 0 ? (
                      <div className="flex items-center justify-between gap-2 border-b border-border/60 py-1.5 text-xs text-ink-muted">
                        <span>
                          BHXH doanh nghiệp đóng (thống kê, không trừ lương)
                        </span>
                        <span className="shrink-0 font-medium tabular-nums text-ink-muted">
                          {formatVnd(socialInsuranceEmployerAmount)}
                        </span>
                      </div>
                    ) : null}
                    <ReasonAmountLineListBlock
                      title={PAYSLIP_LINE_ITEM_TYPE_LABELS.OTHER_PENALTY}
                      totalLabel="Tổng phạt khác"
                      tone="deduction"
                      items={draftOtherDeductionLines}
                      approvedBaseAmount={approvedRewardTotals.otherDeduction}
                      editable={canEditManual}
                      isEditing={editingLineSection === "otherDeduction"}
                      disabled={isAnyActionPending}
                      dirty={isOtherDeductionDirty}
                      saving={
                        replaceLineItemsMutation.isPending &&
                        savingLineSection === "otherDeduction"
                      }
                      previewNetPay={displayedNetPay}
                      error={deductionLineError}
                      rowErrors={deductionRowErrors}
                      reasonPlaceholder="Ví dụ: Bồi hoàn dụng cụ làm hỏng"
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
                      title={PAYSLIP_LINE_ITEM_TYPE_LABELS.SALARY_ADVANCE}
                      totalLabel="Tổng tạm ứng"
                      items={draftAdvanceLines}
                      editable={canEditManual}
                      isEditing={editingLineSection === "advanceDeduction"}
                      disabled={isAnyActionPending}
                      dirty={isAdvanceDirty}
                      saving={
                        replaceLineItemsMutation.isPending &&
                        savingLineSection === "advanceDeduction"
                      }
                      previewNetPay={displayedNetPay}
                      error={advanceLineError}
                      rowErrors={advanceRowErrors}
                      emptyText="Chưa có lần tạm ứng nào."
                      onStartEdit={() => startLineEdit("advanceDeduction")}
                      onCreateSalaryAdvance={
                        canEditManual
                          ? () => setAdvanceDialogOpen(true)
                          : undefined
                      }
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
                    {(() => {
                      const signedPreviousBalance =
                        payslip.previousBalance ?? payslip.previousDebt;
                      return renderRow({
                        label: PAYSLIP_EDITABLE_FIELD_LABELS.previousDebt,
                        sublabel:
                          signedPreviousBalance < 0
                            ? "Nợ kỳ trước (khấu trừ vào thực nhận)"
                            : signedPreviousBalance > 0
                              ? "Dư kỳ trước (cộng thêm vào thực nhận)"
                              : undefined,
                        value: formatSignedVnd(signedPreviousBalance),
                        editableField: "previousDebt",
                        emphasis:
                          signedPreviousBalance < 0
                            ? "deduction"
                            : signedPreviousBalance > 0
                              ? "bonus"
                              : "normal",
                      });
                    })()}
                    {renderRow({
                      label: "Tổng phạt & khấu trừ",
                      value: formatVnd(
                        previewTotals?.totalDeductions ??
                          payslip.totalDeductions,
                      ),
                      emphasis: "subtotal",
                    })}
                  </div>
                </section>

                {/* 7. Danh sách thưởng phạt đã duyệt */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      Thưởng phạt đã duyệt qua lương (
                      {payslip.rewardPenalties.length})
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
                      {payslip.rewardPenalties.map((item) => {
                        const targetHref =
                          item.href ||
                          `/dashboard/thuong-phat/${item.slipId || item.id}`;
                        return (
                          <li
                            key={item.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={targetHref}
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
                                item.isBonus
                                  ? "text-emerald-700"
                                  : "text-rose-700",
                              )}
                            >
                              {item.isBonus ? "+" : "-"}
                              {formatVnd(item.amount)}
                            </span>
                          </li>
                        );
                      })}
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
                        {hasAnyLineItemsDirty
                          ? "Thực nhận (xem trước)"
                          : "Thực nhận"}
                      </span>
                      {hasAnyLineItemsDirty ? (
                        <Badge tone="purple">Chưa lưu</Badge>
                      ) : null}
                      {isNegativeNet ? (
                        <Badge tone="red">
                          <AlertTriangle
                            className="size-3.5"
                            aria-hidden="true"
                          />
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
                      Thực nhận hiện tại: {formatVnd(payslip.netPay)} → xem
                      trước: {formatVnd(displayedNetPay)}
                    </p>
                  ) : null}
                  {payslip.status === "CONFIRMED" ? (
                    <p className="mt-1.5 text-xs text-cyan-900">
                      {payslip.confirmedOnBehalf
                        ? PAYROLL_MESSAGES.detailStatus.confirmedOnBehalf(
                            payslip.confirmedByName ||
                              PAYROLL_MESSAGES.history.systemActor,
                            formatPayslipDateTime(
                              payslip.confirmedAt,
                              payslip.companyInfo?.timezone,
                            ),
                            payslip.confirmReason,
                          )
                        : payslip.autoConfirmed
                          ? PAYROLL_MESSAGES.detailStatus.confirmedAuto(
                              formatPayslipDateTime(
                                payslip.confirmedAt,
                                payslip.companyInfo?.timezone,
                              ),
                            )
                          : PAYROLL_MESSAGES.detailStatus.confirmedSelf(
                              payslip.confirmedByName || payslip.fullName,
                              formatPayslipDateTime(
                                payslip.confirmedAt,
                                payslip.companyInfo?.timezone,
                              ),
                            )}
                    </p>
                  ) : null}
                  {payslip.status === "PAID" &&
                  payslip.paidAmount !== null &&
                  payslip.paidAmount !== undefined ? (
                    <p className="mt-1.5 text-xs text-ink-muted">
                      {PAYROLL_MESSAGES.detailStatus.paidSummary(
                        formatVnd(payslip.paidAmount),
                        payslip.paymentMethod
                          ? PAYMENT_METHOD_LABELS[payslip.paymentMethod]
                          : "",
                        formatPayslipDateTime(
                          payslip.paidAt,
                          payslip.companyInfo?.timezone,
                        ),
                        payslip.paidByName || "",
                      )}
                    </p>
                  ) : null}
                  {payslip.status === "DEBT" ? (
                    <p className="mt-1.5 text-xs font-medium text-orange-900">
                      {payslip.isPartialPayment
                        ? PAYROLL_MESSAGES.detailStatus.partialDebtSummary(
                            formatVnd(payslip.paidAmount ?? 0),
                            formatVnd(Math.abs(payslip.remainingDebtAmount)),
                            payslip.paymentMethod
                              ? PAYMENT_METHOD_LABELS[payslip.paymentMethod]
                              : "",
                          )
                        : payslip.remainingDebtAmount < 0
                          ? PAYROLL_MESSAGES.detailStatus.negativeDebtSummary(
                              formatVnd(Math.abs(payslip.remainingDebtAmount)),
                            )
                          : PAYROLL_MESSAGES.detailStatus.unpaidDebtSummary(
                              formatVnd(Math.abs(payslip.remainingDebtAmount)),
                            )}
                      {payslip.debtNote ? ` · ${payslip.debtNote}` : ""}
                    </p>
                  ) : null}
                  {payslip.status === "NOT_PAID" ? (
                    <p className="mt-1.5 text-xs font-medium text-red-900">
                      {PAYROLL_MESSAGES.detailStatus.notPaidSummary(
                        payslip.notPaidReason || PAYROLL_MESSAGES.table.dash,
                        payslip.notPaidByName || "",
                        formatPayslipDateTime(
                          payslip.notPaidAt,
                          payslip.companyInfo?.timezone,
                        ),
                      )}
                    </p>
                  ) : null}
                  {payslip.timesheetConfirmedAt ? (
                    <p className="mt-1 text-xs text-ink-subtle">
                      Chốt phiếu lúc{" "}
                      {formatPayslipDateTime(
                        payslip.timesheetConfirmedAt,
                        payslip.companyInfo?.timezone,
                      )}
                      {payslip.timesheetConfirmedByName
                        ? ` bởi ${payslip.timesheetConfirmedByName}`
                        : ""}
                    </p>
                  ) : null}
                </section>

                {/* 8B. Tài khoản nhận lương & Tạm ứng cá nhân */}
                {payslip.bankInfo?.bankName ||
                payslip.bankInfo?.bankAccount ||
                (selfMode &&
                  payslip.personalAdvanceSummary &&
                  (payslip.personalAdvanceSummary.totalAdvanced > 0 ||
                    payslip.personalAdvanceSummary.carryOverDebt !== 0)) ? (
                  <section className="grid gap-3 sm:grid-cols-2">
                    {payslip.bankInfo?.bankName ||
                    payslip.bankInfo?.bankAccount ? (
                      <div className="rounded-xl border border-border bg-card p-3.5 text-xs">
                        <h3 className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-ink-subtle">
                          <Landmark className="size-3.5" aria-hidden="true" />
                          {PAYROLL_MESSAGES.detailStatus.bankInfoTitle}
                        </h3>
                        <p className="mt-1.5 font-medium text-ink">
                          {payslip.bankInfo.bankName ||
                            PAYROLL_MESSAGES.table.dash}
                        </p>
                        <p className="mt-0.5 tabular-nums text-ink-muted">
                          {payslip.bankInfo.bankAccount ||
                            PAYROLL_MESSAGES.detailStatus.bankInfoMissing}
                        </p>
                      </div>
                    ) : null}

                    {selfMode &&
                    payslip.personalAdvanceSummary &&
                    (payslip.personalAdvanceSummary.totalAdvanced > 0 ||
                      payslip.personalAdvanceSummary.carryOverDebt !== 0) ? (
                      <div className="rounded-xl border border-border bg-card p-3.5 text-xs">
                        <h3 className="flex items-center gap-1.5 font-semibold uppercase tracking-wide text-ink-subtle">
                          <Wallet className="size-3.5" aria-hidden="true" />
                          {PAYROLL_MESSAGES.detailStatus.personalAdvanceTitle}
                        </h3>
                        <div className="mt-1.5 grid grid-cols-2 gap-2 tabular-nums">
                          <div>
                            <span className="text-ink-subtle">
                              {PAYROLL_MESSAGES.ledger.kpiPendingDraft}
                            </span>
                            <p className="font-semibold text-amber-700">
                              {formatVnd(
                                payslip.personalAdvanceSummary
                                  .pendingDraftAdvance,
                              )}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="text-ink-subtle">
                              {PAYROLL_MESSAGES.ledger.colDebtBalance}
                            </span>
                            <p
                              className={cn(
                                "font-semibold",
                                payslip.personalAdvanceSummary.carryOverDebt < 0
                                  ? "text-rose-700"
                                  : payslip.personalAdvanceSummary
                                        .carryOverDebt > 0
                                    ? "text-emerald-700"
                                    : "text-ink-muted",
                              )}
                            >
                              {formatSignedVnd(
                                payslip.personalAdvanceSummary.carryOverDebt,
                              )}
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </section>
                ) : null}

                {/* 9. Ghi chú */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  {renderRow({
                    label: "Ghi chú",
                    value: payslip.note?.trim() || "—",
                    editableField: "note",
                  })}
                </section>

                {/* 9B. Khiếu nại & trao đổi nhiều lượt (Chặng 3c) */}
                <PayslipDisputesSection
                  payslipId={payslip.id}
                  payslipIdLabel={payslip.idLabel}
                  payrollMonth={payslip.payrollMonth}
                  employeeFullName={payslip.fullName}
                  payslipStatus={payslip.status}
                  disputeStatus={payslip.disputeStatus}
                  initialDisputes={payslip.disputes}
                  timezone={payslip.companyInfo?.timezone}
                  selfMode={selfMode}
                  isPeriodLocked={isPeriodLockedState}
                  onChanged={() => {
                    void detailQuery.refetch();
                    void historyQuery.refetch();
                  }}
                />

                {/* 10. Nhật ký phiếu lương */}
                <section className="rounded-xl border border-border bg-card p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                      <History className="size-3.5" aria-hidden="true" />
                      {PAYROLL_MESSAGES.history.title(histories.length)}
                    </h3>
                    {historyQuery.isFetching ? (
                      <Loader2
                        className="size-3.5 animate-spin text-ink-subtle"
                        aria-hidden="true"
                      />
                    ) : null}
                  </div>
                  {histories.length ? (
                    <ol className="mt-2.5 space-y-3">
                      {histories.map((entry) => {
                        const beforeFormatted =
                          entry.action === "MANUAL_EDIT" && entry.fieldKey
                            ? formatHistoryFieldValue(
                                entry.fieldKey,
                                entry.beforeValue,
                              )
                            : null;
                        const afterFormatted =
                          entry.action === "MANUAL_EDIT" && entry.fieldKey
                            ? formatHistoryFieldValue(
                                entry.fieldKey,
                                entry.afterValue,
                              )
                            : null;
                        const hasStatusTransition = Boolean(
                          entry.fromStatus || entry.toStatus,
                        );
                        const structuredChanges = Array.isArray(entry.changes)
                          ? entry.changes
                          : [];
                        const noteDistinct =
                          entry.note?.trim() &&
                          entry.note.trim() !== entry.reason?.trim()
                            ? entry.note.trim()
                            : null;
                        return (
                          <li
                            key={entry.id}
                            className={cn(
                              "flex flex-col gap-1 border-l-2 pl-3 text-xs sm:flex-row sm:items-start sm:justify-between sm:gap-2",
                              historyBorderClass(entry.action),
                            )}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-medium text-ink">
                                  {formatHistoryHeadline(entry)}
                                </span>
                                {entry.isOnBehalf ? (
                                  <Badge tone="purple" className="text-[10px]">
                                    {PAYROLL_MESSAGES.badges.confirmedOnBehalf}
                                  </Badge>
                                ) : null}
                                <span className="text-ink-muted">
                                  {PAYROLL_MESSAGES.history.byActor(
                                    entry.actorName ||
                                      PAYROLL_MESSAGES.history.systemActor,
                                  )}
                                  {entry.actorRole
                                    ? ` (${entry.actorRole})`
                                    : ""}
                                </span>
                                {entry.paidAmount !== null &&
                                entry.paidAmount !== undefined ? (
                                  <span className="font-semibold tabular-nums text-emerald-700">
                                    · {formatVnd(entry.paidAmount)}
                                  </span>
                                ) : null}
                              </div>

                              {hasStatusTransition ? (
                                <div className="flex flex-wrap items-center gap-1">
                                  {entry.fromStatus ? (
                                    <PayslipStatusBadge
                                      status={entry.fromStatus}
                                    />
                                  ) : null}
                                  {entry.fromStatus && entry.toStatus ? (
                                    <ArrowRight
                                      className="size-3 text-ink-subtle"
                                      aria-hidden="true"
                                    />
                                  ) : null}
                                  {entry.toStatus ? (
                                    <PayslipStatusBadge
                                      status={entry.toStatus}
                                    />
                                  ) : null}
                                </div>
                              ) : null}

                              {structuredChanges.length > 0 ? (
                                <ul className="space-y-0.5 text-[11px] text-ink-subtle">
                                  {structuredChanges.map((chg, idx) => (
                                    <li
                                      key={`${entry.id}-chg-${idx}`}
                                      className="tabular-nums"
                                    >
                                      {chg.label}:{" "}
                                      {formatHistoryChangeValue(
                                        chg.field,
                                        chg.before,
                                      )}{" "}
                                      →{" "}
                                      {formatHistoryChangeValue(
                                        chg.field,
                                        chg.after,
                                      )}
                                    </li>
                                  ))}
                                </ul>
                              ) : beforeFormatted !== null &&
                                afterFormatted !== null ? (
                                <p className="tabular-nums text-ink-subtle">
                                  {beforeFormatted} → {afterFormatted}
                                </p>
                              ) : null}

                              {entry.reason ? (
                                <p className="text-ink-muted">
                                  {sanitizeUiText(entry.reason)}
                                </p>
                              ) : null}
                              {noteDistinct ? (
                                <p className="text-ink-subtle">
                                  {sanitizeUiText(noteDistinct)}
                                </p>
                              ) : null}
                            </div>
                            <span className="shrink-0 tabular-nums text-ink-subtle">
                              {formatPayslipDateTime(
                                entry.createdAt,
                                payslip.companyInfo?.timezone,
                              )}
                            </span>
                          </li>
                        );
                      })}
                    </ol>
                  ) : (
                    <p className="mt-2 text-xs text-ink-muted">
                      {PAYROLL_MESSAGES.history.empty}
                    </p>
                  )}
                </section>

                {payslip.companyInfo?.payslipFooterNote?.trim() ? (
                  <p className="whitespace-pre-line rounded-xl border border-dashed border-border bg-canvas/50 px-3.5 py-2 text-xs text-ink-muted">
                    {payslip.companyInfo.payslipFooterNote.trim()}
                  </p>
                ) : null}
              </div>
            </>
          ) : (
            <div className="pr-10">
              <DialogTitle className="!text-lg">Chi tiết phiếu lương</DialogTitle>
              <DialogDescription className="sr-only">
                Chưa chọn phiếu lương để hiển thị
              </DialogDescription>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialogs trạng thái mới & Ứng lương (Stage 3b) */}
      <EmployeeConfirmPayslipDialog
        target={employeeConfirmMode && payslip ? payslip : null}
        mode={employeeConfirmMode ?? "self"}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setEmployeeConfirmMode(null);
        }}
        onSuccess={handleLifecycleUpdated}
      />

      <CreatePayslipDisputeDialog
        target={feedbackDialogOpen && payslip ? payslip : null}
        selfMode={selfMode || isOwnPayslip}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setFeedbackDialogOpen(false);
        }}
        onSuccess={() => {
          void detailQuery.refetch();
          void historyQuery.refetch();
        }}
      />

      <PayPayslipDialog
        target={payDialogOpen && payslip ? payslip : null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPayDialogOpen(false);
        }}
        onSuccess={handleLifecycleUpdated}
      />

      <MarkDebtPayslipDialog
        target={markDebtDialogOpen && payslip ? payslip : null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setMarkDebtDialogOpen(false);
        }}
        onSuccess={handleLifecycleUpdated}
      />

      <MarkNotPaidPayslipDialog
        target={markNotPaidDialogOpen && payslip ? payslip : null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setMarkNotPaidDialogOpen(false);
        }}
        onSuccess={handleLifecycleUpdated}
      />

      <ReopenPayslipDialog
        target={reopenDialogOpen && payslip ? payslip : null}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setReopenDialogOpen(false);
        }}
        onSuccess={handleLifecycleUpdated}
      />

      <SalaryAdvanceDialog
        open={advanceDialogOpen && Boolean(payslip)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setAdvanceDialogOpen(false);
        }}
        employeeContext={
          payslip
            ? {
                employeeId: payslip.employeeId,
                employeeNo: payslip.employeeNo,
                fullName: payslip.fullName,
                branchName: payslip.branchName,
                estimatedSalary: Math.max(0, payslip.grossTotal),
                existingAdvanceTotal: payslip.advanceDeduction,
              }
            : null
        }
        defaultPayrollMonth={payslip?.payrollMonth}
        onSuccess={() => {
          void detailQuery.refetch();
        }}
      />

      {/* Xác nhận khi đóng dialog lúc còn thay đổi chưa lưu */}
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

      {/* Xem trước & in cá nhân (@media print) */}
      <RealPayslipPrintPreviewDialog
        payslip={printOpen ? payslip : null}
        preparerName={actorName}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setPrintOpen(false);
        }}
      />
    </>
  );
}
