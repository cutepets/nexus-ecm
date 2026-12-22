'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Filter, Lock, ShieldAlert, X } from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuthStore } from '@/stores/auth-store';
import { useEmployeeSearch } from '@/features/employees/use-employee-search';
import {
  useAttendanceDetail,
  useAttendanceHistory,
  type AttendanceHistoryFilters,
  type AttendanceRecord,
} from '@/features/attendance/api';
import { AttendanceExportDialog } from '@/features/attendance/attendance-export-dialog';
import {
  ATTENDANCE_STATUS_FILTER_OPTIONS,
  AttendanceStatusBadges,
} from '@/features/attendance/attendance-status-badges';
import {
  ApprovalStatus,
  AttendanceDayDialog,
  COMPANY_HISTORY_COLUMNS,
  dateOf,
  timeOf,
} from '@/features/attendance/attendance-day-dialog';
import type { TimesheetPeriod } from '@/features/timesheets/api';
import {
  describeTimesheetPeriod,
  findOverlappingLockedPeriods,
} from '@/features/timesheets/period-helpers';

export interface HistoryAttendanceViewProps {
  /** When embedded inside /dashboard/bang-cong, skip rendering a duplicate PageHeader. */
  embedded?: boolean;
  /** Route to return to when closing a deep-linked attendanceId dialog. */
  clearDeepLinkHref?: string;
  /** Timesheet periods (loaded only when user has timesheet:read) for LOCKED overlap badge. */
  timesheetPeriods?: readonly TimesheetPeriod[];
}

