export const PAYROLL_PRINT_COLUMNS = [
  { id: "index", align: "center", footerRole: "leading" },
  { id: "idLabel", align: "left", footerRole: "leading" },
  { id: "employeeNo", align: "left", footerRole: "leading" },
  { id: "fullName", align: "left", footerRole: "leading" },
  { id: "employmentKind", align: "left", footerRole: "leading" },
  { id: "branchName", align: "left", footerRole: "leading" },
  { id: "actualWorkUnits", align: "right", footerRole: "leading" },
  { id: "totalHours", align: "right", footerRole: "leading" },
  { id: "salaryByWorkUnits", align: "right", footerRole: "summary" },
  { id: "totalBonus", align: "right", footerRole: "summary" },
  { id: "grossTotal", align: "right", footerRole: "summary" },
  { id: "deductions", align: "right", footerRole: "summary" },
  { id: "previousDebt", align: "right", footerRole: "summary" },
  { id: "netPay", align: "right", footerRole: "summary" },
  { id: "status", align: "center", footerRole: "status" },
] as const;

export type PayrollPrintColumnDefinition = (typeof PAYROLL_PRINT_COLUMNS)[number];
export type PayrollPrintColumnId = PayrollPrintColumnDefinition["id"];

export const DEFAULT_PAYROLL_PRINT_COLUMN_IDS: readonly PayrollPrintColumnId[] =
  PAYROLL_PRINT_COLUMNS.map((col) => col.id);

const VALID_COLUMN_ID_SET = new Set<string>(DEFAULT_PAYROLL_PRINT_COLUMN_IDS);
const COLUMN_BY_ID = new Map<PayrollPrintColumnId, PayrollPrintColumnDefinition>(
  PAYROLL_PRINT_COLUMNS.map((col) => [col.id, col]),
);

export const PAYROLL_PRINT_COLUMNS_STORAGE_PREFIX =
  "nexus:payroll:print-columns:v1";
export const PAYROLL_PRINT_COLUMNS_CHANGE_EVENT =
  "nexus:payroll:print-columns-changed";

export function getPayrollPrintColumnsStorageKey(
  userId?: string | null,
): string {
  const normalizedUserId = userId?.trim();
  return `${PAYROLL_PRINT_COLUMNS_STORAGE_PREFIX}:${normalizedUserId || "default"}`;
}

export function sanitizePayrollPrintColumns(
  raw: unknown,
): PayrollPrintColumnId[] {
  if (!Array.isArray(raw)) {
    return [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS];
  }

  const picked = new Set<PayrollPrintColumnId>();
  for (const item of raw) {
    if (typeof item === "string" && VALID_COLUMN_ID_SET.has(item)) {
      picked.add(item as PayrollPrintColumnId);
    }
  }

  if (picked.size === 0) {
    return [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS];
  }

  return DEFAULT_PAYROLL_PRINT_COLUMN_IDS.filter((id) => picked.has(id));
}

export function togglePayrollPrintColumn(
  current: readonly PayrollPrintColumnId[],
  columnId: PayrollPrintColumnId,
): PayrollPrintColumnId[] {
  const normalized = sanitizePayrollPrintColumns(current);
  const exists = normalized.includes(columnId);

  if (exists) {
    if (normalized.length <= 1) {
      return normalized;
    }
    return normalized.filter((id) => id !== columnId);
  }

  const nextSet = new Set<PayrollPrintColumnId>(normalized);
  nextSet.add(columnId);
  return DEFAULT_PAYROLL_PRINT_COLUMN_IDS.filter((id) => nextSet.has(id));
}

export function isDefaultPayrollPrintColumns(
  current: readonly PayrollPrintColumnId[],
): boolean {
  const normalized = sanitizePayrollPrintColumns(current);
  return normalized.length === DEFAULT_PAYROLL_PRINT_COLUMN_IDS.length;
}

export interface BoardPrintFooterPlan {
  leadingColSpan: number;
  trailingColumnIds: PayrollPrintColumnId[];
  showTotalLabelInline: boolean;
}

export function computeBoardPrintFooterPlan(
  visibleColumnIds: readonly PayrollPrintColumnId[],
): BoardPrintFooterPlan {
  const normalized = sanitizePayrollPrintColumns(visibleColumnIds);
  const firstTrailingIndex = normalized.findIndex((id) => {
    const def = COLUMN_BY_ID.get(id);
    return def?.footerRole === "summary" || def?.footerRole === "status";
  });

  if (firstTrailingIndex === -1) {
    return {
      leadingColSpan: normalized.length,
      trailingColumnIds: [],
      showTotalLabelInline: false,
    };
  }

  if (firstTrailingIndex === 0) {
    return {
      leadingColSpan: 0,
      trailingColumnIds: normalized,
      showTotalLabelInline: true,
    };
  }

  return {
    leadingColSpan: firstTrailingIndex,
    trailingColumnIds: normalized.slice(firstTrailingIndex),
    showTotalLabelInline: false,
  };
}

export function readPayrollPrintColumns(
  storage: Pick<Storage, "getItem" | "removeItem"> | null | undefined,
  userId?: string | null,
): PayrollPrintColumnId[] {
  if (!storage) {
    return [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS];
  }
  const key = getPayrollPrintColumnsStorageKey(userId);
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS];
    }
    const parsed: unknown = JSON.parse(raw);
    return sanitizePayrollPrintColumns(parsed);
  } catch {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore storage errors in restricted browser environments.
    }
    return [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS];
  }
}

export function writePayrollPrintColumns(
  storage: Pick<Storage, "setItem"> | null | undefined,
  columns: readonly PayrollPrintColumnId[],
  userId?: string | null,
): PayrollPrintColumnId[] {
  const normalized = sanitizePayrollPrintColumns(columns);
  if (!storage) {
    return normalized;
  }
  const key = getPayrollPrintColumnsStorageKey(userId);
  try {
    storage.setItem(key, JSON.stringify(normalized));
  } catch {
    // Ignore storage errors in restricted browser environments.
  }
  return normalized;
}
