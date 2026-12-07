import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  canOpenPayslipDispute,
  canReplyPayslipDispute,
  canRevertPayslipOnDisputeUpdate,
  formatPercentChange,
  getAutoConfirmCountdown,
  getDisputeStatusConfig,
  summarizeBulkPayTargets,
  validatePayrollAdvanceLimit,
  validatePayrollAutoConfirmSettings,
} from "./payslip-stage3c-utils";

describe("payslip-stage3c-utils", () => {
  it("maps dispute statuses to tones and labels with safe fallback", () => {
    assert.equal(getDisputeStatusConfig("OPEN").tone, "amber");
    assert.equal(getDisputeStatusConfig("IN_PROGRESS").tone, "cyan");
    assert.equal(getDisputeStatusConfig("RESOLVED").tone, "mint");
    assert.equal(getDisputeStatusConfig("CLOSED").tone, "neutral");
    assert.equal(getDisputeStatusConfig("UNKNOWN").tone, "neutral");
    assert.equal(getDisputeStatusConfig("UNKNOWN").label, "UNKNOWN");
  });

  it("enforces dispute open/reply/revert eligibility rules", () => {
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "PENDING_CONFIRM",
        isPeriodLocked: false,
      }),
      true,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "PENDING_CONFIRM",
        isPeriodLocked: true,
      }),
      false,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "PAID",
        isPeriodLocked: false,
      }),
      false,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "DEBT",
        isPeriodLocked: false,
      }),
      false,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "PENDING_CONFIRM",
        disputeStatus: "OPEN",
      }),
      false,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "DRAFT",
        disputes: [{ status: "RESOLVED" }],
      }),
      true,
    );
    assert.equal(
      canOpenPayslipDispute({
        payslipStatus: "DRAFT",
        disputes: [{ status: "IN_PROGRESS" }],
      }),
      false,
    );

    assert.equal(
      canReplyPayslipDispute({ disputeStatus: "OPEN", isPeriodLocked: false }),
      true,
    );
    assert.equal(
      canReplyPayslipDispute({
        disputeStatus: "RESOLVED",
        isPeriodLocked: false,
      }),
      true,
    );
    assert.equal(
      canReplyPayslipDispute({
        disputeStatus: "CLOSED",
        isPeriodLocked: false,
      }),
      false,
    );
    assert.equal(
      canReplyPayslipDispute({ disputeStatus: "OPEN", isPeriodLocked: true }),
      false,
    );

    assert.equal(
      canRevertPayslipOnDisputeUpdate({
        payslipStatus: "PENDING_CONFIRM",
        isAllScope: false,
      }),
      true,
    );
    assert.equal(
      canRevertPayslipOnDisputeUpdate({
        payslipStatus: "CONFIRMED",
        isAllScope: false,
      }),
      false,
    );
    assert.equal(
      canRevertPayslipOnDisputeUpdate({
        payslipStatus: "CONFIRMED",
        isAllScope: true,
      }),
      true,
    );
  });

  it("computes auto-confirm countdown accurately with hours using h suffix", () => {
    const now = new Date("2026-12-07T10:00:00.000Z");

    const in2Days5Hours = getAutoConfirmCountdown(
      "2026-12-09T15:00:00.000Z",
      now,
    );
    assert.ok(in2Days5Hours);
    assert.equal(in2Days5Hours.isOverdue, false);
    assert.equal(in2Days5Hours.remainingDays, 2);
    assert.equal(in2Days5Hours.remainingHours, 5);
    assert.equal(in2Days5Hours.shortLabel, "Còn 2 ngày 5h");

    const in3Hours = getAutoConfirmCountdown("2026-12-07T13:00:00.000Z", now);
    assert.ok(in3Hours);
    assert.equal(in3Hours.shortLabel, "Còn 3h");

    const overdue = getAutoConfirmCountdown("2026-12-07T09:00:00.000Z", now);
    assert.ok(overdue);
    assert.equal(overdue.isOverdue, true);
    assert.equal(overdue.shortLabel, "Đến hạn tự xác nhận");

    assert.equal(getAutoConfirmCountdown(null, now), null);
  });

  it("validates salary advance limit and auto-confirm N-day settings", () => {
    assert.deepEqual(validatePayrollAdvanceLimit(""), { ok: true, value: null });
    assert.deepEqual(validatePayrollAdvanceLimit("50"), { ok: true, value: 50 });
    assert.deepEqual(validatePayrollAdvanceLimit("0"), { ok: true, value: 0 });
    assert.equal(validatePayrollAdvanceLimit("-5").ok, false);
    assert.equal(validatePayrollAdvanceLimit("120").ok, false);

    const validAuto = validatePayrollAutoConfirmSettings({
      autoConfirmEnabled: true,
      autoConfirmDays: "3",
      confirmRemindAfterDays: "1",
      confirmRemindIntervalHours: "24",
    });
    assert.equal(validAuto.ok, true);
    if (validAuto.ok) {
      assert.deepEqual(validAuto.payload, {
        autoConfirmEnabled: true,
        autoConfirmDays: 3,
        confirmRemindAfterDays: 1,
        confirmRemindIntervalHours: 24,
      });
    }

    assert.equal(
      validatePayrollAutoConfirmSettings({
        autoConfirmEnabled: true,
        autoConfirmDays: "0",
        confirmRemindAfterDays: "0",
        confirmRemindIntervalHours: "24",
      }).ok,
      false,
    );

    assert.equal(
      validatePayrollAutoConfirmSettings({
        autoConfirmEnabled: true,
        autoConfirmDays: "3",
        confirmRemindAfterDays: "3",
        confirmRemindIntervalHours: "24",
      }).ok,
      false,
    );

    assert.equal(
      validatePayrollAutoConfirmSettings({
        autoConfirmEnabled: true,
        autoConfirmDays: "3",
        confirmRemindAfterDays: "1",
        confirmRemindIntervalHours: "200",
      }).ok,
      false,
    );
  });

  it("summarizes bulk pay targets across positive, negative, and ineligible slips", () => {
    const summary = summarizeBulkPayTargets([
      { id: "ps-1", status: "CONFIRMED", netPay: 5_000_000 },
      { id: "ps-2", status: "CONFIRMED", netPay: 3_500_000 },
      { id: "ps-3", status: "CONFIRMED", netPay: -200_000 },
      { id: "ps-4", status: "CONFIRMED", netPay: 0 },
      { id: "ps-5", status: "DRAFT", netPay: 4_000_000 },
      { id: "ps-6", status: "PAID", netPay: 4_000_000 },
    ]);

    assert.deepEqual(summary.payableIds, ["ps-1", "ps-2"]);
    assert.equal(summary.payableCount, 2);
    assert.equal(summary.totalPayableAmount, 8_500_000);
    assert.deepEqual(summary.negativeConfirmedIds, ["ps-3", "ps-4"]);
    assert.equal(summary.negativeConfirmedCount, 2);
    assert.equal(summary.ineligibleCount, 2);
  });

  it("formats month-over-month percent change cleanly", () => {
    assert.equal(formatPercentChange(null), "—");
    assert.equal(formatPercentChange(0), "0%");
    assert.equal(formatPercentChange(12.34), "+12,3%");
    assert.equal(formatPercentChange(-5.67), "-5,7%");
  });
});
