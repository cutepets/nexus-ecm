'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Plus, RotateCcw, Search, ShieldAlert } from 'lucide-react';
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
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { useAuthStore } from '@/stores/auth-store';
import { useEmployeeBranches, useEmployees } from '@/features/employees/api';
import { isForbiddenError, useRewardPenaltySlips } from '@/features/reward-penalty/api';
import {
  REWARD_PENALTY_HANDLING_FILTER_LABELS,
  getPayrollAdjustmentScope,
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

function parseModalFromSearchParams(params: {
  get(name: string): string | null;
}): ActiveSlipModal {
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
  const canCreate =
    hasPermission(PAYROLL_ADJUSTMENT_PERMISSIONS.CREATE) && !isSelfScope;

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

  const urlModal = useMemo(
    () => parseModalFromSearchParams(searchParams),
    [searchParams],
  );
  const urlModalKey = serializeModalKey(urlModal);
  const [activeModal, setActiveModal] = useState<ActiveSlipModal>(() => urlModal);

  useEffect(() => {
    setActiveModal(urlModal);
    // Sync only when modal query params change in URL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const hasActiveFilters = Boolean(
    payrollMonth ||
      branchId ||
      (!isSelfScope && employeeId) ||
      type ||
      handling ||
      displayStatus ||
      searchInput.trim(),
  );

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

  return (
    <div className="space-y-4">
      <PageHeader
        title={isSelfScope ? 'Thưởng phạt của tôi' : 'Thưởng phạt'}
        action={
          canCreate ? (
            <Button
              type="button"
              onClick={() => setModalAndSyncUrl({ kind: 'create' })}
            >
              <Plus className="size-4" /> Lập phiếu
            </Button>
          ) : null
        }
      />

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
        <RewardPenaltyListTable
          items={slips}
          total={slipsQuery.data?.total ?? 0}
          page={slipsQuery.data?.page ?? page}
          pageSize={slipsQuery.data?.pageSize ?? pageSize}
          totalPages={slipsQuery.data?.totalPages ?? 1}
          loading={slipsQuery.isLoading}
          isSelfScope={isSelfScope}
          onRowClick={(item) =>
            setModalAndSyncUrl({ kind: 'detail', id: item.id })
          }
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
                  setDisplayStatus(
                    event.target.value as RewardPenaltyDisplayStatus | '',
                  );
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
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                >
                  <RotateCcw className="size-3.5" /> Xóa lọc
                </Button>
              ) : null}
            </>
          }
        />
      )}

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
        onEditSlip={(slipId) =>
          setModalAndSyncUrl({ kind: 'edit', id: slipId })
        }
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
