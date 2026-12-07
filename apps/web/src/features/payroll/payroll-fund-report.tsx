"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDownRight,
  ArrowUpRight,
  Building2,
  RefreshCw,
  RotateCcw,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useEmployeeBranches } from "@/features/employees/api";
import {
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
} from "@/features/payroll/api";
import { MonthSelectPicker } from "@/features/reward-penalty/month-select-picker";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/auth-store";
import { PAYROLL_MESSAGES } from "./payroll-messages";
import { PayslipStatusBadge } from "./payslip-print-preview";
import { formatPercentChange } from "./payslip-stage3c-utils";
import {
  PAYSLIP_PERMISSIONS,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  usePayrollFundReport,
} from "./payslips-api";

const TREND_MONTH_OPTIONS = [3, 6, 12] as const;

function ComparisonDelta({
  diff,
  percent,
  isCurrency = true,
  previousLabel,
}: {
  diff: number;
  percent: number | null;
  isCurrency?: boolean;
  previousLabel: string;
}) {
  const isPositive = diff > 0;
  const isNegative = diff < 0;
  const formattedDiff = isCurrency
    ? formatSignedVnd(diff)
    : diff > 0
      ? `+${diff}`
      : String(diff);

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px] tabular-nums">
      <span
        className={cn(
          "inline-flex items-center gap-0.5 font-semibold",
          isPositive
            ? "text-emerald-700"
            : isNegative
              ? "text-rose-700"
              : "text-ink-subtle",
        )}
      >
        {isPositive ? (
          <ArrowUpRight className="size-3" aria-hidden="true" />
        ) : isNegative ? (
          <ArrowDownRight className="size-3" aria-hidden="true" />
        ) : null}
        {formattedDiff}
        {percent !== null ? ` (${formatPercentChange(percent)})` : ""}
      </span>
      <span className="text-ink-subtle">
        · {PAYROLL_MESSAGES.fundReport.vsPreviousMonth(previousLabel)}
      </span>
    </div>
  );
}

