'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FilePlus2,
  Filter,
  Loader2,
  MessageSquareWarning,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Wallet,
} from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState } from '@/components/shared/empty-state';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import {
  type CompensationEmployee,
  formatPayrollNumber,
  formatSignedVnd,
  formatVnd,
  getPayrollPermissionScope,
} from '@/features/payroll/api';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import { cn, formatHours } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { PAYROLL_MESSAGES } from './payroll-messages';
import { EmployeeConfirmPayslipDialog, type PayslipActionTarget } from './payslip-action-dialogs';
import { PayslipDetailDialog } from './payslip-detail-dialog';
import { CreatePayslipDisputeDialog, PayslipDisputeStatusBadge } from './payslip-disputes-panel';
import { PayslipStatusBadge, RealPayslipPrintPreviewDialog } from './payslip-print-preview';
import { getAutoConfirmCountdown } from './payslip-stage3c-utils';
import {
  PAYMENT_METHOD_LABELS,
  PAYSLIP_PERMISSIONS,
  PAYSLIP_STATUSES,
  PAYSLIP_STATUS_LABELS,
  fetchMyPayslipDetail,
  fetchPayslipDetail,
  formatPayrollMonthLabel,
  formatPayslipDateTime,
  getPayslipErrorMessage,
  getPayslipHolidayBonus,
  payslipKeys,
  triggerBlobDownload,
  useDownloadPayslipPdf,
  useEnsurePayslip,
  useMyPayslips,
  vnCurrentPayrollMonth,
  vnCurrentYear,
  type PayslipDetailResponse,
  type PayslipSelfListItem,
  type PayslipStatus,
} from './payslips-api';

export interface EmployeePayslipsSectionProps {
  employee: CompensationEmployee;
  initialPayslipId?: string | null;
}

const DEFAULT_PAGE_SIZE = 12;

function toSelfListItem(detail: PayslipDetailResponse): PayslipSelfListItem {
  const holidayBonus = getPayslipHolidayBonus(detail);
  return {
    id: detail.id,
    idLabel: detail.idLabel,
    payrollMonth: detail.payrollMonth,
    employeeId: detail.employeeId,
    branchId: detail.branchId,
    employeeNo: detail.employeeNo,
    fullName: detail.fullName,
    employmentKind: detail.employmentKind,
    branchName: detail.branchName,
    status: detail.status,
    hoursPerWorkUnit: detail.hoursPerWorkUnit,
    standardWorkUnits: detail.standardWorkUnits,
    actualWorkUnits: detail.actualWorkUnits,
    totalHours: detail.totalHours,
    probationDays: detail.probationDays,
    officialDays: detail.officialDays,
    salaryByWorkUnits: detail.salaryByWorkUnits,
    holidayBonus,
    totalBonus: detail.totalBonus,
    grossPay: detail.grossPay,
    grossTotal: detail.grossTotal,
    totalDeductions: detail.totalDeductions,
    previousDebt: detail.previousDebt,
    previousBalance: detail.previousBalance ?? detail.previousDebt,
    netPay: detail.netPay,
    paidAmount: detail.paidAmount,
    remainingDebtAmount: detail.remainingDebtAmount ?? 0,
    isPartialPayment: detail.isPartialPayment ?? false,
    paymentMethod: detail.paymentMethod ?? null,
    paymentNote: detail.paymentNote ?? null,
    confirmedAt: detail.confirmedAt ?? null,
    confirmedOnBehalf: detail.confirmedOnBehalf ?? false,
    confirmReason: detail.confirmReason ?? null,
    autoConfirmDueAt: detail.autoConfirmDueAt ?? null,
    autoConfirmed: detail.autoConfirmed ?? false,
    disputeStatus: detail.disputeStatus ?? null,
    notPaidReason: detail.notPaidReason ?? null,
    feedbackNote: detail.feedbackNote ?? null,
    warnings: detail.warnings,
    needsRecalc: detail.needsRecalc,
    calculatedAt: detail.calculatedAt,
    timesheetConfirmedAt: detail.timesheetConfirmedAt,
    paidAt: detail.paidAt,
    createdAt: detail.createdAt,
    updatedAt: detail.updatedAt,
  };
}

