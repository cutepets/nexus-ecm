'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import type { ColumnDef } from '@tanstack/react-table';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Filter,
  Image as ImageIcon,
  Paperclip,
  Search,
  User,
  Users,
  X,
} from 'lucide-react';
import type { UpdateWorkApprovalRequestResponse } from '@nexus/shared';
import { DataTable } from '@/components/shared/data-table';
import { StatusBadge } from '@/components/shared/status-badge';
import { CopyCode } from '@/components/shared/copy-code';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { useAuthStore } from '@/stores/auth-store';
import { cn } from '@/lib/utils';
import { formatVnDate } from '@/lib/vn-time';
import { useEmployees } from '@/features/employees/api';
import {
  useAttendanceBranchOptions,
  useAttendanceCorrectionDetail,
  useWorkApprovalDetail,
} from '@/features/attendance/api';
import type {
  WorkApprovalAttendanceType,
  WorkApprovalDefaultType,
} from '@/features/approvals/work-approval-request-dialog';

const ApprovalRequestDialog = dynamic(
  () =>
    import('@/features/approvals/approval-request-dialog').then(
      (module) => module.ApprovalRequestDialog,
    ),
  { ssr: false },
);

const LeaveRequestDialog = dynamic(
  () =>
    import('@/features/approvals/approval-request-dialog').then(
      (module) => module.LeaveRequestDialog,
    ),
  { ssr: false },
);

const CorrectionRequestDialog = dynamic(
  () =>
    import('@/features/approvals/correction-request-dialog').then(
      (module) => module.CorrectionRequestDialog,
    ),
  { ssr: false },
);

const WorkApprovalRequestDialog = dynamic(
  () =>
    import('@/features/approvals/work-approval-request-dialog').then(
      (module) => module.WorkApprovalRequestDialog,
    ),
  { ssr: false },
);
import {
  UNIFIED_CATEGORY_OPTIONS,
  mapUnifiedWorkApprovalItem,
  useUnifiedApprovalsAdapter,
  type EmployeeBranchHint,
  type UnifiedApprovalCategory,
  type UnifiedApprovalItem,
  type UnifiedApprovalRaw,
  type UnifiedApprovalStatus,
  type UnifiedApprovalViewMode,
} from '@/features/approvals/unified-approvals-adapter';

export interface UnifiedApprovalsViewProps {
  createOpen: boolean;
  onCreateOpenChange: (open: boolean) => void;
}

type StatusFilterValue = '' | 'PENDING,NEEDS_MORE_INFO' | UnifiedApprovalStatus;

const ACTIONABLE_DEFAULT_STATUS: StatusFilterValue = 'PENDING,NEEDS_MORE_INFO';

const STATUS_CHIPS: Array<{
  key: 'ALL' | UnifiedApprovalStatus;
  value: '' | UnifiedApprovalStatus;
  label: string;
}> = [
  { key: 'ALL', value: '', label: 'Tất cả' },
  { key: 'PENDING', value: 'PENDING', label: 'Chờ duyệt' },
  { key: 'NEEDS_MORE_INFO', value: 'NEEDS_MORE_INFO', label: 'Cần bổ sung' },
  { key: 'APPROVED', value: 'APPROVED', label: 'Đã duyệt' },
  { key: 'REJECTED', value: 'REJECTED', label: 'Từ chối' },
  { key: 'WITHDRAWN', value: 'WITHDRAWN', label: 'Đã rút' },
];

const VALID_ATTENDANCE_CREATE_TYPES = new Set<WorkApprovalAttendanceType>([
  'MISSED_PUNCH',
  'WRONG_SCHEDULE',
  'LATE_ARRIVAL',
  'EARLY_LEAVE',
  'OVERTIME',
]);

function isIsoDate(value: string | null): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function resolveDeepLinkCreateType(
  rawType: string | null,
  canCreateAttendance: boolean,
  canCreateLeave: boolean,
): WorkApprovalDefaultType {
  const fallback: WorkApprovalDefaultType = canCreateAttendance ? 'MISSED_PUNCH' : 'LEAVE';
  if (!rawType) return fallback;
  const normalized = rawType.trim();
  if ((normalized === 'LEAVE' || normalized.startsWith('LEAVE:')) && canCreateLeave) {
    return normalized as WorkApprovalDefaultType;
  }
  if (!canCreateAttendance) return canCreateLeave ? 'LEAVE' : fallback;
  if (normalized === 'SCHEDULE_CHANGE') return 'WRONG_SCHEDULE';
  if (VALID_ATTENDANCE_CREATE_TYPES.has(normalized as WorkApprovalAttendanceType)) {
    return normalized as WorkApprovalAttendanceType;
  }
  return fallback;
}

function formatAppliedDateRange(item: UnifiedApprovalItem): {
  primary: string;
  secondary?: string;
} {
  if (item.startDate !== item.endDate) {
    const startShort = formatVnDate(item.startDate).slice(0, 5);
    const endFull = formatVnDate(item.endDate);
    return {
      primary: `${startShort} – ${endFull}`,
      secondary: `${item.totalDays} ngày`,
    };
  }
  return {
    primary: formatVnDate(item.workDate),
  };
}

