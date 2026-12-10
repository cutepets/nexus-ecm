'use client';

import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Banknote,
  ChevronLeft,
  ChevronRight,
  Eye,
  Filter,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Wallet,
  XCircle,
} from 'lucide-react';
import { EmptyState } from '@/components/shared/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useEmployeeBranches } from '@/features/employees/api';
import {
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
  type CompensationEmployee,
} from '@/features/payroll/api';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import { cn } from '@/lib/utils';
import { formatVnDate } from '@/lib/vn-time';
import { useAuthStore } from '@/stores/auth-store';
import { PAYROLL_MESSAGES } from './payroll-messages';
import { PayslipStatusBadge } from './payslip-print-preview';
import {
  PAYMENT_METHOD_LABELS,
  PAYSLIP_PERMISSIONS,
  formatPayrollMonthLabel,
  getPayslipErrorMessage,
  vnCurrentPayrollMonth,
  vnCurrentYear,
} from './payslips-api';
import {
  CancelSalaryAdvanceDialog,
  SalaryAdvanceDialog,
  type SalaryAdvanceEmployeeContext,
} from './salary-advance-dialog';
import {
  SALARY_ADVANCE_STATUSES,
  SALARY_ADVANCE_STATUS_LABELS,
  useAdvanceDebtLedger,
  useEmployeeAdvanceDebtLedger,
  useMyAdvanceDebtLedger,
  useSalaryAdvances,
  type EmployeeAdvanceDebtSummary,
  type SalaryAdvanceRecord,
  type SalaryAdvanceStatus,
} from './salary-advances-api';

const DEFAULT_PAGE_SIZE = 20;

function DebtBalanceBadge({
  summary,
}: {
  summary: Pick<EmployeeAdvanceDebtSummary, 'employeeOwesAmount' | 'companyOwesAmount'>;
}) {
  if (summary.employeeOwesAmount > 0) {
    return (
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="whitespace-nowrap font-semibold tabular-nums text-red-600">
          -{formatVnd(summary.employeeOwesAmount)}
        </span>
        <Badge tone="red" className="text-[10px]">
          {PAYROLL_MESSAGES.ledger.balanceEmployeeOwes}
        </Badge>
      </div>
    );
  }
  if (summary.companyOwesAmount > 0) {
    return (
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="whitespace-nowrap font-semibold tabular-nums text-emerald-700">
          +{formatVnd(summary.companyOwesAmount)}
        </span>
        <Badge tone="amber" className="text-[10px]">
          {PAYROLL_MESSAGES.ledger.balanceCompanyOwes}
        </Badge>
      </div>
    );
  }
  return (
    <Badge tone="mint" className="text-[11px]">
      {PAYROLL_MESSAGES.ledger.balanceSettled}
    </Badge>
  );
}

