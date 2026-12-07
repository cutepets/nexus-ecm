import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_PAYSLIP_STATUS_CONFIG,
  canMarkPayslipDebt,
  canPayPayslip,
  getPayslipStatusConfig,
  getPayslipStatusFilterOptions,
  getPayslipSummaryStatuses,
  getReopenTargetStatuses,
  isPayslipReopenable,
  mergePayslipStatusConfigs,
} from "./payroll-status-config";

describe("payroll-status-config", () => {
  it("provides Stage 2a/3b default configs for all 6 shared payslip statuses", () => {
    const draft = getPayslipStatusConfig("DRAFT");
    assert.equal(draft.tone, "neutral");
    assert.equal(draft.showInSummaryBar, true);
    assert.equal(draft.canRecalculate, true);
    assert.equal(draft.canConfirm, true);
    assert.equal(draft.canPay, false);
    assert.equal(draft.canMarkNotPaid, true);
    assert.equal(draft.canReopen, false);

    const pending = getPayslipStatusConfig("PENDING_CONFIRM");
    assert.equal(pending.tone, "amber");
    assert.equal(pending.showInSummaryBar, true);
    assert.equal(pending.canEmployeeConfirm, true);
    assert.equal(pending.canFeedback, true);
    assert.equal(pending.canPay, false);
    assert.equal(pending.canMarkDebt, true);
    assert.equal(pending.canMarkNotPaid, true);
    assert.equal(pending.canReopen, true);
    assert.equal(pending.reopenRequiresAdmin, false);

    const confirmed = getPayslipStatusConfig("CONFIRMED");
    assert.equal(confirmed.tone, "cyan");
    assert.equal(confirmed.showInSummaryBar, true);
    assert.equal(confirmed.canPay, true);
    assert.equal(confirmed.canMarkDebt, true);
    assert.equal(confirmed.canMarkNotPaid, true);
    assert.equal(confirmed.canReopen, true);
    assert.equal(confirmed.reopenRequiresAdmin, false);

    const paid = getPayslipStatusConfig("PAID");
    assert.equal(paid.tone, "mint");
    assert.equal(paid.showInSummaryBar, true);
    assert.equal(paid.canPay, false);
    assert.equal(paid.canReopen, true);
    assert.equal(paid.reopenRequiresAdmin, true);

    const debt = getPayslipStatusConfig("DEBT");
    assert.equal(debt.tone, "orange");
    assert.equal(debt.showInSummaryBar, true);
    assert.equal(debt.canReopen, true);
    assert.equal(debt.reopenRequiresAdmin, true);

    const notPaid = getPayslipStatusConfig("NOT_PAID");
    assert.equal(notPaid.tone, "red");
    assert.equal(notPaid.showInSummaryBar, true);
    assert.equal(notPaid.canReopen, true);
    assert.equal(notPaid.reopenRequiresAdmin, true);
  });

  it("returns safe fallback for unknown backend statuses without crashing", () => {
    const unknown = getPayslipStatusConfig("FUTURE_STATUS");
    assert.equal(unknown.status, "FUTURE_STATUS");
    assert.equal(unknown.label, "FUTURE_STATUS");
    assert.equal(unknown.tone, "neutral");
    assert.equal(unknown.showInFilter, false);
    assert.equal(unknown.showInSummaryBar, false);
    assert.equal(unknown.canPay, false);
    assert.equal(unknown.canReopen, false);
  });

  it("enforces pay and mark-debt rules per Stage 2a contract", () => {
    assert.equal(canPayPayslip("DRAFT", 5_000_000), false);
    assert.equal(canPayPayslip("PENDING_CONFIRM", 5_000_000), false);
    assert.equal(canPayPayslip("CONFIRMED", 5_000_000), true);
    assert.equal(canPayPayslip("CONFIRMED", 0), false);
    assert.equal(canPayPayslip("CONFIRMED", -500_000), false);

    assert.equal(canMarkPayslipDebt("DRAFT", -500_000), false);
    assert.equal(canMarkPayslipDebt("PENDING_CONFIRM", 5_000_000), false);
    assert.equal(canMarkPayslipDebt("PENDING_CONFIRM", 0), true);
    assert.equal(canMarkPayslipDebt("PENDING_CONFIRM", -500_000), true);
    assert.equal(canMarkPayslipDebt("CONFIRMED", 5_000_000), true);
    assert.equal(canMarkPayslipDebt("CONFIRMED", -500_000), true);
  });

  it("returns valid reopen target statuses for each lifecycle state", () => {
    assert.deepEqual(getReopenTargetStatuses("PENDING_CONFIRM"), ["DRAFT"]);
    assert.deepEqual(getReopenTargetStatuses("CONFIRMED"), [
      "DRAFT",
      "PENDING_CONFIRM",
    ]);
    assert.deepEqual(getReopenTargetStatuses("PAID"), [
      "CONFIRMED",
      "PENDING_CONFIRM",
      "DRAFT",
    ]);
    assert.deepEqual(getReopenTargetStatuses("DEBT"), [
      "CONFIRMED",
      "PENDING_CONFIRM",
      "DRAFT",
    ]);
    assert.deepEqual(getReopenTargetStatuses("NOT_PAID"), [
      "CONFIRMED",
      "PENDING_CONFIRM",
      "DRAFT",
    ]);
  });

  it("supports custom status overrides cleanly", () => {
    const overrides = {
      NOT_PAID: {
        showInSummaryBar: false,
      },
      PARTIAL_PAID: {
        label: "Chi một phần",
        tone: "pink" as const,
        summaryTextClass: "text-pink-700",
        showInSummaryBar: false,
        showInFilter: true,
        order: 45,
      },
    };

    const merged = mergePayslipStatusConfigs(overrides);
    assert.equal(merged.NOT_PAID.showInSummaryBar, false);
    assert.equal(
      merged.PENDING_CONFIRM.label,
      DEFAULT_PAYSLIP_STATUS_CONFIG.PENDING_CONFIRM.label,
    );
    assert.equal(merged.PARTIAL_PAID.label, "Chi một phần");

    const filterStatuses = getPayslipStatusFilterOptions(overrides).map(
      (s) => s.status,
    );
    assert.deepEqual(filterStatuses, [
      "DRAFT",
      "PENDING_CONFIRM",
      "CONFIRMED",
      "PAID",
      "PARTIAL_PAID",
      "DEBT",
      "NOT_PAID",
    ]);

    const summaryStatuses = getPayslipSummaryStatuses(overrides).map(
      (s) => s.status,
    );
    assert.deepEqual(summaryStatuses, [
      "DRAFT",
      "PENDING_CONFIRM",
      "CONFIRMED",
      "PAID",
      "DEBT",
    ]);
  });

  it("enforces reopen permission matrix for HR vs Admin", () => {
    assert.equal(
      isPayslipReopenable("DRAFT", {
        canReopenPending: true,
        canReopenPaid: true,
      }),
      false,
    );
    assert.equal(
      isPayslipReopenable("PENDING_CONFIRM", {
        canReopenPending: true,
        canReopenPaid: false,
      }),
      true,
    );
    assert.equal(
      isPayslipReopenable("CONFIRMED", {
        canReopenPending: true,
        canReopenPaid: false,
      }),
      true,
    );
    assert.equal(
      isPayslipReopenable("PAID", {
        canReopenPending: true,
        canReopenPaid: false,
      }),
      false,
    );
    assert.equal(
      isPayslipReopenable("PAID", {
        canReopenPending: true,
        canReopenPaid: true,
      }),
      true,
    );
    assert.equal(
      isPayslipReopenable("DEBT", {
        canReopenPending: true,
        canReopenPaid: false,
      }),
      false,
    );
    assert.equal(
      isPayslipReopenable("NOT_PAID", {
        canReopenPending: true,
        canReopenPaid: true,
      }),
      true,
    );
  });
});
