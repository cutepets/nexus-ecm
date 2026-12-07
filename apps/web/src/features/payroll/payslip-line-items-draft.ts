import {
  PAYSLIP_LINE_ITEM_TYPE_LABELS,
  type PayslipLineItem,
  type PayslipLineItemType,
  type ReplacePayslipLineItemEntryPayload,
  type ReplacePayslipLineItemsPayload,
} from "@nexus/shared";
import { formatVnd } from "@/features/payroll/api";
import { formatVnDate } from "@/lib/vn-time";

export const MAX_LINE_ITEM_AMOUNT = 2_000_000_000;
export const MAX_LINE_ITEM_REASON_LENGTH = 500;
export const MAX_LINE_ITEMS_PER_SAVE = 100;

export interface PayslipReasonAmountLine {
  id: string;
  reason: string;
  amount: number;
}

export interface PayslipAdvanceLine {
  id: string;
  /** Định dạng YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh (có thể rỗng với phiếu cũ) */
  advanceDate: string;
  amount: number;
  reason?: string;
  /** Linked to a standalone SalaryAdvance record (managed via /payroll/salary-advances). */
  salaryAdvanceId?: string | null;
}

export interface PayslipLineItemsBundle {
  otherBonusItems: PayslipReasonAmountLine[];
  otherDeductionItems: PayslipReasonAmountLine[];
  advanceItems: PayslipAdvanceLine[];
}

export interface EditableReasonAmountLine {
  id: string;
  reason: string;
  amount: string;
}

export interface EditableAdvanceLine {
  id: string;
  advanceDate: string;
  amount: string;
  reason?: string;
  salaryAdvanceId?: string | null;
}

export interface PayslipLineItemInputLike {
  id?: string;
  salaryAdvanceId?: string | null;
  type?: PayslipLineItemType;
  reason?: string | null;
  advanceDate?: string | null;
  amount: number;
}

export interface PayslipLineItemResolvableSource {
  id: string;
  otherBonus: number;
  otherDeduction: number;
  advanceDeduction: number;
  manualReasons?: Partial<Record<string, string>>;
  lineItems?: ReadonlyArray<PayslipLineItem>;
  otherBonusItems?: ReadonlyArray<PayslipLineItemInputLike>;
  otherDeductionItems?: ReadonlyArray<PayslipLineItemInputLike>;
  otherPenaltyItems?: ReadonlyArray<PayslipLineItemInputLike>;
  advanceItems?: ReadonlyArray<PayslipLineItemInputLike>;
  salaryAdvanceItems?: ReadonlyArray<PayslipLineItemInputLike>;
  rewardPenalties?: ReadonlyArray<{
    category: string;
    amount: number;
  }>;
}

export interface PayslipApprovedRewardPenaltyTotals {
  otherBonus: number;
  otherDeduction: number;
}

export interface LineItemsValidationSuccess<T> {
  ok: true;
  items: T[];
}

export interface LineItemsValidationFailure {
  ok: false;
  error: string;
  rowErrors: Record<string, string>;
}

export type LineItemsValidationResult<T> =
  | LineItemsValidationSuccess<T>
  | LineItemsValidationFailure;

export interface PayslipPreviewBase {
  salaryByWorkUnits: number;
  totalBonus: number;
  otherBonus: number;
  grossTotal: number;
  totalDeductions: number;
  otherDeduction: number;
  advanceDeduction: number;
  previousDebt?: number;
  previousBalance?: number;
  netPay: number;
}

export interface PayslipPreviewTotals {
  otherBonus: number;
  otherDeduction: number;
  advanceDeduction: number;
  totalBonus: number;
  grossTotal: number;
  totalDeductions: number;
  netPay: number;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

let lineIdCounter = 0;

export function isValidIsoCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) return false;
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    !Number.isInteger(day) ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31
  ) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export function createLineItemId(prefix: string): string {
  lineIdCounter += 1;
  return `${prefix}-${Date.now()}-${lineIdCounter}`;
}

export function parseLineAmount(raw: string | number | null | undefined): number {
  if (typeof raw === "number") {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw) : 0;
  }
  if (typeof raw !== "string") return 0;
  const digits = raw.replace(/\D/g, "");
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0;
}

