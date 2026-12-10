'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  BarChart3,
  BellRing,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  CreditCard,
  Download,
  FileSpreadsheet,
  Files,
  Filter,
  Loader2,
  Lock,
  LockOpen,
  MessageSquare,
  MessageSquareWarning,
  MoreHorizontal,
  Printer,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Undo2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useEmployeeBranches, useEmployees } from '@/features/employees/api';
import {
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
} from '@/features/payroll/api';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import { cn, formatHours } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { PAYROLL_MESSAGES } from './payroll-messages';
import { collectDirectorEmployeeIds, excludeDirectorCandidates } from './director-filter';
import {
  ConfirmBatchPreLockDialog,
  LockPayrollPeriodDialog,
  PayrollPeriodLockedBanner,
  PayrollPeriodStatusBadge,
  PreLockWarningsBanner,
  UnlockPayrollPeriodDialog,
} from './payroll-period-controls';
import {
  canMarkPayslipDebt,
  canPayPayslip,
  getPayslipStatusConfig,
  getPayslipStatusFilterOptions,
  getPayslipSummaryStatuses,
  isPayslipReopenable,
  type PayslipStatusConfigOverrides,
} from './payroll-status-config';
import {
  EmployeeConfirmPayslipDialog,
  MarkDebtPayslipDialog,
  PayPayslipDialog,
  ReopenPayslipDialog,
  type PayslipActionTarget,
} from './payslip-action-dialogs';
import { PayslipDetailDialog } from './payslip-detail-dialog';
import {
  CreatePayslipDisputeDialog,
  PayrollDisputesTab,
  PayslipDisputeStatusBadge,
} from './payslip-disputes-panel';
import { PayrollFundReport } from './payroll-fund-report';
import {
  PayslipStatusBadge,
  RealPayrollBoardPrintPreviewDialog,
  RealPayslipPrintPreviewDialog,
  type RealPayrollBoardPrintJob,
} from './payslip-print-preview';
import { PayBatchPayslipsDialog, RemindConfirmPayslipsDialog } from './payslip-stage3c-dialogs';
import { getAutoConfirmCountdown } from './payslip-stage3c-utils';
import {
  PAYSLIP_HISTORY_ACTION_LABELS,
  PAYSLIP_PERMISSIONS,
  fetchPayslips,
  formatPayrollMonthLabel,
  getPayslipEarlyLeaveMinutes,
  getPayslipEarlyLeavePenalty,
  getPayslipErrorMessage,
  getPayslipHolidayBonus,
  isAdminUser,
  payslipKeys,
  recalculatePayslip,
  triggerBlobDownload,
  useConfirmBatchPayslips,
  useDownloadPayslipPdf,
  useExportBankTransferCsv,
  useExportPayslipsExcel,
  usePayrollPeriod,
  usePayslips,
  usePreLockWarnings,
  usePrintBatchPayslips,
  vnCurrentPayrollMonth,
  type ConfirmBatchSkippedItem,
  type PayslipListItem,
  type PayslipListSummary,
  type PayslipStatus,
  type PrintBatchPayslipsResponse,
} from './payslips-api';
import { SalaryAdvanceDialog, type SalaryAdvanceEmployeeContext } from './salary-advance-dialog';
import { SalaryAdvanceLedger } from './salary-advance-ledger';

const DEFAULT_PAGE_SIZE = 50;
const PAGE_SIZE_OPTIONS = [20, 50, 100] as const;
const MAX_PRINT_BATCH_SIZE = 100;
const MAX_PRINT_BOARD_SIZE = 500;
const BATCH_CONCURRENCY = 4;

export interface PayrollBoardColumn {
  id: string;
  label: string;
  defaultVisible: boolean;
  align?: 'left' | 'right';
  render: (payslip: PayslipListItem) => React.ReactNode;
}

export interface PayrollBoardToolbarContext {
  month: string;
  branchId: string;
  employeeId: string;
  status: string;
  selectedIds: string[];
  items: PayslipListItem[];
  summary: PayslipListSummary | null;
  refetch: () => void;
}

/**
 * Extension slots prepared for Stage 3b (Carbon Orc extended statuses + Salary Advance).
 * Stage 3a renders purely against existing APIs and leaves all slots optional.
 */
export interface PayrollBoardProps {
  statusConfigOverrides?: PayslipStatusConfigOverrides;
  extraColumns?: PayrollBoardColumn[];
  renderToolbarExtras?: (ctx: PayrollBoardToolbarContext) => React.ReactNode;
  renderSummaryExtras?: (summary: PayslipListSummary) => React.ReactNode;
  renderRowActions?: (payslip: PayslipListItem) => React.ReactNode;
}

async function runInBatches<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<{ succeeded: number; errors: string[] }> {
  let succeeded = 0;
  const errors: string[] = [];

  for (let i = 0; i < items.length; i += concurrency) {
    const chunk = items.slice(i, i + concurrency);
    const settled = await Promise.allSettled(chunk.map((item) => worker(item)));
    for (const result of settled) {
      if (result.status === 'fulfilled') {
        succeeded += 1;
      } else {
        errors.push(getPayslipErrorMessage(result.reason));
      }
    }
  }

  return { succeeded, errors };
}

