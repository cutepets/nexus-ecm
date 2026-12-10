'use client';

import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  ChevronLeft,
  ChevronRight,
  Filter,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import {
  PAYROLL_ADJUSTMENT_PERMISSIONS,
  REWARD_PENALTY_DISPLAY_STATUSES,
  REWARD_PENALTY_DISPLAY_STATUS_LABELS,
  REWARD_PENALTY_HANDLINGS,
  REWARD_PENALTY_TYPES,
  REWARD_PENALTY_TYPE_LABELS,
  type RewardPenaltyDisplayStatus,
  type RewardPenaltyHandling,
  type RewardPenaltyType,
} from '@nexus/shared';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/stores/auth-store';
import { useEmployeeBranches, useEmployees } from '@/features/employees/api';
import { isForbiddenError, useRewardPenaltySlips } from '@/features/reward-penalty/api';
import {
  REWARD_PENALTY_DISPLAY_STATUS_TONES,
  REWARD_PENALTY_HANDLING_FILTER_LABELS,
  REWARD_PENALTY_TYPE_TONES,
  formatOccurredDate,
  formatRewardPenaltyVnd,
  getEffectiveSlipHandling,
  getEffectiveSlipType,
  getPayrollAdjustmentScope,
  getRewardPenaltyHandlingLabel,
  getVisibleSlipAmount,
  isRewardPenaltyBonusType,
} from '@/features/reward-penalty/helpers';
import { MonthSelectPicker } from '@/features/reward-penalty/month-select-picker';
import { RewardPenaltyDetailDialog } from '@/features/reward-penalty/reward-penalty-detail-dialog';
import { RewardPenaltyListTable } from '@/features/reward-penalty/reward-penalty-list-table';
import { RewardPenaltySlipDialog } from '@/features/reward-penalty/reward-penalty-slip-dialog';

const DEFAULT_PAGE_SIZE = 20;

type ActiveSlipModal =
  | { kind: 'create' }
  | { kind: 'edit'; id: string }
  | { kind: 'detail'; id: string }
  | null;

function parseModalFromSearchParams(params: { get(name: string): string | null }): ActiveSlipModal {
  const editId = params.get('editId')?.trim();
  if (editId) return { kind: 'edit', id: editId };
  if (params.get('create') === '1') return { kind: 'create' };
  const slipId = params.get('slipId')?.trim();
  if (slipId) return { kind: 'detail', id: slipId };
  return null;
}

function serializeModalKey(modal: ActiveSlipModal): string {
  if (!modal) return '';
  if (modal.kind === 'create') return 'create';
  return `${modal.kind}:${modal.id}`;
}

function RewardPenaltyListPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const canRead = hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const readScope = getPayrollAdjustmentScope(user, PAYROLL_ADJUSTMENT_PERMISSIONS.READ);
  const isSelfScope = readScope === 'SELF';
  const canCreate = hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE) && !isSelfScope;

  const [payrollMonth, setPayrollMonth] = useState('');
  const [branchId, setBranchId] = useState('');
  const [employeeId, setEmployeeId] = useState('');
  const [type, setType] = useState<RewardPenaltyType | ''>('');
  const [handling, setHandling] = useState<RewardPenaltyHandling | ''>('');
  const [displayStatus, setDisplayStatus] = useState<RewardPenaltyDisplayStatus | ''>('');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const isComposingRef = useRef(false);

  const urlModal = useMemo(() => parseModalFromSearchParams(searchParams), [searchParams]);
  const urlModalKey = serializeModalKey(urlModal);
  const [activeModal, setActiveModal] = useState<ActiveSlipModal>(() => urlModal);

  useEffect(() => {
    setActiveModal(urlModal);
    // Sync only when modal query params change in URL.
  }, [urlModalKey]);

  const setModalAndSyncUrl = useCallback(
    (next: ActiveSlipModal) => {
      setActiveModal(next);
      const params = new URLSearchParams(searchParams.toString());
      params.delete('create');
      params.delete('editId');
      params.delete('slipId');
      if (next?.kind === 'create') {
        params.set('create', '1');
      } else if (next?.kind === 'edit') {
        params.set('editId', next.id);
      } else if (next?.kind === 'detail') {
        params.set('slipId', next.id);
      }
      const queryString = params.toString();
      router.replace(
        queryString ? `/dashboard/thuong-phat?${queryString}` : '/dashboard/thuong-phat',
        { scroll: false },
      );
    },
    [router, searchParams],
  );

  useEffect(() => {
    if (isComposingRef.current) return;
    const timer = window.setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (isSelfScope && employeeId) {
      setEmployeeId('');
    }
  }, [employeeId, isSelfScope]);

  const slipsQuery = useRewardPenaltySlips(
    {
      payrollMonth: payrollMonth || undefined,
      branchId: branchId || undefined,
      employeeId: isSelfScope ? undefined : employeeId || undefined,
      type: type || undefined,
      handling: handling || undefined,
      displayStatus: displayStatus || undefined,
      search: debouncedSearch || undefined,
      page,
      pageSize,
    },
    canRead,
  );

  const branchesQuery = useEmployeeBranches();
  const employeesQuery = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
    canRead && !isSelfScope,
  );

  const slips = useMemo(() => slipsQuery.data?.items ?? [], [slipsQuery.data?.items]);

  const branchOptions = useMemo(
    () => (branchesQuery.data ?? []).map((branch) => ({ id: branch.id, name: branch.name })),
    [branchesQuery.data],
  );

  const employeeOptions = useMemo(() => {
    if (isSelfScope) return [];
    return (employeesQuery.data?.items ?? []).map((emp) => ({
      id: emp.id,
      label: `${emp.fullName} (${emp.employeeNo})`,
    }));
  }, [employeesQuery.data?.items, isSelfScope]);

  const activeSheetFilterCount =
    (payrollMonth ? 1 : 0) +
    (branchId ? 1 : 0) +
    (!isSelfScope && employeeId ? 1 : 0) +
    (type ? 1 : 0) +
    (handling ? 1 : 0) +
    (displayStatus ? 1 : 0);

  const hasActiveFilters = Boolean(activeSheetFilterCount > 0 || searchInput.trim());

  const resetFilters = () => {
    setPayrollMonth('');
    setBranchId('');
    setEmployeeId('');
    setType('');
    setHandling('');
    setDisplayStatus('');
    setSearchInput('');
    setDebouncedSearch('');
    setPage(1);
  };

  if (!canRead) {
    return (
      <div className="space-y-4">
        <PageHeader title="Thưởng phạt" />
        <div className="flex items-center gap-3 rounded-card border border-amber-200 bg-amber-50/70 p-4 text-sm text-amber-900">
          <ShieldAlert className="size-5 shrink-0" />
          <span>Bạn chưa được cấp quyền xem phiếu thưởng phạt.</span>
        </div>
      </div>
    );
  }

  const total = slipsQuery.data?.total ?? 0;
  const currentPage = slipsQuery.data?.page ?? page;
  const totalPages = Math.max(1, slipsQuery.data?.totalPages ?? 1);

  return (
    <div className="space-y-4">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <h1 className="truncate text-2xl font-bold tracking-tight text-ink">
          {isSelfScope ? 'Thưởng phạt của tôi' : 'Thưởng phạt'}
        </h1>
        {canCreate ? (
          <Button
            type="button"
            className="shrink-0 whitespace-nowrap"
            onClick={() => setModalAndSyncUrl({ kind: 'create' })}
          >
            <Plus className="size-4 shrink-0" /> Lập phiếu
          </Button>
        ) : null}
      </div>

      {slipsQuery.isError ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-red-200 bg-red-50/70 p-4 text-sm text-red-800">
          <span>
            {isForbiddenError(slipsQuery.error)
              ? 'Bạn không có quyền truy cập danh sách phiếu thưởng phạt.'
              : 'Không tải được danh sách phiếu thưởng phạt.'}
          </span>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void slipsQuery.refetch()}
          >
            Thử lại
          </Button>
        </div>
      ) : (
        <>
          {/* Mobile toolbar & card list (< md) */}
          <div className="space-y-3 md:hidden">
            <div className="flex min-w-0 items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
                <Input
                  value={searchInput}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={(event) => {
                    isComposingRef.current = false;
                    const value = event.currentTarget.value;
                    setSearchInput(value);
                    setDebouncedSearch(value.trim());
                    setPage(1);
                  }}
                  onChange={(event) => setSearchInput(event.target.value)}
                  placeholder="Mã phiếu, đơn, lý do…"
                  aria-label="Tìm phiếu thưởng phạt"
                  className="pl-9"
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="min-h-10 shrink-0 whitespace-nowrap bg-card"
                onClick={() => setFilterSheetOpen(true)}
              >
                <Filter className="size-4 shrink-0" />
                <span>Lọc</span>
                {activeSheetFilterCount > 0 ? (
                  <span className="inline-flex size-5 items-center justify-center rounded-full bg-ink text-[11px] font-semibold tabular-nums text-white">
                    {activeSheetFilterCount}
                  </span>
                ) : null}
              </Button>
            </div>

            {slipsQuery.isLoading ? (
              <div className="space-y-2.5">
                {Array.from({ length: 4 }).map((_, index) => (
                  <Skeleton key={index} className="h-28 w-full rounded-card" />
                ))}
              </div>
            ) : slips.length > 0 ? (
              <div className="space-y-2.5">
                {slips.map((item) => {
                  const slipType = getEffectiveSlipType(item);
                  const slipHandling = getEffectiveSlipHandling(item);
                  const amount = getVisibleSlipAmount(item);
                  const isBonus = isRewardPenaltyBonusType(slipType);
                  const isWaived = slipHandling === 'WAIVED';
                  const employeeSummary =
                    isSelfScope || item.scopeView === 'SELF'
                      ? item.scopeView === 'SELF'
                        ? item.myLine.employee.fullName
                        : '—'
                      : item.linesPreview[0]
                        ? item.linesPreview[0].fullName
                        : '—';
                  const extraEmployees =
                    !isSelfScope && item.scopeView !== 'SELF' ? Math.max(0, item.lineCount - 1) : 0;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setModalAndSyncUrl({ kind: 'detail', id: item.id })}
                      className="block w-full cursor-pointer rounded-card border border-border bg-card p-3.5 text-left shadow-card transition-colors active:bg-canvas"
                    >
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate font-mono text-xs font-semibold tabular-nums text-ink">
                              {item.code}
                            </span>
                            <span className="whitespace-nowrap text-xs tabular-nums text-ink-muted">
                              · {formatOccurredDate(item.occurredAt)}
                            </span>
                            {item.attachmentCount > 0 ? (
                              <span className="inline-flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums text-ink-subtle">
                                <Paperclip className="size-3" />
                                {item.attachmentCount}
                              </span>
                            ) : null}
                          </div>
                          <div className="mt-1 flex min-w-0 items-center gap-1.5">
                            <p className="truncate text-sm font-semibold text-ink">
                              {employeeSummary}
                            </p>
                            {extraEmployees > 0 ? (
                              <Badge tone="neutral" className="shrink-0 whitespace-nowrap py-0">
                                +{extraEmployees} NV
                              </Badge>
                            ) : null}
                          </div>
                        </div>
                        <Badge
                          tone={REWARD_PENALTY_DISPLAY_STATUS_TONES[item.displayStatus]}
                          className="shrink-0 whitespace-nowrap"
                        >
                          {REWARD_PENALTY_DISPLAY_STATUS_LABELS[item.displayStatus]}
                        </Badge>
                      </div>

                      <div className="mt-2 flex min-w-0 items-end justify-between gap-2">
                        <p className="min-w-0 flex-1 line-clamp-2 text-xs text-ink-muted">
                          {item.reason}
                        </p>
                        <span
                          className={cn(
                            'shrink-0 whitespace-nowrap text-sm font-bold tabular-nums',
                            isWaived
                              ? 'text-ink-muted line-through'
                              : isBonus
                                ? 'text-emerald-700'
                                : 'text-rose-700',
                          )}
                        >
                          {formatRewardPenaltyVnd(amount, { signedType: slipType })}
                        </span>
                      </div>

                      <div className="mt-2.5 flex min-w-0 flex-wrap items-center justify-between gap-1.5 border-t border-border/60 pt-2 text-[11px] text-ink-muted">
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          <Badge tone={REWARD_PENALTY_TYPE_TONES[slipType]} className="py-0">
                            {REWARD_PENALTY_TYPE_LABELS[slipType]}
                          </Badge>
                          <span className="truncate">
                            {getRewardPenaltyHandlingLabel(slipHandling, slipType)}
                          </span>
                        </div>
                        <span className="truncate text-ink-subtle">{item.branch.name}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                title="Chưa có phiếu thưởng phạt"
                className="border border-border bg-card"
              />
            )}

            {total > 0 ? (
              <div className="flex items-center justify-between gap-2 rounded-card border border-border bg-card px-3.5 py-2.5 text-xs text-ink-muted shadow-card">
                <span className="whitespace-nowrap tabular-nums">
                  {total} phiếu · Trang {currentPage}/{totalPages}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="size-8"
                    aria-label="Trang trước"
                    disabled={currentPage <= 1 || slipsQuery.isLoading}
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                  >
                    <ChevronLeft className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    className="size-8"
                    aria-label="Trang sau"
                    disabled={currentPage >= totalPages || slipsQuery.isLoading}
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                  >
                    <ChevronRight className="size-4" />
                  </Button>
                </div>
              </div>
            ) : null}
          </div>

          {/* Desktop table (>= md) */}
          <div className="hidden md:block">
            <RewardPenaltyListTable
              items={slips}
              total={total}
              page={currentPage}
              pageSize={slipsQuery.data?.pageSize ?? pageSize}
              totalPages={totalPages}
              loading={slipsQuery.isLoading}
              isSelfScope={isSelfScope}
              onRowClick={(item) => setModalAndSyncUrl({ kind: 'detail', id: item.id })}
              onPageChange={setPage}
              onPageSizeChange={(nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              }}
              toolbarContent={
                <>
                  <div className="relative min-w-48 flex-1 sm:max-w-56">
                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
                    <Input
                      value={searchInput}
                      onCompositionStart={() => {
                        isComposingRef.current = true;
                      }}
                      onCompositionEnd={(event) => {
                        isComposingRef.current = false;
                        const value = event.currentTarget.value;
                        setSearchInput(value);
                        setDebouncedSearch(value.trim());
                        setPage(1);
                      }}
                      onChange={(event) => setSearchInput(event.target.value)}
                      placeholder="Mã phiếu, mã đơn, lý do…"
                      aria-label="Tìm kiếm phiếu thưởng phạt"
                      className="pl-9"
                    />
                  </div>

                  <MonthSelectPicker
                    value={payrollMonth}
                    onChange={(nextValue) => {
                      setPayrollMonth(nextValue);
                      setPage(1);
                    }}
                    allowClear
                    placeholder="Tất cả tháng"
                    aria-label="Tháng lương"
                  />

                  <Select
                    value={branchId}
                    onChange={(event) => {
                      setBranchId(event.target.value);
                      setPage(1);
                    }}
                    aria-label="Chi nhánh"
                    className="w-44"
                  >
                    <option value="">Tất cả chi nhánh</option>
                    {branchOptions.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </Select>

                  {!isSelfScope ? (
                    <Select
                      value={employeeId}
                      onChange={(event) => {
                        setEmployeeId(event.target.value);
                        setPage(1);
                      }}
                      aria-label="Nhân viên"
                      className="w-48"
                    >
                      <option value="">Tất cả nhân viên</option>
                      {employeeOptions.map((emp) => (
                        <option key={emp.id} value={emp.id}>
                          {emp.label}
                        </option>
                      ))}
                    </Select>
                  ) : null}

                  <Select
                    value={type}
                    onChange={(event) => {
                      setType(event.target.value as RewardPenaltyType | '');
                      setPage(1);
                    }}
                    aria-label="Loại thưởng phạt"
                    className="w-44"
                  >
                    <option value="">Tất cả loại</option>
                    {REWARD_PENALTY_TYPES.map((itemType) => (
                      <option key={itemType} value={itemType}>
                        {REWARD_PENALTY_TYPE_LABELS[itemType]}
                      </option>
                    ))}
                  </Select>

                  <Select
                    value={handling}
                    onChange={(event) => {
                      setHandling(event.target.value as RewardPenaltyHandling | '');
                      setPage(1);
                    }}
                    aria-label="Cách xử lý"
                    className="w-44"
                  >
                    <option value="">Tất cả cách xử lý</option>
                    {REWARD_PENALTY_HANDLINGS.map((itemHandling) => (
                      <option key={itemHandling} value={itemHandling}>
                        {REWARD_PENALTY_HANDLING_FILTER_LABELS[itemHandling]}
                      </option>
                    ))}
                  </Select>

                  <Select
                    value={displayStatus}
                    onChange={(event) => {
                      setDisplayStatus(event.target.value as RewardPenaltyDisplayStatus | '');
                      setPage(1);
                    }}
                    aria-label="Trạng thái"
                    className="w-40"
                  >
                    <option value="">Tất cả trạng thái</option>
                    {REWARD_PENALTY_DISPLAY_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {REWARD_PENALTY_DISPLAY_STATUS_LABELS[status]}
                      </option>
                    ))}
                  </Select>

                  {hasActiveFilters ? (
                    <Button type="button" variant="ghost" size="sm" onClick={resetFilters}>
                      <RotateCcw className="size-3.5" /> Xóa lọc
                    </Button>
                  ) : null}
                </>
              }
            />
          </div>
        </>
      )}

      {/* Mobile Filter Sheet (Opaque) */}
      <Dialog open={filterSheetOpen} onOpenChange={setFilterSheetOpen}>
        <DialogContent className="bottom-0 left-0 top-auto max-h-[85dvh] w-full max-w-none translate-x-0 translate-y-0 rounded-b-none rounded-t-2xl border-x-0 border-b-0 bg-card p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-2xl sm:left-1/2 sm:top-1/2 sm:w-[calc(100vw-2rem)] sm:max-w-md sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-card sm:border sm:p-5">
          <DialogTitle className="!text-lg">Bộ lọc</DialogTitle>
          <DialogDescription className="sr-only">Lọc phiếu thưởng phạt</DialogDescription>
          <div className="mt-4 space-y-3">
            <MonthSelectPicker
              value={payrollMonth}
              onChange={(nextValue) => {
                setPayrollMonth(nextValue);
                setPage(1);
              }}
              allowClear
              placeholder="Tất cả tháng"
              aria-label="Tháng lương"
              className="w-full"
            />
            <Select
              value={branchId}
              onChange={(event) => {
                setBranchId(event.target.value);
                setPage(1);
              }}
              aria-label="Chi nhánh"
              className="w-full"
            >
              <option value="">Tất cả chi nhánh</option>
              {branchOptions.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
            {!isSelfScope ? (
              <Select
                value={employeeId}
                onChange={(event) => {
                  setEmployeeId(event.target.value);
                  setPage(1);
                }}
                aria-label="Nhân viên"
                className="w-full"
              >
                <option value="">Tất cả nhân viên</option>
                {employeeOptions.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.label}
                  </option>
                ))}
              </Select>
            ) : null}
            <Select
              value={type}
              onChange={(event) => {
                setType(event.target.value as RewardPenaltyType | '');
                setPage(1);
              }}
              aria-label="Loại thưởng phạt"
              className="w-full"
            >
              <option value="">Tất cả loại</option>
              {REWARD_PENALTY_TYPES.map((itemType) => (
                <option key={itemType} value={itemType}>
                  {REWARD_PENALTY_TYPE_LABELS[itemType]}
                </option>
              ))}
            </Select>
            <Select
              value={handling}
              onChange={(event) => {
                setHandling(event.target.value as RewardPenaltyHandling | '');
                setPage(1);
              }}
              aria-label="Cách xử lý"
              className="w-full"
            >
              <option value="">Tất cả cách xử lý</option>
              {REWARD_PENALTY_HANDLINGS.map((itemHandling) => (
                <option key={itemHandling} value={itemHandling}>
                  {REWARD_PENALTY_HANDLING_FILTER_LABELS[itemHandling]}
                </option>
              ))}
            </Select>
            <Select
              value={displayStatus}
              onChange={(event) => {
                setDisplayStatus(event.target.value as RewardPenaltyDisplayStatus | '');
                setPage(1);
              }}
              aria-label="Trạng thái"
              className="w-full"
            >
              <option value="">Tất cả trạng thái</option>
              {REWARD_PENALTY_DISPLAY_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {REWARD_PENALTY_DISPLAY_STATUS_LABELS[status]}
                </option>
              ))}
            </Select>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              {hasActiveFilters ? (
                <Button type="button" variant="secondary" size="sm" onClick={resetFilters}>
                  <RotateCcw className="size-3.5" /> Xóa lọc
                </Button>
              ) : null}
              <Button type="button" size="sm" onClick={() => setFilterSheetOpen(false)}>
                Áp dụng
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Cửa sổ Lập / Sửa phiếu nháp */}
      <RewardPenaltySlipDialog
        open={activeModal?.kind === 'create' || activeModal?.kind === 'edit'}
        mode={activeModal?.kind === 'edit' ? 'edit' : 'create'}
        editSlipId={activeModal?.kind === 'edit' ? activeModal.id : null}
        onOpenChange={(open) => {
          if (!open) setModalAndSyncUrl(null);
        }}
        onSuccess={(savedSlip, action) => {
          if (action === 'submit') {
            setModalAndSyncUrl({ kind: 'detail', id: savedSlip.id });
          } else {
            setModalAndSyncUrl(null);
          }
        }}
      />

      {/* Cửa sổ Chi tiết phiếu */}
      <RewardPenaltyDetailDialog
        open={activeModal?.kind === 'detail'}
        slipId={activeModal?.kind === 'detail' ? activeModal.id : null}
        onOpenChange={(open) => {
          if (!open) setModalAndSyncUrl(null);
        }}
        onEditSlip={(slipId) => setModalAndSyncUrl({ kind: 'edit', id: slipId })}
      />
    </div>
  );
}

export default function RewardPenaltyListPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-4">
          <PageHeader title="Thưởng phạt" />
          <div className="space-y-3 rounded-card border border-border bg-card p-6 shadow-card">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-48 w-full" />
          </div>
        </div>
      }
    >
      <RewardPenaltyListPageContent />
    </Suspense>
  );
}