export function UnifiedApprovalsView({
  createOpen,
  onCreateOpenChange,
}: UnifiedApprovalsViewProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const requestedCorrectionId = searchParams.get('correctionId') ?? '';
  const requestedAttendanceId = searchParams.get('attendanceId') ?? '';
  const requestedLeaveId = searchParams.get('leaveId') ?? '';
  const requestedCreate = searchParams.get('create') === '1';
  const requestedDateParam = searchParams.get('date');
  const requestedTypeParam = searchParams.get('type');
  const requestedDate = isIsoDate(requestedDateParam) ? requestedDateParam : undefined;
  const activeDeepLinkKey = requestedCorrectionId
    ? `correction:${requestedCorrectionId}`
    : requestedAttendanceId
      ? `attendance:${requestedAttendanceId}`
      : requestedLeaveId
        ? `leave:${requestedLeaveId}`
        : '';

  const user = useAuthStore((state) => state.user);
  const hasPermission = useAuthStore((state) => state.hasPermission);

  const canApproveLeave = hasPermission('leave:approve');
  const canReadLeave = hasPermission('leave:read');
  const canCreateLeave = hasPermission('leave:create');
  const canReviewAttendance = hasPermission('attendance:review');
  const canReadAttendance = hasPermission('attendance:read');
  const canCreateAttendance = hasPermission('attendance:create');
  const canUpdateAttendance = hasPermission('attendance:update');
  const canReadEmployees = hasPermission('employee:read');

  const hasLeaveAccess = canReadLeave || canApproveLeave;
  const hasAttendanceAccess = canReadAttendance || canReviewAttendance;
  const canQueryApprovals = hasLeaveAccess || hasAttendanceAccess;

  const isAdmin = Boolean(
    user?.isSuperAdmin || user?.roles.includes('admin') || user?.roles.includes('ADMIN'),
  );
  const canApproveAny = canApproveLeave || canReviewAttendance;
  const attendanceReadScope = user?.permissionScopes?.['attendance:read'];
  const leaveReadScope = user?.permissionScopes?.['leave:read'];

  const hasWideReadScope = Boolean(
    isAdmin ||
      canApproveAny ||
      canUpdateAttendance ||
      (attendanceReadScope && attendanceReadScope !== 'SELF') ||
      (leaveReadScope && leaveReadScope !== 'SELF'),
  );
  const canFilterEmployees = Boolean(canReadEmployees && hasWideReadScope);

  const defaultViewMode: UnifiedApprovalViewMode = !hasWideReadScope
    ? 'mine'
    : canApproveAny
      ? 'actionable'
      : 'all';
  const [manualViewMode, setManualViewMode] = useState<UnifiedApprovalViewMode | null>(null);
  const activeViewMode: UnifiedApprovalViewMode = !hasWideReadScope
    ? 'mine'
    : (manualViewMode ?? defaultViewMode);

  const [manualStatus, setManualStatus] = useState<StatusFilterValue | null>(null);
  const effectiveStatus: StatusFilterValue =
    manualStatus !== null
      ? manualStatus
      : activeViewMode === 'actionable'
        ? ACTIONABLE_DEFAULT_STATUS
        : '';

  const [filters, setFilters] = useState({
    category: '' as '' | UnifiedApprovalCategory,
    employeeIds: [] as string[],
    branchId: '',
    from: '',
    to: '',
    search: '',
  });
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeeFilterOpen, setEmployeeFilterOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [selectedRaw, setSelectedRaw] = useState<UnifiedApprovalRaw | null>(null);
  const [dismissedDeepLinkKey, setDismissedDeepLinkKey] = useState('');
  const [createDefaultDate, setCreateDefaultDate] = useState<string | undefined>(undefined);
  const [createDefaultType, setCreateDefaultType] = useState<WorkApprovalDefaultType>(
    canCreateAttendance ? 'MISSED_PUNCH' : 'LEAVE',
  );

  // Restrict category options to permitted domains so leave:*-only users never trigger 403
  const availableCategoryOptions = useMemo(() => {
    return UNIFIED_CATEGORY_OPTIONS.filter((option) => {
      if (!option.value) return true;
      if (option.value === 'LEAVE') return hasLeaveAccess;
      return hasAttendanceAccess;
    });
  }, [hasAttendanceAccess, hasLeaveAccess]);

  const effectiveCategory: '' | UnifiedApprovalCategory = useMemo(() => {
    if (!filters.category) return '';
    const stillAllowed = availableCategoryOptions.some(
      (option) => option.value === filters.category,
    );
    return stillAllowed ? filters.category : '';
  }, [availableCategoryOptions, filters.category]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(filters.search.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [filters.search]);

  useEffect(() => {
    if (!activeDeepLinkKey) {
      setDismissedDeepLinkKey('');
    }
  }, [activeDeepLinkKey]);

  useEffect(() => {
    if (!employeeFilterOpen) return;
    const onOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('[data-approvals-employee-filter]')) {
        return;
      }
      setEmployeeFilterOpen(false);
      setEmployeeSearch('');
    };
    document.addEventListener('pointerdown', onOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', onOutsidePointerDown);
  }, [employeeFilterOpen]);

  const { data: branches } = useAttendanceBranchOptions(canReadAttendance);
  const { data: employees } = useEmployees(
    {
      pageSize: 100,
      sortBy: 'fullName',
      sortOrder: 'asc',
    },
    canFilterEmployees,
  );

  const employeeBranchMap = useMemo(() => {
    const map = new Map<string, EmployeeBranchHint>();
    for (const emp of employees?.items ?? []) {
      if (emp.primaryBranch) {
        map.set(emp.id, {
          branchId: emp.primaryBranch.id,
          branchName: emp.primaryBranch.name,
        });
      }
    }
    return map;
  }, [employees?.items]);

  const {
    items,
    total,
    page: currentPage,
    pageSize: currentPageSize,
    totalPages,
    countsByStatus,
    isLoading,
  } = useUnifiedApprovalsAdapter({
    enabled: canQueryApprovals,
    view: activeViewMode,
    status: effectiveStatus || undefined,
    category: effectiveCategory || undefined,
    employeeIds: canFilterEmployees && activeViewMode !== 'mine' ? filters.employeeIds : undefined,
    branchId: filters.branchId || undefined,
    from: filters.from || undefined,
    to: filters.to || undefined,
    search: debouncedSearch || undefined,
    page,
    pageSize,
    employeeBranchMap,
  });

  // Reset to page 1 when filters or view change
  useEffect(() => {
    setPage(1);
  }, [
    activeViewMode,
    debouncedSearch,
    effectiveCategory,
    effectiveStatus,
    filters.branchId,
    filters.employeeIds,
    filters.from,
    filters.to,
  ]);

  // Clamp page if totalPages shrinks after mutations (e.g. approving last row on page 2)
  useEffect(() => {
    if (totalPages > 0 && page > totalPages) {
      setPage(totalPages);
    }
  }, [page, totalPages]);

  // BE-2 direct deep-link detail fetches when the requested record is not on the current page
  const matchedCorrectionInList = useMemo(
    () =>
      requestedCorrectionId
        ? items.find((item) => item.source === 'CORRECTION' && item.id === requestedCorrectionId)
        : undefined,
    [items, requestedCorrectionId],
  );
  const matchedAttendanceInList = useMemo(
    () =>
      requestedAttendanceId
        ? items.find(
            (item) =>
              item.source === 'ATTENDANCE' &&
              (item.id === requestedAttendanceId || item.attendanceId === requestedAttendanceId),
          )
        : undefined,
    [items, requestedAttendanceId],
  );
  const matchedLeaveInList = useMemo(
    () =>
      requestedLeaveId
        ? items.find((item) => item.source === 'LEAVE' && item.id === requestedLeaveId)
        : undefined,
    [items, requestedLeaveId],
  );

  const fallbackCorrectionQuery = useAttendanceCorrectionDetail(
    requestedCorrectionId,
    Boolean(requestedCorrectionId && !matchedCorrectionInList && hasAttendanceAccess),
  );
  const fallbackAttendanceQuery = useWorkApprovalDetail(
    'attendance',
    requestedAttendanceId,
    Boolean(requestedAttendanceId && !matchedAttendanceInList && hasAttendanceAccess),
  );
  const fallbackLeaveQuery = useWorkApprovalDetail(
    'leave',
    requestedLeaveId,
    Boolean(requestedLeaveId && !matchedLeaveInList && hasLeaveAccess),
  );

  const fallbackAttendanceMapped = useMemo(
    () =>
      fallbackAttendanceQuery.data
        ? mapUnifiedWorkApprovalItem(fallbackAttendanceQuery.data, employeeBranchMap)
        : null,
    [employeeBranchMap, fallbackAttendanceQuery.data],
  );
  const fallbackLeaveMapped = useMemo(
    () =>
      fallbackLeaveQuery.data
        ? mapUnifiedWorkApprovalItem(fallbackLeaveQuery.data, employeeBranchMap)
        : null,
    [employeeBranchMap, fallbackLeaveQuery.data],
  );

  // Branch filter options (from attendance branches API + any branches seen on current page)
  const branchOptions = useMemo(() => {
    const byId = new Map<string, string>();
    for (const branch of branches ?? []) {
      byId.set(branch.id, branch.name);
    }
    for (const item of items) {
      if (item.branchId && item.branchName && !byId.has(item.branchId)) {
        byId.set(item.branchId, item.branchName);
      }
      if (item.secondBranchId && item.secondBranchName && !byId.has(item.secondBranchId)) {
        byId.set(item.secondBranchId, item.secondBranchName);
      }
    }
    return Array.from(byId.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi-VN'));
  }, [branches, items]);

  const matchingEmployees = useMemo(
    () =>
      employees?.items.filter((employee) =>
        `${employee.fullName} ${employee.employeeNo}`
          .toLocaleLowerCase('vi-VN')
          .includes(employeeSearch.trim().toLocaleLowerCase('vi-VN')),
      ),
    [employeeSearch, employees?.items],
  );

  const isNonDefaultStatus =
    activeViewMode === 'actionable'
      ? effectiveStatus !== ACTIONABLE_DEFAULT_STATUS
      : effectiveStatus !== '';

  const activeFilterCount =
    (effectiveCategory ? 1 : 0) +
    (isNonDefaultStatus ? 1 : 0) +
    (canFilterEmployees && activeViewMode !== 'mine' && filters.employeeIds.length > 0 ? 1 : 0) +
    (filters.branchId ? 1 : 0) +
    (filters.from ? 1 : 0) +
    (filters.to ? 1 : 0) +
    (filters.search.trim() ? 1 : 0);

  const hasActiveFilters = activeFilterCount > 0;

  const resetFilters = () => {
    setFilters({
      category: '',
      employeeIds: [],
      branchId: '',
      from: '',
      to: '',
      search: '',
    });
    setManualStatus(null);
    setDebouncedSearch('');
    setEmployeeSearch('');
    setEmployeeFilterOpen(false);
    setPage(1);
  };

  // Deep-link: ?correctionId=, ?attendanceId=, ?leaveId=
  useEffect(() => {
    if (!activeDeepLinkKey || activeDeepLinkKey === dismissedDeepLinkKey) {
      return;
    }
    if (requestedCorrectionId) {
      if (matchedCorrectionInList) {
        setSelectedRaw(matchedCorrectionInList.raw);
      } else if (fallbackCorrectionQuery.data) {
        setSelectedRaw({
          kind: 'CORRECTION',
          request: fallbackCorrectionQuery.data,
        });
      }
      return;
    }
    if (requestedAttendanceId) {
      if (matchedAttendanceInList) {
        setSelectedRaw(matchedAttendanceInList.raw);
      } else if (fallbackAttendanceMapped) {
        setSelectedRaw(fallbackAttendanceMapped.raw);
      }
      return;
    }
    if (requestedLeaveId) {
      if (matchedLeaveInList) {
        setSelectedRaw(matchedLeaveInList.raw);
      } else if (fallbackLeaveMapped) {
        setSelectedRaw(fallbackLeaveMapped.raw);
      }
    }
  }, [
    activeDeepLinkKey,
    dismissedDeepLinkKey,
    fallbackAttendanceMapped,
    fallbackCorrectionQuery.data,
    fallbackLeaveMapped,
    matchedAttendanceInList,
    matchedCorrectionInList,
    matchedLeaveInList,
    requestedAttendanceId,
    requestedCorrectionId,
    requestedLeaveId,
  ]);

  // Deep-link: ?create=1&date=YYYY-MM-DD&type=...
  useEffect(() => {
    if (!requestedCreate) return;
    if (!canCreateAttendance && !canCreateLeave) return;
    setCreateDefaultDate(requestedDate);
    setCreateDefaultType(
      resolveDeepLinkCreateType(requestedTypeParam, canCreateAttendance, canCreateLeave),
    );
    onCreateOpenChange(true);
  }, [
    canCreateAttendance,
    canCreateLeave,
    onCreateOpenChange,
    requestedCreate,
    requestedDate,
    requestedTypeParam,
  ]);

  // Keep open dialog synced with latest fetched record (page list OR BE-2 fallback detail)
  const activeSelectedRaw = useMemo<UnifiedApprovalRaw | null>(() => {
    if (!selectedRaw) return null;
    const match = items.find(
      (item) =>
        item.raw.kind === selectedRaw.kind && item.raw.request.id === selectedRaw.request.id,
    );
    if (match) return match.raw;
    if (
      selectedRaw.kind === 'CORRECTION' &&
      fallbackCorrectionQuery.data &&
      fallbackCorrectionQuery.data.id === selectedRaw.request.id
    ) {
      return { kind: 'CORRECTION', request: fallbackCorrectionQuery.data };
    }
    if (
      selectedRaw.kind === 'ATTENDANCE' &&
      fallbackAttendanceMapped &&
      fallbackAttendanceMapped.raw.request.id === selectedRaw.request.id
    ) {
      return fallbackAttendanceMapped.raw;
    }
    if (
      selectedRaw.kind === 'LEAVE' &&
      fallbackLeaveMapped &&
      fallbackLeaveMapped.raw.request.id === selectedRaw.request.id
    ) {
      return fallbackLeaveMapped.raw;
    }
    return selectedRaw;
  }, [
    fallbackAttendanceMapped,
    fallbackCorrectionQuery.data,
    fallbackLeaveMapped,
    items,
    selectedRaw,
  ]);

  const activeSelectedCode = activeSelectedRaw
    ? items.find(
        (item) =>
          item.raw.kind === activeSelectedRaw.kind &&
          item.raw.request.id === activeSelectedRaw.request.id,
      )?.code
    : undefined;

  const handleRequestUpdated = (updated: UpdateWorkApprovalRequestResponse) => {
    const mapped = mapUnifiedWorkApprovalItem(updated, employeeBranchMap);
    setSelectedRaw(mapped.raw);
    if (
      updated.source === 'ATTENDANCE' &&
      updated.previousId &&
      updated.previousId !== updated.id &&
      requestedAttendanceId === updated.previousId
    ) {
      router.replace(`/dashboard/phe-duyet?attendanceId=${encodeURIComponent(updated.id)}`, {
        scroll: false,
      });
    }
  };

  const handleCloseDetail = (nextOpen: boolean) => {
    if (nextOpen) return;
    setSelectedRaw(null);
    if (activeDeepLinkKey) {
      setDismissedDeepLinkKey(activeDeepLinkKey);
      router.replace('/dashboard/phe-duyet', { scroll: false });
    }
  };

  const handleCreateOpenChange = (nextOpen: boolean) => {
    onCreateOpenChange(nextOpen);
    if (!nextOpen) {
      setCreateDefaultDate(undefined);
      setCreateDefaultType(canCreateAttendance ? 'MISSED_PUNCH' : 'LEAVE');
      if (requestedCreate || requestedDateParam || requestedTypeParam) {
        router.replace('/dashboard/phe-duyet', { scroll: false });
      }
    }
  };

  const handleViewModeChange = (nextView: UnifiedApprovalViewMode) => {
    setManualViewMode(nextView);
    setManualStatus(nextView === 'actionable' ? ACTIONABLE_DEFAULT_STATUS : '');
    setPage(1);
  };

  const handleStatusChange = (nextStatus: StatusFilterValue) => {
    setManualStatus(nextStatus);
    setPage(1);
  };

  const columns = useMemo<ColumnDef<UnifiedApprovalItem>[]>(
    () => [
      {
        id: 'appliedDate',
        header: 'Ngày áp dụng',
        size: 135,
        cell: ({ row }) => {
          const range = formatAppliedDateRange(row.original);
          return (
            <div>
              <div className="whitespace-nowrap font-medium tabular-nums">{range.primary}</div>
              {range.secondary ? (
                <div className="text-xs text-ink-muted">{range.secondary}</div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'employee',
        header: 'Nhân viên',
        size: 175,
        cell: ({ row }) => (
          <div>
            <div className="font-medium">{row.original.employee.fullName}</div>
            {row.original.employee.employeeNo ? (
              <div className="text-xs text-ink-subtle">{row.original.employee.employeeNo}</div>
            ) : null}
          </div>
        ),
      },
      {
        id: 'type',
        header: 'Loại phiếu',
        size: 140,
        cell: ({ row }) => (
          <div className="flex flex-col items-start gap-0.5">
            <Badge tone={row.original.typeTone} className="whitespace-nowrap">
              {row.original.typeLabel}
            </Badge>
            <CopyCode code={row.original.code} className="text-ink-muted" />
          </div>
        ),
      },
      {
        id: 'summary',
        header: 'Tóm tắt chi tiết',
        size: 245,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="space-y-0.5 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-ink">{item.detailPrimary}</span>
                {item.isCoverBranch ? <Badge tone="cyan">Làm hộ</Badge> : null}
              </div>
              {item.detailSecondary || item.evidenceCount > 0 || item.hasDocument ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-muted">
                  {item.detailSecondary ? (
                    <span className="tabular-nums">{item.detailSecondary}</span>
                  ) : null}
                  {item.evidenceCount > 0 ? (
                    <Badge
                      tone="neutral"
                      className="inline-flex items-center gap-1 px-2 py-0 text-[11px]"
                    >
                      <ImageIcon className="size-3" aria-hidden="true" />
                      {item.evidenceCount} ảnh
                    </Badge>
                  ) : null}
                  {item.hasDocument ? (
                    <Badge
                      tone="neutral"
                      className="inline-flex items-center gap-1 px-2 py-0 text-[11px]"
                    >
                      <Paperclip className="size-3" aria-hidden="true" />
                      Tệp
                    </Badge>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        },
      },
      {
        id: 'reason',
        header: 'Lý do',
        size: 210,
        cell: ({ row }) => (
          <p className="max-w-[14rem] truncate text-sm text-ink-muted" title={row.original.reason}>
            {row.original.reason || '—'}
          </p>
        ),
      },
      {
        id: 'status',
        header: 'Trạng thái',
        size: 120,
        cell: ({ row }) => <StatusBadge status={row.original.status} />,
      },
      {
        id: 'actions',
        header: 'Thao tác',
        size: 95,
        cell: ({ row }) => (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={(event) => {
              event.stopPropagation();
              setSelectedRaw(row.original.raw);
            }}
          >
            Chi tiết
          </Button>
        ),
      },
    ],
    [],
  );

  const employeeDropdown = (
    <div
      role="listbox"
      aria-multiselectable="true"
      className="absolute left-0 right-0 top-full z-[60] mt-1 max-h-64 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lg"
    >
      <button
        type="button"
        role="option"
        aria-selected={filters.employeeIds.length === 0}
        className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
        onClick={() => {
          setFilters((prev) => ({ ...prev, employeeIds: [] }));
          setEmployeeSearch('');
          setEmployeeFilterOpen(false);
        }}
      >
        Bỏ chọn tất cả
      </button>
      {matchingEmployees?.map((employee) => {
        const isSelected = filters.employeeIds.includes(employee.id);
        return (
          <button
            key={employee.id}
            type="button"
            role="option"
            aria-selected={isSelected}
            className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
            onClick={() => {
              setFilters((prev) => ({
                ...prev,
                employeeIds: prev.employeeIds.includes(employee.id)
                  ? prev.employeeIds.filter((id) => id !== employee.id)
                  : [...prev.employeeIds, employee.id],
              }));
              setEmployeeSearch('');
            }}
          >
            <span className="mr-2 inline-flex size-4 items-center justify-center rounded border border-border text-xs">
              {isSelected ? '✓' : ''}
            </span>
            {employee.fullName} · {employee.employeeNo}
          </button>
        );
      })}
      {matchingEmployees?.length === 0 ? (
        <p className="px-3 py-2 text-sm text-ink-muted">Không tìm thấy nhân viên</p>
      ) : null}
    </div>
  );

  const actionablePendingCount = countsByStatus.PENDING + countsByStatus.NEEDS_MORE_INFO;

  const emptyTitle =
    activeViewMode === 'actionable'
      ? 'Không có phiếu cần duyệt'
      : activeViewMode === 'mine'
        ? 'Bạn chưa có phiếu nào'
        : 'Chưa có phiếu duyệt nào';

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5">
        {hasWideReadScope ? (
          <div
            role="tablist"
            aria-label="Chế độ xem phiếu duyệt"
            className="inline-flex max-w-full items-center gap-1 overflow-x-auto rounded-xl border border-border bg-card p-1 shadow-card"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeViewMode === 'actionable'}
              onClick={() => handleViewModeChange('actionable')}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeViewMode === 'actionable'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <ClipboardCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>Cần duyệt</span>
              {activeViewMode === 'actionable' ? (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-xs tabular-nums text-white">
                  {actionablePendingCount}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeViewMode === 'mine'}
              onClick={() => handleViewModeChange('mine')}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeViewMode === 'mine'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <User className="size-4 shrink-0" aria-hidden="true" />
              <span>Của tôi</span>
              {activeViewMode === 'mine' ? (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-xs tabular-nums text-white">
                  {countsByStatus.ALL}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeViewMode === 'all'}
              onClick={() => handleViewModeChange('all')}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors',
                activeViewMode === 'all'
                  ? 'bg-ink text-white shadow-sm'
                  : 'text-ink-muted hover:bg-canvas hover:text-ink',
              )}
            >
              <Users className="size-4 shrink-0" aria-hidden="true" />
              <span>Tất cả</span>
              {activeViewMode === 'all' ? (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-xs tabular-nums text-white">
                  {countsByStatus.ALL}
                </span>
              ) : null}
            </button>
          </div>
        ) : null}

        {/* Status count pills from server countsByStatus (invariant across status filter) */}
        <div
          role="group"
          aria-label="Lọc nhanh theo trạng thái"
          className="flex w-full max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:w-auto sm:flex-wrap sm:overflow-visible sm:pb-0"
        >
          {STATUS_CHIPS.map((chip) => {
            const count = countsByStatus[chip.key];
            const isSelected =
              effectiveStatus === chip.value ||
              (effectiveStatus === ACTIONABLE_DEFAULT_STATUS &&
                (chip.value === 'PENDING' || chip.value === 'NEEDS_MORE_INFO'));
            return (
              <button
                key={chip.key}
                type="button"
                aria-pressed={isSelected}
                onClick={() => handleStatusChange(chip.value)}
                className={cn(
                  'inline-flex min-h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition-colors sm:min-h-8',
                  isSelected
                    ? 'border-ink bg-ink text-white'
                    : 'border-border bg-card text-ink-muted hover:bg-canvas hover:text-ink',
                )}
              >
                <span>{chip.label}</span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-[11px] leading-none tabular-nums',
                    isSelected
                      ? 'bg-white/20 text-white'
                      : chip.key === 'PENDING' && count > 0
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-canvas text-ink-muted',
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="flex min-h-[24rem] flex-1 flex-col rounded-card border border-border bg-card p-3 shadow-card sm:p-4 lg:min-h-0">
        {/* Mobile approval cards (< md) */}
        <div className="space-y-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium tabular-nums text-ink-muted">
              {total} phiếu
            </span>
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
          </div>

          {isLoading ? (
            <div className="space-y-2.5">
              <div className="h-28 animate-pulse rounded-xl bg-canvas" />
              <div className="h-28 animate-pulse rounded-xl bg-canvas" />
            </div>
          ) : items.length ? (
            <div className="space-y-2.5">
              {items.map((item) => {
                const dateDisplay = formatAppliedDateRange(item);
                const isPendingState =
                  item.status === 'PENDING' || item.status === 'NEEDS_MORE_INFO';
                const canDecideItem =
                  isPendingState &&
                  (item.source === 'LEAVE' ? canApproveLeave : canReviewAttendance) &&
                  item.employeeId !== user?.employeeId;

                return (
                  <article
                    key={item.key}
                    className="rounded-xl border border-border bg-card p-3.5 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedRaw(item.raw)}
                      className="block w-full min-w-0 text-left"
                    >
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-ink">
                            {item.employee.fullName}
                          </p>
                          <p className="mt-0.5 truncate text-xs tabular-nums text-ink-muted">
                            {item.employee.employeeNo}
                            {item.branchName ? ` · ${item.branchName}` : ''}
                          </p>
                        </div>
                        <div className="shrink-0">
                          <StatusBadge status={item.status} />
                        </div>
                      </div>

                      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge tone={item.typeTone}>{item.typeLabel}</Badge>
                        <span className="whitespace-nowrap text-xs font-medium tabular-nums text-ink">
                          {dateDisplay.primary}
                        </span>
                        {dateDisplay.secondary ? (
                          <span className="whitespace-nowrap text-xs tabular-nums text-ink-muted">
                            ({dateDisplay.secondary})
                          </span>
                        ) : null}
                        {item.evidenceCount > 0 ? (
                          <Badge
                            tone="neutral"
                            className="inline-flex items-center gap-1 px-2 py-0 text-[11px]"
                          >
                            <ImageIcon className="size-3" aria-hidden="true" />
                            {item.evidenceCount} ảnh
                          </Badge>
                        ) : null}
                        {item.hasDocument ? (
                          <Badge
                            tone="neutral"
                            className="inline-flex items-center gap-1 px-2 py-0 text-[11px]"
                          >
                            <Paperclip className="size-3" aria-hidden="true" />
                            Tệp
                          </Badge>
                        ) : null}
                      </div>

                      {item.reason ? (
                        <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-ink-muted">
                          {item.reason}
                        </p>
                      ) : null}
                    </button>
                    <CopyCode code={item.code} className="mt-1 text-ink-muted" />

                    <div className="mt-3 flex items-center gap-2 border-t border-border pt-2.5">
                      {canDecideItem ? (
                        <>
                          <Button
                            type="button"
                            className="min-h-11 flex-1"
                            onClick={() => setSelectedRaw(item.raw)}
                          >
                            <Check className="size-4 shrink-0" /> Duyệt
                          </Button>
                          <Button
                            type="button"
                            variant="secondary"
                            className="min-h-11 flex-1 text-red-600 hover:text-red-700"
                            onClick={() => setSelectedRaw(item.raw)}
                          >
                            <X className="size-4 shrink-0" /> Từ chối
                          </Button>
                        </>
                      ) : (
                        <Button
                          type="button"
                          variant="secondary"
                          className="min-h-11 w-full"
                          onClick={() => setSelectedRaw(item.raw)}
                        >
                          Chi tiết
                        </Button>
                      )}
                    </div>
                  </article>
                );
              })}

              {totalPages > 1 ? (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-10"
                    disabled={currentPage <= 1}
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                  >
                    <ChevronLeft className="size-4" /> Trước
                  </Button>
                  <span className="whitespace-nowrap text-xs font-medium tabular-nums text-ink-muted">
                    Trang {currentPage}/{totalPages}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    className="min-h-10"
                    disabled={currentPage >= totalPages}
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                  >
                    Sau <ChevronRight className="size-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl bg-canvas/60 px-4 py-8 text-center text-sm text-ink-muted">
              {emptyTitle}
            </div>
          )}
        </div>

        {/* Desktop DataTable (>= md) */}
        <div className="hidden md:flex md:min-h-0 md:flex-1 md:flex-col">
          <DataTable
            tableId="unified-work-approvals"
            fillAvailableHeight
            searchable={false}
            columns={columns}
            data={items}
            loading={isLoading}
            emptyTitle={emptyTitle}
            onRowClick={(item) => setSelectedRaw(item.raw)}
            manualPagination={{
              page: currentPage,
              pageSize: currentPageSize,
              total,
              totalPages,
              onPageChange: setPage,
              onPageSizeChange: (nextSize) => {
                setPageSize(nextSize);
                setPage(1);
              },
            }}
            toolbarContent={
              <>
                {/* Desktop inline toolbar */}
                <div className="hidden w-full min-w-0 gap-2.5 lg:flex lg:flex-wrap lg:items-end">
                  <div className="relative min-w-48 flex-1">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle"
                      aria-hidden="true"
                    />
                    <Input
                      type="search"
                      aria-label="Tìm kiếm phiếu duyệt"
                      className="pl-9"
                      placeholder="Tìm tên NV, mã NV, lý do…"
                      value={filters.search}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          search: event.target.value,
                        }))
                      }
                    />
                  </div>

                  <div>
                    <Select
                      aria-label="Loại phiếu"
                      value={effectiveCategory}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          category: event.target.value as typeof prev.category,
                        }))
                      }
                    >
                      {availableCategoryOptions.map((option) => (
                        <option key={option.value || 'all'} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </Select>
                  </div>

                  <div>
                    <Select
                      aria-label="Trạng thái"
                      value={effectiveStatus}
                      onChange={(event) =>
                        handleStatusChange(event.target.value as StatusFilterValue)
                      }
                    >
                      <option value="">Tất cả trạng thái ({countsByStatus.ALL})</option>
                      <option value={ACTIONABLE_DEFAULT_STATUS}>
                        Chờ xử lý ({actionablePendingCount})
                      </option>
                      <option value="PENDING">Chờ duyệt ({countsByStatus.PENDING})</option>
                      <option value="NEEDS_MORE_INFO">
                        Cần bổ sung ({countsByStatus.NEEDS_MORE_INFO})
                      </option>
                      <option value="APPROVED">Đã duyệt ({countsByStatus.APPROVED})</option>
                      <option value="REJECTED">Từ chối ({countsByStatus.REJECTED})</option>
                      <option value="WITHDRAWN">Đã rút ({countsByStatus.WITHDRAWN})</option>
                    </Select>
                  </div>

                  {canFilterEmployees && activeViewMode !== 'mine' ? (
                    <div data-approvals-employee-filter className="relative min-w-44">
                      <label htmlFor="approvals-employee-filter" className="sr-only">
                        Nhân viên
                      </label>
                      <Input
                        id="approvals-employee-filter"
                        aria-label="Nhân viên"
                        role="combobox"
                        aria-expanded={employeeFilterOpen}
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
                          if (event.key === 'Escape') {
                            setEmployeeFilterOpen(false);
                          }
                        }}
                      />
                      {employeeFilterOpen ? employeeDropdown : null}
                    </div>
                  ) : null}

                  {branchOptions.length > 0 ? (
                    <div>
                      <Select
                        aria-label="Chi nhánh"
                        value={filters.branchId}
                        onChange={(event) =>
                          setFilters((prev) => ({
                            ...prev,
                            branchId: event.target.value,
                          }))
                        }
                      >
                        <option value="">Tất cả chi nhánh</option>
                        {branchOptions.map((branch) => (
                          <option key={branch.id} value={branch.id}>
                            {branch.name}
                          </option>
                        ))}
                      </Select>
                    </div>
                  ) : null}

                  <div>
                    <Input
                      type="date"
                      aria-label="Từ ngày"
                      value={filters.from}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          from: event.target.value,
                        }))
                      }
                    />
                  </div>

                  <div>
                    <Input
                      type="date"
                      aria-label="Đến ngày"
                      value={filters.to}
                      onChange={(event) =>
                        setFilters((prev) => ({
                          ...prev,
                          to: event.target.value,
                        }))
                      }
                    />
                  </div>

                  {hasActiveFilters ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-11"
                      onClick={resetFilters}
                    >
                      <X className="size-4" /> Đặt lại
                    </Button>
                  ) : null}
                </div>

                {/* Tablet filter trigger (md..lg) */}
                <div className="ml-auto lg:hidden">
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
                </div>
              </>
            }
          />
        </div>
      </section>

      <Dialog open={filtersOpen} onOpenChange={setFiltersOpen}>
        <DialogContent className="max-w-[min(24rem,92vw)] p-5">
          <DialogTitle className="pr-10 !text-lg">Lọc phiếu duyệt</DialogTitle>
          <DialogDescription className="sr-only">
            Tìm kiếm và lọc danh sách phiếu duyệt theo loại, trạng thái, nhân viên và khoảng ngày.
          </DialogDescription>
          <div className="mt-4 space-y-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle"
                aria-hidden="true"
              />
              <Input
                type="search"
                aria-label="Tìm kiếm phiếu duyệt"
                className="min-h-11 pl-9"
                placeholder="Tìm tên NV, mã NV, lý do…"
                value={filters.search}
                onChange={(event) =>
                  setFilters((prev) => ({
                    ...prev,
                    search: event.target.value,
                  }))
                }
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                  if (event.key === 'Enter') setFiltersOpen(false);
                }}
              />
            </div>

            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Loại phiếu</span>
              <Select
                aria-label="Loại phiếu"
                className="min-h-11"
                value={effectiveCategory}
                onChange={(event) =>
                  setFilters((prev) => ({
                    ...prev,
                    category: event.target.value as typeof prev.category,
                  }))
                }
              >
                {availableCategoryOptions.map((option) => (
                  <option key={option.value || 'all'} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </label>

            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Trạng thái</span>
              <Select
                aria-label="Trạng thái"
                className="min-h-11"
                value={effectiveStatus}
                onChange={(event) => handleStatusChange(event.target.value as StatusFilterValue)}
              >
                <option value="">Tất cả trạng thái ({countsByStatus.ALL})</option>
                <option value={ACTIONABLE_DEFAULT_STATUS}>
                  Chờ xử lý ({actionablePendingCount})
                </option>
                <option value="PENDING">Chờ duyệt ({countsByStatus.PENDING})</option>
                <option value="NEEDS_MORE_INFO">
                  Cần bổ sung ({countsByStatus.NEEDS_MORE_INFO})
                </option>
                <option value="APPROVED">Đã duyệt ({countsByStatus.APPROVED})</option>
                <option value="REJECTED">Từ chối ({countsByStatus.REJECTED})</option>
                <option value="WITHDRAWN">Đã rút ({countsByStatus.WITHDRAWN})</option>
              </Select>
            </label>

            {canFilterEmployees && activeViewMode !== 'mine' ? (
              <div data-approvals-employee-filter className="relative space-y-1">
                <label
                  htmlFor="approvals-employee-filter-mobile"
                  className="block text-xs font-medium text-ink-muted"
                >
                  Nhân viên
                </label>
                <Input
                  id="approvals-employee-filter-mobile"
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
                    if (event.key === 'Escape') {
                      setEmployeeFilterOpen(false);
                    }
                  }}
                />
                {employeeFilterOpen ? employeeDropdown : null}
              </div>
            ) : null}

            {branchOptions.length > 0 ? (
              <label className="block space-y-1 text-xs font-medium text-ink-muted">
                <span>Chi nhánh</span>
                <Select
                  aria-label="Chi nhánh"
                  className="min-h-11"
                  value={filters.branchId}
                  onChange={(event) =>
                    setFilters((prev) => ({
                      ...prev,
                      branchId: event.target.value,
                    }))
                  }
                >
                  <option value="">Tất cả chi nhánh</option>
                  {branchOptions.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}

            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1 text-xs font-medium text-ink-muted">
                <span>Từ ngày</span>
                <Input
                  type="date"
                  aria-label="Từ ngày"
                  className="min-h-11"
                  value={filters.from}
                  onChange={(event) =>
                    setFilters((prev) => ({
                      ...prev,
                      from: event.target.value,
                    }))
                  }
                />
              </label>
              <label className="space-y-1 text-xs font-medium text-ink-muted">
                <span>Đến ngày</span>
                <Input
                  type="date"
                  aria-label="Đến ngày"
                  className="min-h-11"
                  value={filters.to}
                  onChange={(event) =>
                    setFilters((prev) => ({
                      ...prev,
                      to: event.target.value,
                    }))
                  }
                />
              </label>
            </div>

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

      {activeSelectedRaw?.kind === 'LEAVE' ? (
        <LeaveRequestDialog
          open
          code={activeSelectedCode}
          onOpenChange={handleCloseDetail}
          request={activeSelectedRaw.request}
          onUpdated={handleRequestUpdated}
        />
      ) : activeSelectedRaw?.kind === 'CORRECTION' ? (
        <CorrectionRequestDialog
          open
          code={activeSelectedCode}
          onOpenChange={handleCloseDetail}
          request={activeSelectedRaw.request}
          onUpdated={handleRequestUpdated}
        />
      ) : activeSelectedRaw?.kind === 'ATTENDANCE' ? (
        <ApprovalRequestDialog
          open
          code={activeSelectedCode}
          onOpenChange={handleCloseDetail}
          value={activeSelectedRaw}
          onUpdated={handleRequestUpdated}
        />
      ) : null}

      {createOpen ? (
        <WorkApprovalRequestDialog
          open
          onOpenChange={handleCreateOpenChange}
          defaultType={createDefaultType}
          defaultDate={createDefaultDate}
        />
      ) : null}
    </div>
  );
}