function buildBaseColumns(
  statusConfigOverrides?: PayslipStatusConfigOverrides,
): PayrollBoardColumn[] {
  const cols = PAYROLL_MESSAGES.columns;
  const dash = PAYROLL_MESSAGES.table.dash;

  return [
    {
      id: 'idLabel',
      label: cols.idLabel,
      defaultVisible: true,
      render: (p) => <span className="font-medium tabular-nums">{p.idLabel}</span>,
    },
    {
      id: 'employeeNo',
      label: cols.employeeNo,
      defaultVisible: true,
      render: (p) => <span className="tabular-nums text-ink-muted">{p.employeeNo}</span>,
    },
    {
      id: 'fullName',
      label: cols.fullName,
      defaultVisible: true,
      render: (p) => {
        const hasRateChange = p.segmentCount > 1 || p.segments.length > 1;
        return (
          <div className="min-w-0">
            <div className="font-medium text-ink">{p.fullName}</div>
            {p.probationDays > 0 && p.officialDays > 0 ? (
              <span className="text-[11px] text-amber-700">
                {PAYROLL_MESSAGES.badges.probationAndOfficial}
              </span>
            ) : hasRateChange ? (
              <span className="text-[11px] text-purple-700">
                {PAYROLL_MESSAGES.badges.rateChanged}
              </span>
            ) : null}
          </div>
        );
      },
    },
    {
      id: 'employmentKind',
      label: cols.employmentKind,
      defaultVisible: true,
      render: (p) => (
        <Badge tone={p.employmentKind === 'FULL_TIME' ? 'cyan' : 'neutral'}>
          {PAYROLL_MESSAGES.employmentKind[p.employmentKind]}
        </Badge>
      ),
    },
    {
      id: 'hoursPerWorkUnit',
      label: cols.hoursPerWorkUnit,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatHours(p.hoursPerWorkUnit)}</span>,
    },
    {
      id: 'standardWorkUnits',
      label: cols.standardWorkUnits,
      defaultVisible: false,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums">{formatPayrollNumber(p.standardWorkUnits)}</span>
      ),
    },
    {
      id: 'actualWorkUnits',
      label: cols.actualWorkUnits,
      defaultVisible: true,
      align: 'right',
      render: (p) => (
        <span className="font-medium tabular-nums">
          {formatPayrollNumber(p.actualWorkUnits)}/{formatPayrollNumber(p.standardWorkUnits)}
        </span>
      ),
    },
    {
      id: 'totalHours',
      label: cols.totalHours,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatHours(p.totalHours)}</span>,
    },
    {
      id: 'probationWorkUnits',
      label: cols.probationWorkUnits,
      defaultVisible: false,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums">
          {p.probationWorkUnits > 0 ? formatPayrollNumber(p.probationWorkUnits) : dash}
        </span>
      ),
    },
    {
      id: 'baseSalary',
      label: cols.baseSalary,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.baseSalary)}</span>,
    },
    {
      id: 'seniorityAllowance',
      label: cols.seniorityAllowance,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.seniorityAllowance)}</span>,
    },
    {
      id: 'responsibilityAllowance',
      label: cols.responsibilityAllowance,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.responsibilityAllowance)}</span>,
    },
    {
      id: 'totalBaseSalary',
      label: cols.totalBaseSalary,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.totalBaseSalary)}</span>,
    },
    {
      id: 'salaryByWorkUnits',
      label: cols.salaryByWorkUnits,
      defaultVisible: true,
      align: 'right',
      render: (p) => (
        <span className="font-medium tabular-nums">{formatVnd(p.salaryByWorkUnits)}</span>
      ),
    },
    {
      id: 'attendanceBonus',
      label: cols.attendanceBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.attendanceBonus)}</span>,
    },
    {
      id: 'holidayBonus',
      label: cols.holidayBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => {
        const val = getPayslipHolidayBonus(p);
        return <span className="tabular-nums">{val > 0 ? formatVnd(val) : dash}</span>;
      },
    },
    {
      id: 'pointBonus',
      label: cols.pointBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.pointBonus)}</span>,
    },
    {
      id: 'salesRevenue',
      label: cols.salesRevenue,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.salesRevenue)}</span>,
    },
    {
      id: 'salesBonusRate',
      label: cols.salesBonusRate,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.salesBonusRate)}%</span>,
    },
    {
      id: 'salesBonus',
      label: cols.salesBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.salesBonus)}</span>,
    },
    {
      id: 'spaRevenue',
      label: cols.spaRevenue,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.spaRevenue)}</span>,
    },
    {
      id: 'spaBonusRate',
      label: cols.spaBonusRate,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatPayrollNumber(p.spaBonusRate)}%</span>,
    },
    {
      id: 'spaBonus',
      label: cols.spaBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.spaBonus)}</span>,
    },
    {
      id: 'hotelBonus',
      label: cols.hotelBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.hotelBonus)}</span>,
    },
    {
      id: 'otherBonus',
      label: cols.otherBonus,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.otherBonus)}</span>,
    },
    {
      id: 'totalBonus',
      label: cols.totalBonus,
      defaultVisible: true,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums text-emerald-700">{formatVnd(p.totalBonus)}</span>
      ),
    },
    {
      id: 'grossTotal',
      label: cols.grossTotal,
      defaultVisible: true,
      align: 'right',
      render: (p) => <span className="font-medium tabular-nums">{formatVnd(p.grossTotal)}</span>,
    },
    {
      id: 'lateMinutes',
      label: cols.lateMinutes,
      defaultVisible: false,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums">
          {p.lateMinutes > 0 ? PAYROLL_MESSAGES.table.minuteUnit(p.lateMinutes) : dash}
        </span>
      ),
    },
    {
      id: 'latePenalty',
      label: cols.latePenalty,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.latePenalty)}</span>,
    },
    {
      id: 'earlyLeaveMinutes',
      label: cols.earlyLeaveMinutes,
      defaultVisible: false,
      align: 'right',
      render: (p) => {
        const mins = getPayslipEarlyLeaveMinutes(p);
        return (
          <span className="tabular-nums">
            {mins > 0 ? PAYROLL_MESSAGES.table.minuteUnit(mins) : dash}
          </span>
        );
      },
    },
    {
      id: 'earlyLeavePenalty',
      label: cols.earlyLeavePenalty,
      defaultVisible: false,
      align: 'right',
      render: (p) => {
        const val = getPayslipEarlyLeavePenalty(p);
        return (
          <span className="tabular-nums text-rose-700">{val > 0 ? formatVnd(val) : dash}</span>
        );
      },
    },
    {
      id: 'missingPunchPenalty',
      label: cols.missingPunchPenalty,
      defaultVisible: false,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums text-rose-700">{formatVnd(p.missingPunchPenalty)}</span>
      ),
    },
    {
      id: 'workPenalty',
      label: cols.workPenalty,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums text-rose-700">{formatVnd(p.workPenalty)}</span>,
    },
    {
      id: 'workCompensationPenalty',
      label: cols.workCompensationPenalty,
      defaultVisible: false,
      align: 'right',
      render: (p) => (
        <span className="tabular-nums text-rose-700">{formatVnd(p.workCompensationPenalty)}</span>
      ),
    },
    {
      id: 'socialInsuranceDeduction',
      label: cols.socialInsuranceDeduction,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.socialInsuranceDeduction)}</span>,
    },
    {
      id: 'otherDeduction',
      label: cols.otherDeduction,
      defaultVisible: false,
      align: 'right',
      render: (p) => <span className="tabular-nums">{formatVnd(p.otherDeduction)}</span>,
    },
    {
      id: 'advanceDeduction',
      label: cols.advanceDeduction,
      defaultVisible: true,
      align: 'right',
      render: (p) => (
        <span
          className={cn(
            'tabular-nums',
            p.advanceDeduction > 0 ? 'font-medium text-rose-700' : 'text-ink-subtle',
          )}
        >
          {formatVnd(p.advanceDeduction)}
        </span>
      ),
    },
    {
      id: 'previousDebt',
      label: cols.previousDebt,
      defaultVisible: true,
      align: 'right',
      render: (p) => {
        const balance = p.previousBalance ?? p.previousDebt;
        return (
          <span
            className={cn(
              'tabular-nums',
              balance < 0
                ? 'font-medium text-rose-700'
                : balance > 0
                  ? 'font-semibold text-emerald-700'
                  : 'text-ink-subtle',
            )}
          >
            {formatSignedVnd(balance)}
          </span>
        );
      },
    },
    {
      id: 'netPay',
      label: cols.netPay,
      defaultVisible: true,
      align: 'right',
      render: (p) =>
        p.netPay < 0 ? (
          <div className="flex flex-col items-end gap-1">
            <span className="font-bold tabular-nums text-red-600">{formatVnd(p.netPay)}</span>
            <Badge tone="red" className="py-0 text-[10px]">
              <AlertTriangle className="size-3" aria-hidden="true" />
              {PAYROLL_MESSAGES.badges.negativeCarryover}
            </Badge>
          </div>
        ) : p.status === 'DEBT' && p.isPartialPayment ? (
          <div className="flex flex-col items-end gap-0.5">
            <span className="font-bold tabular-nums text-ink">{formatVnd(p.netPay)}</span>
            <span className="text-[10px] tabular-nums text-orange-700">
              Chi {formatVnd(p.paidAmount ?? 0)} · Nợ {formatVnd(Math.abs(p.remainingDebtAmount))}
            </span>
          </div>
        ) : (
          <span className="font-bold tabular-nums text-ink">{formatVnd(p.netPay)}</span>
        ),
    },
    {
      id: 'history',
      label: cols.history,
      defaultVisible: false,
      render: (p) => {
        const last = p.latestHistory;
        if (!last) {
          return <span className="text-xs text-ink-muted">{dash}</span>;
        }
        const actionLabel =
          last.label?.trim() || PAYSLIP_HISTORY_ACTION_LABELS[last.action] || last.action;
        const actor = last.actorName?.trim();
        return (
          <span className="text-xs text-ink-muted">
            {actor ? `${actionLabel} (${actor})` : actionLabel}
          </span>
        );
      },
    },
    {
      id: 'note',
      label: cols.note,
      defaultVisible: false,
      render: (p) => (
        <span
          className="block max-w-44 truncate text-xs text-ink-muted"
          title={p.note ?? undefined}
        >
          {p.note || dash}
        </span>
      ),
    },
    {
      id: 'branchName',
      label: cols.branchName,
      defaultVisible: true,
      render: (p) => <span className="text-ink-muted">{p.branchName || dash}</span>,
    },
    {
      id: 'status',
      label: cols.status,
      defaultVisible: true,
      render: (p) => {
        const autoCountdown =
          p.status === 'PENDING_CONFIRM' ? getAutoConfirmCountdown(p.autoConfirmDueAt) : null;
        return (
          <div className="flex flex-col items-start gap-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <PayslipStatusBadge
                status={p.status}
                confirmedOnBehalf={p.confirmedOnBehalf}
                autoConfirmed={p.autoConfirmed}
                isPartialPayment={p.isPartialPayment}
                configOverrides={statusConfigOverrides}
              />
              {p.disputeStatus ? (
                <PayslipDisputeStatusBadge status={p.disputeStatus} className="text-[10px]" />
              ) : null}
              {p.hasWarning ? (
                <AlertTriangle
                  className="size-3.5 shrink-0 text-amber-600"
                  aria-label={PAYROLL_MESSAGES.badges.warning}
                />
              ) : null}
            </div>
            {autoCountdown ? (
              <span className="inline-flex items-center gap-1 text-[10px] text-cyan-800">
                <Clock className="size-3" aria-hidden="true" />
                {autoCountdown.shortLabel}
              </span>
            ) : null}
          </div>
        );
      },
    },
  ];
}

