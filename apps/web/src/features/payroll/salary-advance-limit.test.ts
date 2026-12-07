import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { evaluateSalaryAdvanceLimit } from "./salary-advance-limit";

describe("evaluateSalaryAdvanceLimit", () => {
  it("reports no warning when projected advance is within percent limit", () => {
    const res = evaluateSalaryAdvanceLimit({
      amount: 1_500_000,
      existingActiveAdvance: 500_000,
      estimatedSalary: 6_000_000,
      maxAdvancePercent: 50,
    });
    assert.equal(res.projectedTotal, 2_000_000);
    assert.equal(res.limitAmount, 3_000_000);
    assert.equal(res.exceedsPercentLimit, false);
    assert.equal(res.exceedsEstimatedSalary, false);
    assert.equal(res.noEstimatedSalary, false);
  });

  it("flags exceedsPercentLimit when cumulative advance exceeds configured %", () => {
    const res = evaluateSalaryAdvanceLimit({
      amount: 2_500_000,
      existingActiveAdvance: 1_000_000,
      estimatedSalary: 6_000_000,
      maxAdvancePercent: 50,
    });
    assert.equal(res.projectedTotal, 3_500_000);
    assert.equal(res.limitAmount, 3_000_000);
    assert.equal(res.exceedsPercentLimit, true);
    assert.equal(res.exceedsEstimatedSalary, false);
  });

  it("flags both exceedsPercentLimit and exceedsEstimatedSalary when above salary", () => {
    const res = evaluateSalaryAdvanceLimit({
      amount: 4_000_000,
      existingActiveAdvance: 3_000_000,
      estimatedSalary: 6_000_000,
      maxAdvancePercent: 50,
    });
    assert.equal(res.projectedTotal, 7_000_000);
    assert.equal(res.exceedsPercentLimit, true);
    assert.equal(res.exceedsEstimatedSalary, true);
  });

  it("disables percent warning when maxAdvancePercent is null or 0", () => {
    const res = evaluateSalaryAdvanceLimit({
      amount: 4_500_000,
      existingActiveAdvance: 0,
      estimatedSalary: 6_000_000,
      maxAdvancePercent: 0,
    });
    assert.equal(res.limitAmount, null);
    assert.equal(res.exceedsPercentLimit, false);
    assert.equal(res.exceedsEstimatedSalary, false);
  });

  it("flags noEstimatedSalary when estimated salary is 0 or negative", () => {
    const res = evaluateSalaryAdvanceLimit({
      amount: 1_000_000,
      existingActiveAdvance: 0,
      estimatedSalary: 0,
      maxAdvancePercent: 50,
    });
    assert.equal(res.noEstimatedSalary, true);
    assert.equal(res.exceedsEstimatedSalary, true);
  });
});
