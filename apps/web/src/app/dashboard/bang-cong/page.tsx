'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Calculator,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Filter,
  Lock,
  MoreHorizontal,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Unlock,
} from 'lucide-react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable } from '@/components/shared/data-table';
import { EmptyState } from '@/components/shared/empty-state';
import { StatusBadge } from '@/components/shared/status-badge';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useAuthStore } from '@/stores/auth-store';
import { api } from '@/lib/api-client';
import { cn, formatCurrency, formatHours } from '@/lib/utils';
import { formatVnDate, formatVnDateTime, vnTodayIso } from '@/lib/vn-time';
import { useEmployees } from '@/features/employees/api';
import type { AttendanceDetail, AttendanceRecord } from '@/features/attendance/api';
import { AttendanceDayDialog } from '@/features/attendance/attendance-day-dialog';
import { HistoryAttendanceView } from '@/features/attendance/history-attendance-view';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import {
  isForbiddenError,
  type TimesheetEntry,
  type TimesheetPeriod,
  useCreateTimesheetPeriod,
  useDeleteTimesheetPeriod,
  useLockTimesheet,
  useRecalculateTimesheet,
  useReopenTimesheet,
  useSubmitTimesheetReview,
  useTimesheetEntries,
  useTimesheetPeriods,
} from '@/features/timesheets/api';
import {
  calendarMonthDateRange,
  describeTimesheetPeriod,
} from '@/features/timesheets/period-helpers';
import { TimesheetEntryDetailDialog } from '@/features/timesheets/timesheet-entry-detail-dialog';

type TimesheetViewMode = 'daily' | 'period';