export function HistoryAttendanceView({
  embedded = false,
  clearDeepLinkHref = '/dashboard/bang-cong?view=daily',
  timesheetPeriods = [],
}: HistoryAttendanceViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedAttendanceId = searchParams.get('attendanceId') ?? '';
  const requestedReviewMode = searchParams.get('review') === '1';
  const canReviewAttendance = useAuthStore((state) => state.hasPermission('attendance:review'));
  const canManageAttendance = useAuthStore((state) => state.hasPermission('attendance:update'));
  const canManagePolicy = useAuthStore((state) => state.hasPermission('attendance-policy:update'));
  const canInspectOrAdjust = canManageAttendance || canReviewAttendance || canManagePolicy;
  const canReadEmployees = useAuthStore((state) => state.hasPermission('employee:read'));
  const { data: requestedRecord } = useAttendanceDetail(requestedAttendanceId);
  const [filters, setFilters] = useState({
    employeeIds: [] as string[],
    from: '',
    to: '',
    status: '',
    rootedOnly: false,
  });
  const activeFilterCount =
    (filters.employeeIds.length > 0 ? 1 : 0) +
    (filters.from ? 1 : 0) +
    (filters.to ? 1 : 0) +
    (filters.status ? 1 : 0) +
    (filters.rootedOnly ? 1 : 0);
  const hasActiveFilters = activeFilterCount > 0;
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeFilterOpen, setEmployeeFilterOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    if (!employeeFilterOpen) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-employee-filter-container]')) return;
      setEmployeeFilterOpen(false);
      setEmployeeSearch('');
    };
    document.addEventListener('pointerdown', onOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', onOutsidePointerDown);
  }, [employeeFilterOpen]);

  const query = useMemo(
    () => ({
      ...(filters.employeeIds.length ? { employeeId: filters.employeeIds.join(',') } : {}),
      ...(filters.from ? { from: filters.from } : {}),
      ...(filters.to ? { to: filters.to } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(filters.rootedOnly ? { rootedOnly: 'true' as const } : {}),
    }),
    [filters],
  );
  const { data: list, isLoading } = useAttendanceHistory(query);
  const employeeOptions = useEmployeeSearch(employeeSearch, canReadEmployees && employeeFilterOpen);

  const overlappingLockedPeriods = useMemo(
    () => findOverlappingLockedPeriods(timesheetPeriods, filters.from, filters.to),
    [timesheetPeriods, filters.from, filters.to],
  );

  const mobileGroupedRecords = useMemo(() => {
    const groups = new Map<string, AttendanceRecord[]>();
    for (const record of list ?? []) {
      const key = record.workDate.slice(0, 10);
      groups.set(key, [...(groups.get(key) ?? []), record]);
    }
    return Array.from(groups.entries());
  }, [list]);

  const resetFilters = () => {
    setFilters({
      employeeIds: [],
      from: '',
      to: '',
      status: '',
      rootedOnly: false,
    });
    setEmployeeSearch('');
    setEmployeeFilterOpen(false);
  };

  const [dialogRecord, setDialogRecord] = useState<AttendanceRecord | null>(null);
  const [dialogReviewMode, setDialogReviewMode] = useState(false);
  const activeDialogRecord = useMemo(
    () =>
      dialogRecord ? (list?.find((item) => item.id === dialogRecord.id) ?? dialogRecord) : null,
    [dialogRecord, list],
  );
  useEffect(() => {
    if (!requestedRecord) return;
    setDialogRecord(requestedRecord);
    setDialogReviewMode(requestedReviewMode && canReviewAttendance);
  }, [requestedRecord, requestedReviewMode, canReviewAttendance]);

  const closeDialog = (open: boolean) => {
    if (open) return;
    setDialogRecord(null);
    if (requestedAttendanceId) {
      router.replace(clearDeepLinkHref, { scroll: false });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      {!embedded ? <PageHeader title="Lịch sử chấm công" /> : null}
      <section className="flex min-h-[24rem] flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4 lg:min-h-0">
        {overlappingLockedPeriods.length > 0 ? (
          <div role="status" className="mb-3 flex flex-wrap items-center gap-2">
            <Badge tone="amber" className="inline-flex items-center gap-1.5 py-1">
              <Lock className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {overlappingLockedPeriods.length === 1
                  ? (() => {
                      const info = describeTimesheetPeriod(overlappingLockedPeriods[0]);
                      return `Thuộc kỳ công đã chốt: ${info.title}${info.isLegacy ? ' (kỳ cũ)' : ''}`;
                    })()
                  : `Thuộc ${overlappingLockedPeriods.length} kỳ công đã chốt: ${overlappingLockedPeriods
                      .map((period) => describeTimesheetPeriod(period).title)
                      .join(', ')}`}
              </span>
            </Badge>
          </div>
        ) : null}

        {/* Mobile high-density attendance list (< md) */}
        <div className="space-y-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium tabular-nums text-ink-muted">
              {(list ?? []).length} bản ghi
            </span>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 bg-card"
                onClick={() => setFiltersOpen(true)}
              >
                <Filter className="size-4" />
                <span>Lọc</span>
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-ink px-1.5 py-0.5 text-xs tabular-nums text-white">
                    {activeFilterCount}
                  </span>
                ) : null}
              </Button>
              <AttendanceExportDialog filters={query as AttendanceHistoryFilters} />
            </div>
          </div>

          {isLoading ? (
            <div className="space-y-2">
              <div className="h-20 animate-pulse rounded-xl bg-canvas" />
              <div className="h-20 animate-pulse rounded-xl bg-canvas" />
            </div>
          ) : mobileGroupedRecords.length ? (
            <div className="space-y-3">
              {mobileGroupedRecords.map(([dateKey, records]) => (
                <div key={dateKey} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 px-1 text-xs">
                    <span className="font-semibold tabular-nums text-ink">{dateOf(dateKey)}</span>
                    <span className="whitespace-nowrap tabular-nums text-ink-muted">
                      {new Set(records.map((r) => r.employee.id)).size} nhân viên
                    </span>
                  </div>
                  <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                    {records.map((record) => {
                      const interactive = !record.isScheduledPlaceholder;
                      const actualIn = record.actual?.checkInAt ?? record.checkInAt;
                      const actualOut = record.actual?.checkOutAt ?? record.checkOutAt;
                      const effective = record.effective;
                      const sources = record.appliedSources ?? [];
                      return (
                        <button
                          key={record.id}
                          type="button"
                          disabled={!interactive}
                          onClick={() => {
                            if (!interactive) return;
                            setDialogReviewMode(false);
                            setDialogRecord(record);
                          }}
                          className="flex w-full min-w-0 items-start justify-between gap-2.5 px-3.5 py-2.5 text-left transition-colors active:bg-canvas disabled:opacity-75"
                        >
                          <div className="min-w-0 flex-1 space-y-1">
                            <p className="truncate text-sm font-semibold text-ink">
                              {record.employee.fullName}
                            </p>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <AttendanceStatusBadges
                                status={effective?.status ?? record.status}
                                isWrongShift={effective?.isWrongShift ?? record.isWrongShift}
                                isForgotCheckout={
                                  effective?.isForgotCheckout ?? record.isForgotCheckout
                                }
                                isRootedDevice={record.isRootedDevice}
                                statusFlags={effective?.statusFlags ?? record.statusFlags}
                              />
                              <ApprovalStatus status={record.approvalDisplayStatus} />
                              {effective?.hasApprovedOverlay
                                ? sources.map((src) => (
                                    <Badge
                                      key={`${src.source}-${src.requestId}-${src.domain}`}
                                      tone="mint"
                                    >
                                      {src.label}
                                    </Badge>
                                  ))
                                : null}
                            </div>
                          </div>
                          <div className="shrink-0 text-right text-xs tabular-nums">
                            <div className="whitespace-nowrap font-medium text-ink">
                              Vào {timeOf(actualIn) || '—'}
                            </div>
                            <div className="mt-0.5 whitespace-nowrap text-ink-muted">
                              Ra {timeOf(actualOut) || '—'}
                            </div>
                            {effective?.hasApprovedOverlay ? (
                              <div className="mt-0.5 whitespace-nowrap font-medium text-emerald-700">
                                Hiệu lực {timeOf(effective.checkInAt) || '—'}–
                                {timeOf(effective.checkOutAt) || '—'}
                              </div>
                            ) : null}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="rounded-xl bg-canvas/60 px-4 py-6 text-center text-sm text-ink-muted">
              Chưa có bản ghi chấm công
            </div>
          )}
        </div>

        {/* Desktop DataTable (>= md) */}
        <div className="hidden md:flex md:min-h-0 md:flex-1 md:flex-col">
          <DataTable
            tableId="attendance-records"
            fillAvailableHeight
            toolbarContent={
              <>
                <div className="hidden w-auto min-w-0 grid-cols-1 gap-3 lg:flex lg:flex-wrap lg:items-end">
                  <div
                    data-employee-filter-container
                    className="relative min-w-0 space-y-1 lg:min-w-56 lg:flex-1"
                  >
                    <label htmlFor="attendance-employee-filter" className="sr-only">
                      Nhân viên
                    </label>
                    <Input
                      id="attendance-employee-filter"
                      aria-label="Nhân viên"
                      role="combobox"
                      aria-expanded={employeeFilterOpen}
                      aria-controls="attendance-employee-options"
                      autoComplete="off"
                      value={
                        employeeFilterOpen
                          ? employeeSearch
                          : filters.employeeIds.length
                            ? `${filters.employeeIds.length} nhân viên`
                            : ''
                      }
                      placeholder="Tất cả nhân viên"
                      onFocus={() => {
                        setEmployeeSearch('');
                        setEmployeeFilterOpen(true);
                      }}
                      onChange={(event) => {
                        setEmployeeSearch(event.target.value);
                        setEmployeeFilterOpen(true);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') setEmployeeFilterOpen(false);
                      }}
                    />
                    {employeeFilterOpen ? (
                      <div
                        id="attendance-employee-options"
                        role="listbox"
                        aria-multiselectable="true"
                        className="absolute left-0 right-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
                      >
                        <button
                          type="button"
                          role="option"
                          aria-selected={filters.employeeIds.length === 0}
                          className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                          onClick={() => {
                            setFilters({ ...filters, employeeIds: [] });
                            setEmployeeSearch('');
                            setEmployeeFilterOpen(false);
                          }}
                        >
                          Bỏ chọn tất cả
                        </button>
                        {employeeOptions.items.map((employee) => (
                          <button
                            key={employee.id}
                            type="button"
                            role="option"
                            aria-selected={filters.employeeIds.includes(employee.id)}
                            className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                            onClick={() => {
                              setFilters({
                                ...filters,
                                employeeIds: filters.employeeIds.includes(employee.id)
                                  ? filters.employeeIds.filter((id) => id !== employee.id)
                                  : [...filters.employeeIds, employee.id],
                              });
                              setEmployeeSearch('');
                            }}
                          >
                            <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
                              {filters.employeeIds.includes(employee.id) ? '✓' : ''}
                            </span>
                            {employee.fullName} · {employee.employeeNo}
                          </button>
                        ))}
                        {employeeOptions.isSearching ? (
                          <p className="px-3 py-2 text-xs text-ink-muted">Đang tìm nhân viên…</p>
                        ) : employeeOptions.items.length === 0 ? (
                          <p className="px-3 py-2 text-sm text-ink-muted">
                            Không tìm thấy nhân viên
                          </p>
                        ) : employeeOptions.remaining > 0 ? (
                          <p className="px-3 py-2 text-xs text-ink-muted">
                            Còn {employeeOptions.remaining} nhân viên khác
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                  <div className="space-y-1">
                    <Input
                      type="date"
                      aria-label="Từ ngày"
                      value={filters.from}
                      onChange={(event) => setFilters({ ...filters, from: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Input
                      type="date"
                      aria-label="Đến ngày"
                      value={filters.to}
                      onChange={(event) => setFilters({ ...filters, to: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1">
                    <Select
                      aria-label="Trạng thái"
                      value={filters.status}
                      onChange={(event) => setFilters({ ...filters, status: event.target.value })}
                    >
                      <option value="">Tất cả trạng thái</option>
                      {ATTENDANCE_STATUS_FILTER_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Button
                      type="button"
                      variant={filters.rootedOnly ? 'primary' : 'secondary'}
                      aria-pressed={filters.rootedOnly}
                      data-attendance-rooted-filter
                      className="h-11 gap-1.5"
                      onClick={() =>
                        setFilters((current) => ({ ...current, rootedOnly: !current.rootedOnly }))
                      }
                    >
                      <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                      <span>Thiết bị root</span>
                    </Button>
                  </div>
                  {hasActiveFilters && (
                    <Button
                      type="button"
                      variant="secondary"
                      size="icon"
                      className="h-11 w-11 justify-self-start"
                      aria-label={'B\u1ecf b\u1ed9 l\u1ecdc'}
                      title={'B\u1ecf b\u1ed9 l\u1ecdc'}
                      onClick={resetFilters}
                    >
                      <X />
                    </Button>
                  )}
                  <div className="shrink-0">
                    <AttendanceExportDialog filters={query as AttendanceHistoryFilters} />
                  </div>
                </div>
                <div className="ml-auto flex items-center gap-2 lg:hidden">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-11 bg-card"
                    onClick={() => setFiltersOpen(true)}
                  >
                    <Filter className="size-4" /> Lọc
                    {activeFilterCount > 0 ? (
                      <span className="rounded-full bg-ink px-1.5 py-0.5 text-xs tabular-nums text-white">
                        {activeFilterCount}
                      </span>
                    ) : null}
                  </Button>
                  <AttendanceExportDialog filters={query as AttendanceHistoryFilters} />
                </div>
              </>
            }
            columns={COMPANY_HISTORY_COLUMNS}
            data={list ?? []}
            loading={isLoading}
            searchable={false}
            rowGroup={{
              getKey: (record) => record.workDate.slice(0, 10),
              renderLabel: (date, records) => (
                <span className="inline-flex items-center gap-2">
                  <span>{dateOf(date)}</span>
                  <span className="font-normal text-ink-muted">
                    {new Set(records.map((record) => record.employee.id)).size} nhân viên
                  </span>
                </span>
              ),
            }}
            emptyTitle="Chưa có bản ghi chấm công"
            onRowClick={(record) => {
              if (record.isScheduledPlaceholder) return;
              setDialogReviewMode(false);
              setDialogRecord(record);
            }}
          />
        </div>
      </section>

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="max-w-[min(24rem,92vw)] p-5">
          <DialogTitle className="pr-10 !text-lg">Lọc bảng công</DialogTitle>
          <DialogDescription className="sr-only">
            Chọn nhân viên, khoảng ngày và trạng thái để lọc bản ghi chấm công.
          </DialogDescription>
          <div className="mt-4 space-y-3">
            {canReadEmployees ? (
              <div data-employee-filter-container className="relative space-y-1">
                <label
                  htmlFor="attendance-employee-filter-mobile"
                  className="block text-xs font-medium text-ink-muted"
                >
                  Nhân viên
                </label>
                <Input
                  id="attendance-employee-filter-mobile"
                  aria-label="Nhân viên"
                  role="combobox"
                  aria-expanded={employeeFilterOpen}
                  autoComplete="off"
                  className="min-h-11"
                  value={
                    employeeFilterOpen
                      ? employeeSearch
                      : filters.employeeIds.length
                        ? `${filters.employeeIds.length} nhân viên`
                        : ''
                  }
                  placeholder="Tất cả nhân viên"
                  onFocus={() => {
                    setEmployeeSearch('');
                    setEmployeeFilterOpen(true);
                  }}
                  onChange={(event) => {
                    setEmployeeSearch(event.target.value);
                    setEmployeeFilterOpen(true);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') setEmployeeFilterOpen(false);
                  }}
                />
                {employeeFilterOpen ? (
                  <div
                    role="listbox"
                    aria-multiselectable="true"
                    className="max-h-48 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={filters.employeeIds.length === 0}
                      className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                      onClick={() => {
                        setFilters({ ...filters, employeeIds: [] });
                        setEmployeeSearch('');
                        setEmployeeFilterOpen(false);
                      }}
                    >
                      Bỏ chọn tất cả
                    </button>
                    {employeeOptions.items.map((employee) => (
                      <button
                        key={employee.id}
                        type="button"
                        role="option"
                        aria-selected={filters.employeeIds.includes(employee.id)}
                        className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                        onClick={() => {
                          setFilters({
                            ...filters,
                            employeeIds: filters.employeeIds.includes(employee.id)
                              ? filters.employeeIds.filter((id) => id !== employee.id)
                              : [...filters.employeeIds, employee.id],
                          });
                          setEmployeeSearch('');
                        }}
                      >
                        <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
                          {filters.employeeIds.includes(employee.id) ? '✓' : ''}
                        </span>
                        {employee.fullName} · {employee.employeeNo}
                      </button>
                    ))}
                    {employeeOptions.isSearching ? (
                      <p className="px-3 py-2 text-xs text-ink-muted">Đang tìm nhân viên…</p>
                    ) : employeeOptions.items.length === 0 ? (
                      <p className="px-3 py-2 text-sm text-ink-muted">Không tìm thấy nhân viên</p>
                    ) : employeeOptions.remaining > 0 ? (
                      <p className="px-3 py-2 text-xs text-ink-muted">
                        Còn {employeeOptions.remaining} nhân viên khác
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs font-medium text-ink-muted">
                <span>Từ ngày</span>
                <Input
                  type="date"
                  aria-label="Từ ngày"
                  className="min-h-11"
                  value={filters.from}
                  onChange={(event) => setFilters({ ...filters, from: event.target.value })}
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-ink-muted">
                <span>Đến ngày</span>
                <Input
                  type="date"
                  aria-label="Đến ngày"
                  className="min-h-11"
                  value={filters.to}
                  onChange={(event) => setFilters({ ...filters, to: event.target.value })}
                />
              </label>
            </div>
            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Trạng thái</span>
              <Select
                aria-label="Trạng thái"
                className="min-h-11"
                value={filters.status}
                onChange={(event) => setFilters({ ...filters, status: event.target.value })}
              >
                <option value="">Tất cả trạng thái</option>
                {ATTENDANCE_STATUS_FILTER_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-xl border border-border bg-canvas/50 px-3 py-2 text-sm text-ink">
              <span className="inline-flex items-center gap-2 font-medium">
                <ShieldAlert className="size-4 text-amber-600" aria-hidden="true" />
                <span>Chỉ hiện thiết bị root</span>
              </span>
              <input
                type="checkbox"
                checked={filters.rootedOnly}
                onChange={(event) => setFilters({ ...filters, rootedOnly: event.target.checked })}
                className="size-4 accent-ink"
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              {hasActiveFilters ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={resetFilters}
                >
                  Đặt lại
                </Button>
              ) : null}
              <Button type="button" className="min-h-11" onClick={() => setFiltersOpen(false)}>
                Áp dụng
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <AttendanceDayDialog
        record={activeDialogRecord}
        onOpenChange={closeDialog}
        reviewMode={dialogReviewMode}
        manageMode={!dialogReviewMode && canInspectOrAdjust}
        canManageAttendance={canManageAttendance}
      />
    </div>
  );
}
