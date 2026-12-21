'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Filter,
  MapPin,
  MoreHorizontal,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { PageHeader } from '@/components/shared/page-header';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Select } from '@/components/ui/select';
import { TimeInput } from '@/components/ui/time-input';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDeleteDialog } from '@/components/shared/confirm-delete-dialog';
import { MANUAL_SCHEDULE_OPTION_VALUE } from '@/features/approvals/correction-request-display';
import { useAuthStore } from '@/stores/auth-store';
import { useEmployeeBranches, useEmployees } from '@/features/employees/api';
import { useBranches, useWorkSchedules } from '@/features/settings/api';
import {
  useApplyWorkScheduleRange,
  useBulkDeleteWorkRoster,
  useCopyWorkRosterDay,
  useGenerateWorkRoster,
  useUpdateDailySchedule,
  useWorkRoster,
  type ManualScheduleTimesInput,
  type RosterEntry,
} from '@/features/attendance/work-roster-api';
import { formatLeaveTypeName } from '@/features/leave/api';
import { COMPANY_TIMEZONE, vnTodayIso } from '@/lib/vn-time';
import { employeeDateMarker } from '@/features/employees/employee-date-marker';

const pad = (n: number) => String(n).padStart(2, '0');
const monthKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
const dateKey = (year: number, month: number, day: number) =>
  `${year}-${pad(month + 1)}-${pad(day)}`;
const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(-2)
    .map((part) => part[0])
    .join('')
    .toUpperCase();
const datesInRange = (fromDate: string, toDate: string) => {
  if (!fromDate || !toDate || fromDate > toDate) return [];
  const cursor = new Date(`${fromDate}T12:00:00`);
  const end = new Date(`${toDate}T12:00:00`);
  const dates: string[] = [];
  while (cursor <= end && dates.length <= 31) {
    dates.push(dateKey(cursor.getFullYear(), cursor.getMonth(), cursor.getDate()));
    cursor.setDate(cursor.getDate() + 1);
  }
  return dates;
};