function toNumber(value: string | number | null | undefined): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatUnits(value: string | number): string {
  return new Intl.NumberFormat('vi-VN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(toNumber(value));
}

function periodOptionLabel(period: TimesheetPeriod): string {
  const info = describeTimesheetPeriod(period);
  const count = period._count?.entries ?? 0;
  if (info.isLegacy) {
    return `${info.dateRange} · kỳ cũ (${count} dòng)`;
  }
  return `${info.title} (${count} dòng)`;
}

const ENTRY_COLUMNS: ColumnDef<TimesheetEntry>[] = [
  {
    id: 'workDate',
    header: 'Ngày',
    size: 100,
    cell: ({ row }) => formatVnDate(row.original.workDate),
  },
  {
    id: 'employee',
    header: 'Nhân viên',
    size: 180,
    cell: ({ row }) => (
      <div>
        <div className="font-medium">{row.original.employee.fullName}</div>
        <div className="text-xs text-ink-subtle">{row.original.employee.employeeNo}</div>
      </div>
    ),
  },
  {
    id: 'scheduledMinutes',
    header: 'Ca chuẩn',
    size: 85,
    cell: ({ row }) => formatHours(row.original.scheduledMinutes, { unit: 'minutes' }),
  },
  {
    id: 'workedMinutes',
    header: 'Giờ công',
    size: 85,
    cell: ({ row }) => formatHours(row.original.roundedWorkMinutes, { unit: 'minutes' }),
  },
  {
    id: 'workUnits',
    header: 'Công',
    size: 75,
    cell: ({ row }) => (
      <span className="font-semibold tabular-nums">{formatUnits(row.original.workUnits)}</span>
    ),
  },
  {
    id: 'late',
    header: 'Muộn / Sớm',
    size: 115,
    cell: ({ row }) => (
      <div className="grid gap-0.5 text-sm">
        <span>{row.original.lateMinutes > 0 ? `Muộn ${row.original.lateMinutes}p` : '—'}</span>
        {row.original.earlyLeaveMinutes > 0 ? (
          <span className="text-xs text-ink-muted">Sớm {row.original.earlyLeaveMinutes}p</span>
        ) : null}
      </div>
    ),
  },
  {
    id: 'overtime',
    header: 'Tăng ca (OT)',
    size: 110,
    cell: ({ row }) => (
      <div className="grid gap-0.5 text-sm">
        <span>
          {row.original.overtimeApprovedMinutes > 0
            ? `${row.original.overtimeApprovedMinutes}p duyệt`
            : '—'}
        </span>
        {row.original.overtimeMinutes > 0 ? (
          <span className="text-xs text-ink-muted">Thực tế {row.original.overtimeMinutes}p</span>
        ) : null}
      </div>
    ),
  },
  {
    id: 'missingPunch',
    header: 'Quên chấm',
    size: 95,
    cell: ({ row }) =>
      row.original.missingPunch ? (
        <Badge tone="amber">Thiếu chấm</Badge>
      ) : (
        <span className="text-ink-subtle">—</span>
      ),
  },
  {
    id: 'penalties',
    header: 'Phạt',
    size: 120,
    cell: ({ row }) => {
      const total = toNumber(row.original.latePenalty) + toNumber(row.original.missingPunchPenalty);
      return (
        <span className={total > 0 ? 'font-medium text-rose-700' : 'text-ink-subtle'}>
          {total > 0 ? formatCurrency(total) : '0đ'}
        </span>
      );
    },
  },
];

function TimesheetsPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const hasPermission = useAuthStore((s) => s.hasPermission);

  const canReadTimesheet = hasPermission('timesheet:read');
  const canCreateTimesheet = hasPermission('timesheet:create');
  const canUpdateTimesheet = hasPermission('timesheet:update');
  const canDeleteTimesheet = hasPermission('timesheet:delete');
  const canReadAttendance = hasPermission('attendance:read');
  const canCreateAttendance = hasPermission('attendance:create');
  const canCreateLeave = hasPermission('leave:create');
  const canUpdateAttendance = hasPermission('attendance:update');
  const canReviewAttendance = hasPermission('attendance:review');
  const canManagePolicy = hasPermission('attendance-policy:update');
  const canAdjustShiftOrReview = canUpdateAttendance || canReviewAttendance || canManagePolicy;
  const canReadEmployees = hasPermission('employee:read');
  const canOpenApprovals =
    canReadAttendance ||
    canReviewAttendance ||
    canUpdateAttendance ||
    hasPermission('leave:approve') ||
    hasPermission('leave:read') ||
    canCreateLeave ||
    canCreateAttendance;

  const canViewDaily =
    canUpdateAttendance || canReviewAttendance || (canReadTimesheet && canReadAttendance);
  const canViewPeriod = canReadTimesheet;

  const viewParam = searchParams.get('view');
  const hasDailyDeepLink = Boolean(
    searchParams.get('attendanceId') || searchParams.get('review') === '1',
  );
  const shouldRedirectToApprovals = Boolean(
    viewParam === 'corrections' ||
      searchParams.get('correctionId') ||
      searchParams.get('create') === '1',
  );

  useEffect(() => {
    if (!shouldRedirectToApprovals) return;
    const nextParams = new URLSearchParams();
    for (const key of ['correctionId', 'attendanceId', 'leaveId', 'create', 'date', 'type']) {
      const value = searchParams.get(key);
      if (value) nextParams.set(key, value);
    }
    const queryString = nextParams.toString();
    router.replace(queryString ? `/dashboard/phe-duyet?${queryString}` : '/dashboard/phe-duyet');
  }, [router, searchParams, shouldRedirectToApprovals]);

  const activeView: TimesheetViewMode = (() => {
    if ((viewParam === 'daily' || hasDailyDeepLink) && canViewDaily) {
      return 'daily';
    }
    if (viewParam === 'period' && canViewPeriod) {
      return 'period';
    }
    if (canViewDaily) return 'daily';
    return 'period';
  })();

  const switchView = (nextView: TimesheetViewMode) => {
    if (nextView === 'daily' && !canViewDaily) return;
    if (nextView === 'period' && !canViewPeriod) return;
    if (nextView === activeView && viewParam === nextView) return;
    router.replace(`/dashboard/bang-cong?view=${nextView}`, { scroll: false });
  };

  const periodsQuery = useTimesheetPeriods(canReadTimesheet && !shouldRedirectToApprovals);
  const periods = useMemo(() => periodsQuery.data ?? [], [periodsQuery.data]);
  const [selectedPeriodId, setSelectedPeriodId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [selectedEntry, setSelectedEntry] = useState<TimesheetEntry | null>(null);
  const [editingAttendanceRecord, setEditingAttendanceRecord] = useState<AttendanceRecord | null>(
    null,
  );
  const [openingAttendanceEditor, setOpeningAttendanceEditor] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [reopenOpen, setReopenOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);

  const currentYearMonth = useMemo(() => vnTodayIso().slice(0, 7), []);
  const [createMonth, setCreateMonth] = useState(currentYearMonth);
  const [reopenReason, setReopenReason] = useState('');

  const createRange = useMemo(() => calendarMonthDateRange(createMonth), [createMonth]);

  useEffect(() => {
    if (!periods.length) {
      setSelectedPeriodId('');
      return;
    }
    if (!periods.some((period) => period.id === selectedPeriodId)) {
      setSelectedPeriodId(periods[0].id);
    }
  }, [periods, selectedPeriodId]);

  const activePeriod = useMemo(
    () => periods.find((period) => period.id === selectedPeriodId) ?? null,
    [periods, selectedPeriodId],
  );
  const activePeriodInfo = useMemo(
    () => (activePeriod ? describeTimesheetPeriod(activePeriod) : null),
    [activePeriod],
  );

  const entriesQuery = useTimesheetEntries(
    selectedPeriodId,
    employeeId || undefined,
    !shouldRedirectToApprovals &&
      canReadTimesheet &&
      activeView === 'period' &&
      Boolean(selectedPeriodId),
  );
  const employeesQuery = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
    !shouldRedirectToApprovals && canReadTimesheet && canReadEmployees && activeView === 'period',
  );

  const createPeriod = useCreateTimesheetPeriod();
  const recalculate = useRecalculateTimesheet();
  const submitReview = useSubmitTimesheetReview();
  const lockPeriod = useLockTimesheet();
  const reopenPeriod = useReopenTimesheet();
  const deletePeriod = useDeleteTimesheetPeriod();

  const entries = useMemo(() => entriesQuery.data ?? [], [entriesQuery.data]);
  const summary = useMemo(() => {
    return entries.reduce(
      (acc, entry) => {
        acc.workUnits += toNumber(entry.workUnits);
        acc.roundedMinutes += entry.roundedWorkMinutes;
        acc.lateMinutes += entry.lateMinutes;
        acc.missingCount += entry.missingPunch ? 1 : 0;
        acc.otApproved += entry.overtimeApprovedMinutes;
        acc.penalties += toNumber(entry.latePenalty) + toNumber(entry.missingPunchPenalty);
        return acc;
      },
      {
        workUnits: 0,
        roundedMinutes: 0,
        lateMinutes: 0,
        missingCount: 0,
        otApproved: 0,
        penalties: 0,
      },
    );
  }, [entries]);

  const handleEditAttendanceFromEntry = async (target: {
    attendanceId?: string | null;
    employeeId: string;
    workDate: string;
  }) => {
    if (!canUpdateAttendance || openingAttendanceEditor) return;
    setOpeningAttendanceEditor(true);
    try {
      let resolvedId = target.attendanceId ?? null;
      let fallbackRecord: AttendanceRecord | null = null;

      if (!resolvedId) {
        const workDay = target.workDate.slice(0, 10);
        const { data: dayRecords } = await api.get<AttendanceRecord[]>('/attendance', {
          params: {
            employeeId: target.employeeId,
            from: workDay,
            to: workDay,
          },
        });
        const matched = dayRecords.find(
          (item) =>
            item.workDate.slice(0, 10) === workDay &&
            !item.isScheduledPlaceholder &&
            Boolean(item.id) &&
            !item.id.startsWith('scheduled:'),
        );
        if (matched) {
          resolvedId = matched.id;
          fallbackRecord = matched;
        }
      }

      if (!resolvedId) {
        toast.error('Chưa có bản ghi chấm công cho ngày này để chỉnh sửa.');
        return;
      }

      const record = await api
        .get<AttendanceDetail>(`/attendance/${resolvedId}`)
        .then((res) => res.data)
        .catch(() => fallbackRecord);

      if (!record) {
        toast.error('Không thể tải chi tiết bản ghi chấm công.');
        return;
      }

      setSelectedEntry(null);
      setEditingAttendanceRecord(record);
    } catch {
      toast.error('Không thể mở bản ghi chấm công để chỉnh sửa.');
    } finally {
      setOpeningAttendanceEditor(false);
    }
  };

  if (shouldRedirectToApprovals) {
    return (
      <div className="flex min-h-48 items-center justify-center text-sm text-ink-muted">
        Đang chuyển sang Phiếu duyệt…
      </div>
    );
  }

  if (!canViewDaily && !canViewPeriod) {
    return (
      <div className="space-y-6">
        <PageHeader title="Bảng công" />
        <EmptyState
          icon={ShieldAlert}
          title="Chưa có quyền truy cập bảng công"
          className="border border-border bg-card"
        />
      </div>
    );
  }

  const busy =
    recalculate.isPending ||
    submitReview.isPending ||
    lockPeriod.isPending ||
    reopenPeriod.isPending ||
    deletePeriod.isPending;

  return (
    <div className="flex min-h-0 flex-col gap-4 lg:h-full">
      <PageHeader
        title="Bảng công"
        action={
          activeView === 'period' && canCreateTimesheet ? (
            <Button
              type="button"
              className="min-h-11"
              onClick={() => {
                setCreateMonth(currentYearMonth);
                setCreateOpen(true);
              }}
            >
              <Plus /> Tạo kỳ công
            </Button>
          ) : undefined
        }
      />

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Chế độ xem bảng công"
          className="inline-flex items-center gap-1 rounded-xl border border-border bg-card p-1 shadow-card"
        >
          {canViewDaily ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'daily'}
              onClick={() => switchView('daily')}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeView === 'daily'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
              Theo ngày
            </button>
          ) : null}
          {canViewPeriod ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeView === 'period'}
              onClick={() => switchView('period')}
              className={cn(
                'inline-flex min-h-9 items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeView === 'period'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <CalendarRange className="size-4 shrink-0" aria-hidden="true" />
              Theo kỳ
            </button>
          ) : null}
        </div>
      </div>

      {activeView === 'daily' ? (
        <HistoryAttendanceView
          embedded
          clearDeepLinkHref="/dashboard/bang-cong?view=daily"
          timesheetPeriods={canReadTimesheet ? periods : []}
        />
      ) : isForbiddenError(periodsQuery.error) ? (
        <EmptyState
          icon={ShieldAlert}
          title="Chưa có quyền truy cập bảng công theo kỳ"
          className="border border-border bg-card"
        />
      ) : (
        <>
          <section className="min-w-0 rounded-card border border-border bg-card p-3.5 shadow-card sm:p-4">
            {/* Mobile compact control bar (< md) */}
            <div className="space-y-2.5 md:hidden">
              <div className="flex min-w-0 items-center gap-2">
                <Select
                  className="min-h-11 min-w-0 flex-1"
                  aria-label="Kỳ bảng công"
                  value={selectedPeriodId}
                  onChange={(event) => {
                    setSelectedPeriodId(event.target.value);
                    setSelectedEntry(null);
                  }}
                  disabled={periodsQuery.isLoading || !periods.length}
                >
                  {!periods.length ? (
                    <option value="">Chưa có kỳ công</option>
                  ) : (
                    periods.map((period) => (
                      <option key={period.id} value={period.id}>
                        {periodOptionLabel(period)}
                      </option>
                    ))
                  )}
                </Select>
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11 shrink-0 px-3"
                  aria-label="Lọc bảng công"
                  onClick={() => setMobileFilterOpen(true)}
                >
                  <Filter className="size-4 shrink-0" />
                  <span>Lọc</span>
                  {employeeId ? (
                    <span className="rounded-full bg-ink px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-white">
                      1
                    </span>
                  ) : null}
                </Button>
                {activePeriod && (canUpdateTimesheet || canDeleteTimesheet) ? (
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="secondary"
                        size="icon"
                        className="min-h-11 min-w-11 shrink-0"
                        aria-label="Thao tác kỳ công"
                        disabled={busy}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {canUpdateTimesheet && activePeriod.status === 'DRAFT' ? (
                        <DropdownMenuItem onSelect={() => submitReview.mutate(activePeriod.id)}>
                          <CheckCircle2 className="size-4" /> Gửi duyệt
                        </DropdownMenuItem>
                      ) : null}
                      {canUpdateTimesheet && activePeriod.status === 'REVIEW' ? (
                        <DropdownMenuItem onSelect={() => lockPeriod.mutate(activePeriod.id)}>
                          <Lock className="size-4" /> Chốt kỳ
                        </DropdownMenuItem>
                      ) : null}
                      {canUpdateTimesheet && activePeriod.status === 'LOCKED' ? (
                        <DropdownMenuItem
                          onSelect={() => {
                            setReopenReason('');
                            setReopenOpen(true);
                          }}
                        >
                          <Unlock className="size-4" /> Mở lại kỳ
                        </DropdownMenuItem>
                      ) : null}
                      {canDeleteTimesheet && activePeriod.status === 'DRAFT' ? (
                        <DropdownMenuItem
                          className="text-red-600 focus:text-red-700"
                          onSelect={() => setDeleteOpen(true)}
                        >
                          <Trash2 className="size-4" /> Xóa kỳ
                        </DropdownMenuItem>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                ) : null}
              </div>

              {activePeriod ? (
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <StatusBadge status={activePeriod.status} />
                    {activePeriodInfo ? (
                      <span className="whitespace-nowrap text-xs font-medium tabular-nums text-ink-muted">
                        {activePeriodInfo.dateRange}
                      </span>
                    ) : null}
                  </div>
                  {canUpdateTimesheet && activePeriod.status !== 'LOCKED' ? (
                    <Button
                      type="button"
                      size="sm"
                      className="min-h-10 shrink-0"
                      disabled={busy}
                      onClick={() => recalculate.mutate(activePeriod.id)}
                    >
                      <RefreshCw className={recalculate.isPending ? 'animate-spin' : ''} />
                      {recalculate.isPending ? 'Đang tính…' : 'Tính lại'}
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Desktop toolbar (>= md) */}
            <div className="hidden flex-col gap-3 md:flex xl:flex-row xl:items-end xl:justify-between">
              <div className="flex flex-1 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
                <label className="min-w-0 flex-1 text-sm font-medium text-ink sm:min-w-[17rem] sm:max-w-[22rem]">
                  Kỳ bảng công
                  <Select
                    className="mt-1 min-h-11 w-full"
                    aria-label="Kỳ bảng công"
                    value={selectedPeriodId}
                    onChange={(event) => {
                      setSelectedPeriodId(event.target.value);
                      setSelectedEntry(null);
                    }}
                    disabled={periodsQuery.isLoading || !periods.length}
                  >
                    {!periods.length ? (
                      <option value="">Chưa có kỳ bảng công</option>
                    ) : (
                      periods.map((period) => (
                        <option key={period.id} value={period.id}>
                          {periodOptionLabel(period)}
                        </option>
                      ))
                    )}
                  </Select>
                </label>

                {activePeriodInfo ? (
                  <div className="flex min-h-11 flex-wrap items-center gap-2 rounded-xl border border-border bg-canvas/70 px-3 py-2 text-sm">
                    <span className="whitespace-nowrap font-medium tabular-nums text-ink-muted">
                      {activePeriodInfo.dateRange}
                    </span>
                    {activePeriodInfo.isLegacy ? <Badge tone="amber">kỳ cũ</Badge> : null}
                  </div>
                ) : null}

                <label className="min-w-0 flex-1 text-sm font-medium text-ink sm:min-w-[14rem] sm:max-w-[18rem]">
                  Nhân viên
                  <Select
                    className="mt-1 min-h-11 w-full"
                    aria-label="Lọc nhân viên"
                    value={employeeId}
                    onChange={(event) => setEmployeeId(event.target.value)}
                    disabled={!selectedPeriodId}
                  >
                    <option value="">Tất cả nhân viên</option>
                    {employeesQuery.data?.items.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.fullName} · {employee.employeeNo}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              {activePeriod ? (
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={activePeriod.status} />
                  {canUpdateTimesheet && activePeriod.status !== 'LOCKED' ? (
                    <Button
                      type="button"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => recalculate.mutate(activePeriod.id)}
                    >
                      <RefreshCw className={recalculate.isPending ? 'animate-spin' : ''} />
                      {recalculate.isPending ? 'Đang tính lại…' : 'Tính lại bảng công'}
                    </Button>
                  ) : null}
                  {canUpdateTimesheet && activePeriod.status === 'DRAFT' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => submitReview.mutate(activePeriod.id)}
                    >
                      <CheckCircle2 /> Gửi duyệt
                    </Button>
                  ) : null}
                  {canUpdateTimesheet && activePeriod.status === 'REVIEW' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => lockPeriod.mutate(activePeriod.id)}
                    >
                      <Lock /> Chốt kỳ
                    </Button>
                  ) : null}
                  {canUpdateTimesheet && activePeriod.status === 'LOCKED' ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      disabled={busy}
                      onClick={() => {
                        setReopenReason('');
                        setReopenOpen(true);
                      }}
                    >
                      <Unlock /> Mở lại
                    </Button>
                  ) : null}
                  {canDeleteTimesheet && activePeriod.status === 'DRAFT' ? (
                    <Button
                      type="button"
                      variant="danger"
                      size="icon"
                      className="min-h-11 min-w-11"
                      aria-label="Xóa kỳ bảng công"
                      title="Xóa kỳ bảng công"
                      disabled={busy}
                      onClick={() => setDeleteOpen(true)}
                    >
                      <Trash2 />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {activePeriod ? (
              <dl className="mt-3 grid grid-cols-2 gap-2 border-t border-border pt-3 sm:mt-4 sm:grid-cols-3 sm:gap-3 sm:pt-4 lg:grid-cols-6">
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">Tổng công</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums sm:mt-1 sm:text-lg">
                    {formatUnits(summary.workUnits)}
                  </dd>
                </div>
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">Giờ công</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums sm:mt-1 sm:text-lg">
                    {formatHours(summary.roundedMinutes, { unit: 'minutes' })}
                  </dd>
                </div>
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">Đi muộn</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums sm:mt-1 sm:text-lg">
                    {summary.lateMinutes}p
                  </dd>
                </div>
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">Thiếu chấm</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums sm:mt-1 sm:text-lg">
                    {summary.missingCount}
                  </dd>
                </div>
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">OT duyệt</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums sm:mt-1 sm:text-lg">
                    {summary.otApproved}p
                  </dd>
                </div>
                <div className="min-w-0 rounded-xl bg-canvas/70 p-2.5 sm:p-3">
                  <dt className="truncate text-xs text-ink-muted">Tổng phạt</dt>
                  <dd className="mt-0.5 whitespace-nowrap text-base font-bold tabular-nums text-rose-700 sm:mt-1 sm:text-lg">
                    {formatCurrency(summary.penalties)}
                  </dd>
                </div>
              </dl>
            ) : null}

            {activePeriod?.status === 'LOCKED' ? (
              <div
                role="status"
                className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-950"
              >
                <Lock className="size-4 shrink-0" />
                <span>Kỳ công đã chốt — không thể tính lại</span>
                {activePeriod.lockedAt ? (
                  <span className="font-normal text-amber-900">
                    · {formatVnDateTime(activePeriod.lockedAt)}
                  </span>
                ) : null}
              </div>
            ) : activePeriod?.reopenedAt ? (
              <p className="mt-3 text-xs text-ink-muted">
                Mở lại lúc {formatVnDateTime(activePeriod.reopenedAt)}
                {activePeriod.reopenReason ? ` · ${activePeriod.reopenReason}` : ''}
              </p>
            ) : null}
          </section>

          <section className="flex min-h-[24rem] flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4 lg:min-h-0">
            {!periodsQuery.isLoading && !periods.length ? (
              <EmptyState
                icon={Calculator}
                title="Chưa có kỳ bảng công"
                action={
                  canCreateTimesheet ? (
                    <Button
                      type="button"
                      onClick={() => {
                        setCreateMonth(currentYearMonth);
                        setCreateOpen(true);
                      }}
                    >
                      <Plus /> Tạo kỳ công
                    </Button>
                  ) : undefined
                }
              />
            ) : (
              <>
                {/* Mobile high-density timesheet cards (< md) */}
                <div className="md:hidden">
                  {periodsQuery.isLoading || entriesQuery.isLoading ? (
                    <div className="space-y-2">
                      <div className="h-20 animate-pulse rounded-xl bg-canvas" />
                      <div className="h-20 animate-pulse rounded-xl bg-canvas" />
                    </div>
                  ) : entries.length ? (
                    <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                      {entries.map((entry) => {
                        const totalPenalty =
                          toNumber(entry.latePenalty) + toNumber(entry.missingPunchPenalty);
                        return (
                          <button
                            key={entry.id}
                            type="button"
                            onClick={() => setSelectedEntry(entry)}
                            className="flex w-full min-w-0 flex-col gap-1.5 px-3.5 py-3 text-left transition-colors active:bg-canvas"
                          >
                            <div className="flex min-w-0 items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-ink">
                                  {entry.employee.fullName}
                                </p>
                                <p className="mt-0.5 whitespace-nowrap text-xs tabular-nums text-ink-muted">
                                  {formatVnDate(entry.workDate)} · {entry.employee.employeeNo}
                                </p>
                              </div>
                              <div className="shrink-0 text-right">
                                <span className="whitespace-nowrap text-sm font-bold tabular-nums text-ink">
                                  {formatUnits(entry.workUnits)} công
                                </span>
                                <p className="mt-0.5 whitespace-nowrap text-xs tabular-nums text-ink-muted">
                                  {formatHours(entry.roundedWorkMinutes, { unit: 'minutes' })}
                                </p>
                              </div>
                            </div>
                            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs tabular-nums">
                              {entry.lateMinutes > 0 ? (
                                <Badge tone="amber">Muộn {entry.lateMinutes}p</Badge>
                              ) : null}
                              {entry.earlyLeaveMinutes > 0 ? (
                                <Badge tone="neutral">Sớm {entry.earlyLeaveMinutes}p</Badge>
                              ) : null}
                              {entry.overtimeApprovedMinutes > 0 ? (
                                <Badge tone="mint">OT {entry.overtimeApprovedMinutes}p</Badge>
                              ) : null}
                              {entry.missingPunch ? <Badge tone="amber">Thiếu chấm</Badge> : null}
                              {totalPenalty > 0 ? (
                                <span className="ml-auto whitespace-nowrap font-semibold text-rose-700">
                                  -{formatCurrency(totalPenalty)}
                                </span>
                              ) : null}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <EmptyState icon={Calculator} title="Chưa có dữ liệu công" />
                  )}
                </div>

                {/* Desktop DataTable (>= md) */}
                <div className="hidden md:flex md:min-h-0 md:flex-1 md:flex-col">
                  <DataTable
                    tableId="timesheet-entries"
                    fillAvailableHeight
                    columns={ENTRY_COLUMNS}
                    data={entries}
                    loading={periodsQuery.isLoading || entriesQuery.isLoading}
                    searchable={false}
                    emptyTitle="Chưa có dữ liệu công trong kỳ này"
                    onRowClick={(entry) => setSelectedEntry(entry)}
                  />
                </div>
              </>
            )}
          </section>

          <Dialog open={mobileFilterOpen} onOpenChange={setMobileFilterOpen}>
            <DialogContent className="max-w-[min(24rem,92vw)] p-5">
              <DialogTitle className="pr-10 !text-lg">Lọc bảng công</DialogTitle>
              <DialogDescription className="sr-only">
                Chọn nhân viên để lọc bảng công trong kỳ đang xem.
              </DialogDescription>
              <div className="mt-4 space-y-3">
                <label className="block space-y-1 text-xs font-medium text-ink-muted">
                  <span>Nhân viên</span>
                  <Select
                    className="min-h-11 w-full"
                    aria-label="Lọc nhân viên"
                    value={employeeId}
                    onChange={(event) => setEmployeeId(event.target.value)}
                    disabled={!selectedPeriodId}
                  >
                    <option value="">Tất cả nhân viên</option>
                    {employeesQuery.data?.items.map((employee) => (
                      <option key={employee.id} value={employee.id}>
                        {employee.fullName} · {employee.employeeNo}
                      </option>
                    ))}
                  </Select>
                </label>
                <div className="flex items-center justify-end gap-2 pt-2">
                  {employeeId ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="min-h-11"
                      onClick={() => setEmployeeId('')}
                    >
                      Đặt lại
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    className="min-h-11"
                    onClick={() => setMobileFilterOpen(false)}
                  >
                    Áp dụng
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <TimesheetEntryDetailDialog
            entry={selectedEntry}
            open={Boolean(selectedEntry)}
            onOpenChange={(open) => {
              if (!open) setSelectedEntry(null);
            }}
            canReadAttendance={canReadAttendance}
            canOpenApprovals={canOpenApprovals}
            canUpdateAttendance={canAdjustShiftOrReview}
            canEditDirectTime={canUpdateAttendance}
            editingAttendancePending={openingAttendanceEditor}
            onEditAttendance={(target) => {
              void handleEditAttendanceFromEntry(target);
            }}
          />

          <AttendanceDayDialog
            record={editingAttendanceRecord}
            onOpenChange={(open) => {
              if (!open) setEditingAttendanceRecord(null);
            }}
            manageMode={canAdjustShiftOrReview}
            canManageAttendance={canUpdateAttendance}
            onUpdated={() => {
              void queryClient.invalidateQueries({
                queryKey: ['timesheets', 'entry-detail'],
              });
            }}
          />

          <Dialog open={createOpen} onOpenChange={setCreateOpen}>
            <DialogContent className="max-w-xl overflow-visible p-6">
              <DialogTitle>Tạo kỳ bảng công</DialogTitle>
              <DialogDescription className="sr-only">
                Chọn tháng dương lịch để tạo kỳ bảng công mới.
              </DialogDescription>
              <form
                className="mt-4 space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!createRange) return;
                  createPeriod.mutate(
                    {
                      startDate: createRange.startDate,
                      endDate: createRange.endDate,
                    },
                    {
                      onSuccess: (created) => {
                        setSelectedPeriodId(created.id);
                        setCreateOpen(false);
                      },
                    },
                  );
                }}
              >
                <div className="space-y-2">
                  <span className="block text-sm font-medium text-ink">Chọn tháng dương lịch</span>
                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                    <MonthSelectPicker
                      aria-label="Chọn tháng kỳ bảng công"
                      value={createMonth}
                      onChange={setCreateMonth}
                      placeholder="Chọn tháng"
                      className="w-full sm:w-auto"
                      triggerClassName="h-11 min-w-[228px]"
                    />
                    {createRange ? (
                      <div className="flex min-h-11 flex-1 items-center justify-between gap-2 rounded-xl border border-border bg-canvas/70 px-3 py-2 text-sm">
                        <span className="whitespace-nowrap font-medium tabular-nums text-ink">
                          {formatVnDate(createRange.startDate)} –{' '}
                          {formatVnDate(createRange.endDate)}
                        </span>
                        <span className="whitespace-nowrap text-xs text-ink-muted">
                          {createRange.dayCount} ngày
                        </span>
                      </div>
                    ) : null}
                  </div>
                  <p className="text-xs text-ink-muted">
                    Kỳ công được tính trọn tháng dương lịch từ ngày 01 đến ngày cuối tháng.
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
                    Hủy
                  </Button>
                  <Button type="submit" disabled={createPeriod.isPending || !createRange}>
                    {createPeriod.isPending ? 'Đang tạo…' : 'Tạo'}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={reopenOpen} onOpenChange={setReopenOpen}>
            <DialogContent className="max-w-md p-6">
              <DialogTitle>Mở lại kỳ bảng công</DialogTitle>
              <DialogDescription className="sr-only">
                Nhập lý do để mở lại kỳ bảng công đã chốt.
              </DialogDescription>
              <div className="mt-4 space-y-4">
                <label className="block text-sm font-medium">
                  Lý do mở lại
                  <Textarea
                    className="mt-1 min-h-24"
                    minLength={5}
                    maxLength={1000}
                    placeholder="Nhập lý do mở lại kỳ công"
                    value={reopenReason}
                    onChange={(event) => setReopenReason(event.target.value)}
                  />
                </label>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setReopenOpen(false)}>
                    Hủy
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      reopenPeriod.isPending || !activePeriod || reopenReason.trim().length < 5
                    }
                    onClick={() => {
                      if (!activePeriod) return;
                      reopenPeriod.mutate(
                        {
                          periodId: activePeriod.id,
                          reason: reopenReason.trim(),
                        },
                        { onSuccess: () => setReopenOpen(false) },
                      );
                    }}
                  >
                    {reopenPeriod.isPending ? 'Đang mở lại…' : 'Xác nhận'}
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
            <DialogContent className="max-w-md p-6">
              <DialogTitle>Xóa kỳ bảng công</DialogTitle>
              <DialogDescription className="sr-only">
                Xác nhận xóa kỳ bảng công đang ở trạng thái bản nháp.
              </DialogDescription>
              <p className="mt-2 text-sm text-ink-muted">
                {activePeriodInfo
                  ? activePeriodInfo.isLegacy
                    ? `${activePeriodInfo.dateRange} (kỳ cũ)`
                    : `${activePeriodInfo.title} (${activePeriodInfo.dateRange})`
                  : ''}
              </p>
              <div className="mt-6 flex justify-end gap-2">
                <Button type="button" variant="secondary" onClick={() => setDeleteOpen(false)}>
                  Hủy
                </Button>
                <Button
                  type="button"
                  variant="danger"
                  disabled={deletePeriod.isPending || !activePeriod}
                  onClick={() => {
                    if (!activePeriod) return;
                    deletePeriod.mutate(activePeriod.id, {
                      onSuccess: () => setDeleteOpen(false),
                    });
                  }}
                >
                  {deletePeriod.isPending ? 'Đang xóa…' : 'Xóa'}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

export default function TimesheetsPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-48 items-center justify-center text-sm text-ink-muted">
          Đang tải bảng công…
        </div>
      }
    >
      <TimesheetsPageContent />
    </Suspense>
  );
}
