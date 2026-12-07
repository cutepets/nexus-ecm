import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PAYROLL_PRINT_COLUMN_IDS,
  PAYROLL_PRINT_COLUMNS,
  computeBoardPrintFooterPlan,
  getPayrollPrintColumnsStorageKey,
  isDefaultPayrollPrintColumns,
  readPayrollPrintColumns,
  sanitizePayrollPrintColumns,
  togglePayrollPrintColumn,
  writePayrollPrintColumns,
  type PayrollPrintColumnId,
} from "./payroll-print-columns";

class MemoryStorage {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) ?? null) : null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }
}

describe("payroll-print-columns", () => {
  it("defaults to all 15 board print columns in canonical order", () => {
    assert.equal(PAYROLL_PRINT_COLUMNS.length, 15);
    assert.equal(DEFAULT_PAYROLL_PRINT_COLUMN_IDS.length, 15);
    assert.equal(
      isDefaultPayrollPrintColumns(DEFAULT_PAYROLL_PRINT_COLUMN_IDS),
      true,
    );
  });

  it("sanitizes invalid, empty, duplicate, or out-of-order inputs safely", () => {
    assert.deepEqual(
      sanitizePayrollPrintColumns(null),
      [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS],
    );
    assert.deepEqual(
      sanitizePayrollPrintColumns([]),
      [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS],
    );
    assert.deepEqual(
      sanitizePayrollPrintColumns(["unknown", 123]),
      [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS],
    );
    assert.deepEqual(
      sanitizePayrollPrintColumns(["netPay", "fullName", "netPay", "invalid"]),
      ["fullName", "netPay"],
    );
  });

  it("toggles columns while preventing unchecking the last remaining column", () => {
    const withoutIndex = togglePayrollPrintColumn(
      DEFAULT_PAYROLL_PRINT_COLUMN_IDS,
      "index",
    );
    assert.equal(withoutIndex.length, 14);
    assert.equal(withoutIndex.includes("index"), false);
    assert.equal(isDefaultPayrollPrintColumns(withoutIndex), false);

    const restored = togglePayrollPrintColumn(withoutIndex, "index");
    assert.deepEqual(restored, [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS]);

    const singleOnly: PayrollPrintColumnId[] = ["netPay"];
    const attemptRemoveLast = togglePayrollPrintColumn(singleOnly, "netPay");
    assert.deepEqual(attemptRemoveLast, ["netPay"]);
  });

  it("computes footer colSpan and trailing cells accurately for every column subset", () => {
    const fullPlan = computeBoardPrintFooterPlan(
      DEFAULT_PAYROLL_PRINT_COLUMN_IDS,
    );
    assert.equal(fullPlan.leadingColSpan, 8);
    assert.equal(fullPlan.trailingColumnIds.length, 7);
    assert.equal(fullPlan.showTotalLabelInline, false);

    const leadingOnly = computeBoardPrintFooterPlan([
      "index",
      "employeeNo",
      "fullName",
    ]);
    assert.equal(leadingOnly.leadingColSpan, 3);
    assert.deepEqual(leadingOnly.trailingColumnIds, []);
    assert.equal(leadingOnly.showTotalLabelInline, false);

    const summaryOnly = computeBoardPrintFooterPlan([
      "salaryByWorkUnits",
      "netPay",
    ]);
    assert.equal(summaryOnly.leadingColSpan, 0);
    assert.deepEqual(summaryOnly.trailingColumnIds, [
      "salaryByWorkUnits",
      "netPay",
    ]);
    assert.equal(summaryOnly.showTotalLabelInline, true);

    const mixed = computeBoardPrintFooterPlan([
      "fullName",
      "netPay",
      "status",
    ]);
    assert.equal(mixed.leadingColSpan, 1);
    assert.deepEqual(mixed.trailingColumnIds, ["netPay", "status"]);
    assert.equal(mixed.showTotalLabelInline, false);
  });

  it("persists and restores column configuration per user and recovers from corrupt storage", () => {
    const storage = new MemoryStorage();
    const selected: PayrollPrintColumnId[] = [
      "index",
      "fullName",
      "actualWorkUnits",
      "netPay",
    ];

    writePayrollPrintColumns(storage, selected, "user-1");
    assert.deepEqual(readPayrollPrintColumns(storage, "user-1"), selected);
    assert.deepEqual(
      readPayrollPrintColumns(storage, "user-2"),
      [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS],
    );

    const key = getPayrollPrintColumnsStorageKey("user-1");
    storage.setItem(key, "{invalid-json");
    assert.deepEqual(
      readPayrollPrintColumns(storage, "user-1"),
      [...DEFAULT_PAYROLL_PRINT_COLUMN_IDS],
    );
    assert.equal(storage.getItem(key), null);
  });
});