export function EmployeePayslipsSection({
  employee,
  initialPayslipId = null,
}: EmployeePayslipsSectionProps) {
  const qc = useQueryClient();
  const user = useAuthStore((s) => s.user);

  const isOwnProfile = Boolean(user?.employeeId && user.employeeId === employee.id);
  const readScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.READ);
  const updateScope = getPayrollPermissionScope(user, PAYSLIP_PERMISSIONS.UPDATE);

  const canReadSelf = isOwnProfile && readScope !== 'NONE';
  const canReadOther = !isOwnProfile && (readScope === 'ALL' || readScope === 'BRANCH');
  const canEnsure = updateScope === 'ALL' || updateScope === 'BRANCH';
  const actorName = user?.fullName || employee.fullName;

  const currentYear = useMemo(() => vnCurrentYear(), []);
  const currentMonth = useMemo(() => vnCurrentPayrollMonth(), []);
  const yearOptions = useMemo(
    () => [currentYear + 1, currentYear, currentYear - 1, currentYear - 2],
    [currentYear],
  );

  // Filters for GET /me (own profile)
  const [yearFilter, setYearFilter] = useState<string>('');
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<PayslipStatus | ''>('');
  const [page, setPage] = useState(1);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);

  // Ensure month state for admin/hr/manager (or admin viewing own profile)
  const [ensureMonth, setEnsureMonth] = useState<string>(currentMonth);
  const [ensureError, setEnsureError] = useState<string | null>(null);
  const [ensuredMap, setEnsuredMap] = useState<Record<string, PayslipDetailResponse>>({});

  // Detail & Print modals
  const [activePayslipId, setActivePayslipId] = useState<string | null>(initialPayslipId ?? null);
  const [activeInitialDetail, setActiveInitialDetail] = useState<PayslipDetailResponse | null>(
    null,
  );
  const [printingPayslip, setPrintingPayslip] = useState<PayslipDetailResponse | null>(null);
  const [loadingPrintId, setLoadingPrintId] = useState<string | null>(null);
  const [downloadingPdfId, setDownloadingPdfId] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<PayslipActionTarget | null>(null);
  const [disputeTarget, setDisputeTarget] = useState<PayslipActionTarget | null>(null);

  const ensureLockRef = useRef(false);
  const printLockRef = useRef(false);
  const downloadPdfMutation = useDownloadPayslipPdf();

  useEffect(() => {
    if (initialPayslipId) {
      setActivePayslipId(initialPayslipId);
    }
  }, [initialPayslipId]);

  useEffect(() => {
    setEnsuredMap({});
    setEnsureError(null);
  }, [employee.id]);

  const myPayslipsQuery = useMyPayslips(
    {
      year: monthFilter ? undefined : yearFilter || undefined,
      payrollMonth: monthFilter || undefined,
      status: statusFilter || undefined,
      page,
      pageSize: DEFAULT_PAGE_SIZE,
    },
    canReadSelf,
  );

  const ensureMutation = useEnsurePayslip();

  const ensuredRows = useMemo(
    () =>
      Object.values(ensuredMap)
        .sort((a, b) => b.payrollMonth.localeCompare(a.payrollMonth))
        .map(toSelfListItem),
    [ensuredMap],
  );

  if (!canReadSelf && !canReadOther && !canEnsure) {
    return null;
  }

  const handleEnsureForMonth = () => {
    if (!canEnsure || !ensureMonth) return;
    if (ensureLockRef.current || ensureMutation.isPending) return;
    ensureLockRef.current = true;
    setEnsureError(null);

    ensureMutation.mutate(
      { employeeId: employee.id, payrollMonth: ensureMonth },
      {
        onSuccess: (detail) => {
          setEnsuredMap((prev) => ({ ...prev, [detail.id]: detail }));
          setActiveInitialDetail(detail);
          setActivePayslipId(detail.id);
        },
        onError: (error) => {
          setEnsureError(
            getPayslipErrorMessage(error, 'Không thể tải hoặc tạo phiếu lương cho tháng này.'),
          );
        },
        onSettled: () => {
          ensureLockRef.current = false;
        },
      },
    );
  };

  const handleOpenDetail = (slip: PayslipSelfListItem) => {
    setActiveInitialDetail(ensuredMap[slip.id] ?? null);
    setActivePayslipId(slip.id);
  };

  const handleOpenPrint = async (slip: PayslipSelfListItem) => {
    if (printLockRef.current) return;

    const cached =
      ensuredMap[slip.id] ?? qc.getQueryData<PayslipDetailResponse>(payslipKeys.detail(slip.id));
    if (cached) {
      setPrintingPayslip(cached);
      return;
    }

    printLockRef.current = true;
    setLoadingPrintId(slip.id);
    try {
      const useSelfEndpoint = isOwnProfile && readScope === 'SELF';
      const detail = await qc.fetchQuery({
        queryKey: useSelfEndpoint ? payslipKeys.meDetail(slip.id) : payslipKeys.detail(slip.id),
        queryFn: () =>
          useSelfEndpoint ? fetchMyPayslipDetail(slip.id) : fetchPayslipDetail(slip.id),
      });
      setPrintingPayslip(detail);
    } catch (error) {
      toast.error(getPayslipErrorMessage(error, 'Không thể tải chi tiết phiếu lương để in.'));
    } finally {
      printLockRef.current = false;
      setLoadingPrintId(null);
    }
  };

  const handleDetailUpdated = (updated: PayslipDetailResponse) => {
    setActiveInitialDetail(updated);
    setEnsuredMap((prev) => (prev[updated.id] ? { ...prev, [updated.id]: updated } : prev));
  };

  const handleDownloadPdf = async (slip: PayslipSelfListItem) => {
    if (downloadingPdfId || downloadPdfMutation.isPending) return;
    setDownloadingPdfId(slip.id);
    try {
      const useSelfEndpoint = isOwnProfile && readScope === 'SELF';
      const { blob, filename } = await downloadPdfMutation.mutateAsync({
        id: slip.id,
        selfMode: useSelfEndpoint,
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

  const hasActiveFilters = Boolean(yearFilter || monthFilter || statusFilter);
  const clearFilters = () => {
    setYearFilter('');
    setMonthFilter('');
    setStatusFilter('');
    setPage(1);
  };

  const displayItems: PayslipSelfListItem[] = canReadSelf
    ? (myPayslipsQuery.data?.items ?? [])
    : ensuredRows;

  const ensureButtonLabel = 'Mở phiếu';

  const renderPayslipList = (items: PayslipSelfListItem[]) => (
    <>
      {/* Mobile-first card list (gọn, dễ đọc/thao tác chạm) */}
      <div className="space-y-3 md:hidden">
        {items.map((slip) => {
          const isPrinting = loadingPrintId === slip.id;
          const isDownloadingPdf = downloadingPdfId === slip.id;
          const autoCountdown =
            slip.status === 'PENDING_CONFIRM'
              ? getAutoConfirmCountdown(slip.autoConfirmDueAt)
              : null;
          const canSelfConfirmSlip =
            isOwnProfile && (slip.canSelfConfirm ?? slip.status === 'PENDING_CONFIRM');
          const canSubmitDisputeSlip =
            isOwnProfile &&
            (slip.canSubmitDispute ??
              (slip.status === 'PENDING_CONFIRM' || slip.status === 'DRAFT'));

          return (
            <div
              key={slip.id}
              role="button"
              tabIndex={0}
              onClick={() => handleOpenDetail(slip)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  handleOpenDetail(slip);
                }
              }}
              className="w-full cursor-pointer rounded-2xl border border-border bg-card p-3.5 text-left shadow-card transition-colors active:bg-canvas"
            >
              {/* Header: Month + ID + Status */}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-base font-bold text-ink">
                    {formatPayrollMonthLabel(slip.payrollMonth)}
                  </p>
                  <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                    {slip.idLabel}
                    {slip.branchName ? ` · ${slip.branchName}` : ''}
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <PayslipStatusBadge
                    status={slip.status}
                    confirmedOnBehalf={slip.confirmedOnBehalf}
                    autoConfirmed={slip.autoConfirmed}
                    isPartialPayment={slip.isPartialPayment}
                  />
                  {slip.disputeStatus ? (
                    <PayslipDisputeStatusBadge
                      status={slip.disputeStatus}
                      className="text-[10px]"
                    />
                  ) : null}
                </div>
              </div>

              {/* Net pay highlight */}
              <div
                className={cn(
                  'mt-3 flex min-w-0 items-baseline justify-between gap-2 rounded-xl border px-3 py-2.5',
                  slip.netPay < 0
                    ? 'border-red-200 bg-red-50/70'
                    : 'border-emerald-200 bg-emerald-50/50',
                )}
              >
                <span className="text-xs font-medium text-ink-muted">
                  {PAYROLL_MESSAGES.mobileSlip.netPayLabel}
                </span>
                <span
                  className={cn(
                    'whitespace-nowrap text-lg font-bold tabular-nums',
                    slip.netPay < 0 ? 'text-red-700' : 'text-emerald-800',
                  )}
                >
                  {formatVnd(slip.netPay)}
                </span>
              </div>

              {/* 3-col compact metrics (anti card-in-card) */}
              <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-border/60 pt-2 text-xs">
                <div className="min-w-0">
                  <span className="block truncate text-[10px] text-ink-subtle">
                    {PAYROLL_MESSAGES.mobileSlip.workUnitsLabel}
                  </span>
                  <p className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-ink">
                    {formatPayrollNumber(slip.actualWorkUnits)}/
                    {formatPayrollNumber(slip.standardWorkUnits)}
                  </p>
                  <span className="whitespace-nowrap text-[10px] tabular-nums text-ink-muted">
                    {formatHours(slip.totalHours)}
                  </span>
                </div>
                <div className="min-w-0">
                  <span className="block truncate text-[10px] text-ink-subtle">
                    {PAYROLL_MESSAGES.mobileSlip.grossLabel}
                  </span>
                  <p className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-ink">
                    {formatVnd(slip.grossTotal)}
                  </p>
                </div>
                <div className="min-w-0 text-right">
                  <span className="block truncate text-[10px] text-ink-subtle">
                    {PAYROLL_MESSAGES.mobileSlip.deductionsLabel}
                  </span>
                  <p className="mt-0.5 whitespace-nowrap font-semibold tabular-nums text-rose-700">
                    {formatVnd(slip.totalDeductions)}
                  </p>
                </div>
              </div>

              {/* Status details & Auto-confirm countdown */}
              {autoCountdown ? (
                <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-cyan-200 bg-cyan-50/70 px-2.5 py-1.5 text-[11px] text-cyan-950">
                  <Clock className="size-3.5 shrink-0 text-cyan-700" />
                  <span className="truncate">
                    {PAYROLL_MESSAGES.detailStatus.autoConfirmDeadline(
                      formatPayslipDateTime(
                        slip.autoConfirmDueAt,
                        myPayslipsQuery.data?.companyInfo?.timezone,
                      ),
                      autoCountdown.shortLabel,
                    )}
                  </span>
                </div>
              ) : null}

              {slip.status === 'PAID' && slip.paymentMethod ? (
                <p className="mt-2 text-[11px] font-medium text-emerald-700">
                  {PAYMENT_METHOD_LABELS[slip.paymentMethod]}
                </p>
              ) : null}

              {slip.status === 'DEBT' && slip.isPartialPayment ? (
                <p className="mt-2 text-[11px] tabular-nums text-orange-700">
                  Đã chi {formatVnd(slip.paidAmount ?? 0)} · Còn nợ{' '}
                  {formatVnd(Math.abs(slip.remainingDebtAmount))}
                </p>
              ) : null}

              {slip.status === 'NOT_PAID' && slip.notPaidReason ? (
                <p className="mt-2 text-[11px] text-red-700">{slip.notPaidReason}</p>
              ) : null}

              {slip.netPay < 0 ? (
                <div className="mt-2">
                  <Badge tone="red" className="text-[10px]">
                    <AlertTriangle className="size-3" aria-hidden="true" />
                    {PAYROLL_MESSAGES.badges.negativeCarryover}
                  </Badge>
                </div>
              ) : null}

              {/* Primary touch-friendly self actions */}
              {canSelfConfirmSlip || canSubmitDisputeSlip ? (
                <div
                  className={cn(
                    'mt-3 grid gap-2 border-t border-border/60 pt-2.5',
                    canSelfConfirmSlip && canSubmitDisputeSlip ? 'grid-cols-2' : 'grid-cols-1',
                  )}
                  onClick={(event) => event.stopPropagation()}
                >
                  {canSelfConfirmSlip ? (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10 w-full"
                      onClick={() => setConfirmTarget(slip)}
                    >
                      <CheckCircle2 className="size-4" /> {PAYROLL_MESSAGES.actions.confirmSelf}
                    </Button>
                  ) : null}
                  {canSubmitDisputeSlip ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="min-h-10 w-full"
                      onClick={() => setDisputeTarget(slip)}
                    >
                      <MessageSquareWarning className="size-4" /> {PAYROLL_MESSAGES.actions.dispute}
                    </Button>
                  ) : null}
                </div>
              ) : null}

              {/* Secondary actions: View / PDF / Print */}
              <div
                className="mt-2.5 grid grid-cols-3 gap-1.5 border-t border-border/60 pt-2"
                onClick={(event) => event.stopPropagation()}
              >
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="min-h-9 w-full px-2 text-xs"
                  onClick={() => handleOpenDetail(slip)}
                >
                  <Eye className="size-3.5" /> {PAYROLL_MESSAGES.actions.view}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-9 w-full px-2 text-xs"
                  disabled={isDownloadingPdf}
                  onClick={() => void handleDownloadPdf(slip)}
                >
                  {isDownloadingPdf ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Download className="size-3.5" />
                  )}{' '}
                  {PAYROLL_MESSAGES.actions.downloadPdf}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="min-h-9 w-full px-2 text-xs"
                  disabled={isPrinting}
                  onClick={() => void handleOpenPrint(slip)}
                >
                  {isPrinting ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Printer className="size-3.5" />
                  )}{' '}
                  {PAYROLL_MESSAGES.actions.printSlip}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Desktop table */}
      <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
        <table className="w-full min-w-[780px] border-collapse text-sm">
          <thead>
            <tr className="border-b border-border bg-canvas/50 text-left text-xs font-medium text-ink-subtle">
              <th className="px-3 py-2.5">Tháng</th>
              <th className="px-3 py-2.5">ID lương</th>
              <th className="px-3 py-2.5 text-right">Công thực tế</th>
              <th className="px-3 py-2.5 text-right">Lương/Công</th>
              <th className="px-3 py-2.5 text-right">Tổng thưởng</th>
              <th className="px-3 py-2.5 text-right">Phạt &amp; KT</th>
              <th className="px-3 py-2.5 text-right">Thực nhận</th>
              <th className="px-3 py-2.5">Trạng thái</th>
              <th className="px-3 py-2.5 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody>
            {items.map((slip) => {
              const isPrinting = loadingPrintId === slip.id;
              const isDownloadingPdf = downloadingPdfId === slip.id;
              const autoCountdown =
                slip.status === 'PENDING_CONFIRM'
                  ? getAutoConfirmCountdown(slip.autoConfirmDueAt)
                  : null;
              const canSelfConfirmSlip =
                isOwnProfile && (slip.canSelfConfirm ?? slip.status === 'PENDING_CONFIRM');
              const canSubmitDisputeSlip =
                isOwnProfile && (slip.canSubmitDispute ?? slip.status === 'PENDING_CONFIRM');
              return (
                <tr
                  key={slip.id}
                  tabIndex={0}
                  onClick={() => handleOpenDetail(slip)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      handleOpenDetail(slip);
                    }
                  }}
                  className="cursor-pointer border-b border-border/70 last:border-0 hover:bg-canvas/50"
                >
                  <td className="whitespace-nowrap px-3 py-2.5 font-medium text-ink">
                    {formatPayrollMonthLabel(slip.payrollMonth)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 tabular-nums text-ink-muted">
                    {slip.idLabel}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {formatPayrollNumber(slip.actualWorkUnits)}/
                    {formatPayrollNumber(slip.standardWorkUnits)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {formatVnd(slip.salaryByWorkUnits)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-emerald-700">
                    {formatVnd(slip.totalBonus)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-rose-700">
                    {formatVnd(slip.totalDeductions)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="flex flex-col items-end">
                      <span
                        className={cn(
                          'font-bold tabular-nums',
                          slip.netPay < 0 ? 'text-red-600' : 'text-ink',
                        )}
                      >
                        {formatVnd(slip.netPay)}
                      </span>
                      {slip.netPay < 0 ? (
                        <span className="text-[10px] font-medium text-red-600">
                          {PAYROLL_MESSAGES.badges.negativeCarryover}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5">
                    <div className="flex flex-col items-start gap-1">
                      <div className="flex flex-wrap items-center gap-1">
                        <PayslipStatusBadge
                          status={slip.status}
                          confirmedOnBehalf={slip.confirmedOnBehalf}
                          autoConfirmed={slip.autoConfirmed}
                          isPartialPayment={slip.isPartialPayment}
                        />
                        {slip.disputeStatus ? (
                          <PayslipDisputeStatusBadge
                            status={slip.disputeStatus}
                            className="text-[10px]"
                          />
                        ) : null}
                      </div>
                      {autoCountdown ? (
                        <span className="text-[10px] text-cyan-800">
                          {autoCountdown.shortLabel}
                        </span>
                      ) : null}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      {canSelfConfirmSlip ? (
                        <Button
                          type="button"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            setConfirmTarget(slip);
                          }}
                        >
                          <CheckCircle2 className="size-3.5" />{' '}
                          {PAYROLL_MESSAGES.actions.confirmSelf}
                        </Button>
                      ) : null}
                      {canSubmitDisputeSlip ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={(event) => {
                            event.stopPropagation();
                            setDisputeTarget(slip);
                          }}
                        >
                          <MessageSquareWarning className="size-3.5" />{' '}
                          {PAYROLL_MESSAGES.actions.dispute}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenDetail(slip);
                        }}
                      >
                        <Eye className="size-3.5" /> {PAYROLL_MESSAGES.actions.view}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isDownloadingPdf}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleDownloadPdf(slip);
                        }}
                      >
                        {isDownloadingPdf ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Download className="size-3.5" />
                        )}{' '}
                        {PAYROLL_MESSAGES.actions.downloadPdf}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={isPrinting}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleOpenPrint(slip);
                        }}
                      >
                        {isPrinting ? (
                          <Loader2 className="size-3.5 animate-spin" />
                        ) : (
                          <Printer className="size-3.5" />
                        )}{' '}
                        {PAYROLL_MESSAGES.actions.printSlip}
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );

  return (
    <section className="space-y-4 rounded-card border border-border bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold text-ink">
          <Receipt className="size-4 text-ink-muted" aria-hidden="true" />
          Phiếu lương theo tháng
        </h3>
        {canReadSelf && myPayslipsQuery.data ? (
          <span className="text-xs text-ink-muted">{myPayslipsQuery.data.total} phiếu lương</span>
        ) : ensuredRows.length > 0 ? (
          <span className="text-xs text-ink-muted">{ensuredRows.length} phiếu đã mở</span>
        ) : null}
      </div>

      {/* Công nợ ứng lương cá nhân (nếu có) */}
      {canReadSelf &&
      myPayslipsQuery.data?.advanceDebtSummary &&
      (myPayslipsQuery.data.advanceDebtSummary.totalAdvanced > 0 ||
        myPayslipsQuery.data.advanceDebtSummary.carryOverDebt !== 0) ? (
        <div className="rounded-xl border border-border bg-canvas/50 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold text-ink">
              <Wallet className="size-3.5 text-ink-muted" aria-hidden="true" />
              {PAYROLL_MESSAGES.mobileSlip.advanceSummaryLabel}
            </span>
            <div className="flex flex-wrap items-center gap-3 tabular-nums">
              <span className="text-ink-muted">
                {PAYROLL_MESSAGES.ledger.kpiPendingDraft}:{' '}
                <strong className="text-amber-700">
                  {formatVnd(myPayslipsQuery.data.advanceDebtSummary.pendingDraftAdvance)}
                </strong>
              </span>
              <span className="text-ink-muted">
                {PAYROLL_MESSAGES.ledger.colDebtBalance}:{' '}
                <strong
                  className={cn(
                    myPayslipsQuery.data.advanceDebtSummary.carryOverDebt < 0
                      ? 'text-rose-700'
                      : myPayslipsQuery.data.advanceDebtSummary.carryOverDebt > 0
                        ? 'text-emerald-700'
                        : 'text-ink',
                  )}
                >
                  {formatSignedVnd(myPayslipsQuery.data.advanceDebtSummary.carryOverDebt)}
                </strong>
              </span>
            </div>
          </div>
        </div>
      ) : null}

      {/* Bộ lọc dành cho hồ sơ của chính mình (GET /payroll/payslips/me) */}
      {canReadSelf ? (
        <>
          <div className="flex min-w-0 items-center gap-2 md:hidden">
            <MonthSelectPicker
              value={monthFilter}
              allowClear
              placeholder="Tất cả tháng"
              aria-label="Lọc theo tháng lương"
              onChange={(nextMonth) => {
                setMonthFilter(nextMonth);
                if (nextMonth) {
                  setYearFilter(nextMonth.slice(0, 4));
                }
                setPage(1);
              }}
              className="min-w-0 flex-1"
            />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-10 shrink-0 whitespace-nowrap bg-card"
              onClick={() => setFilterSheetOpen(true)}
            >
              <Filter className="size-4 shrink-0" />
              <span>{PAYROLL_MESSAGES.actions.filter}</span>
              {(yearFilter ? 1 : 0) + (statusFilter ? 1 : 0) > 0 ? (
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                  {(yearFilter ? 1 : 0) + (statusFilter ? 1 : 0)}
                </span>
              ) : null}
            </Button>
          </div>

          <div className="hidden flex-wrap items-center gap-2.5 md:flex">
            <Select
              aria-label="Lọc theo năm"
              value={yearFilter}
              onChange={(event) => {
                setYearFilter(event.target.value);
                setMonthFilter('');
                setPage(1);
              }}
              className="h-9 w-36"
            >
              <option value="">Tất cả năm</option>
              {yearOptions.map((y) => (
                <option key={y} value={String(y)}>
                  Năm {y}
                </option>
              ))}
            </Select>

            <MonthSelectPicker
              value={monthFilter}
              allowClear
              placeholder="Tất cả tháng"
              aria-label="Lọc theo tháng lương"
              onChange={(nextMonth) => {
                setMonthFilter(nextMonth);
                if (nextMonth) {
                  setYearFilter(nextMonth.slice(0, 4));
                }
                setPage(1);
              }}
            />

            <Select
              aria-label="Lọc theo trạng thái phiếu lương"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as PayslipStatus | '');
                setPage(1);
              }}
              className="h-9 w-44"
            >
              <option value="">Tất cả trạng thái</option>
              {PAYSLIP_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {PAYSLIP_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>

            {hasActiveFilters ? (
              <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
                <RotateCcw className="size-3.5" /> Xóa lọc
              </Button>
            ) : null}
          </div>
        </>
      ) : null}

      {/* Thanh xem/tạo phiếu lương theo tháng dành cho Admin/HR/Quản lý */}
      {canEnsure ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <MonthSelectPicker
            value={ensureMonth}
            aria-label="Chọn tháng mở phiếu lương"
            onChange={(nextMonth) => {
              if (nextMonth) setEnsureMonth(nextMonth);
              setEnsureError(null);
            }}
            className="min-w-0 flex-1 sm:flex-none"
          />
          <Button
            type="button"
            size="sm"
            className="shrink-0 whitespace-nowrap"
            disabled={ensureMutation.isPending || !ensureMonth}
            onClick={handleEnsureForMonth}
          >
            {ensureMutation.isPending ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <FilePlus2 className="size-4" />
            )}
            {ensureButtonLabel}
          </Button>
        </div>
      ) : null}

      {ensureError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-200 bg-red-50/80 p-3 text-xs text-red-900"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
            <span>{ensureError}</span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={ensureMutation.isPending}
            onClick={handleEnsureForMonth}
          >
            <RefreshCw className="size-3.5" /> Thử lại
          </Button>
        </div>
      ) : null}

      {/* Nội dung danh sách phiếu */}
      {canReadSelf ? (
        myPayslipsQuery.isLoading ? (
          <div className="space-y-2.5">
            {Array.from({ length: 3 }).map((_, idx) => (
              <Skeleton key={idx} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : myPayslipsQuery.isError ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-sm text-red-900"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-600" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Không tải được danh sách phiếu lương</p>
                <p className="text-xs text-red-800">
                  {getPayslipErrorMessage(
                    myPayslipsQuery.error,
                    'Máy chủ không trả về được danh sách phiếu lương của bạn.',
                  )}
                </p>
              </div>
            </div>
            <div className="mt-3 flex justify-end">
              <Button type="button" size="sm" onClick={() => void myPayslipsQuery.refetch()}>
                <RefreshCw className="size-3.5" /> Thử lại
              </Button>
            </div>
          </div>
        ) : displayItems.length > 0 ? (
          <>
            {renderPayslipList(displayItems)}
            {myPayslipsQuery.data && myPayslipsQuery.data.totalPages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs text-ink-muted">
                <span>
                  Trang {myPayslipsQuery.data.page} / {myPayslipsQuery.data.totalPages} · Tổng{' '}
                  {myPayslipsQuery.data.total} phiếu
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                  >
                    <ChevronLeft className="size-3.5" /> Trước
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    disabled={page >= myPayslipsQuery.data.totalPages}
                    onClick={() =>
                      setPage((p) => Math.min(myPayslipsQuery.data!.totalPages, p + 1))
                    }
                  >
                    Sau <ChevronRight className="size-3.5" />
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <EmptyState
            icon={Receipt}
            title={hasActiveFilters ? 'Không có phiếu phù hợp' : 'Chưa có phiếu lương'}
            className="border border-dashed border-border bg-canvas/40 py-8"
          />
        )
      ) : ensuredRows.length > 0 ? (
        renderPayslipList(ensuredRows)
      ) : (
        <EmptyState
          icon={Receipt}
          title={canEnsure ? 'Chọn tháng để mở phiếu' : 'Chưa có phiếu lương'}
          className="border border-dashed border-border bg-canvas/40 py-8"
        />
      )}

      {/* Mobile Self Filter Sheet */}
      <Dialog open={filterSheetOpen} onOpenChange={setFilterSheetOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {PAYROLL_MESSAGES.actions.filterSheetTitle}
          </DialogDescription>
          <div className="mt-4 space-y-3">
            <Select
              aria-label="Lọc theo năm"
              value={yearFilter}
              onChange={(event) => {
                setYearFilter(event.target.value);
                setMonthFilter('');
                setPage(1);
              }}
              className="w-full"
            >
              <option value="">Tất cả năm</option>
              {yearOptions.map((y) => (
                <option key={y} value={String(y)}>
                  Năm {y}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Lọc theo trạng thái phiếu lương"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(event.target.value as PayslipStatus | '');
                setPage(1);
              }}
              className="w-full"
            >
              <option value="">Tất cả trạng thái</option>
              {PAYSLIP_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {PAYSLIP_STATUS_LABELS[st]}
                </option>
              ))}
            </Select>
            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {hasActiveFilters ? (
                <Button type="button" size="sm" variant="secondary" onClick={clearFilters}>
                  <RotateCcw className="size-3.5" /> Xóa lọc
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setFilterSheetOpen(false)}>
                {PAYROLL_MESSAGES.actions.apply}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <PayslipDetailDialog
        payslipId={activePayslipId}
        initialPayslip={activeInitialDetail}
        open={Boolean(activePayslipId)}
        onOpenChange={(open) => {
          if (!open) {
            setActivePayslipId(null);
            setActiveInitialDetail(null);
          }
        }}
        readOnly={isOwnProfile && !canEnsure}
        selfMode={isOwnProfile && readScope === 'SELF'}
        onUpdated={handleDetailUpdated}
      />

      <EmployeeConfirmPayslipDialog
        target={confirmTarget}
        mode="self"
        onOpenChange={(open) => {
          if (!open) setConfirmTarget(null);
        }}
        onSuccess={handleDetailUpdated}
      />

      <CreatePayslipDisputeDialog
        target={disputeTarget}
        selfMode
        onOpenChange={(open) => {
          if (!open) setDisputeTarget(null);
        }}
        onSuccess={() => {
          void myPayslipsQuery.refetch();
        }}
      />

      <RealPayslipPrintPreviewDialog
        payslip={printingPayslip}
        fallbackCompanyInfo={myPayslipsQuery.data?.companyInfo ?? null}
        preparerName={actorName}
        onOpenChange={(open) => {
          if (!open) setPrintingPayslip(null);
        }}
      />
    </section>
  );
}