export function sumReasonAmountLines(
  lines: ReadonlyArray<{ amount: string | number }>,
): number {
  return lines.reduce((sum, item) => sum + parseLineAmount(item.amount), 0);
}

export function sumAdvanceLines(
  lines: ReadonlyArray<{ amount: string | number }>,
): number {
  return lines.reduce((sum, item) => sum + parseLineAmount(item.amount), 0);
}

function sanitizeLegacyReason(raw?: string | null): string {
  if (!raw) return "";
  return raw
    .replace(/\b(AUTO|MANUAL|API)\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function sanitizeReasonAmountArray(
  raw: unknown,
  fallbackPrefix: string,
): PayslipReasonAmountLine[] | null {
  if (!Array.isArray(raw)) return null;
  const result: PayslipReasonAmountLine[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const amount = parseLineAmount(record.amount as string | number);
    if (amount <= 0) continue;
    const reason =
      typeof record.reason === "string" ? record.reason.trim() : "";
    const id =
      typeof record.id === "string" && record.id.trim()
        ? record.id.trim()
        : `${fallbackPrefix}-${i + 1}`;
    result.push({ id, reason, amount });
  }
  return result;
}

function sanitizeAdvanceArray(
  raw: unknown,
  fallbackPrefix: string,
): PayslipAdvanceLine[] | null {
  if (!Array.isArray(raw)) return null;
  const result: PayslipAdvanceLine[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const amount = parseLineAmount(record.amount as string | number);
    if (amount <= 0) continue;
    const advanceDateRaw =
      typeof record.advanceDate === "string" ? record.advanceDate.trim() : "";
    const advanceDate = isValidIsoCalendarDate(advanceDateRaw)
      ? advanceDateRaw
      : "";
    const reasonRaw =
      typeof record.reason === "string" ? record.reason.trim() : "";
    const id =
      typeof record.id === "string" && record.id.trim()
        ? record.id.trim()
        : `${fallbackPrefix}-${i + 1}`;
    const salaryAdvanceId =
      typeof record.salaryAdvanceId === "string" &&
      record.salaryAdvanceId.trim()
        ? record.salaryAdvanceId.trim()
        : null;
    result.push({
      id,
      advanceDate,
      amount,
      ...(reasonRaw ? { reason: reasonRaw } : {}),
      ...(salaryAdvanceId ? { salaryAdvanceId } : {}),
    });
  }
  return result;
}

export function buildLegacyFallbackBundle(input: {
  otherBonus: number;
  otherDeduction: number;
  advanceDeduction: number;
  otherBonusReason?: string | null;
  otherDeductionReason?: string | null;
}): PayslipLineItemsBundle {
  const otherBonus = Math.max(0, Math.round(input.otherBonus || 0));
  const otherDeduction = Math.max(0, Math.round(input.otherDeduction || 0));
  const advanceDeduction = Math.max(0, Math.round(input.advanceDeduction || 0));

  return {
    otherBonusItems:
      otherBonus > 0
        ? [
            {
              id: "legacy-other-bonus",
              reason:
                sanitizeLegacyReason(input.otherBonusReason) || "Thưởng khác",
              amount: otherBonus,
            },
          ]
        : [],
    otherDeductionItems:
      otherDeduction > 0
        ? [
            {
              id: "legacy-other-deduction",
              reason:
                sanitizeLegacyReason(input.otherDeductionReason) || "Phạt khác",
              amount: otherDeduction,
            },
          ]
        : [],
    advanceItems:
      advanceDeduction > 0
        ? [
            {
              id: "legacy-advance",
              advanceDate: "",
              amount: advanceDeduction,
            },
          ]
        : [],
  };
}

function sumApprovedRewardPenaltyByCategory(
  rewardPenalties:
    | ReadonlyArray<{ category: string; amount: number }>
    | undefined,
  category: "OTHER_BONUS" | "OTHER_DEDUCTION",
): number {
  if (!Array.isArray(rewardPenalties) || rewardPenalties.length === 0) {
    return 0;
  }
  return rewardPenalties.reduce((sum, item) => {
    if (item.category !== category) return sum;
    return sum + parseLineAmount(item.amount);
  }, 0);
}

/**
 * Thứ tự ưu tiên nguồn dữ liệu dòng điều chỉnh từ API thật (`PayslipDetailResponse`):
 * 1. Danh sách dòng riêng theo loại (`otherBonusItems`, `otherPenaltyItems`, `salaryAdvanceItems`)
 *    hoặc mảng tổng hợp `lineItems` từ backend.
 * 2. Tương thích ngược phiếu cũ: nếu chưa có dòng nhưng số tổng cũ (sau khi trừ phần phiếu
 *    thưởng/phạt GĐ2 đã duyệt) > 0 thì hiển thị 1 dòng tương ứng.
 */
export function resolvePayslipLineItems(
  source: PayslipLineItemResolvableSource,
  _options?: { useLocalDraft?: boolean },
): PayslipLineItemsBundle {
  void _options;
  const serverOtherBonus = Math.max(0, Math.round(source.otherBonus || 0));
  const serverOtherDeduction = Math.max(
    0,
    Math.round(source.otherDeduction || 0),
  );
  const serverAdvance = Math.max(0, Math.round(source.advanceDeduction || 0));

  const approvedRewardOtherBonus = sumApprovedRewardPenaltyByCategory(
    source.rewardPenalties,
    "OTHER_BONUS",
  );
  const approvedRewardOtherDeduction = sumApprovedRewardPenaltyByCategory(
    source.rewardPenalties,
    "OTHER_DEDUCTION",
  );
  const remainingLegacyOtherBonus = Math.max(
    0,
    serverOtherBonus - approvedRewardOtherBonus,
  );
  const remainingLegacyOtherDeduction = Math.max(
    0,
    serverOtherDeduction - approvedRewardOtherDeduction,
  );

  const legacy = buildLegacyFallbackBundle({
    otherBonus: remainingLegacyOtherBonus,
    otherDeduction: remainingLegacyOtherDeduction,
    advanceDeduction: serverAdvance,
    otherBonusReason: source.manualReasons?.otherBonus,
    otherDeductionReason: source.manualReasons?.otherDeduction,
  });

  const fallbackBonusFromAll = source.lineItems?.filter(
    (item) => item.type === "OTHER_BONUS",
  );
  const fallbackPenaltyFromAll = source.lineItems?.filter(
    (item) => item.type === "OTHER_PENALTY",
  );
  const fallbackAdvanceFromAll = source.lineItems?.filter(
    (item) => item.type === "SALARY_ADVANCE",
  );

  const apiOtherBonus = sanitizeReasonAmountArray(
    source.otherBonusItems ?? fallbackBonusFromAll,
    "ob",
  );
  const apiOtherDeduction = sanitizeReasonAmountArray(
    source.otherPenaltyItems ??
      source.otherDeductionItems ??
      fallbackPenaltyFromAll,
    "od",
  );
  const apiAdvance = sanitizeAdvanceArray(
    source.salaryAdvanceItems ?? source.advanceItems ?? fallbackAdvanceFromAll,
    "adv",
  );

  const otherBonusItems =
    apiOtherBonus && apiOtherBonus.length > 0
      ? apiOtherBonus
      : remainingLegacyOtherBonus === 0
        ? []
        : legacy.otherBonusItems;

  const otherDeductionItems =
    apiOtherDeduction && apiOtherDeduction.length > 0
      ? apiOtherDeduction
      : remainingLegacyOtherDeduction === 0
        ? []
        : legacy.otherDeductionItems;

  const advanceItems =
    apiAdvance && apiAdvance.length > 0
      ? apiAdvance
      : serverAdvance === 0
        ? []
        : legacy.advanceItems;

  return {
    otherBonusItems,
    otherDeductionItems,
    advanceItems,
  };
}

/**
 * Tách phần Thưởng khác / Phạt khác đến từ phiếu thưởng/phạt GĐ2 đã duyệt
 * (đã được backend cộng gộp vào `payslip.otherBonus` / `payslip.otherDeduction`
 * cùng với các dòng nhập tay trong `payslip_line_items`).
 */
export function resolveApprovedRewardPenaltyTotals(
  source: PayslipLineItemResolvableSource,
  resolvedLineItems?: PayslipLineItemsBundle,
): PayslipApprovedRewardPenaltyTotals {
  const resolved = resolvedLineItems ?? resolvePayslipLineItems(source);
  const savedManualOtherBonus = sumReasonAmountLines(resolved.otherBonusItems);
  const savedManualOtherDeduction = sumReasonAmountLines(
    resolved.otherDeductionItems,
  );
  const serverOtherBonus = Math.max(0, Math.round(source.otherBonus || 0));
  const serverOtherDeduction = Math.max(
    0,
    Math.round(source.otherDeduction || 0),
  );

  return {
    otherBonus: Math.max(0, serverOtherBonus - savedManualOtherBonus),
    otherDeduction: Math.max(
      0,
      serverOtherDeduction - savedManualOtherDeduction,
    ),
  };
}

export function toEditableReasonAmountLines(
  items: ReadonlyArray<PayslipReasonAmountLine>,
): EditableReasonAmountLine[] {
  return items.map((item) => ({
    id: item.id,
    reason: item.reason,
    amount: item.amount > 0 ? String(Math.round(item.amount)) : "",
  }));
}

export function toEditableAdvanceLines(
  items: ReadonlyArray<PayslipAdvanceLine>,
): EditableAdvanceLine[] {
  return items.map((item) => ({
    id: item.id,
    advanceDate: item.advanceDate,
    amount: item.amount > 0 ? String(Math.round(item.amount)) : "",
    reason: item.reason ?? "",
    ...(item.salaryAdvanceId ? { salaryAdvanceId: item.salaryAdvanceId } : {}),
  }));
}

export function areReasonAmountListsEqual(
  editable: ReadonlyArray<EditableReasonAmountLine>,
  saved: ReadonlyArray<PayslipReasonAmountLine>,
): boolean {
  if (editable.length !== saved.length) return false;
  for (let i = 0; i < editable.length; i += 1) {
    if (editable[i].reason.trim() !== saved[i].reason.trim()) return false;
    if (parseLineAmount(editable[i].amount) !== Math.round(saved[i].amount)) {
      return false;
    }
  }
  return true;
}

export function areAdvanceListsEqual(
  editable: ReadonlyArray<EditableAdvanceLine>,
  saved: ReadonlyArray<PayslipAdvanceLine>,
): boolean {
  if (editable.length !== saved.length) return false;
  for (let i = 0; i < editable.length; i += 1) {
    if (editable[i].advanceDate.trim() !== saved[i].advanceDate.trim()) {
      return false;
    }
    if (parseLineAmount(editable[i].amount) !== Math.round(saved[i].amount)) {
      return false;
    }
    if ((editable[i].reason ?? "").trim() !== (saved[i].reason ?? "").trim()) {
      return false;
    }
  }
  return true;
}

export function validateReasonAmountLines(
  lines: ReadonlyArray<EditableReasonAmountLine>,
  sectionLabel: string,
): LineItemsValidationResult<PayslipReasonAmountLine> {
  const rowErrors: Record<string, string> = {};
  const validItems: PayslipReasonAmountLine[] = [];

  for (const row of lines) {
    const reason = row.reason.trim();
    const amount = parseLineAmount(row.amount);

    if (amount <= 0 && !reason) {
      rowErrors[row.id] =
        "Nhập lý do và số tiền lớn hơn 0, hoặc bấm Xóa dòng trống.";
      continue;
    }
    if (amount <= 0) {
      rowErrors[row.id] = "Số tiền phải lớn hơn 0đ.";
      continue;
    }
    if (amount > MAX_LINE_ITEM_AMOUNT) {
      rowErrors[row.id] = "Số tiền vượt quá giới hạn tối đa cho phép.";
      continue;
    }
    if (!reason) {
      rowErrors[row.id] = `Vui lòng nhập lý do cho dòng ${sectionLabel.toLowerCase()}.`;
      continue;
    }
    if (reason.length > MAX_LINE_ITEM_REASON_LENGTH) {
      rowErrors[row.id] = `Lý do không được vượt quá ${MAX_LINE_ITEM_REASON_LENGTH} ký tự.`;
      continue;
    }

    validItems.push({
      id: row.id,
      reason,
      amount,
    });
  }

  const errorCount = Object.keys(rowErrors).length;
  if (errorCount > 0) {
    return {
      ok: false,
      error: `Vui lòng kiểm tra lại ${errorCount} dòng ${sectionLabel.toLowerCase()} chưa hợp lệ.`,
      rowErrors,
    };
  }

  return { ok: true, items: validItems };
}

export function validateAdvanceLines(
  lines: ReadonlyArray<EditableAdvanceLine>,
): LineItemsValidationResult<PayslipAdvanceLine> {
  const rowErrors: Record<string, string> = {};
  const validItems: PayslipAdvanceLine[] = [];

  for (const row of lines) {
    const advanceDate = row.advanceDate.trim();
    const hasValidDate = isValidIsoCalendarDate(advanceDate);
    const amount = parseLineAmount(row.amount);
    const reason = (row.reason ?? "").trim();

    if (amount <= 0 && !hasValidDate) {
      rowErrors[row.id] =
        "Chọn ngày ứng và nhập số tiền lớn hơn 0, hoặc bấm Xóa dòng trống.";
      continue;
    }
    if (!hasValidDate) {
      rowErrors[row.id] = "Vui lòng chọn ngày ứng hợp lệ.";
      continue;
    }
    if (amount <= 0) {
      rowErrors[row.id] = "Số tiền tạm ứng phải lớn hơn 0đ.";
      continue;
    }
    if (amount > MAX_LINE_ITEM_AMOUNT) {
      rowErrors[row.id] = "Số tiền vượt quá giới hạn tối đa cho phép.";
      continue;
    }
    if (reason.length > MAX_LINE_ITEM_REASON_LENGTH) {
      rowErrors[row.id] = `Ghi chú không được vượt quá ${MAX_LINE_ITEM_REASON_LENGTH} ký tự.`;
      continue;
    }

    validItems.push({
      id: row.id,
      advanceDate,
      amount,
      ...(reason ? { reason } : {}),
    });
  }

  const errorCount = Object.keys(rowErrors).length;
  if (errorCount > 0) {
    return {
      ok: false,
      error: `Vui lòng kiểm tra lại ${errorCount} lần tạm ứng chưa hợp lệ.`,
      rowErrors,
    };
  }

  return { ok: true, items: validItems };
}

export function toReplaceReasonAmountEntries(
  type: Extract<PayslipLineItemType, "OTHER_BONUS" | "OTHER_PENALTY">,
  items: ReadonlyArray<PayslipReasonAmountLine>,
): ReplacePayslipLineItemEntryPayload[] {
  return items.map((item, index) => ({
    type,
    amount: Math.round(item.amount),
    reason: item.reason.trim(),
    sortOrder: index,
  }));
}

export function toReplaceAdvanceEntries(
  items: ReadonlyArray<PayslipAdvanceLine>,
): ReplacePayslipLineItemEntryPayload[] {
  return items.map((item, index) => ({
    type: "SALARY_ADVANCE",
    amount: Math.round(item.amount),
    advanceDate: item.advanceDate.trim(),
    ...(item.reason?.trim() ? { reason: item.reason.trim() } : {}),
    sortOrder: index,
  }));
}

export function buildSingleTypeReplacePayload(
  type: PayslipLineItemType,
  items: ReplacePayslipLineItemEntryPayload[],
  reason?: string,
): ReplacePayslipLineItemsPayload {
  const trimmedReason = reason?.trim();
  return {
    type,
    ...(trimmedReason
      ? {
          reason:
            trimmedReason.length > MAX_LINE_ITEM_REASON_LENGTH
              ? `${trimmedReason.slice(0, MAX_LINE_ITEM_REASON_LENGTH - 3)}...`
              : trimmedReason,
        }
      : {}),
    items,
  };
}

export function buildAllTypesReplacePayload(
  bundle: PayslipLineItemsBundle,
  reason?: string,
): ReplacePayslipLineItemsPayload {
  const trimmedReason = reason?.trim();
  const items: ReplacePayslipLineItemEntryPayload[] = [
    ...toReplaceReasonAmountEntries("OTHER_BONUS", bundle.otherBonusItems),
    ...toReplaceReasonAmountEntries("OTHER_PENALTY", bundle.otherDeductionItems),
    ...toReplaceAdvanceEntries(bundle.advanceItems),
  ];
  return {
    ...(trimmedReason
      ? {
          reason:
            trimmedReason.length > MAX_LINE_ITEM_REASON_LENGTH
              ? `${trimmedReason.slice(0, MAX_LINE_ITEM_REASON_LENGTH - 3)}...`
              : trimmedReason,
        }
      : {}),
    items,
  };
}

export function getPayslipLineItemTypeLabel(type: PayslipLineItemType): string {
  return PAYSLIP_LINE_ITEM_TYPE_LABELS[type];
}

export function formatReasonLinesAuditSummary(
  items: ReadonlyArray<PayslipReasonAmountLine>,
  sectionLabel: string,
): string {
  if (!items.length) {
    return `Xóa toàn bộ các dòng ${sectionLabel}`;
  }
  const detail = items
    .map((item) => `${item.reason} (${formatVnd(item.amount)})`)
    .join("; ");
  const text = `${sectionLabel} (${items.length} dòng): ${detail}`;
  return text.length > 460 ? `${text.slice(0, 457)}...` : text;
}

export function formatAdvanceLinesAuditSummary(
  items: ReadonlyArray<PayslipAdvanceLine>,
): string {
  if (!items.length) {
    return "Xóa toàn bộ các lần trừ tạm ứng";
  }
  const detail = items
    .map((item) => {
      const dateText = item.advanceDate
        ? formatVnDate(item.advanceDate)
        : "Chưa rõ ngày";
      const noteText = item.reason?.trim() ? ` - ${item.reason.trim()}` : "";
      return `${dateText}${noteText} (${formatVnd(item.amount)})`;
    })
    .join("; ");
  const text = `Trừ tạm ứng (${items.length} lần): ${detail}`;
  return text.length > 460 ? `${text.slice(0, 457)}...` : text;
}

export function computePayslipLineItemsPreview(
  base: PayslipPreviewBase,
  draftTotals: {
    otherBonus: number;
    otherDeduction: number;
    advanceDeduction: number;
    approvedOtherBonus?: number;
    approvedOtherDeduction?: number;
  },
): PayslipPreviewTotals {
  const approvedOtherBonus = Math.max(
    0,
    Math.round(draftTotals.approvedOtherBonus ?? 0),
  );
  const approvedOtherDeduction = Math.max(
    0,
    Math.round(draftTotals.approvedOtherDeduction ?? 0),
  );
  const otherBonus =
    approvedOtherBonus + Math.max(0, Math.round(draftTotals.otherBonus));
  const otherDeduction =
    approvedOtherDeduction +
    Math.max(0, Math.round(draftTotals.otherDeduction));
  const advanceDeduction = Math.max(
    0,
    Math.round(draftTotals.advanceDeduction),
  );

  const deltaBonus = otherBonus - Math.round(base.otherBonus);
  const deltaDeduction =
    otherDeduction -
    Math.round(base.otherDeduction) +
    (advanceDeduction - Math.round(base.advanceDeduction));

  const totalBonus = Math.round(base.totalBonus) + deltaBonus;

  let grossTotal = Math.round(base.grossTotal);
  if (deltaBonus !== 0) {
    const rawOrigGross = base.salaryByWorkUnits + base.totalBonus;
    const rawNextGross = base.salaryByWorkUnits + totalBonus;
    const origWasThousandRounded =
      Math.round(base.grossTotal) === Math.round(rawOrigGross / 1000) * 1000 &&
      (rawOrigGross % 1000 === 0 ||
        Math.round(base.grossTotal) !== Math.round(rawOrigGross));
    grossTotal = origWasThousandRounded
      ? Math.round(rawNextGross / 1000) * 1000
      : Math.round(base.grossTotal) + deltaBonus;
  }

  const signedPreviousBalance = Math.round(
    base.previousDebt ?? base.previousBalance ?? 0,
  );
  const previousCreditCarryover = Math.max(0, signedPreviousBalance);
  const totalDeductions = Math.round(base.totalDeductions) + deltaDeduction;
  const netPay =
    deltaBonus === 0 && deltaDeduction === 0
      ? Math.round(base.netPay)
      : grossTotal - totalDeductions + previousCreditCarryover;

  return {
    otherBonus,
    otherDeduction,
    advanceDeduction,
    totalBonus,
    grossTotal,
    totalDeductions,
    netPay,
  };
}