export function PayrollFundReport({ defaultMonth }: { defaultMonth: string }) {
  const user = useAuthStore((s) => s.user);
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const canReadReport = readScope === "ALL" || readScope === "BRANCH";

  const [month, setMonth] = useState(defaultMonth);
  const [branchId, setBranchId] = useState("");
  const [months, setMonths] = useState<number>(6);

  const branchesQuery = useEmployeeBranches();
  const branchOptions = useMemo(
    () => branchesQuery.data ?? [],
    [branchesQuery.data],
  );

  const reportQuery = usePayrollFundReport(
    {
      payrollMonth: month || undefined,
      branchId: branchId || undefined,
      months,
    },
    canReadReport,
  );

  const report = reportQuery.data ?? null;
  const previousLabel = report
    ? formatPayrollMonthLabel(report.previousMonth)
    : "";

  const maxTrendValue = useMemo(() => {
    if (!report?.monthlyTrend.length) return 1;
    const maxVal = Math.max(
      ...report.monthlyTrend.map((item) =>
        Math.max(item.totalNetPay, item.totalPaidAmount, 0),
      ),
    );
    return maxVal > 0 ? maxVal : 1;
  }, [report?.monthlyTrend]);

  if (!canReadReport) {
    return null;
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <section className="rounded-card border border-border bg-card p-3.5 shadow-card">
        <div className="flex flex-wrap items-center gap-2.5">
          <MonthSelectPicker
            value={month}
            onChange={(nextValue) => {
              if (nextValue) setMonth(nextValue);
            }}
            aria-label={PAYROLL_MESSAGES.filters.monthAria}
            className="w-full sm:w-auto"
          />

          <Select
            value={branchId}
            onChange={(event) => setBranchId(event.target.value)}
            aria-label={PAYROLL_MESSAGES.filters.branchAria}
            className="w-full sm:w-52"
          >
            <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
            {branchOptions.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>

          <Select
            value={String(months)}
            onChange={(event) => {
              const parsed = Number(event.target.value);
              if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 12) {
                setMonths(parsed);
              }
            }}
            aria-label={PAYROLL_MESSAGES.fundReport.trendRangeAria}
            className="w-full sm:w-44"
          >
            {TREND_MONTH_OPTIONS.map((m) => (
              <option key={m} value={String(m)}>
                {PAYROLL_MESSAGES.fundReport.trendRangeOption(m)}
              </option>
            ))}
          </Select>

          {branchId ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setBranchId("")}
            >
              <RotateCcw className="size-3.5" />{" "}
              {PAYROLL_MESSAGES.actions.clearFilters}
            </Button>
          ) : null}
        </div>
      </section>

      {reportQuery.isError ? (
        <div
          role="alert"
          className="rounded-card border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
        >
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
            <div className="space-y-1">
              <p className="font-semibold">
                {PAYROLL_MESSAGES.fundReport.loadErrorTitle}
              </p>
              <p className="text-xs text-red-800">
                {getPayslipErrorMessage(reportQuery.error)}
              </p>
            </div>
          </div>
          <div className="mt-3 flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() => void reportQuery.refetch()}
            >
              <RefreshCw className="size-3.5" /> {PAYROLL_MESSAGES.actions.retry}
            </Button>
          </div>
        </div>
      ) : reportQuery.isLoading ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, idx) => (
              <Skeleton key={idx} className="h-24 w-full rounded-card" />
            ))}
          </div>
          <Skeleton className="h-48 w-full rounded-card" />
          <Skeleton className="h-48 w-full rounded-card" />
        </div>
      ) : !report ? (
        <EmptyState
          title={PAYROLL_MESSAGES.fundReport.emptyTitle}
          className="border border-border bg-card"
        />
      ) : (
        <>
          {/* 1. KPI Summary with MoM Comparison */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiNetPay}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                {formatVnd(report.current.totalNetPay)}
              </p>
              <ComparisonDelta
                diff={report.comparison.netPayDiff}
                percent={report.comparison.netPayChangePercent}
                previousLabel={previousLabel}
              />
            </div>

            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiGrossPay}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                {formatVnd(report.current.totalGrossPay)}
              </p>
              <ComparisonDelta
                diff={report.comparison.grossPayDiff}
                percent={report.comparison.grossPayChangePercent}
                previousLabel={previousLabel}
              />
            </div>

            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiPaidAmount}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
                {formatVnd(report.current.totalPaidAmount)}
              </p>
              <p className="mt-1 text-[11px] tabular-nums text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiUnpaidSub(
                  formatVnd(report.current.totalUnpaidAmount),
                )}
              </p>
              <ComparisonDelta
                diff={report.comparison.paidAmountDiff}
                percent={report.comparison.paidAmountChangePercent}
                previousLabel={previousLabel}
              />
            </div>

            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <p className="text-xs text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiDeductions}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-rose-700">
                {formatVnd(report.current.totalDeductions)}
              </p>
              <p className="mt-1 text-[11px] tabular-nums text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiSiSub(
                  formatVnd(report.current.totalSocialInsuranceEmployee),
                  formatVnd(report.current.totalSocialInsuranceEmployer),
                )}
              </p>
              <ComparisonDelta
                diff={report.comparison.deductionsDiff}
                percent={report.comparison.deductionsChangePercent}
                previousLabel={previousLabel}
              />
            </div>

            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                <Users className="size-3.5" aria-hidden="true" />
                {PAYROLL_MESSAGES.fundReport.kpiEmployees}
              </p>
              <p className="mt-1 text-lg font-bold tabular-nums text-ink">
                {report.current.employeeCount}
              </p>
              <p className="mt-1 text-[11px] text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.kpiEmploymentMix(
                  report.current.fullTimeCount,
                  report.current.partTimeCount,
                )}
              </p>
              <ComparisonDelta
                diff={report.comparison.employeeCountDiff}
                percent={report.comparison.employeeCountChangePercent}
                isCurrency={false}
                previousLabel={previousLabel}
              />
            </div>
          </div>

          {/* 2. Breakdown by Branch */}
          <section className="space-y-3 rounded-card border border-border bg-card p-4 shadow-card">
            <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
              <Building2 className="size-4 text-ink-muted" aria-hidden="true" />
              {PAYROLL_MESSAGES.fundReport.branchSectionTitle}
            </h2>

            {report.byBranch.length === 0 ? (
              <p className="text-xs text-ink-muted">
                {PAYROLL_MESSAGES.fundReport.emptyBranch}
              </p>
            ) : (
              <>
                {/* Mobile cards */}
                <div className="space-y-2.5 md:hidden">
                  {report.byBranch.map((b) => (
                    <div
                      key={b.branchId ?? b.branchName}
                      className="rounded-xl border border-border bg-canvas/40 p-3 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-ink">
                          {b.branchName}
                        </span>
                        <Badge tone="neutral">
                          {b.current.employeeCount} NV
                        </Badge>
                      </div>
                      <div className="mt-2 grid grid-cols-2 gap-2 border-t border-border/60 pt-2">
                        <div>
                          <span className="text-ink-subtle">
                            {PAYROLL_MESSAGES.fundReport.colNetPay}
                          </span>
                          <p className="font-bold tabular-nums text-ink">
                            {formatVnd(b.current.totalNetPay)}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="text-ink-subtle">
                            {PAYROLL_MESSAGES.fundReport.colPaid}
                          </span>
                          <p className="font-semibold tabular-nums text-emerald-700">
                            {formatVnd(b.current.totalPaidAmount)}
                          </p>
                        </div>
                        <div>
                          <span className="text-ink-subtle">
                            {PAYROLL_MESSAGES.fundReport.colDiff}
                          </span>
                          <p
                            className={cn(
                              "font-medium tabular-nums",
                              b.netPayDiff > 0
                                ? "text-emerald-700"
                                : b.netPayDiff < 0
                                  ? "text-rose-700"
                                  : "text-ink-muted",
                            )}
                          >
                            {formatSignedVnd(b.netPayDiff)} (
                            {formatPercentChange(b.netPayChangePercent)})
                          </p>
                        </div>
                        <div className="text-right">
                          <span className="text-ink-subtle">
                            {PAYROLL_MESSAGES.fundReport.colAdvanceDebt}
                          </span>
                          <p className="font-medium tabular-nums text-orange-700">
                            {formatVnd(b.outstandingAdvanceDebt)}
                          </p>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop table */}
                <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
                  <table className="w-full min-w-[780px] border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                        <th className="px-3 py-2.5">
                          {PAYROLL_MESSAGES.fundReport.colBranch}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colEmployeeCount}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colGrossPay}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colDeductions}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colNetPay}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colPreviousNetPay}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colDiff}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colPaid}
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          {PAYROLL_MESSAGES.fundReport.colAdvanceDebt}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.byBranch.map((b) => (
                        <tr
                          key={b.branchId ?? b.branchName}
                          className="border-b border-border/70 last:border-0 hover:bg-canvas/40"
                        >
                          <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                            {b.branchName}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-muted">
                            {b.current.employeeCount}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                            {formatVnd(b.current.totalGrossPay)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-rose-700">
                            {formatVnd(b.current.totalDeductions)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold tabular-nums text-ink">
                            {formatVnd(b.current.totalNetPay)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-muted">
                            {formatVnd(b.previousNetPay)}
                          </td>
                          <td
                            className={cn(
                              "whitespace-nowrap px-3 py-2.5 text-right text-xs font-medium tabular-nums",
                              b.netPayDiff > 0
                                ? "text-emerald-700"
                                : b.netPayDiff < 0
                                  ? "text-rose-700"
                                  : "text-ink-subtle",
                            )}
                          >
                            {formatSignedVnd(b.netPayDiff)}
                            <span className="ml-1 opacity-80">
                              ({formatPercentChange(b.netPayChangePercent)})
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-emerald-700">
                            {formatVnd(b.current.totalPaidAmount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-orange-700">
                            {formatVnd(b.outstandingAdvanceDebt)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </section>

          {/* 3. Monthly Trend */}
          <section className="space-y-3 rounded-card border border-border bg-card p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <TrendingUp
                  className="size-4 text-ink-muted"
                  aria-hidden="true"
                />
                {PAYROLL_MESSAGES.fundReport.trendSectionTitle}
              </h2>
              <div className="flex items-center gap-3 text-xs text-ink-muted">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm bg-purple-600" />
                  {PAYROLL_MESSAGES.fundReport.legendNetPay}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm bg-emerald-500" />
                  {PAYROLL_MESSAGES.fundReport.legendPaid}
                </span>
              </div>
            </div>

            {report.monthlyTrend.length > 0 ? (
              <div className="space-y-3">
                <div className="space-y-2.5">
                  {report.monthlyTrend.map((point) => {
                    const netPct = Math.max(
                      0,
                      Math.min(
                        100,
                        Math.round((point.totalNetPay / maxTrendValue) * 100),
                      ),
                    );
                    const paidPct = Math.max(
                      0,
                      Math.min(
                        100,
                        Math.round(
                          (point.totalPaidAmount / maxTrendValue) * 100,
                        ),
                      ),
                    );
                    const isCurrent = point.payrollMonth === report.payrollMonth;
                    return (
                      <div
                        key={point.payrollMonth}
                        className={cn(
                          "rounded-xl border p-2.5 text-xs",
                          isCurrent
                            ? "border-purple-300 bg-purple-50/40"
                            : "border-border/70 bg-canvas/30",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-ink">
                            {formatPayrollMonthLabel(point.payrollMonth)}
                            <span className="ml-1.5 font-normal text-ink-subtle">
                              ({point.employeeCount} NV)
                            </span>
                          </span>
                          <div className="flex flex-wrap items-center gap-3 tabular-nums">
                            <span className="font-semibold text-ink">
                              {formatVnd(point.totalNetPay)}
                            </span>
                            <span className="text-emerald-700">
                              {PAYROLL_MESSAGES.fundReport.colPaid}:{" "}
                              {formatVnd(point.totalPaidAmount)}
                            </span>
                            {point.totalUnpaidAmount > 0 ? (
                              <span className="text-orange-700">
                                {PAYROLL_MESSAGES.fundReport.colUnpaid}:{" "}
                                {formatVnd(point.totalUnpaidAmount)}
                              </span>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2 space-y-1">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-border/60">
                            <div
                              className="h-full rounded-full bg-purple-600 transition-all"
                              style={{ width: `${netPct}%` }}
                            />
                          </div>
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-border/50">
                            <div
                              className="h-full rounded-full bg-emerald-500 transition-all"
                              style={{ width: `${paidPct}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </section>

          {/* 4. Outstanding Salary Advance & Carry-over Debt */}
          <section className="space-y-4 rounded-card border border-border bg-card p-4 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-ink">
                <Wallet className="size-4 text-ink-muted" aria-hidden="true" />
                {PAYROLL_MESSAGES.fundReport.debtSectionTitle}
              </h2>
              <Badge tone="orange">
                {PAYROLL_MESSAGES.fundReport.debtKpiDebtorsCount(
                  report.advanceDebtSummary.employeesWithDebtCount,
                )}
              </Badge>
            </div>

            <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  {PAYROLL_MESSAGES.fundReport.debtKpiActiveInMonth}
                </p>
                <p className="mt-1 text-base font-bold tabular-nums text-ink">
                  {formatVnd(
                    report.advanceDebtSummary.totalActiveAdvanceInMonth,
                  )}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  {PAYROLL_MESSAGES.fundReport.debtKpiPendingDraft}
                </p>
                <p className="mt-1 text-base font-bold tabular-nums text-amber-700">
                  {formatVnd(
                    report.advanceDebtSummary.totalPendingDraftAdvance,
                  )}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  {PAYROLL_MESSAGES.fundReport.debtKpiEmployeeOwes}
                </p>
                <p className="mt-1 text-base font-bold tabular-nums text-rose-700">
                  {formatVnd(report.advanceDebtSummary.totalEmployeeOwesAmount)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-canvas/40 p-3">
                <p className="text-[11px] text-ink-muted">
                  {PAYROLL_MESSAGES.fundReport.debtKpiCompanyOwes}
                </p>
                <p className="mt-1 text-base font-bold tabular-nums text-emerald-700">
                  {formatVnd(report.advanceDebtSummary.totalCompanyOwesAmount)}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                {PAYROLL_MESSAGES.fundReport.topDebtorsTitle}
              </h3>

              {report.advanceDebtSummary.topDebtors.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  {PAYROLL_MESSAGES.fundReport.emptyDebtors}
                </p>
              ) : (
                <>
                  {/* Mobile cards */}
                  <div className="space-y-2 md:hidden">
                    {report.advanceDebtSummary.topDebtors.map((debtor) => (
                      <div
                        key={debtor.employeeId}
                        className="rounded-xl border border-border bg-canvas/40 p-3 text-xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-ink">
                              {debtor.fullName}
                            </p>
                            <p className="text-ink-muted">
                              {[debtor.employeeNo, debtor.branchName]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          </div>
                          {debtor.latestPayslipStatus ? (
                            <PayslipStatusBadge
                              status={debtor.latestPayslipStatus}
                            />
                          ) : null}
                        </div>
                        <div className="mt-2 grid grid-cols-2 gap-2 border-t border-border/60 pt-2 tabular-nums">
                          <div>
                            <span className="text-ink-subtle">
                              {PAYROLL_MESSAGES.fundReport.colPendingDraft}
                            </span>
                            <p className="font-medium text-amber-700">
                              {formatVnd(debtor.pendingDraftAdvance)}
                            </p>
                          </div>
                          <div className="text-right">
                            <span className="text-ink-subtle">
                              {PAYROLL_MESSAGES.fundReport.colCarryOver}
                            </span>
                            <p
                              className={cn(
                                "font-bold",
                                debtor.carryOverDebt < 0
                                  ? "text-rose-700"
                                  : debtor.carryOverDebt > 0
                                    ? "text-emerald-700"
                                    : "text-ink-muted",
                              )}
                            >
                              {formatSignedVnd(debtor.carryOverDebt)}
                            </p>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Desktop table */}
                  <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
                    <table className="w-full min-w-[680px] border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                          <th className="px-3 py-2.5">
                            {PAYROLL_MESSAGES.fundReport.colEmployee}
                          </th>
                          <th className="px-3 py-2.5">
                            {PAYROLL_MESSAGES.fundReport.colBranch}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {PAYROLL_MESSAGES.fundReport.colPendingDraft}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {PAYROLL_MESSAGES.fundReport.debtKpiEmployeeOwes}
                          </th>
                          <th className="px-3 py-2.5 text-right">
                            {PAYROLL_MESSAGES.fundReport.debtKpiCompanyOwes}
                          </th>
                          <th className="px-3 py-2.5">
                            {PAYROLL_MESSAGES.fundReport.colLatestPeriod}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.advanceDebtSummary.topDebtors.map((debtor) => (
                          <tr
                            key={debtor.employeeId}
                            className="border-b border-border/70 last:border-0 hover:bg-canvas/40"
                          >
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <div className="font-medium text-ink">
                                {debtor.fullName}
                              </div>
                              <div className="text-xs text-ink-muted">
                                {debtor.employeeNo}
                              </div>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-ink-muted">
                              {debtor.branchName || PAYROLL_MESSAGES.table.dash}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-amber-700">
                              {formatVnd(debtor.pendingDraftAdvance)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-rose-700">
                              {formatVnd(debtor.employeeOwesAmount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold tabular-nums text-emerald-700">
                              {formatVnd(debtor.companyOwesAmount)}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2.5">
                              <div className="flex items-center gap-1.5">
                                <span className="text-xs text-ink-muted">
                                  {debtor.latestPayslipMonth
                                    ? formatPayrollMonthLabel(
                                        debtor.latestPayslipMonth,
                                      )
                                    : PAYROLL_MESSAGES.table.dash}
                                </span>
                                {debtor.latestPayslipStatus ? (
                                  <PayslipStatusBadge
                                    status={debtor.latestPayslipStatus}
                                  />
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