function EmployeeLedgerDetailContent({
  employeeId,
  year,
  isSelf = false,
  canManage,
  onEditAdvance,
  onCancelAdvance,
  onCreateAdvance,
}: {
  employeeId: string;
  year?: number;
  isSelf?: boolean;
  canManage: boolean;
  onEditAdvance?: (adv: SalaryAdvanceRecord) => void;
  onCancelAdvance?: (adv: SalaryAdvanceRecord) => void;
  onCreateAdvance?: (ctx: SalaryAdvanceEmployeeContext) => void;
}) {
  const selfLedgerQuery = useMyAdvanceDebtLedger(year, isSelf);
  const empLedgerQuery = useEmployeeAdvanceDebtLedger(employeeId, year, !isSelf);
  const activeQuery = isSelf ? selfLedgerQuery : empLedgerQuery;

  if (activeQuery.isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-20 w-full rounded-xl" />
        <Skeleton className="h-32 w-full rounded-xl" />
      </div>
    );
  }

  if (activeQuery.isError || !activeQuery.data) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
      >
        <p className="font-semibold">{PAYROLL_MESSAGES.ledger.loadErrorTitle}</p>
        <p className="mt-1 text-xs text-red-800">{getPayslipErrorMessage(activeQuery.error)}</p>
        <div className="mt-3 flex justify-end">
          <Button type="button" size="sm" onClick={() => void activeQuery.refetch()}>
            <RefreshCw className="size-3.5" /> {PAYROLL_MESSAGES.actions.retry}
          </Button>
        </div>
      </div>
    );
  }

  const { summary, advances, periodSettlements } = activeQuery.data;

  return (
    <div className="space-y-4">
      {/* KPI Strip */}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-2.5">
        <div className="min-w-0 rounded-xl border border-border bg-canvas/50 p-2.5 sm:p-3">
          <dt className="truncate text-[11px] text-ink-muted">
            {PAYROLL_MESSAGES.ledger.kpiTotalAdvanced}
          </dt>
          <dd className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-ink">
            {formatVnd(summary.totalAdvanced)}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-border bg-canvas/50 p-2.5 sm:p-3">
          <dt className="truncate text-[11px] text-ink-muted">
            {PAYROLL_MESSAGES.ledger.kpiTotalDeducted}
          </dt>
          <dd className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-emerald-700">
            {formatVnd(summary.totalDeducted)}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-border bg-canvas/50 p-2.5 sm:p-3">
          <dt className="truncate text-[11px] text-ink-muted">
            {PAYROLL_MESSAGES.ledger.kpiPendingDraft}
          </dt>
          <dd className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-amber-700">
            {formatVnd(summary.pendingDraftAdvance)}
          </dd>
        </div>
        <div className="min-w-0 rounded-xl border border-border bg-canvas/50 p-2.5 sm:p-3">
          <dt className="truncate text-[11px] text-ink-muted">
            {PAYROLL_MESSAGES.ledger.kpiEmployeeOwes}
          </dt>
          <dd className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-red-600">
            {formatVnd(summary.employeeOwesAmount)}
          </dd>
        </div>
        <div className="col-span-2 min-w-0 rounded-xl border border-border bg-canvas/50 p-2.5 sm:col-span-1 sm:p-3">
          <dt className="truncate text-[11px] text-ink-muted">
            {PAYROLL_MESSAGES.ledger.kpiCompanyOwes}
          </dt>
          <dd className="mt-1 whitespace-nowrap text-sm font-bold tabular-nums text-cyan-700">
            {formatVnd(summary.companyOwesAmount)}
          </dd>
        </div>
      </dl>

      {/* Advances list */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
            {PAYROLL_MESSAGES.ledger.advancesSectionTitle(advances.length)}
          </h4>
          {canManage && onCreateAdvance ? (
            <Button
              type="button"
              size="sm"
              onClick={() =>
                onCreateAdvance({
                  employeeId: summary.employeeId,
                  employeeNo: summary.employeeNo,
                  fullName: summary.fullName,
                  branchName: summary.branchName,
                  existingAdvanceTotal: summary.pendingDraftAdvance,
                })
              }
            >
              <Plus className="size-3.5" /> {PAYROLL_MESSAGES.actions.advance}
            </Button>
          ) : null}
        </div>

        {advances.length > 0 ? (
          <div className="space-y-2">
            {advances.map((adv) => {
              const isMutable =
                canManage &&
                adv.status === 'ACTIVE' &&
                (!adv.payslipStatus || adv.payslipStatus === 'DRAFT');
              return (
                <div key={adv.id} className="rounded-xl border border-border bg-card p-3 text-xs">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-ink">
                          {formatPayrollMonthLabel(adv.payrollMonth)}
                        </span>
                        <span className="tabular-nums text-ink-muted">
                          · {formatVnDate(adv.advanceDate)}
                        </span>
                        <Badge
                          tone={adv.status === 'ACTIVE' ? 'mint' : 'neutral'}
                          className="text-[10px]"
                        >
                          {SALARY_ADVANCE_STATUS_LABELS[adv.status]}
                        </Badge>
                        <Badge tone="cyan" className="text-[10px]">
                          {PAYMENT_METHOD_LABELS[adv.paymentMethod]}
                        </Badge>
                      </div>
                      <p className="text-ink-muted">{adv.reason}</p>
                      {adv.note ? <p className="text-ink-subtle">{adv.note}</p> : null}
                      {adv.status === 'CANCELLED' && adv.cancelReason ? (
                        <p className="text-rose-700">
                          {PAYROLL_MESSAGES.ledger.colReason}: {adv.cancelReason}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span
                        className={cn(
                          'text-sm font-bold tabular-nums',
                          adv.status === 'CANCELLED'
                            ? 'text-ink-subtle line-through'
                            : 'text-rose-700',
                        )}
                      >
                        {formatVnd(adv.amount)}
                      </span>
                      {isMutable ? (
                        <div className="flex items-center gap-1">
                          {onEditAdvance ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => onEditAdvance(adv)}
                            >
                              <Pencil className="size-3" /> {PAYROLL_MESSAGES.actions.edit}
                            </Button>
                          ) : null}
                          {onCancelAdvance ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                              onClick={() => onCancelAdvance(adv)}
                            >
                              <XCircle className="size-3" /> {PAYROLL_MESSAGES.actions.cancel}
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border bg-canvas/40 p-4 text-center text-xs text-ink-muted">
            {PAYROLL_MESSAGES.ledger.emptyAdvancesTitle}
          </p>
        )}
      </section>

      {/* Period settlements */}
      <section className="space-y-2.5">
        <h4 className="text-xs font-semibold uppercase tracking-wide text-ink-subtle">
          {PAYROLL_MESSAGES.ledger.settlementsSectionTitle(periodSettlements.length)}
        </h4>
        {periodSettlements.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[620px] border-collapse text-xs">
              <thead>
                <tr className="border-b border-border bg-canvas/50 text-left text-ink-subtle">
                  <th className="px-3 py-2 font-medium">
                    {PAYROLL_MESSAGES.ledger.colPayrollMonth}
                  </th>
                  <th className="px-3 py-2 font-medium">{PAYROLL_MESSAGES.ledger.colStatus}</th>
                  <th className="px-3 py-2 text-right font-medium">
                    {PAYROLL_MESSAGES.ledger.colAdvanceDeduction}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {PAYROLL_MESSAGES.ledger.colPreviousDebt}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {PAYROLL_MESSAGES.ledger.colNetPay}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {PAYROLL_MESSAGES.ledger.colPaid}
                  </th>
                  <th className="px-3 py-2 text-right font-medium">
                    {PAYROLL_MESSAGES.ledger.colCarryOver}
                  </th>
                </tr>
              </thead>
              <tbody>
                {periodSettlements.map((row) => (
                  <tr key={row.payslipId} className="border-b border-border/70 last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-2 font-medium text-ink">
                      {formatPayrollMonthLabel(row.payrollMonth)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2">
                      <PayslipStatusBadge
                        status={row.status}
                        isPartialPayment={row.isPartialPayment}
                      />
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-rose-700">
                      {formatVnd(row.advanceDeduction)}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap px-3 py-2 text-right tabular-nums',
                        row.previousDebt < 0
                          ? 'text-rose-700'
                          : row.previousDebt > 0
                            ? 'text-emerald-700'
                            : 'text-ink-subtle',
                      )}
                    >
                      {formatSignedVnd(row.previousDebt)}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums',
                        row.netPay < 0 ? 'text-red-600' : 'text-ink',
                      )}
                    >
                      {formatVnd(row.netPay)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right tabular-nums text-ink">
                      {row.paidAmount !== null && row.paidAmount !== undefined
                        ? formatVnd(row.paidAmount)
                        : PAYROLL_MESSAGES.table.dash}
                    </td>
                    <td
                      className={cn(
                        'whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums',
                        row.carryOverToNextMonth < 0
                          ? 'text-red-600'
                          : row.carryOverToNextMonth > 0
                            ? 'text-emerald-700'
                            : 'text-ink-subtle',
                      )}
                    >
                      {formatSignedVnd(row.carryOverToNextMonth)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="rounded-xl border border-dashed border-border bg-canvas/40 p-4 text-center text-xs text-ink-muted">
            {PAYROLL_MESSAGES.ledger.emptySettlements}
          </p>
        )}
      </section>
    </div>
  );
}

export interface SalaryAdvanceLedgerProps {
  defaultMonth?: string;
}

export function SalaryAdvanceLedger({ defaultMonth }: SalaryAdvanceLedgerProps = {}) {
  const user = useAuthStore((s) => s.user);
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const updateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
  const isSelfScope = readScope === 'SELF';
  const canManage = updateScope === 'ALL' || updateScope === 'BRANCH';

  const currentYear = useMemo(() => vnCurrentYear(), []);
  const yearOptions = useMemo(
    () => [currentYear + 1, currentYear, currentYear - 1, currentYear - 2],
    [currentYear],
  );

  const [subTab, setSubTab] = useState<'ledger' | 'advances'>('ledger');

  // Ledger filters
  const [ledgerYear, setLedgerYear] = useState<string>('');
  const [ledgerBranchId, setLedgerBranchId] = useState('');
  const [ledgerSearchInput, setLedgerSearchInput] = useState('');
  const [ledgerSearch, setLedgerSearch] = useState('');
  const [onlyWithBalance, setOnlyWithBalance] = useState(false);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [ledgerFilterOpen, setLedgerFilterOpen] = useState(false);
  const ledgerComposingRef = useRef(false);

  // Advances list filters
  const [advMonth, setAdvMonth] = useState<string>(defaultMonth ?? vnCurrentPayrollMonth());
  const [advBranchId, setAdvBranchId] = useState('');
  const [advStatus, setAdvStatus] = useState<SalaryAdvanceStatus | ''>('');
  const [advSearchInput, setAdvSearchInput] = useState('');
  const [advSearch, setAdvSearch] = useState('');
  const [advPage, setAdvPage] = useState(1);
  const [advFilterOpen, setAdvFilterOpen] = useState(false);
  const advComposingRef = useRef(false);

  const ledgerActiveFilterCount =
    (ledgerYear ? 1 : 0) + (ledgerBranchId ? 1 : 0) + (onlyWithBalance ? 1 : 0);
  const advActiveFilterCount = (advMonth ? 1 : 0) + (advBranchId ? 1 : 0) + (advStatus ? 1 : 0);

  // Modals
  const [detailEmployee, setDetailEmployee] = useState<EmployeeAdvanceDebtSummary | null>(null);
  const [advanceDialogOpen, setAdvanceDialogOpen] = useState(false);
  const [advanceEmployeeCtx, setAdvanceEmployeeCtx] = useState<SalaryAdvanceEmployeeContext | null>(
    null,
  );
  const [editingAdvance, setEditingAdvance] = useState<SalaryAdvanceRecord | null>(null);
  const [cancellingAdvance, setCancellingAdvance] = useState<SalaryAdvanceRecord | null>(null);

  const branchesQuery = useEmployeeBranches();
  const branchOptions = branchesQuery.data ?? [];

  const ledgerQuery = useAdvanceDebtLedger(
    {
      year: ledgerYear ? Number(ledgerYear) : undefined,
      branchId: ledgerBranchId || undefined,
      search: ledgerSearch.trim() || undefined,
      onlyWithBalance: onlyWithBalance || undefined,
      page: ledgerPage,
      pageSize: DEFAULT_PAGE_SIZE,
    },
    !isSelfScope && subTab === 'ledger',
  );

  const advancesQuery = useSalaryAdvances(
    {
      payrollMonth: advMonth || undefined,
      branchId: advBranchId || undefined,
      status: advStatus || undefined,
      search: advSearch.trim() || undefined,
      page: advPage,
      pageSize: DEFAULT_PAGE_SIZE,
    },
    !isSelfScope && subTab === 'advances',
  );

  const openCreateAdvance = (ctx?: SalaryAdvanceEmployeeContext | null) => {
    setEditingAdvance(null);
    setAdvanceEmployeeCtx(ctx ?? null);
    setAdvanceDialogOpen(true);
  };

  const openEditAdvance = (adv: SalaryAdvanceRecord) => {
    setAdvanceEmployeeCtx({
      employeeId: adv.employeeId,
      employeeNo: adv.employeeNo,
      fullName: adv.fullName,
      branchName: adv.branchName,
    });
    setEditingAdvance(adv);
    setAdvanceDialogOpen(true);
  };

  if (isSelfScope) {
    return (
      <section className="space-y-4 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold text-ink">
            <Wallet className="size-4 text-ink-muted" aria-hidden="true" />
            {PAYROLL_MESSAGES.ledger.title}
          </h2>
          <Select
            aria-label={PAYROLL_MESSAGES.filters.yearAria}
            value={ledgerYear}
            onChange={(event) => setLedgerYear(event.target.value)}
            className="h-9 w-36"
          >
            <option value="">{PAYROLL_MESSAGES.filters.yearAll}</option>
            {yearOptions.map((y) => (
              <option key={y} value={String(y)}>
                Năm {y}
              </option>
            ))}
          </Select>
        </div>

        <EmployeeLedgerDetailContent
          employeeId={user?.employeeId ?? ''}
          year={ledgerYear ? Number(ledgerYear) : undefined}
          isSelf
          canManage={false}
        />
      </section>
    );
  }

  const ledgerSummary = ledgerQuery.data?.summary;
  const ledgerItems = ledgerQuery.data?.items ?? [];
  const advanceItems = advancesQuery.data?.items ?? [];

  return (
    <div className="space-y-4">
      {/* Sub-navigation + Create button */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="inline-flex rounded-xl border border-border bg-card p-1 shadow-card">
          <button
            type="button"
            onClick={() => setSubTab('ledger')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
              subTab === 'ledger' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
            )}
          >
            {PAYROLL_MESSAGES.ledger.subTabLedger}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('advances')}
            className={cn(
              'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
              subTab === 'advances' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
            )}
          >
            {PAYROLL_MESSAGES.ledger.subTabAdvances}
          </button>
        </div>

        {canManage ? (
          <Button
            type="button"
            size="sm"
            className="min-h-9"
            onClick={() => openCreateAdvance(null)}
          >
            <Banknote className="size-3.5" /> {PAYROLL_MESSAGES.actions.advance}
          </Button>
        ) : null}
      </div>

      {/* KPI Strip */}
      {subTab === 'ledger' && ledgerSummary ? (
        <dl className="grid grid-cols-2 gap-2.5 sm:gap-3 lg:grid-cols-5">
          <div className="min-w-0 rounded-card border border-border bg-card p-3 shadow-card sm:p-3.5">
            <dt className="truncate text-xs text-ink-muted">
              {PAYROLL_MESSAGES.ledger.kpiTotalAdvanced}
            </dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-ink">
              {formatVnd(ledgerSummary.totalAdvanced)}
            </dd>
          </div>
          <div className="min-w-0 rounded-card border border-border bg-card p-3 shadow-card sm:p-3.5">
            <dt className="truncate text-xs text-ink-muted">
              {PAYROLL_MESSAGES.ledger.kpiTotalDeducted}
            </dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-emerald-700">
              {formatVnd(ledgerSummary.totalDeducted)}
            </dd>
          </div>
          <div className="min-w-0 rounded-card border border-border bg-card p-3 shadow-card sm:p-3.5">
            <dt className="truncate text-xs text-ink-muted">
              {PAYROLL_MESSAGES.ledger.kpiPendingDraft}
            </dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-amber-700">
              {formatVnd(ledgerSummary.totalPendingDraftAdvance)}
            </dd>
          </div>
          <div className="min-w-0 rounded-card border border-border bg-card p-3 shadow-card sm:p-3.5">
            <dt className="truncate text-xs text-ink-muted">
              {PAYROLL_MESSAGES.ledger.kpiEmployeeOwes}
            </dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-red-600">
              {formatVnd(ledgerSummary.totalEmployeeOwes)}
            </dd>
          </div>
          <div className="col-span-2 min-w-0 rounded-card border border-border bg-card p-3 shadow-card sm:p-3.5 lg:col-span-1">
            <dt className="truncate text-xs text-ink-muted">
              {PAYROLL_MESSAGES.ledger.kpiCompanyOwes}
            </dt>
            <dd className="mt-1 whitespace-nowrap text-base font-bold tabular-nums text-cyan-700">
              {formatVnd(ledgerSummary.totalCompanyOwes)}
            </dd>
          </div>
        </dl>
      ) : null}

      {subTab === 'ledger' ? (
        <>
          {/* Mobile compact search + filter sheet button */}
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <Input
              value={ledgerSearchInput}
              onCompositionStart={() => {
                ledgerComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                ledgerComposingRef.current = false;
                const val = event.currentTarget.value;
                setLedgerSearchInput(val);
                setLedgerSearch(val);
                setLedgerPage(1);
              }}
              onChange={(event) => {
                const val = event.target.value;
                setLedgerSearchInput(val);
                if (!ledgerComposingRef.current) {
                  setLedgerSearch(val);
                  setLedgerPage(1);
                }
              }}
              aria-label={PAYROLL_MESSAGES.filters.searchAria}
              placeholder={PAYROLL_MESSAGES.filters.searchPlaceholder}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-10 shrink-0 whitespace-nowrap bg-card"
              onClick={() => setLedgerFilterOpen(true)}
            >
              <Filter className="size-4 shrink-0" />
              <span>{PAYROLL_MESSAGES.actions.filter}</span>
              {ledgerActiveFilterCount > 0 ? (
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                  {ledgerActiveFilterCount}
                </span>
              ) : null}
            </Button>
          </div>

          {/* Desktop Filters */}
          <section className="hidden rounded-card border border-border bg-card p-3.5 shadow-card md:block">
            <div className="flex flex-wrap items-center gap-2.5">
              <Select
                aria-label={PAYROLL_MESSAGES.filters.yearAria}
                value={ledgerYear}
                onChange={(event) => {
                  setLedgerYear(event.target.value);
                  setLedgerPage(1);
                }}
                className="w-full sm:w-36"
              >
                <option value="">{PAYROLL_MESSAGES.filters.yearAll}</option>
                {yearOptions.map((y) => (
                  <option key={y} value={String(y)}>
                    Năm {y}
                  </option>
                ))}
              </Select>

              <Select
                aria-label={PAYROLL_MESSAGES.filters.branchAria}
                value={ledgerBranchId}
                onChange={(event) => {
                  setLedgerBranchId(event.target.value);
                  setLedgerPage(1);
                }}
                className="w-full sm:w-48"
              >
                <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
                {branchOptions.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>

              <Input
                value={ledgerSearchInput}
                onCompositionStart={() => {
                  ledgerComposingRef.current = true;
                }}
                onCompositionEnd={(event) => {
                  ledgerComposingRef.current = false;
                  const val = event.currentTarget.value;
                  setLedgerSearchInput(val);
                  setLedgerSearch(val);
                  setLedgerPage(1);
                }}
                onChange={(event) => {
                  const val = event.target.value;
                  setLedgerSearchInput(val);
                  if (!ledgerComposingRef.current) {
                    setLedgerSearch(val);
                    setLedgerPage(1);
                  }
                }}
                aria-label={PAYROLL_MESSAGES.filters.searchAria}
                placeholder={PAYROLL_MESSAGES.filters.searchPlaceholder}
                className="w-full sm:w-56"
              />

              <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2 text-xs font-medium text-ink">
                <input
                  type="checkbox"
                  checked={onlyWithBalance}
                  onChange={(event) => {
                    setOnlyWithBalance(event.target.checked);
                    setLedgerPage(1);
                  }}
                  className="size-3.5 accent-ink"
                />
                <span>{PAYROLL_MESSAGES.ledger.onlyWithBalance}</span>
              </label>

              {ledgerYear || ledgerBranchId || ledgerSearchInput || onlyWithBalance ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setLedgerYear('');
                    setLedgerBranchId('');
                    setLedgerSearchInput('');
                    setLedgerSearch('');
                    setOnlyWithBalance(false);
                    setLedgerPage(1);
                  }}
                >
                  <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                </Button>
              ) : null}
            </div>
          </section>

          {/* Content */}
          {ledgerQuery.isLoading ? (
            <div className="space-y-2.5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-14 w-full rounded-card" />
              ))}
            </div>
          ) : ledgerQuery.isError ? (
            <div
              role="alert"
              className="rounded-card border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" />
                <div>
                  <p className="font-semibold">{PAYROLL_MESSAGES.ledger.loadErrorTitle}</p>
                  <p className="mt-0.5 text-xs text-red-800">
                    {getPayslipErrorMessage(ledgerQuery.error)}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <Button type="button" size="sm" onClick={() => void ledgerQuery.refetch()}>
                  <RefreshCw className="size-3.5" /> {PAYROLL_MESSAGES.actions.retry}
                </Button>
              </div>
            </div>
          ) : ledgerItems.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title={PAYROLL_MESSAGES.ledger.emptyLedgerTitle}
              className="border border-border bg-card"
            />
          ) : (
            <>
              {/* Mobile cards */}
              <div className="space-y-2.5 md:hidden">
                {ledgerItems.map((row) => (
                  <div
                    key={row.employeeId}
                    role="button"
                    tabIndex={0}
                    onClick={() => setDetailEmployee(row)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setDetailEmployee(row);
                      }
                    }}
                    className="rounded-card border border-border bg-card p-3.5 shadow-card"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-ink">{row.fullName}</p>
                        <p className="text-xs text-ink-muted">
                          {row.employeeNo} · {row.branchName || PAYROLL_MESSAGES.table.dash}
                        </p>
                      </div>
                      <DebtBalanceBadge summary={row} />
                    </div>
                    <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2 text-xs">
                      <div className="min-w-0">
                        <span className="block truncate text-ink-subtle">
                          {PAYROLL_MESSAGES.ledger.colTotalAdvanced}
                        </span>
                        <p className="whitespace-nowrap font-semibold tabular-nums text-ink">
                          {formatVnd(row.totalAdvanced)}
                        </p>
                      </div>
                      <div className="min-w-0">
                        <span className="block truncate text-ink-subtle">
                          {PAYROLL_MESSAGES.ledger.colTotalDeducted}
                        </span>
                        <p className="whitespace-nowrap font-semibold tabular-nums text-emerald-700">
                          {formatVnd(row.totalDeducted)}
                        </p>
                      </div>
                      <div className="min-w-0 text-right">
                        <span className="block truncate text-ink-subtle">
                          {PAYROLL_MESSAGES.ledger.colPendingDraft}
                        </span>
                        <p className="whitespace-nowrap font-semibold tabular-nums text-amber-700">
                          {formatVnd(row.pendingDraftAdvance)}
                        </p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto rounded-card border border-border bg-card shadow-card md:block">
                <table className="w-full min-w-[820px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colEmployee}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colBranch}</th>
                      <th className="px-3 py-3 text-right">
                        {PAYROLL_MESSAGES.ledger.colTotalAdvanced}
                      </th>
                      <th className="px-3 py-3 text-right">
                        {PAYROLL_MESSAGES.ledger.colTotalDeducted}
                      </th>
                      <th className="px-3 py-3 text-right">
                        {PAYROLL_MESSAGES.ledger.colPendingDraft}
                      </th>
                      <th className="px-3 py-3 text-right">
                        {PAYROLL_MESSAGES.ledger.colDebtBalance}
                      </th>
                      <th className="px-3 py-3 text-right">
                        {PAYROLL_MESSAGES.ledger.colAdvanceCount}
                      </th>
                      <th className="px-3 py-3 text-right">{PAYROLL_MESSAGES.ledger.colActions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerItems.map((row) => (
                      <tr
                        key={row.employeeId}
                        onClick={() => setDetailEmployee(row)}
                        className="cursor-pointer border-b border-border/70 last:border-b-0 hover:bg-canvas/50"
                      >
                        <td className="whitespace-nowrap px-3 py-3">
                          <div className="font-medium text-ink">{row.fullName}</div>
                          <div className="text-xs tabular-nums text-ink-muted">
                            {row.employeeNo}
                          </div>
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-ink-muted">
                          {row.branchName || PAYROLL_MESSAGES.table.dash}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink">
                          {formatVnd(row.totalAdvanced)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-emerald-700">
                          {formatVnd(row.totalDeducted)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-amber-700">
                          {formatVnd(row.pendingDraftAdvance)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right">
                          <DebtBalanceBadge summary={row} />
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-right tabular-nums text-ink-muted">
                          {row.activeAdvanceCount}
                        </td>
                        <td
                          className="whitespace-nowrap px-3 py-3 text-right"
                          onClick={(event) => event.stopPropagation()}
                        >
                          <div className="inline-flex items-center gap-1">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setDetailEmployee(row)}
                            >
                              <Eye className="size-3.5" /> {PAYROLL_MESSAGES.actions.view}
                            </Button>
                            {canManage ? (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  openCreateAdvance({
                                    employeeId: row.employeeId,
                                    employeeNo: row.employeeNo,
                                    fullName: row.fullName,
                                    branchName: row.branchName,
                                    existingAdvanceTotal: row.pendingDraftAdvance,
                                  })
                                }
                              >
                                <Banknote className="size-3.5" /> {PAYROLL_MESSAGES.actions.advance}
                              </Button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {ledgerQuery.data && ledgerQuery.data.totalPages > 1 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card px-4 py-2.5 text-xs text-ink-muted shadow-card">
                  <span>
                    {PAYROLL_MESSAGES.pagination.itemSummary(
                      ledgerQuery.data.page,
                      ledgerQuery.data.totalPages,
                      ledgerQuery.data.total,
                      'nhân viên',
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={ledgerPage <= 1}
                      onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="size-3.5" /> {PAYROLL_MESSAGES.actions.prevPage}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={ledgerPage >= ledgerQuery.data.totalPages}
                      onClick={() =>
                        setLedgerPage((p) => Math.min(ledgerQuery.data!.totalPages, p + 1))
                      }
                    >
                      {PAYROLL_MESSAGES.actions.nextPage} <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </>
      ) : (
        <>
          {/* Mobile compact search + filter sheet button */}
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <Input
              value={advSearchInput}
              onCompositionStart={() => {
                advComposingRef.current = true;
              }}
              onCompositionEnd={(event) => {
                advComposingRef.current = false;
                const val = event.currentTarget.value;
                setAdvSearchInput(val);
                setAdvSearch(val);
                setAdvPage(1);
              }}
              onChange={(event) => {
                const val = event.target.value;
                setAdvSearchInput(val);
                if (!advComposingRef.current) {
                  setAdvSearch(val);
                  setAdvPage(1);
                }
              }}
              aria-label={PAYROLL_MESSAGES.filters.searchAria}
              placeholder={PAYROLL_MESSAGES.filters.searchPlaceholder}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-10 shrink-0 whitespace-nowrap bg-card"
              onClick={() => setAdvFilterOpen(true)}
            >
              <Filter className="size-4 shrink-0" />
              <span>{PAYROLL_MESSAGES.actions.filter}</span>
              {advActiveFilterCount > 0 ? (
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                  {advActiveFilterCount}
                </span>
              ) : null}
            </Button>
          </div>

          {/* Desktop Advances list filters */}
          <section className="hidden rounded-card border border-border bg-card p-3.5 shadow-card md:block">
            <div className="flex flex-wrap items-center gap-2.5">
              <MonthSelectPicker
                value={advMonth}
                allowClear
                placeholder="Tất cả tháng"
                aria-label={PAYROLL_MESSAGES.filters.monthAria}
                onChange={(next) => {
                  setAdvMonth(next);
                  setAdvPage(1);
                }}
                className="w-full sm:w-auto"
              />

              <Select
                aria-label={PAYROLL_MESSAGES.filters.branchAria}
                value={advBranchId}
                onChange={(event) => {
                  setAdvBranchId(event.target.value);
                  setAdvPage(1);
                }}
                className="w-full sm:w-48"
              >
                <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
                {branchOptions.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name}
                  </option>
                ))}
              </Select>

              <Select
                aria-label={PAYROLL_MESSAGES.filters.statusAria}
                value={advStatus}
                onChange={(event) => {
                  setAdvStatus(event.target.value as SalaryAdvanceStatus | '');
                  setAdvPage(1);
                }}
                className="w-full sm:w-40"
              >
                <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
                {SALARY_ADVANCE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {SALARY_ADVANCE_STATUS_LABELS[st]}
                  </option>
                ))}
              </Select>

              <Input
                value={advSearchInput}
                onCompositionStart={() => {
                  advComposingRef.current = true;
                }}
                onCompositionEnd={(event) => {
                  advComposingRef.current = false;
                  const val = event.currentTarget.value;
                  setAdvSearchInput(val);
                  setAdvSearch(val);
                  setAdvPage(1);
                }}
                onChange={(event) => {
                  const val = event.target.value;
                  setAdvSearchInput(val);
                  if (!advComposingRef.current) {
                    setAdvSearch(val);
                    setAdvPage(1);
                  }
                }}
                aria-label={PAYROLL_MESSAGES.filters.searchAria}
                placeholder={PAYROLL_MESSAGES.filters.searchPlaceholder}
                className="w-full sm:w-52"
              />
            </div>
          </section>

          {advancesQuery.isLoading ? (
            <div className="space-y-2.5">
              {Array.from({ length: 4 }).map((_, idx) => (
                <Skeleton key={idx} className="h-14 w-full rounded-card" />
              ))}
            </div>
          ) : advanceItems.length === 0 ? (
            <EmptyState
              icon={Banknote}
              title={PAYROLL_MESSAGES.ledger.emptyAdvancesTitle}
              className="border border-border bg-card"
            />
          ) : (
            <>
              {/* Mobile cards */}
              <div className="space-y-2.5 md:hidden">
                {advanceItems.map((adv) => {
                  const isMutable =
                    canManage &&
                    adv.status === 'ACTIVE' &&
                    (!adv.payslipStatus || adv.payslipStatus === 'DRAFT');
                  return (
                    <div
                      key={adv.id}
                      className="rounded-card border border-border bg-card p-3.5 shadow-card"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{adv.fullName}</p>
                          <p className="text-xs text-ink-muted">
                            {adv.employeeNo} · {formatPayrollMonthLabel(adv.payrollMonth)} ·{' '}
                            {formatVnDate(adv.advanceDate)}
                          </p>
                        </div>
                        <span
                          className={cn(
                            'shrink-0 font-bold tabular-nums',
                            adv.status === 'CANCELLED'
                              ? 'text-ink-subtle line-through'
                              : 'text-rose-700',
                          )}
                        >
                          {formatVnd(adv.amount)}
                        </span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Badge tone={adv.status === 'ACTIVE' ? 'mint' : 'neutral'}>
                          {SALARY_ADVANCE_STATUS_LABELS[adv.status]}
                        </Badge>
                        <Badge tone="cyan">{PAYMENT_METHOD_LABELS[adv.paymentMethod]}</Badge>
                      </div>
                      <p className="mt-2 text-xs text-ink-muted">{adv.reason}</p>
                      {isMutable ? (
                        <div className="mt-2.5 flex justify-end gap-1.5 border-t border-border/60 pt-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => openEditAdvance(adv)}
                          >
                            <Pencil className="size-3.5" /> {PAYROLL_MESSAGES.actions.edit}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                            onClick={() => setCancellingAdvance(adv)}
                          >
                            <XCircle className="size-3.5" /> {PAYROLL_MESSAGES.actions.cancel}
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {/* Desktop table */}
              <div className="hidden overflow-x-auto rounded-card border border-border bg-card shadow-card md:block">
                <table className="w-full min-w-[820px] border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colAdvanceDate}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colEmployee}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colPayrollMonth}</th>
                      <th className="px-3 py-3 text-right">{PAYROLL_MESSAGES.ledger.colAmount}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colPaymentMethod}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colReason}</th>
                      <th className="px-3 py-3">{PAYROLL_MESSAGES.ledger.colStatus}</th>
                      <th className="px-3 py-3 text-right">{PAYROLL_MESSAGES.ledger.colActions}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {advanceItems.map((adv) => {
                      const isMutable =
                        canManage &&
                        adv.status === 'ACTIVE' &&
                        (!adv.payslipStatus || adv.payslipStatus === 'DRAFT');
                      return (
                        <tr key={adv.id} className="border-b border-border/70 last:border-b-0">
                          <td className="whitespace-nowrap px-3 py-3 tabular-nums text-ink-muted">
                            {formatVnDate(adv.advanceDate)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <div className="font-medium text-ink">{adv.fullName}</div>
                            <div className="text-xs text-ink-muted">{adv.employeeNo}</div>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-ink-muted">
                            {formatPayrollMonthLabel(adv.payrollMonth)}
                          </td>
                          <td
                            className={cn(
                              'whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums',
                              adv.status === 'CANCELLED'
                                ? 'text-ink-subtle line-through'
                                : 'text-rose-700',
                            )}
                          >
                            {formatVnd(adv.amount)}
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <Badge tone="cyan">{PAYMENT_METHOD_LABELS[adv.paymentMethod]}</Badge>
                          </td>
                          <td className="max-w-56 truncate px-3 py-3 text-xs text-ink-muted">
                            <span title={adv.reason}>{adv.reason}</span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3">
                            <Badge tone={adv.status === 'ACTIVE' ? 'mint' : 'neutral'}>
                              {SALARY_ADVANCE_STATUS_LABELS[adv.status]}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right">
                            {isMutable ? (
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openEditAdvance(adv)}
                                >
                                  <Pencil className="size-3.5" /> {PAYROLL_MESSAGES.actions.edit}
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="text-rose-700 hover:bg-rose-50 hover:text-rose-800"
                                  onClick={() => setCancellingAdvance(adv)}
                                >
                                  <XCircle className="size-3.5" /> {PAYROLL_MESSAGES.actions.cancel}
                                </Button>
                              </div>
                            ) : (
                              <span className="text-xs text-ink-subtle">
                                {PAYROLL_MESSAGES.table.dash}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {advancesQuery.data && advancesQuery.data.totalPages > 1 ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-border bg-card px-4 py-2.5 text-xs text-ink-muted shadow-card">
                  <span>
                    {PAYROLL_MESSAGES.pagination.itemSummary(
                      advancesQuery.data.page,
                      advancesQuery.data.totalPages,
                      advancesQuery.data.total,
                      'khoản',
                    )}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={advPage <= 1}
                      onClick={() => setAdvPage((p) => Math.max(1, p - 1))}
                    >
                      <ChevronLeft className="size-3.5" /> {PAYROLL_MESSAGES.actions.prevPage}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={advPage >= advancesQuery.data.totalPages}
                      onClick={() =>
                        setAdvPage((p) => Math.min(advancesQuery.data!.totalPages, p + 1))
                      }
                    >
                      {PAYROLL_MESSAGES.actions.nextPage} <ChevronRight className="size-3.5" />
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </>
      )}

      {/* Employee Detail Ledger Dialog */}
      <Dialog
        open={Boolean(detailEmployee)}
        onOpenChange={(open) => {
          if (!open) setDetailEmployee(null);
        }}
      >
        <DialogContent className="max-h-[92dvh] max-w-3xl overflow-y-auto p-4 sm:p-6">
          {detailEmployee ? (
            <>
              <DialogTitle>
                {PAYROLL_MESSAGES.ledger.detailTitle(
                  detailEmployee.fullName,
                  detailEmployee.employeeNo,
                )}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {PAYROLL_MESSAGES.ledger.detailDescription}
              </DialogDescription>
              <div className="mt-4">
                <EmployeeLedgerDetailContent
                  employeeId={detailEmployee.employeeId}
                  year={ledgerYear ? Number(ledgerYear) : undefined}
                  canManage={canManage}
                  onEditAdvance={(adv) => openEditAdvance(adv)}
                  onCancelAdvance={(adv) => setCancellingAdvance(adv)}
                  onCreateAdvance={(ctx) => openCreateAdvance(ctx)}
                />
              </div>
            </>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Create / Edit Advance Dialog */}
      <SalaryAdvanceDialog
        open={advanceDialogOpen}
        onOpenChange={(open) => {
          setAdvanceDialogOpen(open);
          if (!open) {
            setEditingAdvance(null);
            setAdvanceEmployeeCtx(null);
          }
        }}
        employeeContext={advanceEmployeeCtx}
        defaultPayrollMonth={advMonth || defaultMonth || vnCurrentPayrollMonth()}
        editingAdvance={editingAdvance}
      />

      {/* Cancel Advance Dialog */}
      <CancelSalaryAdvanceDialog
        advance={cancellingAdvance}
        onOpenChange={(open) => {
          if (!open) setCancellingAdvance(null);
        }}
      />

      {/* Mobile Ledger Filter Sheet */}
      <Dialog open={ledgerFilterOpen} onOpenChange={setLedgerFilterOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogDescription>
          <div className="mt-4 space-y-3">
            <Select
              aria-label={PAYROLL_MESSAGES.filters.yearAria}
              value={ledgerYear}
              onChange={(event) => {
                setLedgerYear(event.target.value);
                setLedgerPage(1);
              }}
              className="w-full"
            >
              <option value="">{PAYROLL_MESSAGES.filters.yearAll}</option>
              {yearOptions.map((y) => (
                <option key={y} value={String(y)}>
                  Năm {y}
                </option>
              ))}
            </Select>
            <Select
              aria-label={PAYROLL_MESSAGES.filters.branchAria}
              value={ledgerBranchId}
              onChange={(event) => {
                setLedgerBranchId(event.target.value);
                setLedgerPage(1);
              }}
              className="w-full"
            >
              <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
              {branchOptions.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-border px-3 py-2.5 text-sm text-ink">
              <input
                type="checkbox"
                checked={onlyWithBalance}
                onChange={(event) => {
                  setOnlyWithBalance(event.target.checked);
                  setLedgerPage(1);
                }}
                className="size-4 accent-ink"
              />
              <span>{PAYROLL_MESSAGES.ledger.onlyWithBalance}</span>
            </label>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {ledgerActiveFilterCount > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setLedgerYear('');
                    setLedgerBranchId('');
                    setOnlyWithBalance(false);
                    setLedgerPage(1);
                  }}
                >
                  <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setLedgerFilterOpen(false)}>
                {PAYROLL_MESSAGES.actions.apply}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Mobile Advances Filter Sheet */}
      <Dialog open={advFilterOpen} onOpenChange={setAdvFilterOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogDescription>
          <div className="mt-4 space-y-3">
            <MonthSelectPicker
              value={advMonth}
              allowClear
              placeholder={PAYROLL_MESSAGES.filters.monthAll}
              aria-label={PAYROLL_MESSAGES.filters.monthAria}
              onChange={(next) => {
                setAdvMonth(next);
                setAdvPage(1);
              }}
              className="w-full"
            />
            <Select
              aria-label={PAYROLL_MESSAGES.filters.branchAria}
              value={advBranchId}
              onChange={(event) => {
                setAdvBranchId(event.target.value);
                setAdvPage(1);
              }}
              className="w-full"
            >
              <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
              {branchOptions.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label={PAYROLL_MESSAGES.filters.statusAria}
              value={advStatus}
              onChange={(event) => {
                setAdvStatus(event.target.value as SalaryAdvanceStatus | '');
                setAdvPage(1);
              }}
              className="w-full"
            >
              <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
              {SALARY_ADVANCE_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {SALARY_ADVANCE_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {advActiveFilterCount > 0 ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setAdvMonth('');
                    setAdvBranchId('');
                    setAdvStatus('');
                    setAdvPage(1);
                  }}
                >
                  <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setAdvFilterOpen(false)}>
                {PAYROLL_MESSAGES.actions.apply}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function EmployeeAdvanceDebtSection({ employee }: { employee: CompensationEmployee }) {
  const user = useAuthStore((s) => s.user);
  const isOwnProfile = Boolean(user?.employeeId && user.employeeId === employee.id);
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const updateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
  const canRead =
    readScope === 'ALL' || readScope === 'BRANCH' || (readScope === 'SELF' && isOwnProfile);
  const canManage = updateScope === 'ALL' || updateScope === 'BRANCH';

  const [advanceOpen, setAdvanceOpen] = useState(false);
  const [editingAdvance, setEditingAdvance] = useState<SalaryAdvanceRecord | null>(null);
  const [cancellingAdvance, setCancellingAdvance] = useState<SalaryAdvanceRecord | null>(null);

  if (!canRead) return null;

  return (
    <section className="space-y-4 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <Banknote className="size-4 text-ink-muted" aria-hidden="true" />
          {PAYROLL_MESSAGES.ledger.profileSectionTitle}
        </h3>
        {canManage ? (
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setEditingAdvance(null);
              setAdvanceOpen(true);
            }}
          >
            <Plus className="size-3.5" /> {PAYROLL_MESSAGES.actions.advance}
          </Button>
        ) : null}
      </div>

      <EmployeeLedgerDetailContent
        employeeId={employee.id}
        isSelf={isOwnProfile && readScope === 'SELF'}
        canManage={canManage}
        onEditAdvance={(adv) => {
          setEditingAdvance(adv);
          setAdvanceOpen(true);
        }}
        onCancelAdvance={(adv) => setCancellingAdvance(adv)}
      />

      <SalaryAdvanceDialog
        open={advanceOpen}
        onOpenChange={(open) => {
          setAdvanceOpen(open);
          if (!open) setEditingAdvance(null);
        }}
        employeeContext={{
          employeeId: employee.id,
          employeeNo: employee.employeeNo,
          fullName: employee.fullName,
          branchName: employee.branchName,
        }}
        editingAdvance={editingAdvance}
      />

      <CancelSalaryAdvanceDialog
        advance={cancellingAdvance}
        onOpenChange={(open) => {
          if (!open) setCancellingAdvance(null);
        }}
      />
    </section>
  );
}
