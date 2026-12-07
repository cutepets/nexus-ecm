export interface AdvanceLimitPreviewResult {
  projectedTotal: number;
  limitAmount: number | null;
  exceedsPercentLimit: boolean;
  exceedsEstimatedSalary: boolean;
  noEstimatedSalary: boolean;
}

/**
 * Pure helper to preview salary advance limit warnings before submit.
 * Mirrors Stage 2a backend soft-warning rules.
 */
export function evaluateSalaryAdvanceLimit(input: {
  amount: number;
  existingActiveAdvance: number;
  estimatedSalary: number | null | undefined;
  maxAdvancePercent: number | null | undefined;
}): AdvanceLimitPreviewResult {
  const safeAmount =
    Number.isFinite(input.amount) && input.amount > 0 ? input.amount : 0;
  const safeExisting =
    Number.isFinite(input.existingActiveAdvance) &&
    input.existingActiveAdvance > 0
      ? input.existingActiveAdvance
      : 0;
  const projectedTotal = safeExisting + safeAmount;
  const estimated =
    typeof input.estimatedSalary === "number" &&
    Number.isFinite(input.estimatedSalary)
      ? input.estimatedSalary
      : null;
  const percent =
    typeof input.maxAdvancePercent === "number" &&
    Number.isFinite(input.maxAdvancePercent) &&
    input.maxAdvancePercent > 0
      ? input.maxAdvancePercent
      : null;

  if (estimated === null) {
    return {
      projectedTotal,
      limitAmount: null,
      exceedsPercentLimit: false,
      exceedsEstimatedSalary: false,
      noEstimatedSalary: false,
    };
  }

  if (estimated <= 0) {
    return {
      projectedTotal,
      limitAmount: percent !== null ? 0 : null,
      exceedsPercentLimit: false,
      exceedsEstimatedSalary: safeAmount > 0,
      noEstimatedSalary: safeAmount > 0,
    };
  }

  const limitAmount =
    percent !== null ? Math.round((estimated * percent) / 100) : null;
  const exceedsEstimatedSalary = projectedTotal > estimated;
  const exceedsPercentLimit =
    limitAmount !== null && projectedTotal > limitAmount;

  return {
    projectedTotal,
    limitAmount,
    exceedsPercentLimit,
    exceedsEstimatedSalary,
    noEstimatedSalary: false,
  };
}