export function PayrollBoard({
  statusConfigOverrides,
  extraColumns,
  renderToolbarExtras,
  renderSummaryExtras,
  renderRowActions,
}: PayrollBoardProps = {}) {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const updateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);
  const confirmScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.CONFIRM);
  const payScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.PAY);
  const reopenScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.REOPEN);
  const exportScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.EXPORT);

  const canRead = readScope !== 'NONE';
  const isSelfScope = readScope === 'SELF';
  const isAdmin = isAdminUser(user);
  const canRecalculate = updateScope === 'ALL' || updateScope === 'BRANCH';
  const canConfirm = confirmScope === 'ALL' || confirmScope === 'BRANCH';
  const canConfirmAll = confirmScope === 'ALL';
  const canPay = payScope === 'ALL';
  const canPayBatch = payScope === 'ALL' || payScope === 'BRANCH';
  const canReopenPending = reopenScope === 'ALL';
  const canReopenPaid = reopenScope === 'ALL' && isAdmin;
  const canReopenAny = canReopenPending || canReopenPaid;
  const canExport = exportScope === 'ALL';
  const canPrintBoard = canRead && !isSelfScope;
  const canSelectRows =
    canPrintBoard || canRecalculate || canConfirm || canPayBatch || canReopenAny;
  const actorName = user?.fullName || PAYROLL_MESSAGES.printBoard.defaultPreparer;

  const [activeTab, setActiveTab] = useState<'board' | 'advances' | 'disputes' | 'report'>('board');
  const [month, setMonth] = useState(() => vnCurrentPayrollMonth());
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [statusFilter, setStatusFilter] = useState<PayslipStatus | ''>('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);

  const allColumns = useMemo(() => {
    const base = buildBaseColumns(statusConfigOverrides);
    return extraColumns?.length ? [...base, ...extraColumns] : base;
  }, [extraColumns, statusConfigOverrides]);

  const defaultVisibleIds = useMemo(
    () => new Set(allColumns.filter((c) => c.defaultVisible).map((c) => c.id)),
    [allColumns],
  );

  const [visibleColumnIds, setVisibleColumnIds] = useState<Set<string>>(
    () => new Set(defaultVisibleIds),
  );
  const [columnsOpen, setColumnsOpen] = useState(false);
  const columnsRef = useRef<HTMLDivElement>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set());
  const selectAllRef = useRef<HTMLInputElement>(null);

  // Batch busy states
  const [isRecalculatingBatch, setIsRecalculatingBatch] = useState(false);
  const [isLoadingBoardPrint, setIsLoadingBoardPrint] = useState(false);

  // Print dialogs
  const [boardPrintJob, setBoardPrintJob] = useState<RealPayrollBoardPrintJob | null>(null);
  const [batchPrintData, setBatchPrintData] = useState<PrintBatchPayslipsResponse | null>(null);

  // Lifecycle & Salary Advance dialogs (Stage 3b)
  const [payDialogSlip, setPayDialogSlip] = useState<PayslipActionTarget | null>(null);
  const [markDebtSlip, setMarkDebtSlip] = useState<PayslipActionTarget | null>(null);
  const [reopenDialogSlip, setReopenDialogSlip] = useState<PayslipActionTarget | null>(null);
  const [confirmOnBehalfTarget, setConfirmOnBehalfTarget] = useState<{
    slip: PayslipActionTarget;
    mode: 'self' | 'onBehalf';
  } | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<{
    slip: PayslipActionTarget;
    isSelf: boolean;
  } | null>(null);
  const [advanceContext, setAdvanceContext] = useState<SalaryAdvanceEmployeeContext | null>(null);

  // Stage 3c dialogs: Bulk pay, Remind confirm, PDF download state
  const [bulkPayDialogOpen, setBulkPayDialogOpen] = useState(false);
  const [remindDialogOpen, setRemindDialogOpen] = useState(false);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);

  // Period Lock / Unlock & Pre-lock confirm dialogs
  const [lockPeriodOpen, setLockPeriodOpen] = useState(false);
  const [unlockPeriodOpen, setUnlockPeriodOpen] = useState(false);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false);
  const [confirmBatchDialogState, setConfirmBatchDialogState] = useState<{
    open: boolean;
    targetIds: string[];
    skippedItems?: ConfirmBatchSkippedItem[];
  }>({ open: false, targetIds: [] });

  const statusFilterOptions = useMemo(
    () => getPayslipStatusFilterOptions(statusConfigOverrides),
    [statusConfigOverrides],
  );

  const summaryStatuses = useMemo(
    () => getPayslipSummaryStatuses(statusConfigOverrides),
    [statusConfigOverrides],
  );

  const listParams = useMemo(
    () => ({
      payrollMonth: month || undefined,
      branchId: !isSelfScope && branchId ? branchId : undefined,
      employeeId: !isSelfScope && employeeId ? employeeId : undefined,
      status: statusFilter || undefined,
      page,
      pageSize,
    }),
    [branchId, employeeId, isSelfScope, month, page, pageSize, statusFilter],
  );

  const payslipsQuery = usePayslips(listParams, canRead && activeTab === 'board');
  const periodQuery = usePayrollPeriod(month, canRead && !isSelfScope && activeTab === 'board');
  const preLockWarningsQuery = usePreLockWarnings(
    {
      payrollMonth: month || undefined,
      branchId: !isSelfScope && branchId ? branchId : undefined,
    },
    canRead && !isSelfScope && activeTab === 'board',
  );
  const branchesQuery = useEmployeeBranches();
  const employeesQuery = useEmployees(
    {
      pageSize: 200,
      branchId: branchId || undefined,
      sortBy: 'fullName',
      sortOrder: 'asc',
    },
    canRead && !isSelfScope && activeTab === 'board',
  );

  const confirmBatchMutation = useConfirmBatchPayslips();
  const printBatchMutation = usePrintBatchPayslips();
  const exportExcelMutation = useExportPayslipsExcel();
  const exportBankCsvMutation = useExportBankTransferCsv();
  const downloadPdfMutation = useDownloadPayslipPdf();

  const isPeriodLocked = periodQuery.data?.status === 'LOCKED';

  const directorEmployeeIds = useMemo(
    () => collectDirectorEmployeeIds(employeesQuery.data?.items),
    [employeesQuery.data?.items],
  );

  const rawItems = payslipsQuery.data?.items ?? [];
  const items = useMemo(
    () => excludeDirectorCandidates(rawItems, directorEmployeeIds),
    [directorEmployeeIds, rawItems],
  );
  const hiddenDirectorCount = Math.max(0, rawItems.length - items.length);
  const total = Math.max(0, (payslipsQuery.data?.total ?? 0) - hiddenDirectorCount);
  const totalPages = total === 0 ? 0 : (payslipsQuery.data?.totalPages ?? 0);
  const summary = payslipsQuery.data?.summary ?? null;

  const branchOptions = useMemo(() => branchesQuery.data ?? [], [branchesQuery.data]);

  const employeeOptions = useMemo(() => {
    if (isSelfScope) return [];
    return excludeDirectorCandidates(employeesQuery.data?.items).map((emp) => ({
      id: emp.id,
      fullName: emp.fullName,
      employeeNo: emp.employeeNo,
    }));
  }, [employeesQuery.data?.items, isSelfScope]);

  useEffect(() => {
    setSelectedRowIds(new Set());
  }, [month, branchId, employeeId, statusFilter, page, pageSize]);

  useEffect(() => {
    if (!columnsOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !columnsRef.current?.contains(event.target)) {
        setColumnsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [columnsOpen]);

  const visibleColumns = useMemo(
    () => allColumns.filter((c) => visibleColumnIds.has(c.id)),
    [allColumns, visibleColumnIds],
  );

  const selectedItems = useMemo(
    () => items.filter((item) => selectedRowIds.has(item.id)),
    [items, selectedRowIds],
  );

  const allCurrentSelected = items.length > 0 && selectedItems.length === items.length;
  const someCurrentSelected = selectedItems.length > 0 && !allCurrentSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someCurrentSelected;
    }
  }, [someCurrentSelected]);

  const toggleSelectRow = (id: string) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev);
      if (allCurrentSelected) {
        for (const item of items) next.delete(item.id);
      } else {
        for (const item of items) next.add(item.id);
      }
      return next;
    });
  };

  const selectedBranchName = useMemo(() => {
    if (!branchId) return '';
    return branchOptions.find((b) => b.id === branchId)?.name ?? '';
  }, [branchId, branchOptions]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (selectedBranchName) parts.push(selectedBranchName);
    if (employeeId) {
      const found =
        employeeOptions.find((emp) => emp.id === employeeId) ??
        items.find((item) => item.employeeId === employeeId);
      if (found) {
        parts.push(PAYROLL_MESSAGES.filters.employeePrefix(found.fullName, found.employeeNo));
      }
    }
    if (statusFilter) {
      parts.push(
        PAYROLL_MESSAGES.filters.statusPrefix(
          getPayslipStatusConfig(statusFilter, statusConfigOverrides).label,
        ),
      );
    }
    return parts.length ? parts.join(' · ') : PAYROLL_MESSAGES.filters.allBranchesAndStatuses;
  }, [employeeId, employeeOptions, items, selectedBranchName, statusConfigOverrides, statusFilter]);

  const isAnyBatchActionBusy =
    isRecalculatingBatch ||
    confirmBatchMutation.isPending ||
    printBatchMutation.isPending ||
    exportExcelMutation.isPending ||
    exportBankCsvMutation.isPending ||
    isLoadingBoardPrint;

  const invalidateBoardLists = () => {
    void qc.invalidateQueries({ queryKey: payslipKeys.all });
    void qc.invalidateQueries({ queryKey: ['payroll', 'periods'] });
    void qc.invalidateQueries({ queryKey: ['payroll', 'pre-lock-warnings'] });
  };

  const handleRecalculate = async () => {
    if (!canRecalculate || isRecalculatingBatch) return;
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    const pool = selectedItems.length > 0 ? selectedItems : items;
    const targets = pool.filter(
      (item) => getPayslipStatusConfig(item.status, statusConfigOverrides).canRecalculate,
    );
    if (!targets.length) {
      toast.info(PAYROLL_MESSAGES.toasts.noDraftToRecalculate);
      return;
    }

    setIsRecalculatingBatch(true);
    try {
      const { succeeded, errors } = await runInBatches(targets, BATCH_CONCURRENCY, async (slip) => {
        await recalculatePayslip(slip.id);
      });
      invalidateBoardLists();
      if (errors.length === 0) {
        toast.success(PAYROLL_MESSAGES.toasts.recalculateSuccess(succeeded));
      } else {
        toast.error(
          PAYROLL_MESSAGES.toasts.recalculatePartial(succeeded, targets.length, errors[0]),
        );
      }
    } finally {
      setIsRecalculatingBatch(false);
    }
  };

  const executeConfirmBatch = (targetIds: string[], note?: string) => {
    confirmBatchMutation.mutate(
      {
        payslipIds: targetIds,
        payrollMonth: month || undefined,
        branchId: !isSelfScope && branchId ? branchId : undefined,
        ...(note ? { note } : {}),
      },
      {
        onSuccess: (res) => {
          if (res.skippedCount > 0) {
            toast.warning(
              PAYROLL_MESSAGES.toasts.confirmPartial(
                res.confirmedCount,
                res.confirmedCount + res.skippedCount,
                res.skipped[0]?.reason ?? '',
              ),
            );
            setConfirmBatchDialogState({
              open: true,
              targetIds: [],
              skippedItems: res.skipped,
            });
          } else {
            toast.success(PAYROLL_MESSAGES.toasts.confirmSuccess(res.confirmedCount));
            setConfirmBatchDialogState({ open: false, targetIds: [] });
          }
        },
      },
    );
  };

  const handleConfirm = () => {
    if (!canConfirm || confirmBatchMutation.isPending) return;
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    const pool = selectedItems.length > 0 ? selectedItems : items;
    const targets = pool.filter(
      (item) => getPayslipStatusConfig(item.status, statusConfigOverrides).canConfirm,
    );
    if (!targets.length) {
      toast.info(PAYROLL_MESSAGES.toasts.noDraftToConfirm);
      return;
    }
    const targetIds = targets.map((t) => t.id);
    if (preLockWarningsQuery.data?.hasWarnings) {
      setConfirmBatchDialogState({ open: true, targetIds });
      return;
    }
    executeConfirmBatch(targetIds);
  };

  const openPayDialog = (slip: PayslipListItem) => {
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    setPayDialogSlip(slip);
  };

  const handleToolbarPayBatch = () => {
    if (!canPayBatch) return;
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    const pool = selectedItems.length > 0 ? selectedItems : items;
    const confirmedTargets = pool.filter((item) => item.status === 'CONFIRMED');
    if (confirmedTargets.length === 0) {
      toast.info(PAYROLL_MESSAGES.toasts.noPayableForBatch);
      return;
    }
    setBulkPayDialogOpen(true);
  };

  const pendingConfirmIds = useMemo(() => {
    const pool = selectedItems.length > 0 ? selectedItems : items;
    return pool.filter((item) => item.status === 'PENDING_CONFIRM').map((item) => item.id);
  }, [items, selectedItems]);

  const handleOpenRemindDialog = () => {
    if (!canConfirm || isSelfScope) return;
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    if (pendingConfirmIds.length === 0 && !canConfirmAll) {
      toast.info(PAYROLL_MESSAGES.toasts.noPendingToRemind);
      return;
    }
    setRemindDialogOpen(true);
  };

  const handleExportBankCsv = async () => {
    if (!canExport || exportBankCsvMutation.isPending) return;
    if (total === 0) {
      toast.info(PAYROLL_MESSAGES.toasts.noPayslipToExportCsv);
      return;
    }
    try {
      const { blob, filename } = await exportBankCsvMutation.mutateAsync({
        ...(selectedItems.length > 0
          ? { payslipIds: selectedItems.map((item) => item.id) }
          : {
              status: statusFilter || 'CONFIRMED,PAID',
            }),
        payrollMonth: month || undefined,
        branchId: branchId || undefined,
      });
      triggerBlobDownload(blob, filename);
      toast.success(PAYROLL_MESSAGES.toasts.exportBankCsvSuccess(filename));
    } catch {
      // Handled by useExportBankTransferCsv onError toast
    }
  };

  const handleDownloadRowPdf = async (slip: PayslipListItem) => {
    if (downloadingPdfId || downloadPdfMutation.isPending) return;
    setDownloadingPdfId(slip.id);
    try {
      const { blob, filename } = await downloadPdfMutation.mutateAsync({
        id: slip.id,
        selfMode: isSelfScope,
        disposition: 'attachment',
      });
      triggerBlobDownload(blob, filename);
      toast.success(PAYROLL_MESSAGES.toasts.downloadPdfSuccess(filename));
    } catch {
      // Handled by useDownloadPayslipPdf onError toast
    } finally {
      setDownloadingPdfId(null);
    }
  };

  const openReopenDialog = (slip: PayslipListItem) => {
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    setReopenDialogSlip(slip);
  };

  const handleToolbarReopen = () => {
    if (!canReopenAny) return;
    if (isPeriodLocked) {
      toast.warning(PAYROLL_MESSAGES.toasts.periodLockedBlocked);
      return;
    }
    const pool = selectedItems.length > 0 ? selectedItems : items;
    const target = pool.find((item) =>
      isPayslipReopenable(item.status, { canReopenPending, canReopenPaid }, statusConfigOverrides),
    );
    if (!target) {
      toast.info(PAYROLL_MESSAGES.toasts.noReopenablePayslip);
      return;
    }
    openReopenDialog(target);
  };

  const handlePrintBoard = async () => {
    if (!canPrintBoard || isLoadingBoardPrint) return;
    if (total === 0) {
      toast.info(PAYROLL_MESSAGES.toasts.noPayslipToPrintBoard);
      return;
    }

    setIsLoadingBoardPrint(true);
    try {
      const response =
        total <= items.length && page === 1
          ? payslipsQuery.data!
          : await fetchPayslips({
              payrollMonth: month || undefined,
              branchId: branchId || undefined,
              employeeId: employeeId || undefined,
              status: statusFilter || undefined,
              page: 1,
              pageSize: MAX_PRINT_BOARD_SIZE,
            });

      const printableItems = excludeDirectorCandidates(response.items, directorEmployeeIds);
      if (!printableItems.length) {
        toast.info(PAYROLL_MESSAGES.toasts.noPayslipToPrintBoard);
        return;
      }

      const printableTotal = Math.max(
        printableItems.length,
        response.total - Math.max(0, response.items.length - printableItems.length),
      );
      if (printableTotal > printableItems.length) {
        toast.info(
          PAYROLL_MESSAGES.toasts.printBoardTruncated(printableItems.length, printableTotal),
        );
      }

      setBoardPrintJob({
        month,
        payslips: printableItems,
        summary: response.summary,
        branchLabel: selectedBranchName || PAYROLL_MESSAGES.filters.branchAll,
        filterSummary: activeFilterSummary,
        preparerName: actorName,
        statusConfigOverrides,
      });
    } catch (error) {
      toast.error(getPayslipErrorMessage(error, PAYROLL_MESSAGES.toasts.printBoardErrorFallback));
    } finally {
      setIsLoadingBoardPrint(false);
    }
  };

  const handlePrintBatch = async () => {
    if (!canPrintBoard || printBatchMutation.isPending) return;
    const targets = selectedItems.length > 0 ? selectedItems : items;
    if (!targets.length) {
      toast.info(PAYROLL_MESSAGES.toasts.noPayslipToPrintBatch);
      return;
    }
    if (targets.length > MAX_PRINT_BATCH_SIZE) {
      toast.error(PAYROLL_MESSAGES.toasts.printBatchLimitExceeded(MAX_PRINT_BATCH_SIZE));
      return;
    }

    try {
      const response = await printBatchMutation.mutateAsync({
        payslipIds: targets.map((item) => item.id),
      });
      setBatchPrintData(response);
    } catch {
      // Handled by usePrintBatchPayslips onError toast
    }
  };

  const handleExportExcel = async () => {
    if (!canExport || exportExcelMutation.isPending) return;
    if (total === 0) {
      toast.info(PAYROLL_MESSAGES.toasts.noPayslipToExport);
      return;
    }

    try {
      const { blob, filename } = await exportExcelMutation.mutateAsync({
        payrollMonth: month || undefined,
        branchId: branchId || undefined,
        employeeId: employeeId || undefined,
        status: statusFilter || undefined,
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(PAYROLL_MESSAGES.toasts.exportSuccess(filename));
    } catch {
      // Handled by useExportPayslipsExcel onError toast
    }
  };

  const hasFilters = Boolean(
    (!isSelfScope && branchId) || (!isSelfScope && employeeId) || statusFilter,
  );
  const activeFilterCount =
    (!isSelfScope && branchId ? 1 : 0) +
    (!isSelfScope && employeeId ? 1 : 0) +
    (statusFilter ? 1 : 0);

  const primaryMobileAction = useMemo(() => {
    if (canPayBatch && !isPeriodLocked) {
      return {
        label:
          selectedItems.length > 0
            ? PAYROLL_MESSAGES.actions.payBatchSelected(selectedItems.length)
            : PAYROLL_MESSAGES.actions.payBatch,
        icon: CreditCard,
        disabled: isAnyBatchActionBusy,
        onClick: handleToolbarPayBatch,
      };
    }
    if (canConfirm && !isPeriodLocked) {
      return {
        label: PAYROLL_MESSAGES.actions.confirm,
        icon: CheckCircle2,
        disabled: isAnyBatchActionBusy,
        onClick: handleConfirm,
      };
    }
    if (canRecalculate && !isPeriodLocked) {
      return {
        label: PAYROLL_MESSAGES.actions.recalculate,
        icon: RefreshCw,
        disabled: isAnyBatchActionBusy,
        onClick: () => void handleRecalculate(),
      };
    }
    if (!isSelfScope && isAdmin && isPeriodLocked) {
      return {
        label: PAYROLL_MESSAGES.actions.unlockPeriod,
        icon: LockOpen,
        disabled: isAnyBatchActionBusy,
        onClick: () => setUnlockPeriodOpen(true),
      };
    }
    if (canPrintBoard) {
      return {
        label: PAYROLL_MESSAGES.actions.printBoard,
        icon: Printer,
        disabled: isAnyBatchActionBusy,
        onClick: () => void handlePrintBoard(),
      };
    }
    return null;
  }, [
    canConfirm,
    canPayBatch,
    canPrintBoard,
    canRecalculate,
    isAdmin,
    isAnyBatchActionBusy,
    isPeriodLocked,
    isSelfScope,
    selectedItems.length,
  ]);

  const hasAnyBoardToolbarAction = Boolean(
    canRecalculate ||
      canConfirm ||
      canPayBatch ||
      canReopenAny ||
      (!isSelfScope && canPay && !isPeriodLocked) ||
      (!isSelfScope && isAdmin && isPeriodLocked) ||
      canPrintBoard ||
      canExport ||
      renderToolbarExtras,
  );

  const toggleColumn = (id: string) => {
    setVisibleColumnIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        if (next.size <= 1) return prev;
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  if (!canRead) {
    return (
      <div className="space-y-4">
        <PageHeader title={PAYROLL_MESSAGES.page.title} />
        <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
          <ShieldAlert className="size-5 shrink-0" />
          <span>{PAYROLL_MESSAGES.page.noPermission}</span>
        </div>
      </div>
    );
  }

  const renderBuiltInRowActions = (slip: PayslipListItem) => {
    const isOwn = Boolean(user?.employeeId && slip.employeeId === user.employeeId);
    const actions: React.ReactNode[] = [];

    if (!isPeriodLocked && slip.status === 'DRAFT' && canRecalculate) {
      actions.push(
        <Button
          key="advance"
          type="button"
          size="sm"
          variant="secondary"
          className="h-8 px-2.5 text-xs"
          onClick={() =>
            setAdvanceContext({
              employeeId: slip.employeeId,
              employeeNo: slip.employeeNo,
              fullName: slip.fullName,
              branchName: slip.branchName,
              estimatedSalary: Math.max(0, slip.grossTotal),
              existingAdvanceTotal: slip.advanceDeduction,
            })
          }
        >
          <Banknote className="size-3.5" /> {PAYROLL_MESSAGES.actions.advance}
        </Button>,
      );
    }

    if (!isPeriodLocked && slip.status === 'PENDING_CONFIRM') {
      if (isOwn) {
        actions.push(
          <Button
            key="confirm-self"
            type="button"
            size="sm"
            className="h-8 px-2.5 text-xs"
            onClick={() => setConfirmOnBehalfTarget({ slip, mode: 'self' })}
          >
            <CheckCircle2 className="size-3.5" /> {PAYROLL_MESSAGES.actions.confirmSelf}
          </Button>,
          <Button
            key="feedback-self"
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            onClick={() => setDisputeTarget({ slip, isSelf: true })}
          >
            <MessageSquareWarning className="size-3.5" /> {PAYROLL_MESSAGES.actions.dispute}
          </Button>,
        );
      } else if (canConfirm) {
        actions.push(
          <Button
            key="confirm-behalf"
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            onClick={() => setConfirmOnBehalfTarget({ slip, mode: 'onBehalf' })}
          >
            <UserCheck className="size-3.5" /> {PAYROLL_MESSAGES.actions.confirmOnBehalf}
          </Button>,
        );
      }
    }

    if (!isPeriodLocked && slip.status === 'CONFIRMED' && canPay) {
      if (canPayPayslip(slip.status, slip.netPay, statusConfigOverrides)) {
        actions.push(
          <Button
            key="pay"
            type="button"
            size="sm"
            className="h-8 px-2.5 text-xs"
            onClick={() => openPayDialog(slip)}
          >
            <CreditCard className="size-3.5" /> {PAYROLL_MESSAGES.actions.pay}
          </Button>,
        );
      } else if (canMarkPayslipDebt(slip.status, slip.netPay, statusConfigOverrides)) {
        actions.push(
          <Button
            key="debt"
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 px-2.5 text-xs"
            onClick={() => setMarkDebtSlip(slip)}
          >
            <ReceiptText className="size-3.5" /> {PAYROLL_MESSAGES.actions.markDebt}
          </Button>,
        );
      }
    }

    if (isSelfScope) {
      const isDownloadingPdf = downloadingPdfId === slip.id;
      actions.push(
        <Button
          key="pdf-self"
          type="button"
          size="sm"
          variant="secondary"
          className="h-8 px-2.5 text-xs"
          disabled={isDownloadingPdf}
          onClick={() => void handleDownloadRowPdf(slip)}
        >
          {isDownloadingPdf ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Download className="size-3.5" />
          )}{' '}
          {PAYROLL_MESSAGES.actions.downloadPdf}
        </Button>,
      );
    }

    const custom = renderRowActions?.(slip);
    if (custom) actions.push(<span key="custom">{custom}</span>);

    if (!actions.length) return null;
    return <div className="inline-flex flex-wrap items-center justify-end gap-1.5">{actions}</div>;
  };

  const showActionsColumn =
    Boolean(renderRowActions) ||
    (!isPeriodLocked && (canRecalculate || canConfirm || canPay || isSelfScope));

  const totalColumnsCount =
    visibleColumns.length + (canSelectRows ? 1 : 0) + (showActionsColumn ? 1 : 0);

  return (
    <div className="space-y-4">
      {/* Header + View Tabs + Toolbar */}
      <div className="flex min-w-0 flex-col gap-3 md:flex-row md:flex-wrap md:items-start md:justify-between">
        <div className="min-w-0 space-y-2">
          <div className="flex min-w-0 items-center justify-between gap-2">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h1 className="truncate text-2xl font-bold tracking-tight text-ink">
                {PAYROLL_MESSAGES.page.title}
              </h1>
              {!isSelfScope && activeTab === 'board' && periodQuery.data ? (
                <PayrollPeriodStatusBadge status={periodQuery.data.status} />
              ) : null}
            </div>

            {activeTab === 'board' && hasAnyBoardToolbarAction ? (
              <div className="flex shrink-0 items-center gap-1.5 md:hidden">
                {primaryMobileAction ? (
                  <Button
                    type="button"
                    size="sm"
                    className="min-h-9 shrink-0 whitespace-nowrap"
                    disabled={primaryMobileAction.disabled}
                    onClick={primaryMobileAction.onClick}
                  >
                    <primaryMobileAction.icon className="size-3.5 shrink-0" />
                    <span>{primaryMobileAction.label}</span>
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9 shrink-0 whitespace-nowrap"
                  aria-label={PAYROLL_MESSAGES.actions.moreActions}
                  onClick={() => setMobileActionsOpen(true)}
                >
                  <MoreHorizontal className="size-4 shrink-0" />
                  <span>{PAYROLL_MESSAGES.actions.moreActions}</span>
                </Button>
              </div>
            ) : null}
          </div>

          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
            <div className="flex max-w-full flex-nowrap items-center overflow-x-auto rounded-xl border border-border bg-card p-1 shadow-card md:inline-flex md:flex-wrap">
              <button
                type="button"
                onClick={() => setActiveTab('board')}
                className={cn(
                  'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors md:py-1',
                  activeTab === 'board' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                {PAYROLL_MESSAGES.page.tabBoard}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('advances')}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors md:py-1',
                  activeTab === 'advances' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <Wallet className="size-3.5 shrink-0" aria-hidden="true" />
                {PAYROLL_MESSAGES.page.tabAdvances}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('disputes')}
                className={cn(
                  'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors md:py-1',
                  activeTab === 'disputes' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
                )}
              >
                <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
                {PAYROLL_MESSAGES.page.tabDisputes}
              </button>
              {!isSelfScope ? (
                <button
                  type="button"
                  onClick={() => setActiveTab('report')}
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors md:py-1',
                    activeTab === 'report' ? 'bg-ink text-white' : 'text-ink-muted hover:text-ink',
                  )}
                >
                  <BarChart3 className="size-3.5 shrink-0" aria-hidden="true" />
                  {PAYROLL_MESSAGES.page.tabReport}
                </button>
              ) : null}
            </div>
            {activeTab === 'board' ? (
              <p className="whitespace-nowrap text-xs tabular-nums text-ink-muted">
                {formatPayrollMonthLabel(month)} · {PAYROLL_MESSAGES.page.payslipCount(total)}
              </p>
            ) : null}
          </div>
        </div>

        {activeTab === 'board' ? (
          <div className="hidden flex-wrap items-center gap-2 md:flex">
            {canRecalculate ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy || isPeriodLocked}
                onClick={() => void handleRecalculate()}
              >
                {isRecalculatingBatch ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}{' '}
                {PAYROLL_MESSAGES.actions.recalculate}
              </Button>
            ) : null}

            {canConfirm ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy || isPeriodLocked}
                onClick={handleConfirm}
              >
                {confirmBatchMutation.isPending ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="size-3.5" />
                )}{' '}
                {PAYROLL_MESSAGES.actions.confirm}
              </Button>
            ) : null}

            {!isSelfScope && canConfirm ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy || isPeriodLocked}
                onClick={handleOpenRemindDialog}
              >
                <BellRing className="size-3.5" /> {PAYROLL_MESSAGES.actions.remindConfirm}
              </Button>
            ) : null}

            {canPayBatch ? (
              <Button
                type="button"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy || isPeriodLocked}
                onClick={handleToolbarPayBatch}
              >
                <CreditCard className="size-3.5" />{' '}
                {selectedItems.length > 0
                  ? PAYROLL_MESSAGES.actions.payBatchSelected(selectedItems.length)
                  : PAYROLL_MESSAGES.actions.payBatch}
              </Button>
            ) : null}

            {canReopenAny ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy || isPeriodLocked}
                onClick={handleToolbarReopen}
              >
                <Undo2 className="size-3.5" /> {PAYROLL_MESSAGES.actions.reopen}
              </Button>
            ) : null}

            {!isSelfScope && canPay && !isPeriodLocked ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy}
                onClick={() => setLockPeriodOpen(true)}
              >
                <Lock className="size-3.5" /> {PAYROLL_MESSAGES.actions.lockPeriod}
              </Button>
            ) : null}

            {!isSelfScope && isAdmin && isPeriodLocked ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-9"
                disabled={isAnyBatchActionBusy}
                onClick={() => setUnlockPeriodOpen(true)}
              >
                <LockOpen className="size-3.5" /> {PAYROLL_MESSAGES.actions.unlockPeriod}
              </Button>
            ) : null}

            {canPrintBoard ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9"
                  disabled={isAnyBatchActionBusy}
                  onClick={() => void handlePrintBoard()}
                >
                  {isLoadingBoardPrint ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Printer className="size-3.5" />
                  )}{' '}
                  {PAYROLL_MESSAGES.actions.printBoard}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9"
                  disabled={isAnyBatchActionBusy}
                  onClick={() => void handlePrintBatch()}
                >
                  {printBatchMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Files className="size-3.5" />
                  )}{' '}
                  {selectedItems.length > 0
                    ? PAYROLL_MESSAGES.actions.printBatchSelected(selectedItems.length)
                    : PAYROLL_MESSAGES.actions.printBatchAll}
                </Button>
              </>
            ) : null}

            {canExport ? (
              <>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9"
                  disabled={isAnyBatchActionBusy}
                  onClick={() => void handleExportBankCsv()}
                >
                  {exportBankCsvMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="size-3.5" />
                  )}{' '}
                  {PAYROLL_MESSAGES.actions.exportBankCsv}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="min-h-9"
                  disabled={isAnyBatchActionBusy}
                  onClick={() => void handleExportExcel()}
                >
                  {exportExcelMutation.isPending ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}{' '}
                  {PAYROLL_MESSAGES.actions.exportExcel}
                </Button>
              </>
            ) : null}

            {renderToolbarExtras?.({
              month,
              branchId,
              employeeId,
              status: statusFilter,
              selectedIds: selectedItems.map((s) => s.id),
              items,
              summary,
              refetch: () => void payslipsQuery.refetch(),
            })}
          </div>
        ) : null}
      </div>

      {activeTab === 'advances' ? (
        <SalaryAdvanceLedger defaultMonth={month} />
      ) : activeTab === 'disputes' ? (
        <PayrollDisputesTab defaultMonth={month} onOpenPayslip={(id) => setSelectedId(id)} />
      ) : activeTab === 'report' && !isSelfScope ? (
        <PayrollFundReport defaultMonth={month} />
      ) : (
        <>
          {/* Banner kỳ lương đã khóa & Cảnh báo trước chốt */}
          {!isSelfScope && periodQuery.data ? (
            <PayrollPeriodLockedBanner period={periodQuery.data} />
          ) : null}

          {!isSelfScope ? (
            <PreLockWarningsBanner
              warningsData={preLockWarningsQuery.data}
              onSelectPayslip={(id) => setSelectedId(id)}
            />
          ) : null}

          {/* Thanh tổng (server-computed across full filter) */}
          <div className="space-y-3">
            <div className="rounded-card border border-border bg-card p-3.5 shadow-card">
              <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs text-ink-muted">
                  {PAYROLL_MESSAGES.summary.totalNetPay}
                </span>
                <span
                  className={cn(
                    'whitespace-nowrap text-xl font-bold tabular-nums',
                    (summary?.totalNetPay ?? 0) < 0 ? 'text-red-600' : 'text-ink',
                  )}
                >
                  {formatVnd(summary?.totalNetPay ?? 0)}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
                {(summary?.negativeNetPayCount ?? 0) > 0 ? (
                  <p className="text-[11px] font-medium tabular-nums text-red-600">
                    {PAYROLL_MESSAGES.summary.negativeCountNote(summary!.negativeNetPayCount)}
                  </p>
                ) : null}
                {(summary?.totalRemainingDebtAmount ?? 0) !== 0 ? (
                  <p className="whitespace-nowrap text-[11px] font-medium tabular-nums text-orange-700">
                    {PAYROLL_MESSAGES.summary.remainingDebtNote(
                      formatSignedVnd(summary!.totalRemainingDebtAmount),
                    )}
                  </p>
                ) : null}
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-6">
              {summaryStatuses.map((statusCfg) => {
                const count =
                  (summary?.byStatus as Record<string, number> | undefined)?.[statusCfg.status] ??
                  0;
                const isActive = statusFilter === statusCfg.status;
                return (
                  <button
                    key={statusCfg.status}
                    type="button"
                    onClick={() => {
                      setStatusFilter(isActive ? '' : (statusCfg.status as PayslipStatus));
                      setPage(1);
                    }}
                    className={cn(
                      'min-w-0 rounded-card border bg-card p-2.5 text-left shadow-card transition-colors hover:bg-canvas/60 sm:p-3',
                      isActive ? 'border-purple-400 ring-1 ring-purple-300' : 'border-border',
                    )}
                  >
                    <dt className="truncate text-xs text-ink-muted">{statusCfg.label}</dt>
                    <dd
                      className={cn(
                        'mt-1 whitespace-nowrap text-base font-bold tabular-nums',
                        statusCfg.summaryTextClass,
                      )}
                    >
                      {PAYROLL_MESSAGES.summary.slipUnit(count)}
                    </dd>
                  </button>
                );
              })}
            </dl>
          </div>

          {summary && renderSummaryExtras ? renderSummaryExtras(summary) : null}

          {/* Bộ lọc gọn trên Mobile (< md) */}
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <MonthSelectPicker
              value={month}
              onChange={(nextValue) => {
                if (nextValue) {
                  setMonth(nextValue);
                  setPage(1);
                }
              }}
              aria-label={PAYROLL_MESSAGES.filters.monthAria}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-10 shrink-0 whitespace-nowrap bg-card"
              onClick={() => setMobileFilterOpen(true)}
            >
              <Filter className="size-4 shrink-0" />
              <span>{PAYROLL_MESSAGES.actions.filter}</span>
              {activeFilterCount > 0 ? (
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                  {activeFilterCount}
                </span>
              ) : null}
            </Button>
          </div>

          {/* Bộ lọc + Nút Cột trên Desktop (>= md) */}
          <section className="hidden rounded-card border border-border bg-card p-3.5 shadow-card md:block">
            <div className="flex flex-wrap items-center gap-2.5">
              <MonthSelectPicker
                value={month}
                onChange={(nextValue) => {
                  if (nextValue) {
                    setMonth(nextValue);
                    setPage(1);
                  }
                }}
                aria-label={PAYROLL_MESSAGES.filters.monthAria}
                className="w-full sm:w-auto"
              />

              {!isSelfScope ? (
                <Select
                  value={branchId}
                  onChange={(event) => {
                    setBranchId(event.target.value);
                    setEmployeeId('');
                    setPage(1);
                  }}
                  aria-label={PAYROLL_MESSAGES.filters.branchAria}
                  className="w-full sm:w-48"
                >
                  <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
                  {branchOptions.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              ) : null}

              {!isSelfScope ? (
                <Select
                  value={employeeId}
                  onChange={(event) => {
                    setEmployeeId(event.target.value);
                    setPage(1);
                  }}
                  aria-label={PAYROLL_MESSAGES.filters.employeeAria}
                  className="w-full sm:w-52"
                >
                  <option value="">{PAYROLL_MESSAGES.filters.employeeAll}</option>
                  {employeeOptions.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeNo})
                    </option>
                  ))}
                </Select>
              ) : null}

              <Select
                value={statusFilter}
                onChange={(event) => {
                  setStatusFilter(event.target.value as PayslipStatus | '');
                  setPage(1);
                }}
                aria-label={PAYROLL_MESSAGES.filters.statusAria}
                className="w-full sm:w-44"
              >
                <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
                {statusFilterOptions.map((opt) => (
                  <option key={opt.status} value={opt.status}>
                    {opt.label}
                  </option>
                ))}
              </Select>

              {hasFilters ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setBranchId('');
                    setEmployeeId('');
                    setStatusFilter('');
                    setPage(1);
                  }}
                >
                  <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                </Button>
              ) : null}

              <div ref={columnsRef} className="relative ml-auto hidden md:block">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  aria-expanded={columnsOpen}
                  onClick={() => setColumnsOpen((prev) => !prev)}
                >
                  <Columns3 className="size-4" />
                  {PAYROLL_MESSAGES.actions.columns(visibleColumns.length, allColumns.length)}
                </Button>

                {columnsOpen ? (
                  <div className="absolute right-0 top-10 z-30 w-80 rounded-2xl border border-border bg-card p-3 shadow-card-hover">
                    <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                      <span className="text-xs font-semibold text-ink">
                        {PAYROLL_MESSAGES.actions.columnsHeading(allColumns.length)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="rounded-lg px-2 py-1 text-xs font-medium text-purple-700 hover:bg-canvas"
                          onClick={() => setVisibleColumnIds(new Set(defaultVisibleIds))}
                        >
                          {PAYROLL_MESSAGES.actions.columnsDefault}
                        </button>
                        <button
                          type="button"
                          className="rounded-lg px-2 py-1 text-xs font-medium text-ink-muted hover:bg-canvas"
                          onClick={() => setVisibleColumnIds(new Set(allColumns.map((c) => c.id)))}
                        >
                          {PAYROLL_MESSAGES.actions.columnsAll}
                        </button>
                      </div>
                    </div>
                    <div className="mt-2 grid max-h-72 grid-cols-1 gap-1 overflow-y-auto pr-1">
                      {allColumns.map((col) => (
                        <label
                          key={col.id}
                          className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-ink hover:bg-canvas"
                        >
                          <input
                            type="checkbox"
                            checked={visibleColumnIds.has(col.id)}
                            onChange={() => toggleColumn(col.id)}
                            className="size-3.5 shrink-0 accent-ink"
                          />
                          <span className="truncate">{col.label}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </section>

          {/* Error state */}
          {payslipsQuery.isError ? (
            <div
              role="alert"
              className="rounded-card border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
                <div className="space-y-1">
                  <p className="font-semibold">{PAYROLL_MESSAGES.table.loadErrorTitle}</p>
                  <p className="text-xs text-red-800">
                    {getPayslipErrorMessage(
                      payslipsQuery.error,
                      PAYROLL_MESSAGES.table.loadErrorFallback,
                    )}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <Button type="button" size="sm" onClick={() => void payslipsQuery.refetch()}>
                  <RefreshCw className="size-3.5" /> {PAYROLL_MESSAGES.actions.retry}
                </Button>
              </div>
            </div>
          ) : payslipsQuery.isLoading ? (
            <div className="space-y-2.5">
              {Array.from({ length: 5 }).map((_, idx) => (
                <Skeleton key={idx} className="h-14 w-full rounded-card" />
              ))}
            </div>
          ) : (
            <>
              {/* Mobile card list (không tràn ngang) */}
              <div className="space-y-2.5 md:hidden">
                {canSelectRows && items.length > 0 ? (
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2 text-xs font-medium text-ink">
                    <span className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={allCurrentSelected}
                        onChange={toggleSelectAll}
                        className="size-4 accent-ink"
                      />
                      {PAYROLL_MESSAGES.actions.selectAll(selectedItems.length, items.length)}
                    </span>
                    {selectedItems.length > 0 ? (
                      <button
                        type="button"
                        className="text-purple-700 hover:underline"
                        onClick={(event) => {
                          event.preventDefault();
                          setSelectedRowIds(new Set());
                        }}
                      >
                        {PAYROLL_MESSAGES.actions.clearSelection}
                      </button>
                    ) : null}
                  </label>
                ) : null}

                {items.length > 0 ? (
                  items.map((slip) => {
                    const isChecked = selectedRowIds.has(slip.id);
                    const hasRateChange = slip.segmentCount > 1 || slip.segments.length > 1;
                    return (
                      <div
                        key={slip.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedId(slip.id)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            setSelectedId(slip.id);
                          }
                        }}
                        className={cn(
                          'w-full cursor-pointer rounded-card border bg-card p-3.5 text-left shadow-card transition-colors active:bg-canvas',
                          isChecked ? 'border-purple-400 bg-purple-50/30' : 'border-border',
                        )}
                      >
                        <div className="flex min-w-0 items-start justify-between gap-2">
                          <div className="flex min-w-0 items-start gap-2.5">
                            {canSelectRows ? (
                              <input
                                type="checkbox"
                                checked={isChecked}
                                aria-label={PAYROLL_MESSAGES.table.selectRowAria(slip.fullName)}
                                onClick={(event) => event.stopPropagation()}
                                onChange={() => toggleSelectRow(slip.id)}
                                className="mt-1 size-4 shrink-0 accent-ink"
                              />
                            ) : null}
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-ink">{slip.fullName}</p>
                              <p className="mt-0.5 truncate text-xs tabular-nums text-ink-muted">
                                {slip.idLabel} · {slip.branchName || PAYROLL_MESSAGES.table.dash}
                              </p>
                            </div>
                          </div>
                          <div className="flex shrink-0 flex-col items-end gap-1">
                            <PayslipStatusBadge
                              status={slip.status}
                              confirmedOnBehalf={slip.confirmedOnBehalf}
                              autoConfirmed={slip.autoConfirmed}
                              isPartialPayment={slip.isPartialPayment}
                              configOverrides={statusConfigOverrides}
                            />
                            {slip.disputeStatus ? (
                              <PayslipDisputeStatusBadge
                                status={slip.disputeStatus}
                                className="text-[10px]"
                              />
                            ) : null}
                          </div>
                        </div>

                        {slip.status === 'PENDING_CONFIRM' && slip.autoConfirmDueAt
                          ? (() => {
                              const countdown = getAutoConfirmCountdown(slip.autoConfirmDueAt);
                              return countdown ? (
                                <p className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-cyan-800">
                                  <Clock className="size-3" aria-hidden="true" />
                                  {countdown.shortLabel}
                                </p>
                              ) : null;
                            })()
                          : null}

                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                          <Badge tone={slip.employmentKind === 'FULL_TIME' ? 'cyan' : 'neutral'}>
                            {PAYROLL_MESSAGES.employmentKind[slip.employmentKind]}
                          </Badge>
                          {slip.probationDays > 0 && slip.officialDays > 0 ? (
                            <Badge tone="amber">
                              {PAYROLL_MESSAGES.badges.probationAndOfficial}
                            </Badge>
                          ) : null}
                          {hasRateChange && slip.probationDays === 0 ? (
                            <Badge tone="purple">{PAYROLL_MESSAGES.badges.rateChanged}</Badge>
                          ) : null}
                        </div>

                        <div className="mt-3 grid grid-cols-2 gap-2 border-t border-border/70 pt-2.5 text-xs">
                          <div className="min-w-0">
                            <span className="text-ink-muted">
                              {PAYROLL_MESSAGES.columns.actualWorkUnits}
                            </span>
                            <p className="whitespace-nowrap font-semibold tabular-nums text-ink">
                              {formatPayrollNumber(slip.actualWorkUnits)}/
                              {formatPayrollNumber(slip.standardWorkUnits)}
                              {' · '}
                              {formatHours(slip.totalHours)}
                            </p>
                          </div>
                          <div className="min-w-0 text-right">
                            <span className="text-ink-muted">
                              {PAYROLL_MESSAGES.columns.netPay}
                            </span>
                            <p
                              className={cn(
                                'whitespace-nowrap font-bold tabular-nums',
                                slip.netPay < 0 ? 'text-red-600' : 'text-ink',
                              )}
                            >
                              {formatVnd(slip.netPay)}
                            </p>
                          </div>
                        </div>

                        {slip.netPay < 0 ? (
                          <div className="mt-2">
                            <Badge tone="red" className="text-[11px]">
                              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
                              {PAYROLL_MESSAGES.badges.negativeCarryover}
                            </Badge>
                          </div>
                        ) : null}

                        {slip.advanceDeduction > 0 ? (
                          <p className="mt-1.5 whitespace-nowrap text-[11px] tabular-nums text-rose-700">
                            {PAYROLL_MESSAGES.columns.advanceDeduction}:{' '}
                            {formatVnd(slip.advanceDeduction)}
                          </p>
                        ) : null}

                        {(() => {
                          const rowActionsNode = renderBuiltInRowActions(slip);
                          return rowActionsNode ? (
                            <div
                              className="mt-2.5 flex flex-wrap justify-end gap-1.5 border-t border-border/60 pt-2"
                              onClick={(event) => event.stopPropagation()}
                            >
                              {rowActionsNode}
                            </div>
                          ) : null;
                        })()}
                      </div>
                    );
                  })
                ) : (
                  <EmptyState
                    title={PAYROLL_MESSAGES.table.emptyTitle}
                    className="border border-border bg-card"
                  />
                )}
              </div>

              {/* Desktop table (cuộn ngang trong khung bảng) */}
              <div className="hidden w-full min-w-0 overflow-hidden rounded-card border border-border bg-card shadow-card md:block">
                <div className="max-h-[min(64dvh,42rem)] w-full min-w-0 overflow-auto overscroll-contain">
                  <table className="w-full min-w-max border-collapse text-sm">
                    <thead>
                      <tr className="border-b border-border bg-canvas/50">
                        {canSelectRows ? (
                          <th className="sticky top-0 z-10 w-10 bg-card px-3 py-3 text-center">
                            <input
                              ref={selectAllRef}
                              type="checkbox"
                              checked={allCurrentSelected}
                              onChange={toggleSelectAll}
                              aria-label={PAYROLL_MESSAGES.table.selectAllAria}
                              className="size-4 cursor-pointer accent-ink"
                            />
                          </th>
                        ) : null}
                        {visibleColumns.map((col) => (
                          <th
                            key={col.id}
                            className={cn(
                              'sticky top-0 z-10 whitespace-nowrap bg-card px-3 py-3 text-xs font-medium text-ink-subtle',
                              col.align === 'right' ? 'text-right' : 'text-left',
                            )}
                          >
                            {col.label}
                          </th>
                        ))}
                        {showActionsColumn ? (
                          <th className="sticky top-0 z-10 whitespace-nowrap bg-card px-3 py-3 text-right text-xs font-medium text-ink-subtle">
                            {PAYROLL_MESSAGES.columns.extraActions}
                          </th>
                        ) : null}
                      </tr>
                    </thead>
                    <tbody>
                      {items.length > 0 ? (
                        items.map((slip) => {
                          const isChecked = selectedRowIds.has(slip.id);
                          return (
                            <tr
                              key={slip.id}
                              tabIndex={0}
                              onClick={() => setSelectedId(slip.id)}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' || event.key === ' ') {
                                  event.preventDefault();
                                  setSelectedId(slip.id);
                                }
                              }}
                              className={cn(
                                'cursor-pointer border-b border-border transition-colors last:border-0 hover:bg-canvas focus-visible:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-purple/40',
                                isChecked && 'bg-purple-50/40',
                              )}
                            >
                              {canSelectRows ? (
                                <td
                                  className="w-10 px-3 py-3 text-center"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectRow(slip.id)}
                                    aria-label={PAYROLL_MESSAGES.table.selectRowAria(slip.fullName)}
                                    className="size-4 cursor-pointer accent-ink"
                                  />
                                </td>
                              ) : null}
                              {visibleColumns.map((col) => (
                                <td
                                  key={col.id}
                                  className={cn(
                                    'whitespace-nowrap px-3 py-3 text-ink',
                                    col.align === 'right' ? 'text-right' : 'text-left',
                                  )}
                                >
                                  {col.render(slip)}
                                </td>
                              ))}
                              {showActionsColumn ? (
                                <td
                                  className="whitespace-nowrap px-3 py-3 text-right"
                                  onClick={(event) => event.stopPropagation()}
                                >
                                  {renderBuiltInRowActions(slip)}
                                </td>
                              ) : null}
                            </tr>
                          );
                        })
                      ) : (
                        <tr>
                          <td colSpan={totalColumnsCount}>
                            <EmptyState
                              title={PAYROLL_MESSAGES.table.emptyTitle}
                              className="border-0 bg-transparent"
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Phân trang server */}
              {total > 0 ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-card px-4 py-2.5 text-xs text-ink-muted shadow-card">
                  <span className="tabular-nums">
                    {PAYROLL_MESSAGES.pagination.summary(page, Math.max(1, totalPages), total)}
                  </span>

                  <div className="flex flex-wrap items-center gap-2">
                    <Select
                      value={String(pageSize)}
                      aria-label={PAYROLL_MESSAGES.pagination.pageSizeAria}
                      onChange={(event) => {
                        const nextSize = Number(event.target.value);
                        if (Number.isFinite(nextSize) && nextSize > 0) {
                          setPageSize(nextSize);
                          setPage(1);
                        }
                      }}
                      className="h-8 w-28 text-xs"
                    >
                      {PAGE_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={String(size)}>
                          {PAYROLL_MESSAGES.pagination.perPageOption(size)}
                        </option>
                      ))}
                    </Select>

                    <div className="flex items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={page <= 1 || payslipsQuery.isFetching}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft className="size-3.5" /> {PAYROLL_MESSAGES.actions.prevPage}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        disabled={page >= Math.max(1, totalPages) || payslipsQuery.isFetching}
                        onClick={() => setPage((p) => Math.min(Math.max(1, totalPages), p + 1))}
                      >
                        {PAYROLL_MESSAGES.actions.nextPage} <ChevronRight className="size-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          )}

          {/* Chi tiết phiếu lương (API thật) */}
          <PayslipDetailDialog
            payslipId={selectedId}
            open={Boolean(selectedId)}
            onOpenChange={(open) => {
              if (!open) setSelectedId(null);
            }}
            readOnly={isSelfScope}
            selfMode={isSelfScope}
            isPeriodLocked={isPeriodLocked}
            periodStatus={periodQuery.data?.status}
            onUpdated={() => {
              void payslipsQuery.refetch();
            }}
          />

          {/* Xem trước & in bảng tổng hợp A4 ngang */}
          <RealPayrollBoardPrintPreviewDialog
            job={boardPrintJob}
            onOpenChange={(open) => {
              if (!open) setBoardPrintJob(null);
            }}
          />

          {/* Xem trước & in hàng loạt A4 dọc (POST /payroll/payslips/print-batch) */}
          <RealPayslipPrintPreviewDialog
            batch={batchPrintData}
            preparerName={actorName}
            onOpenChange={(open) => {
              if (!open) setBatchPrintData(null);
            }}
          />

          {/* Dialogs trạng thái mới, Ứng lương & Khóa kỳ (Stage 3b) */}
          <PayPayslipDialog
            target={payDialogSlip}
            onOpenChange={(open) => {
              if (!open) setPayDialogSlip(null);
            }}
          />

          <MarkDebtPayslipDialog
            target={markDebtSlip}
            onOpenChange={(open) => {
              if (!open) setMarkDebtSlip(null);
            }}
          />

          <ReopenPayslipDialog
            target={reopenDialogSlip}
            statusConfigOverrides={statusConfigOverrides}
            onOpenChange={(open) => {
              if (!open) setReopenDialogSlip(null);
            }}
          />

          <EmployeeConfirmPayslipDialog
            target={confirmOnBehalfTarget?.slip ?? null}
            mode={confirmOnBehalfTarget?.mode ?? 'onBehalf'}
            onOpenChange={(open) => {
              if (!open) setConfirmOnBehalfTarget(null);
            }}
          />

          <CreatePayslipDisputeDialog
            target={disputeTarget?.slip ?? null}
            selfMode={disputeTarget?.isSelf ?? false}
            onOpenChange={(open) => {
              if (!open) setDisputeTarget(null);
            }}
          />

          <PayBatchPayslipsDialog
            open={bulkPayDialogOpen}
            onOpenChange={setBulkPayDialogOpen}
            payrollMonth={month}
            branchId={!isSelfScope && branchId ? branchId : undefined}
            candidates={selectedItems.length > 0 ? selectedItems : items}
            isExplicitSelection={selectedItems.length > 0}
            onCompleted={() => setSelectedRowIds(new Set())}
          />

          <RemindConfirmPayslipsDialog
            open={remindDialogOpen}
            onOpenChange={setRemindDialogOpen}
            payrollMonth={month}
            branchId={!isSelfScope && branchId ? branchId : undefined}
            pendingIds={pendingConfirmIds}
            isExplicitSelection={selectedItems.length > 0}
            canForceAndRunAuto={canConfirmAll}
            onCompleted={() => setSelectedRowIds(new Set())}
          />

          <SalaryAdvanceDialog
            open={Boolean(advanceContext)}
            onOpenChange={(open) => {
              if (!open) setAdvanceContext(null);
            }}
            employeeContext={advanceContext}
            defaultPayrollMonth={month}
          />

          <ConfirmBatchPreLockDialog
            open={confirmBatchDialogState.open}
            onOpenChange={(open) => {
              if (!open) {
                setConfirmBatchDialogState({ open: false, targetIds: [] });
              }
            }}
            payrollMonth={month}
            targetCount={confirmBatchDialogState.targetIds.length}
            warningsData={preLockWarningsQuery.data}
            pending={confirmBatchMutation.isPending}
            skippedItems={confirmBatchDialogState.skippedItems}
            onConfirm={(note) => executeConfirmBatch(confirmBatchDialogState.targetIds, note)}
            onSelectPayslip={(id) => setSelectedId(id)}
          />

          <LockPayrollPeriodDialog
            open={lockPeriodOpen}
            onOpenChange={setLockPeriodOpen}
            payrollMonth={month}
            warningsData={preLockWarningsQuery.data}
            onSelectPayslip={(id) => setSelectedId(id)}
          />

          <UnlockPayrollPeriodDialog
            open={unlockPeriodOpen}
            onOpenChange={setUnlockPeriodOpen}
            period={periodQuery.data ?? null}
          />

          {/* Mobile Filter Sheet (Opaque) */}
          <Dialog open={mobileFilterOpen} onOpenChange={setMobileFilterOpen}>
            <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
              <DialogTitle className="!text-lg">
                {PAYROLL_MESSAGES.actions.filterSheetTitle}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {PAYROLL_MESSAGES.actions.filterSheetTitle}
              </DialogDescription>
              <div className="mt-4 space-y-3">
                {!isSelfScope ? (
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-ink-muted">
                      {PAYROLL_MESSAGES.columns.branchName}
                    </span>
                    <Select
                      value={branchId}
                      onChange={(event) => {
                        setBranchId(event.target.value);
                        setEmployeeId('');
                        setPage(1);
                      }}
                      aria-label={PAYROLL_MESSAGES.filters.branchAria}
                      className="w-full"
                    >
                      <option value="">{PAYROLL_MESSAGES.filters.branchAll}</option>
                      {branchOptions.map((branch) => (
                        <option key={branch.id} value={branch.id}>
                          {branch.name}
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                {!isSelfScope ? (
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-ink-muted">
                      {PAYROLL_MESSAGES.columns.fullName}
                    </span>
                    <Select
                      value={employeeId}
                      onChange={(event) => {
                        setEmployeeId(event.target.value);
                        setPage(1);
                      }}
                      aria-label={PAYROLL_MESSAGES.filters.employeeAria}
                      className="w-full"
                    >
                      <option value="">{PAYROLL_MESSAGES.filters.employeeAll}</option>
                      {employeeOptions.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.fullName} ({emp.employeeNo})
                        </option>
                      ))}
                    </Select>
                  </label>
                ) : null}

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-ink-muted">
                    {PAYROLL_MESSAGES.columns.status}
                  </span>
                  <Select
                    value={statusFilter}
                    onChange={(event) => {
                      setStatusFilter(event.target.value as PayslipStatus | '');
                      setPage(1);
                    }}
                    aria-label={PAYROLL_MESSAGES.filters.statusAria}
                    className="w-full"
                  >
                    <option value="">{PAYROLL_MESSAGES.filters.statusAll}</option>
                    {statusFilterOptions.map((opt) => (
                      <option key={opt.status} value={opt.status}>
                        {opt.label}
                      </option>
                    ))}
                  </Select>
                </label>

                <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
                  {hasFilters ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setBranchId('');
                        setEmployeeId('');
                        setStatusFilter('');
                        setPage(1);
                      }}
                    >
                      <RotateCcw className="size-3.5" /> {PAYROLL_MESSAGES.actions.clearFilters}
                    </Button>
                  ) : null}
                  <Button type="button" size="sm" onClick={() => setMobileFilterOpen(false)}>
                    {PAYROLL_MESSAGES.actions.apply}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          {/* Mobile Actions Sheet (Opaque — chống button wall) */}
          <Dialog open={mobileActionsOpen} onOpenChange={setMobileActionsOpen}>
            <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
              <DialogTitle className="!text-lg">
                {PAYROLL_MESSAGES.actions.actionsSheetTitle}
              </DialogTitle>
              <DialogDescription className="sr-only">
                {PAYROLL_MESSAGES.actions.actionsSheetTitle}
              </DialogDescription>
              <div className="mt-4 grid grid-cols-1 gap-2">
                {canRecalculate ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy || isPeriodLocked}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      void handleRecalculate();
                    }}
                  >
                    <RefreshCw className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.recalculate}</span>
                  </Button>
                ) : null}

                {canConfirm ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy || isPeriodLocked}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      handleConfirm();
                    }}
                  >
                    <CheckCircle2 className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.confirm}</span>
                  </Button>
                ) : null}

                {!isSelfScope && canConfirm ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy || isPeriodLocked}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      handleOpenRemindDialog();
                    }}
                  >
                    <BellRing className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.remindConfirm}</span>
                  </Button>
                ) : null}

                {canPayBatch ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy || isPeriodLocked}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      handleToolbarPayBatch();
                    }}
                  >
                    <CreditCard className="size-4 shrink-0" />
                    <span>
                      {selectedItems.length > 0
                        ? PAYROLL_MESSAGES.actions.payBatchSelected(selectedItems.length)
                        : PAYROLL_MESSAGES.actions.payBatch}
                    </span>
                  </Button>
                ) : null}

                {canReopenAny ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy || isPeriodLocked}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      handleToolbarReopen();
                    }}
                  >
                    <Undo2 className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.reopen}</span>
                  </Button>
                ) : null}

                {!isSelfScope && canPay && !isPeriodLocked ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      setLockPeriodOpen(true);
                    }}
                  >
                    <Lock className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.lockPeriod}</span>
                  </Button>
                ) : null}

                {!isSelfScope && isAdmin && isPeriodLocked ? (
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 w-full justify-start"
                    disabled={isAnyBatchActionBusy}
                    onClick={() => {
                      setMobileActionsOpen(false);
                      setUnlockPeriodOpen(true);
                    }}
                  >
                    <LockOpen className="size-4 shrink-0" />
                    <span>{PAYROLL_MESSAGES.actions.unlockPeriod}</span>
                  </Button>
                ) : null}

                {canPrintBoard ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11 w-full justify-start"
                      disabled={isAnyBatchActionBusy}
                      onClick={() => {
                        setMobileActionsOpen(false);
                        void handlePrintBoard();
                      }}
                    >
                      <Printer className="size-4 shrink-0" />
                      <span>{PAYROLL_MESSAGES.actions.printBoard}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11 w-full justify-start"
                      disabled={isAnyBatchActionBusy}
                      onClick={() => {
                        setMobileActionsOpen(false);
                        void handlePrintBatch();
                      }}
                    >
                      <Files className="size-4 shrink-0" />
                      <span>
                        {selectedItems.length > 0
                          ? PAYROLL_MESSAGES.actions.printBatchSelected(selectedItems.length)
                          : PAYROLL_MESSAGES.actions.printBatchAll}
                      </span>
                    </Button>
                  </>
                ) : null}

                {canExport ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11 w-full justify-start"
                      disabled={isAnyBatchActionBusy}
                      onClick={() => {
                        setMobileActionsOpen(false);
                        void handleExportBankCsv();
                      }}
                    >
                      <FileSpreadsheet className="size-4 shrink-0" />
                      <span>{PAYROLL_MESSAGES.actions.exportBankCsv}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11 w-full justify-start"
                      disabled={isAnyBatchActionBusy}
                      onClick={() => {
                        setMobileActionsOpen(false);
                        void handleExportExcel();
                      }}
                    >
                      <Download className="size-4 shrink-0" />
                      <span>{PAYROLL_MESSAGES.actions.exportExcel}</span>
                    </Button>
                  </>
                ) : null}

                {renderToolbarExtras
                  ? renderToolbarExtras({
                      month,
                      branchId,
                      employeeId,
                      status: statusFilter,
                      selectedIds: selectedItems.map((s) => s.id),
                      items,
                      summary,
                      refetch: () => void payslipsQuery.refetch(),
                    })
                  : null}
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}