export default function KalenderPage() {
  const [cursor, setCursor] = useState(() => new Date());
  const [branchId, setBranchId] = useState<string>();
  const [selectedDate, setSelectedDate] = useState<string>();
  const [deletingEntry, setDeletingEntry] = useState<RosterEntry | null>(null);
  const [editing, setEditing] = useState<RosterEntry>();
  const [copyingDate, setCopyingDate] = useState<string>();
  const [addingShiftDate, setAddingShiftDate] = useState<string>();
  const [confirmingGenerate, setConfirmingGenerate] = useState(false);
  const month = monthKey(cursor);
  const { data: roster, isLoading } = useWorkRoster(month, true, true);
  const currentUser = useAuthStore((state) => state.user);
  const canManage = useAuthStore((state) => state.hasPermission('attendance-policy:update'));
  const canReadBranches = useAuthStore((state) => state.hasPermission('branch:read'));
  const canReadEmployees = useAuthStore((state) => state.hasPermission('employee:read'));
  const employeeReadScope = currentUser?.isSuperAdmin
    ? 'ALL'
    : (currentUser?.permissionScopes?.['employee:read'] ?? (canReadEmployees ? 'ALL' : 'NONE'));
  const generate = useGenerateWorkRoster(month);
  const { data: employees } = useEmployees(
    { pageSize: 100, sortBy: 'fullName', sortOrder: 'asc' },
    canReadEmployees,
  );
  const { data: employeeBranchOptions } = useEmployeeBranches(canReadEmployees);
  const { data: branchOptions } = useBranches(
    (canManage || canReadBranches) && employeeReadScope !== 'BRANCH',
  );
  const { data: schedules } = useWorkSchedules(canManage);
  const updateDay = useUpdateDailySchedule(month);
  const applyRange = useApplyWorkScheduleRange();
  const bulkDelete = useBulkDeleteWorkRoster();
  const copyDay = useCopyWorkRosterDay();
  const [creatingRange, setCreatingRange] = useState(false);
  const [selectingDays, setSelectingDays] = useState(false);
  const [selectedDays, setSelectedDays] = useState<string[]>([]);
  const [copySource, setCopySource] = useState<string>();
  const [employeeFilterId, setEmployeeFilterId] = useState('');
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [employeePickerOpen, setEmployeePickerOpen] = useState(false);
  const [mobileSelectedDate, setMobileSelectedDate] = useState(() => vnTodayIso());
  const [mobileViewMode, setMobileViewMode] = useState<'week' | 'month'>('week');
  const [mobileFilterOpen, setMobileFilterOpen] = useState(false);
  const todayKey = vnTodayIso();
  const currentMonth = todayKey.slice(0, 7);
  useEffect(() => {
    if (!mobileSelectedDate.startsWith(month)) setMobileSelectedDate(`${month}-01`);
  }, [mobileSelectedDate, month]);
  const branches = useMemo(() => {
    if (employeeReadScope === 'BRANCH' && employeeBranchOptions?.length) {
      return employeeBranchOptions;
    }
    const activeSettingsBranches = branchOptions?.filter((branch) => branch.isActive);
    if (activeSettingsBranches?.length) {
      return activeSettingsBranches;
    }
    if (employeeBranchOptions?.length) {
      return employeeBranchOptions;
    }
    return roster?.branches ?? [];
  }, [branchOptions, employeeBranchOptions, employeeReadScope, roster?.branches]);
  const policy = roster?.generationPolicy;
  const isRosterAdmin =
    policy?.isAdmin ?? Boolean(currentUser?.roles?.some((role) => role.toLowerCase() === 'admin'));
  const managedBranchIds = isRosterAdmin ? null : (policy?.managedBranchIds ?? []);
  const usedManagerBranchSet = useMemo(
    () => new Set(policy?.managerGeneratedBranchIds ?? []),
    [policy?.managerGeneratedBranchIds],
  );
  const remainingManagedBranchIds = useMemo(
    () =>
      managedBranchIds ? managedBranchIds.filter((id) => !usedManagerBranchSet.has(id)) : null,
    [managedBranchIds, usedManagerBranchSet],
  );
  const generateBlockReason = useMemo(() => {
    if (!policy) return null;
    if (policy.blockedByScheduleSetting) {
      return policy.scheduleBlockReason ?? 'Chưa đến ngày mở tự động xếp ca theo cài đặt.';
    }
    if (!isRosterAdmin) {
      if (!managedBranchIds?.length) {
        return 'Tài khoản quản lý chưa được gán chi nhánh phụ trách trong tháng này.';
      }
      if (!remainingManagedBranchIds?.length) {
        return 'Quản lý đã dùng hết 1 lượt Tự động xếp ca thủ công của chi nhánh trong tháng này.';
      }
    }
    return null;
  }, [isRosterAdmin, managedBranchIds, policy, remainingManagedBranchIds]);
  const generateButtonLabel = useMemo(() => {
    if (generate.isPending) return 'Đang xếp ca…';
    if (policy?.blockedByScheduleSetting) {
      return month < currentMonth
        ? 'Tự động xếp ca (Đã qua)'
        : `Tự động xếp ca (Mở ngày ${policy.rosterGenerationDay})`;
    }
    if (
      !isRosterAdmin &&
      policy &&
      (managedBranchIds?.length ?? 0) > 0 &&
      (remainingManagedBranchIds?.length ?? 0) === 0
    ) {
      return 'Tự động xếp ca (Đã dùng 1/1)';
    }
    return 'Tự động xếp ca';
  }, [
    currentMonth,
    generate.isPending,
    isRosterAdmin,
    managedBranchIds,
    month,
    policy,
    remainingManagedBranchIds,
  ]);
  const generateDisabled = isLoading || generate.isPending || Boolean(generateBlockReason);
  const employeeBranchIds = useMemo(
    () =>
      new Set(
        (roster?.entries ?? [])
          .filter((entry) => entry.employee.id === employeeFilterId)
          .flatMap((entry) => entry.segments.map((segment) => segment.branch.id)),
      ),
    [employeeFilterId, roster?.entries],
  );
  const visibleBranches = employeeFilterId
    ? branches.filter((branch) => employeeBranchIds.has(branch.id))
    : branches;
  const activeBranch = visibleBranches.some((branch) => branch.id === branchId)
    ? branchId
    : visibleBranches[0]?.id;
  const activeBranchName =
    visibleBranches.find((branch) => branch.id === activeBranch)?.name ?? 'Chi nhánh';
  const entries = useMemo(
    () =>
      (roster?.entries ?? []).filter(
        (entry) =>
          (!activeBranch || entry.segments.some((segment) => segment.branch.id === activeBranch)) &&
          (!employeeFilterId || entry.employee.id === employeeFilterId),
      ),
    [activeBranch, employeeFilterId, roster?.entries],
  );
  const coworkerOptions = useMemo(() => {
    const options = new Map<string, string>();
    (roster?.entries ?? []).forEach((entry) =>
      options.set(entry.employee.id, entry.employee.fullName),
    );
    return [...options]
      .map(([id, fullName]) => ({ id, fullName }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'vi'));
  }, [roster?.entries]);
  const searchedCoworkerOptions = useMemo(() => {
    const query = employeeSearch.trim().toLocaleLowerCase('vi');
    return query
      ? coworkerOptions.filter((employee) =>
          employee.fullName.toLocaleLowerCase('vi').includes(query),
        )
      : coworkerOptions;
  }, [coworkerOptions, employeeSearch]);
  const filteredEmployee = coworkerOptions.find((employee) => employee.id === employeeFilterId);
  const employeePickerValue = employeePickerOpen
    ? employeeSearch
    : employeeSearch || filteredEmployee?.fullName || '';
  const byDate = useMemo(() => {
    const map = new Map<string, RosterEntry[]>();
    entries.forEach((entry) => {
      const key = entry.workDate.slice(0, 10);
      map.set(key, [...(map.get(key) ?? []), entry]);
    });
    return map;
  }, [entries]);
  const year = cursor.getFullYear();
  const monthIndex = cursor.getMonth();
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const leading = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
  const cells = [
    ...Array(leading).fill(null),
    ...Array.from({ length: days }, (_, index) => index + 1),
  ];
  const mobileWeekDates = useMemo(() => {
    const selectedDayNum = Number(mobileSelectedDate.slice(8, 10)) || 1;
    const base = new Date(year, monthIndex, selectedDayNum);
    const weekdayOffset = (base.getDay() + 6) % 7;
    const monday = new Date(year, monthIndex, selectedDayNum - weekdayOffset);
    return Array.from({ length: 7 }, (_, idx) => {
      const current = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + idx);
      return {
        key: dateKey(current.getFullYear(), current.getMonth(), current.getDate()),
        day: current.getDate(),
        inCurrentMonth: current.getMonth() === monthIndex,
      };
    });
  }, [mobileSelectedDate, monthIndex, year]);
  const mobileActiveFilterCount = employeeFilterId ? 1 : 0;
  const selectedEntries = selectedDate ? (byDate.get(selectedDate) ?? []) : [];
  const mobileSelectedEntries = byDate.get(mobileSelectedDate) ?? [];
  const partTimeEntries = selectedEntries.filter(
    (entry) => entry.employee.employmentType === 'PART_TIME',
  );
  const fullTimeEntries = selectedEntries.filter(
    (entry) => entry.employee.employmentType === 'FULL_TIME',
  );
  const toggleCalendarDate = (key: string) => {
    if (!selectingDays && !copySource) {
      if (window.matchMedia('(max-width: 639px)').matches) {
        setMobileSelectedDate(key);
        setSelectedDate(undefined);
      } else {
        setSelectedDate(key);
      }
      return;
    }
    setSelectedDays((current) =>
      current.includes(key) ? current.filter((date) => date !== key) : [...current, key].sort(),
    );
  };
  const clearDaySelection = () => {
    setSelectedDays([]);
    setSelectingDays(false);
    setCopySource(undefined);
  };
  const startCopy = () => {
    if (selectedDays.length !== 1) return;
    setCopySource(selectedDays[0]);
    setSelectedDays([]);
  };
  const applyCopy = () => {
    if (!copySource || !activeBranch || !selectedDays.length) return;
    copyDay.mutate(
      { sourceDate: copySource, targetDates: selectedDays, branchId: activeBranch },
      { onSuccess: clearDaySelection },
    );
  };
  const deleteSelectedShifts = () => {
    if (!activeBranch || !selectedDays.length) return;
    const scope = filteredEmployee
      ? `ca của ${filteredEmployee.fullName}`
      : 'toàn bộ ca thuộc chi nhánh đang chọn';
    if (
      !window.confirm(
        `Xóa ${scope} trong ${selectedDays.length} ngày? Không thể hoàn tác thao tác này.`,
      )
    )
      return;
    bulkDelete.mutate(
      {
        workDates: selectedDays,
        branchId: activeBranch,
        employeeId: employeeFilterId || undefined,
      },
      { onSuccess: clearDaySelection },
    );
  };
  const selectAllDays = () => {
    setSelectedDays(
      cells
        .filter((day): day is number => day !== null)
        .map((day) => dateKey(year, monthIndex, day)),
    );
  };
  const openCopyDialog = () => {
    if (!selectedDate) return;
    const sourceDate = selectedDate;
    setSelectedDate(undefined);
    window.setTimeout(() => setCopyingDate(sourceDate), 0);
  };
  const openAddShiftDialog = () => {
    if (!selectedDate) return;
    const workDate = selectedDate;
    setSelectedDate(undefined);
    window.setTimeout(() => setAddingShiftDate(workDate), 0);
  };
  const removeSelectedEntry = () => {
    if (!deletingEntry) return;
    const branchId = deletingEntry.segments[0]?.branch.id;
    if (!branchId) return;
    bulkDelete.mutate(
      {
        workDates: [deletingEntry.workDate.slice(0, 10)],
        branchId,
        employeeId: deletingEntry.employee.id,
      },
      { onSuccess: () => setDeletingEntry(null) },
    );
  };
  const renderShiftEntry = (entry: RosterEntry) => (
    <div
      key={entry.id}
      className={`flex min-w-0 items-center justify-between gap-3 rounded-xl border p-3 ${entry.approvedLeave ? 'border-rose-300 bg-rose-50/70' : 'border-border'}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Avatar
          className={`size-10 border-2 sm:size-12 ${entry.approvedLeave ? 'border-rose-500' : 'border-border'}`}
        >
          <AvatarImage
            src={entry.employee.avatarUrl ?? entry.employee.photoUrl ?? undefined}
            alt={entry.employee.fullName}
          />
          <AvatarFallback className="text-xs font-semibold">
            {initials(entry.employee.fullName)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium">{entry.employee.fullName}</span>
            {entry.approvedLeave ? (
              <span className="shrink-0 rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                Nghỉ phép
              </span>
            ) : null}
          </div>
          <div className="truncate text-xs tabular-nums text-ink-muted">
            {entry.scheduleName} ·{' '}
            {entry.segments
              .map((segment) => `${segment.startTime}–${segment.endTime} (${segment.branch.name})`)
              .join(' · ')}
          </div>
        </div>
      </div>
      {canManage && (
        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="secondary"
            className="min-h-10"
            onClick={() => {
              setEditing(entry);
              setSelectedDate(undefined);
            }}
          >
            Sửa
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="min-h-10 min-w-10 text-rose-600 hover:bg-rose-50 hover:text-rose-700"
            aria-label={`Loại bỏ ca của ${entry.employee.fullName}`}
            title="Loại bỏ ca"
            onClick={() => setDeletingEntry(entry)}
          >
            <X />
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageHeader title="Xếp ca" />
      <section className="min-w-0 rounded-card border border-border bg-card p-3.5 shadow-card sm:p-6">
        <div className="mb-3 sm:mb-4">
          {/* Mobile 1-row toolbar (< sm) */}
          <div className="flex min-w-0 items-center gap-1.5 sm:hidden">
            <Button
              variant="secondary"
              size="icon"
              className="min-h-11 min-w-11 shrink-0 [&_svg]:size-4"
              aria-label="Tháng trước"
              onClick={() => setCursor(new Date(year, monthIndex - 1, 1))}
            >
              <ChevronLeft />
            </Button>
            <h3 className="min-w-0 flex-1 truncate text-center text-sm font-semibold tabular-nums capitalize">
              {`Thg ${monthIndex + 1}/${year}`}
            </h3>
            <Button
              variant="secondary"
              size="icon"
              className="min-h-11 min-w-11 shrink-0 [&_svg]:size-4"
              aria-label="Tháng sau"
              onClick={() => setCursor(new Date(year, monthIndex + 1, 1))}
            >
              <ChevronRight />
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="relative min-h-11 shrink-0 px-3"
              aria-label="Lọc lịch"
              onClick={() => setMobileFilterOpen(true)}
            >
              <Filter className="size-4 shrink-0" />
              <span>Lọc</span>
              {mobileActiveFilterCount > 0 ? (
                <span className="rounded-full bg-ink px-1.5 py-0.5 text-[11px] leading-none tabular-nums text-white">
                  {mobileActiveFilterCount}
                </span>
              ) : null}
            </Button>
            {(canManage || month !== currentMonth) && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="secondary"
                    size="icon"
                    className="min-h-11 min-w-11 shrink-0"
                    aria-label="Thao tác lịch"
                  >
                    <MoreHorizontal className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canManage && (
                    <>
                      <DropdownMenuItem onSelect={() => setCreatingRange(true)}>
                        <Plus className="size-4" /> Tạo ca
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        onSelect={() => {
                          setSelectingDays((value) => !value);
                          setSelectedDays([]);
                          setCopySource(undefined);
                        }}
                      >
                        Chọn nhiều ngày
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        disabled={generateDisabled}
                        onSelect={() => setConfirmingGenerate(true)}
                      >
                        {generateButtonLabel}
                      </DropdownMenuItem>
                    </>
                  )}
                  {month !== currentMonth && (
                    <DropdownMenuItem
                      onSelect={() => {
                        setCursor(new Date());
                        clearDaySelection();
                      }}
                    >
                      Tháng hiện tại
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>

          {/* Mobile branch chip + Week/Month switcher (< sm) */}
          <div className="mt-2.5 flex min-w-0 items-center justify-between gap-2 sm:hidden">
            <button
              type="button"
              onClick={() => setMobileFilterOpen(true)}
              className="flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-xl bg-canvas px-3 text-left text-xs font-medium text-ink"
            >
              <MapPin className="size-3.5 shrink-0 text-purple-700" aria-hidden="true" />
              <span className="truncate">
                {activeBranchName}
                {filteredEmployee ? ` · ${filteredEmployee.fullName}` : ''}
              </span>
            </button>
            <div
              role="tablist"
              aria-label="Chế độ lịch"
              className="inline-flex shrink-0 items-center rounded-xl border border-border bg-canvas p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mobileViewMode === 'week'}
                onClick={() => setMobileViewMode('week')}
                className={`min-h-8 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                  mobileViewMode === 'week'
                    ? 'bg-ink text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Tuần
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mobileViewMode === 'month'}
                onClick={() => setMobileViewMode('month')}
                className={`min-h-8 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                  mobileViewMode === 'month'
                    ? 'bg-ink text-white shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Tháng
              </button>
            </div>
          </div>
          <div className="hidden items-center justify-between gap-3 sm:flex">
            <div className="flex min-w-0 items-center gap-3">
              <Button
                className="shrink-0"
                variant="secondary"
                size="icon"
                aria-label="Tháng trước"
                onClick={() => setCursor(new Date(year, monthIndex - 1, 1))}
              >
                <ChevronLeft />
              </Button>
              <h3 className="text-base font-medium capitalize">
                {cursor.toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}
              </h3>
              <Button
                className="shrink-0"
                variant="secondary"
                size="icon"
                aria-label="Tháng sau"
                onClick={() => setCursor(new Date(year, monthIndex + 1, 1))}
              >
                <ChevronRight />
              </Button>
            </div>
            <div className="flex shrink-0 flex-nowrap items-center justify-end gap-2">
              {canManage && (
                <>
                  <Button
                    className="shrink-0 whitespace-nowrap"
                    size="sm"
                    variant="secondary"
                    onClick={() => setCreatingRange(true)}
                  >
                    Tạo
                  </Button>
                  <Button
                    className="shrink-0 whitespace-nowrap"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSelectingDays((value) => !value);
                      setSelectedDays([]);
                      setCopySource(undefined);
                    }}
                  >
                    Chọn nhiều
                  </Button>
                  <Button
                    className="shrink-0 whitespace-nowrap"
                    size="sm"
                    variant="secondary"
                    title={
                      generateBlockReason ??
                      'Tự động thêm các ca còn trống từ phân công ca định kỳ của nhân viên'
                    }
                    disabled={generateDisabled}
                    onClick={() => setConfirmingGenerate(true)}
                  >
                    {generateButtonLabel}
                  </Button>
                </>
              )}
              {month !== currentMonth && (
                <Button
                  className="shrink-0 whitespace-nowrap"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setCursor(new Date());
                    clearDaySelection();
                  }}
                >
                  Về tháng hiện tại
                </Button>
              )}
            </div>
          </div>
        </div>
        <div className="mb-4 hidden min-w-0 flex-col gap-2 border-b border-border pb-3 sm:flex sm:flex-row sm:flex-wrap sm:items-center">
          {visibleBranches.length > 0 ? (
            <div className="flex min-w-0 flex-1 flex-wrap gap-2">
              {visibleBranches.map((branch) => (
                <button
                  key={branch.id}
                  type="button"
                  onClick={() => setBranchId(branch.id)}
                  className={`rounded-lg px-3 py-2 text-sm ${activeBranch === branch.id ? 'bg-ink text-white' : 'bg-canvas text-ink-muted'}`}
                >
                  {branch.name}
                </button>
              ))}
            </div>
          ) : (
            <span className="py-2 text-sm text-ink-muted">Chưa có dữ liệu lịch cho tháng này.</span>
          )}
          <div
            className="relative w-full shrink-0 sm:w-80"
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null))
                setEmployeePickerOpen(false);
            }}
          >
            <label className="block">
              <span className="sr-only">Tìm và lọc nhân viên cùng cửa hàng</span>
              <input
                className="h-11 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none placeholder:text-ink-subtle focus-visible:ring-2 focus-visible:ring-accent-purple/30"
                role="combobox"
                aria-label="Tìm và lọc nhân viên cùng cửa hàng"
                aria-expanded={employeePickerOpen}
                aria-controls="lich-employee-picker-listbox"
                aria-autocomplete="list"
                autoComplete="off"
                placeholder="Tất cả nhân viên cùng cửa hàng"
                value={employeePickerValue}
                onFocus={() => setEmployeePickerOpen(true)}
                onChange={(event) => {
                  setEmployeeSearch(event.target.value);
                  setEmployeeFilterId('');
                  setEmployeePickerOpen(true);
                }}
              />
            </label>
            {employeePickerOpen && (
              <div
                id="lich-employee-picker-listbox"
                role="listbox"
                className="absolute z-50 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-card-hover"
              >
                <button
                  type="button"
                  role="option"
                  aria-selected={!employeeFilterId}
                  className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas"
                  onClick={() => {
                    setEmployeeFilterId('');
                    setEmployeeSearch('');
                    setEmployeePickerOpen(false);
                  }}
                >
                  Tất cả nhân viên cùng cửa hàng
                </button>
                {searchedCoworkerOptions.map((employee) => (
                  <button
                    key={employee.id}
                    type="button"
                    role="option"
                    aria-selected={employeeFilterId === employee.id}
                    className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas ${employeeFilterId === employee.id ? 'bg-canvas font-medium' : ''}`}
                    onClick={() => {
                      setEmployeeFilterId(employee.id);
                      setEmployeeSearch('');
                      setEmployeePickerOpen(false);
                    }}
                  >
                    {employee.fullName}
                  </button>
                ))}
                {!searchedCoworkerOptions.length && (
                  <p className="px-3 py-2 text-sm text-ink-muted">Không tìm thấy nhân viên.</p>
                )}
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] font-medium text-ink-subtle sm:gap-1 sm:text-xs">
          {['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'].map((day) => (
            <div key={day} className="py-1">
              {day}
            </div>
          ))}
        </div>
        {canManage && (selectingDays || copySource) && (
          <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-canvas p-3 text-sm">
            <span className="mr-auto">
              {copySource
                ? `Ngày nguồn: ${copySource} · Chọn ngày đích (${selectedDays.length})`
                : `Đã chọn ${selectedDays.length} ngày`}
            </span>
            {copySource ? (
              <>
                <Button
                  size="sm"
                  disabled={!selectedDays.length || copyDay.isPending}
                  onClick={applyCopy}
                >
                  Sao chép
                </Button>
                <Button size="sm" variant="secondary" onClick={clearDaySelection}>
                  Hủy
                </Button>
              </>
            ) : (
              <>
                <Button size="sm" variant="secondary" onClick={selectAllDays}>
                  Chọn Tất cả
                </Button>
                {selectedDays.length === 1 && (
                  <Button size="sm" variant="secondary" onClick={startCopy}>
                    Sao chép
                  </Button>
                )}
                {selectedDays.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={bulkDelete.isPending}
                    onClick={deleteSelectedShifts}
                  >
                    Xóa
                  </Button>
                )}
                <Button size="sm" variant="secondary" onClick={clearDaySelection}>
                  Bỏ chọn
                </Button>
              </>
            )}
          </div>
        )}
        {/* Mobile compact week strip (< sm when week mode active) */}
        {mobileViewMode === 'week' && !selectingDays && !copySource ? (
          <div className="mt-1 grid grid-cols-7 gap-1 sm:hidden">
            {mobileWeekDates.map((item) => {
              const dayEntries = byDate.get(item.key) ?? [];
              const isSelectedDay = item.key === mobileSelectedDate;
              const isToday = item.key === todayKey;
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-current={isToday ? 'date' : undefined}
                  aria-pressed={isSelectedDay}
                  onClick={() => {
                    if (!item.inCurrentMonth) {
                      const [y, m] = item.key.split('-').map(Number);
                      setCursor(new Date(y, m - 1, 1));
                    }
                    setMobileSelectedDate(item.key);
                  }}
                  className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-xl border p-1 transition-colors ${
                    isSelectedDay
                      ? 'border-purple-600 bg-purple-700 text-white shadow-sm'
                      : isToday
                        ? 'border-amber-400 bg-amber-50 text-ink'
                        : item.inCurrentMonth
                          ? 'border-border bg-card text-ink'
                          : 'border-transparent bg-canvas/50 text-ink-subtle'
                  }`}
                >
                  <span className="text-sm font-semibold tabular-nums">{item.day}</span>
                  <span
                    className={`inline-flex min-h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none tabular-nums ${
                      dayEntries.length > 0
                        ? isSelectedDay
                          ? 'bg-white/20 text-white'
                          : 'bg-accent-purple/15 text-purple-900'
                        : 'opacity-0'
                    }`}
                  >
                    {dayEntries.length > 9 ? '9+' : dayEntries.length}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div
          className={`mt-1 grid-cols-7 gap-1 sm:grid sm:gap-1.5 ${
            mobileViewMode === 'week' && !selectingDays && !copySource ? 'hidden' : 'grid'
          }`}
        >
          {cells.map((day, index) => {
            if (!day)
              return (
                <div
                  key={`blank-${index}`}
                  className="aspect-square min-h-0 rounded-lg bg-canvas/40 sm:aspect-auto sm:min-h-32"
                />
              );
            const key = dateKey(year, monthIndex, day);
            const dayEntries = byDate.get(key) ?? [];
            const isSelected = selectedDays.includes(key);
            const isCopySource = copySource === key;
            const isToday = key === todayKey;
            return (
              <button
                type="button"
                key={key}
                aria-label={`${day} ${cursor.toLocaleDateString('vi-VN', { month: 'long' })}, ${dayEntries.length} ca`}
                aria-current={isToday ? 'date' : undefined}
                aria-pressed={isSelected || isCopySource}
                onClick={() => toggleCalendarDate(key)}
                className={`flex aspect-square min-h-0 flex-col overflow-hidden rounded-lg border p-1 text-left hover:border-accent-purple/60 sm:aspect-auto sm:min-h-32 sm:block sm:p-2 ${isSelected || isCopySource ? 'border-ink bg-accent-purple/10 ring-2 ring-ink/20' : isToday ? 'border-amber-500 bg-amber-50 ring-2 ring-amber-200' : 'border-border bg-card'}`}
              >
                <div className="flex w-full items-center justify-between gap-0.5 text-[11px] font-medium text-ink-subtle sm:mb-2 sm:gap-1 sm:text-xs">
                  {isSelected ? (
                    <span className="rounded-full bg-ink px-1 text-white">✓</span>
                  ) : isCopySource ? (
                    <span className="hidden rounded-full bg-accent-purple/20 px-1.5 py-0.5 text-purple-900 sm:inline">
                      Nguồn
                    </span>
                  ) : (
                    <span />
                  )}
                  <span
                    className={
                      isToday
                        ? 'inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-amber-500 font-semibold text-white'
                        : 'inline-flex size-6 shrink-0 items-center justify-center'
                    }
                  >
                    {day}
                  </span>
                </div>
                {dayEntries.length > 0 && (
                  <span className="mt-auto inline-flex min-h-5 min-w-5 max-w-full items-center justify-center self-start rounded-full bg-accent-purple/10 px-1.5 py-0.5 text-[10px] font-medium leading-none text-purple-900 sm:hidden">
                    {dayEntries.length > 9 ? '9+' : dayEntries.length}
                  </span>
                )}
                <div className="hidden flex-wrap gap-1.5 sm:flex">
                  {dayEntries.slice(0, 10).map((entry) => {
                    const marker = employeeDateMarker(
                      entry.employee.joinDate,
                      entry.employee.exitDate,
                    );
                    return (
                      <span
                        key={entry.id}
                        className="relative inline-flex shrink-0"
                        title={`${entry.employee.fullName} · ${entry.scheduleName}`}
                      >
                        <Avatar
                          className={`size-10 border-2 ${entry.approvedLeave ? 'border-rose-500' : 'border-white'} bg-card shadow-sm`}
                          title={
                            entry.approvedLeave
                              ? formatLeaveTypeName(entry.approvedLeave.leaveTypeName) ||
                                'Nghỉ phép đã duyệt'
                              : undefined
                          }
                        >
                          <AvatarImage
                            src={entry.employee.avatarUrl ?? entry.employee.photoUrl ?? undefined}
                            alt={entry.employee.fullName}
                          />
                          <AvatarFallback className="text-[10px] font-semibold">
                            {initials(entry.employee.fullName)}
                          </AvatarFallback>
                        </Avatar>
                        {marker && (
                          <span
                            className={`absolute -right-1 -top-1 z-10 inline-flex size-4 items-center justify-center rounded-full text-[9px] font-bold ${marker.tone === 'rose' ? 'bg-rose-200 text-rose-800' : 'bg-amber-100 text-amber-900'}`}
                            title={marker.title}
                          >
                            {marker.value}
                          </span>
                        )}
                      </span>
                    );
                  })}
                  {dayEntries.length > 10 && (
                    <span className="inline-flex size-10 items-center justify-center rounded-full bg-canvas text-[10px]">
                      +{dayEntries.length - 10}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>{' '}
        <section
          className="mt-4 space-y-2 border-t border-border pt-3 sm:hidden"
          aria-live="polite"
        >
          <div className="flex items-center justify-between gap-2">
            <h4 className="min-w-0 truncate text-sm font-semibold capitalize">
              {new Date(`${mobileSelectedDate}T12:00:00+07:00`).toLocaleDateString('vi-VN', {
                timeZone: COMPANY_TIMEZONE,
                weekday: 'long',
                day: 'numeric',
                month: 'long',
              })}
            </h4>
            {canManage && (
              <div className="flex shrink-0 gap-2">
                <Button
                  size="icon"
                  variant="secondary"
                  className="min-h-11 min-w-11"
                  aria-label="Sao chép lịch ngày này"
                  title="Sao chép lịch"
                  disabled={!mobileSelectedEntries.length}
                  onClick={() => setCopyingDate(mobileSelectedDate)}
                >
                  <Copy className="size-4" />
                </Button>
                <Button
                  size="icon"
                  className="min-h-11 min-w-11"
                  aria-label="Thêm ca ngày này"
                  title="Thêm ca"
                  onClick={() => setAddingShiftDate(mobileSelectedDate)}
                >
                  <Plus className="size-4" />
                </Button>
              </div>
            )}
          </div>
          {mobileSelectedEntries.length ? (
            <div className="space-y-2">{mobileSelectedEntries.map(renderShiftEntry)}</div>
          ) : (
            <p className="rounded-xl bg-canvas p-3 text-sm text-ink-muted">
              Chưa có ca trong ngày này.
            </p>
          )}
        </section>{' '}
        {isLoading && <p className="mt-3 text-sm text-ink-muted">Đang tải lịch…</p>}
      </section>
      <Dialog
        open={Boolean(selectedDate)}
        onOpenChange={(open) => !open && setSelectedDate(undefined)}
      >
        <DialogContent className="max-h-[85vh] max-w-5xl overflow-y-auto p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <DialogTitle>Nhân viên ngày {selectedDate}</DialogTitle>
              <DialogDescription className="sr-only">
                Danh sách nhân viên được xếp ca trong ngày {selectedDate}.
              </DialogDescription>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {canManage ? (
                <>
                  <Button
                    className="h-11 px-4 text-sm font-medium"
                    variant="secondary"
                    disabled={!selectedEntries.length}
                    onClick={openCopyDialog}
                  >
                    <Copy />
                    Copy ngày
                  </Button>
                  <Button className="h-11 px-4 text-sm font-medium" onClick={openAddShiftDialog}>
                    <Plus />
                    Thêm
                  </Button>
                </>
              ) : null}
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label="Đóng chi tiết lịch làm"
                title="Đóng"
                onClick={() => setSelectedDate(undefined)}
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <section className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold text-ink">Part Time</h3>
              {partTimeEntries.map(renderShiftEntry)}
              {!partTimeEntries.length && (
                <p className="rounded-xl bg-canvas p-4 text-sm text-ink-muted">
                  Không có nhân viên Part Time.
                </p>
              )}
            </section>
            <section className="min-w-0 space-y-2">
              <h3 className="text-sm font-semibold text-ink">Full Time</h3>
              {fullTimeEntries.map(renderShiftEntry)}
              {!fullTimeEntries.length && (
                <p className="rounded-xl bg-canvas p-4 text-sm text-ink-muted">
                  Không có nhân viên Full Time.
                </p>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={mobileFilterOpen} onOpenChange={setMobileFilterOpen}>
        <DialogContent className="max-w-[min(24rem,92vw)] p-5">
          <DialogTitle className="pr-10 !text-lg">Lọc lịch ca</DialogTitle>
          <DialogDescription className="sr-only">
            Chọn chi nhánh và nhân viên để lọc lịch phân ca.
          </DialogDescription>
          <div className="mt-4 space-y-3">
            {visibleBranches.length > 0 ? (
              <label className="block space-y-1 text-xs font-medium text-ink-muted">
                <span>Chi nhánh</span>
                <Select
                  className="min-h-11 w-full"
                  aria-label="Chi nhánh"
                  value={activeBranch ?? ''}
                  onChange={(event) => setBranchId(event.target.value)}
                >
                  {visibleBranches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </Select>
              </label>
            ) : null}
            <label className="block space-y-1 text-xs font-medium text-ink-muted">
              <span>Nhân viên</span>
              <Select
                className="min-h-11 w-full"
                aria-label="Lọc nhân viên"
                value={employeeFilterId}
                onChange={(event) => {
                  setEmployeeFilterId(event.target.value);
                  setEmployeeSearch('');
                }}
              >
                <option value="">Tất cả nhân viên</option>
                {coworkerOptions.map((employee) => (
                  <option key={employee.id} value={employee.id}>
                    {employee.fullName}
                  </option>
                ))}
              </Select>
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              {employeeFilterId ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-11"
                  onClick={() => {
                    setEmployeeFilterId('');
                    setEmployeeSearch('');
                  }}
                >
                  Đặt lại
                </Button>
              ) : null}
              <Button type="button" className="min-h-11" onClick={() => setMobileFilterOpen(false)}>
                Áp dụng
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <ConfirmDeleteDialog
        open={Boolean(deletingEntry)}
        title="Xác nhận loại bỏ ca"
        description={`Loại bỏ ca “${deletingEntry?.scheduleName ?? ''}” của ${deletingEntry?.employee.fullName ?? 'nhân viên'} ngày ${deletingEntry?.workDate.slice(0, 10) ?? ''}?`}
        pending={bulkDelete.isPending}
        onOpenChange={(open) => !open && setDeletingEntry(null)}
        onConfirm={removeSelectedEntry}
      />
      <Dialog
        open={Boolean(copyingDate)}
        onOpenChange={(open) => !open && setCopyingDate(undefined)}
      >
        {copyingDate && activeBranch && (
          <CopyDayDialog
            sourceDate={copyingDate}
            pending={copyDay.isPending}
            onSave={(targetDates) =>
              copyDay.mutate(
                { sourceDate: copyingDate, targetDates, branchId: activeBranch },
                { onSuccess: () => setCopyingDate(undefined) },
              )
            }
            onClose={() => setCopyingDate(undefined)}
          />
        )}
      </Dialog>
      <Dialog
        open={Boolean(addingShiftDate)}
        onOpenChange={(open) => !open && setAddingShiftDate(undefined)}
      >
        {addingShiftDate && (
          <AddShiftDialog
            workDate={addingShiftDate}
            schedules={schedules ?? []}
            branches={branches}
            preferredBranchId={activeBranch}
            pending={updateDay.isPending}
            onSave={(payload) =>
              updateDay.mutate(payload, { onSuccess: () => setAddingShiftDate(undefined) })
            }
            onClose={() => setAddingShiftDate(undefined)}
          />
        )}
      </Dialog>
      <Dialog open={Boolean(editing)} onOpenChange={(open) => !open && setEditing(undefined)}>
        {editing && (
          <EditDayDialog
            entry={editing}
            schedules={schedules ?? []}
            branches={branches}
            employees={employees?.items ?? []}
            pending={updateDay.isPending}
            onSave={(payload) =>
              updateDay.mutate(payload, { onSuccess: () => setEditing(undefined) })
            }
            onClose={() => setEditing(undefined)}
          />
        )}
      </Dialog>
      <Dialog open={creatingRange} onOpenChange={setCreatingRange}>
        {creatingRange && (
          <CreateRangeDialog
            schedules={schedules ?? []}
            branches={branches}
            preferredBranchId={activeBranch}
            pending={applyRange.isPending}
            onSave={(payload) =>
              applyRange.mutate(payload, { onSuccess: () => setCreatingRange(false) })
            }
            onClose={() => setCreatingRange(false)}
          />
        )}
      </Dialog>
      <Dialog
        open={confirmingGenerate}
        onOpenChange={(open) => !generate.isPending && setConfirmingGenerate(open)}
      >
        {confirmingGenerate && (
          <ConfirmGenerateRosterDialog
            monthLabel={cursor.toLocaleDateString('vi-VN', { month: 'long', year: 'numeric' })}
            isAdmin={isRosterAdmin}
            rosterGenerationDay={policy?.rosterGenerationDay ?? 20}
            branches={branches}
            activeBranchId={activeBranch}
            managedBranchIds={managedBranchIds}
            usedManagerBranchIds={policy?.managerGeneratedBranchIds ?? []}
            pending={generate.isPending}
            onConfirm={(targetBranchId) =>
              generate.mutate(targetBranchId ? { branchId: targetBranchId } : undefined, {
                onSuccess: () => setConfirmingGenerate(false),
              })
            }
            onClose={() => setConfirmingGenerate(false)}
          />
        )}
      </Dialog>
    </div>
  );
}

const isComplete24hTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim());
const timeToMinutes = (value: string) => {
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};
const validateManualRosterTimes = (
  start1: string,
  end1: string,
  showShift2: boolean,
  start2: string,
  end2: string,
) => {
  const requiredFields = showShift2 ? [start1, end1, start2, end2] : [start1, end1];
  if (requiredFields.some((v) => !isComplete24hTime(v))) {
    return showShift2
      ? 'Vui lòng điền đủ giờ bắt đầu và kết thúc cho cả 2 khung giờ (HH:mm).'
      : 'Vui lòng điền đủ giờ bắt đầu và kết thúc ca (HH:mm).';
  }
  if (timeToMinutes(end1) <= timeToMinutes(start1)) {
    return showShift2
      ? 'Giờ kết thúc khung 1 phải sau giờ bắt đầu khung 1.'
      : 'Giờ kết thúc ca phải sau giờ bắt đầu ca.';
  }
  if (showShift2) {
    if (timeToMinutes(end2) <= timeToMinutes(start2)) {
      return 'Giờ kết thúc khung 2 phải sau giờ bắt đầu khung 2.';
    }
    if (timeToMinutes(start2) < timeToMinutes(end1)) {
      return 'Giờ bắt đầu khung 2 không được trước giờ kết thúc khung 1.';
    }
  }
  return '';
};

function ManualRosterTimesFields({
  start1,
  end1,
  showShift2,
  start2,
  end2,
  error,
  onStart1Change,
  onEnd1Change,
  onShowShift2Change,
  onStart2Change,
  onEnd2Change,
}: {
  start1: string;
  end1: string;
  showShift2: boolean;
  start2: string;
  end2: string;
  error: string;
  onStart1Change: (value: string) => void;
  onEnd1Change: (value: string) => void;
  onShowShift2Change: (show: boolean) => void;
  onStart2Change: (value: string) => void;
  onEnd2Change: (value: string) => void;
}) {
  return (
    <div className="space-y-2.5 rounded-xl border border-border bg-canvas/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-muted">Khung giờ ca thủ công</span>
        {!showShift2 ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-7 text-xs"
            onClick={() => onShowShift2Change(true)}
          >
            <Plus className="size-3.5" /> Thêm khung giờ 2
          </Button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-sm">
          {showShift2 ? 'Bắt đầu ca 1 *' : 'Bắt đầu ca *'}
          <TimeInput
            aria-label="Bắt đầu ca 1"
            showSeconds={false}
            className="mt-1 h-9 bg-card"
            value={start1}
            onChange={onStart1Change}
          />
        </label>
        <label className="block text-sm">
          {showShift2 ? 'Kết thúc ca 1 *' : 'Kết thúc ca *'}
          <TimeInput
            aria-label="Kết thúc ca 1"
            showSeconds={false}
            className="mt-1 h-9 bg-card"
            value={end1}
            onChange={onEnd1Change}
          />
        </label>
      </div>
      {showShift2 ? (
        <div className="space-y-2 rounded-lg border border-dashed border-border bg-card p-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-muted">Khung giờ 2</span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 text-xs text-rose-600 hover:bg-rose-50 hover:text-rose-700"
              onClick={() => {
                onShowShift2Change(false);
                onStart2Change('');
                onEnd2Change('');
              }}
            >
              <Trash2 className="size-3.5" /> Xóa khung giờ 2
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              Bắt đầu ca 2 *
              <TimeInput
                aria-label="Bắt đầu ca 2"
                showSeconds={false}
                className="mt-1 h-9 bg-card"
                value={start2}
                onChange={onStart2Change}
              />
            </label>
            <label className="block text-sm">
              Kết thúc ca 2 *
              <TimeInput
                aria-label="Kết thúc ca 2"
                showSeconds={false}
                className="mt-1 h-9 bg-card"
                value={end2}
                onChange={onEnd2Change}
              />
            </label>
          </div>
        </div>
      ) : null}
      {error ? <p className="text-xs text-rose-600">{error}</p> : null}
    </div>
  );
}

function CreateRangeDialog({
  schedules,
  branches,
  preferredBranchId,
  pending,
  onSave,
  onClose,
}: {
  schedules: Array<{
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  }>;
  branches: Array<{ id: string; name: string }>;
  preferredBranchId?: string;
  pending: boolean;
  onSave: (payload: {
    employeeId: string;
    fromDate: string;
    toDate: string;
    workScheduleId?: string;
    manualScheduleTimes?: ManualScheduleTimesInput;
    branchIds: string[];
  }) => void;
  onClose: () => void;
}) {
  const todayKey = vnTodayIso();
  const [employeeId, setEmployeeId] = useState('');
  const [branchId, setBranchId] = useState(preferredBranchId ?? branches[0]?.id ?? '');
  const [secondBranchId, setSecondBranchId] = useState('');
  const [scheduleId, setScheduleId] = useState(schedules[0]?.id ?? MANUAL_SCHEDULE_OPTION_VALUE);
  const [manualShowShift2, setManualShowShift2] = useState(false);
  const [manualStart1, setManualStart1] = useState('');
  const [manualEnd1, setManualEnd1] = useState('');
  const [manualStart2, setManualStart2] = useState('');
  const [manualEnd2, setManualEnd2] = useState('');
  const [fromDate, setFromDate] = useState(todayKey);
  const [toDate, setToDate] = useState(todayKey);
  useEffect(() => {
    if (!branchId && (preferredBranchId || branches[0]?.id))
      setBranchId(preferredBranchId ?? branches[0].id);
    if (!scheduleId && schedules[0]?.id) setScheduleId(schedules[0].id);
  }, [branchId, branches, preferredBranchId, scheduleId, schedules]);
  const selectedBranch = branches.find((branch) => branch.id === branchId);
  const isManualSchedule = scheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const schedule = schedules.find((item) => item.id === scheduleId);
  const segmentCount = isManualSchedule
    ? manualShowShift2
      ? 2
      : 1
    : schedule?.secondStartTime && schedule.secondEndTime
      ? 2
      : 1;
  const manualError = isManualSchedule
    ? validateManualRosterTimes(
        manualStart1,
        manualEnd1,
        manualShowShift2,
        manualStart2,
        manualEnd2,
      )
    : '';
  const isValidRange = Boolean(
    employeeId &&
      branchId &&
      scheduleId &&
      fromDate &&
      toDate &&
      fromDate <= toDate &&
      (!isManualSchedule || !manualError),
  );

  return (
    <DialogContent className="p-6">
      <DialogTitle>Tạo lịch làm việc</DialogTitle>
      <div className="mt-4 space-y-3">
        <label className="block text-sm">
          Nhân viên
          <EmployeeCombobox
            value={employeeId}
            branchId={branchId}
            branchName={selectedBranch?.name}
            onChange={setEmployeeId}
          />
        </label>
        <label className="block text-sm">
          {segmentCount === 2 ? 'Chi nhánh khung 1' : 'Chi nhánh'}
          <Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-sm">
          Ca làm
          <Select value={scheduleId} onChange={(event) => setScheduleId(event.target.value)}>
            <option value={MANUAL_SCHEDULE_OPTION_VALUE}>Ca thủ công (ca đặc biệt)</option>
            {schedules.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.startTime}–{item.endTime}
                {item.secondStartTime ? ` · ${item.secondStartTime}–${item.secondEndTime}` : ''}
              </option>
            ))}
          </Select>
        </label>
        {isManualSchedule ? (
          <ManualRosterTimesFields
            start1={manualStart1}
            end1={manualEnd1}
            showShift2={manualShowShift2}
            start2={manualStart2}
            end2={manualEnd2}
            error={manualError}
            onStart1Change={setManualStart1}
            onEnd1Change={setManualEnd1}
            onShowShift2Change={setManualShowShift2}
            onStart2Change={setManualStart2}
            onEnd2Change={setManualEnd2}
          />
        ) : null}
        {segmentCount === 2 ? (
          <label className="block text-sm">
            Chi nhánh khung 2
            <Select
              value={secondBranchId || branchId}
              onChange={(event) => setSecondBranchId(event.target.value)}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            Từ ngày
            <input
              className="mt-1 h-9 w-full rounded-xl border border-border bg-card px-3 text-sm"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </label>
          <label className="block text-sm">
            Đến ngày
            <input
              className="mt-1 h-9 w-full rounded-xl border border-border bg-card px-3 text-sm"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
            />
          </label>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            disabled={pending || !isValidRange}
            onClick={() =>
              onSave({
                employeeId,
                fromDate,
                toDate,
                ...(isManualSchedule
                  ? {
                      manualScheduleTimes: {
                        startTime: manualStart1.trim(),
                        endTime: manualEnd1.trim(),
                        ...(manualShowShift2
                          ? {
                              secondStartTime: manualStart2.trim(),
                              secondEndTime: manualEnd2.trim(),
                            }
                          : {}),
                      },
                    }
                  : { workScheduleId: scheduleId }),
                branchIds: segmentCount === 2 ? [branchId, secondBranchId || branchId] : [branchId],
              })
            }
          >
            Tạo
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

function EmployeeCombobox({
  value,
  branchId,
  branchName,
  onChange,
  allowClear = false,
}: {
  value: string;
  branchId: string;
  branchName?: string;
  onChange: (employeeId: string) => void;
  allowClear?: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const listboxId = useId();
  useEffect(() => {
    if (!value) setQuery('');
  }, [value]);
  const searchTerm = value ? query.split(' · ')[0] : query;
  const { data: employeeResult, isFetching } = useEmployees({
    pageSize: 100,
    search: searchTerm,
    sortBy: 'fullName',
    sortOrder: 'asc',
  });
  const employees = [...(employeeResult?.items ?? [])].sort((a, b) => {
    const aPriority = a.primaryBranch?.id === branchId ? 0 : 1;
    const bPriority = b.primaryBranch?.id === branchId ? 0 : 1;
    return aPriority - bPriority || a.fullName.localeCompare(b.fullName, 'vi');
  });
  const preferredEmployees = employees.filter(
    (employee) => employee.primaryBranch?.id === branchId,
  );
  const otherEmployees = employees.filter((employee) => employee.primaryBranch?.id !== branchId);
  const chooseEmployee = (employee: (typeof employees)[number]) => {
    onChange(employee.id);
    setQuery(`${employee.fullName} · ${employee.employeeNo}`);
    setOpen(false);
  };

  return (
    <div
      className="relative mt-1"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <input
        className={`h-9 w-full rounded-xl border border-border bg-card px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-accent-purple/30 ${allowClear && value ? 'pr-10' : ''}`}
        role="combobox"
        aria-autocomplete="list"
        aria-controls={listboxId}
        aria-expanded={open}
        autoComplete="off"
        value={query}
        placeholder="Chọn hoặc tìm theo tên, mã nhân viên"
        onFocus={() => setOpen(true)}
        onChange={(event) => {
          setQuery(event.target.value);
          if (value) onChange('');
          setOpen(true);
        }}
      />
      {allowClear && value && (
        <button
          type="button"
          aria-label="Bỏ lọc nhân viên"
          title="Bỏ lọc"
          className="absolute right-2 top-1.5 inline-flex size-6 items-center justify-center rounded-full text-ink-muted hover:bg-canvas hover:text-ink"
          onClick={() => {
            onChange('');
            setOpen(false);
          }}
        >
          <X className="size-4" />
        </button>
      )}
      {open && (
        <div
          id={listboxId}
          role="listbox"
          className="absolute z-[60] mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-card-hover"
        >
          {isFetching && <p className="px-3 py-2 text-xs text-ink-muted">Đang tìm nhân viên…</p>}
          {!isFetching && employees.length === 0 && (
            <p className="px-3 py-3 text-sm text-ink-muted">Không tìm thấy nhân viên.</p>
          )}
          {preferredEmployees.length > 0 && (
            <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
              Chi nhánh {branchName ?? 'đang chọn'}
            </p>
          )}
          {preferredEmployees.map((employee) => (
            <button
              key={employee.id}
              type="button"
              role="option"
              aria-selected={value === employee.id}
              className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas ${value === employee.id ? 'bg-canvas font-medium' : ''}`}
              onClick={() => chooseEmployee(employee)}
            >
              <span className="block text-ink">{employee.fullName}</span>
              <span className="block text-xs text-ink-muted">{employee.employeeNo}</span>
            </button>
          ))}
          {otherEmployees.length > 0 && (
            <p className="px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
              Các chi nhánh khác
            </p>
          )}
          {otherEmployees.map((employee) => (
            <button
              key={employee.id}
              type="button"
              role="option"
              aria-selected={value === employee.id}
              className={`block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-canvas ${value === employee.id ? 'bg-canvas font-medium' : ''}`}
              onClick={() => chooseEmployee(employee)}
            >
              <span className="block text-ink">{employee.fullName}</span>
              <span className="block text-xs text-ink-muted">
                {employee.primaryBranch?.name ?? 'Chưa gắn chi nhánh'} · {employee.employeeNo}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function CopyDayDialog({
  sourceDate,
  pending,
  onSave,
  onClose,
}: {
  sourceDate: string;
  pending: boolean;
  onSave: (targetDates: string[]) => void;
  onClose: () => void;
}) {
  const nextDate = new Date(`${sourceDate}T12:00:00`);
  nextDate.setDate(nextDate.getDate() + 1);
  const defaultTarget = dateKey(nextDate.getFullYear(), nextDate.getMonth(), nextDate.getDate());
  const [fromDate, setFromDate] = useState(defaultTarget);
  const [toDate, setToDate] = useState(defaultTarget);
  const range = datesInRange(fromDate, toDate);
  const targetDates = range.filter((date) => date !== sourceDate);
  const rangeTooLong = range.length > 31;
  const canCopy = targetDates.length > 0 && !rangeTooLong;

  return (
    <DialogContent className="p-6">
      <DialogTitle>Copy ngày {sourceDate}</DialogTitle>
      <DialogDescription>
        Thay thế toàn bộ lịch ca của chi nhánh đang xem tại ngày đích bằng các ca của ngày{' '}
        {sourceDate}.
      </DialogDescription>
      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            Từ ngày
            <input
              className="mt-1 h-9 w-full rounded-xl border border-border bg-card px-3 text-sm"
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
            />
          </label>
          <label className="block text-sm">
            Đến ngày
            <input
              className="mt-1 h-9 w-full rounded-xl border border-border bg-card px-3 text-sm"
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
            />
          </label>
        </div>
        {fromDate > toDate && (
          <p className="text-xs text-red-600">Ngày kết thúc phải bằng hoặc sau ngày bắt đầu.</p>
        )}
        {rangeTooLong && (
          <p className="text-xs text-red-600">Mỗi lần chỉ được sao chép tối đa 31 ngày.</p>
        )}
        {!rangeTooLong && fromDate <= toDate && (
          <p className="text-xs text-ink-muted">
            Sẽ sao chép sang {targetDates.length} ngày
            {range.includes(sourceDate) ? '; ngày nguồn được tự động bỏ qua' : ''}.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button disabled={pending || !canCopy} onClick={() => onSave(targetDates)}>
            Copy khoảng ngày
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

function AddShiftDialog({
  workDate,
  schedules,
  branches,
  preferredBranchId,
  pending,
  onSave,
  onClose,
}: {
  workDate: string;
  schedules: Array<{
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  }>;
  branches: Array<{ id: string; name: string }>;
  preferredBranchId?: string;
  pending: boolean;
  onSave: (payload: {
    employeeId: string;
    workDate: string;
    workScheduleId?: string;
    manualScheduleTimes?: ManualScheduleTimesInput;
    branchIds: string[];
  }) => void;
  onClose: () => void;
}) {
  const [employeeId, setEmployeeId] = useState('');
  const [branchId, setBranchId] = useState(preferredBranchId ?? branches[0]?.id ?? '');
  const [secondBranchId, setSecondBranchId] = useState('');
  const [scheduleId, setScheduleId] = useState(schedules[0]?.id ?? MANUAL_SCHEDULE_OPTION_VALUE);
  const [manualShowShift2, setManualShowShift2] = useState(false);
  const [manualStart1, setManualStart1] = useState('');
  const [manualEnd1, setManualEnd1] = useState('');
  const [manualStart2, setManualStart2] = useState('');
  const [manualEnd2, setManualEnd2] = useState('');

  useEffect(() => {
    if (!branchId && (preferredBranchId || branches[0]?.id))
      setBranchId(preferredBranchId ?? branches[0].id);
    if (!scheduleId && schedules[0]?.id) setScheduleId(schedules[0].id);
  }, [branchId, branches, preferredBranchId, scheduleId, schedules]);

  const selectedBranch = branches.find((branch) => branch.id === branchId);
  const isManualSchedule = scheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const schedule = schedules.find((item) => item.id === scheduleId);
  const segmentCount = isManualSchedule
    ? manualShowShift2
      ? 2
      : 1
    : schedule?.secondStartTime && schedule.secondEndTime
      ? 2
      : 1;
  const manualError = isManualSchedule
    ? validateManualRosterTimes(
        manualStart1,
        manualEnd1,
        manualShowShift2,
        manualStart2,
        manualEnd2,
      )
    : '';
  const canSave = Boolean(
    employeeId && branchId && scheduleId && (!isManualSchedule || !manualError),
  );

  return (
    <DialogContent className="p-6">
      <DialogTitle>Thêm ca ngày {workDate}</DialogTitle>
      <DialogDescription>
        Chọn nhân viên và ca làm (hoặc ca thủ công cho ca đặc biệt). Nếu nhân viên đã có lịch trong
        ngày này, ca mới sẽ thay ca cũ.
      </DialogDescription>
      <div className="mt-4 space-y-3">
        <label className="block text-sm">
          Nhân viên
          <EmployeeCombobox
            value={employeeId}
            branchId={branchId}
            branchName={selectedBranch?.name}
            onChange={setEmployeeId}
          />
        </label>
        <label className="block text-sm">
          {segmentCount === 2 ? 'Chi nhánh khung 1' : 'Chi nhánh'}
          <Select value={branchId} onChange={(event) => setBranchId(event.target.value)}>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-sm">
          Ca làm
          <Select value={scheduleId} onChange={(event) => setScheduleId(event.target.value)}>
            <option value={MANUAL_SCHEDULE_OPTION_VALUE}>Ca thủ công (ca đặc biệt)</option>
            {schedules.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.startTime}–{item.endTime}
                {item.secondStartTime ? ` · ${item.secondStartTime}–${item.secondEndTime}` : ''}
              </option>
            ))}
          </Select>
        </label>
        {isManualSchedule ? (
          <ManualRosterTimesFields
            start1={manualStart1}
            end1={manualEnd1}
            showShift2={manualShowShift2}
            start2={manualStart2}
            end2={manualEnd2}
            error={manualError}
            onStart1Change={setManualStart1}
            onEnd1Change={setManualEnd1}
            onShowShift2Change={setManualShowShift2}
            onStart2Change={setManualStart2}
            onEnd2Change={setManualEnd2}
          />
        ) : null}
        {segmentCount === 2 ? (
          <label className="block text-sm">
            Chi nhánh khung 2
            <Select
              value={secondBranchId || branchId}
              onChange={(event) => setSecondBranchId(event.target.value)}
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          </label>
        ) : null}
        <div className="flex justify-end gap-2 max-sm:sticky max-sm:bottom-0 max-sm:bg-card max-sm:py-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            disabled={pending || !canSave}
            onClick={() =>
              onSave({
                employeeId,
                workDate,
                ...(isManualSchedule
                  ? {
                      manualScheduleTimes: {
                        startTime: manualStart1.trim(),
                        endTime: manualEnd1.trim(),
                        ...(manualShowShift2
                          ? {
                              secondStartTime: manualStart2.trim(),
                              secondEndTime: manualEnd2.trim(),
                            }
                          : {}),
                      },
                    }
                  : { workScheduleId: scheduleId }),
                branchIds: segmentCount === 2 ? [branchId, secondBranchId || branchId] : [branchId],
              })
            }
          >
            Thêm
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

function EditDayDialog({
  entry,
  schedules,
  branches,
  employees,
  pending,
  onSave,
  onClose,
}: {
  entry: RosterEntry;
  schedules: Array<{
    id: string;
    name: string;
    startTime: string;
    endTime: string;
    secondStartTime?: string | null;
    secondEndTime?: string | null;
  }>;
  branches: Array<{ id: string; name: string }>;
  employees: Array<{ id: string; fullName: string }>;
  pending: boolean;
  onSave: (payload: {
    employeeId: string;
    workDate: string;
    workScheduleId?: string;
    manualScheduleTimes?: ManualScheduleTimesInput;
    branchIds: string[];
  }) => void;
  onClose: () => void;
}) {
  const linkedSchedule = schedules.find((item) => item.id === entry.workScheduleId);
  const isEntryCustomManual = Boolean(
    entry.scheduleName === 'Ca thủ công' ||
      entry.scheduleName === 'Thủ công' ||
      (linkedSchedule &&
        ((entry.segments[0] &&
          (entry.segments[0].startTime !== linkedSchedule.startTime ||
            entry.segments[0].endTime !== linkedSchedule.endTime)) ||
          entry.segments.length !==
            (linkedSchedule.secondStartTime && linkedSchedule.secondEndTime ? 2 : 1) ||
          (entry.segments[1] &&
            (entry.segments[1].startTime !== linkedSchedule.secondStartTime ||
              entry.segments[1].endTime !== linkedSchedule.secondEndTime)))),
  );
  const [employeeId, setEmployeeId] = useState(entry.employee.id);
  const [scheduleId, setScheduleId] = useState(
    isEntryCustomManual ? MANUAL_SCHEDULE_OPTION_VALUE : entry.workScheduleId,
  );
  const [manualShowShift2, setManualShowShift2] = useState(entry.segments.length >= 2);
  const [manualStart1, setManualStart1] = useState(entry.segments[0]?.startTime ?? '');
  const [manualEnd1, setManualEnd1] = useState(entry.segments[0]?.endTime ?? '');
  const [manualStart2, setManualStart2] = useState(entry.segments[1]?.startTime ?? '');
  const [manualEnd2, setManualEnd2] = useState(entry.segments[1]?.endTime ?? '');
  const [branchIds, setBranchIds] = useState(entry.segments.map((segment) => segment.branch.id));
  const isManualSchedule = scheduleId === MANUAL_SCHEDULE_OPTION_VALUE;
  const schedule = schedules.find((item) => item.id === scheduleId);
  const segmentCount = isManualSchedule
    ? manualShowShift2
      ? 2
      : 1
    : schedule?.secondStartTime && schedule.secondEndTime
      ? 2
      : 1;
  const effectiveBranchIds = Array.from(
    { length: segmentCount },
    (_, index) => branchIds[index] ?? branchIds[0] ?? branches[0]?.id ?? '',
  );
  const manualError = isManualSchedule
    ? validateManualRosterTimes(
        manualStart1,
        manualEnd1,
        manualShowShift2,
        manualStart2,
        manualEnd2,
      )
    : '';
  const canSave =
    Boolean(employeeId && scheduleId) &&
    effectiveBranchIds.every(Boolean) &&
    (!isManualSchedule || !manualError);

  return (
    <DialogContent className="p-6">
      <DialogTitle>Sửa lịch ngày {entry.workDate.slice(0, 10)}</DialogTitle>
      <DialogDescription>
        Chọn một mẫu ca hoặc chọn Ca thủ công (ca đặc biệt) để nhập khung giờ riêng.
      </DialogDescription>
      <div className="mt-4 space-y-3">
        <label className="block text-sm">
          Nhân viên
          <Select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
            {employees.map((employee) => (
              <option key={employee.id} value={employee.id}>
                {employee.fullName}
              </option>
            ))}
          </Select>
        </label>
        <label className="block text-sm">
          Mẫu ca
          <Select
            value={scheduleId}
            onChange={(event) => {
              const nextValue = event.target.value;
              setScheduleId(nextValue);
              if (nextValue === MANUAL_SCHEDULE_OPTION_VALUE && !manualStart1 && !manualEnd1) {
                setManualStart1(entry.segments[0]?.startTime ?? '');
                setManualEnd1(entry.segments[0]?.endTime ?? '');
                setManualStart2(entry.segments[1]?.startTime ?? '');
                setManualEnd2(entry.segments[1]?.endTime ?? '');
                setManualShowShift2(entry.segments.length >= 2);
              }
            }}
          >
            <option value={MANUAL_SCHEDULE_OPTION_VALUE}>Ca thủ công (ca đặc biệt)</option>
            {schedules.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {item.startTime}–{item.endTime}
                {item.secondStartTime ? ` · ${item.secondStartTime}–${item.secondEndTime}` : ''}
              </option>
            ))}
          </Select>
        </label>
        {isManualSchedule ? (
          <ManualRosterTimesFields
            start1={manualStart1}
            end1={manualEnd1}
            showShift2={manualShowShift2}
            start2={manualStart2}
            end2={manualEnd2}
            error={manualError}
            onStart1Change={setManualStart1}
            onEnd1Change={setManualEnd1}
            onShowShift2Change={setManualShowShift2}
            onStart2Change={setManualStart2}
            onEnd2Change={setManualEnd2}
          />
        ) : null}
        {Array.from({ length: segmentCount }, (_, index) => (
          <label className="block text-sm" key={index}>
            {segmentCount === 2 ? `Cửa hàng khung ${index + 1}` : 'Cửa hàng'}
            <Select
              value={effectiveBranchIds[index] ?? ''}
              onChange={(event) =>
                setBranchIds(() => {
                  const next = [...effectiveBranchIds];
                  next[index] = event.target.value;
                  return next;
                })
              }
            >
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </Select>
          </label>
        ))}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Hủy
          </Button>
          <Button
            disabled={pending || !canSave}
            onClick={() =>
              onSave({
                employeeId,
                workDate: entry.workDate.slice(0, 10),
                ...(isManualSchedule
                  ? {
                      manualScheduleTimes: {
                        startTime: manualStart1.trim(),
                        endTime: manualEnd1.trim(),
                        ...(manualShowShift2
                          ? {
                              secondStartTime: manualStart2.trim(),
                              secondEndTime: manualEnd2.trim(),
                            }
                          : {}),
                      },
                    }
                  : { workScheduleId: scheduleId }),
                branchIds: effectiveBranchIds,
              })
            }
          >
            Lưu
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}

function ConfirmGenerateRosterDialog({
  monthLabel,
  isAdmin,
  rosterGenerationDay,
  branches,
  activeBranchId,
  managedBranchIds,
  usedManagerBranchIds,
  pending,
  onConfirm,
  onClose,
}: {
  monthLabel: string;
  isAdmin: boolean;
  rosterGenerationDay: number;
  branches: Array<{ id: string; name: string }>;
  activeBranchId?: string;
  managedBranchIds: string[] | null;
  usedManagerBranchIds: string[];
  pending: boolean;
  onConfirm: (branchId?: string) => void;
  onClose: () => void;
}) {
  const usedSet = useMemo(() => new Set(usedManagerBranchIds), [usedManagerBranchIds]);
  const managerBranches = useMemo(() => {
    if (isAdmin) return branches;
    const allowed = new Set(managedBranchIds ?? []);
    const matched = branches.filter((branch) => allowed.has(branch.id));
    if (matched.length > 0) return matched;
    return (managedBranchIds ?? []).map((id) => ({ id, name: `Chi nhánh (${id})` }));
  }, [branches, isAdmin, managedBranchIds]);

  const initialBranchId = useMemo(() => {
    if (isAdmin) return '';
    if (
      activeBranchId &&
      managerBranches.some((branch) => branch.id === activeBranchId) &&
      !usedSet.has(activeBranchId)
    ) {
      return activeBranchId;
    }
    return managerBranches.find((branch) => !usedSet.has(branch.id))?.id ?? '';
  }, [activeBranchId, isAdmin, managerBranches, usedSet]);

  const [targetBranchId, setTargetBranchId] = useState(initialBranchId);
  const selectedBranchName =
    branches.find((branch) => branch.id === targetBranchId)?.name ??
    managerBranches.find((branch) => branch.id === targetBranchId)?.name ??
    'chi nhánh phụ trách';
  const canConfirm = isAdmin || (Boolean(targetBranchId) && !usedSet.has(targetBranchId));

  return (
    <DialogContent className="max-w-lg p-6">
      <DialogTitle>Xác nhận tự động xếp ca — {monthLabel}</DialogTitle>
      <DialogDescription>
        Kiểm tra kỹ phạm vi áp dụng trước khi tự động điền ca làm việc mặc định cho nhân viên.
      </DialogDescription>

      <div className="mt-4 space-y-4">
        {isAdmin ? (
          <label className="block text-sm font-medium text-ink">
            Phạm vi chi nhánh áp dụng
            <Select
              className="mt-1"
              value={targetBranchId}
              onChange={(event) => setTargetBranchId(event.target.value)}
            >
              <option value="">Tất cả chi nhánh</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>
                  Chỉ chi nhánh: {branch.name}
                </option>
              ))}
            </Select>
          </label>
        ) : managerBranches.length > 1 ? (
          <label className="block text-sm font-medium text-ink">
            Chi nhánh áp dụng (1 lượt thủ công / tháng)
            <Select
              className="mt-1"
              value={targetBranchId}
              onChange={(event) => setTargetBranchId(event.target.value)}
            >
              {managerBranches.map((branch) => {
                const used = usedSet.has(branch.id);
                return (
                  <option key={branch.id} value={branch.id} disabled={used}>
                    {branch.name} {used ? '— Đã dùng 1/1 lượt' : '— Còn 1/1 lượt'}
                  </option>
                );
              })}
            </Select>
          </label>
        ) : (
          <div className="rounded-xl border border-border bg-canvas px-3.5 py-2.5 text-sm">
            <span className="text-ink-muted">Chi nhánh áp dụng: </span>
            <span className="font-semibold text-ink">{selectedBranchName}</span>
            <span className="ml-2 rounded-full bg-accent-purple/15 px-2 py-0.5 text-xs font-medium text-purple-900">
              Còn 1/1 lượt trong tháng
            </span>
          </div>
        )}

        <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-sm text-amber-950">
          <p className="font-semibold">Lưu ý quan trọng trước khi chạy:</p>
          <ul className="list-disc space-y-1.5 pl-5 text-xs leading-relaxed sm:text-sm">
            <li>
              Hệ thống sẽ điền ca mặc định vào{' '}
              <strong>các ngày còn trống từ hôm nay đến cuối tháng</strong> cho nhân viên thuộc{' '}
              <strong>
                {isAdmin && !targetBranchId ? 'tất cả chi nhánh' : selectedBranchName}
              </strong>
              .
            </li>
            <li>
              Các ngày đã có ca trong lịch được giữ nguyên, nhưng{' '}
              <strong>
                các ngày đã xóa ca (cho nghỉ thủ công) đang để trống sẽ bị điền lại ca mặc định
              </strong>
              .
            </li>
            {!isAdmin && (
              <li>
                Ngoài lần tự sinh lịch định kỳ của hệ thống (ngày{' '}
                <strong>{rosterGenerationDay}</strong> hàng tháng),{' '}
                <strong>Quản lý chỉ được bấm thủ công 1 lần duy nhất / tháng</strong> cho mỗi chi
                nhánh phụ trách.
              </li>
            )}
          </ul>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Hủy
          </Button>
          <Button
            disabled={pending || !canConfirm}
            onClick={() => onConfirm(targetBranchId || undefined)}
          >
            {pending ? 'Đang xếp ca…' : 'Xác nhận tự động xếp ca'}
          </Button>
        </div>
      </div>
    </DialogContent>
  );
}
